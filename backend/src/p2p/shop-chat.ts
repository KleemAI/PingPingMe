import type { ShopCard, ShopChoice } from "../common/contract";
import { badRequest, conflict, notFound } from "../common/errors";
import { MAX_MESSAGE, newId, oneOf, optStr, str, type Payload } from "../common/util";
import { expiryFor } from "../conversations/disappearing";
import { P2PAdEntity, P2PCartItemEntity, P2PProfileEntity, P2PShopSessionEntity, P2PShopMessageEntity, PersonalChatEntity, PersonalMessageEntity, UserEntity } from "../database/entities";
import type { Tx } from "../database/unit-of-work.service";
import { canContact, pair } from "../people/people.service";
import type { FilesService } from "../files/files.service";
import type { P2PService } from "./p2p.service";
import { publicAd } from "./visibility";

type Item = NonNullable<ShopCard["item"]>;
const money = (price: number, qty = 1) => "₹" + (Math.round(price * 100) * qty / 100).toLocaleString("en-IN");
const catalog: ShopChoice = { action: "catalog", label: "Catalog" };
const cart: ShopChoice = { action: "cart", label: "Cart" };
const changed = () => conflict("This offer changed. Open Catalog again for the latest price and stock.");

function offer(ad: P2PAdEntity, planId: string) {
  const plan = ad.plans?.find(p => p.id === planId);
  const price = plan?.price ?? ad.price;
  const min = Math.max(1, Math.ceil(Math.round(ad.minAmount * 100) / Math.round(price * 100)));
  const max = Math.min(ad.availableQty, Math.floor(Math.round(ad.maxAmount * 100) / Math.round(price * 100)));
  const available = !plan?.soldOut && max >= min && (!!plan || (!planId && !ad.plans?.length));
  return { price, min, max, available, title: plan ? ad.product + " · " + plan.label : ad.product };
}

export function product(ad: P2PAdEntity): ShopChoice {
  const plans = ad.plans?.length ? ad.plans.map(p => offer(ad, p.id)) : [offer(ad, "")];
  const prices = plans.filter(p => p.available).map(p => p.price);
  return { action: "product", label: ad.product, value: ad.id, imageId: ad.image?.id,
    disabled: !prices.length, detail: !prices.length ? "Sold out" :
      (ad.plans?.length ? "From " : "") + money(Math.min(...prices)) + " · " + ad.availableQty + " left" };
}

// A shop conversation is a separate marketplace channel, never a personal
// chat. The buyer can start one only at a live shop. A seller can reply only
// to someone who has actually written to them or confirmed an order.
import {convert} from "../advertising/conversions";
export async function sendShopMessage(tx: Tx, p: Payload, files: Pick<FilesService, "attachments">) {
  const sellerId = str(p.sellerId, "Seller", 40);
  const buyerId = str(p.buyerId, "Buyer", 40);
  const authorId = tx.user.id;
  if (sellerId === buyerId || (authorId !== sellerId && authorId !== buyerId)) throw notFound("Shop chat");
  const text = optStr(p.text, MAX_MESSAGE)?.trim() ?? "";
  const peerId = authorId === sellerId ? buyerId : sellerId;
  const peer = await tx.em.createQueryBuilder(UserEntity, "peer")
    .select(["peer.id", "peer.role"])
    .where("peer.id = :peerId AND peer.active", { peerId })
    .andWhere("NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = :buyerId AND b.blocked_id = :sellerId) OR (b.blocker_id = :sellerId AND b.blocked_id = :buyerId))", { buyerId, sellerId })
    .getOne();
  if (!peer || canContact(tx.user, peer)) throw notFound("Shop chat");
  if (authorId === sellerId) {
    if (!await tx.em.existsBy(P2PShopMessageEntity, { sellerId, buyerId, authorId: buyerId })) throw notFound("Shop chat");
  } else {
    const live = await tx.em.createQueryBuilder(P2PAdEntity, "ad")
      .innerJoin(P2PProfileEntity, "profile", "profile.userId = ad.merchantId AND profile.shopBot")
      .where("ad.merchantId = :sellerId AND ad.side = 'sell'", { sellerId })
      .andWhere(publicAd).getExists();
    if (!live) throw notFound("Shop");
  }
  const attachments = await files.attachments(tx, p.attachments, true);
  if (!text && !attachments.length) throw badRequest("Type a message or attach a file.");
  const message = { id: newId("sc"), buyerId, sellerId, authorId, text, attachments, createdAt: Date.now() };
  await tx.em.insert(P2PShopMessageEntity, message);
  if(authorId===buyerId)tx.afterCommit(()=>convert(tx.em.connection,{buyer:buyerId,seller:sellerId,kind:"lead"}));
  tx.onlyUsers(buyerId, sellerId);
  return { id: message.id };
}

// Only structured shopping actions reach this endpoint. Never inspect a private message or accept
// a client-authored shop card, price, order reference or sender identity.
export async function respondToShop(tx: Tx, p: Payload, market: Pick<P2PService, "setCartItem" | "chatOrder">) {
  const buyerId = tx.user.id;
  const sellerId = str(p.sellerId, "Seller", 40);
  if (sellerId === buyerId) throw badRequest("You can't buy from your own shop.");
  const action = oneOf(p.action, ["product", "catalog", "cart", "choose", "quantity", "save", "back", "cancel", "confirm"], "shop action");
  const members = pair(buyerId, sellerId);
  const { raw, entities } = await tx.em.createQueryBuilder(UserEntity, "seller")
    .select(["seller.id", "seller.name", "seller.role"])
    .innerJoin(P2PProfileEntity, "pay", "pay.userId = seller.id AND pay.shopBot")
    .addSelect("coalesce(pay.upi,'') <> ''", "upi").addSelect("coalesce(pay.bank,'') <> ''", "bank")
    .leftJoinAndMapOne("seller.chat", PersonalChatEntity, "chat", "chat.userA = :userA AND chat.userB = :userB", members)
    .where("seller.id = :sellerId AND seller.active", { sellerId })
    .andWhere("NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = :userA AND b.blocked_id = :userB) OR (b.blocker_id = :userB AND b.blocked_id = :userA))")
    .getRawAndEntities<{ upi: boolean; bank: boolean }>();
  const seller = entities[0] as (UserEntity & { chat?: PersonalChatEntity }) | undefined;
  if (!seller) throw notFound("Shop");
  // A market buyer may shop without ever becoming a personal-chat contact.
  // Decide this on the server, even if a client claims it can send personal messages.
  const standalone = !canContact(tx.user, seller);
  if (p.shoppingOnly === true && !standalone) throw conflict("Reopen this shop to start a chat.");
  const existingChat = standalone ? undefined : seller.chat;
  const chat = standalone ? null : existingChat ?? tx.em.create(PersonalChatEntity, {
    ...members, id: newId("pc"), createdAt: Date.now(), lastMessageAt: Date.now(), disappearSeconds: 0,
  });
  const start = ["product", "catalog", "cart"].includes(action);
  const session = standalone && !start ? await tx.em.findOneBy(P2PShopSessionEntity, { buyerId, sellerId }) : null;
  const personal = !start && existingChat ? await tx.em.createQueryBuilder(PersonalMessageEntity, "m")
    .where("m.chatId = :chatId AND m.authorId = :buyerId AND m.shopCard IS NOT NULL", { chatId: existingChat.id, buyerId })
    .andWhere("NOT EXISTS (SELECT 1 FROM chat_prefs pref WHERE pref.kind = 'pm' AND pref.chat_id = m.chat_id AND pref.user_id = :buyerId AND pref.cleared_at >= m.created_at)")
    .orderBy("m.seq", "DESC").getOne() : null;
  const last = session?.message ?? personal;
  const previous = last?.shopCard;
  if (action === "confirm" && previous?.kind === "order" && previous.reviewId === p.previousId) {
    if (session) {
      tx.onlyUsers(buyerId);
      return { shopMessage: session.message, messageId: session.message.id, orderId: previous.orderId };
    }
    return { chatId: chat!.id, messageId: last!.id, orderId: previous.orderId };
  }
  if (!start && (!last || last.id !== p.previousId || !previous || personal?.deletedAt ||
      (personal?.expiresAt && personal.expiresAt <= Date.now()))) throw conflict("This step has ended. Open Catalog to start again.");

  async function post(text: string, shopCard: ShopCard) {
    const now = Date.now(), id = newId(standalone ? "shop" : "pm");
    if (!chat) {
      const shopMessage = { id, text, shopCard, createdAt: now };
      await tx.em.upsert(P2PShopSessionEntity, { buyerId, sellerId, message: shopMessage }, ["buyerId", "sellerId"]);
      if (shopCard.kind === "order") {
        await tx.em.insert(P2PShopMessageEntity, { id, buyerId, sellerId, authorId: buyerId, text, receipt: shopCard, createdAt: now });
      } else tx.onlyUsers(buyerId);
      return { shopMessage, messageId: id, orderId: shopCard.orderId };
    }
    // A shopper's private selections stay on their side. The receipt is shared in the same
    // transaction as the stock reservation. Checkout already notifies the seller.
    const shared = shopCard.kind === "order";
    if (!existingChat) await tx.em.insert(PersonalChatEntity, chat);
    await tx.em.insert(PersonalMessageEntity, {
      id, chatId: chat.id, authorId: buyerId, text, shopCard, attachments: [], createdAt: now,
      hiddenForRecipient: !shared, expiresAt: expiryFor(chat, now),
    });
    if (shared) await tx.em.update(PersonalChatEntity, chat.id, { lastMessageAt: now });
    else tx.onlyUsers(buyerId);
    return { chatId: chat.id, messageId: id, orderId: shopCard.orderId };
  }

  if (action === "cancel") return post("Shopping cancelled", { kind: "cancelled", reply: "Cancel" });
  if (action === "confirm") {
    const item = previous?.item;
    if (previous?.kind !== "review" || !item?.method || !last) throw badRequest("Review the order before confirming.");
    const receipt = await market.chatOrder(tx, {
      sellerId, requestId: last.id, adId: item.adId, planId: item.planId, qty: item.qty, price: item.price,
      fromCart: item.fromCart, paymentMethod: item.method, email: p.email,
    });
    return post("Order confirmed · " + receipt.ref, {
      kind: "order", reply: "Confirm order", orderId: receipt.id, reviewId: last.id,
      details: receipt.product + " × " + receipt.qty + "\n" + money(receipt.amount) + " · " + item.method + " · Payment pending at checkout",
    });
  }

  const choice: ShopChoice | undefined = action === "product"
    ? { action: "product", value: str(p.adId, "Product", 40), label: "" }
    : action === "choose" && Number.isInteger(p.index) ? previous?.choices?.[p.index] : undefined;
  if (action === "choose" && (!choice || choice.disabled)) throw badRequest("Pick an available option.");
  const ads = tx.em.createQueryBuilder(P2PAdEntity, "ad")
    .select(["ad.id", "ad.product", "ad.price", "ad.availableQty", "ad.minAmount", "ad.maxAmount",
      "ad.plans", "ad.payments", "ad.payWindowMin", "ad.terms", "ad.image", "ad.askEmail"])
    .where("ad.merchantId = :sellerId AND ad.side = 'sell'", { sellerId }).andWhere(publicAd)
    .orderBy("ad.createdAt", "DESC");

  const back = action === "back";
  if (action === "catalog" || choice?.action === "catalog" || (back && previous?.kind === "plans")) {
    const products = await ads.getMany();
    return post(products.length ? "Which product would you like?" : "No products are available right now.", {
      kind: "catalog", reply: back ? "Back" : "Catalog", details: seller.name, choices: products.length ? products.map(product) : [catalog] });
  }
  if (action === "cart" || choice?.action === "cart" || (back && previous?.item?.fromCart)) {
    const lines = await tx.em.find(P2PCartItemEntity, { where: { buyerId, sellerId }, order: { adId: "ASC", planId: "ASC" } });
    const offers = lines.length ? await ads.getMany() : [];
    const choices = lines.map((line): ShopChoice => {
      const ad = offers.find(a => a.id === line.adId);
      const o = ad && offer(ad, line.planId);
      const valid = o?.available && line.qty >= o.min && line.qty <= o.max;
      return { action: "line", label: (o?.title ?? "Unavailable product") + " × " + line.qty, value: line.adId,
        planId: line.planId, qty: line.qty, price: o?.price, disabled: !valid, detail: valid ? money(o!.price, line.qty) : "Unavailable" };
    });
    return post(lines.length ? "Which item would you like to order?" : "Your cart is empty.", {
      kind: "cart", reply: "Cart", choices: [...choices, catalog] });
  }

  const old = previous?.item;
  const selecting = choice?.action === "product" || choice?.action === "line";
  const adId = selecting ? choice.value : old?.adId;
  if (!adId) throw badRequest("Open Catalog to select a product.");
  const ad = await ads.clone().andWhere("ad.id = :adId", { adId }).getOne();
  if (!ad) throw changed();
  if (choice?.action === "product") choice.label = ad.product;
  if (back && previous?.kind === "quantity" && !ad.plans?.length) {
    const products = await ads.getMany();
    return post("Which product would you like?", { kind: "catalog", reply: "Back", details: seller.name, choices: products.map(product) });
  }
  if (ad.plans?.length && (choice?.action === "product" || (back && previous?.kind === "quantity"))) {
    return post("Choose a plan", { kind: "plans", reply: back ? "Back" : ad.product, details: ad.product,
      item: { adId, planId: "", qty: 0, price: ad.price },
      choices: ad.plans.map(plan => ({ action: "plan", label: plan.label, value: plan.id, price: plan.price,
        disabled: !offer(ad, plan.id).available, detail: money(plan.price) + (plan.soldOut ? " · Sold out" : "") })) });
  }
  const planId = choice?.action === "plan" ? choice.value! : choice?.action === "line" ? choice.planId! : selecting ? "" : old?.planId ?? "";
  const o = offer(ad, planId);
  const quoted = choice?.action === "plan" || choice?.action === "line" ? choice.price : selecting ? undefined : old?.price;
  if (!o.available || (quoted !== undefined && o.price !== quoted)) throw changed();
  const methods = ad.payments.filter(m => m === "UPI" ? raw[0].upi : raw[0].bank);
  const item: Item = { adId, planId, price: o.price, qty: o.min };
  if (choice?.action === "product" || choice?.action === "plan" || (back && (previous?.kind === "payment" || (previous?.kind === "review" && methods.length === 1)))) {
    return post("How many would you like?", { kind: "quantity", reply: back ? "Back" : choice!.label, item, min: o.min, max: o.max,
      details: o.title + "\n" + money(o.price) + " each · Min " + o.min + " · Max " + o.max });
  }
  let reply: string;
  if (choice?.action === "line") {
    item.qty = choice.qty!; item.fromCart = true; reply = choice.label;
  } else if (previous?.kind === "quantity" && (action === "quantity" || action === "save")) {
    item.qty = p.qty; reply = String(item.qty);
  } else if (old && ((choice?.action === "pay" && previous?.kind === "payment") || (back && previous?.kind === "review"))) {
    item.qty = old.qty; item.fromCart = old.fromCart; reply = back ? "Back" : choice!.label;
  } else throw badRequest("Choose one of the options above.");
  if (!Number.isInteger(item.qty) || item.qty < o.min || item.qty > o.max) throw badRequest("Enter a whole number from " + o.min + " to " + o.max + ".");
  if (action === "save") {
    await market.setCartItem(tx, { adId, planId, qty: item.qty });
    return post("Saved to your cart", { kind: "saved", reply: "Save to cart", details: o.title + " × " + item.qty, choices: [cart, catalog] });
  }
  if (methods.length > 1 && choice?.action !== "pay") {
    return post("How would you like to pay?", { kind: "payment", reply, item, details: o.title + " · " + money(o.price, item.qty),
      choices: methods.map(method => ({ action: "pay", value: method, label: method })) });
  }
  item.method = choice?.action === "pay" ? choice.value : methods[0];
  if (!item.method || !methods.includes(item.method)) throw changed();
  return post("Review your order", { kind: "review", reply, item, needsEmail: ad.askEmail,
    details: [o.title, item.qty + " × " + money(o.price) + " = " + money(o.price, item.qty),
      item.method + " · within " + ad.payWindowMin + " min", ad.terms].filter(Boolean).join("\n") });
}

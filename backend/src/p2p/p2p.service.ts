import { purchase as scorePurchase } from "../advertising/signals";
import { createHash } from "node:crypto";
import {convert} from "../advertising/conversions";
import { product, respondToShop, sendShopMessage } from "./shop-chat";
import { SellerReviewService } from "./seller-review.service";
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { In } from "typeorm";
import type { Attachment, P2PAd, P2PDelivery, P2PMerchant, P2POrder, P2PPaymentMethod, P2PState, User } from "../common/contract";
import { badRequest, conflict, forbidden, notFound } from "../common/errors";
import { Payload, clean, newId, oneOf, optStr, str, MAX_MESSAGE } from "../common/util";
import { SYSTEM_USER } from "../common/system-user";
import { isTeam } from "../auth/decorators";
import { FilesService } from "../files/files.service";
import { PushService, preview } from "../push/push.service";
import { AlertBus } from "../realtime/alerts.service";
import { FileEntity, P2PAdEntity, P2PCartItemEntity, P2PMessageEntity, P2POrderEntity, P2PProfileEntity, UserEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { publicAd } from "./visibility";
import { cancellationState, recordCancellation, requireMarketAccess } from "./cancellation-limits";
import { photoFields } from "../common/product-photos";
import { prepareFaceSimulation, readFaceSimulation } from "./face-simulation";
import { readCameraCheck } from "./face-camera";

const MIN = 60_000;
const METHODS = ["UPI", "IMPS", "Bank transfer"] as const;
const PAY_WINDOWS = [15, 30, 45, 60];
const ACTIVE = ["pending_payment", "paid", "appeal"];
type Destinations = { upi: unknown; bank: unknown };
const supports = (profile: Destinations | null | undefined, method: string) =>
  method === "UPI" ? !!profile?.upi : (method === "IMPS" || method === "Bank transfer") && !!profile?.bank;
const MAX_ADS = 20; // per user, online + offline
const MAX_OPEN_BUYS = 5; // unpaid orders a buyer may hold at once (stops people locking up stock)
const UPI_RE = /^[\w.-]{2,}@[a-zA-Z][\w]{1,}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const READY_NOTE = "Your product is ready — see 'Your product' above.";
const units = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;
/** Both saving a cart line and reserving stock must use the seller's current plan and price. */
function selection(a: P2PAdEntity, p: Payload) {
  const qty = Number(p.qty);
  if (!Number.isInteger(qty) || qty < 1) throw badRequest("Enter a whole number of units");
  if (qty > a.availableQty) throw conflict(`Only ${a.availableQty} units available`);
  const plan = a.plans?.find(x => x.id === p.planId);
  if (!plan && (a.plans?.length || p.planId)) throw badRequest("Pick an available plan");
  if (plan?.soldOut) throw conflict(`${plan.label} is sold out`);
  const price = plan?.price ?? a.price;
  const amount = qty * Math.round(price * 100) / 100;
  if (amount < a.minAmount || amount > a.maxAmount) throw badRequest(`Order amount must be between ₹${a.minAmount.toLocaleString("en-IN")} and ₹${a.maxAmount.toLocaleString("en-IN")}`);
  return { qty, price, amount, product: plan ? `${a.product} · ${plan.label}`.slice(0, 80) : a.product };
}
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const clip = (t: string) => (t.length > 120 ? `${t.slice(0, 117)}…` : t);

export const SELL_BLOCKED = "Selling unlocks after verification is complete.";

/** P2P approval belongs to the individual, separately from reseller activation. */
export const canSell = (u: { role: string; verified?: boolean | null }) =>
  u.role === "admin" || u.role === "agent" || u.verified === true;
const kindOf = (role: string) => (role === "reseller" ? "reseller" : role === "customer" ? "customer" : "team") as P2PMerchant["kind"];
/** The automatic delivery of an ad or order, or undefined when it has none. */
const deliveryOf = (x: { deliveryLink: string | null; deliveryFile: Attachment | null }): P2PDelivery | undefined =>
  x.deliveryLink || x.deliveryFile ? clean({ link: x.deliveryLink ?? undefined, file: x.deliveryFile ?? undefined }) as P2PDelivery : undefined;
const money = (v: unknown, field: string) => {
  const n = num(v, field);
  if (Math.round(n * 100) / 100 !== n) throw badRequest("Use at most two decimal places for rupee amounts");
  return n;
};
const num = (v: unknown, field: string) => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw badRequest(`Enter ${field}`);
  return n;
};

/**
 * P2P market. Every rule the web demo had now runs here, inside one database transaction per action:
 * stock is held when an order is placed and returned when it is cancelled or the payment time runs out,
 * either participant can cancel before release, only the buyer can mark paid and only the seller can release.
 */
@Injectable()
export class P2PService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("P2P");
  private timer?: NodeJS.Timeout;

  constructor(private readonly uow: UnitOfWork, private readonly files: FilesService, private readonly push: PushService, private readonly alerts: AlertBus, private readonly reviews: SellerReviewService) {}

  async onModuleInit() {
    await prepareFaceSimulation(this.uow.manager);
    // background job: cancel unpaid orders whose payment time ran out and give the stock back
    this.timer = setInterval(() => this.sweep().catch((e) => this.log.warn(e.message)), 30_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async sweep() {
    const due: unknown[] = await this.uow.manager.query(`SELECT 1 FROM p2p_orders WHERE status = 'pending_payment' AND expires_at <= now() LIMIT 1`);
    if (due.length) await this.uow.write(SYSTEM_USER, (tx) => this.expireDue(tx));
  }

  /** Cancel every unpaid order past its payment time (also run at the start of each P2P action). */
  async expireDue(tx: Tx) {
    const rows: { id: string }[] = await tx.em.query(`SELECT id FROM p2p_orders WHERE status = 'pending_payment' AND expires_at <= now()`);
    for (const { id } of rows) {
      const o = await tx.em.findOne(P2POrderEntity, { where: { id } });
      if (o) await this.cancelOrder(tx, o, "expired", "Payment time ran out", "Order cancelled: payment time ran out. Stock returned to the seller.");
    }
  }

  // ------------------------------------------------------------------ read

  async state(user: User): Promise<P2PState> {
    const em = this.uow.manager;
    const me = user.id;
    const team = isTeam(user);
    const [ads, orders, appeals, version, limits, cart] = await Promise.all([
      em.createQueryBuilder(P2PAdEntity, "ad")
        .where(`ad.merchant_id = :me OR (${publicAd})`, { me })
        .orderBy("ad.createdAt", "DESC").getMany(),
      em.find(P2POrderEntity, { where: [{ buyerId: me }, { sellerId: me }], order: { createdAt: "DESC" } }),
      team ? em.find(P2POrderEntity, { where: { status: "appeal" }, order: { createdAt: "ASC" } }) : Promise.resolve([] as P2POrderEntity[]),
      this.uow.version(),
      requireMarketAccess(em, me),
      em.find(P2PCartItemEntity, { where: { buyerId: me }, order: { adId: "ASC", planId: "ASC" } }),
    ]);
    const allOrders = [...orders, ...appeals.filter((a) => !orders.some((o) => o.id === a.id))];
    const ids = [...new Set([me, ...ads.map((a) => a.merchantId), ...allOrders.flatMap((o) => [o.buyerId, o.sellerId])])];
    const orderIds = allOrders.map((o) => o.id);
    // payment details: always your own; a seller's only for your open purchases from them
    const purchases = orders.filter(o => o.buyerId === me && ACTIVE.includes(o.status));
    const payToIds = [me, ...purchases.map(o => o.sellerId)];
    const [users, stats, messages, profiles, destinations, adRatings] = await Promise.all([
      em.find(UserEntity, { where: { id: In(ids) } }),
      this.stats(ids),
      orderIds.length ? em.find(P2PMessageEntity, { where: { orderId: In(orderIds) }, order: { at: "ASC", seq: "ASC" } }) : Promise.resolve([] as P2PMessageEntity[]),
      em.find(P2PProfileEntity, { where: { userId: In(payToIds) } }),
      // Public listings need availability flags only. Never load unrelated payment addresses.
      em.query("SELECT user_id, shop_bot, coalesce(upi,'') <> '' AS upi, coalesce(bank,'') <> '' AS bank FROM p2p_profiles WHERE user_id = ANY($1)",
        [[...new Set(ads.filter(a => a.side === "sell").map(a => a.merchantId))]]) as Promise<{user_id: string; shop_bot: boolean; upi: boolean; bank: boolean}[]>,
      ads.length ? em.query(
        `SELECT ad_id, count(*) FILTER (WHERE rating = 'positive') AS pos, count(*) AS total FROM p2p_orders
         WHERE ad_id = ANY($1) AND rating IS NOT NULL GROUP BY ad_id`, [ads.map(a => a.id)]) as Promise<{ad_id: string; pos: string; total: string}[]> : [],
    ]);
    const rated = new Map(adRatings.map((r) => [r.ad_id, { pos: Number(r.pos), total: Number(r.total) }]));
    const available = new Map(destinations.map(p => [p.user_id, p]));
    const allowed = (a: P2PAdEntity) => a.side === "buy" ? a.payments : a.payments.filter(m => supports(available.get(a.merchantId), m));
    const ownSeller = users.find((u) => u.id === me);
    const pendingReason = (a: P2PAdEntity): P2PAd["pendingReason"] => {
      if (a.merchantId !== me || a.side !== "sell" || !a.online) return;
      if (!ownSeller || !canSell(ownSeller)) return "verification";
      if (!allowed(a).length) return "payment";
    };

    const merchants: P2PMerchant[] = users.map((u) => {
      const st = stats.get(u.id);
      const prof = profiles.find((x) => x.userId === u.id);
      const canSee = (method: "upi" | "bank") => u.id === me || purchases.some(o =>
        o.sellerId === u.id && (o.paymentMethod === "UPI" ? "upi" : "bank") === method);
      const verified = canSell(u);
      return clean({
        shopBot: prof?.shopBot ?? available.get(u.id)?.shop_bot,
        id: u.id, name: u.name, kind: kindOf(u.role), verification: verified ? "verified" : "none", verified,
        trades: st?.trades ?? 0, cancelled: st?.cancelled ?? 0, ratingsPos: st?.pos ?? 0, ratingsTotal: st?.total ?? 0,
        avgReleaseMin: Math.round(st?.rel ?? 0), avgReleaseSec: st?.sales ? Math.round((st.rel ?? 0) * 60) : undefined, sales: st?.sales ?? 0, joinedAt: new Date(u.createdAt).getTime(),
        payTo: prof ? clean({ upi: canSee("upi") ? prof.upi ?? undefined : undefined, bank: canSee("bank") ? prof.bank ?? undefined : undefined, accountName: prof.accountName }) : u.id === me ? { accountName: u.name } : undefined,
      }) as P2PMerchant;
    });
    const msgs = new Map<string, P2POrder["messages"]>();
    for (const m of messages) {
      const list = msgs.get(m.orderId) ?? [];
      list.push({ id: m.id, from: m.from as "buyer" | "seller" | "system", text: m.text, attachments: m.attachments ?? [], at: m.at });
      msgs.set(m.orderId, list);
    }
    // automatic delivery: the seller always sees it, the buyer only once the order is completed
    const showDelivery = (o: P2POrderEntity) => o.sellerId === me || (o.buyerId === me && o.status === "completed");
    const toOrder = (o: P2POrderEntity): P2POrder => clean({
      id: o.id, ref: o.ref, adId: o.adId, buyerId: o.buyerId, sellerId: o.sellerId, product: o.product, qty: o.qty, price: o.price, amount: o.amount,
      paymentMethod: o.paymentMethod as P2PPaymentMethod, status: o.status as P2POrder["status"], createdAt: o.createdAt, expiresAt: o.expiresAt,
      paymentExtensionHours: o.paymentExtensionHours,
      paidAt: o.paidAt ?? undefined, proof: o.proof ?? undefined, proofName: o.proof?.name, releasedAt: o.releasedAt ?? undefined,
      cancelledAt: o.cancelledAt ?? undefined, cancelReason: o.cancelReason ?? undefined, appealReason: o.appealReason ?? undefined,
      appealResolution: o.appealResolution ?? undefined, rating: (o.rating as P2POrder["rating"]) ?? undefined,
      buyerEmail: o.buyerEmail ?? undefined, autoDelivery: o.deliveryLink || o.deliveryFile ? true : undefined,
      delivery: showDelivery(o) ? deliveryOf(o) : undefined, messages: msgs.get(o.id) ?? [],
    }) as P2POrder;

    const pending = ads.some(a => pendingReason(a) === "verification");
    const faceSimulation = pending ? await readFaceSimulation(em, user) : undefined;
    const faceCamera = pending ? await readCameraCheck(em, user) : undefined;
    return {
      version,
      meId: me,
      cart: cart.map(({ adId, sellerId, planId, qty }) => ({ adId, sellerId, planId, qty })),
      cancellations: cancellationState(limits),
      ...await this.reviews.state(user),
      ...(faceSimulation && { faceSimulation }),
      ...(faceCamera && { faceCamera }),
      merchants,
      ads: ads.filter(a => a.merchantId === me || allowed(a).length).map((a): P2PAd => clean({
        id: a.id, merchantId: a.merchantId, side: a.side as P2PAd["side"], product: a.product, price: a.price, totalQty: a.totalQty,
        availableQty: a.availableQty, minAmount: a.minAmount, maxAmount: a.maxAmount, payments: (a.merchantId === me ? a.payments : allowed(a)) as P2PPaymentMethod[],
        payWindowMin: a.payWindowMin, terms: a.terms ?? undefined, featured: a.featured,
        online: a.online && !pendingReason(a), pendingReason: pendingReason(a), createdAt: a.createdAt,
        category: a.category ?? undefined, ...photoFields(a.image), unit: a.unit ?? undefined, plans: a.plans?.length ? a.plans : undefined,
        ratingsPos: rated.get(a.id)?.pos ?? 0, ratingsTotal: rated.get(a.id)?.total ?? 0,
        // other users only learn that the ad delivers automatically, never the link or file
        askEmail: a.askEmail || undefined, autoDelivery: a.deliveryLink || a.deliveryFile ? true : undefined,
        delivery: a.merchantId === me ? deliveryOf(a) : undefined,
      }) as P2PAd),
      orders: orders.map(toOrder),
      appeals: appeals.map(toOrder),
    };
  }

  /** Trust numbers computed from orders, so they can never drift from what actually happened. */
  private async stats(ids: string[]) {
    const rows: { id: string; trades: string; cancelled: string; pos: string; total: string; rel: string | null; sales: string }[] = await this.uow.manager.query(
      `SELECT u.id,
         (SELECT count(*) FROM p2p_orders o WHERE o.status = 'completed' AND (o.buyer_id = u.id OR o.seller_id = u.id)) AS trades,
         (SELECT count(*) FROM p2p_orders o WHERE o.status = 'cancelled' AND o.buyer_id = u.id AND o.cancelled_by IN ('buyer', 'expired')) AS cancelled,
         (SELECT count(*) FROM p2p_orders o WHERE o.seller_id = u.id AND o.rating = 'positive') AS pos,
         (SELECT count(*) FROM p2p_orders o WHERE o.seller_id = u.id AND o.rating IS NOT NULL) AS total,
         (SELECT avg(extract(epoch FROM (o.released_at - o.paid_at)) / 60) FROM p2p_orders o
            WHERE o.seller_id = u.id AND o.released_at IS NOT NULL AND o.paid_at IS NOT NULL) AS rel,
         (SELECT count(*) FROM p2p_orders o WHERE o.status = 'completed' AND o.seller_id = u.id) AS sales
       FROM unnest($1::varchar[]) AS u(id)`,
      [ids],
    );
    return new Map(rows.map((r) => [r.id, { trades: Number(r.trades), cancelled: Number(r.cancelled), pos: Number(r.pos), total: Number(r.total), rel: r.rel === null ? 0 : Number(r.rel), sales: Number(r.sales) }]));
  }

  // ------------------------------------------------------------------ helpers

  /** create / update ad: { askEmail?, delivery?: "manual" | "auto", deliveryLink?, deliveryFile?: fileId } — sell ads only. */
  private async adOptions(tx: Tx, p: Payload, side: "sell" | "buy") {
    if (side !== "sell") return { askEmail: false, deliveryLink: null, deliveryFile: null };
    const askEmail = p.askEmail === true;
    const mode = p.delivery === undefined || p.delivery === null ? "manual" : oneOf(p.delivery, ["manual", "auto"] as const, "delivery");
    if (mode === "manual") return { askEmail, deliveryLink: null, deliveryFile: null };
    const deliveryLink = optStr(p.deliveryLink, 2000);
    if (deliveryLink) {
      let u: URL | null = null;
      try { u = new URL(deliveryLink); } catch { /* not a URL */ }
      if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) throw badRequest("The delivery link must start with http:// or https://");
    }
    const [deliveryFile = null] = p.deliveryFile ? await this.files.attachments(tx, [String(p.deliveryFile)]) : [];
    // the product file must be the seller's own upload — even for team accounts (attachments() lets the team reuse any file)
    if (deliveryFile && !(await tx.em.count(FileEntity, { where: { id: deliveryFile.id, uploadedBy: tx.user.id } }))) throw forbidden("Upload the product file yourself");
    if (!deliveryLink && !deliveryFile) throw badRequest("Add a link or a file for automatic delivery");
    return { askEmail, deliveryLink, deliveryFile };
  }

  private sys(tx: Tx, orderId: string, text: string) {
    return tx.em.insert(P2PMessageEntity, { id: newId("pm"), orderId, from: "system", authorId: null, text, attachments: [], at: Date.now() });
  }

  private async order(tx: Tx, id: unknown) {
    const o = await tx.em.findOne(P2POrderEntity, { where: { id: String(id ?? "") } });
    if (!o) throw notFound("Order");
    return o;
  }

  /** "buyer" | "seller" for a party of the order; anyone else gets "Order not found" (no hint that it exists). */
  private role(o: P2POrderEntity, user: User) {
    if (o.buyerId === user.id) return "buyer" as const;
    if (o.sellerId === user.id) return "seller" as const;
    throw notFound("Order");
  }

  private async hasPayTo(tx: Tx, userId: string, methods: string[]) {
    const p = await tx.em.findOne(P2PProfileEntity, { where: { userId } });
    return methods.every(m => supports(p, m));
  }

  private async cancelOrder(tx: Tx, o: P2POrderEntity, by: "buyer" | "seller" | "expired" | "team", reason: string, note: string) {
    o.status = "cancelled";
    o.cancelledAt = Date.now();
    o.cancelledBy = by;
    o.cancelReason = reason;
    await tx.em.save(o);
    const ad = await tx.em.findOne(P2PAdEntity, { where: { id: o.adId } });
    if (ad) {
      ad.availableQty = Math.min(ad.totalQty, ad.availableQty + o.qty);
      await tx.em.save(ad);
    }
    await this.sys(tx, o.id, note);
    if (by === "buyer" || by === "seller") {
      const other = by === "buyer" ? o.sellerId : o.buyerId;
      const next = o.paidAt ? "" : by === "seller" ? " Do not send payment." : " Stock has been restored.";
      this.tell(tx, [other], o, "Order cancelled", `The ${by} cancelled the order for ${o.product}.${next}`, { kind: "cancelled" });
    }
    if (by === "expired") {
      // the time ran out on its own — tell both even when this runs inside one of them placing another order
      this.tell(tx, [o.buyerId], o, "Order cancelled", `The payment time ran out, so the order for ${o.product} was cancelled.`, { actor: null });
      this.tell(tx, [o.sellerId], o, "Order expired", `The buyer didn't pay in time — ${units(o.qty)} of ${o.product} ${o.qty === 1 ? "is" : "are"} back in stock.`, { actor: null });
    }
  }

  /**
   * Tell the other side about a step of an order: a push to their phones and a live notice in their open web apps
   * (PushService sends both, after the commit). Never to the person who did it.
   */
  private tell(tx: Tx, userIds: (string | null | undefined)[], o: P2POrderEntity, title: string, body: string,
    opts: { loud?: boolean; kind?: string; actor?: string | null } = {}) {
    this.push.notify(tx, userIds, {
      title: `${title} · ${o.ref}`, body,
      // kind "appeal": for the team deciding it — opens the appeals screen, not the order (they aren't part of it)
      data: { type: "p2p-order", id: o.id, ...(opts.kind ? { kind: opts.kind } : {}) },
      ...(opts.loud ? { channelId: "orders" } : {}),
    }, opts.actor === undefined ? tx.user.id : opts.actor);
  }

  // ------------------------------------------------------------------ orders

  async toggleShop(tx: Tx, p: Payload) {
    if (typeof p.enabled !== "boolean") throw badRequest("Choose on or off");
    const result = await tx.em.update(P2PProfileEntity, { userId: tx.user.id }, { shopBot: p.enabled });
    if (!result.affected) throw badRequest("Add your payment details in Profile first.");
  }

  shopMessage(tx: Tx, p: Payload) {
    return sendShopMessage(tx, p, this.files);
  }

  // Read-only preview on entering a seller chat. Opening a chat must not
  // post a message, modify a cart or restart an existing checkout.
  async chatCatalog(user: User, sellerId: string) {
    if (user.id === sellerId) return [];
    const em = this.uow.manager;
    await requireMarketAccess(em, user.id);
    const ads = await em.createQueryBuilder(P2PAdEntity, "ad")
      .select(["ad.id", "ad.product", "ad.price", "ad.availableQty", "ad.minAmount", "ad.maxAmount", "ad.plans"])
      .innerJoin(P2PProfileEntity, "profile", "profile.userId = ad.merchantId AND profile.shopBot")
      .where("ad.merchantId = :sellerId AND ad.side = 'sell'", { sellerId })
      .andWhere(publicAd)
      .andWhere("NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = :me AND b.blocked_id = :sellerId) OR (b.blocker_id = :sellerId AND b.blocked_id = :me))", { me: user.id })
      .orderBy("ad.createdAt", "DESC").getMany();
    return ads.map(product);
  }

  shopTurn(tx: Tx, p: Payload) {
    return respondToShop(tx, p, this);
  }

  /** Set an absolute quantity, or remove a line even if the seller has stopped publishing it. */
  async setCartItem(tx: Tx, p: Payload) {
    const key = { buyerId: tx.user.id, adId: str(p.adId, "Product", 40), planId: optStr(p.planId, 40) ?? "" };
    tx.onlyUsers(tx.user.id);
    if (p.qty === 0) {
      const removed=await tx.em.findOneBy(P2PCartItemEntity,key);
      await tx.em.delete(P2PCartItemEntity, key);
      if(removed&&!await tx.em.existsBy(P2PCartItemEntity,{buyerId:key.buyerId,adId:key.adId}))
        tx.afterCommit(()=>convert(tx.em.connection,{buyer:key.buyerId,seller:removed.sellerId,listing:key.adId,kind:"remove"}));
      return;
    }
    const a = await tx.em.createQueryBuilder(P2PAdEntity, "ad")
      .where("ad.id = :id AND ad.side = 'sell'", { id: key.adId }).andWhere(publicAd).getOne();
    if (!a || a.merchantId === tx.user.id) throw conflict("This product is not available to buy");
    const { qty } = selection(a, { planId: key.planId, qty: p.qty });
    const items = await tx.em.find(P2PCartItemEntity, { where: { buyerId: key.buyerId, adId: key.adId } });
    const other = items.filter(item => item.planId !== key.planId).reduce((total, item) => total + item.qty, 0);
    if (qty + other > a.availableQty) throw conflict(`Only ${a.availableQty} units available across all plans`);
    await tx.em.upsert(P2PCartItemEntity, { ...key, sellerId: a.merchantId, qty }, ["buyerId", "adId", "planId"]);
    if(!items.length)tx.afterCommit(()=>convert(tx.em.connection,{buyer:key.buyerId,seller:a.merchantId,listing:a.id,kind:"cart",product:a.product}));
    if(!items.some(i=>i.planId===key.planId))tx.afterCommit(()=>scorePurchase(tx.em.connection,key.buyerId,a.product,"cart"));
  }

  /** A chat confirmation can be retried after a lost response. The unit of work
   * serializes writes, so a repeated request returns the first receipt even if
   * its cart line has gone or the last unit was sold. */
  async chatOrder(tx: Tx, p: Payload) {
    const request = str(p.requestId, "Confirmation", 64);
    const key = JSON.stringify([tx.user.id, request]);
    const id = "po_" + createHash("sha256").update(key).digest("hex").slice(0, 32);
    const previous = await tx.em.findOneBy(P2POrderEntity, { id, buyerId: tx.user.id });
    if (previous && (previous.adId !== p.adId || previous.sellerId !== p.sellerId || previous.qty !== p.qty ||
      previous.price !== p.price || previous.paymentMethod !== p.paymentMethod)) {
      throw conflict("This confirmation was already used. Check My orders.");
    }
    if (!previous) await this.placeOrder(tx, p, id);
    const order = previous ?? await this.order(tx, id);
    const { ref, amount, product, qty, status, expiresAt } = order;
    return { id, ref, amount, product, qty, status, expiresAt };
  }

  /** p2p.order { adId, qty, paymentMethod } — places an order and holds the stock for the payment window. */
  async placeOrder(tx: Tx, p: Payload, chatOrderId?: string) {
    await this.expireDue(tx);
    // publicAd already checks the owner's activation and seller approval. Read
    // only availability flags for the actual payee, including reverse (buy) ads.
    const { entities, raw } = await tx.em.createQueryBuilder(P2PAdEntity, "ad")
      .leftJoin(P2PProfileEntity, "payee", "payee.userId = CASE WHEN ad.side = 'sell' THEN ad.merchantId ELSE :me END")
      .addSelect("coalesce(payee.upi, '') <> ''", "upi")
      .addSelect("coalesce(payee.bank, '') <> ''", "bank")
      .addSelect(`(SELECT count(*) FROM p2p_orders o WHERE o.status = 'pending_payment'
        AND o.buyer_id = CASE WHEN ad.side = 'sell' THEN :me ELSE ad.merchant_id END)`, "unpaid")
      .where("ad.id = :id", { id: String(p.adId ?? ""), me: tx.user.id }).andWhere(publicAd).getRawAndEntities();
    const a = entities[0];
    if (!a) throw conflict("This product is no longer available");
    if (a.merchantId === tx.user.id) throw badRequest("You can’t place an order for your own product");
    const { qty, price, product, amount } = selection(a, p);
    if (chatOrderId && (a.side !== "sell" || a.merchantId !== p.sellerId || price !== p.price))
      throw conflict("This offer changed. Reopen the catalog to review it.");
    const method = oneOf(p.paymentMethod, METHODS, "payment method");
    if (!a.payments.includes(method)) throw badRequest("Pick a payment method available for this product");

    const iBuy = a.side === "sell";
    const buyerId = iBuy ? tx.user.id : a.merchantId;
    const sellerId = iBuy ? a.merchantId : tx.user.id;
    if (!iBuy && !canSell(tx.user)) throw forbidden(SELL_BLOCKED);
    if (!supports(raw[0], method)) {
      if (iBuy) throw conflict("Payment method no longer available. Refresh the listing.");
      throw badRequest("Add details for the selected payment method in Profile before selling");
    }
    const open = Number(raw[0].unpaid);
    if (open >= MAX_OPEN_BUYS) throw conflict(iBuy ? "Pay or cancel your unpaid orders first" : "This buyer has too many unpaid orders right now");

    // sell ads may ask the buyer for an email (e.g. for activation); otherwise any email sent is ignored
    let buyerEmail: string | null = null;
    if (iBuy && a.askEmail) {
      buyerEmail = (typeof p.email === "string" ? p.email : "").trim().toLowerCase();
      if (!buyerEmail) throw badRequest("Enter the email for activation");
      if (buyerEmail.length > 254 || !EMAIL_RE.test(buyerEmail)) throw badRequest("Enter a valid email for activation");
    }

    if (p.fromCart === true) {
      // The transaction restores the line on any failure, including losing the last unit.
      const removed = await tx.em.delete(P2PCartItemEntity, {
        buyerId, sellerId, adId: a.id, planId: String(p.planId ?? ""), qty,
      });
      if (!iBuy || !removed.affected) throw conflict("Your cart changed. Review it before ordering.");
    }
    const now = Date.now();
    // Hold stock and allocate the reference together. A failed insert or note
    // rolls both back, and a failed hold must never consume a reference.
    const [hold]: { value: string }[] = await tx.em.query(
      `WITH held AS (
         UPDATE p2p_ads SET available_qty = available_qty - $2
         WHERE id = $1 AND available_qty >= $2 RETURNING id
       )
       INSERT INTO counters(key, value) SELECT 'P2P', 1 FROM held
       ON CONFLICT (key) DO UPDATE SET value = counters.value + 1 RETURNING value`,
      [a.id, qty],
    );
    if (!hold) throw conflict("Insufficient stock. Refresh the listing.");
    const o = tx.em.create(P2POrderEntity, {
      id: chatOrderId ?? newId("po"), ref: `P2P-${1000 + Number(hold.value)}`, adId: a.id, buyerId, sellerId, product, qty, price, amount,
      paymentMethod: method, status: "pending_payment", createdAt: now, expiresAt: now + a.payWindowMin * MIN, buyerEmail,
      // automatic delivery is copied now, so later edits of the ad don't change what this buyer gets
      deliveryLink: iBuy ? a.deliveryLink : null, deliveryFile: iBuy ? a.deliveryFile : null,
    });
    await tx.em.insert(P2POrderEntity, o);
    if(iBuy)tx.afterCommit(()=>convert(tx.em.connection,{buyer:buyerId,seller:sellerId,listing:a.id,kind:"checkout",source:o.id,ordered:o.createdAt}));
    await this.sys(tx, o.id, `Order total is ${rupees(amount)} via ${method}. ${qty} unit${qty > 1 ? "s" : ""} held for the buyer for ${a.payWindowMin} minutes.`);

    // ring the ad owner (Zomato-style): a full-screen alert in their open apps, a loud push when the phone app is closed.
    // buyerName is whoever placed the order — on a buy ad that is the seller.
    const alert = { id: o.id, ref: o.ref, product, qty, amount, buyerName: tx.user.name, side: a.side, paymentMethod: method, expiresAt: o.expiresAt, at: now };
    tx.afterCommit(async () => this.alerts.emit(a.merchantId, "p2p_order", alert));
    this.push.notify(tx, [a.merchantId], {
      title: `New order · ${o.ref}`,
      body: iBuy ? `${tx.user.name} ordered ${qty} × ${product} · ${rupees(amount)}` : `${tx.user.name} wants to sell you ${qty} × ${product} · ${rupees(amount)}`,
      // kind "new": the web app shows its own full-screen alert for this one (p2p_order above), not a notice
      data: { type: "p2p-order", id: o.id, kind: "new" },
      channelId: "orders", sound: "new_order.wav",
    });
    return o.id;
  }

  /** p2p.extendPayment { id, hours: 2 | 48 } — once per order, added to the existing deadline. */
  async extendPayment(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    if (this.role(o, tx.user) !== "seller") throw forbidden("Only the seller can extend the payment time");
    const hours = p.hours;
    if (hours !== 2 && hours !== 48) throw badRequest("Choose 2 hours or 2 days");
    if (o.status !== "pending_payment") throw conflict("This order is no longer waiting for payment");
    if (o.paymentExtensionHours !== 0) throw conflict("The payment time has already been extended");

    // Check the deadline at the write itself, even if the expiry job hasn't run yet.
    const result = await tx.em.createQueryBuilder().update(P2POrderEntity)
      .set({ expiresAt: o.expiresAt + hours * 60 * MIN, paymentExtensionHours: hours })
      .where({ id: o.id, status: "pending_payment", paymentExtensionHours: 0, expiresAt: o.expiresAt })
      .andWhere("expires_at > clock_timestamp()")
      .execute();
    if (!result.affected) throw conflict("The payment time has ended or changed. Refresh the order.");

    const duration = hours === 2 ? "2 hours" : "2 days";
    await this.sys(tx, o.id, `The seller extended the payment time by ${duration}.`);
    this.tell(tx, [o.buyerId], o, "Payment time extended", `You have an extra ${duration} to pay for ${o.product}.`);
  }

  /** p2p.paid { id, proof?: fileId } — buyer says the money has been sent. */
  async markPaid(tx: Tx, p: Payload) {
    await this.expireDue(tx);
    const o = await this.order(tx, p.id);
    if (this.role(o, tx.user) !== "buyer") throw forbidden("Only the buyer can mark the order as paid");
    if (o.status !== "pending_payment") throw conflict(o.status === "cancelled" ? "This order was cancelled" : "This order is not waiting for payment");
    const [proof] = p.proof ? await this.files.attachments(tx, [p.proof]) : [];
    o.status = "paid";
    o.paidAt = Date.now();
    o.proof = proof ?? null;
    await tx.em.save(o);
    await this.sys(tx, o.id, `Buyer marked the order as paid${proof ? " · proof attached" : ""}.`);
    this.tell(tx, [o.sellerId], o, "Buyer marked the order paid", `${tx.user.name} says they sent ${rupees(o.amount)} for ${units(o.qty)} of ${o.product} — check your account, then release.`, { loud: true });
  }

  /** p2p.release { id } — seller confirms the money arrived and releases the goods. Cannot be undone. */
  async release(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    if (this.role(o, tx.user) !== "seller") throw forbidden("Only the seller can release");
    if (o.status !== "paid" && o.status !== "appeal") throw conflict("Release is only possible after the buyer has paid");
    const wasAppeal = o.status === "appeal";
    o.status = "completed";
    o.releasedAt = Date.now();
    if (wasAppeal) o.appealResolution = "The seller released the goods";
    await tx.em.save(o);
    tx.afterCommit(()=>convert(tx.em.connection,{buyer:o.buyerId,seller:o.sellerId,listing:o.adId,kind:"purchase",amount:o.amount,source:o.id,ordered:o.createdAt,product:o.product}));
    tx.afterCommit(()=>scorePurchase(tx.em.connection,o.buyerId,o.product));
    await this.sys(tx, o.id, "Seller confirmed the payment and released the goods. Order completed.");
    if (o.deliveryLink || o.deliveryFile) await this.sys(tx, o.id, READY_NOTE);
    this.tell(tx, [o.buyerId], o, "Order completed", `${tx.user.name} confirmed your payment and released ${units(o.qty)} of ${o.product}.`, { kind: "released" });
  }

  /** A confirmed cancellation closes the order immediately. Payments are external. */
  async cancel(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    const role = this.role(o, tx.user);
    if (o.status !== "pending_payment" && o.status !== "paid") throw conflict("This order can no longer be cancelled");
    if (p.confirmed !== true) throw badRequest("Confirm the cancellation first");
    if (p.expectedStatus !== o.status) throw conflict("The order changed. Check it again before cancelling.");
    if (o.status === "pending_payment" && o.expiresAt <= Date.now()) throw conflict("The payment time has expired");

    await this.cancelOrder(tx, o, role, `Cancelled by ${role}`, `The ${role} cancelled the order. Stock restored.`);
    const hours = await recordCancellation(tx, o.cancelledAt!);
    if (hours) {
      const duration = hours === 24 ? "24 hours" : `${hours / 24} days`;
      this.tell(tx, [tx.user.id], o, "P2P access paused", `You cancelled 6 orders today. P2P is paused for ${duration}.`,
        { kind: "access-paused", actor: null });
    }
  }

  /** p2p.appeal { id, reason } — either side asks our team to step in after the buyer has paid. */
  async appeal(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    const role = this.role(o, tx.user);
    if (o.status !== "paid") throw conflict("An appeal can be opened after the buyer has paid");
    const reason = str(p.reason, "Reason", 1000);
    o.status = "appeal";
    o.appealReason = reason;
    o.appealBy = tx.user.id;
    await tx.em.save(o);
    await this.sys(tx, o.id, `Appeal opened by the ${role}: ${reason}. Our support team will review both sides.`);
    this.tell(tx, [role === "buyer" ? o.sellerId : o.buyerId], o, "Appeal opened", `${tx.user.name}: ${clip(reason)}. Our team will review both sides.`, { loud: true });
    // the team decides — everyone on it but the two people in this order (they can't decide their own appeal)
    const team = (await this.push.teamIds(tx)).filter((id) => id !== o.buyerId && id !== o.sellerId);
    this.tell(tx, team, o, "New P2P appeal", `${tx.user.name} (${role}): ${clip(reason)}`, { kind: "appeal" });
  }

  /** p2p.rate { id, positive } — the buyer rates the seller once, after a completed trade. */
  async rate(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    if (this.role(o, tx.user) !== "buyer" || o.status !== "completed") throw conflict("You can rate after a completed purchase");
    if (o.rating) throw conflict("You have already rated this trade");
    o.rating = p.positive ? "positive" : "negative";
    await tx.em.save(o);
    this.tell(tx, [o.sellerId], o, "New rating", `${tx.user.name} rated your sale of ${o.product} ${o.rating === "positive" ? "👍 good" : "👎 bad"}.`);
  }

  /** p2p.message { id, text?, attachments?: fileId[] } — chat between buyer and seller (text, pictures, videos, documents, voice). */
  async message(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    const role = this.role(o, tx.user);
    if (o.status === "cancelled") throw conflict("This order was cancelled");
    const attachments = await this.files.attachments(tx, p.attachments);
    const text = optStr(p.text, MAX_MESSAGE) ?? "";
    if (!text && !attachments.length) throw badRequest("Type a message or attach a file");
    await tx.em.insert(P2PMessageEntity, { id: newId("pm"), orderId: o.id, from: role, authorId: tx.user.id, text, attachments, at: Date.now() });
    if(role==="buyer")tx.afterCommit(()=>convert(tx.em.connection,{buyer:o.buyerId,seller:o.sellerId,listing:o.adId,kind:"lead"}));
    this.push.notify(tx, [role === "buyer" ? o.sellerId : o.buyerId], { title: `${tx.user.name} · ${o.ref}`, body: preview(text, attachments), data: { type: "p2p-order", id: o.id, kind: "message" } });
  }

  /** p2p.resolveAppeal { id, outcome: "release" | "cancel", note } — team decision on an appeal. Never moves money. */
  async resolveAppeal(tx: Tx, p: Payload) {
    const o = await this.order(tx, p.id);
    if (o.status !== "appeal") throw conflict("This order is not in appeal");
    // a team member who is the buyer or the seller can't be the judge of their own appeal
    if (o.buyerId === tx.user.id || o.sellerId === tx.user.id) throw forbidden("You're part of this order — another team member has to decide this appeal");
    const outcome = oneOf(p.outcome, ["release", "cancel"] as const, "outcome");
    const note = str(p.note, "Decision note", 1000);
    o.appealResolution = note;
    if (outcome === "release") {
      o.status = "completed";
      o.releasedAt = Date.now();
      await tx.em.save(o);
      tx.afterCommit(()=>convert(tx.em.connection,{buyer:o.buyerId,seller:o.sellerId,listing:o.adId,kind:"purchase",amount:o.amount,source:o.id,ordered:o.createdAt,product:o.product}));
    tx.afterCommit(()=>scorePurchase(tx.em.connection,o.buyerId,o.product));
      await this.sys(tx, o.id, `Our team resolved the appeal: the goods are released to the buyer. ${note}`);
      if (o.deliveryLink || o.deliveryFile) await this.sys(tx, o.id, READY_NOTE);
    } else {
      await this.cancelOrder(tx, o, "team", "Cancelled by our team after an appeal", `Our team resolved the appeal: the order is cancelled and the stock returned. ${note}`);
    }
    this.tell(tx, [o.buyerId, o.sellerId], o, "Appeal decided",
      `${outcome === "release" ? `${units(o.qty)} of ${o.product} released to the buyer` : "The order was cancelled and the stock returned"}. ${clip(note)}`);
  }

  // ------------------------------------------------------------------ ads & profile

  /** Unapproved sellers can save their ad before setting up payments. */
  async createAd(tx: Tx, p: Payload) {
    const side = oneOf(p.side, ["sell", "buy"] as const, "side");
    const product = String(p.product ?? "").trim().replace(/\s+/g, " ");
    if (!product) throw badRequest("Enter the product name");
    if (product.length > 80) throw badRequest("Keep the product name under 80 characters");
    const price = money(p.price, "a price per unit");
    if (!(price > 0) || price > 10_000_000) throw badRequest("Enter a price per unit");
    const totalQty = Number(p.totalQty);
    if (!Number.isInteger(totalQty) || totalQty < 1 || totalQty > 1_000_000) throw badRequest("Enter the quantity as a whole number");
    const minAmount = money(p.minAmount, "the min order");
    const maxAmount = money(p.maxAmount, "the max order");
    if (!(minAmount > 0) || !(maxAmount >= minAmount) || maxAmount > 1_000_000_000) throw badRequest("Max order must be at least the min order");
    if (minAmount < price) throw badRequest("Min order must be at least the price of one unit");
    const payments = [...new Set((Array.isArray(p.payments) ? p.payments : []).map(String))];
    if (!payments.length || payments.some((m) => !(METHODS as readonly string[]).includes(m))) throw badRequest("Pick at least one payment method");
    if (side === "sell" && canSell(tx.user) && !(await this.hasPayTo(tx, tx.user.id, payments)))
      throw badRequest("Add details in Profile for each selected payment method before selling");
    const payWindowMin = Number(p.payWindowMin);
    if (!PAY_WINDOWS.includes(payWindowMin)) throw badRequest("Pick a payment time");
    const category = optStr(p.category, 40) ?? null;
    const unit = optStr(p.unit, 30) ?? null;
    const image = await this.files.productPhotos(tx, p.images === undefined ? (p.image ? [p.image] : []) : p.images);
    const plans = (Array.isArray(p.plans) ? p.plans : []).slice(0, 8).map((x, i) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const label = String(o.label ?? "").trim().slice(0, 30);
      const pp = money(o.price, "a plan price");
      if (!label || !(pp > 0) || pp > 10_000_000) throw badRequest("Each plan needs a name and a price");
      return { id: `pl${i + 1}`, label, price: pp, ...(o.soldOut ? { soldOut: true } : {}) };
    });
    if (plans.length && plans.every((x) => x.soldOut)) throw badRequest("At least one plan must be available");
    const options = await this.adOptions(tx, p, side);
    if ((await tx.em.count(P2PAdEntity, { where: { merchantId: tx.user.id } })) >= MAX_ADS) throw conflict(`You can have up to ${MAX_ADS} products — remove or reuse an old one`);
    const id = newId("pa");
    await tx.em.insert(P2PAdEntity, {
      id, merchantId: tx.user.id, side, product, price, totalQty, availableQty: totalQty, minAmount, maxAmount, payments, payWindowMin,
      terms: optStr(p.terms, 500), featured: false, online: true, createdAt: Date.now(), category, unit, image, plans, ...options,
    });
    return id;
  }

  /** p2p.ad.options changes photos, email and delivery. Omit images to preserve the current gallery.
   *  Replaces both options; open orders keep the delivery they were placed with. */
  async updateAdOptions(tx: Tx, p: Payload) {
    const a = await tx.em.findOne(P2PAdEntity, { where: { id: String(p.id ?? ""), merchantId: tx.user.id } });
    if (!a) throw notFound("Product");
    Object.assign(a, await this.adOptions(tx, p, a.side as "sell" | "buy"));
    if (p.images !== undefined) a.image = await this.files.productPhotos(tx, p.images, a.image);
    await tx.em.save(a);
  }

  /** p2p.ad.toggle { id } — take your ad off the market or put it back. */
  async toggleAd(tx: Tx, p: Payload) {
    const a = await tx.em.findOne(P2PAdEntity, { where: { id: String(p.id ?? ""), merchantId: tx.user.id } });
    if (!a) throw notFound("Product");
    if (a.side === "sell") {
      if (!canSell(tx.user)) throw forbidden(SELL_BLOCKED);
      if (!a.online && !(await this.hasPayTo(tx, tx.user.id, a.payments))) throw conflict("Add the listed payment details before publishing");
    }
    a.online = !a.online;
    await tx.em.save(a);
    return a.online;
  }

  /** p2p.payTo { upi?, bank?, accountName } — where buyers send money. Shown only to your buyers on open orders. */
  async setPayTo(tx: Tx, p: Payload) {
    const upi = optStr(p.upi, 100);
    const bank = optStr(p.bank, 100)?.toUpperCase().replace(/\s+/g, " ") ?? null;
    if (bank && !/^\d{6,34} [A-Z]{4}0[A-Z0-9]{6}$/.test(bank))
      throw badRequest("Enter an account number of 6 to 34 digits, a space and the 11-character IFSC.");
    if (!upi && !bank) throw badRequest("Add a UPI ID or a bank account");
    if (upi && !UPI_RE.test(upi)) throw badRequest("UPI ID looks like name@bank");
    const accountName = str(p.accountName, "Account holder name", 100);
    // All P2P writes share the transaction lock. Keep the destination stable
    // until release or cancellation, without retaining a copy of bank data on each order.
    await this.expireDue(tx);
    const previous = await tx.em.findOneBy(P2PProfileEntity, { userId: tx.user.id });
    const open = await tx.em.find(P2POrderEntity, {
      select: { paymentMethod: true }, where: { sellerId: tx.user.id, status: In(ACTIVE) },
    });
    if (previous && open.some(o => previous.accountName !== accountName ||
        (o.paymentMethod === "UPI" ? previous.upi !== upi : previous.bank !== bank))) {
      throw conflict("Finish your open orders before changing the payment details used by those orders.");
    }
    await tx.em.save(P2PProfileEntity, { userId: tx.user.id, upi, bank, accountName, updatedAt: Date.now() });
  }
}

import { Column, Entity, Generated, Index, PrimaryColumn } from "typeorm";
import { TS, TS_NULL, decimal } from "../transformers";
import type { Attachment, ShopCard } from "../../common/contract";
import type { ProductPhoto } from "../../common/product-photos";

/** A listing on the P2P market. `merchant_id` is a user id (team member, reseller user or customer). */
@Entity("p2p_ads")
export class P2PAdEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index() @Column({ name: "merchant_id", type: "varchar", length: 40 }) merchantId: string;
  /** sell = the merchant sells · buy = the merchant wants to buy */
  @Column({ type: "varchar", length: 4 }) side: string;
  @Index() @Column({ type: "varchar", length: 80 }) product: string;
  @Column({ type: "numeric", precision: 14, scale: 2, transformer: decimal }) price: number;
  @Column({ name: "total_qty", type: "int" }) totalQty: number;
  /** drops while orders hold stock, comes back when they are cancelled */
  @Column({ name: "available_qty", type: "int" }) availableQty: number;
  @Column({ name: "min_amount", type: "numeric", precision: 14, scale: 2, transformer: decimal }) minAmount: number;
  @Column({ name: "max_amount", type: "numeric", precision: 14, scale: 2, transformer: decimal }) maxAmount: number;
  @Column({ type: "text", array: true }) payments: string[];
  @Column({ name: "pay_window_min", type: "int" }) payWindowMin: number;
  @Column({ type: "text", nullable: true }) terms: string | null;
  /** shop-style listing: category chip, picture, unit text next to the price, and priced options ("plans") */
  @Column({ type: "varchar", length: 40, nullable: true }) category: string | null;
  @Column({ type: "jsonb", nullable: true }) image: ProductPhoto | null;
  @Column({ type: "varchar", length: 30, nullable: true }) unit: string | null;
  @Column({ type: "jsonb", default: () => "'[]'" }) plans: { id: string; label: string; price: number; soldOut?: boolean }[];
  /** sell ads only: the buyer must give an email (e.g. for activation) when ordering */
  @Column({ name: "ask_email", default: false }) askEmail: boolean;
  /** sell ads only: automatic digital delivery (a link and/or a file). Never sent to other users, only "autoDelivery: true". */
  @Column({ name: "delivery_link", type: "text", nullable: true }) deliveryLink: string | null;
  @Column({ name: "delivery_file", type: "jsonb", nullable: true }) deliveryFile: Attachment | null;
  @Column({ default: false }) featured: boolean;
  /** Owner's intent to publish. Public visibility also requires seller eligibility. */
  @Index() @Column({ default: true }) online: boolean;
  @Column({ name: "created_at", ...TS }) createdAt: number;
}

/** The current prompt for buyers who can't open a personal chat with this seller.
 * One row per pair, overwritten on each step. No free text or activation email. */
@Entity("p2p_shop_sessions")
export class P2PShopSessionEntity {
  @PrimaryColumn({ name: "buyer_id", type: "varchar", length: 40 }) buyerId: string;
  @PrimaryColumn({ name: "seller_id", type: "varchar", length: 40 }) sellerId: string;
  @Column({ type: "jsonb" }) message: { id: string; text: string; shopCard: ShopCard; createdAt: number };
}

/** Real messages and confirmed orders only. Private shopping choices stay in the session. */
@Entity("p2p_shop_messages")
@Index("p2p_shop_messages_buyer", ["buyerId", "sellerId", "seq"])
@Index("p2p_shop_messages_seller", ["sellerId", "buyerId", "seq"])
export class P2PShopMessageEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Column({ type: "bigint" }) @Generated("increment") seq: string;
  @Column({ name: "buyer_id", type: "varchar", length: 40 }) buyerId: string;
  @Column({ name: "seller_id", type: "varchar", length: 40 }) sellerId: string;
  @Column({ name: "author_id", type: "varchar", length: 40 }) authorId: string;
  @Column({ type: "text" }) text: string;
  @Column({ type: "jsonb", nullable: true }) receipt: ShopCard | null;
  @Column({ type: "jsonb", default: () => "'[]'" }) attachments: Attachment[];
  @Column({ name: "created_at", ...TS }) createdAt: number;
}

/** A saved selection only. Price, availability and delivery always come from the live listing. */
@Entity("p2p_cart_items")
export class P2PCartItemEntity {
  @PrimaryColumn({ name: "buyer_id", type: "varchar", length: 40 }) buyerId: string;
  @PrimaryColumn({ name: "ad_id", type: "varchar", length: 40 }) adId: string;
  @PrimaryColumn({ name: "plan_id", type: "varchar", length: 40 }) planId: string;
  @Column({ name: "seller_id", type: "varchar", length: 40 }) sellerId: string;
  @Column({ type: "int" }) qty: number;
}

/** A trade between two users. The platform holds the stock; the money goes directly from buyer to seller. */
@Entity("p2p_orders")
export class P2POrderEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index({ unique: true }) @Column({ type: "varchar", length: 20 }) ref: string;
  @Index() @Column({ name: "ad_id", type: "varchar", length: 40 }) adId: string;
  @Index() @Column({ name: "buyer_id", type: "varchar", length: 40 }) buyerId: string;
  @Index() @Column({ name: "seller_id", type: "varchar", length: 40 }) sellerId: string;
  @Column({ type: "varchar", length: 80 }) product: string;
  @Column({ type: "int" }) qty: number;
  @Column({ type: "numeric", precision: 14, scale: 2, transformer: decimal }) price: number;
  @Column({ type: "numeric", precision: 16, scale: 2, transformer: decimal }) amount: number;
  @Column({ name: "payment_method", type: "varchar", length: 20 }) paymentMethod: string;
  /** pending_payment → paid → completed | cancelled | appeal */
  @Index() @Column({ type: "varchar", length: 20 }) status: string;
  @Column({ name: "created_at", ...TS }) createdAt: number;
  @Index() @Column({ name: "expires_at", ...TS }) expiresAt: number;
  @Column({ name: "payment_extension_hours", type: "smallint", default: 0 }) paymentExtensionHours: 0 | 2 | 48;
  @Column({ name: "paid_at", ...TS_NULL }) paidAt: number | null;
  @Column({ type: "jsonb", nullable: true }) proof: Attachment | null;
  // Preserve archived records during schema sync. Direct cancellations never read or write them.
  @Column({ name: "refund", type: "jsonb", nullable: true, select: false, insert: false, update: false }) archivedRefund: object | null;
  @Column({ name: "released_at", ...TS_NULL }) releasedAt: number | null;
  @Column({ name: "cancelled_at", ...TS_NULL }) cancelledAt: number | null;
  /** buyer | seller | expired | team */
  @Column({ name: "cancelled_by", type: "varchar", length: 10, nullable: true }) cancelledBy: string | null;
  @Column({ name: "cancel_reason", type: "text", nullable: true }) cancelReason: string | null;
  @Column({ name: "appeal_reason", type: "text", nullable: true }) appealReason: string | null;
  @Column({ name: "appeal_by", type: "varchar", length: 40, nullable: true }) appealBy: string | null;
  @Column({ name: "appeal_resolution", type: "text", nullable: true }) appealResolution: string | null;
  @Column({ type: "varchar", length: 10, nullable: true }) rating: string | null;
  /** given by the buyer when the ad asks for it */
  @Column({ name: "buyer_email", type: "varchar", length: 254, nullable: true }) buyerEmail: string | null;
  /** copied from the ad when the order is placed; shown to the buyer only once the order is completed */
  @Column({ name: "delivery_link", type: "text", nullable: true }) deliveryLink: string | null;
  @Column({ name: "delivery_file", type: "jsonb", nullable: true }) deliveryFile: Attachment | null;
}

/** The chat on one order (buyer, seller and system notes). It is the record our team uses for appeals. */
@Entity("p2p_messages")
export class P2PMessageEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Column({ type: "bigint" }) @Generated("increment") seq: string;
  @Index() @Column({ name: "order_id", type: "varchar", length: 40 }) orderId: string;
  /** buyer | seller | system */
  @Column({ name: "from_party", type: "varchar", length: 10 }) from: string;
  @Column({ name: "author_id", type: "varchar", length: 40, nullable: true }) authorId: string | null;
  @Column({ type: "text" }) text: string;
  @Column({ type: "jsonb", default: () => "'[]'" }) attachments: Attachment[];
  @Column({ ...TS }) at: number;
}

/** Updated in the same transaction that starts a cancellation, before or after payment. */
@Entity("p2p_cancellation_limits")
export class P2PCancellationLimitEntity {
  @PrimaryColumn({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  @Column({ type: "date" }) day: string;
  @Column({ type: "int" }) count: number;
  @Column({ type: "int" }) strikes: number;
  @Column({ name: "blocked_until", ...TS_NULL }) blockedUntil: number | null;
}

/** Where buyers pay a seller. Shown only to the buyer of an open order (and to the owner). */
@Entity("p2p_profiles")
export class P2PProfileEntity {
  @Column({ name: "shop_bot", default: true }) shopBot: boolean;
  @PrimaryColumn({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  @Column({ type: "varchar", length: 100, nullable: true }) upi: string | null;
  @Column({ type: "varchar", length: 100, nullable: true }) bank: string | null;
  @Column({ name: "account_name", type: "varchar", length: 100 }) accountName: string;
  @Column({ name: "updated_at", ...TS }) updatedAt: number;
}

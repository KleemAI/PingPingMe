import type { ShopCard } from "../common/contract";
import type { P2POrderEntity } from "../database/entities";

// Load only the public receipt fields with each chat. Proof, payment addresses,
// delivery secrets and activation emails stay on the order screen.
export const receiptFields = ["purchase.id", "purchase.buyerId", "purchase.sellerId", "purchase.ref",
  "purchase.status", "purchase.product", "purchase.qty", "purchase.amount", "purchase.paymentMethod", "purchase.releasedAt"];

type Purchase = Pick<P2POrderEntity, "id" | "buyerId" | "sellerId" | "ref" | "status" | "product" |
  "qty" | "amount" | "paymentMethod" | "releasedAt">;
export type WithPurchase = { purchase?: Purchase | null };

// The release is an order event, not a second checkout or a new personal
// message. Deriving it from releasedAt also covers orders completed earlier.
export function receiptUpdate(card: ShopCard | null, order: Purchase | null | undefined, buyerId: string, sellerId: string) {
  if (card?.kind !== "order" || !order || order.id !== card.orderId ||
      order.buyerId !== buyerId || order.sellerId !== sellerId || order.status === "pending_payment") return;
  const status = order.status === "completed" ? "Completed" : order.status === "cancelled" ? "Cancelled"
    : order.status === "appeal" ? "Under review" : "Marked paid · Awaiting release";
  const item = order.product + " × " + order.qty;
  card.details = item + "\n₹" + order.amount.toLocaleString("en-IN") + " · " + order.paymentMethod + " · " + status;
  if (order.status !== "completed" || !order.releasedAt) return;
  const units = order.qty === 1 ? "1 unit" : order.qty + " units";
  return {
    id: "rel_" + order.id, createdAt: order.releasedAt, text: "Order completed · " + order.ref,
    shopCard: { kind: "released", orderId: order.id, reply: "",
      details: units + " of " + order.product + " released to the buyer." } satisfies ShopCard,
  };
}

import type { P2PAd } from "../lib/p2p-types";

// Money crosses the API in rupees. Use integer paise for all checkout arithmetic.
const paise = (rupees: number) => Math.round(rupees * 100);
export const subtotal = (price: number, qty: number) => paise(price) * qty / 100;
export const minimumUnits = (min: number, price: number) => Math.ceil(paise(min) / paise(price));
export const maximumUnits = (max: number, price: number) => Math.floor(paise(max) / paise(price));
/** A product shares stock across its plans. A missing plan must never fall back to the base price. */
export function offer(ad: P2PAd, planId: string) {
  const plan = ad.plans?.find(p => p.id === planId);
  const price = plan?.price ?? ad.price;
  const min = Math.max(1, minimumUnits(ad.minAmount, price));
  const max = Math.min(ad.availableQty, maximumUnits(ad.maxAmount, price));
  const missing = !plan && (!!ad.plans?.length || !!planId);
  const available = ad.online && !missing && !ad.pendingReason && !plan?.soldOut && max >= min;
  return { price, min, max, available, plan };
}

export function firstPlanId(ad: P2PAd, preferred?: string) {
  return preferred ?? ad.plans?.find(p => offer(ad, p.id).available)?.id ?? ad.plans?.[0]?.id ?? "";
}

export function cartLine(products: P2PAd[], row: { adId: string; planId: string; qty: number; sellerId: string }) {
  const ad = products.find(a => a.id === row.adId && a.merchantId === row.sellerId && a.side === "sell" && a.online);
  const option = ad && offer(ad, row.planId);
  const valid = !!option?.available && row.qty >= option.min && row.qty <= option.max;
  const title = ad ? [ad.product, option?.plan?.label].filter(Boolean).join(" · ") : "Unavailable product";
  return { ad, option, valid, title, amount: valid ? subtotal(option.price, row.qty) : 0 };
}

export const inr = (amount: number) => {
  const value = paise(amount);
  const fraction = value % 100;
  return "₹" + Math.floor(value / 100).toLocaleString("en-IN") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "");
};

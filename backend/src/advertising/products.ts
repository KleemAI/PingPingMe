import { BadRequestException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { AdCampaign } from "../database/entities/advertising.entity";
import { P2PAdEntity } from "../database/entities/p2p.entity";
import { publicAd } from "../p2p/visibility";

// Only this public snapshot belongs in the campaign JSON. Never copy delivery details.
export type Promotion = { id: string; photoId: string; title: string; price: number; from: boolean };
type Listing = Pick<P2PAdEntity, "id"|"merchantId"|"product"|"image"|"price"|"plans"|"availableQty"|"minAmount"|"maxAmount">;

export function productCreative(a: Listing) {
  if (!a.image || !/^image\/(jpeg|webp|png|gif)$/.test(a.image.mime)) return;
  const cents = (amount: number) => Math.round(amount * 100);
  const options: {price:number; soldOut?:boolean}[] = a.plans?.length ? a.plans : [{price:a.price}];
  const prices = options.filter(p => {
    const cost = cents(p.price);
    const min = Math.max(1, Math.ceil(cents(a.minAmount) / cost));
    return !p.soldOut && cost > 0 && min <= a.availableQty && min * cost <= cents(a.maxAmount);
  }).map(p => p.price);
  if (!prices.length) return;
  const product: Promotion = {id:a.id, photoId:a.image.id, title:a.product, price:Math.min(...prices), from:prices.length>1};
  return {product, mimeType:a.image.mime, ownerId:a.merchantId};
}

async function listings(em: EntityManager, ids: string[]) {
  return em.createQueryBuilder(P2PAdEntity, "ad")
    .select(["ad.id","ad.merchantId","ad.product","ad.price","ad.image","ad.plans","ad.availableQty","ad.minAmount","ad.maxAmount"])
    .where("ad.id IN (:...ids) AND ad.side = 'sell' AND ad.availableQty > 0", {ids})
    .andWhere(publicAd).getMany();
}

export const unavailable = "This product changed or is unavailable. Check My Products and promote the live listing again.";

export async function resolvePromotion(em: EntityManager, ownerId: string, id: string, photoId: string) {
  const [listing] = await listings(em,[id]);
  const result = listing && productCreative(listing);
  if (!result || result.ownerId !== ownerId || result.product.photoId !== photoId)
    throw new BadRequestException(unavailable);
  return result;
}

// One query for the entire selection. Approval applies only to the reviewed cover and offer.
export async function unavailablePromotions(em: EntityManager, rows: AdCampaign[]) {
  const ids = new Set(rows.flatMap(r => r.campaign.product ? [r.campaign.product.id] : []));
  const blocked = new Set<string>();
  if (!ids.size) return blocked;
  const live = new Map((await listings(em,[...ids])).map(a => [a.id, productCreative(a)]));
  for (const row of rows) {
    const old = row.campaign.product;
    if (!old) continue;
    const current = live.get(old.id);
    if (!current || current.ownerId !== row.ownerId || current.product.photoId !== old.photoId ||
        current.product.title !== old.title || current.product.price !== old.price || current.product.from !== old.from)
      blocked.add(row.id);
  }
  return blocked;
}

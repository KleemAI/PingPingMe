/** The online column records the owner's choice. This additional check is
 * evaluated on every public read, including image requests and direct orders.
 * Use the alias "ad" for p2p_ads. Partner activation alone isn't seller approval. */
export const publicAd = `ad.online AND EXISTS (
  SELECT 1 FROM users seller
  WHERE seller.id = ad.merchant_id AND seller.active AND NOT seller.p2p_suspended
    AND NOT EXISTS (SELECT 1 FROM p2p_cancellation_limits lim WHERE lim.user_id = seller.id AND lim.blocked_until > now())
    AND (seller.role <> 'reseller' OR EXISTS (
      SELECT 1 FROM resellers r WHERE r.id = seller.reseller_id AND r.status = 'active'
    ))
    AND (ad.side = 'buy' OR (
      (seller.role IN ('admin', 'agent') OR seller.verified)
      AND EXISTS (
        SELECT 1 FROM p2p_profiles pay WHERE pay.user_id = seller.id
          AND (('UPI' = ANY(ad.payments) AND coalesce(pay.upi, '') <> '')
            OR (ad.payments && ARRAY['IMPS','Bank transfer'] AND coalesce(pay.bank, '') <> ''))
      )
    ))
)`;

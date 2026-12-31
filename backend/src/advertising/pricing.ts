// Supplied reach sample, in paise. USD-only campaigns use its fixed conversion.
export const referenceInr = 85;
export function reachCeiling(inrPerDollar = referenceInr) {
  return Math.floor(4_832_163 * 6_000 / (122_371 * inrPerDollar));
}

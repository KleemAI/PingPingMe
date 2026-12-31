import { classifyContent, GARM_CATEGORIES } from "./zenad/brand-safety";
import type { ReviewVerdict } from "./zenad/moderation";

const reviewPhrases = [
  "guaranteed profit", "guaranteed returns", "double your money", "free money", "claim your prize",
  "send otp", "share your otp", "send your password", "risk free investment", "betting", "casino", "verify your password", "enter otp", "instant guaranteed loan", "buy cocaine", "buy guns", "counterfeit", "adult videos", "buy tobacco",
];
const shorteners = ["bit.ly", "tinyurl.com", "t.co", "cutt.ly", "is.gd", "shorturl.at","rb.gy","buff.ly","tiny.cc","ow.ly"];

export const terms = (value?: string) => (value ?? "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
const words = (value:string) => value.normalize("NFKC").toLowerCase()
  .replace(/\p{Cf}/gu,"").replace(/[^\p{L}\p{N}\p{M}]+/gu," ").trim();

// Evaluate only server-validated campaign fields. Never request external destinations here.
export function reviewReasons(name:string, keywords:string[], urls:string[], verdict:ReviewVerdict) {
  const reasons = new Set<string>();
  if (verdict.status==="needs_review") reasons.add("Creative format or destination needs verification");
  const fields = [name, ...keywords];
  const domains = terms(process.env.ZENAD_REVIEW_DOMAINS);
  for (const url of urls) {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    if(host.includes("xn--")||host==="localhost"||host.startsWith("[")||/^\d+(\.\d+){3}$/.test(host)||new URL(url).username) reasons.add("Verify suspicious destination");
    const matches = (d:string) => host===d || host.endsWith("."+d);
    if (shorteners.some(matches)) reasons.add("Shortened link ("+host+")");
    if (domains.some(matches)) reasons.add("Domain flagged for review ("+host+")");
    try { fields.push(decodeURIComponent(url)); }
    catch { reasons.add("Malformed URL encoding"); }
  }
  const phrases = [...reviewPhrases,...terms(process.env.ZENAD_REVIEW_TERMS)].map(words).filter(Boolean);
  for (const field of fields) {
    const text = words(field);
    for (const id of classifyContent({text},true)) {
      reasons.add(GARM_CATEGORIES.find(c=>c.id===id)?.name ?? id);
    }
    for (const phrase of phrases) {
      if ((" "+text+" ").includes(" "+phrase+" ")) reasons.add("Flagged phrase “"+phrase+"”");
    }
  }
  return [...reasons];
}

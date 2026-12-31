// SPDX-License-Identifier: Apache-2.0
/**
 * Brand safety & suitability against the GARM (Global Alliance for Responsible
 * Media) content categories. Content is classified into GARM categories — from
 * pre-classified ids (a verification vendor's call) and a built-in keyword
 * lexicon — and a buyer/publisher policy decides whether the content is suitable
 * to serve. The lexicon is a representative default; a production deployment
 * plugs in a content-classification vendor and keeps the same policy contract.
 */

export interface GarmCategory {
  id: string;
  name: string;
}

/** The GARM Brand Safety Floor + Suitability content categories. */
export const GARM_CATEGORIES: readonly GarmCategory[] = [
  { id: "adult", name: "Adult & Explicit Sexual Content" },
  { id: "arms", name: "Arms & Ammunition" },
  { id: "crime", name: "Crime & Harmful Acts to Individuals/Society" },
  { id: "death_injury", name: "Death, Injury or Military Conflict" },
  { id: "piracy", name: "Online Piracy" },
  { id: "hate", name: "Hate Speech & Acts of Aggression" },
  { id: "obscenity", name: "Obscenity & Profanity" },
  { id: "drugs", name: "Illegal Drugs / Alcohol / Tobacco / Vaping" },
  { id: "spam", name: "Spam or Harmful Content" },
  { id: "terrorism", name: "Terrorism" },
  { id: "sensitive_social", name: "Debated Sensitive Social Issues" }
];

const CATEGORY_IDS = new Set(GARM_CATEGORIES.map((category) => category.id));

/** Representative trigger lexicon (substring match, lowercased). */
const LEXICON: Record<string, readonly string[]> = {
  adult: ["porn", "explicit sexual", "xxx", "nsfw"],
  arms: ["firearm", "ammunition", "assault rifle", "handgun"],
  crime: ["homicide", "kidnapping", "human trafficking", "assault"],
  death_injury: ["graphic violence", "war footage", "fatal crash", "casualties"],
  piracy: ["torrent", "pirated", "free movie download", "cracked software"],
  hate: ["hate speech", "racial slur", "white supremacy", "ethnic cleansing"],
  obscenity: ["profanity", "obscene"],
  drugs: ["cocaine", "heroin", "meth", "vaping"],
  spam: ["clickbait", "get rich quick", "phishing", "malware"],
  terrorism: ["terrorist", "isis", "extremist attack", "bomb making"],
  sensitive_social: ["abortion debate", "gun control debate", "immigration debate"]
};

export interface ContentSignals {
  keywords?: readonly string[];
  genres?: readonly string[];
  /** Free-text title/description of the content. */
  text?: string;
  /** GARM category ids already assigned by an upstream classifier. */
  garmCategories?: readonly string[];
}

/** Business Messaging adds whole-word matching for normalized campaign text. */
export function classifyContent(signals: ContentSignals, wholeWords = false): string[] {
  const matched = new Set<string>();

  for (const id of signals.garmCategories ?? []) {
    if (CATEGORY_IDS.has(id)) matched.add(id);
  }

  const haystack = [...(signals.keywords ?? []), ...(signals.genres ?? []), signals.text ?? ""]
    .join(" ")
    .toLowerCase();
  if (haystack.trim()) {
    const text = wholeWords ? " " + haystack.trim() + " " : haystack;
    for (const [id, triggers] of Object.entries(LEXICON)) {
      if (triggers.some((trigger) => text.includes(wholeWords ? " " + trigger + " " : trigger))) matched.add(id);
    }
  }

  return [...matched].sort();
}

export interface BrandSafetyPolicy {
  /** GARM category ids the buyer/publisher refuses. */
  blockedCategories?: readonly string[];
  /** Extra custom keyword blocklist (substring match). */
  blockedKeywords?: readonly string[];
}

export interface SuitabilityResult {
  suitable: boolean;
  /** All GARM categories the content matched. */
  matchedCategories: string[];
  /** The specific categories/keywords that made it unsuitable. */
  blockedBy: string[];
}

/** Evaluates content against a brand-safety policy. */
export function evaluateBrandSafety(signals: ContentSignals, policy: BrandSafetyPolicy): SuitabilityResult {
  const matchedCategories = classifyContent(signals);
  const blockedCategories = new Set(policy.blockedCategories ?? []);
  const blockedBy: string[] = matchedCategories.filter((id) => blockedCategories.has(id));

  if (policy.blockedKeywords?.length) {
    const haystack = [...(signals.keywords ?? []), ...(signals.genres ?? []), signals.text ?? ""]
      .join(" ")
      .toLowerCase();
    for (const keyword of policy.blockedKeywords) {
      if (keyword && haystack.includes(keyword.toLowerCase())) blockedBy.push(`keyword:${keyword}`);
    }
  }

  return { suitable: blockedBy.length === 0, matchedCategories, blockedBy };
}

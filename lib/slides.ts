/**
 * Office presentations: simple slides (title, points, a photo, a colour), edited on the phone and the web and played
 * full screen. Stored as JSON in the Office file's content. The same file is in lib/slides.ts (web) and
 * mobile/src/lib/slides.ts (app): keep them identical.
 */
export type SlideLayout = "title" | "content";
export type Slide = {
  id: string;
  layout: SlideLayout;
  title: string;
  /** one point per line (a "content" slide shows them as a list; a "title" slide as a subtitle) */
  body: string;
  /** a THEMES index */
  theme: number;
  /** an uploaded photo (file id) */
  image?: string;
};
export type Deck = { v: 1; slides: Slide[] };

export const MAX_SLIDES = 100;
export const SLIDE_TITLE_MAX = 120;
export const SLIDE_BODY_MAX = 1500;

/** background + text colour of a slide */
export const THEMES: { bg: string; text: string; accent: string; name: string }[] = [
  { bg: "#ffffff", text: "#111827", accent: "#d9733a", name: "White" },
  { bg: "#0b5fa5", text: "#ffffff", accent: "#ffd166", name: "Blue" },
  { bg: "#111827", text: "#f9fafb", accent: "#38bdf8", name: "Night" },
  { bg: "#d9733a", text: "#ffffff", accent: "#fff3c4", name: "Orange" },
  { bg: "#08784a", text: "#ffffff", accent: "#bbf7d0", name: "Green" },
  { bg: "#fff6d6", text: "#3b2f00", accent: "#b45309", name: "Cream" },
  { bg: "#ede9fe", text: "#2e1065", accent: "#7c3aed", name: "Lavender" },
  { bg: "#b8282c", text: "#ffffff", accent: "#fecaca", name: "Red" },
];

let seq = 0;
export const slideId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newSlide(layout: SlideLayout = "content", theme = 0): Slide {
  return { id: slideId(), layout, title: "", body: "", theme };
}

/** A deck from a file's content (a new or broken file starts with one title slide). */
export function parseDeck(content: string): Deck {
  try {
    const j = JSON.parse(content);
    if (j && Array.isArray(j.slides)) {
      const slides = (j.slides as Partial<Slide>[]).slice(0, MAX_SLIDES).map((s) => ({
        id: typeof s.id === "string" && s.id ? s.id : slideId(),
        layout: s.layout === "title" ? "title" as const : "content" as const,
        title: typeof s.title === "string" ? s.title.slice(0, SLIDE_TITLE_MAX) : "",
        body: typeof s.body === "string" ? s.body.slice(0, SLIDE_BODY_MAX) : "",
        theme: Number.isInteger(s.theme) && (s.theme as number) >= 0 && (s.theme as number) < THEMES.length ? (s.theme as number) : 0,
        image: typeof s.image === "string" && /^[\w-]{1,40}$/.test(s.image) ? s.image : undefined,
      }));
      if (slides.length) return { v: 1, slides };
    }
  } catch { /* a new file has no content yet */ }
  return { v: 1, slides: [newSlide("title", 1)] };
}

export const deckJson = (d: Deck) => JSON.stringify(d);

/** the points of a slide (empty lines dropped) */
export const points = (s: Slide) => s.body.split("\n").map((l) => l.trim()).filter(Boolean);

/** move the slide at `from` to `to` */
export function moveSlide(d: Deck, from: number, to: number): Deck {
  if (to < 0 || to >= d.slides.length || from === to) return d;
  const slides = [...d.slides];
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s);
  return { ...d, slides };
}

// ── Find & replace in a presentation (titles and points) ─────────────────────────────────────────────────────────
export type DeckHit = { slide: number; field: "title" | "body"; index: number; length: number };

/** the search as a RegExp (null = nothing to look for); whole words: not inside a longer word (letters, vowel signs, digits) */
export function findRegex(query: string, matchCase: boolean, wholeWord: boolean): RegExp | null {
  if (!query) return null;
  let q = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (wholeWord) q = `(?<![\\p{L}\\p{M}\\p{N}_])${q}(?![\\p{L}\\p{M}\\p{N}_])`;
  try { return new RegExp(q, matchCase ? "gu" : "giu"); } catch { return null; }
}

/** every match, slide by slide (title first, then the points) */
export function findInDeck(d: Deck, re: RegExp | null): DeckHit[] {
  if (!re) return [];
  const hits: DeckHit[] = [];
  d.slides.forEach((s, slide) => (["title", "body"] as const).forEach((field) => {
    for (const m of s[field].matchAll(new RegExp(re.source, re.flags))) if (m[0]) hits.push({ slide, field, index: m.index ?? 0, length: m[0].length });
  }));
  return hits;
}

/** replace one match (`only`) or all of them; returns the new deck and how many were replaced */
export function replaceInDeck(d: Deck, re: RegExp | null, withText: string, only?: DeckHit): { deck: Deck; count: number } {
  if (!re) return { deck: d, count: 0 };
  if (only) {
    const s = d.slides[only.slide];
    if (!s) return { deck: d, count: 0 };
    const v = s[only.field];
    const next = v.slice(0, only.index) + withText + v.slice(only.index + only.length);
    return { deck: { ...d, slides: d.slides.map((x, i) => (i === only.slide ? { ...x, [only.field]: next.slice(0, only.field === "title" ? SLIDE_TITLE_MAX : SLIDE_BODY_MAX) } : x)) }, count: 1 };
  }
  let count = 0;
  const all = new RegExp(re.source, re.flags);
  const slides = d.slides.map((s) => {
    const fix = (v: string, max: number) => v.replace(all, () => { count++; return withText; }).slice(0, max);
    return { ...s, title: fix(s.title, SLIDE_TITLE_MAX), body: fix(s.body, SLIDE_BODY_MAX) };
  });
  return { deck: { ...d, slides }, count };
}

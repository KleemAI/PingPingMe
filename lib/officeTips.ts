/**
 * The short "how it works" tip shown the first time you open each kind of Office file (until you tap "Got it").
 * The same file is in lib/officeTips.ts (web) and mobile/src/lib/officeTips.ts (app): keep them identical.
 */
import type { OfficeKind } from "./office";

export const OFFICE_TIPS: Partial<Record<OfficeKind, { web: string; phone: string }>> = {
  doc: {
    web: "Everything saves by itself as you type. The bar at the bottom has bold, lists, checklists, colours, photos and links. Press Ctrl+H (or the search button above) to find a word and replace it everywhere.",
    phone: "Everything saves by itself as you type. The bar at the bottom has bold, lists, checklists, colours, photos and links. Tap the search button at the top to find a word and replace it everywhere.",
  },
  sheet: {
    web: "Type in a cell and press Enter. Start with = for a formula, like =SUM(A1:A5). Ctrl+F finds and Ctrl+H replaces. Everything saves by itself.",
    phone: "Tap a cell, type, then tap ✓ (or Enter). Start with = for a formula, like =SUM(A1:A5). More buttons are under the ⋯ in the toolbar. Everything saves by itself.",
  },
  slides: {
    web: "Pick a slide on the left, type its title and points, choose a colour. + adds a slide. Press Play to show it full screen (arrow keys to move, Esc to stop). Everything saves by itself.",
    phone: "Type the title and points, choose a colour. The strip at the bottom shows all slides — + adds one. Tap ▶ to show it full screen (turn the phone sideways). Everything saves by itself.",
  },
};

/** where "Got it" is remembered */
export const tipKey = (kind: OfficeKind) => `bm-office-tip-${kind}`;

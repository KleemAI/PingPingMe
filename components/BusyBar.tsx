"use client";

import { useEffect, useRef, useState } from "react";
import { isBusy, subscribeBusy } from "@/lib/client/busy";

const BAR_AFTER_MS = 250; // quick answers show nothing (no flicker)
const PILL_AFTER_MS = 1500; // a longer wait also gets the friendly pill
const MIN_SHOWN_MS = 350; // once shown, stay long enough to be seen

/** What the pill says, by how long the wait has lasted so far. */
const WORDS: [number, string][] = [
  [0, "Just a moment…"],
  [4000, "Almost there…"],
  [9000, "Taking a little longer than usual…"],
];
const wordsFor = (ms: number) => WORDS.reduce((w, [at, text]) => (ms >= at ? text : w), WORDS[0][1]);

/**
 * The loader for slow answers from the server: a thin glowing bar sliding along the top of the page, plus a small
 * pill with bouncing dots when the wait goes past 1.5 s ("Just a moment…" → "Almost there…" → "Taking a little
 * longer…"). Follows lib/client/busy (every request the user waits for). Rendered once, in the root layout, so sign-in
 * and every page get it.
 */
export function BusyBar() {
  const [stage, setStage] = useState<0 | 1 | 2>(0); // 0 hidden · 1 bar · 2 bar + pill
  const [words, setWords] = useState(WORDS[0][1]);
  const started = useRef(0);

  useEffect(() => {
    let barTimer: ReturnType<typeof setTimeout> | undefined;
    let pillTimer: ReturnType<typeof setTimeout> | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let shownAt = 0; // when the bar appeared (0: not on screen)
    const clear = () => { clearTimeout(barTimer); clearTimeout(pillTimer); clearTimeout(hideTimer); };
    const onChange = (busy: boolean) => {
      clear();
      if (busy) {
        // a new request while the bar is still fading out continues the same wait
        if (!shownAt) {
          started.current = Date.now();
          barTimer = setTimeout(() => { shownAt = Date.now(); setStage(1); }, BAR_AFTER_MS);
        }
        pillTimer = setTimeout(() => setStage(2), Math.max(0, PILL_AFTER_MS - (Date.now() - started.current)));
      } else if (shownAt) {
        hideTimer = setTimeout(() => { shownAt = 0; setStage(0); }, Math.max(0, MIN_SHOWN_MS - (Date.now() - shownAt)));
      } else setStage(0);
    };
    const off = subscribeBusy(onChange);
    if (isBusy()) onChange(true);
    return () => { off(); clear(); };
  }, []);

  // the pill's words follow the length of the wait
  useEffect(() => {
    if (stage !== 2) return;
    const tick = () => setWords(wordsFor(Date.now() - started.current));
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [stage]);

  if (!stage) return null;
  return (
    <>
      <div className="busy-bar pointer-events-none fixed inset-x-0 top-0 z-[300] h-[3px] overflow-hidden" role="progressbar" aria-label="Loading">
        <div className="busy-bar-fill h-full w-[30%] rounded-full" />
      </div>
      {stage === 2 && (
        <div className="pointer-events-none fixed inset-x-0 top-3 z-[300] flex justify-center px-4">
          <div className="busy-pill flex items-center gap-2.5 rounded-full border border-[var(--border-strong)] py-2 pl-3.5 pr-4 shadow-[0_8px_30px_rgba(0,0,0,0.12)]" role="status" aria-live="polite">
            <span className="flex items-end gap-[3px]" aria-hidden>
              <span className="busy-dot" />
              <span className="busy-dot" />
              <span className="busy-dot" />
            </span>
            <span key={words} className="busy-text text-[13px] font-medium text-[var(--text)]">{words}</span>
          </div>
        </div>
      )}
    </>
  );
}

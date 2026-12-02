"use client";

import { useEffect, useRef, useState } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Replace, Undo2, WholeWord, X } from "lucide-react";

export type FindOptions = { query: string; matchCase: boolean; wholeWord: boolean };

/**
 * Find & replace bar for Office files (like Word's Ctrl+H): type a word, step through the matches, replace one or all.
 * The file's editor does the searching; this bar only says what to look for and shows "2 of 5".
 */
export function FindReplaceBar({ replace: showReplace, count, at, lastReplaced, canUndo, onFind, onStep, onReplace, onReplaceAll, onUndo, onClose }: {
  /** show the Replace row (Ctrl+H) */
  replace: boolean;
  count: number;
  /** current match, 0-based (-1 = none) */
  at: number;
  /** how many the last Replace all changed (null = none yet) */
  lastReplaced: number | null;
  canUndo: boolean;
  onFind: (o: FindOptions) => void;
  onStep: (dir: 1 | -1) => void;
  onReplace: (withText: string) => void;
  onReplaceAll: (withText: string) => void;
  onUndo: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [withText, setWith] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [replaceRow, setReplaceRow] = useState(showReplace);
  const findRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setReplaceRow((r) => r || showReplace); (showReplace ? replaceRef : findRef).current?.focus(); findRef.current?.select(); }, [showReplace]);
  // search again as you type (and when an option changes)
  useEffect(() => { onFind({ query, matchCase, wholeWord }); }, [query, matchCase, wholeWord]); // eslint-disable-line react-hooks/exhaustive-deps
  // clear the marks when the bar closes
  useEffect(() => () => onFind({ query: "", matchCase: false, wholeWord: false }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const status = !query ? "" : count === 0 ? "No results" : `${at + 1} of ${count}`;
  const iconBtn = "rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] disabled:opacity-35";
  const toggle = (on: boolean) => `rounded-lg p-1.5 ${on ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "text-[var(--muted)] hover:bg-[var(--hover)]"}`;
  const field = "h-8 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--input)] px-2.5 text-[13.5px] outline-none focus:border-[var(--accent)]";

  return (
    <div className="space-y-2 border-b border-[var(--border)] bg-[var(--panel-solid)] px-3 py-2 md:px-5"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}>
      <div className="flex items-center gap-1.5">
        <button onClick={() => setReplaceRow((r) => !r)} title="Replace" aria-label="Show replace" className={toggle(replaceRow)}><Replace size={16} /></button>
        <input ref={findRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find" aria-label="Find" className={field}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onStep(e.shiftKey ? -1 : 1); } }} />
        <span className="w-[74px] shrink-0 text-center text-[12px] text-[var(--muted)]">{status}</span>
        <button onClick={() => setMatchCase((v) => !v)} title="Match case" aria-label="Match case" aria-pressed={matchCase} className={toggle(matchCase)}><CaseSensitive size={17} /></button>
        <button onClick={() => setWholeWord((v) => !v)} title="Whole words only" aria-label="Whole words only" aria-pressed={wholeWord} className={toggle(wholeWord)}><WholeWord size={17} /></button>
        <button onClick={() => onStep(-1)} disabled={!count} title="Previous (Shift+Enter)" aria-label="Previous match" className={iconBtn}><ChevronUp size={17} /></button>
        <button onClick={() => onStep(1)} disabled={!count} title="Next (Enter)" aria-label="Next match" className={iconBtn}><ChevronDown size={17} /></button>
        <button onClick={onClose} title="Close (Esc)" aria-label="Close find" className={iconBtn}><X size={17} /></button>
      </div>
      {replaceRow && (
        <div className="flex flex-wrap items-center gap-1.5 pl-[34px]">
          <input ref={replaceRef} value={withText} onChange={(e) => setWith(e.target.value)} placeholder="Replace with" aria-label="Replace with" className={field}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (count) onReplace(withText); } }} />
          <button onClick={() => onReplace(withText)} disabled={!count} className="h-8 rounded-lg border border-[var(--border-strong)] px-3 text-[13px] font-medium hover:bg-[var(--hover)] disabled:opacity-40">Replace</button>
          <button onClick={() => onReplaceAll(withText)} disabled={!count} className="h-8 rounded-lg bg-[var(--primary)] px-3 text-[13px] font-semibold text-[var(--on-primary)] hover:brightness-90 disabled:opacity-40">Replace all</button>
          {canUndo && <button onClick={onUndo} title="Undo the last replace" className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[13px] text-[var(--muted)] hover:bg-[var(--hover)]"><Undo2 size={15} /> Undo</button>}
          {lastReplaced !== null && <span className="text-[12px] text-[var(--muted)]">{lastReplaced === 0 ? "Nothing to replace" : `Replaced ${lastReplaced}`}</span>}
        </div>
      )}
    </div>
  );
}

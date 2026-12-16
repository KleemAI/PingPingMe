"use client";

import { useMemo, useState } from "react";
import { meetingParts, meetingCode } from "@/mobile/src/shared/meetings";
import { Bold, Code2, Italic, List, Quote, Strikethrough } from "lucide-react";
import { EMOJI, FOLD_FIRST, FOLD_STEP, STICKERS, fold, parse, stickerText, type Sticker } from "@/lib/chatFormat";

/** Message text with WhatsApp-style formatting, big emoji and stickers. */
export function RichText({ text }: { text: string }) {
  // long messages (up to 68,000 characters) are folded: "Read more" shows the next part
  const [limit, setLimit] = useState(FOLD_FIRST);
  const shown = useMemo(() => fold(text, limit), [text, limit]);
  const p = useMemo(() => parse(shown.text), [shown.text]);
  if (p.sticker) return <StickerView s={p.sticker} />;
  if (p.jumbo) return <span className="block text-[46px] leading-[56px]">{text.trim()}</span>;
  return (
    <span className="block break-words">
      {p.lines.map((l, i) => {
        const spans = l.spans.map((s, j) => {
          const cls = `${s.b ? "font-bold" : ""} ${s.i ? "italic" : ""} ${s.s ? "line-through" : ""}`.trim();
          return s.code
            ? <code key={j} className={`rounded bg-black/10 px-1 font-mono text-[0.92em] dark:bg-white/10 ${cls}`}>{s.text}</code>
            : <span key={j} className={cls || undefined}>{meetingParts(s.text).map((part,k)=>k%2
              ? <a key={k} href={"/meet#"+meetingCode(part)} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()} className="font-semibold underline">Preview call</a>
              : part)}</span>;
        });
        if (l.kind === "quote") return <span key={i} className="my-0.5 block border-l-[3px] border-[var(--accent)] pl-2 text-[var(--muted)]">{spans}</span>;
        if (l.kind === "bullet" || l.kind === "number") return <span key={i} className="flex gap-1.5 pl-0.5"><span className="min-w-[14px]">{l.kind === "bullet" ? "•" : `${l.n}.`}</span><span className="min-w-0">{spans}</span></span>;
        if (l.kind === "code") return <span key={i} className="block bg-black/10 px-1.5 font-mono text-[0.92em] whitespace-pre-wrap dark:bg-white/10">{l.spans[0]?.text || " "}</span>;
        return <span key={i} className="block min-h-[1em] whitespace-pre-wrap">{spans}</span>;
      })}
      {shown.more && (
        <button type="button" onClick={() => setLimit((l) => (l === FOLD_FIRST ? FOLD_STEP : l + FOLD_STEP))}
          className="mt-0.5 font-semibold text-[var(--accent)] hover:underline">Read more</button>
      )}
    </span>
  );
}

export function StickerView({ s, small }: { s: Sticker; small?: boolean }) {
  if (!s.label) return <span className={`block ${small ? "text-[32px] leading-[40px]" : "text-[72px] leading-[84px]"}`}>{s.emoji}</span>;
  return (
    <span className={`flex flex-col items-center font-extrabold text-gray-800 ${small ? "rounded-xl px-1.5 py-1.5 text-[10.5px]" : "min-w-[130px] -rotate-2 rounded-2xl px-4 py-3 text-[16px] shadow-sm"}`} style={{ background: s.color ?? "#e5e7eb" }}>
      <span className={small ? "text-[22px] leading-7" : "text-[44px] leading-[52px]"}>{s.emoji}</span>
      <span className="text-center leading-tight">{s.label}</span>
    </span>
  );
}

/** A sticker or 1–3 emoji on its own — shown without a bubble. */
export const isBare = (text: string) => { const p = parse(text); return !!(p.sticker || p.jumbo); };

const RECENT_KEY = "bm-recent-emoji";
const readRecent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); } catch { return []; } };

/** Emoji + sticker picker (pops up above the message box). */
export function EmojiPanel({ onEmoji, onSticker }: { onEmoji: (e: string) => void; onSticker?: (text: string) => void }) {
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [tab, setTab] = useState(recent.length ? "recent" : EMOJI[0].id);
  const tabs = [...(recent.length ? [{ id: "recent", icon: "🕘", label: "Recent" }] : []), ...EMOJI, ...(onSticker ? [{ id: "stickers", icon: "🏷️", label: "Stickers" }] : [])];
  const list = tab === "recent" ? recent : EMOJI.find((e) => e.id === tab)?.list ?? [];
  const pick = (e: string) => {
    const next = [e, ...recent.filter((x) => x !== e)].slice(0, 32);
    setRecent(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch {}
    onEmoji(e);
  };
  return (
    <div className="animate-pop absolute bottom-full left-3 z-20 mb-2 w-[min(94vw,360px)] overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--panel-solid)] shadow-xl" onMouseDown={(e) => e.preventDefault()}>
      <div className="flex overflow-x-auto border-b border-[var(--border)] px-1">
        {tabs.map((t) => (
          <button key={t.id} type="button" title={t.label} onClick={() => setTab(t.id)}
            className={`shrink-0 border-b-2 px-2.5 py-1.5 text-[19px] ${tab === t.id ? "border-[var(--accent)]" : "border-transparent opacity-70 hover:opacity-100"}`}>{t.icon}</button>
        ))}
      </div>
      <div className="scroll-thin grid h-56 auto-rows-min overflow-y-auto p-1.5" style={{ gridTemplateColumns: tab === "stickers" ? "repeat(4, minmax(0, 1fr))" : "repeat(8, minmax(0, 1fr))" }}>
        {tab === "stickers" && onSticker
          ? STICKERS.map((s) => (
            <button key={s.id} type="button" title={s.label ?? s.emoji} onClick={() => onSticker(stickerText(s))} className="flex h-[78px] items-center justify-center rounded-lg p-1 hover:bg-[var(--hover)]">
              <StickerView s={s} small />
            </button>
          ))
          : list.map((e) => (
            <button key={e} type="button" onClick={() => pick(e)} className="rounded-md py-1 text-[24px] leading-8 hover:bg-[var(--hover)]">{e}</button>
          ))}
      </div>
      {tab === "stickers" && <p className="px-3 pb-2 text-[11.5px] text-[var(--muted)]">Click a sticker to send it.</p>}
    </div>
  );
}

const formatTools = [
  { mark: "*", label: "Bold", Icon: Bold, shortcut: "Ctrl+B" },
  { mark: "_", label: "Italic", Icon: Italic, shortcut: "Ctrl+I" },
  { mark: "~", label: "Strikethrough", Icon: Strikethrough, shortcut: "" },
  { mark: "`", label: "Monospace", Icon: Code2, shortcut: "" },
  { mark: "> ", label: "Quote", Icon: Quote, shortcut: "" },
  { mark: "- ", label: "Bulleted list", Icon: List, shortcut: "" },
] as const;

export function FormatBar({ onFormat }: { onFormat: (mark: string) => void }) {
  return (
    <div role="group" aria-label="Message formatting"
      className="mb-2 flex w-fit max-w-full items-center rounded-full border border-[var(--border)] bg-[var(--input)] p-1 shadow-sm">
      {formatTools.map(({ mark, label, Icon, shortcut }) => (
        <div key={mark} className="flex min-w-0 items-center">
          {mark === "> " && <span className="mx-1 h-5 w-px shrink-0 bg-[var(--border)]" />}
          <button type="button" aria-label={label} title={shortcut ? `${label} (${shortcut})` : label}
            onMouseDown={(event) => event.preventDefault()} onClick={() => onFormat(mark)}
            className="grid size-10 min-w-0 place-items-center rounded-full transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] active:bg-[var(--accent-soft)] active:text-[var(--accent-strong)]">
            <Icon size={18} strokeWidth={mark === "*" ? 3 : 2} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

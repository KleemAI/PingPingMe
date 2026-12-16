"use client";

import { useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, Circle, CircleCheck, Plus, X } from "lucide-react";
import { MAX_OPTIONS, pollError, pollText, voteText, type Poll } from "@/mobile/src/shared/polls";

export function PollEditor({ close, send }: { close: () => void; send: (text: string) => Promise<unknown> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const field = "min-w-0 w-full rounded-xl border border-[var(--border)] bg-[var(--input)] p-3 text-base focus:outline-[var(--accent)]";
  return <dialog ref={dialog} aria-label="Create poll" onCancel={close}
    className="m-auto w-[min(92vw,440px)] rounded-3xl bg-[var(--panel-solid)] p-5 text-[var(--text)] shadow-xl backdrop:bg-black/50">
    <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault(); e.stopPropagation();
      const problem = pollError(question, options);
      if (problem) return setError(problem);
      if (busy) return;
      setBusy(true);
      try { await send(pollText(question, options)); close(); }
      catch { setError("Couldn’t send poll. Try again."); setBusy(false); }
    }}>
      <div className="flex items-center gap-2"><ChartNoAxesColumn className="text-[var(--accent-strong)]"/>
        <h2 className="flex-1 text-xl font-semibold">Create poll</h2>
        <button type="button" aria-label="Close poll" className="p-3" onClick={close}><X size={20}/></button>
      </div>
      <label className="grid gap-2 font-medium">Question<input autoFocus className={field} maxLength={160} placeholder="Ask a question" value={question} onChange={e => setQuestion(e.target.value)}/></label>
      <strong className="mt-1 text-sm">Options</strong>
      {options.map((o,i) => <div key={i} className="flex items-center">
        <input aria-label={`Option ${i+1}`} placeholder={`Option ${i+1}`} className={field} value={o} maxLength={80}
          onChange={e => setOptions(options.map((v,j) => i===j ? e.target.value : v))}/>
        {options.length > 2 && <button type="button" aria-label={`Remove option ${i+1}`} className="p-3" onClick={() => setOptions(options.filter((_,j)=>j!==i))}><X size={18}/></button>}
      </div>)}
      {options.length < MAX_OPTIONS && <button type="button" className="flex min-h-11 items-center gap-2 text-[var(--accent-strong)]" onClick={() => setOptions([...options,""])}><Plus size={18}/>Add option</button>}
      <p className="text-sm text-[var(--muted)]">One choice per person. Votes are visible as chat replies.</p>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="min-h-12 rounded-xl bg-[var(--text)] font-semibold text-[var(--panel-solid)]">Send poll</button>
    </form>
  </dialog>;
}

export function PollCard({ poll, vote }: { poll: Poll; vote?: (text: string) => Promise<void> }) {
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  return <div className="w-[min(58vw,280px)] max-w-full space-y-2 whitespace-normal">
    <div className="text-xs font-semibold text-[var(--accent-strong)]">POLL · SINGLE CHOICE</div>
    <strong className="block break-words">{poll.question}</strong>
    {poll.options.map((o,i) => {
      const Icon = poll.mine === i ? CircleCheck : Circle;
      return <button type="button" key={o} disabled={!vote || busy} aria-pressed={poll.mine === i}
        className="block min-h-12 w-full rounded-lg p-1 text-left enabled:hover:bg-[var(--hover)]"
        onClick={async e => {
          e.stopPropagation(); setBusy(true); setFailed(false);
          try { await vote?.(voteText(poll,i)); } catch { setFailed(true); } finally { setBusy(false); }
        }}>
        <span className="flex items-center gap-2"><Icon size={18} className="shrink-0 text-[var(--accent-strong)]"/><span className="min-w-0 flex-1 break-words">{o}</span>{poll.counts[i]}</span>
        <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--border)]"><span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: (poll.counts[i]*100/(poll.total||1))+"%" }}/></span>
      </button>;
    })}
    <div className="text-xs text-[var(--muted)]">{poll.total} vote{poll.total===1?"":"s"}{vote && (poll.mine === undefined ? " · Votes are public in this chat" : " · Tap your choice to withdraw")}</div>
    {failed && <p role="alert">Vote failed. Try again.</p>}
  </div>;
}

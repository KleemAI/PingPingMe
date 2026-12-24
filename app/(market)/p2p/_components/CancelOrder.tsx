"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Package, TriangleAlert } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { inr } from "@/mobile/src/shared/p2pMoney";
import { cancellationLimit, cancellationPrompt as prompt } from "@/mobile/src/shared/p2pCancellation";
import type { P2POrder, P2PState } from "@/lib/p2p/types";

type Props = { order: P2POrder; market: P2PState; onConfirm: () => Promise<unknown> };

export function CancelOrder({ order, market, onConfirm }: Props) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const amount = inr(order.amount);
  const policy = market.cancellations;
  const limit = cancellationLimit(policy);
  const send = async () => {
    if (!open || sending) return;
    setSending(true);
    setOpen(false);
    try { await onConfirm(); } finally { setSending(false); }
  };

  return (
    <>
      <Button type="button" variant="outline" aria-haspopup="dialog" disabled={sending} onClick={() => setOpen(true)}>
        {prompt.cancel}
      </Button>
      {open && createPortal(
        <Modal open title={prompt.title} onClose={() => setOpen(false)}>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--panel-2)] p-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex min-w-0 flex-[1_1_9rem] items-center gap-2.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                  <Package aria-hidden size={21} />
                </span>
                <div className="min-w-0">
                  <p className="line-clamp-2 text-[15px] font-semibold [overflow-wrap:anywhere]">{order.product}</p>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">{order.ref}</p>
                </div>
              </div>
              <p className="ml-auto text-lg font-bold tabular-nums">{amount}</p>
            </div>
          </div>
          <div className="mt-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
              <span>Your cancellations today</span>
              <span className={`rounded-full px-2.5 py-1 text-[13px] tabular-nums ${limit.nearLimit ? "bg-[var(--note)] text-amber-800 dark:text-amber-300" : "bg-[var(--accent-soft)] text-[var(--accent-strong)]"}`}>{limit.count}</span>
            </div>
            <div className="flex gap-1.5" aria-hidden>
              {Array.from({ length: policy.limit }, (_, i) => (
                <span key={i} className={`h-1.5 flex-1 rounded-full ${i >= policy.today ? "bg-[var(--border-strong)]" : limit.nearLimit ? "bg-amber-500" : "bg-[var(--accent-strong)]"}`} />
              ))}
            </div>
            <p className={`flex gap-2 text-[13px] leading-5 ${limit.nearLimit ? "font-semibold text-amber-800 dark:text-amber-300" : "text-[var(--muted)]"}`}>
              {limit.nearLimit && <TriangleAlert aria-hidden size={16} className="mt-0.5 shrink-0" />}
              {limit.message}
            </p>
          </div>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Button type="button" variant="outline" className="min-h-12 grow basis-32" onClick={() => setOpen(false)}>{prompt.keep}</Button>
            <Button type="button" variant="danger" className="min-h-12 grow basis-32 bg-rose-700!" onClick={send}>{prompt.cancel}</Button>
          </div>
        </Modal>, document.body,
      )}
    </>
  );
}

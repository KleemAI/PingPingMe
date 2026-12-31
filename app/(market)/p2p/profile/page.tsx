"use client";

import Link from "next/link";
import { useState } from "react";
import { BadgeCheck, Wallet } from "lucide-react";
import { completionText, positiveText, useP2P } from "@/lib/p2p/store";
import { Avatar, Button, Card, Field, inputCls } from "@/components/ui";
import { Stat } from "../_components/bits";

const KIND_LABEL = { team: "Team member", reseller: "Reseller", customer: "Customer" } as const;

/** Where buyers send money. Shown only to the buyer of an open order — never on the public market. */
function PayToCard() {
  const { me, setPayTo } = useP2P();
  const [f, setF] = useState({ upi: me.payTo?.upi ?? "", bank: me.payTo?.bank ?? "", accountName: me.payTo?.accountName ?? me.name });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF((x) => ({ ...x, [k]: e.target.value })); setMsg(null); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await setPayTo({ upi: f.upi.trim() || undefined, bank: f.bank.trim() || undefined, accountName: f.accountName.trim() });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "Saved" } : { ok: false, text: r.error });
  };
  return (
    <Card title={<span className="flex items-center gap-2"><Wallet size={16} /> Where buyers pay you</span>} className="text-[14px]">
      <form onSubmit={save} className="space-y-3 p-4" noValidate>
        <p className="text-[13px] text-[var(--muted)]">Buyers see your account name and the payment details for their selected method while an order is open. You can change those details once the order closes.</p>
        <Field label="UPI ID"><input value={f.upi} onChange={set("upi")} placeholder="name@bank" maxLength={100} className={`${inputCls} h-10`} /></Field>
        <Field label="Bank account (optional)" hint="Enter your full account number, a space and the IFSC."><input value={f.bank} onChange={set("bank")} maxLength={100} className={`${inputCls} h-10`} /></Field>
        <Field label="Account holder name"><input value={f.accountName} onChange={set("accountName")} maxLength={100} className={`${inputCls} h-10`} /></Field>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-[var(--success)]" : "text-[var(--danger)]"}`}>{msg.text}</p>}
        <Button type="submit" disabled={busy} className="!h-10">Save payment details</Button>
      </form>
    </Card>
  );
}

export default function P2PProfile() {
  const { s, me, canSell } = useP2P();
  const mine = s.orders.filter((o) => o.buyerId === s.meId || o.sellerId === s.meId);
  const done = mine.filter((o) => o.status === "completed").length;
  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <Avatar name={me.name} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">{me.name} {me.verified && <BadgeCheck size={20} className="text-[var(--accent-strong)]" aria-label="Verified" />}</h1>
          <p className="text-sm text-[var(--muted)]">{KIND_LABEL[me.kind]} · P2P member since {new Date(me.joinedAt).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</p>
        </div>
        <div className="flex gap-2 text-[13px]">
          <span className="chip-on rounded-full px-3 py-1 font-semibold">Can buy</span>
          <span className={`rounded-full px-3 py-1 font-semibold ${canSell ? "chip-on" : "border border-amber-400/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"}`}>{canSell ? "Can sell" : "Selling locked"}</span>
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Completed trades" value={me.trades.toLocaleString("en-IN")} />
        <Stat label="Completion rate" value={completionText(me)} />
        <Stat label="Positive feedback" value={positiveText(me)} />
        <Stat label="Completed / all orders" value={`${done} / ${mine.length}`} />
      </div>
      <Link className="block p-3 font-semibold" href="/p2p/advertising?privacy=1">Ad privacy & interests →</Link>
      <PayToCard />
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Ban, MessageCircle, Search, ShieldAlert, UserCheck } from "lucide-react";
import { useTeam } from "@/lib/client/store";
import { Avatar, Button, Empty, Modal, PageHeader, Pill, Tabs, inputCls } from "@/components/ui";
import { ask } from "@/components/Confirm";
import type { User } from "@/lib/types";
import { accessLabels, accessOptions, customerAccess, type CustomerAccess } from "@/mobile/src/shared/customerAccess";

type F = "pending" | "verified" | "all" | "suspended";

/**
 * Self-registered customers. Verification is manual: check the customer (call / email / documents),
 * then press Verify. Only verified customers can sell on the P2P market; everyone can buy.
 */
export default function CustomersPage() {
  const { team, act } = useTeam();
  const customers = useMemo(() => team?.db.customers ?? [], [team]);
  const [f, setF] = useState<F>("pending");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [target, setTarget] = useState<User>();
  const [selection, setSelection] = useState<CustomerAccess>();
  const admin = team?.me.role === "admin";
  const options = target ? accessOptions(customerAccess(target)) : [];
  const selected = options.find(o => o.id === selection);

  const changeAccess = async () => {
    if (!admin || !target || !selected || busy) return;
    setBusy(target.id);
    try {
      await act("customer.access", { id: target.id, expected: customerAccess(target), access: selected.id },
        selected.id === "active" ? "Access restored" : accessLabels[selected.id]);
      setTarget(undefined);
    } catch { /* act shows the error */ }
    finally { setBusy(null); }
  };

  const list = customers
    .filter((c) => f === "suspended" ? customerAccess(c) !== "active" : f === "all" || (f === "verified" ? c.verified : !c.verified))
    .filter((c) => !q.trim() || `${c.name} ${c.email}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

  const tabs: { id: F; label: string; count: number }[] = [
    { id: "pending", label: "Not verified", count: customers.filter((c) => !c.verified).length },
    { id: "verified", label: "Verified", count: customers.filter((c) => c.verified).length },
    { id: "all", label: "All", count: customers.length },
    ...(admin ? [{ id: "suspended" as const, label: "Suspended", count: customers.filter(c => customerAccess(c) !== "active").length }] : []),
  ];

  const setVerified = async (id: string, name: string, verified: boolean) => {
    if (!verified && !(await ask({ title: `Remove verification for ${name}?`, message: "They will no longer be able to sell.", ok: "Remove", danger: true }))) return;
    setBusy(id);
    try { await act("customer.verify", { id, verified }, verified ? `${name} is verified — can now sell` : `Verification removed for ${name}`); }
    catch { /* toast already shown */ }
    finally { setBusy(null); }
  };

  const router = useRouter();
  const openChat = (id: string, name: string) => {
    router.push("/people?" + new URLSearchParams({u:id, name, role:"customer"}));
  };
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Customers" subtitle={admin ? "Manage seller verification and customer access." : "Review customers and seller verification."} />
      <div className="flex flex-wrap items-center gap-3">
        <Tabs tabs={tabs} value={f} onChange={setF} />
        <label className="relative ml-auto w-full max-w-xs">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search customers" className={`${inputCls} pl-9`} />
        </label>
      </div>
      <div className="glass overflow-hidden rounded-2xl">
        {list.length === 0 && <Empty icon={UserCheck} title={f === "pending" ? "Nobody is waiting for verification" : "No customers here"} text="New sign-ups appear here straight away." />}
        {list.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-4 py-3 last:border-0">
            <Avatar name={c.name} size={40} />
            <div className="min-w-[200px] flex-1">
              <div className="flex items-center gap-1.5 text-[14.5px] font-semibold">{c.name}{c.verified && <BadgeCheck size={16} className="text-[var(--accent-strong)]" aria-label="Verified" />}</div>
              <div className="text-[13px] text-[var(--muted)]">{c.email}{c.createdAt ? ` · signed up ${new Date(c.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}</div>
            </div>
            {customerAccess(c) !== "active" && <Pill tone="red">{accessLabels[customerAccess(c)]}</Pill>}
            {c.verified
              ? <Pill tone="green"><BadgeCheck size={12} /> Verified</Pill>
              : <Pill tone="amber"><ShieldAlert size={12} /> Not verified</Pill>}
            <Button variant="outline" size="sm" disabled={!c.active || busy === c.id} onClick={() => openChat(c.id,c.name)} title="Private chat with this customer">
              <MessageCircle size={14} /> Message
            </Button>
            {team?.sellerReviewEnabled && (!c.verified || team.me.role !== "admin")
              ? team.me.role === "admin" && <Button size="sm" variant="outline" onClick={() => router.push("/p2p/verification")}>Seller reviews</Button>
              : c.verified
              ? <Button variant="outline" size="sm" disabled={busy === c.id} onClick={() => setVerified(c.id, c.name, false)}>Remove verification</Button>
              : <Button size="sm" disabled={busy === c.id} onClick={() => setVerified(c.id, c.name, true)}><BadgeCheck size={14} /> Verify seller</Button>}
            {admin && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => { setSelection(undefined); setTarget(c); }}>
              <Ban size={14} /> {customerAccess(c) === "active" ? "Suspend" : "Manage access"}
            </Button>}
          </div>
        ))}
      </div>
      <p className="text-[12.5px] text-[var(--muted)]">Seller applications are reviewed in Market → Verification. Changes are saved in the activity log.</p>
      {admin && target && <Modal open onClose={() => { if (!busy) setTarget(undefined); }} title="Customer access">
        <div className="mb-4 flex items-center gap-3">
          <Avatar name={target.name} size={42} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{target.name}</div>
            <div className="truncate text-sm text-[var(--muted)]">{target.email}</div>
          </div>
          <Pill tone={customerAccess(target) === "active" ? "green" : "red"}>{accessLabels[customerAccess(target)]}</Pill>
        </div>
        <fieldset disabled={!!busy} className="space-y-2">
          <legend className="sr-only">Choose customer access</legend>
          {options.map(option => <label key={option.id} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 ${selection === option.id ? "border-[var(--accent)] bg-[var(--active)]" : "border-[var(--border)] hover:bg-[var(--hover)]"}`}>
            <input className="mt-1 size-4 shrink-0 accent-[var(--accent)]" type="radio" name="access" checked={selection === option.id} onChange={() => setSelection(option.id)} />
            <span><span className="block text-sm font-semibold">{option.title}</span>
              <span className="mt-1 block text-[13px] leading-5 text-[var(--muted)]">{option.description}</span></span>
          </label>)}
        </fieldset>
        <p className="my-4 text-[13px] text-[var(--muted)]">Suspensions last until an admin restores access.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={!!busy} onClick={() => setTarget(undefined)}>Cancel</Button>
          <Button variant={selection && selection !== "active" ? "danger" : "primary"} disabled={!selected || !!busy} onClick={changeAccess}>
            {busy ? "Saving…" : selected?.action ?? "Confirm"}
          </Button>
        </div>
      </Modal>}
    </div>
  );
}

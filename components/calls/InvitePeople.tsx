import { useEffect, useState } from "react";
import { callsApi as calls } from "@/lib/client/calls/api";
import type { CallView } from "@/lib/types";

type Person = { id: string; name: string; username?: string };

export function InvitePeople({ call }: { call: CallView }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Person[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      setMessage("Searching…");
      setRows([]);
      calls.invitees(call.id, query).then(({people}) => {
        if (!live) return;
        setRows(people);
        setMessage(people.length ? "" : query || call.groupId ? "No available matches" : "Search by name or username");
      }).catch(err => { if (live) setMessage(err.message); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [call.id, call.groupId, query]);

  async function invite(person: Person) {
    setBusy(person.id);
    try {
      await calls.invite(call.id, person.id);
      setRows(list => list.filter(p => p.id !== person.id));
      setMessage("Invited " + person.name);
    } catch (err) { setMessage(err instanceof Error ? err.message : "Invitation failed"); }
    finally { setBusy(""); }
  }

  return <section className="mt-3 space-y-2 border-t border-white/10 pt-3">
    <h4 className="font-semibold text-blue-200">Add people</h4>
    <input aria-label="Search people" placeholder="Name or @username" value={query} onChange={e=>setQuery(e.target.value)}
      className="w-full rounded-xl bg-white/10 px-3 py-3 text-white placeholder:text-slate-300"/>
    <p role="status" className="text-xs text-slate-300">{message}</p>
    {rows.map(p=><div key={p.id} className="flex items-center gap-2">
      <div className="min-w-0 flex-1 truncate">{p.name}{p.username && <div className="text-xs text-slate-400">@{p.username}</div>}</div>
      <button aria-label={"Invite "+p.name} disabled={!!busy} onClick={()=>void invite(p)}
        className="rounded-full bg-blue-400/20 px-4 py-3 font-semibold text-blue-200 hover:bg-blue-400/30 disabled:opacity-60">{busy===p.id?"Calling…":"Invite"}</button>
    </div>)}
  </section>;
}

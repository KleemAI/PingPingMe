"use client";

import Link from "next/link";
import { useMemo } from "react";
import { usePersonalChats } from "@/components/People";
import { Avatar } from "@/components/ui";
import { CallHeaderButtons } from "@/components/calls/CallButtons";
import { callDirectory } from "@/mobile/src/shared/calls";

export default function Calls() {
  const { chats, groups } = usePersonalChats();
  const peers = useMemo(() => callDirectory(chats, groups), [chats, groups]);
  return <section className="mx-auto max-w-3xl p-4">
    <h1 className="mb-4 text-2xl font-semibold">Calls</h1>
    <div className="glass divide-y divide-[var(--border)] rounded-2xl">
      {!peers.length && <p className="p-6 text-[var(--muted)]">{chats ? "Start a personal or group chat to call here." : "Loading chats…"}</p>}
      {peers.map(({ id, name, target, at, subtitle }) => (
        <div key={target.type + id} className="flex items-center gap-3 p-3">
          <Link className="flex min-w-0 flex-1 items-center gap-3" href={"/inbox/customer?" + (target.type === "group" ? "g=" + id : "p=" + target.userId)}>
            <Avatar name={name} group={target.type === "group"} size={50} />
            <div className="min-w-0"><div className="truncate font-semibold">{name}</div>
              <div className="text-sm text-[var(--muted)]">{subtitle}{at ? " · " + new Date(at).toLocaleString() : ""}</div>
            </div>
          </Link>
          <CallHeaderButtons target={target} />
        </div>
      ))}
    </div>
  </section>;
}

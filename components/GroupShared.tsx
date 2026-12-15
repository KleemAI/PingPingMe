"use client";

import { useMemo, useState } from "react";
import { FileText, Images, Link2 } from "lucide-react";
import { plain } from "@/lib/chatFormat";
import { filesOf, openMessage } from "@/lib/client/e2e";
import { useStore } from "@/lib/client/store";
import type { MyDevice } from "@/lib/e2eCore";
import { listTime } from "@/lib/format";
import type { Attachment, GroupChat } from "@/lib/types";
import { AttachmentChip, Empty, Modal } from "./ui";

const tabs = {
  media: { label: "Media", icon: Images, empty: "No shared photos or videos" },
  links: { label: "Links", icon: Link2, empty: "No shared links" },
  docs: { label: "Docs", icon: FileText, empty: "No shared documents" },
} as const;

type Category = keyof typeof tabs;
type SharedItem = { id: string; date: number; author: string; expiresAt?: number } & (
  { file: Attachment } | { url: URL }
);

function linksIn(text: string) {
  const links = new Map<string, URL>();
  for (const [match] of plain(text).matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi)) {
    let address = match.replace(/[.,!?;:\]}]+$/, "");
    const excessClosers = address.split(")").length - address.split("(").length;
    const trailingClosers = address.match(/\)+$/)?.[0].length ?? 0;
    if (excessClosers > 0 && trailingClosers) address = address.slice(0, -Math.min(excessClosers, trailingClosers));
    if (/^www\./i.test(address)) address = `https://${address}`;
    if (address.includes("\\")) continue;
    try {
      const url = new URL(address);
      if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) links.set(url.href, url);
    } catch { /* Ignore text that does not form a URL. */ }
  }
  return links.values();
}

export function GroupShared({ group, device, recentOnly, onClose }: { group: GroupChat; device: MyDevice | null; recentOnly: boolean; onClose: () => void }) {
  const { now } = useStore();
  const [category, setCategory] = useState<Category>("media");
  const shared = useMemo(() => {
    const result: Record<Category, SharedItem[]> = { media: [], links: [], docs: [] };
    for (const message of [...group.messages].reverse()) {
      if (message.deleted || message.viewOnce || message.system) continue;
      const body = message.e2e ? openMessage(message.id, message.e2e, device) : null;
      if (message.e2e && !body) continue;
      const meta = { date: message.createdAt, author: message.authorName, expiresAt: message.expiresAt };
      const files = message.e2e ? filesOf(body, message.attachments) : message.attachments;
      for (const [index, file] of files.entries()) {
        const kind = /^(image|video)\//i.test(file.mime) ? "media" : "docs";
        result[kind].push({ ...meta, id: `${message.id}:${index}`, file });
      }
      for (const url of linksIn(body?.text ?? message.text)) result.links.push({ ...meta, id: `${message.id}:${url.href}`, url });
    }
    return result;
  }, [group.messages, device]);
  const items = shared[category].filter((item) => !item.expiresAt || item.expiresAt > now);
  const current = tabs[category];

  return (
    <Modal open onClose={onClose} title="Media, links and docs" wide>
      <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-[var(--panel-2)] p-1" role="group" aria-label="Shared item type">
        {(Object.keys(tabs) as Category[]).map((key) => {
          const { icon: Icon, label } = tabs[key];
          return <button key={key} type="button" aria-pressed={category === key} onClick={() => setCategory(key)}
            className={`flex items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium ${category === key ? "bg-[var(--panel-solid)] text-[var(--text)] shadow-sm" : "text-[var(--muted)] hover:bg-[var(--hover)]"}`}>
            <Icon size={16} aria-hidden /> {label}
          </button>;
        })}
      </div>
      {recentOnly && <p className="mb-3 text-xs text-[var(--muted)]">Showing items shared in recent messages.</p>}
      {items.length ? (
        <ul className={category === "media" ? "grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4" : "space-y-2"}>
          {items.map((item) => (
            <li key={item.id} className="min-w-0 overflow-hidden rounded-xl border border-[var(--border)] px-3 py-2">
              {"url" in item ? (
                <a className="flex min-w-0 items-center gap-3 rounded-md hover:bg-[var(--hover)]" href={item.url.href} target="_blank" rel="noopener noreferrer">
                  <Link2 size={18} className="shrink-0 text-[var(--accent-strong)]" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{item.url.hostname}</span>
                    <span className="block truncate text-xs text-[var(--muted)]">{item.url.href}</span>
                  </span>
                </a>
              ) : <AttachmentChip a={item.file} />}
              <p className="mt-1 truncate text-xs text-[var(--muted)]">{item.author} · {listTime(item.date)}</p>
            </li>
          ))}
        </ul>
      ) : <Empty icon={current.icon} title={current.empty} />}
    </Modal>
  );
}

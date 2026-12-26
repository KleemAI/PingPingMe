"use client";

import Link from "next/link";
import { Store } from "lucide-react";
import type { ShopThread } from "@/mobile/src/shared/chatShop";

export function ShopThreads({ threads }: { threads: ShopThread[] }) {
  return <>{threads.map(thread => {
    const last = thread.messages.at(-1);
    const href = "/p2p/shop-chat/" + encodeURIComponent(thread.sellerId) +
      (thread.asSeller ? "?buyer=" + encodeURIComponent(thread.buyerId) : "");
    return <li key={href}>
      <Link href={href} className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--hover)]">
        <span className="rounded-full bg-[var(--accent-soft)] p-3 text-[var(--accent-strong)]"><Store size={18}/></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold">{thread.name}</span>
          <span className="truncate text-sm text-[var(--muted)]">
            <span className="text-[var(--accent-strong)]">{thread.asSeller ? "Shop enquiry" : "Shop"}</span> · {last?.text || "Attachment"}
          </span>
        </span>
      </Link>
    </li>;
  })}</>;
}

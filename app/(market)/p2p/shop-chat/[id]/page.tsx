"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Composer, MessageList } from "@/components/Thread";
import { ChevronLeft, Store } from "lucide-react";
import { ShopMenu, ShopMessage } from "@/components/ShopMenu";
import { useStore } from "@/lib/client/store";
import { useP2P } from "@/lib/p2p/store";
import { usePersonalChats } from "@/components/People";
import { useStandaloneShop, type ShopThread } from "@/mobile/src/shared/chatShop";
import { shopChatMode } from "@/mobile/src/shared/sellerShop";

export default function ShopChatPage() {
  const { id } = useParams<{ id: string }>();
  const { me, merchant } = useP2P();
  const { shopChats, chats } = usePersonalChats();
  const seller = merchant(id);
  const query = useSearchParams();
  const buyerId = id === me.id ? query.get("buyer") : me.id;
  const thread = shopChats.find(x => x.buyerId === buyerId && x.sellerId === id);
  if (!buyerId || (!thread && (!seller || shopChatMode(me, seller) !== "shopping"))) {
    return chats === null ? null : <div className="p-6 text-center">This shop chat is unavailable. <Link className="underline" href="/p2p">Back to Market</Link></div>;
  }
  return <ShoppingChat key={me.id + "/" + id + "/" + buyerId} id={id} buyerId={buyerId} name={thread?.name ?? seller!.name} thread={thread} />;
}

function ShoppingChat({ id, name, buyerId, thread }: { id: string; name: string; buyerId: string; thread?: ShopThread }) {
  const { act } = useStore();
  const router = useRouter();
  const path = "/p2p/merchant/" + encodeURIComponent(id);
  const { menu, messages, sendMessage } = useStandaloneShop(id, buyerId, act,
    tab => router.push(path + "?tab=" + tab), thread);
  return <section className="mx-auto flex h-[calc(100dvh-11rem)] min-h-96 max-w-2xl flex-col overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--panel-solid)] shadow-sm">
    <header className="flex items-center gap-3 border-b border-[var(--border)] p-3">
      <button onClick={() => router.back()} aria-label="Back" className="rounded-full p-2 hover:bg-[var(--hover)]"><ChevronLeft size={20} /></button>
      <span className="rounded-full bg-[var(--accent-soft)] p-2.5 text-[var(--accent-strong)]"><Store size={21}/></span>
      <div><h1 className="font-semibold">{name}</h1><p className="text-xs text-[var(--accent-strong)]">{thread?.asSeller ? "Shop enquiry" : "Shop menu"}</p></div>
    </header>
    <MessageList messages={messages} shopMenu={menu} showAuthor={false} side={m => m.direction === "out" ? "right" : "left"}
      renderShop={message => <ShopMessage message={message} menu={menu} />} />
    <Composer draftId={"shop:" + id + ":" + buyerId} shopMenu={menu}
      modes={[{ id: "shop", kind: "customer", label: "Message", hint: "Shop chat with " + name }]} onSend={sendMessage} />
    <ShopMenu menu={menu} />
  </section>;
}

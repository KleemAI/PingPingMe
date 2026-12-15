import { attachmentLabel } from "@/shared/chatList";
import { router } from "expo-router";
import { useCustomer } from "@/lib/store";
import { plain } from "@/lib/chatFormat";
import { useTeamChatSeen } from "@/lib/seen";
import { PeopleList } from "@/components/PeopleList";

/** Chats tab (like WhatsApp): search people, our team's chat pinned on top, then your personal chats. */
export default function CustomerChats() {
  const { cs, now } = useCustomer();
  const { seen } = useTeamChatSeen();
  const visible = cs.messages.filter((m) => !m.disappeared && (!m.expiresAt || m.expiresAt > now));
  const last = visible.at(-1);
  const unread = visible.filter((m) => m.direction === "out" && m.createdAt > seen).length;
  const sub = last
    ? `${last.direction === "in" ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : last.text ? plain(last.text) : attachmentLabel(last.attachments)}`
    : "Ask us anything — products, prices, orders";
  return <PeopleList pinned={{ name: cs.business.name === "Your Company" ? "pingpingme support" : cs.business.name, sub, time: last?.createdAt, unread: seen ? unread : 0, onPress: () => router.push("/shop/support") }} />;
}

import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Composer, MessageList } from "@/components/Thread";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { SafeAreaView } from "react-native-safe-area-context";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { ShopMenu, ShopMessage } from "@/components/p2p/ShopMenu";
import { Empty, T } from "@/components/ui";
import { useP2P } from "@/lib/p2p";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { usePersonalChats } from "@/lib/people";
import { useStandaloneShop, type ShopThread } from "@/shared/chatShop";
import { shopChatMode } from "@/shared/sellerShop";

export default function ShopChatScreen() {
  const { id, buyer } = useLocalSearchParams<{ id: string; buyer?: string }>();
  const { me, merchant } = useP2P();
  const { shopChats, chats } = usePersonalChats();
  const seller = merchant(id);
  const buyerId = id === me.id ? buyer : me.id;
  const thread = shopChats.find(x => x.buyerId === buyerId && x.sellerId === id);
  if (!buyerId || (!thread && (!seller || shopChatMode(me, seller) !== "shopping"))) {
    return chats === null ? null : <Empty icon="storefront-outline" title="This shop chat is unavailable" />;
  }
  return <ShoppingChat key={me.id + "/" + id + "/" + buyerId} id={id} buyerId={buyerId}
    name={thread?.name ?? seller!.name} thread={thread} />;
}

function ShoppingChat({ id, name, buyerId, thread }: { id: string; name: string; buyerId: string; thread?: ShopThread }) {
  const { act } = useStore();
  const { c } = useTheme();
  const header = useHeaderHeight();
  const { menu, messages, sendMessage } = useStandaloneShop(id, buyerId, act,
    tab => router.push({ pathname: "/p2p/merchant/[id]", params: { id, tab } }), thread);
  return <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: c.card }}>
    <Stack.Screen options={{ headerTitle: () => <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
      <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: c.accentSoft }}>
        <Ionicons name={thread?.asSeller ? "chatbubble-outline" : "storefront-outline"} size={20} color={c.accentStrong} />
      </View>
      <View style={{ flexShrink: 1 }}>
        <T weight="700" size={16} numberOfLines={1}>{name}</T>
        <T color={c.accentStrong} size={12} weight="600">{thread?.asSeller ? "Shop enquiry" : "Shop menu"}</T>
      </View>
    </View> }} />
    <ScreenKeyboardAvoidingView behavior="padding" keyboardVerticalOffset={header} style={{ flex: 1 }}>
      <MessageList messages={messages} shopMenu={menu} showAuthor={false} side={m => m.direction === "out" ? "right" : "left"}
        renderShop={message => <ShopMessage message={message} menu={menu} />} />
      <Composer draftId={"shop:" + id + ":" + buyerId} shopMenu={menu}
        modes={[{ id: "shop", kind: "customer", label: "Message", hint: "Shop chat with " + name }]} onSend={sendMessage} />
      <ShopMenu menu={menu} />
    </ScreenKeyboardAvoidingView>
  </SafeAreaView>;
}

import { useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, View } from "react-native";
import { router, usePathname, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePersonalChats } from "@/lib/people";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { openMessage, useE2E } from "@/lib/e2e";
import { alertTracker, bannerPreview, incomingMessages, type MessageAlert } from "@/shared/messageAlerts";
import { Ionicons } from "@expo/vector-icons";
import { plain } from "@/lib/chatFormat";
import { playMessageTone } from "@/lib/reminders";
import { storage } from "@/lib/storage";
import { approvalNotice, recentApproval } from "@/shared/sellerReview";
import { Avatar, T } from "./ui";

export function MessageAlerts() {
  const {state} = useStore();
  const {chats,groups} = usePersonalChats();
  const path = usePathname();
  const {c} = useTheme();
  const insets = useSafeAreaInsets();
  const {me: device} = useE2E(state?.me.id, []);
  const [notice,setNotice] = useState<MessageAlert>();
  const [track] = useState(alertTracker);
  const approval = recentApproval(state?.me);
  const lastApproval = useRef<number | null>(null);
  const key = approval?.key, at = approval?.at;
  useEffect(() => {
    if (!key || !at || lastApproval.current === at) return;
    let active = true;
    const show = async () => {
      if (Platform.OS !== "web" && AppState.currentState !== "active") return;
      const seen = await storage.get(key).catch(() => null);
      if (!active || seen === String(at) || lastApproval.current === at) return;
      lastApproval.current = at;
      setNotice({ key, id: String(at), at, name: approvalNotice.title, path: approvalNotice.path, preview: approvalNotice.body });
      void storage.set(key, String(at)).catch(() => {});
      void playMessageTone();
    };
    void show();
    const sub = AppState.addEventListener("change", status => { if (status === "active") void show(); });
    return () => { active = false; sub.remove(); };
  }, [key, at]);
  useEffect(() => {
    if (!state || !chats) return;
    const next = track(incomingMessages(state,chats,groups),path);
    if (!next || (state.scope === "team" && !state.db.settings.notifications.newMessage)) return;
    if (Platform.OS !== "web" && AppState.currentState !== "active") return;
    // Present over the new screen after navigation and feed updates have committed.
    requestAnimationFrame(() => {
      setNotice(next);
      void playMessageTone();
    });
  }, [track, state, chats, groups, path]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(()=>setNotice(undefined),6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const verification = notice?.path === approvalNotice.path;
  if (!state || !notice || (verification ? notice.at !== at : path === notice.path)) return null;
  const preview = plain(bannerPreview(notice, chats, groups, (id, envelope) => openMessage(id, envelope, device)));
  const group = notice.key.startsWith("group:");
  return <View style={{position:"absolute",top:insets.top+8,left:10,right:10,zIndex:80,elevation:10,backgroundColor:c.card,borderColor:c.border,borderWidth:1,borderRadius:22,flexDirection:"row",alignItems:"center",boxShadow:"0 6px 24px rgba(0,0,0,0.18)"}}>
    <Pressable accessibilityRole="button" accessibilityLiveRegion="polite" accessibilityLabel={(verification ? "" : "New message from ")+notice.name+". "+preview}
      onPress={()=>{setNotice(undefined);router.push(notice.path as Href);}} style={{flex:1,flexDirection:"row",gap:12,alignItems:"center",padding:12}}>
      {verification ? <View style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: 24, backgroundColor: c.accentSoft }}>
        <Ionicons name="shield-checkmark" color={c.accentStrong} size={26} />
      </View> : <View>
        <Avatar name={notice.name} photo={notice.photo} icon={group ? "people" : undefined} size={48}/>
        <View style={{position:"absolute",bottom:-2,right:-2,borderRadius:12,borderWidth:2,borderColor:c.card,backgroundColor:c.primary,padding:3}}>
          <Ionicons name="chatbubble" color={c.onPrimary} size={11}/>
        </View>
      </View>}
      <View style={{flex:1,gap:3}}>
        <View style={{flexDirection:"row",gap:8,alignItems:"center"}}>
          <T style={{flex:1}} weight="700" size={16} numberOfLines={verification ? 2 : 1}>{notice.name}</T>
          <T muted size={12}>{new Date(notice.at).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}</T>
        </View>
        <T muted size={14} numberOfLines={2}>{preview}</T>
      </View>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Dismiss notification" onPress={()=>setNotice(undefined)} style={{width:44,height:48,alignItems:"center",justifyContent:"center"}}><Ionicons name="close" size={20} color={c.muted}/></Pressable>
  </View>;
}

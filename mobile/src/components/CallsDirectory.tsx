import { useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";
import { router } from "expo-router";
import { usePersonalChats } from "@/lib/people";
import { screenSurface, useTheme } from "@/lib/theme";
import { Avatar, T } from "@/components/ui";
import { CallHeaderButtons } from "@/components/calls/CallButtons";
import { callDirectory } from "@/shared/calls";

export default function Calls() {
  const { c } = useTheme();
  const { chats, groups } = usePersonalChats();
  const peers = useMemo(() => callDirectory(chats, groups), [chats, groups]);
  return <FlatList data={peers} style={screenSurface(c, c.card)} keyExtractor={p => p.target.type + p.id}
    ListEmptyComponent={<T muted style={{ padding: 24 }}>{chats ? "Start a personal or group chat to call here." : "Loading chats…"}</T>}
    renderItem={({ item: { id, name, target, subtitle, at } }) => (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 22, padding: 16, borderBottomWidth: 1, borderColor: c.border }}>
        <Pressable accessibilityRole="button" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12 }}
          onPress={() => router.push(target.type === "group" ? "/people/group/" + id : "/people/" + id)}>
          <Avatar name={name} size={50} icon={target.type === "group" ? "people" : undefined} />
          <View style={{ flex: 1, gap: 4 }}>
            <T size={16} weight="600" numberOfLines={1}>{name}</T>
            <T muted size={13}>{subtitle}{at ? " · " + new Date(at).toLocaleDateString() : ""}</T>
          </View>
        </Pressable>
        <CallHeaderButtons target={target} />
      </View>
    )} />;
}

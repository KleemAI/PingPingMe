import { ChatPhoto } from "@/components/ChatPhoto";
import { type ComponentRef, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatOptionButtons, FolderPicker, useChatPrefs } from "@/components/ChatFolders";
import { postingPrompt } from "@/shared/posting";
import { confirm } from "@/components/Confirm";
import { PeoplePicker } from "@/components/PeoplePicker";
import { ListSkeleton } from "@/components/Skeleton";
import { Avatar, Button, Empty, Input, Pill, Sheet, T, type IconName } from "@/components/ui";
import { MAX_FOLDERS } from "@/lib/chatList";
import { exportGroupChat } from "@/lib/groupExport";
import { ADD_BATCH, LARGE_GROUP_TEXT, membersLabel, useGroupMembers, usePersonalChats } from "@/lib/people";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import type { GroupMember, Person } from "@/lib/types";

const ask = (title: string, ok: string) => confirm({ title, ok, danger: true, icon: ok === "Leave" ? "log-out-outline" : "person-remove-outline" });

export default function GroupInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { act, api, state, token, toast } = useStore();
  const prefs = useChatPrefs();
  const me = state?.me;
  const { chats, groups, reload } = usePersonalChats();
  const group = groups.find((g) => g.id === id);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const membersTop = useRef(0);
  const [settings, setSettings] = useState<"menu" | "leave" | "clear" | "folders" | "export" | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Person[]>([]);
  const [member, setMember] = useState<GroupMember | null>(null);
  const [q, setQ] = useState("");
  const large = !!group?.large;
  const found = useGroupMembers(group?.id, q, large);

  if (!group) return chats === null ? <ListSkeleton rows={4} /> : <Empty icon="people-outline" title="Group not found" />;

  const run = async (type: string, payload: Record<string, unknown>, ok: string) => {
    const result = await act(type, { ...payload, groupId: group.id }, ok);
    const notAdded = (result as { notAdded?: string[] } | null)?.notAdded;
    if (notAdded?.length) toast(notAdded.join(", ") + " can't be added", "error");
    await reload();
    if (large) found.refresh();
  };
  const closePicker = () => { setAdding(false); setPicked([]); };
  const closeSettings = () => { setSettings(null); setName(null); };
  const shown = large ? found.members ?? group.members : group.members;
  const surface = { backgroundColor: c.card, borderWidth: 1, borderColor: c.border };
  const chat = { kind: "group" as const, id: group.id };
  const favourites = prefs.folders.find((folder) => ["favourites", "favorites"].includes(folder.name.toLowerCase()));
  const isFavourite = !!favourites && !!prefs.get(chat)?.folders?.includes(favourites.id);
  const noFavouriteSlot = !favourites && prefs.folders.length >= MAX_FOLDERS;
  const settingsTitle = name !== null ? "Rename group" : settings === "folders" ? "Add to list"
    : settings === "export" ? "Export chat" : settings === "clear" ? "Clear chat?" : settings === "leave" ? "Leave group?" : "Group settings";

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: insets.bottom + 24 }}>
        <View style={{ width: "100%", maxWidth: 640, gap: 22 }}>
          <View style={{ gap: 15 }}>
            <View style={[styles.identity, {
              backgroundImage: dark ? "linear-gradient(125deg, #152338 0%, #07090c 80%)" : "linear-gradient(125deg, #e3edfc 0%, #f3f5f8 80%)",
            }]}>
              {group.admin && name === null && (
                <Pressable accessibilityRole="button" accessibilityLabel="Rename group" onPress={() => setName(group.name)}
                  style={({ pressed }) => [styles.rename, { backgroundColor: pressed ? c.accentSoft : c.card, borderColor: c.border }]}>
                  <Ionicons name="pencil-outline" size={17} color={c.accentStrong} />
                  <T size={13} weight="600" color={c.accentStrong}>Edit</T>
                </Pressable>
              )}
              <View style={[styles.avatarFrame, { borderColor: c.borderStrong, backgroundColor: c.accentSoft }]}>
                <Avatar photo={group.photo} name={group.name} size={64} icon={group.announcement ? "megaphone" : "people"} square />
              </View>
              {group.admin && !group.announcement && <ChatPhoto groupId={group.id} />}
              <T size={26} weight="700" style={{ textAlign: "center" }}>{group.name}</T>
              <View style={styles.count}>
                <Ionicons name="people-outline" size={15} color={c.muted} />
                <T size={13} muted>{membersLabel(group)}</T>
              </View>
            </View>
            <ChatOptionButtons key={group.id} chat={chat}
              onOpenChat={() => router.dismissTo({ pathname: "/people/group/[id]", params: { id: group.id } })}
              onViewChats={() => router.push("/people")}
              onViewMembers={() => scroll.current?.scrollTo({ y: membersTop.current, animated: true })} />
          </View>

          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/people/group/shared", params: { id: group.id } })}
            style={({ pressed }) => [surface, styles.linkRow, { backgroundColor: pressed ? c.card2 : c.card }]}>
            <View style={[styles.linkIcon, { backgroundColor: c.accentSoft }]}>
              <Ionicons name="images-outline" size={20} color={c.accentStrong} />
            </View>
            <T size={15} weight="700" style={styles.linkText}>Media, links and docs</T>
            <Ionicons name="chevron-forward" size={17} color={c.muted} />
          </Pressable>

          <Pressable accessibilityRole="button" onPress={() => setSettings("menu")}
            style={({ pressed }) => [surface, styles.linkRow, { backgroundColor: pressed ? c.card2 : c.card }]}>
            <View style={[styles.linkIcon, { backgroundColor: c.accentSoft }]}>
              <Ionicons name="options-outline" size={20} color={c.accentStrong} />
            </View>
            <T size={15} weight="700" style={styles.linkText}>Group settings</T>
            <Ionicons name="chevron-forward" size={17} color={c.muted} />
          </Pressable>

          {!!group.communityId && (
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/people/community/[id]", params: { id: group.communityId! } })}
              style={({ pressed }) => [surface, styles.linkRow, { backgroundColor: pressed ? c.card2 : c.card }]}>
              <View style={[styles.linkIcon, { backgroundColor: c.accentSoft }]}>
                <Ionicons name="megaphone-outline" size={19} color={c.accentStrong} />
              </View>
              <View style={styles.linkText}>
                <T size={12} muted>Community</T>
                <T size={15} weight="700">{group.communityName || "View community"}</T>
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.muted} />
            </Pressable>
          )}

          <View style={{ gap: 8 }} onLayout={(event) => { membersTop.current = event.nativeEvent.layout.y; }}>
            <View style={styles.sectionHeading}>
              <T size={21} weight="600" style={styles.linkText}>Members</T>
              {group.admin && (
                <Pressable accessibilityRole="button" onPress={() => setAdding(true)}
                  style={({ pressed }) => [styles.addButton, { backgroundColor: pressed ? c.card2 : c.accentSoft }]}>
                  <Ionicons name="person-add-outline" size={16} color={c.accentStrong} />
                  <T size={13} weight="700" color={c.accentStrong} style={{ flexShrink: 1 }}>Add members</T>
                </Pressable>
              )}
            </View>
            {large && <T size={12} muted style={{ paddingHorizontal: 4 }}>{LARGE_GROUP_TEXT}</T>}
            <View style={{ overflow: "hidden", borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong }}>
              {large && (
                <View style={{ padding: 12 }}>
                  <Input label="Find a member" accessibilityLabel="Search members by username" value={q} onChangeText={setQ} placeholder="Search by username" autoCorrect={false} />
                </View>
              )}
              {large && found.members?.length === 0 && !found.busy && <T muted size={13} style={{ padding: 14 }}>No members found</T>}
              {shown.map((m, index) => {
                const isMe = m.id === me?.id;
                const canManage = group.admin && !isMe;
                const detail = m.role === "team" ? "Our team" : m.hint || "Member";
                const extra = m.role === "team" && m.hint ? " · " + m.hint : "";
                return (
                  <Pressable key={m.id} disabled={!canManage} accessibilityRole={canManage ? "button" : undefined}
                    accessibilityHint={canManage ? "Opens member options" : undefined} onPress={() => setMember(m)}
                    style={({ pressed }) => [styles.memberRow, {
                      borderTopWidth: index > 0 || large ? StyleSheet.hairlineWidth : 0,
                      borderColor: c.border, backgroundColor: pressed ? c.card2 : c.screen,
                    }]}>
                    <Avatar name={m.name} size={40} />
                    <View style={styles.linkText}>
                      <T weight="600">{isMe ? "You" : m.name}</T>
                      <T size={12} muted>{detail}{extra}</T>
                    </View>
                    {m.admin && <Pill tone="blue" label="Admin" />}
                    {canManage && <Ionicons name="chevron-forward" size={16} color={c.muted} />}
                  </Pressable>
                );
              })}
              {large && found.hasMore && (
                <Pressable accessibilityRole="button" onPress={found.more} disabled={found.busy}
                  style={{ padding: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border }}>
                  <T size={13} weight="600" color={c.accentStrong}>{found.busy ? "Loading…" : "Show more"}</T>
                </Pressable>
              )}
            </View>
          </View>

        </View>
      </ScrollView>

      <Sheet open={name !== null || settings !== null} onClose={closeSettings} title={settingsTitle}>
        {name !== null ? (
          <View style={{ gap: 12 }}>
            <Input label="Group name" accessibilityLabel="Group name" value={name} onChangeText={setName} maxLength={80} autoFocus />
            <Button title="Save" disabled={!name.trim() || name.trim() === group.name}
              onPress={() => run("group.rename", { name: name.trim() }, "Group renamed").then(closeSettings)} />
          </View>
        ) : settings === "folders" ? (
          <FolderPicker ix={prefs} chat={chat} onDone={() => setSettings("menu")} />
        ) : settings === "export" ? (
          <View style={{ gap: 10 }}>
            <T muted>Export readable messages as a text file. Attachments are listed by name.</T>
            {large && <T muted size={13}>This export covers the recent messages loaded in this group.</T>}
            <Button title="Export as text" icon="share-outline" onPress={async () => {
              if (!me) return;
              try {
                await exportGroupChat(group, me.id, api, token);
                closeSettings();
              } catch (error) {
                toast(error instanceof Error ? error.message : "Couldn't export this chat", "error");
              }
            }} />
            <Button title="Cancel" variant="ghost" onPress={() => setSettings("menu")} />
          </View>
        ) : settings === "clear" ? (
          <View style={{ gap: 10 }}>
            <T>Clear the history for {group.name} from your account?</T>
            <T muted>Other members keep their messages. You&apos;ll stay in the group.</T>
            <Button title="Clear history" variant="danger" icon="trash-outline" onPress={async () => {
              await act("chat.clear", chat, "History cleared");
              closeSettings();
              await reload();
            }} />
            <Button title="Cancel" variant="ghost" onPress={() => setSettings("menu")} />
          </View>
        ) : settings === "leave" ? (
          <View style={{ gap: 10 }}>
            <T>Leave {group.name}?</T>
            <Button title="Leave group" variant="danger" icon="log-out-outline" onPress={async () => {
              await act("group.leave", { groupId: group.id }, "You left the group");
              closeSettings();
              void reload();
              router.dismissTo("/people");
            }} />
            <Button title="Cancel" variant="ghost" onPress={() => setSettings("menu")} />
          </View>
        ) : (
          <View style={{ gap: 2 }}>
            {group.admin && !group.announcement && <GroupSettingRow title={group.adminsOnly ? "Who can send messages? Admins only" : "Who can send messages? Everyone"} icon="chatbubble-outline"
              onPress={async () => { closeSettings(); if (await confirm(postingPrompt(group))) await run("group.posting", { adminsOnly: !group.adminsOnly }, "Posting permissions updated"); }} />}
            {group.admin && <GroupSettingRow title="Rename group" icon="pencil-outline" onPress={() => setName(group.name)} />}
            <GroupSettingRow title="Create a similar group" icon="people-outline" onPress={() => {
              closeSettings();
              router.push({ pathname: "/people/new-group", params: { copyFrom: group.id } });
            }} />
            <GroupSettingRow title={isFavourite ? "Remove from Favourites" : "Add to Favourites"}
              detail={noFavouriteSlot ? "Free a folder slot to create Favourites." : undefined}
              icon={isFavourite ? "heart" : "heart-outline"} disabled={noFavouriteSlot} onPress={async () => {
                const folderId = favourites?.id ?? (await act("folder.save", { name: "Favourites" }) as string);
                await act("chat.folder", { ...chat, folderId, on: !isFavourite }, isFavourite ? "Removed from Favourites" : "Added to Favourites");
              }} />
            <GroupSettingRow title="Add to list" icon="folder-open-outline" onPress={() => setSettings("folders")} />
            <GroupSettingRow title="Export chat" icon="share-outline" onPress={() => setSettings("export")} />
            <GroupSettingRow title="Clear chat" icon="trash-outline" danger onPress={() => setSettings("clear")} />
            <GroupSettingRow title="Leave group" icon="log-out-outline" danger onPress={() => setSettings("leave")} />
          </View>
        )}
      </Sheet>

      <Sheet open={adding} onClose={closePicker} title="Add members"
        footerContent={adding && <Button icon="person-add" title={picked.length ? "Add " + picked.length : "Add members"} disabled={!picked.length || picked.length > ADD_BATCH}
          onPress={() => run("group.addMembers", { userIds: picked.map((p) => p.id) }, "Added").then(closePicker)} />}>
        {adding && (
          <View style={{ height: 420 }}>
            <PeoplePicker picked={picked} setPicked={setPicked} exclude={group.members.map((m) => m.id)} max={ADD_BATCH} />
          </View>
        )}
      </Sheet>

      <Sheet open={!!member} onClose={() => setMember(null)} title={member?.name ?? ""}>
        {member && (
          <View style={{ gap: 10 }}>
            <Button variant="outline" icon="ribbon-outline" title={member.admin ? "Remove as admin" : "Make group admin"}
              onPress={() => run("group.setAdmin", { userId: member.id, admin: !member.admin }, member.admin ? "Admin removed" : "Admin added").then(() => setMember(null))} />
            <Button variant="danger" icon="person-remove-outline" title="Remove from group" onPress={async () => {
              if (!(await ask("Remove " + member.name + " from the group?", "Remove"))) return;
              await run("group.removeMember", { userId: member.id }, "Removed");
              setMember(null);
            }} />
          </View>
        )}
      </Sheet>
    </View>
  );
}

function GroupSettingRow({ title, detail, icon, onPress, disabled, danger }: {
  title: string; detail?: string; icon: IconName; onPress: () => unknown; disabled?: boolean; danger?: boolean;
}) {
  const { c } = useTheme();
  const [pending, setPending] = useState(false);
  const color = danger ? c.danger : c.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled || pending, busy: pending }}
      disabled={disabled || pending}
      onPress={async () => {
        setPending(true);
        try { await onPress(); } catch { /* The action already shows its error. */ } finally { setPending(false); }
      }}
      style={({ pressed }) => [styles.settingRow, { backgroundColor: pressed ? c.card2 : undefined }]}>
      <Ionicons name={icon} size={21} color={disabled ? c.muted : danger ? c.danger : c.accentStrong} />
      <View style={styles.linkText}>
        <T size={15} weight="600" color={disabled ? c.muted : color}>{title}</T>
        {detail && <T size={12} muted>{detail}</T>}
      </View>
      {!disabled && <Ionicons name="chevron-forward" size={16} color={c.muted} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  rename: { position: "absolute", top: 14, end: 14, minHeight: 44, paddingHorizontal: 12, flexDirection: "row", gap: 5, zIndex: 1, borderRadius: 16, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  identity: { alignItems: "center", gap: 7, paddingHorizontal: 14, paddingTop: 22, paddingBottom: 18, borderRadius: 16, overflow: "hidden" },
  avatarFrame: { padding: 4, borderWidth: 1, borderRadius: 25, marginBottom: 4 },
  count: { flexDirection: "row", alignItems: "center", gap: 6 },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, minHeight: 64 },
  linkIcon: { width: 38, height: 38, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  linkText: { flex: 1, gap: 3 },
  sectionHeading: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  addButton: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, maxWidth: "55%" },
  memberRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 62, paddingHorizontal: 13, paddingVertical: 10 },
  settingRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, borderRadius: 12, padding: 10 },
});

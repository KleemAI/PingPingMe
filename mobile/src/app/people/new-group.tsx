import { useState } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { ADD_BATCH, MAX_GROUP, usePersonalChats } from "@/lib/people";
import type { GroupChat, Person } from "@/lib/types";
import { Button, Empty, Input, T } from "@/components/ui";
import { PeoplePicker } from "@/components/PeoplePicker";
import { ListSkeleton } from "@/components/Skeleton";

/** New group: a name and the people (found by username). You become its admin. */
export default function NewGroup() {
  const { copyFrom } = useLocalSearchParams<{ copyFrom: string }>();
  return copyFrom ? <SimilarGroup key={copyFrom} id={copyFrom} /> : <GroupForm />;
}

function SimilarGroup({ id }: { id: string }) {
  const { chats, groups } = usePersonalChats();
  const source = groups.find((group) => group.id === id);
  if (!source) return chats === null ? <ListSkeleton rows={4} /> : <Empty icon="people-outline" title="Group not found" />;
  return <GroupForm source={source} />;
}

function GroupForm({ source }: { source?: GroupChat }) {
  const { c } = useTheme();
  const { act, toast, state } = useStore();
  const [name, setName] = useState(() => source ? source.name.slice(0, 73).trimEnd() + " (copy)" : "");
  const [picked, setPicked] = useState<Person[]>(() => source?.members.filter((person) => person.id !== state?.me.id).slice(0, ADD_BATCH) ?? []);
  const [busy, setBusy] = useState(false);
  return (
    <View style={{ flex: 1, ...screenSurface(c, c.card) }}>
      <View style={{ paddingHorizontal: 14, paddingTop: 10 }}>
        <Input label="Group name" value={name} onChangeText={setName} maxLength={80} placeholder="e.g. Diwali order" />
        {source?.large && <T muted size={12} style={{ marginTop: 8 }}>Available members are preselected. Search to add others.</T>}
      </View>
      <PeoplePicker picked={picked} setPicked={setPicked} max={ADD_BATCH} />
      <View style={{ padding: 14, gap: 6, borderTopWidth: 1, borderColor: c.border }}>
        <T muted size={12}>Up to {MAX_GROUP.toLocaleString("en-US")} members. You&apos;ll be the group admin.</T>
        <Button icon="people" title={busy ? "Creating…" : `Create group (${picked.length + 1})`} disabled={!name.trim() || !picked.length || busy} onPress={async () => {
          setBusy(true);
          try {
            const { id, notAdded } = (await act("group.create", { name: name.trim(), memberIds: picked.map((p) => p.id) }, "Group created")) as { id: string; notAdded?: string[] };
            if (notAdded?.length) toast(`${notAdded.join(", ")} can't be added`, "error");
            router.replace({ pathname: "/people/group/[id]", params: { id } });
          } catch { /* toast shown */ } finally { setBusy(false); }
        }} />
      </View>
    </View>
  );
}

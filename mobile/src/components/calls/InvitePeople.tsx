import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useStore } from "@/lib/store";
import { callsApi } from "@/lib/calls/api";
import type { CallView } from "@/lib/types";

type Person = { id: string; name: string; username?: string };

export function InvitePeople({ call }: { call: CallView }) {
  const { api } = useStore();
  const calls = useMemo(() => callsApi(api), [api]);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Person[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      setMessage("Searching…");
      setRows([]);
      calls.invitees(call.id, query).then(({people}) => {
        if (!live) return;
        setRows(people);
        setMessage(people.length ? "" : query || call.groupId ? "No available matches" : "Search by name or username");
      }).catch(err => { if (live) setMessage(err.message); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [call.id, call.groupId, query, calls]);

  async function invite(person: Person) {
    setBusy(person.id);
    try {
      await calls.invite(call.id, person.id);
      setRows(list => list.filter(p => p.id !== person.id));
      setMessage("Invited " + person.name);
    } catch (err) { setMessage(err instanceof Error ? err.message : "Invitation failed"); }
    finally { setBusy(""); }
  }

  return <View style={{gap:10, paddingBottom:12}}>
    <Text style={{color:"#9acbff",fontWeight:"600",fontSize:16}}>Add people</Text>
    <TextInput accessibilityLabel="Search people" placeholder="Name or @username" placeholderTextColor="#acbbc9"
      autoCapitalize="none" value={query} onChangeText={setQuery}
      style={{color:"white",backgroundColor:"#263942",borderRadius:14,paddingHorizontal:14,minHeight:46}}/>
    {!!message && <Text accessibilityLiveRegion="polite" style={{color:"#c5d7e6"}}>{message}</Text>}
    {rows.map(p => <View key={p.id} style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <View style={{flex:1}}><Text style={{color:"white",fontSize:16}}>{p.name}</Text>
        {!!p.username && <Text style={{color:"#afc2d1"}}>@{p.username}</Text>}</View>
      <Pressable accessibilityRole="button" accessibilityLabel={"Invite "+p.name} disabled={!!busy}
        style={{borderRadius:22,backgroundColor:"#284765",paddingHorizontal:18,minHeight:44,justifyContent:"center"}}
        onPress={()=>void invite(p)}><Text style={{color:"#a9d5ff",fontWeight:"600"}}>{busy===p.id?"Calling…":"Invite"}</Text></Pressable>
    </View>)}
  </View>;
}

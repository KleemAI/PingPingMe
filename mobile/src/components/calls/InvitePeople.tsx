import * as React from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { Avatar } from "@/components/ui";
import { useStore } from "@/lib/store";
import { callsApi } from "@/lib/calls/api";
import type { CallView } from "@/lib/types";
import { createCallPicker } from "@/shared/callPicker";

const useCallPicker = createCallPicker(React);

export function InvitePeople({ call, children }: { call: CallView; children: React.ReactNode }) {
  const { api } = useStore();
  const calls = React.useMemo(() => callsApi(api), [api]);
  const picker = useCallPicker(call, calls);
  return <>
    <View style={[s.row, s.search]}>
      <Ionicons name="search" color="#bcd0df" size={20}/>
      <TextInput accessibilityLabel="Search people" placeholder="Search name or @username" placeholderTextColor="#bcd0df"
        autoCapitalize="none" autoCorrect={false} value={picker.query} onChangeText={picker.search}
        editable={!picker.busy} style={[s.name, {minHeight:48}]}/>
      {!!picker.query && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10}
        disabled={picker.busy} onPress={() => picker.search("")}><Ionicons name="close-circle" size={22} color="#bcd0df"/></Pressable>}
    </View>
    {!!picker.selected.length && <ScrollView horizontal keyboardShouldPersistTaps="handled" style={{flexGrow:0,marginTop:10}}
      contentContainerStyle={{gap:8}} showsHorizontalScrollIndicator={false}>
      {picker.selected.map(p => <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={"Deselect " + p.name}
        disabled={picker.busy} style={[s.row,s.chip]} onPress={() => picker.toggle(p)}>
        <Text style={{color:"#dceeff"}}>{p.name}</Text><Ionicons name="close" size={17} color="#dceeff"/>
      </Pressable>)}
    </ScrollView>}
    <ScrollView style={{flex:1}} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <>
        <Text style={s.section}>{picker.query ? "Search results" : call.groupId ? "Group members" : "Contacts"}</Text>
        {!!picker.hint && <Text accessibilityLiveRegion="polite" style={s.hint}>{picker.hint}</Text>}
        {picker.people.map(p => {
          const checked = picker.selected.some(x => x.id === p.id);
          return <Pressable key={p.id} accessibilityLabel={"Select " + p.name} accessibilityRole="checkbox"
            accessibilityState={{checked}} disabled={picker.busy} onPress={() => picker.toggle(p)}
            style={({pressed}) => [s.row,s.contact,(pressed || checked) && {backgroundColor:"#253e55"}]}>
            <Avatar name={p.name} size={44}/>
            <View style={{flex:1,gap:3}}>
              <Text numberOfLines={1} style={{color:"white",fontSize:16,fontWeight:"600"}}>{p.name}</Text>
              {!!p.username && <Text numberOfLines={1} style={s.hint}>@{p.username}</Text>}
            </View>
            <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={26} color={checked ? "#8ec8ff" : "#91a6b5"}/>
          </Pressable>;
        })}
      </>
      <Text style={[s.section,{borderTopWidth:StyleSheet.hairlineWidth,borderColor:"#40505b",marginTop:12}]}>In this call</Text>
      {children}
      {picker.ringing.map(p => <View key={p.userId} style={[s.row,s.contact]}>
        <Avatar name={p.name} size={38}/><Text style={s.name}>{p.name}</Text><Text style={s.hint}>Ringing…</Text>
      </View>)}
    </ScrollView>
    {!!picker.feedback && <ScrollView style={{maxHeight:68,flexGrow:0,marginTop:8}}>
      <Text accessibilityLiveRegion="polite" style={s.hint}>{picker.feedback}</Text>
    </ScrollView>}
    {!!picker.selected.length && <Pressable accessibilityRole="button" disabled={!picker.active || picker.busy}
      style={[s.row,s.add]} onPress={() => void picker.invite()}>
      <Ionicons name="person-add" size={20} color="#102336"/>
      <Text style={{fontSize:16,fontWeight:"700",color:"#102336"}}>{!picker.active ? "Waiting for answer…" : picker.busy ? "Calling…" : "Add to call (" + picker.selected.length + ")"}</Text>
    </Pressable>}
  </>;
}

const s = StyleSheet.create({
  row: {flexDirection:"row",alignItems:"center",gap:12},
  search: {marginTop:10,backgroundColor:"#263942",borderRadius:18,paddingHorizontal:14},
  name: {flex:1,color:"white",fontSize:16},
  chip: {backgroundColor:"#284765",borderRadius:22,minHeight:44,paddingHorizontal:12},
  section: {color:"#9acbff",fontWeight:"600",fontSize:15,paddingTop:16,paddingBottom:8},
  contact: {paddingHorizontal:6,paddingVertical:10,borderRadius:14},
  hint: {color:"#bcd0df",fontSize:14},
  add: {justifyContent:"center",minHeight:52,borderRadius:26,backgroundColor:"#8ec8ff",marginTop:12},
});

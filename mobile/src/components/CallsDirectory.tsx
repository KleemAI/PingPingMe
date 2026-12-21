import { Ionicons } from "@expo/vector-icons";
import { Meetings } from "./calls/Meetings";
import { useStore } from "@/lib/store";
import { useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { router } from "expo-router";
import { usePersonalChats } from "@/lib/people";
import { screenSurface, useTheme } from "@/lib/theme";
import { Avatar, T } from "@/components/ui";
import { CallHeaderButtons } from "@/components/calls/CallButtons";
import { callDirectory, callRows, callTabs, type CallTab } from "@/shared/calls";

export default function Calls() {
  const { c } = useTheme();
  const { chats, groups } = usePersonalChats();
  const { state } = useStore();
  const [tab,setTab] = useState<CallTab>("All");
  const [query,setQuery] = useState("");
  const [links,setLinks] = useState(false);
  const meId = state?.me.id;
  const peers = useMemo(() => callDirectory(chats, groups, meId, tab), [chats, groups, meId, tab]);
  const rows = useMemo(() => callRows(peers, query), [peers, query]);
  return <FlatList keyboardShouldPersistTaps="handled" ListHeaderComponent={<>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:links}} onPress={()=>setLinks(!links)}
      style={{flexDirection:"row",alignItems:"center",paddingHorizontal:16,minHeight:46,gap:8}}>
      <Ionicons name="link-outline" size={21} color={c.accentStrong}/>
      <T color={c.accentStrong} weight="600" style={{flex:1}}>Call links</T>
      <Ionicons name={links?"chevron-up":"chevron-down"} size={17} color={c.muted}/>
    </Pressable>
    <View style={{display:links?"flex":"none"}}><Meetings/></View>
    <View style={{flexDirection:"row",alignItems:"center",backgroundColor:c.input,marginHorizontal:14,borderRadius:16,paddingHorizontal:12,gap:8}}>
      <Ionicons name="search" size={18} color={c.muted}/>
      <TextInput accessibilityLabel="Search calls" placeholder="Search by name" placeholderTextColor={c.muted} autoCorrect={false}
        style={{flex:1,minHeight:44,color:c.text,fontSize:15}} value={query} onChangeText={setQuery}/>
      {!!query && <Pressable accessibilityLabel="Clear search" accessibilityRole="button" onPress={()=>setQuery("")} hitSlop={10}><Ionicons name="close-circle" size={20} color={c.muted}/></Pressable>}
    </View>
    <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{padding:10,gap:4}}>
      {callTabs.map(t=><Pressable key={t} accessibilityRole="button" accessibilityState={{selected:t===tab}} onPress={()=>setTab(t)}
        style={{minHeight:44,paddingHorizontal:11,justifyContent:"center",borderRadius:22,backgroundColor:t===tab?c.accentSoft:"transparent"}}>
        <T size={14} weight="600" color={t===tab?c.accentStrong:c.muted}>{t}</T>
      </Pressable>)}
    </ScrollView>
  </>} data={rows} style={screenSurface(c, c.card)} keyExtractor={p => p.key}
    ListEmptyComponent={<T muted style={{padding:24,textAlign:"center"}}>{!chats?"Loading calls…":query?"No matching names":tab==="Missed"?"No missed calls":tab==="Contacts"?"Start a personal or group chat to call here.":"No calls here yet. Open Contacts to start a call."}</T>}
    renderItem={({item:{id,name,photo,target,heading,time,detail,media,missed,direction}})=><>
      {!!heading && <T muted size={13} weight="600" style={{paddingHorizontal:16,paddingTop:10,paddingBottom:4}}>{heading}</T>}
      <View style={{flexDirection:"row",alignItems:"center",gap:12,paddingHorizontal:14,paddingVertical:10}}>
        <Pressable accessibilityRole="button" style={{flex:1,flexDirection:"row",alignItems:"center",gap:12}}
          onPress={()=>router.push(target.type==="group"?"/people/group/"+id:"/people/"+id)}>
          <Avatar photo={photo} name={name} size={46} icon={target.type==="group"?"people":undefined}/>
          <View style={{flex:1,gap:5}}>
            <View style={{flexDirection:"row",alignItems:"center",gap:4}}>
              <T size={16} weight="600" numberOfLines={1} style={{flex:1}} color={missed?c.danger:c.text}>{name}</T>
              {!!time && <T muted size={12}>{time}</T>}
            </View>
            <View style={{flexDirection:"row",alignItems:"center",gap:4}}>
              {!!direction && <Ionicons name={direction==="Incoming"?"arrow-down":"arrow-up"} style={{transform:[{rotate:"45deg"}]}} size={16} color={missed?c.danger:c.accentStrong}/>}
              <T color={missed?c.danger:c.muted} size={13} style={{flex:1}}>{detail}</T>
            </View>
          </View>
        </Pressable>
        <CallHeaderButtons photo={photo} name={name} target={target} mediaOnly={media}/>
      </View>
    </>}/>;
}

import { useState, type ReactNode } from "react";
import { FlatList, Modal, Pressable, ScrollView, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { contactChoices, type PickerProps } from "@/shared/contactPicker";
import { usePeopleSearch } from "@/lib/people";
import { useTheme } from "@/lib/theme";
import { ModalSafeArea } from "./ModalSafeArea";
import { Avatar, T } from "./ui";
import { Meetings } from "./calls/Meetings";

export function NewChatButton({onPress}:{onPress:()=>void}) {
  const {c}=useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel="New chat" onPress={onPress}
    style={({pressed})=>({position:"absolute",bottom:18,right:18,width:58,height:58,borderRadius:18,backgroundColor:c.accentStrong,
      alignItems:"center",justifyContent:"center",elevation:5,opacity:pressed?0.8:1})}>
    <Ionicons name="chatbox" size={27} color={c.onPrimary}/>
    <Ionicons name="add" size={18} color={c.accentStrong} style={{position:"absolute",top:18,left:20}}/>
  </Pressable>;
}

export function ContactPicker({close,chats,db,customerDirectory=false,openContact,newContact,support,more}:PickerProps & {more:ReactNode}) {
  const {c}=useTheme();
  const [page,setPage]=useState<"list"|"search"|"event"|"more">("list");
  const [q,setQ]=useState("");
  const {found,searching,failed}=usePeopleSearch(q,customerDirectory,true);
  const people=contactChoices(chats,db,failed?null:found,q,customerDirectory);
  const back=()=>{if(page==="list")close();else {setPage("list");setQ("");}};
  const actions=[
    ["New group","people",()=>{close();router.push("/people/new-group")}],
    ["New contact","person-add",newContact??(()=>setPage("search"))],
    ["New community","megaphone",()=>{close();router.push("/people/new-community")}],
    ["New event","calendar",()=>setPage("event")],
  ] as const;
  const row={minHeight:65,flexDirection:"row",alignItems:"center",paddingHorizontal:16,gap:16} as const;
  const tool=(label:string,icon:keyof typeof Ionicons.glyphMap,run:()=>void)=>(
    <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={run} style={{width:46,height:48,alignItems:"center",justifyContent:"center"}}>
      <Ionicons name={icon} size={23} color={c.text}/>
    </Pressable>
  );
  return <Modal visible animationType="slide" onRequestClose={back}>
    <ModalSafeArea style={{flex:1,backgroundColor:c.screen}}>
      <View style={{minHeight:66,paddingHorizontal:6,flexDirection:"row",alignItems:"center",borderBottomWidth:1,borderColor:c.border}}>
        {tool("Back","arrow-back",back)}
        {page==="search"?<>
          <TextInput autoFocus accessibilityLabel="Search contacts" placeholder={db?"Name, number or @username":"Name or @username"}
            placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false} value={q} onChangeText={setQ}
            style={{flex:1,minHeight:48,color:c.text,fontSize:16}}/>
          {!!q && tool("Clear search","close",()=>setQ(""))}
        </>:<View style={{flex:1,paddingLeft:8}}>
          <T size={19} weight="600">{page==="event"?"New event":page==="more"?"More options":"Select contact"}</T>
          {page==="list" && <T muted size={13}>{searching?"Loading…":failed?"Couldn’t load contacts":people.length+(people.length===1?" contact":" contacts")}</T>}
        </View>}
        {page==="list" && <>{tool("Search contacts","search",()=>setPage("search"))}{tool("More options","ellipsis-vertical",()=>setPage("more"))}</>}
      </View>
      {page==="event" || page==="more"?<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:12,gap:12}}>
        {page==="event"?<Meetings createInitially/>:more}
      </ScrollView>:<FlatList key={page} data={people} keyExtractor={p=>p.id} keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<>
          {page==="list" && actions.map(([label,icon,run])=><Pressable key={label} accessibilityRole="button" onPress={run}
            style={({pressed})=>[row,pressed && {backgroundColor:c.card2}]}>
            <View style={{width:42,height:42,borderRadius:21,backgroundColor:c.accentSoft,alignItems:"center",justifyContent:"center"}}>
              <Ionicons name={icon} size={21} color={c.accentStrong}/>
            </View>
            <T size={16} weight="600">{label}</T>
          </Pressable>)}
          <T muted weight="600" size={14} style={{padding:16}}>{q?"Search results":"Contacts on pingpingme"}</T>
          {!q && support && <Pressable accessibilityRole="button" onPress={support} style={row}>
            <Avatar name="pingpingme support" size={44}/><T weight="600">Chat with support</T>
          </Pressable>}
        </>}
        ListEmptyComponent={<T muted style={{padding:16}}>{searching?"Loading contacts…":failed?"Couldn’t load contacts. Reopen to retry.":q || customerDirectory?"No contacts found":"Search for someone by @username."}</T>}
        renderItem={({item})=><Pressable accessibilityRole="button" onPress={()=>openContact(item)}
          style={({pressed})=>[row,pressed && {backgroundColor:c.card2}]}>
          <Avatar name={item.name} photo={item.photo} size={44}/>
          <View style={{flex:1,gap:4}}>
            <T numberOfLines={1} size={16} weight="600">{item.name}</T>
            <T numberOfLines={1} muted size={14}>{item.subtitle}</T>
          </View>
        </Pressable>}/>}
    </ModalSafeArea>
  </Modal>;
}

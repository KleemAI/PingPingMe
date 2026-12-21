import {useState} from "react";
import {Clipboard,FlatList,Modal,Platform,Pressable,ScrollView,Share,View} from "react-native";
import { TextInput } from "@/components/Typography";
import {Ionicons} from "@expo/vector-icons";
import {Avatar,T,Button} from "../ui";
import {ModalSafeArea} from "../ModalSafeArea";
import {useTheme} from "@/lib/theme";
import {useStore} from "@/lib/store";
import {usePeopleSearch,usePersonalChats} from "@/lib/people";
import {sealTo} from "@/lib/e2e";
import {callsApi} from "@/lib/calls/api";
import {inviteTargets,meetingInvite,qrRuns,sendInvitations,type InviteTarget,type Meeting} from "@/shared/meetings";

export function InvitePicker({meeting,close}:{meeting:Meeting;close:()=>void}){
  const {state,act,toast,token,api}=useStore();
  const {c}=useTheme();
  const details=callsApi(api).details;
  const seal=(members:string[],text:string)=>sealTo(me,members,{text,files:[]},api,token??"");
  const [q,setQ]=useState("");
  const [picked,setPicked]=useState<InviteTarget[]>([]);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [qr,setQR]=useState<ReturnType<typeof qrRuns>>();
  const {chats,groups,communities,reload}=usePersonalChats();
  const {found,searching,failed}=usePeopleSearch(q,state?.scope==="customer");
  const me=state?.me.id??"";
  const rows=inviteTargets(me,chats,groups,communities,found,q);
  const checked=(item:InviteTarget)=>picked.some(p=>p.key===item.key);
  function toggle(item:InviteTarget){
    if(busy)return;
    setNote("");
    setPicked(prev=>prev.some(p=>p.key===item.key)?prev.filter(p=>p.key!==item.key):[...prev,item]);
  }
  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setNote("");setBusy(true);
    try{await fn()}catch(e){setNote(e instanceof Error?e.message:"Unable to share this invitation.")}
    finally{setBusy(false)}
  }
  const invite=meetingInvite(meeting);
  function send(){
    if(!picked.length || !me)return;
    void run(async()=>{
      await details(meeting.code);
      const retry=await sendInvitations(picked,invite.text+"\n"+invite.url,seal,
        (type,data)=>act(type,data,undefined,{quiet:true,silent:true}));
      const sent=picked.length-retry.length;
      if(sent)void reload();
      if(retry.length){
        setPicked(retry);setNote(sent+" sent. Couldn't send to "+retry.map(x=>x.name).join(", ")+". Retry or change your selection.");
      }else{close();toast(sent===1?"Invitation sent":"Sent to "+sent+" chats")}
    })
  }
  const showQR=()=>void run(async()=>setQR(qrRuns((await details(meeting.code)).qr)));
  const empty=searching?"Loading…":failed?"Couldn’t load people. Try again.":"No matching chats";
  const back=()=>{if(!busy){if(qr)setQR(undefined);else close()}};

  const scale=Math.max(1,Math.floor(260/(qr?.size||1)));
  const copy=()=>void run(async()=>{
    if(Platform.OS==="web")await navigator.clipboard.writeText(invite.url);
    else Clipboard.setString(invite.url);
    setNote("Link copied");
  });
  const external=()=>void run(async()=>{
    await Share.share({title:invite.title,message:invite.text+"\n"+invite.url},{dialogTitle:"Share call invitation"});
  });
  const option=(label:string,icon:keyof typeof Ionicons.glyphMap,press:()=>void)=>
    <Pressable accessibilityRole="button" disabled={busy} onPress={press} style={{flex:1,alignItems:"center",justifyContent:"center",backgroundColor:c.accentSoft,borderRadius:14,gap:6,padding:8}}>
      <Ionicons name={icon} color={c.accentStrong} size={22}/>
      <T color={c.accentStrong} size={13} weight="600" style={{textAlign:"center"}}>{label}</T>
    </Pressable>;
  return <Modal visible animationType="slide" onRequestClose={back}>
    <ModalSafeArea style={{backgroundColor:c.screen}}>
      <View style={{flex:1,padding:14,gap:12}}>
        <View style={{flexDirection:"row",alignItems:"center"}}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={{width:46,height:46,justifyContent:"center"}}><Ionicons name="arrow-back" size={24} color={c.text}/></Pressable>
          <View style={{flex:1}}><T size={20} weight="600">{qr?"QR code":"Share in pingpingme"}</T><T muted numberOfLines={1}>{meeting.title}</T></View>
        </View>
        {qr?<ScrollView><View accessible accessibilityLabel="Invitation QR code" style={{alignSelf:"center",backgroundColor:"white",height:qr.size*scale,width:qr.size*scale}}>
          {qr.runs.map((r,i)=><View key={i} style={{position:"absolute",left:r.x*scale,top:r.y*scale,width:r.length*scale,height:scale,backgroundColor:"black"}}/>)}
        </View></ScrollView>:<>
          <TextInput accessibilityLabel="Search recipients" autoCapitalize="none" autoCorrect={false} placeholder="Search users, groups and communities" placeholderTextColor={c.muted} value={q} onChangeText={setQ} style={{minHeight:48,backgroundColor:c.card2,color:c.text,paddingHorizontal:12,borderRadius:16}}/>
          {!!picked.length&&<View><ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:6}}>
            {picked.map(p=><Pressable key={p.key} accessibilityRole="button" accessibilityLabel={"Remove "+p.name} onPress={()=>toggle(p)} style={{padding:12,borderRadius:22,backgroundColor:c.accentSoft}}><T color={c.accentStrong}>{p.name} ×</T></Pressable>)}
          </ScrollView></View>}
          <FlatList data={rows} keyboardShouldPersistTaps="handled" style={{flex:1}} keyExtractor={item=>item.key}
            ListEmptyComponent={<T muted>{empty}</T>}
            renderItem={({item,index})=><>
              {item.kind!==rows[index-1]?.kind && <T muted weight="600" size={14} style={{padding:8}}>{item.kind}</T>}
              <Pressable accessibilityRole="checkbox" accessibilityState={{checked:checked(item)}} disabled={busy} onPress={()=>toggle(item)}
                style={{padding:10,flexDirection:"row",alignItems:"center",gap:12,borderRadius:16,backgroundColor:checked(item)?c.accentSoft:"transparent"}}>
                <Avatar name={item.name} photo={item.photo} icon={item.kind==="Users"?undefined:item.kind==="Groups"?"people":"megaphone"}/>
                <View style={{flex:1}}><T numberOfLines={1} weight="600">{item.name}</T><T muted size={13}>{item.label}</T></View>
                <Ionicons name={checked(item)?"checkmark-circle":"ellipse-outline"} size={24} color={checked(item)?c.accentStrong:c.muted}/>
              </Pressable>
            </>}/>
          <View style={{flexDirection:"row",gap:6}}>
            {option("Share externally","share-social-outline",external)}
            {option("Copy link","copy-outline",copy)}
            {option("QR code","qr-code-outline",showQR)}
          </View>
          <Button title={picked.length?"Send ("+picked.length+")":"Send"} icon="send" disabled={busy||!picked.length} onPress={send}/>
        </>}
        {!!note&&<View accessibilityLiveRegion="polite"><T>{note}</T></View>}
      </View>
    </ModalSafeArea>
  </Modal>
}

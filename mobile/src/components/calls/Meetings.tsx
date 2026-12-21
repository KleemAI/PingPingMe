import {useState,useEffect,useMemo} from "react";
import {Pressable, View} from "react-native";
import { Text, TextInput } from "@/components/Typography";
import {DateTimeField} from "@/components/DateTimeField";
import {useStore} from "@/lib/store";
import {notificationsAllowed} from "@/lib/reminders";
import {useTheme} from "@/lib/theme";
import {callsApi} from "@/lib/calls/api";
import {useCalls} from "./CallProvider";
import {reminderStatus, meetingCode, meetingStart, localMeetingDate, qrRuns, type Details, type Meeting} from "@/shared/meetings";

import { InvitePicker } from "./InvitePicker";

export function Meetings({callId, initial="",reminderRef,createInitially=false}:{createInitially?:boolean;callId?:string;initial?:string;reminderRef?:string}) {
  const {api}=useStore();
  const calls=useMemo(()=>callsApi(api),[api]);
  const {joinGroup}=useCalls();
  const {c}=useTheme();
  const color=callId?"#eff6ff":c.text;
  const [choice,setChoice]=useState<"create"|"join"|undefined>(createInitially?"create":undefined);
  const [title,setTitle]=useState("");
  const [input,setInput]=useState("");
  const [date,setDate]=useState("");
  const [time,setTime]=useState("");
  function pickTime(value:string | null) {
    setTime(value || "");
    if (value && !date) setDate(localMeetingDate());
  }
  const [video,setVideo]=useState(false);
  const [items,setItems]=useState<Meeting[]>([]);
  const [selected,setSelected]=useState<Details>();
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [now,setNow]=useState(Date.now);
  const reminder=selected && !callId ? reminderStatus(selected,now) : null;
  function toggleReminder(){
    if(!selected || !reminder?.button || busy)return;
    const current=selected;
    void run(async()=>{
      if(!current.subscribed && !await notificationsAllowed(true)) {
        setNote("Enable notifications for pingpingme in phone settings to receive alerts.");
      }
      const result=await calls.remind(current.code);
      setSelected(value=>value?.code===current.code?{...value,...result}:value);
      calls.meetings().then(({meetings})=>setItems(meetings)).catch(()=>{});
    });
  }
  const qr=useMemo(()=>qrRuns(selected?.qr??""),[selected]);
  const [width,setWidth]=useState(240);
  const scale=Math.max(1,Math.floor(Math.min(width,300)/(qr.size || 1)));
  async function run(fn:()=>Promise<void>){
    setNote("");setBusy(true);
    try{await fn()} catch(e){setNote(e instanceof Error?e.message:"Unavailable")} finally{setBusy(false)}
  }
  useEffect(()=>{
    let live=true;
    const report=(e:Error)=>{if(live) setNote(e.message)};
    if(initial) void calls.details(initial).then(value=>{if(live)setSelected(value)}).catch(report);
    else if(!callId) void calls.meetings().then(async value=>{
      if(!live)return;
      setItems(value.meetings);
      if(!reminderRef)return;
      const match=value.meetings.find(m=>m.reminderRef===reminderRef);
      if(!match){ setNote("This call reminder is no longer available.");return; }
      const detail=await calls.details(match.code);
      if(live)setSelected(detail);
    }).catch(report);
    const timer=setInterval(()=>setNow(Date.now()),10000);
    return ()=>{live=false;clearInterval(timer)};
  },[calls,callId,initial,reminderRef]);
  function show(code:string){
    void run(async()=>{
      if(!code) throw Error("Paste a valid call link");
      setSelected(await calls.details(code));setChoice(undefined);
    });
  }
  function create(){
    void run(async()=>{
      const m=await calls.createMeeting(callId?{callId}:{title:title.trim()||"Group call",media:video?"video":"audio",starts:meetingStart(date,time)});
      setItems(list=>[m,...list]);setSelected(await calls.details(m.code));setChoice(undefined);setNow(Date.now());
    });
  }
  const [sharing,shareMeeting]=useState<Meeting>();
  function action(label:string,fn:()=>void,disabled=false){
    return <Pressable accessibilityRole="button" disabled={disabled||busy} onPress={fn}
      style={{backgroundColor:"#4289df29",borderRadius:14,paddingHorizontal:13,minHeight:46,justifyContent:"center",opacity:disabled||busy?0.5:1}}>
      <Text style={{color,fontSize:14,fontWeight:"600"}}>{label}</Text></Pressable>;
  }
  const field={color,borderWidth:1,borderColor:c.border,borderRadius:12,paddingHorizontal:12,minHeight:48};
  return <View style={{gap:10,padding:callId?2:16}}>
    {sharing && <InvitePicker meeting={sharing} close={()=>shareMeeting(undefined)}/>}
    {!selected && (callId?action("Create call link",create):<View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
      {action("New or scheduled call",()=>setChoice(choice==="create"?undefined:"create"))}
      {action("Join with link",()=>setChoice(choice==="join"?undefined:"join"))}
    </View>)}
    {choice==="create" && <>
      <TextInput placeholderTextColor={c.muted} placeholder="Meeting name" style={field} maxLength={70} value={title} onChangeText={setTitle}/>
      <View style={{gap:4}}>
        <Text style={{color,fontWeight:"600"}}>Start time · local</Text>
        <DateTimeField mode="date" value={date || null} placeholder="Choose date" onChange={v=>{setDate(v || "");if(!v)setTime("")}}/>
        <DateTimeField mode="time" value={time || null} date={date || null} placeholder="Choose time" onChange={pickTime}/>
        {!date && <Text style={{color:c.muted}}>Leave both empty to start now.</Text>}
      </View>
      <View style={{flexDirection:"row",gap:8}}>{action(video?"Video ✓":"Voice ✓",()=>setVideo(!video))}{action("Create link",create)}</View>
    </>}
    {choice==="join" && <><TextInput placeholderTextColor={c.muted} style={field} value={input} onChangeText={setInput} placeholder="Paste call link"/>{action("Preview",()=>show(meetingCode(input)))}</>}
    {!selected && !callId && items.map(m=><View key={m.code} style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <View style={{flex:1}}>{action(m.title+" · "+new Date(m.starts).toLocaleString(),()=>show(m.code))}</View>
      {action("Share",()=>shareMeeting(m))}
    </View>)}
    {selected && <>
      <Text style={{color,fontWeight:"600"}}>{selected.title} · {new Date(selected.starts).toLocaleString()}</Text>
      {!!reminder?.message && <Text accessibilityLiveRegion="polite" style={{color:c.muted}}>{reminder.message}</Text>}
      {!!reminder?.button && <Pressable accessibilityRole="button" disabled={busy} onPress={toggleReminder}
        style={{backgroundColor:c.accentSoft,borderRadius:14,minHeight:48,alignItems:"center",justifyContent:"center",opacity:busy?0.5:1}}>
        <Text style={{color:c.accentStrong,fontWeight:"600",fontSize:16}}>{reminder.button}</Text>
      </Pressable>}
      {__DEV__ && !callId && selected.starts>now+30000 && (selected.host || selected.subscribed) &&
        action("Test reminder in 30 seconds",()=>void run(async()=>{
          if(!await notificationsAllowed(true))throw Error("Enable notifications for pingpingme in phone settings.");
          await calls.testReminder(selected.code);
          setNote("Test scheduled. Close pingpingme and check your notifications in 30 seconds.");
        }))}
      {!!note && <Text accessibilityLiveRegion="polite" style={{color}}>{note}</Text>}
      <View onLayout={event=>setWidth(event.nativeEvent.layout.width)}>
      <View accessible accessibilityLabel="Call QR code" style={{alignSelf:"center",width:scale*qr.size,height:scale*qr.size,backgroundColor:"white"}}>
        {qr.runs.map(({x,y,length},i)=><View key={i} style={{position:"absolute",top:y*scale,left:x*scale,width:scale*length,height:scale,backgroundColor:"black"}}/>)}
      </View>
      </View>
      {!callId && <Text style={{color,fontWeight:"600"}}>{selected.host ? "Join first to start the call. Guests can then join with this code." : "The host must start the call before you join."}</Text>}
      <Text style={{color}}>Share privately. Eligible signed-in people can join until the call ends or the link expires.</Text>
      <Text selectable style={{color}}>{selected.url}</Text>
      {!callId && action(selected.media==="video"?"Join video call":"Join voice call",()=>void joinGroup(selected.code,selected.media),selected.starts>now)}
      {action("Share link",()=>shareMeeting(selected))}
      {selected.host && action("Revoke link",()=>void run(async()=>{await calls.revoke(selected.code);setItems(list=>list.filter(m=>m.code!==selected.code));setSelected(undefined);setNote("Link revoked")}))}
      {action("Close",()=>setSelected(undefined))}
    </>}
    {!selected && !!note && <Text accessibilityLiveRegion="polite" style={{color}}>{note}</Text>}
  </View>;
}
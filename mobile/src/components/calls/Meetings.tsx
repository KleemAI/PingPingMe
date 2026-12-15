import {useState,useEffect,useMemo} from "react";
import {Pressable, View, TextInput, Share, Text} from "react-native";
import {useStore} from "@/lib/store";
import {useTheme} from "@/lib/theme";
import {callsApi} from "@/lib/calls/api";
import {useCalls} from "./CallProvider";
import {meetingCode, meetingTime, qrRuns, type Details, type Meeting} from "@/shared/meetings";

export function Meetings({callId, initial=""}:{callId?:string;initial?:string}) {
  const {api}=useStore();
  const calls=useMemo(()=>callsApi(api),[api]);
  const {joinGroup}=useCalls();
  const {c}=useTheme();
  const color=callId?"#eff6ff":c.text;
  const [choice,setChoice]=useState<"create"|"join">();
  const [title,setTitle]=useState("");
  const [input,setInput]=useState("");
  const [when,setWhen]=useState("");
  const [video,setVideo]=useState(false);
  const [items,setItems]=useState<Meeting[]>([]);
  const [selected,setSelected]=useState<Details>();
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [now,setNow]=useState(Date.now);
  const qr=useMemo(()=>qrRuns(selected?.qr??""),[selected]);
  const scale=Math.max(1,Math.floor(215/qr.size));
  async function run(fn:()=>Promise<void>){
    setNote("");setBusy(true);
    try{await fn()} catch(e){setNote(e instanceof Error?e.message:"Unavailable")} finally{setBusy(false)}
  }
  useEffect(()=>{
    let live=true;
    const report=(e:Error)=>{if(live) setNote(e.message)};
    if(initial) void calls.details(initial).then(value=>{if(live)setSelected(value)}).catch(report);
    else if(!callId) void calls.meetings().then(value=>{if(live)setItems(value.meetings)}).catch(report);
    const timer=setInterval(()=>setNow(Date.now()),10000);
    return ()=>{live=false;clearInterval(timer)};
  },[calls,callId,initial]);
  function show(code:string){
    void run(async()=>{
      if(!code) throw Error("Paste a valid call link");
      setSelected(await calls.details(code));setChoice(undefined);
    });
  }
  function create(){
    void run(async()=>{
      const m=await calls.createMeeting(callId?{callId}:{title:title.trim()||"Group call",media:video?"video":"audio",starts:meetingTime(when)});
      setItems(list=>[m,...list]);setSelected(await calls.details(m.code));setChoice(undefined);setNow(Date.now());
    });
  }
  function action(label:string,fn:()=>void,disabled=false){
    return <Pressable accessibilityRole="button" disabled={disabled||busy} onPress={fn}
      style={{backgroundColor:"#4289df29",borderRadius:14,paddingHorizontal:13,minHeight:46,justifyContent:"center",opacity:disabled||busy?0.5:1}}>
      <Text style={{color,fontSize:14,fontWeight:"600"}}>{label}</Text></Pressable>;
  }
  const field={color,borderWidth:1,borderColor:c.border,borderRadius:12,paddingHorizontal:12,minHeight:48};
  return <View style={{gap:10,padding:callId?2:16}}>
    {!selected && (callId?action("Create call link",create):<View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
      {action("New or scheduled call",()=>setChoice(choice==="create"?undefined:"create"))}
      {action("Join with link",()=>setChoice(choice==="join"?undefined:"join"))}
    </View>)}
    {choice==="create" && <>
      <TextInput placeholderTextColor={c.muted} placeholder="Meeting name" style={field} maxLength={70} value={title} onChangeText={setTitle}/>
      <Text style={{color}}>Local time · leave empty for now</Text>
      <TextInput placeholderTextColor={c.muted} style={field} value={when} onChangeText={setWhen} placeholder="YYYY-MM-DD HH:mm"/>
      <View style={{flexDirection:"row",gap:8}}>{action(video?"Video ✓":"Voice ✓",()=>setVideo(!video))}{action("Create link",create)}</View>
    </>}
    {choice==="join" && <><TextInput placeholderTextColor={c.muted} style={field} value={input} onChangeText={setInput} placeholder="Paste call link"/>{action("Preview",()=>show(meetingCode(input)))}</>}
    {!selected && !callId && items.map(m=><View key={m.code}>{action(m.title+" · "+new Date(m.starts).toLocaleString(),()=>show(m.code))}</View>)}
    {selected && <>
      <Text style={{color,fontWeight:"600"}}>{selected.title} · {new Date(selected.starts).toLocaleString()}</Text>
      <View accessible accessibilityLabel="Call QR code" style={{alignSelf:"center",width:scale*qr.size,height:scale*qr.size,backgroundColor:"white"}}>
        {qr.runs.map(({x,y,length},i)=><View key={i} style={{position:"absolute",top:y*scale,left:x*scale,width:scale*length,height:scale,backgroundColor:"black"}}/>)}
      </View>
      <Text style={{color}}>Share privately. Eligible signed-in people can join until the call ends or the link expires.</Text>
      <Text selectable style={{color}}>{selected.url}</Text>
      {!callId && action(selected.media==="video"?"Join video call":"Join voice call",()=>void joinGroup(selected.code,selected.media),selected.starts>now)}
      {action("Share link",()=>void Share.share({message:selected.title+" · "+new Date(selected.starts).toLocaleString()+"\n"+selected.url}))}
      {!selected.host && selected.starts>now && action(selected.subscribed?"Cancel reminder":"Remind me",()=>void run(async()=>setSelected({...selected,...await calls.remind(selected.code)})))}
      {selected.host && action("Revoke link",()=>void run(async()=>{await calls.revoke(selected.code);setItems(list=>list.filter(m=>m.code!==selected.code));setSelected(undefined);setNote("Link revoked")}))}
      {action("Close",()=>setSelected(undefined))}
    </>}
    {!!note && <Text accessibilityLiveRegion="polite" style={{color}}>{note}</Text>}
  </View>;
}
import { useEffect, useState } from "react";
import { ActivityIndicator, Switch, View } from "react-native";
import { ScrollPad } from "@/components/ScrollPad";
import { Button, Card, Input, Row, T } from "@/components/ui";
import { useStore } from "@/lib/store";
import { advertising, resetInterests, type Dashboard } from "@/shared/advertising";

const words=(s:string)=>s.split(",").map(v=>v.trim()).filter(Boolean);

export default function PrivacyScreen(){
  const {api,state}=useStore();
  const [attempt,retry]=useState(0);
  const [data,setData]=useState<Dashboard>();
  const [problem,setProblem]=useState("");
  const user=state?.me.id;
  useEffect(()=>{
    let current=true;
    const timer=setTimeout(()=>{
      current=false;
      setProblem("The server took too long to respond. Check your connection.");
    },15000);
    advertising(api,"dashboard",{}).then(d=>{
      if(current)setData(d);
    }).catch(()=>{if(current)setProblem("Could not load ad preferences. Check your connection and sign-in.");})
      .finally(()=>clearTimeout(timer));
    return ()=>{current=false;clearTimeout(timer);};
  },[api,user,attempt]);
  if(data)return <Preferences key={user} data={data}/>;
  return <ScrollPad>{problem?<><T>{problem}</T>
    <Button title="Retry" onPress={()=>{setProblem("");retry(n=>n+1);}}/></>:
    <><ActivityIndicator/><T>Loading ad preferences…</T></>}</ScrollPad>;
}

function Preferences({data}:{data:Dashboard}){
  const {api}=useStore();
  const p=data.preferences;
  const [enabled,enable]=useState(p.personalized);
  const [auto,automatic]=useState(p.automatic);
  const [scores,setScores]=useState(data.scores);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [f,set]=useState({country:p.country,interests:p.interests.join(", "),state:p.profile.state??"",
    city:p.profile.city??"",language:p.profile.language??"",gender:p.profile.gender??"",
    age:String(p.profile.age??""),categories:p.profile.categories?.join(", ")??"",
    lat:String(p.profile.location?.lat??""),lng:String(p.profile.location?.lng??"")});
  const input=(k:keyof typeof f,label:string)=><Input label={label} value={f[k]} editable={!busy}
    onChangeText={v=>set({...f,[k]:k==="country"?v.toUpperCase():v})}/>;
  async function perform(action:"save"|"clear"|"location"){
    setBusy(true);setNote("");
    try{
      if(action==="location"){
        const location=await import("expo-location");
        if(!(await location.requestForegroundPermissionsAsync()).granted)throw new Error("Location permission declined. You can enter your city manually.");
        const {coords}=await location.getCurrentPositionAsync({accuracy:location.Accuracy.Balanced});
        set({...f,lat:coords.latitude.toFixed(2),lng:coords.longitude.toFixed(2)});
        setNote("Location filled. Save preferences to use it.");
        return;
      }
      if(action==="clear"){
        await advertising(api,"activity",{kind:"clear"});
        setScores({});setNote("Activity cleared. New activity can build scores again.");
      }else{
        if(enabled&&!!f.lat.trim()!==!!f.lng.trim())throw new Error("Enter both coordinates or clear both.");
        await advertising(api,"preferences",{country:f.country.trim(),personalized:enabled,automatic:enabled&&auto,
          interests:enabled?words(f.interests):[],profile:enabled?{
            city:f.city.trim()||undefined,state:f.state.trim()||undefined,language:f.language.trim()||undefined,
            gender:f.gender||undefined,age:f.age.trim()?Number(f.age):undefined,categories:words(f.categories),
            location:f.lat.trim()?{lat:Number(f.lat),lng:Number(f.lng)}:undefined}:{}});
        if(!enabled||!auto)setScores({});
        if(!enabled){automatic(false);set({...f,interests:"",state:"",city:"",language:"",gender:"",age:"",categories:"",lat:"",lng:""});}
        setNote("Preferences saved");
      }
      resetInterests();
    }catch(e){setNote(e instanceof Error?e.message:"Could not complete request. Please try again.");}
    finally{setBusy(false);}
  }
  return <ScrollPad keyboardShouldPersistTaps="handled">
    <Card>
      <Row title="Personalized ads" right={<Switch accessibilityLabel="Personalized ads" disabled={busy} value={enabled} onValueChange={enable}/>}/>
      {enabled&&<T muted>Automatic matching uses views, time on screen, ad interactions, cart additions and purchases. We measure ad results and show follow-up offers using product activity, checkouts and shop enquiries. Message content is excluded. Recently viewed keeps up to 20 listing IDs.</T>}
      {enabled&&<Row title="Automatic marketplace matching" right={<Switch accessibilityLabel="Automatic marketplace matching" disabled={busy} value={auto} onValueChange={automatic}/>}/>}
      <View style={{padding:16,gap:12}}>
        <T muted>Saving with personalization off clears your profile details and interests. Country stays separate. We compare shopping patterns across opted-in customers for recommendations and similar audiences. Private messages are excluded.</T>
        {input("country","Country code (optional)")}
        {enabled&&auto&&<>
          <T>Use approximate IP location, language and broad categories from marketplace searches, views and purchases. Scores expire after 30 days of inactivity.</T>
          <T muted>{[data.signals.city,data.signals.state,data.signals.country,data.signals.language].filter(Boolean).join(" · ")||"No automatic details yet"}</T>
          <T muted>{data.predictions?.ready?"Shopping patterns available · Updated "+new Date(data.predictions.updated).toLocaleString():"Standard recommendations are available while shopping patterns build."}</T>
          <T weight="600">Interest scores</T>
          <T>{Object.entries(scores).map(([k,v])=>k+" "+v).join(" · ")||"No activity yet"}</T>
          <Button variant="outline" disabled={busy} title="Clear advertising activity" onPress={()=>perform("clear")}/>
          <T muted size={12}>This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.</T>
        </>}
        <Button disabled={busy} title="Save preferences" onPress={()=>perform("save")}/>
        {!!note&&<T>{note}</T>}
      </View>
    </Card>
    {enabled&&<Card><View style={{padding:16,gap:12}}>
      <T weight="600">Optional profile details</T>
      {input("interests","Interests, separated by commas")}{input("categories","Categories, separated by commas")}
      {input("state","State")}{input("city","City")}{input("language","Language")}{input("age","Age (18–100)")}
      <T>Gender</T>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>
        {["","woman","man","nonbinary"].map(g=><Button key={g} small disabled={busy} title={g||"Unspecified"}
          variant={f.gender===g?"primary":"outline"} onPress={()=>set({...f,gender:g})}/>)}
      </View>
      <Button disabled={busy} variant="outline" title="Use my location once" onPress={()=>perform("location")}/>
      {input("lat","Latitude")}{input("lng","Longitude")}
      <Button disabled={busy} variant="ghost" title="Remove coordinates" onPress={()=>set({...f,lat:"",lng:""})}/>
      <Button disabled={busy} title="Save preferences" onPress={()=>perform("save")}/>
      {!!note&&<T>{note}</T>}
    </View></Card>}
  </ScrollPad>;
}

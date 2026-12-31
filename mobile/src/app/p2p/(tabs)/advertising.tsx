import { useCallback } from "react";
import { Linking, Share } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useStore } from "@/lib/store";
import { useP2P } from "@/lib/p2p";
import { useTheme } from "@/lib/theme";
import AdsManager from "@/shared/AdsManager";
import { advertising, promotionFor, resetInterests, type Manage } from "@/shared/advertising";

async function openUrl(url:string){
  if (new URL(url).protocol==="https:") await Linking.openURL(url);
}
async function exportReport(csv:string) {
  await Share.share({title:"Campaigns CSV",message:csv});
}

async function go(target:string){
  if(target==="products") router.navigate("/p2p/ads");
  else if(target==="campaigns") router.navigate("/p2p/advertising");
  else if(/^[\w-]{1,40}$/.test(target)) router.push({pathname:"/p2p/trade/[id]",params:{id:target}});
}

export default function AdvertisingScreen(){
  const {api,state}=useStore();
  const {s}=useP2P();
  const {dark}=useTheme();
  const {product:id,privacy,campaign}=useLocalSearchParams<{product?:string;privacy?:string;campaign?:string}>();
  const locate=useCallback(async()=>{
    const location=await import("expo-location");
    if(!(await location.requestForegroundPermissionsAsync()).granted)return "";
    const {coords}=await location.getCurrentPositionAsync({accuracy:location.Accuracy.Balanced});
    return JSON.stringify([coords.latitude.toFixed(2),coords.longitude.toFixed(2)]);
  },[]);
  const promotion=id ? promotionFor(s.ads.find(a=>a.id===id),s.meId) : undefined;
  // Only the cover bytes cross into the DOM view. Neither private files nor auth headers do.
  const photo=useCallback(async (fileId:string)=>{
    if(!s.ads.some(a=>a.side==="sell" && a.image?.id===fileId)) return "";
    const response=await api("/api/v1/files/"+encodeURIComponent(fileId));
    if(!response.ok) return "";
    const blob=await response.blob();
    return new Promise<string>(resolve=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result));
      reader.onerror=()=>resolve("");
      reader.readAsDataURL(blob);
    });
  },[api,s.ads]);
  const manage=useCallback<Manage>(async(action,body)=>{
    try {
      const result=await advertising(api,action,body);
      if(action==="preferences"||action==="activity") resetInterests();
      return JSON.stringify(result);
    }catch(e){return JSON.stringify({error:e instanceof Error?e.message:"Could not reach the advertising service"});}
  },[api]);
  // Expo's DOM WebView exposes the initial props before the Android page starts.
  if(privacy==="1")return <Redirect href="/p2p/ad-privacy"/>;
  return <AdsManager locate={locate} key={state?.me.id+":"+id+":"+privacy} promotion={promotion} dark={dark} go={go} photo={photo} manage={manage} openUrl={openUrl} exportReport={exportReport}
    focusCampaign={campaign} dom={{style:{flex:1}}}/>;
}

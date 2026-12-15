import { useEffect } from "react";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useCalls } from "@/components/calls/CallProvider";

// A legacy link can focus the existing overlay, never create a second audio room.
export default function CallScreen() {
  const {id} = useLocalSearchParams<{id:string}>();
  const {current,setMinimized} = useCalls();
  useEffect(()=>{if(current?.call.id===id)setMinimized(false)},[current,id,setMinimized]);
  return <Redirect href="/"/>;
}

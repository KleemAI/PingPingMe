import { useEffect, useState } from "react";
import { CallNotify } from "../../../modules/call-notify";
import { useCallWindow } from "./useCallWindow";
import { Animated, BackHandler, View } from "react-native";
import { Text } from "@/components/Typography";
import { usePersonalChats } from "@/lib/people";
import { useCalls } from "./CallProvider";
import { CallRoom } from "./CallRoom.native";

export function ActiveCall() {
  const {current} = useCalls();
  return current ? <Overlay key={current.call.id} /> : <PrivacyCover/>;
}

// Never expose a chat in the OS floating window when the remote person hangs up.
function PrivacyCover() {
  const [floating,setFloating] = useState(()=>!!CallNotify?.isFloatingVideo?.());
  useEffect(()=>{
    if (!floating) return;
    const timer = setInterval(()=>{if(!CallNotify?.isFloatingVideo?.())setFloating(false)},350);
    return ()=>clearInterval(timer);
  },[floating]);
  return floating ? <View style={{position:"absolute",inset:0,backgroundColor:"#0e1621",alignItems:"center",justifyContent:"center",zIndex:999}}>
    <Text style={{color:"white"}}>Call ended</Text>
  </View> : null;
}

function Overlay() {
  const {current, meId, minimized, setMinimized, leave, end, rejoin, settle} = useCalls();
  const floatingWindow = useCallWindow(168, 170, 12, 90, true);
  const {groups} = usePersonalChats();
  useEffect(() => {
    if (minimized) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {setMinimized(true);return true;});
    return () => listener.remove();
  }, [minimized,setMinimized]);
  if (!current) return null;
  const call = current.call;
  const admin = call.createdBy.id === meId || groups.some(g=>g.id===call.groupId && g.admin);
  return <Animated.View {...(minimized ? floatingWindow.handlers : {})} accessibilityViewIsModal={!minimized}
    style={minimized ? {...floatingWindow.style,borderRadius:22,overflow:"hidden",elevation:8,zIndex:500}
      : {position:"absolute",top:0,right:0,bottom:0,left:0,zIndex:500}}>
    <CallRoom current={current} meId={meId} canEndForAll={call.kind==="group" && admin}
      onHangUp={leave} onEndForAll={end} onRejoin={rejoin} onRoomClosed={settle}/>
  </Animated.View>;
}

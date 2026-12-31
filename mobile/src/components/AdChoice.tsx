import {Modal,ScrollView,View} from "react-native";
import {AdReady,generalCopy,options,personalCopy,privacyCopy,useAdChoice} from "@/shared/adChoice";
import {useStore} from "@/lib/store";
import {useTheme} from "@/lib/theme";
import {Button,T} from "./ui";

export function AdChoice({children}:{children:React.ReactNode}){
  const {state,token,ready,api}=useStore();
  const choice=useAdChoice(ready&&token?state?.me.id:undefined,api);
  const {c}=useTheme();
  return <AdReady.Provider value={choice.ready}>
    {children}
    {choice.visible&&<Modal transparent animationType="fade" onRequestClose={()=>{if(!choice.busy)choice.later();}}>
      <View style={{flex:1,backgroundColor:"#0008",justifyContent:"center",alignItems:"center",padding:20}}>
        <ScrollView style={{maxHeight:"88%",flexGrow:0,width:"100%",maxWidth:460,borderRadius:24,backgroundColor:c.screen}}
          contentContainerStyle={{padding:22,gap:16}}>
          <T size={21} weight="700">Choose the ads you see</T>
          <T>{generalCopy}</T><T>{personalCopy}</T><T muted>{privacyCopy}</T>
          {choice.failed&&<T>Couldn’t save your choice. Retry or decide later.</T>}
          {options.map(o=><Button key={o.id} variant="outline" title={o.label} disabled={choice.busy} onPress={()=>choice.choose(o.id)}/>)}
          <Button title="Decide later" variant="ghost" disabled={choice.busy} onPress={choice.later}/>
        </ScrollView>
      </View>
    </Modal>}
  </AdReady.Provider>;
}

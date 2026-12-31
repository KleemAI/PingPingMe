import { openExternalLink } from "@/lib/openExternalLink";
import { AdReady } from "@/shared/adChoice";
import { useEffect,useContext,useCallback, useRef, useState } from "react";
import { AppState, ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ModalSafeArea } from "./ModalSafeArea";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { WebView } from "react-native-webview";
import { useStore } from "@/lib/store";
import { fileUri } from "@/lib/media";
import { useTheme } from "@/lib/theme";
import { Text } from "@/components/Typography";
import { T } from "@/components/ui";
import { Alert } from "react-native";
import { coverListings,controls,feedback,type Control,adDetails, chatAdInfo, chatAdText, viewTimer,recordAdView, requestAd, type ServedAd, type SponsoredProps } from "@/shared/advertising";

export default function Sponsored({slot,onPromotion,context,currentProduct}:SponsoredProps){
  const {api,state,server,token}=useStore();
  const user=state?.me.id;
  const ready=useContext(AdReady);
  const [ad,setAd]=useState<ServedAd|null>(null);
  useFocusEffect(useCallback(()=>{
    if(!user||!ready||context==="")return;
    let active=true;
    const timer=setTimeout(()=>{void requestAd(api,user,slot,"mobile",Platform.OS==="android"||Platform.OS==="ios"?Platform.OS:"other",context).then(async item=>{
      if(!active||(currentProduct&&item?.product?.id===currentProduct))return;
      const photoId=item?.product?.photoId??(__DEV__&&item?.assetUrl==="https://example.invalid/p2c_weekend031.png"?"p2c_weekend031":undefined);
      if(item&&photoId){
        const uri=await fileUri(photoId,server,token);
        if(!uri)return;
        item={...item,assetUrl:uri};
      }
      if(active)setAd(item);
    }).catch(()=>{});},context?400:0);
    return ()=>{clearTimeout(timer);active=false;setAd(null);onPromotion?.(null);};
  },[api,slot,user,server,token,onPromotion,ready,context,currentProduct]));
  if(!ad)return null;
  return <Creative context={context} key={ad.id} ad={ad} slot={slot} onPromotion={onPromotion} close={()=>setAd(null)}/>;
}

function Creative({ad,slot,onPromotion,close,context}:SponsoredProps & {ad:ServedAd;close:()=>void}){
  const {api}=useStore();
  const {c}=useTheme();
  const {width,height}=useWindowDimensions();
  const recordClick=useRef<(()=>void)|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [preview,setPreview]=useState(false);
  const full=(slot==="market"&&!context&&!ad.preview)||preview;
  useEffect(()=>full?coverListings():undefined,[full]);
  const [explaining,setExplaining]=useState(false);
  const wide=width>=620&&width>=height*1.2;
  const video=ad.format==="video";
  const {title,detail,action}=adDetails(ad);
  const ready=()=>setLoaded(true);
  const surface=useRef<React.ComponentRef<typeof View>>(null);
  useEffect(()=>{
    if(!loaded||ad.preview||recordClick.current)return;
    let stopped=false,active=AppState.currentState==="active",generation=0;
    const sample=viewTimer(video,proof=>{
      if(!recordClick.current)recordClick.current=recordAdView(api,ad,onPromotion,proof);
    });
    const sub=AppState.addEventListener("change",state=>{
      generation++;active=state==="active";sample(0);
    });
    const timer=setInterval(()=>{
      if(!active||recordClick.current)return;
      const token=generation;
      surface.current?.measureInWindow((x,y,w,h)=>{
        if(stopped||token!==generation)return;
        const dx=Math.max(0,Math.min(width,x+w)-Math.max(0,x));
        const dy=Math.max(0,Math.min(height,y+h)-Math.max(0,y));
        sample(w*h>0?100*dx*dy/(w*h):0);
      });
    },150);
    return ()=>{stopped=true;clearInterval(timer);sub.remove();};
  },[loaded,ad,api,onPromotion,width,height,video,full]);
  const click=()=>{
    if(!loaded)return;
    recordClick.current?.();
    if(ad.product){
      close();
      router.push({pathname:"/p2p/trade/[id]",params:{id:ad.product.id}});
    }else void openExternalLink(ad.url).catch(()=>{});
  };
  const media=video
    ? <AdVideo url={ad.assetUrl} compact={!full} ready={ready} close={close}/>
    : <Image source={{uri:ad.assetUrl}} resizeMode={full?"contain":"cover"} style={s.fill} onLoad={ready} onError={close}/>;
  const arrow=<Ionicons name={ad.product?"arrow-forward":"open-outline"} size={full?21:16} color={full?"white":c.accentStrong}/>;
  const linkProps={onPress:click,disabled:!loaded,accessibilityRole:"link" as const};
  const [messageText,notify]=useState("");
  const options=(Object.keys(controls) as Control[]).filter(k=>ad.preview?k==="why"||k==="hide":k!=="similar"||!!ad.topic);
  async function choose(k:Control){
    if(k==="why"){notify((ad.preview?"Free preview. No analytics.":chatAdInfo)+" "+(ad.why??""));return;}
    try{
      if(!ad.preview&&!await feedback(api,ad,k))throw Error();
      if(k==="similar"&&ad.topic){router.push({pathname:"/p2p",params:{similar:ad.topic}});}
      if(k==="interested"){notify("Feedback saved. Automatic matching uses it when enabled.");return;}
      if(k==="report"||k==="privateMedia")Alert.alert("Ad reported");
      onPromotion?.(null);close();
    }catch{notify("Could not save feedback. Try again.");}
  }
  const dismiss=()=>{
    if(preview){setPreview(false);return;}
    if(!explaining&&!video)void feedback(api,ad,"skip").catch(()=>{});
    close();
  };
  const menu=explaining&&<ScrollView style={{maxHeight:height*.48,backgroundColor:c.bubbleIn,borderRadius:14}} contentContainerStyle={{padding:12}}>
    {!!messageText&&<T muted size={13}>{messageText}</T>}
    {options.map(k=><Pressable key={k} accessibilityRole="button" style={{padding:12}} onPress={()=>{
      if(k==="reset")Alert.alert("Reset recommendations?","Clear learned scores, recent items and hidden ads.",[{text:"Cancel"},{text:"Reset",onPress:()=>void choose(k)}]);
      else void choose(k);
    }}><T size={15} weight="600" color={k==="report"||k==="privateMedia"?"#dc4949":c.accentStrong}>{controls[k]}</T></Pressable>)}
  </ScrollView>;
  if(!full){
    const {headline,message}=context&&!ad.product?{headline:title,message:detail}:chatAdText(ad);
    return <View ref={surface} collapsable={false} style={[s.banner,{backgroundColor:c.bubbleIn,borderColor:c.border},!loaded&&s.pending]}
      pointerEvents={loaded?"auto":"none"} accessibilityElementsHidden={!loaded} importantForAccessibility={loaded?"auto":"no-hide-descendants"}>
      {ad.preview&&<T weight="700" size={13} color={c.accentStrong}>Advertiser preview · Free · Not counted</T>}
      <View style={s.bannerTop}>
        <View style={s.flex}>
          <View style={s.bannerHeading}>
            <Pressable {...linkProps} style={s.headline} accessibilityLabel={"Ad: "+headline}>
              {!ad.preview&&<T weight="700" size={context?12:14} color={c.accentStrong}>{context?"Sponsored":"Ad"}</T>}
              <T weight="600" size={15} numberOfLines={context?2:1} style={{flexShrink:1}}>{headline}</T>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Ad options" accessibilityState={{expanded:explaining}}
              hitSlop={{top:7,left:3,right:6,bottom:2}} onPress={()=>setExplaining(v=>!v)}
              style={({pressed})=>[s.infoButton,{backgroundColor:c.accentSoft},pressed&&s.pressed]}>
              <T color={c.accentStrong} size={12} weight="500">•••</T>
            </Pressable>
          </View>
          <Pressable {...linkProps} accessibilityLabel={message+" "+action} style={({pressed})=>pressed&&s.pressed}>
            <Text style={[s.description,{color:c.text}]} numberOfLines={3}>
              {message} <Text style={{color:c.accentStrong,fontWeight:"600"}}>{action.replaceAll(" ","\u00a0")}{"\u00a0"}{ad.product?"→":"↗"}</Text>
            </Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole={video?"button":"link"} accessibilityLabel={video?"Play sponsored video":action}
          onPress={video?()=>setPreview(true):click} disabled={!loaded}
          style={({pressed})=>[s.thumb,{borderColor:c.border,backgroundColor:c.card2},pressed&&s.pressed]}>
          <View pointerEvents="none" style={s.flex}>
            {media}
            {video&&<View style={s.play}><Ionicons name="play" size={18} color="white"/></View>}
          </View>
        </Pressable>
      </View>
      {menu}
    </View>;
  }

  const label=<View style={[s.action,s.pill]}>
    <Ionicons name="megaphone-outline" size={15} color="white"/>
    <T size={13} weight="600" color="white">{ad.preview?"Advertiser preview":"Sponsored"}</T>
  </View>;

  return <Modal visible animationType="fade" statusBarTranslucent onRequestClose={dismiss} supportedOrientations={["portrait","landscape"]}>
    <ModalSafeArea edges={["left","right","bottom"]} style={s.screen}>
      <SafeAreaView pointerEvents="box-none" edges={["top"]} style={s.toolbar}>
        {label}
        <Pressable accessibilityLabel="Ad options" style={s.close} onPress={()=>setExplaining(v=>!v)}><T color="white">•••</T></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Close ad" hitSlop={6} onPress={dismiss}
          style={({pressed})=>[s.close,wide&&{backgroundColor:"#ffffff24"},pressed&&s.pressed]}>
          <Ionicons name="close" color="white" size={25}/>
        </Pressable>
      </SafeAreaView>
      {explaining&&<View style={{position:"absolute",top:"15%",left:18,right:18,zIndex:50}}>{menu}</View>}
      <ScrollView style={s.flex} contentContainerStyle={[s.content,wide&&s.wide]} bounces={false}>
        <View ref={surface} collapsable={false} style={[s.stage,wide&&{flexBasis:"55%"}]}>
          {!video&&<Image accessible={false} source={{uri:ad.assetUrl}} blurRadius={24} style={s.backdrop}/>}
          <SafeAreaView edges={wide?[]:["top"]} style={[s.flex,!wide&&s.mediaPad,!wide&&!video&&{paddingBottom:Math.min(height*.07,60)}]}>
            {video ? media : <Pressable {...linkProps} accessible={false} tabIndex={-1} style={s.flex}>{media}</Pressable>}
          </SafeAreaView>
          {!loaded&&<ActivityIndicator style={StyleSheet.absoluteFill} color="white"/>}
          {!video&&!wide&&<View pointerEvents="none" style={[s.fade,{height:Math.min(height*.09,76)}]}/>}
        </View>
        <View style={[s.copy,wide&&s.copyWide,{paddingHorizontal:Math.max(20,Math.min(width*.055,64))}]}>
          <View style={s.details}>
            {ad.product&&<View style={s.line}>
              <Ionicons name="storefront-outline" size={18} color="#c7bdff"/>
              <T weight="600" size={14} color="#c7bdff">P2P Market</T>
            </View>}
            <T weight="600" size={wide?30:26} style={s.title} color="white">{title}</T>
            <T weight={ad.product?"700":"500"} size={ad.product?(width<360?34:42):16}
              style={ad.product?s.price:{marginTop:8}} color={ad.product?"white":"#c7bdff"}>{detail}</T>
            {ad.why&&<T size={12} color="white">Why this ad? {ad.why}</T>}
            <Pressable {...linkProps} style={({pressed})=>[s.action,s.cta,(pressed||!loaded)&&s.pressed]}>
              <T size={17} weight="600" color="white">{action}</T>{arrow}
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </ModalSafeArea>
  </Modal>;
}

function AdVideo({url,compact,ready,close}:{url:string;compact:boolean;ready:()=>void;close:()=>void}){
  if(Platform.OS==="web")return <video src={url} preload="auto" playsInline controls={!compact}
    onLoadedData={ready} onError={close} style={{width:"100%",height:"100%",objectFit:compact?"cover":"contain"}}/>;
  const src=url.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;");
  const html='<meta name="viewport" content="width=device-width"><body style="margin:0;background:#100e24">'+
    '<video '+(compact?'':'controls ')+'playsinline preload="auto" style="width:100%;height:100%;object-fit:'+(compact?'cover':'contain')+
    '" src="'+src+'" onloadeddata="window.ReactNativeWebView.postMessage(1+&quot;&quot;)" onerror="window.ReactNativeWebView.postMessage(0+&quot;&quot;)"></video></body>';
  return <WebView source={{html}} allowsInlineMediaPlayback onError={close} onMessage={e=>e.nativeEvent.data==="1"?ready():close()}
    onShouldStartLoadWithRequest={r=>r.url==="about:blank"||r.url.startsWith("data:text/html")}/>;
}

const s=StyleSheet.create({
  flex:{flex:1},
  fill:{width:"100%",height:"100%"},
  // Keep the header in layout while the media loads. Android clips a zero-height
  // FlatList header, which stops the image from ever delivering its onLoad event.
  pending:{opacity:0},
  pressed:{opacity:.78},
  line:{flexDirection:"row",alignItems:"center",gap:8},
  action:{flexDirection:"row",justifyContent:"center",alignItems:"center",gap:5},
  banner:{marginHorizontal:8,marginVertical:6,paddingVertical:9,paddingLeft:13,paddingRight:10,
    borderRadius:17,borderWidth:StyleSheet.hairlineWidth,boxShadow:"0 1px 4px rgba(20,37,58,0.08)"},
  bannerTop:{flexDirection:"row",alignItems:"flex-start",gap:10},
  bannerHeading:{flexDirection:"row",alignItems:"center",gap:7,marginBottom:3},
  headline:{flexDirection:"row",alignItems:"center",gap:6,flexShrink:1},
  infoButton:{paddingVertical:2,paddingHorizontal:7,borderRadius:12},
  description:{fontSize:14,lineHeight:19},
  thumb:{width:50,height:50,overflow:"hidden",borderRadius:9,borderWidth:StyleSheet.hairlineWidth},
  play:{...StyleSheet.absoluteFill,backgroundColor:"#0006",alignItems:"center",justifyContent:"center"},
  info:{flexDirection:"row",alignItems:"center",gap:12,marginTop:9,paddingTop:8,borderTopWidth:StyleSheet.hairlineWidth},
  hide:{paddingHorizontal:5,minHeight:40,justifyContent:"center"},
  screen:{backgroundColor:"#100e24"},
  content:{flexGrow:1},
  wide:{flexDirection:"row"},
  stage:{overflow:"hidden",flexGrow:1,flexBasis:0,minHeight:240},
  backdrop:{position:"absolute",left:"-25%",top:"-25%",width:"150%",height:"150%"},
  mediaPad:{paddingTop:58},
  fade:{position:"absolute",bottom:0,width:"100%",
    backgroundImage:"linear-gradient(180deg,rgba(16,14,36,0),#100e24)"},
  toolbar:{position:"absolute",zIndex:2,top:0,left:0,right:0,paddingTop:14,paddingHorizontal:18,flexDirection:"row",alignItems:"center",justifyContent:"space-between"},
  pill:{paddingVertical:8,paddingHorizontal:12,borderRadius:24,backgroundColor:"rgba(16,14,36,.72)"},
  close:{width:44,height:44,justifyContent:"center",alignItems:"center",borderRadius:22,backgroundColor:"rgba(16,14,36,.72)"},
  copy:{paddingVertical:28,alignItems:"center",justifyContent:"center",backgroundImage:"radial-gradient(ellipse at 95% 100%,#302060,rgba(48,32,96,0) 75%)"},
  copyWide:{flexBasis:"45%",paddingTop:72},
  details:{width:"100%",maxWidth:480},
  title:{marginTop:10,letterSpacing:-.6},
  price:{marginTop:5,letterSpacing:-1.3},
  cta:{marginTop:26,backgroundColor:"#673bdd",backgroundImage:"linear-gradient(110deg,#7746eb,#6034d8)",borderRadius:16,minHeight:56,gap:10},
});

import { useCallback,useRef,useMemo, useState } from "react";
import { savedShops } from "@/shared/sellerShop";
import { AppState, FlatList, Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/Typography";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "@/lib/store";
import { fromPrice, useP2P } from "@/lib/p2p";
import { Empty, HeaderActions, Sheet, T } from "@/components/ui";
import { ListingCard } from "@/components/P2P";
import { GlassChips, GlassScreen, GlassSearch, useGlass } from "@/components/p2p/glass";
import Sponsored from "@/components/Sponsored";
import { dwell,useFeed } from "@/shared/useFeed";
import { arrange, marketContext, marketInterest, marketResults, type MarketPromotion } from "@/shared/advertising";

type Sort = "featured" | "price" | "fast" | "new";
const SORTS: { id: Sort; label: string }[] = [
  { id: "featured", label: "Featured first" },
  { id: "price", label: "Lowest price" },
  { id: "fast", label: "Fastest delivery" },
  { id: "new", label: "Newest" },
];

/** The market: products people sell — search, category chips, glass listing cards. */
export default function Market() {
  const g = useGlass();
  const insets = useSafeAreaInsets();
  const {api}=useStore();
  const { s, merchant, reload } = useP2P();
  const [cat, setCat] = useState("All");
  const {search,similar}=useLocalSearchParams<{similar?:string;search?:string}>();
  const [q, setQ] = useState(typeof search==="string"?search.slice(0,80):"");
  const context=marketContext(q,cat);
  const [sort, setSort] = useState<Sort>("featured");
  const [promotion, setPromotion] = useState<MarketPromotion|null>(null);
  const [pick, setPick] = useState(false);
  const [busy, setBusy] = useState(false);

  const selling = useMemo(() => s.ads.filter((a) => a.online && a.side === "sell" && a.merchantId !== s.meId && a.availableQty > 0), [s.ads, s.meId]);
  const cats = useMemo(() => ["All", ...Array.from(new Set(selling.map((a) => a.category).filter((x): x is string => !!x))).sort()], [selling]);
  const term = q.trim().toLowerCase();
  const speed = (id: string) => { const m = merchant(id); return m?.sales && m.avgReleaseSec !== undefined ? m.avgReleaseSec : Infinity; };
  const list = selling
    .filter((a) => cat === "All" || a.category === cat)
    .filter((a) => !term || a.product.toLowerCase().includes(term) || (a.category ?? "").toLowerCase().includes(term) || (merchant(a.merchantId)?.name ?? "").toLowerCase().includes(term))
    .sort((a, b) =>
      sort === "price" ? fromPrice(a) - fromPrice(b)
      : sort === "fast" ? speed(a.merchantId) - speed(b.merchantId)
      : sort === "new" ? b.createdAt - a.createdAt
      : Number(b.featured) - Number(a.featured) || b.createdAt - a.createdAt);
  const feed=useFeed(api,s.meId,similar);
  const visible=useRef(new Map<string,(on:boolean)=>void>());
  const active=useRef(false);
  const config = useMemo(() => ({ itemVisiblePercentThreshold: 65 }), []);
  const reloadFeed = feed.reload;
  useFocusEffect(useCallback(()=>{
    reloadFeed();
    const update=(on:boolean)=>{active.current=on;visible.current.forEach(fn=>fn(on));};
    update(AppState.currentState==="active");
    const sub=AppState.addEventListener("change",v=>update(v==="active"));
    return ()=>{update(false);sub.remove();};
  },[reloadFeed]));
  const observe=useCallback(({changed}:{changed:{item:typeof list[number];isViewable:boolean}[]})=>{
    for(const {item:a,isViewable} of changed){
      visible.current.get(a.id)?.(false);
      visible.current.delete(a.id);
      if(isViewable){
        const track=dwell(api,s.meId,(a.category??"")+" "+a.product,a.id,false);
        visible.current.set(a.id,track);track(active.current);
      }
    }
  },[api,s.meId]);
  const { items, sponsoredId } = marketResults(arrange(list,feed.feed,feed.mode,similar,sort==="featured"), promotion, sort === "featured");

  return (
    <GlassScreen>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 6, flexDirection: "row", alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.canGoBack() ? router.back() : router.replace("/")}
          style={{ width: 44, height: 44, marginLeft: -10, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={24} color={g.text} />
        </Pressable>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ flex: 1, marginRight: 6, color: g.text, fontSize: 24, fontWeight: "600", letterSpacing: -0.4 }}>P2P market</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2, marginRight: 6 }}>
          <Text style={{ color: g.text, fontSize: 16, fontWeight: "600" }}>INR</Text>
        </View>
        <HeaderActions />
      </View>
      {!!s.cart?.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingVertical: 4 }}>
        {savedShops(s).map(shop => (
          <Pressable key={shop.id} accessibilityRole="link" onPress={() => router.push({ pathname: "/p2p/merchant/[id]", params: { id: shop.id, tab: "cart" } })}
            style={{ minHeight: 44, paddingHorizontal: 14, backgroundColor: g.accentSoft, borderRadius: 12, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="cart-outline" size={18} color={g.accent} />
            <Text style={{ color: g.accent, fontWeight: "600", fontSize: 14 }}>{shop.name} · Cart ({shop.count})</Text>
          </Pressable>
        ))}
      </ScrollView>}
      <GlassSearch value={q} onChange={value=>{setQ(value);marketInterest(s.meId,value,api);}} placeholder="Search products or sellers" onFilter={() => setPick(true)} filterOn={sort !== "featured"} />
      <Sponsored context={context} slot="market" onPromotion={setPromotion} />
      {cats.length > 1 && <GlassChips items={cats} value={cat} onChange={v=>{setCat(v);marketInterest(s.meId,v,api,"category");}} />}
      <GlassChips items={feed.tabs} value={feed.mode} onChange={v=>{feed.select(v as typeof feed.mode);feed.reload();}} />
      <FlatList keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" viewabilityConfig={config} onViewableItemsChanged={observe}
        data={items}
        keyExtractor={(a) => a.id}
        refreshing={busy}
        onRefresh={async () => { setBusy(true); feed.reload(); await reload(); setBusy(false); }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 0, gap: 12, paddingBottom: 56 }}
        ListEmptyComponent={<Empty icon="storefront-outline" title={feed.mode!=="All"?"No products in this view":term || cat !== "All" ? "Nothing matches" : "Nothing for sale yet"} text="Try All or change your filters." />}
        ListFooterComponent={<Pressable onPress={() => router.push("/p2p/new-ad")} style={{ alignSelf: "center", paddingVertical: 14 }}><Text style={{ color: g.accent, fontWeight: "600", fontSize: 15 }}>+ Sell a product</Text></Pressable>}
        renderItem={({ item }) => <ListingCard ad={item} m={merchant(item.merchantId)}
          onSponsoredOpen={item.id === sponsoredId ? promotion?.click : undefined} />}
      />

      <Sheet open={pick} onClose={() => setPick(false)} title="Sort listings">
        {SORTS.map((o) => (
          <Pressable key={o.id} onPress={() => { setSort(o.id); setPick(false); }} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 }}>
            <Ionicons name={o.id === sort ? "radio-button-on" : "radio-button-off"} size={22} color={o.id === sort ? g.accent : g.muted} />
            <T size={16}>{o.label}</T>
          </Pressable>
        ))}
      </Sheet>
    </GlassScreen>
  );
}

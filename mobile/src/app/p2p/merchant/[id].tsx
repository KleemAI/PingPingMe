import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { inr, STATUS, useP2P } from "@/lib/p2p";
import type { P2PAd } from "@/lib/p2p-types";
import { useTheme } from "@/lib/theme";
import { Avatar, Button, Card, Empty, Input, Pill, Row, T } from "@/components/ui";
import { AdCard, DeliveryLine, InstantBadge, ListingImage, shopIcons } from "@/components/P2P";
import { cartLine, firstPlanId, offer } from "@/shared/p2pMoney";
import { shopChatMode, filterCatalog, shopView, type CartItem, type ShopTab } from "@/shared/sellerShop";

const openTrade = (id: string, plan: string, fromCart = false) =>
  router.push({ pathname: "/p2p/trade/[id]", params: { id, plan, cart: fromCart ? "1" : "0" } });

export default function Merchant() {
  const { id, tab: requested } = useLocalSearchParams<{ id: string; tab?: string }>();
  const { s, merchant, me, reload } = useP2P();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const m = merchant(id);
  const { tab, tabs, own, products, categories, buying, cart, history } = shopView(s, id, requested);
  const selected = categories.includes(category) ? category : "";
  const list = filterCatalog(products, selected, query);
  const go = (next: ShopTab) => router.setParams({ tab: next });
  const mode = m && products.length ? shopChatMode(me, m) : null;
  const chat = !m || !mode ? undefined : mode === "shopping"
    ? () => router.push({ pathname: "/p2p/shop-chat/[id]", params: { id: m.id } })
    : () => router.push({ pathname: "/people/[id]", params: { id: "new", userId: m.id, name: m.name, role: m.kind, catalog: m.shopBot === false ? "" : "1" } });
  if (!m && !cart.length) return <Empty icon="storefront-outline" title="This shop is unavailable" />;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: c.screen }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await reload(); setRefreshing(false); }} tintColor={c.accent} />}
      contentContainerStyle={{ width: "100%", maxWidth: 800, alignSelf: "center", padding: 14, gap: 14, paddingBottom: 30 + insets.bottom }}>
      <Stack.Screen options={{ title: own ? "My shop preview" : "Seller shop" }} />
      <Card style={{ borderRadius: 21, backgroundColor: c.card }}>
        <View style={{ backgroundColor: "#133566", backgroundImage: "linear-gradient(112deg, #102D56 0%, #174982 72%, #156795 100%)", padding: 17, gap: 14, overflow: "hidden" }}>
          <View pointerEvents="none" style={{ position: "absolute", right: -72, top: -88, height: 235, width: 235, borderRadius: 120, borderWidth: 32, borderColor: "#ffffff0c" }} />
          {m ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ padding: 2, backgroundColor: "#ffffff3d", borderRadius: 30 }}>
              <Avatar name={m.name} size={48} />
            </View>
            <View style={{ flex: 1, gap: 5 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <T weight="700" size={18} color="#fff" style={{ flexShrink: 1 }}>{m.name}</T>
                {m.verified && <Ionicons name="checkmark-circle" size={17} color="#8ee5f6" accessibilityLabel="Verified" />}
              </View>
              <T size={13} color="#dceaff">{products.length} {products.length === 1 ? "product" : "products"}{m.trades ? "  ·  " + m.trades + (m.trades === 1 ? " trade" : " trades") : "  ·  New seller"}</T>
            </View>
          </View> : <T color="#fff" weight="600">Shop unavailable</T>}
          {(own || chat) && <Pressable accessibilityRole="button" onPress={own ? () => router.navigate("/p2p/ads") : chat}
            style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: pressed ? "#deebff" : "#fff", borderRadius: 13 })}>
            <Ionicons name={own ? "settings-outline" : "chatbubble-ellipses-outline"} size={18} color="#164b87" />
            <T size={14} weight="600" color="#123963">{own ? "Manage products" : mode === "shopping" ? "Shop menu" : "Chat with seller"}</T>
          </Pressable>}
        </View>
        {!!m?.sales && <View style={{ paddingTop: 10, paddingHorizontal: 15 }}><DeliveryLine m={m} size={12} /></View>}
        {!own && <View style={{ flexDirection: "row", paddingHorizontal: 5, paddingTop: 5 }}>
          {tabs.map(t => {
            const active = t.id === tab;
            const color = active ? c.accentStrong : c.muted;
            return <Pressable key={t.id} accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={() => go(t.id)}
              style={({ pressed }) => ({ flex: t.id === "history" ? 1.35 : 1, alignItems: "center", minHeight: 64, paddingVertical: 10, gap: 6, borderBottomWidth: 3,
                borderColor: active ? c.accentStrong : "transparent", opacity: pressed ? 0.65 : 1 })}>
              <View>
                <Ionicons name={shopIcons[t.id]} size={20} color={color} />
                {t.id === "cart" && cart.length > 0 && <View style={{ position: "absolute", top: -7, left: 15, minWidth: 17, paddingHorizontal: 4, height: 17, justifyContent: "center", alignItems: "center", backgroundColor: c.accent, borderRadius: 10 }}>
                  <T size={11} color="#fff" weight="700">{cart.length}</T>
                </View>}
              </View>
              <T weight={active ? "700" : "500"} size={12.5} style={{ textAlign: "center" }} color={color}>{t.label}</T>
            </Pressable>;
          })}
        </View>}
      </Card>

      {tab === "catalog" && <>
        {products.length > 0 && <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.input, borderRadius: 15, paddingLeft: 14, paddingRight: 4, borderWidth: 1, borderColor: c.border }}>
          <Ionicons name="search-outline" color={c.muted} size={19} />
          <View style={{ flex: 1 }}><Input value={query} onChangeText={setQuery} placeholder="Search this shop" accessibilityLabel="Search this shop" autoCorrect={false}
            style={{ borderWidth: 0, paddingHorizontal: 0, fontSize: 15 }} /></View>
          {!!query && <Pressable onPress={() => setQuery("")} accessibilityLabel="Clear search" accessibilityRole="button" style={{ padding: 12 }}><Ionicons name="close-circle" color={c.muted} size={19} /></Pressable>}
        </View>}
        {categories.length > 1 && <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ alignItems: "center", gap: 8 }}>
          {["", ...categories].map(cat => (
            <Pressable key={cat} accessibilityRole="button" accessibilityState={{ selected: selected === cat }} onPress={() => setCategory(cat)}
              style={{ minHeight: 42, maxWidth: 240, justifyContent: "center", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 24, borderWidth: 1, borderColor: selected === cat ? c.primary : c.border, backgroundColor: selected === cat ? c.primary : c.card }}>
              <T weight="600" size={14} color={selected === cat ? c.onPrimary : c.text}>{cat || "All products"}</T>
            </Pressable>
          ))}
        </ScrollView>}
        {!list.length && <Empty icon="storefront-outline" title={products.length ? "No matching products" : "No products for sale"}
          text={products.length ? "Try another category or search." : own ? "Your published sell listings will appear here." : undefined} />}
        {list.map(ad => <Product key={ad.id} ad={ad} own={own} cart={cart} viewCart={() => go("cart")} />)}
        {!!buying.length && <>
          <T size={17} weight="700">Also looking to buy</T>
          {buying.map(ad => <AdCard key={ad.id} ad={ad} action={own || !ad.availableQty ? undefined : "Sell"} />)}
        </>}
      </>}

      {tab === "cart" && <Cart cart={cart} products={products} browse={() => go("catalog")} />}
      {tab === "history" && <Card>
        {!history.length && <Empty icon="receipt-outline" title="No past orders here" />}
        {history.map(o => <Row key={o.id} title={o.product + " × " + o.qty}
          subtitle={o.ref + " · " + new Date(o.createdAt).toLocaleDateString("en-IN")}
          onPress={() => router.push({ pathname: "/p2p/order/[id]", params: { id: o.id } })}
          right={<T weight="700">{inr(o.amount)}</T>}>
          <Pill tone={STATUS[o.status].tone} label={STATUS[o.status].label} />
        </Row>)}
      </Card>}
      {tab === "support" && <Card style={{ padding: 16, gap: 14 }}>
        <T weight="700" size={18}>How can we help?</T>
        {chat && <Button title={mode === "shopping" ? "Shop menu" : "Ask the seller about a product"} icon="chatbubble-outline" onPress={chat} />}
        <T muted size={14}>For payment or delivery issues, open the order and use its chat. If the issue continues, use the appeal option on eligible orders.</T>
        <Button variant="outline" title="Order history" onPress={() => go("history")} />
      </Card>}
    </ScrollView>
  );
}

function Product({ ad, own, cart, viewCart }: { ad: P2PAd; own: boolean; cart: CartItem[]; viewCart: () => void }) {
  const { c } = useTheme();
  const { run } = useP2P();
  const [planId, select] = useState(() => firstPlanId(ad));
  const { price, min, available } = offer(ad, planId);
  const saved = cart.some(row => row.adId === ad.id && row.planId === planId);
  return (
    <Card style={{ padding: 16, gap: 12, borderRadius: 20, backgroundColor: c.card }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <ListingImage ad={ad} size={70} />
        <View style={{ flex: 1, gap: 5 }}>
          <T color={c.accentStrong} weight="600" size={12.5}>{ad.category || "Other"}</T>
          <T weight="700" size={17}>{ad.product}</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            <Pill tone={ad.availableQty ? "green" : "red"} label={ad.availableQty ? ad.availableQty + " left" : "Sold out"} />
            {ad.autoDelivery && <InstantBadge />}
          </View>
        </View>
      </View>
      {!!ad.plans?.length && <T weight="600" size={14}>Choose a plan</T>}
      {ad.plans?.map(p => {
        const disabled = !offer(ad, p.id).available;
        const on = p.id === planId && !disabled;
        return <Pressable key={p.id} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={() => select(p.id)}
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderRadius: 12, minHeight: 46, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: on ? c.accent : c.border, backgroundColor: on ? c.accentSoft : c.card, gap: 8 }}>
          <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={18} color={on ? c.accentStrong : c.muted} />
          <T size={14} muted={disabled} weight="600" style={{ flex: 1 }}>{p.label}</T>
          <T size={14} weight={on ? "700" : "500"} color={disabled ? c.muted : c.text}>{inr(p.price)}</T>
          {disabled && <Pill tone="red" label={p.soldOut || !ad.availableQty ? "Sold out" : "Unavailable"} />}
        </Pressable>;
      })}
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", borderTopWidth: 1, borderColor: c.border, paddingTop: 12, gap: 6 }}>
        <T weight="700" size={20}>{inr(price)}</T>
        <T muted size={13}>{ad.unit ?? "/ unit"}{min > 1 && ` · Min ${min}`}</T>
        {!available && ad.availableQty > 0 && <Pill tone="amber" label="Unavailable" />}
      </View>
      {!own && available && <View style={{ flexDirection: "row", gap: 10 }}>
        <Button style={{ flex: 1, paddingHorizontal: 8 }} variant="outline" icon="cart-outline" title={saved ? "View cart" : min > 1 ? `Add ${min} to cart` : "Add to cart"}
          onPress={saved ? viewCart : () => run("p2p.cart.set", { adId: ad.id, planId, qty: min }, "Added to cart")} />
        <Button style={{ flex: 1, paddingHorizontal: 8 }} title="Buy now" onPress={() => openTrade(ad.id, planId)} />
      </View>}
    </Card>
  );
}

function Cart({ cart, products, browse }: { cart: CartItem[]; products: P2PAd[]; browse: () => void }) {
  const { run } = useP2P();
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const change = async (item: CartItem, qty: number) => {
    setBusy(true);
    try { await run("p2p.cart.set", { adId: item.adId, planId: item.planId, qty }); }
    finally { setBusy(false); }
  };
  const rows = cart.map(item => ({ ...cartLine(products, item), item }));
  if (!rows.length) return <><Empty icon="cart-outline" title="Your cart is empty" /><Button variant="outline" title="Browse catalog" onPress={browse} /></>;
  return <>
    <T muted size={14}>Check out each item separately. Stock is held when you create an order.</T>
    {rows.map(({ item, title, valid, amount, option }) => (
      <Card key={item.adId + ":" + item.planId} style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
          <View style={{ flex: 1, gap: 4 }}>
            <T weight="600">{title}</T>
            <T size={13} muted>{valid ? inr(option!.price) + " each" : "Unavailable at this quantity"}</T>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={"Remove " + title} disabled={busy} onPress={() => change(item, 0).catch(() => {})}
            style={{ padding: 12 }}><Ionicons name="trash-outline" size={20} color={c.danger} /></Pressable>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <Pressable accessibilityLabel={"Decrease " + title} accessibilityRole="button" disabled={busy || !option?.available || item.qty <= option.min}
            onPress={() => change(item, Math.min(item.qty - 1, option!.max)).catch(() => {})}
            style={{ padding: 12, borderRadius: 13, backgroundColor: c.accentSoft, opacity: busy || !option?.available || item.qty <= option.min ? 0.45 : 1 }}>
            <Ionicons name="remove" color={c.accentStrong} size={20} />
          </Pressable>
          <T weight="600">{item.qty}</T>
          <Pressable accessibilityLabel={"Increase " + title} accessibilityRole="button" disabled={busy || !option?.available || item.qty >= option.max}
            onPress={() => change(item, item.qty + 1).catch(() => {})}
            style={{ padding: 12, borderRadius: 13, backgroundColor: c.accentSoft, opacity: busy || !option?.available || item.qty >= option.max ? 0.45 : 1 }}>
            <Ionicons name="add" color={c.accentStrong} size={20} />
          </Pressable>
          {valid && <T weight="700" style={{ flex: 1, textAlign: "right" }}>{inr(amount)}</T>}
        </View>
        {valid && <Button disabled={busy} title="Checkout" onPress={() => openTrade(item.adId, item.planId, true)} />}
      </Card>
    ))}
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, flexWrap: "wrap", paddingHorizontal: 6 }}>
      <T size={16} weight="600">Subtotal</T><T size={20} weight="700">{inr(rows.reduce((total, r) => total + r.amount, 0))}</T>
    </View>
    <Button variant="outline" title="Continue shopping" onPress={browse} />
  </>;
}

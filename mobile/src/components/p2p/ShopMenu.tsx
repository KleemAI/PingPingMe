import { ActivityIndicator, Keyboard, Pressable, TextInput, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Button, T } from "@/components/ui";
import { ProductImage } from "@/components/ProductGallery";
import { shopTabs } from "@/shared/sellerShop";
import { useTheme } from "@/lib/theme";
import type { ShopChoice } from "@/lib/types";
import { useStore } from "@/lib/store";
import { productLines, useShopPreview, type ChatShop, type ShopBubble } from "@/shared/chatShop";

const row = { flexDirection: "row", alignItems: "center", gap: 7 } as const;
const tap = { ...row, justifyContent: "center", minHeight: 42, minWidth: 42, borderRadius: 13, paddingHorizontal: 9 } as const;

const icons = { catalog: "storefront-outline", cart: "cart-outline", support: "headset-outline", history: "time-outline" } as const;

export function MenuButton({ menu, onPress }: { menu: ChatShop; onPress?: () => void }) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 350 || fontScale > 1.2;
  return <Pressable accessibilityRole="button" accessibilityLabel="Menu" accessibilityState={{ expanded: menu.expanded }}
    onPress={() => { Keyboard.dismiss(); onPress?.(); menu.toggle(); }}
    style={({ pressed }) => ({ flexDirection: "row", gap: 4, alignItems: "center", justifyContent: "center",
      backgroundColor: pressed ? "#105ab2" : "#1671dc", paddingHorizontal: 11, minHeight: 36, borderRadius: 22, marginVertical: 4 })}>
    <Ionicons name="menu" size={20} color="white" />{!compact && <T size={15} weight="700" color="white">Menu</T>}
  </Pressable>;
}

export function ShopMenu({ menu }: { menu: ChatShop }) {
  const { c, tone, dark } = useTheme();
  if (!menu.sellerId || (!menu.expanded && !menu.error)) return null;
  return <View style={{ backgroundColor: c.header, paddingHorizontal: 10, paddingBottom: 10 }}>
    {!!menu.error && <View accessibilityLiveRegion="polite" style={{ padding: 6 }}><T color={c.danger} size={13}>{menu.error}</T></View>}
    {menu.expanded && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {shopTabs.map(({ id, label }) => {
        const tint = tone(({ catalog: "blue", cart: "violet", support: "teal", history: "amber" } as const)[id]);
        return <Pressable key={id} accessibilityRole="button" accessibilityLabel={label}
          disabled={menu.busy} onPress={() => id === "catalog" || id === "cart" ? menu.send(id) : menu.open(id)}
          style={({ pressed }) => ({ ...row, flexBasis: "46%", flexGrow: 1, paddingHorizontal: 10, paddingVertical: 9,
            borderRadius: 16, minHeight: 55, borderWidth: 1, borderColor: pressed ? c.accent : c.border,
            backgroundColor: pressed ? c.accentSoft : dark ? "#25373f" : "#f8fafd" })}>
          <View style={{ width: 33, height: 33, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: tint.bg }}>
            {menu.pendingAction === id ? <ActivityIndicator size="small" color={tint.fg}/> : <Ionicons name={icons[id]} size={19} color={tint.fg}/>}
          </View>
          <T size={14} weight="600" style={{ flexShrink: 1 }}>{label}</T>
        </Pressable>;
      })}
    </View>}
  </View>;
}

function Products({ menu, choices, direct = false }: { menu: ChatShop; choices: ShopChoice[]; direct?: boolean }) {
  const { width, fontScale } = useWindowDimensions();
  const { c, dark } = useTheme();
  const compact = width < 350 || fontScale > 1.2;
  const limit = compact ? 4 : 6;
  const visible = direct ? choices.slice(0, limit) : choices;
  return <View style={{ gap: 8 }}>
    {direct && <View style={{ ...row, minHeight: 32, paddingHorizontal: 3 }}>
      <Ionicons name="bag-handle-outline" size={19} color={c.accentStrong}/>
      <T weight="700" size={16} style={{ flexShrink: 1 }}>Choose a product</T>
      {choices.length > limit && <Pressable accessibilityRole="button" hitSlop={6} disabled={menu.busy}
        onPress={() => menu.send("catalog")} style={{ ...row, gap: 2, marginLeft: "auto" }}>
        <T color={c.accentStrong} weight="600" size={13}>View all ({choices.length})</T>
        <Ionicons name="chevron-forward" size={14} color={c.accentStrong} />
      </Pressable>}
    </View>}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
      {visible.map((p, i) => {
        const { price, stock } = productLines(p);
        return <Pressable key={p.value ?? i} accessibilityRole="button" accessibilityLabel={p.label}
          accessibilityHint={p.detail} disabled={menu.busy || !!p.disabled} accessibilityState={{ disabled: menu.busy || !!p.disabled }}
          onPress={() => direct ? menu.send("product", undefined, p.value) : menu.choose(p, i)}
          style={({ pressed }) => ({ width: compact ? "48.6%" : "31.8%", borderRadius: 16, alignItems: "center",
            justifyContent: "center", gap: 4, minHeight: 92, paddingVertical: 11, paddingHorizontal: 6,
            borderWidth: 1, borderColor: pressed ? c.accent : dark ? "#34495e" : "#d8e3f2",
            backgroundColor: pressed ? c.accentSoft : dark ? "#1f3042" : "#fff",
            boxShadow: "0px 2px 4px rgba(22, 45, 83, 0.05)" })}>
          <T size={14} weight="600" color={p.disabled ? c.muted : c.text} style={{ textAlign: "center", lineHeight: 18 }}>{p.label}</T>
          {!!price && <T size={13} weight="700" color={p.disabled ? c.danger : c.accentStrong} style={{ textAlign: "center" }}>{price}</T>}
          {!!stock && <T muted size={12} style={{ textAlign: "center" }}>{stock}</T>}
        </Pressable>;
      })}
    </View>
  </View>;
}

export function ShopPreview({ menu }: { menu: ChatShop }) {
  const { api } = useStore();
  const { c } = useTheme();
  const items = useShopPreview(menu, api, "/api/v1");
  if (items === null) return null;
  if (!items) return <ActivityIndicator accessibilityLabel="Loading products" color={c.accentStrong} style={{ padding: 16 }} />;
  if (!items.length) return null;
  return <View style={{ paddingTop: 10 }}><Products menu={menu} choices={items} direct /></View>;
}

export function ShopMessage({ message, menu }: { message: ShopBubble; menu: ChatShop }) {
  const { c } = useTheme();
  const card = message.shopCard!;
  const current = message.id === menu.activeId;
  const receipt = !!card.orderId;
  if (current && card.kind === "catalog" && card.choices?.[0]?.action === "product") {
    return <View style={{ marginVertical: 6, gap: 7 }}>
      <View style={{ padding: 11, borderRadius: 14, alignSelf: "flex-start", backgroundColor: c.bubbleIn }}>
        <T size={15} weight="600">{message.text}</T>
      </View>
      <Products choices={card.choices} menu={menu} />
      <Pressable onPress={() => menu.send("cancel")} disabled={menu.busy} style={{ ...tap, backgroundColor: c.bubbleIn }}>
        <T weight="600" size={14} color={c.danger}>Cancel</T>
      </Pressable>
    </View>;
  }
  const step = (up: boolean) => {
    const disabled = menu.busy || (up ? menu.qty >= card.max! : menu.qty <= card.min!);
    return <Pressable accessibilityRole="button" accessibilityLabel={up ? "Increase quantity" : "Decrease quantity"}
      disabled={disabled} style={{ ...tap, opacity: disabled ? 0.45 : 1, backgroundColor: c.accentSoft }}
      onPress={() => menu.setQty(menu.qty + (up ? 1 : -1))}>
      <Ionicons name={up ? "add" : "remove"} size={20} color={c.accentStrong}/>
    </Pressable>;
  };
  return <View style={{ marginVertical: 5, gap: 8 }}>
    {message.direction === "out" && !!card.reply && <View style={{ alignSelf: "flex-end", maxWidth: "86%", paddingHorizontal: 14, paddingVertical: 9,
      backgroundColor: c.bubbleOut, borderRadius: 18, borderBottomRightRadius: 5 }}>
      <T size={15}>{card.reply}</T>
    </View>}
    <View style={{ alignSelf: "flex-start", width: current || receipt ? "96%" : undefined, maxWidth: 410,
      borderRadius: 18, borderBottomLeftRadius: 5, padding: 13, gap: 7, backgroundColor: c.bubbleIn }}>
      <View style={row}>
        <Ionicons name={receipt ? "checkmark-circle" : "storefront-outline"} size={17} color={receipt ? c.success : c.accentStrong}/>
        <T weight="700" size={13} color={c.accentStrong}>{card.kind === "released" ? "Units released" : receipt ? "Order" : "Shop"}</T>
        <T muted size={11} style={{ marginLeft: "auto", paddingLeft: 12 }}>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</T>
      </View>
      <T weight="700" size={16}>{message.text}</T>
      {!!card.details && <T size={14} muted style={{ lineHeight: 21 }}>{card.details}</T>}
      {current && <>
        {card.choices?.map((choice, index) => <Pressable key={index} accessibilityRole="button" accessibilityState={{ disabled: !!(choice.disabled || menu.busy) }}
          disabled={choice.disabled || menu.busy} onPress={() => menu.choose(choice, index)}
          style={({ pressed }) => ({ ...row, borderRadius: 13, minHeight: 48, paddingVertical: 10, paddingHorizontal: 11, backgroundColor: c.card,
            borderWidth: 1, borderColor: pressed ? c.accent : c.border, opacity: choice.disabled || menu.busy ? 0.6 : 1 })}>
          {!!choice.imageId && <View style={{ width: 40, height: 40, overflow: "hidden", borderRadius: 10 }}>
            <ProductImage id={choice.imageId} name={choice.label} />
          </View>}
          <View style={{ flex: 1, gap: 2 }}>
            <T weight="600" size={15}>{choice.label}</T>
            {!!choice.detail && <T size={13} color={choice.disabled ? c.danger : c.accentStrong}>{choice.detail}</T>}
          </View>
          {!choice.disabled && <Ionicons name="chevron-forward" size={17} color={c.muted} />}
        </Pressable>)}
        {card.kind === "quantity" && <>
          <View style={{ ...row, gap: 14 }}>{step(false)}<T weight="700">{menu.qty}</T>{step(true)}
            <T weight="700" size={19} style={{ marginLeft: "auto" }}>{menu.total}</T>
          </View>
          <Button title="Continue" disabled={menu.busy} onPress={() => menu.send("quantity")} />
          <Button variant="outline" title="Save quantity to cart" disabled={menu.busy} onPress={() => menu.send("save")} />
        </>}
        {card.kind === "cart" && <Button variant="outline" title="Manage cart" onPress={() => menu.open("cart")} />}
        {card.kind === "review" && <>
          {card.needsEmail && <>
            <T muted size={13}>Activation email · Shared with the seller when confirmed</T>
            <TextInput accessibilityLabel="Activation email" autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
              value={menu.email} editable={!menu.busy} onChangeText={menu.setEmail} maxLength={254}
              placeholder="you@example.com" placeholderTextColor={c.muted}
              style={{ backgroundColor: c.card, color: c.text, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: c.border }} />
          </>}
          <Button title={"Confirm order · " + menu.total} disabled={menu.busy || !menu.emailValid} onPress={() => menu.send("confirm")} />
        </>}
        <View style={row}>
          {card.item && <Pressable accessibilityRole="button" style={tap} disabled={menu.busy} onPress={() => menu.send("back")}><T weight="600" size={14} muted>Back</T></Pressable>}
          <Pressable accessibilityRole="button" style={{ ...tap, marginLeft: "auto" }} disabled={menu.busy} onPress={() => menu.send("cancel")}><T weight="600" size={14} muted>Cancel</T></Pressable>
        </View>
      </>}
      {card.orderId && <Button title="Open order" onPress={() => router.push({ pathname: "/p2p/order/[id]", params: { id: card.orderId! } })} />}
    </View>
  </View>;
}

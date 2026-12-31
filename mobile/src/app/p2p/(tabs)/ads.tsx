import { Pressable, Switch, View } from "react-native";
import { router } from "expo-router";
import { useTheme } from "@/lib/theme";
import { inr, useP2P } from "@/lib/p2p";
import { Button, Card, Empty, Pill, T } from "@/components/ui";
import { ScrollPad } from "@/components/ScrollPad";
import { ProductImage } from "@/components/ProductGallery";
import { promotionFor } from "@/shared/advertising";

/** Your own ads: switch them on/off the market, see what is held by open orders, post new ones. */
export default function MyAds() {
  const { c } = useTheme();
  const { s, me, run } = useP2P();
  const mine = s.ads.filter((a) => a.merchantId === s.meId).sort((a, b) => b.createdAt - a.createdAt);
  const toRelease = s.orders.filter((o) => o.sellerId === s.meId && o.status === "paid");
  const held = (adId: string) => s.orders.filter((o) => o.adId === adId && ["pending_payment", "paid", "appeal"].includes(o.status)).reduce((n, o) => n + o.qty, 0);

  return (
    <ScrollPad>
      {toRelease.map((o) => (
        <Button key={o.id} variant="outline" icon="alert-circle-outline" title={`${o.ref} — verify payment`} onPress={() => router.push({ pathname: "/p2p/order/[id]", params: { id: o.id } })} />
      ))}
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 15 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <T weight="700">Shop menu</T>
            <T size={13} muted>{me.shopBot === undefined ? "Add payment details in Profile to enable shopping in chat." : "Show your catalog and shopping menu in chat."}</T>
          </View>
          <Switch accessibilityLabel="Shop menu" disabled={me.shopBot === undefined} value={!!me.shopBot}
            onValueChange={enabled => { run("p2p.shop.toggle", { enabled }, enabled ? "Shop menu on" : "Shop menu off").catch(() => {}); }} />
        </View>
      </Card>
      <Button variant="outline" icon="storefront-outline" title="Preview my shop"
        onPress={() => router.push({ pathname: "/p2p/merchant/[id]", params: { id: s.meId } })} />
      <Button icon="add" title="Add a product" onPress={() => router.push("/p2p/new-ad")} />
      {mine.length === 0 && <Card><Empty icon="megaphone-outline" title="No products yet" text="Add your first product to sell it on the market." /></Card>}
      {mine.map((a) => {
        const promotion = promotionFor(a,s.meId);
        return (
        <Card key={a.id}>
          <View style={{ padding: 14, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {a.image && <View style={{width:42,height:42,borderRadius:10,overflow:"hidden"}}><ProductImage id={a.image.id} name={a.product}/></View>}
              <Pill tone={a.side === "sell" ? "green" : "blue"} label={a.side === "sell" ? "Sell" : "Buy"} />
              <T weight="600" style={{ flex: 1 }} numberOfLines={1}>{a.product}</T>
              {!a.pendingReason && (
                <>
                  <T muted size={12.5}>{a.online ? "Online" : "Offline"}</T>
                  <Switch value={a.online} onValueChange={() => { run("p2p.ad.toggle", { id: a.id }, a.online ? "Product removed from the market" : "Product is back on the market").catch(() => {}); }}
                    trackColor={{ true: c.accent, false: c.borderStrong }} thumbColor="#fff" accessibilityLabel={a.online ? "Take offline" : "Put online"} />
                </>
              )}
            </View>
            {a.pendingReason === "verification" && (
              <Pressable accessibilityRole="link" accessibilityHint="Open seller verification"
                onPress={() => router.navigate("/p2p/verification")}
                style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}>
                <T size={13} weight="600" color={c.noteText} style={{ backgroundColor: c.note, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
                  Pending verification ›
                </T>
              </Pressable>
            )}
            {a.pendingReason === "payment" && (
              <Button variant="outline" icon="wallet-outline" title="Add payment details" onPress={() => router.push("/p2p/profile")} />
            )}
            <T weight="700" size={18}>{inr(a.price)} <T muted size={12.5}>/ unit</T></T>
            <T muted size={12.5}>{a.availableQty} of {a.totalQty} available · {held(a.id)} held by open orders</T>
            <T muted size={12.5}>Limit {inr(a.minAmount)} – {inr(a.maxAmount)} · {a.payments.join(", ")} · pay within {a.payWindowMin} min</T>
            {a.side === "sell" && (
              <>
                <T muted size={12.5}>{a.delivery ? "Automatic delivery" : "You deliver yourself"}{a.askEmail ? " · asks the buyer for an email" : ""}</T>
                {promotion.reason && <T muted size={13}>{promotion.reason}</T>}
                <View style={{flexDirection:"row",gap:8,flexWrap:"wrap",marginTop:6}}>
                  <Button style={{flexGrow:1}} disabled={!promotion.product} icon="megaphone-outline" title="Promote"
                    onPress={() => router.navigate({pathname:"/p2p/advertising",params:{product:a.id}})}/>
                  <Button style={{flexGrow:1}} variant="outline" icon="create-outline" title="Edit listing" onPress={() => router.push({ pathname: "/p2p/new-ad", params: { edit: a.id } })} />
                </View>
              </>
            )}
          </View>
        </Card>
      );})}
    </ScrollPad>
  );
}

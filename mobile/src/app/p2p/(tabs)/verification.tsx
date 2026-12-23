import { View } from "react-native";
import { Redirect, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ScrollPad } from "@/components/ScrollPad";
import { Button, Card, T } from "@/components/ui";
import { FaceCheck } from "@/components/p2p/FaceCheck";
import { ReviewQueue } from "@/components/p2p/ReviewQueue";
import { SellerReview } from "@/components/p2p/SellerReview";
import { useP2P } from "@/lib/p2p";
import { useStore } from "@/lib/store";
import { DEFAULT_SERVER } from "@/lib/startup";
import { trustedReviewServer } from "@/shared/faceCamera";
import { isolatedMarketTest } from "@/lib/storage";
import { useTheme } from "@/lib/theme";
import { sellerProgress, verificationInfo, verificationSteps } from "@/shared/sellerReview";

function Progress({ step }: { step: number }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", paddingVertical: 8 }}>
      {verificationSteps.map((label, index) => {
        const done = index < step;
        const current = index === step;
        return (
          <View key={label} accessible accessibilityLabel={label + (done ? ", completed" : current ? ", current step" : ", upcoming")}
            style={{ flex: 1, alignItems: "center", gap: 8 }}>
            {index > 0 && (
              <View style={{ position: "absolute", right: "50%", top: 15, width: "100%", paddingHorizontal: 16 }}>
                <View style={{ height: 2, backgroundColor: index <= step ? c.accent : c.border }} />
              </View>
            )}
            <View style={{ width: 32, height: 32, borderRadius: 16, justifyContent: "center", alignItems: "center",
              backgroundColor: done ? c.primary : c.screen, borderWidth: done ? 0 : current ? 2 : 1,
              borderColor: current ? c.accent : c.borderStrong }}>
              {done ? <Ionicons name="checkmark" size={18} color={c.onPrimary} />
                : <T size={14} weight="600" color={current ? c.accentStrong : c.muted}>{index + 1}</T>}
            </View>
            <T size={12} weight={current ? "700" : "500"} color={current ? c.accentStrong : c.muted} style={{ textAlign: "center" }}>{label}</T>
          </View>
        );
      })}
    </View>
  );
}

function SellerVerification({ enabled }: { enabled: boolean }) {
  const { s, me, canSell } = useP2P();
  const pending = s.ads.some(a => a.merchantId === s.meId && a.pendingReason === "verification");
  const { step, view } = sellerProgress(s, canSell, pending, enabled);
  const needsPayment = !me.payTo?.bank && !me.payTo?.upi;
  return (
    <>
      {view !== "unavailable" && <Progress step={step} />}
      {view === "face" && s.sellerReview?.reason && <T>Changes requested · {s.sellerReview.reason}</T>}
      {view === "face" ? <FaceCheck /> : view === "review" ? <SellerReview key={s.sellerReview?.status} /> : (
        <Card title={verificationInfo[view][0]} icon="shield-checkmark-outline">
          <View style={{ padding: 16, gap: 14 }}>
            <T muted size={14}>{verificationInfo[view][1]}</T>
            {view === "start" && <Button title="Add a product" icon="add" onPress={() => router.push("/p2p/new-ad")} />}
          </View>
        </Card>
      )}
      {canSell && <Button title={needsPayment ? "Add payment details" : "View My Products"}
        onPress={() => router.navigate(needsPayment ? "/p2p/profile" : "/p2p/ads")} />}
    </>
  );
}

export default function Verification() {
  const { s, isAdmin, isTeam } = useP2P();
  const { server } = useStore();
  const trusted = trustedReviewServer(server, DEFAULT_SERVER);
  const enabled = isolatedMarketTest || (trusted && !!s.faceCamera);
  if (isTeam && !isAdmin) return <Redirect href="/p2p" />;
  return (
    <ScrollPad keyboardShouldPersistTaps="handled">
      {isAdmin ? ((isolatedMarketTest || trusted) && s.sellerApplications ? <ReviewQueue /> : <T muted>Seller reviews aren’t enabled on this server.</T>)
        : <SellerVerification enabled={enabled} key={s.meId} />}
    </ScrollPad>
  );
}

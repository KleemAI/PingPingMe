import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button, Sheet, T } from "@/components/ui";
import { useTheme } from "@/lib/theme";
import { inr } from "@/shared/p2pMoney";
import { cancellationLimit, cancellationPrompt as prompt } from "@/shared/p2pCancellation";
import type { P2POrder, P2PState } from "@/lib/p2p-types";

type Props = { order: P2POrder; market: P2PState; onConfirm: () => Promise<unknown> };

export function CancelOrder({ order, market, onConfirm }: Props) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const { c } = useTheme();
  const { height, fontScale } = useWindowDimensions();
  const amount = inr(order.amount);
  const policy = market.cancellations;
  const limit = cancellationLimit(policy);
  const highlight = limit.nearLimit ? c.noteText : c.accentStrong;
  const send = async () => {
    if (!open || sending) return;
    setSending(true);
    setOpen(false);
    try { await onConfirm(); } finally { setSending(false); }
  };

  const actions = (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingVertical: 6 }}>
      <Button style={{ flexGrow: 1, flexBasis: 136 * fontScale }} variant="outline" title={prompt.keep} onPress={() => setOpen(false)} />
      <Button style={{ flexGrow: 1, flexBasis: 136 * fontScale }} color="#be123c" title={prompt.cancel} onPress={send} />
    </View>
  );
  const pinActions = height / fontScale >= 480;

  return (
    <>
      <Button variant="outline" title={prompt.cancel} disabled={sending} onPress={() => setOpen(true)} />
      <Sheet open={open} onClose={() => setOpen(false)} title={prompt.title} footerContent={pinActions ? actions : undefined}>
        <View style={{ backgroundColor: c.card2, borderColor: c.border, borderWidth: 1, borderRadius: 16, padding: 14 }}>
          <View style={{ gap: 12, flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
            <View style={{ flexGrow: 1, flexBasis: 144, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ padding: 9, borderRadius: 12, backgroundColor: c.accentSoft }}>
                <Ionicons accessible={false} name="cube-outline" color={c.accentStrong} size={21} />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <T size={15} weight="600" numberOfLines={2}>{order.product}</T>
                <T muted size={12}>{order.ref}</T>
              </View>
            </View>
            <T size={19} weight="700" style={{ maxWidth: "100%", marginLeft: "auto" }}>{amount}</T>
          </View>
        </View>
        <View style={{ gap: 10, paddingTop: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <T size={14} weight="600" style={{ flexGrow: 1 }}>Your cancellations today</T>
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: limit.nearLimit ? c.note : c.accentSoft }}>
              <T size={13} weight="700" color={highlight}>{limit.count}</T>
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 5 }}>
            {Array.from({ length: policy.limit }, (_, i) => (
              <View key={i} style={{ flex: 1, height: 6, borderRadius: 4, backgroundColor: i < policy.today ? highlight : c.borderStrong }} />
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 7 }}>
            {limit.nearLimit && <Ionicons accessible={false} name="warning-outline" size={17} color={c.noteText} />}
            <T size={13} weight={limit.nearLimit ? "600" : "400"} color={limit.nearLimit ? c.noteText : c.muted} style={{ flex: 1, lineHeight: 19 }}>{limit.message}</T>
          </View>
        </View>
        {!pinActions && actions}
      </Sheet>
    </>
  );
}

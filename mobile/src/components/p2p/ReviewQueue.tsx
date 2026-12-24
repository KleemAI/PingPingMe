import { useState } from "react";
import { Image, Modal, Platform, ScrollView, View } from "react-native";
import { PageHost } from "@/components/office/PageHost";
import { usePdf } from "@/components/PdfOpen";
import { privatePdfHint } from "@/shared/pdf";
import { Button, Card, Input, T } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useP2P } from "@/lib/p2p";
import type { SellerApplication } from "@/lib/p2p-types";
import { useTheme } from "@/lib/theme";
import { bankCheck, fileLabel, idCheck, movementNotice, reviewPreview, reviewPath, reviewResult } from "@/shared/sellerReview";
import { Check } from "./SellerReview";

function Application({ item }: { item: SellerApplication }) {
  const { api, toast, server } = useStore();
  const showPdf = usePdf();
  const { reload } = useP2P();
  const { c } = useTheme();
  const [identityChecked, setId] = useState(false);
  const [statementChecked, setBank] = useState(false);
  const [reason, setReason] = useState("");
  const [returning, setReturning] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = reviewPath + "/" + item.id;

  const [preview, setPreview] = useState<{ slot: number; uri: string }>();
  const [opened, setOpened] = useState<number[]>([]);
  const complete = item.documents.length > 0 && item.documents.every((_, i) => opened.includes(i));
  const viewDocument = async (slot: number) => {
    setError("");
    setBusy(true);
    try {
      const uri = await reviewPreview(await api(url + "/files/" + slot), item.documents[slot]);
      setPreview({ slot, uri });
    } catch (e) { setError((e as Error).message || "Could not open file"); }
    finally { setBusy(false); }
  };
  const loaded = () => {
    if (preview) setOpened(prev => prev.includes(preview.slot) ? prev : [...prev, preview.slot]);
  };
  const failed = () => {
    setError("Couldn't display this file. Ask for a readable copy.");
    setPreview(undefined);
  };

  const decide = async (action: "approve" | "changes" | "retry") => {
    setBusy(true);
    setError("");
    try {
      const status = await reviewResult(await api(url, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, identityChecked, statementChecked, reason }),
      }));
      if (status === "email_pending") toast("Email not sent. Check the mail service and retry.", "error");
      else toast(status === "approved" ? "Approval email sent. Selling enabled." : "Changes requested.");
      await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return <View style={{ borderTopWidth: 1, borderColor: c.border, padding: 16, gap: 10 }}>
    <View><T weight="600">{item.name} · {item.role}</T><T muted size={13}>{item.email}</T></View>
    {item.status === "email_pending" ? <>
      <T muted size={14}>Approved · confirmation email pending. Selling stays locked until the email is sent.</T>
      <Button title="Retry approval email" icon="mail-outline" disabled={busy} onPress={() => decide("retry")} />
    </> : <>
      <T size={13} muted>Device reported blink and head turn · {new Date(item.submittedAt).toLocaleDateString("en-IN")}</T>
      {Platform.OS === "android" && item.documents.includes("pdf") && <T muted size={13}>{privatePdfHint}</T>}
      {item.documents.map((ext, slot) => {
        const label = fileLabel(slot, item.documents.length);
        const preview = () => viewDocument(slot);
        return <View key={slot} style={{ gap: 4 }}>
          <Button icon="document-text-outline" variant="outline" title={label + " · " + ext.toUpperCase()} disabled={busy}
            onPress={() => ext === "pdf" ? showPdf({ review: { name: label + ".pdf", path: url + "/files/" + slot, preview } }) : preview()} />
          {Platform.OS === "android" && ext === "pdf" && (
            <Button small variant="ghost" icon="eye-outline" title="Preview here" disabled={busy} onPress={preview} />
          )}
        </View>;
      })}
      <T muted size={13}>{movementNotice}</T>
      <T size={13}>Files opened · {opened.length} of {item.documents.length}</T>
      {complete && <>
        <Check label={idCheck} value={identityChecked} onChange={setId} />
        <Check label={bankCheck} value={statementChecked} onChange={setBank} />
      </>}
      {!returning && <Button title="Approve & send email" icon="mail-outline" disabled={busy || !complete || !identityChecked || !statementChecked} onPress={() => decide("approve")} />}
      <Button variant="ghost" title={returning ? "Cancel corrections" : "Request corrections"} disabled={busy} onPress={() => setReturning(!returning)} />
      {returning && <>
        <Input label="Corrections needed" placeholder="Explain what to change. Leave out private details." multiline maxLength={300} value={reason} onChangeText={setReason} />
        <Button title="Return to seller" disabled={!reason.trim() || busy} variant="outline" onPress={() => decide("changes")} />
      </>}
    </>}
    {!!error && <T color={c.danger} size={14}>{error}</T>}
    {preview && <Modal visible onRequestClose={() => setPreview(undefined)}>
      <View style={{ flex: 1, backgroundColor: c.screen, paddingVertical: 42, paddingHorizontal: 12 }}>
        {item.documents[preview.slot] === "pdf" ?
          <PageHost server={server} page="pdf.html" title="Private document" load={() => ({ url: preview.uri, editable: false })}
            onMessage={m => { if (m.type === "loaded") loaded(); else if (m.type === "error") failed(); }} />
          : <ScrollView maximumZoomScale={4} contentContainerStyle={{ flexGrow: 1 }}>
            <Image source={{ uri: preview.uri }} onLoad={loaded} onError={failed} resizeMode="contain" style={{ flex: 1, width: "100%" }} />
          </ScrollView>}
        <Button title="Close document" onPress={() => setPreview(undefined)} />
      </View>
    </Modal>}
  </View>;
}

export function ReviewQueue() {
  const { s } = useP2P();
  const items = s.sellerApplications;
  if (!items) return null;
  return <Card title={"Seller reviews (" + items.length + ")"} icon="shield-checkmark-outline">
    {!items.length && <T muted size={14} style={{ padding: 16 }}>No applications waiting.</T>}
    {items.map(item => <Application key={item.id + item.status} item={item} />)}
  </Card>;
}

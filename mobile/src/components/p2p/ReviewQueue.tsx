import { useState } from "react";
import { Image, Modal, Platform, ScrollView, View } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Button, Card, Input, T } from "@/components/ui";
import { confirm } from "@/components/Confirm";
import { useStore } from "@/lib/store";
import { useP2P } from "@/lib/p2p";
import type { SellerApplication } from "@/lib/p2p-types";
import { useTheme } from "@/lib/theme";
import { bankCheck, fileLabel, idCheck, reviewPath, reviewResult } from "@/shared/sellerReview";
import { Check } from "./SellerReview";

function Application({ item }: { item: SellerApplication }) {
  const { api, toast } = useStore();
  const { reload } = useP2P();
  const { c } = useTheme();
  const [identityChecked, setId] = useState(false);
  const [statementChecked, setBank] = useState(false);
  const [reason, setReason] = useState("");
  const [returning, setReturning] = useState(false);
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = reviewPath + "/" + item.id;

  const viewDocument = async (slot: number) => {
    const ext = item.documents[slot];
    const name = (slot ? "statement-" + slot : "identity") + "." + ext;
    setError("");
    try {
      if (ext === "pdf" && Platform.OS !== "web") {
        if (!await Sharing.isAvailableAsync()) throw new Error("Open this PDF in the web admin review.");
        if (!await confirm({ title: "Open private PDF?", message: "Choose a trusted local PDF viewer in the device menu. Do not send the file to a contact or cloud service.", ok: "Choose viewer" })) return;
      }
      const res = await api(url + "/files/" + slot);
      if (!res.ok) throw new Error("File unavailable. Refresh seller reviews.");
      if (Platform.OS === "web") {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await res.blob());
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        return;
      }
      const file = new File(Paths.cache, "review-" + item.id + "-" + name);
      try {
        file.write(new Uint8Array(await res.arrayBuffer()));
        if (ext === "pdf") {
          await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", dialogTitle: "Choose a local PDF viewer" });
        } else {
          setImage("data:image/" + (ext === "jpg" ? "jpeg" : "png") + ";base64," + await file.base64());
        }
      } finally { if (file.exists) file.delete(); }
    } catch (e) { setError((e as Error).message || "Could not open file"); }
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
      {item.documents.map((ext, slot) => <Button key={slot} icon="document-text-outline" variant="outline"
        title={fileLabel(slot, item.documents.length) + " · " + ext.toUpperCase()} onPress={() => viewDocument(slot)} disabled={busy} />)}
      <Check label={idCheck} value={identityChecked} onChange={setId} />
      <Check label={bankCheck} value={statementChecked} onChange={setBank} />
      {!returning && <Button title="Approve & send email" icon="mail-outline" disabled={busy || !identityChecked || !statementChecked} onPress={() => decide("approve")} />}
      <Button variant="ghost" title={returning ? "Cancel corrections" : "Request corrections"} disabled={busy} onPress={() => setReturning(!returning)} />
      {returning && <>
        <Input label="Corrections needed" placeholder="Explain what to change. Leave out private details." multiline maxLength={300} value={reason} onChangeText={setReason} />
        <Button title="Return to seller" disabled={!reason.trim() || busy} variant="outline" onPress={() => decide("changes")} />
      </>}
    </>}
    {!!error && <T color={c.danger} size={14}>{error}</T>}
    {!!image && <Modal visible onRequestClose={() => setImage("")}>
      <View style={{ flex: 1, backgroundColor: c.screen, paddingVertical: 42, paddingHorizontal: 12 }}>
        <ScrollView maximumZoomScale={4} contentContainerStyle={{ flexGrow: 1 }}>
          <Image source={{ uri: image }} resizeMode="contain" style={{ flex: 1, width: "100%" }} />
        </ScrollView>
        <Button title="Close document" onPress={() => setImage("")} />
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

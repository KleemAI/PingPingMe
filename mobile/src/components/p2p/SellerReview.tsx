import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { File, Paths } from "expo-file-system";
import * as Picker from "expo-document-picker";
import { Button, Card, T } from "@/components/ui";
import { useTheme } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { useP2P } from "@/lib/p2p";
import { formFile } from "@/lib/media";
import { fileIssue, reviewConsent, reviewPath, reviewResult, reviewText, reviewTypes, statementHelp, uploadHelp, uploadWindow } from "@/shared/sellerReview";

export function Check({ value, onChange, label }: { value: boolean; onChange: (checked: boolean) => void; label: string }) {
  const { c } = useTheme();
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: value }} accessibilityLabel={label}
    onPress={() => onChange(!value)} style={{ minHeight: 44, flexDirection: "row", gap: 10, alignItems: "center" }}>
    <Ionicons name={value ? "checkbox" : "square-outline"} color={value ? c.accentStrong : c.muted} size={23} />
    <T size={14} style={{ flex: 1 }}>{label}</T>
  </Pressable>;
}

type Pick = Picker.DocumentPickerAsset;

// Only remove the picker-created cache copy, never an original selected by the user.
function release(files: Pick[]) {
  if (Platform.OS === "web") return;
  for (const f of files) {
    if (!f.uri.startsWith(Paths.cache.uri) || !f.uri.includes("/DocumentPicker/")) continue;
    try { const copy = new File(f.uri); if (copy.exists) copy.delete(); } catch { /* OS may have evicted the copy. */ }
  }
}

function append(data: FormData, key: string, file: Pick) {
  if (Platform.OS === "web" && file.file) data.append(key, file.file, file.name);
  else data.append(key, formFile({ uri: file.uri }, file.name, file.mimeType || "application/octet-stream"));
}

export function SellerReview() {
  const { api, toast } = useStore();
  const { s, me, reload, run } = useP2P();
  const { c } = useTheme();
  const [id, setId] = useState<Pick[]>([]);
  const [bank, setBank] = useState<Pick[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => release(id), [id]);
  useEffect(() => () => release(bank), [bank]);
  const review = s.sellerReview;

  if (review && review.status !== "changes") {
    const done = review.status === "approved";
    const [title, body] = reviewText[review.status];
    return <Card title={title} icon={done ? "checkmark-circle-outline" : "time-outline"}>
      <View accessibilityLiveRegion="polite" style={{ padding: 16, gap: 6 }}>
        <T size={14}>{body}</T>
        {done && !me.payTo?.bank && !me.payTo?.upi && <T muted size={13}>Add payment details in Profile to publish your products.</T>}
      </View>
    </Card>;
  }

  const pick = async (statement: boolean) => {
    try {
      const picked = await Picker.getDocumentAsync({ type: reviewTypes, multiple: statement, copyToCacheDirectory: true, base64: false });
      if (picked.canceled) return;
      const issue = fileIssue(picked.assets, statement);
      setError(issue);
      setConsent(false);
      if (issue) release(picked.assets);
      const files = issue ? [] : picked.assets;
      if (statement) setBank(files);
      else setId(files);
    } catch { setError("Could not open your files. Try again."); }
  };

  const submit = async () => {
    if (!id.length || !bank.length || !consent || busy) return;
    setError("");
    setBusy(true);
    try {
      const body = new FormData();
      body.append("consent", "true");
      append(body, "identity", id[0]);
      bank.forEach(file => append(body, "statement", file));
      const response = await api(reviewPath, { method: "POST", body });
      if (response.status === 409) {
        toast("Verification changed. Check your current step and try again.");
        await reload();
        return;
      }
      await reviewResult(response);
      await reload();
    } catch (e) { setError((e as Error).message || "Check your connection and try again."); }
    finally { setBusy(false); }
  };

  return <Card title="Submit documents for review" icon="shield-checkmark-outline">
    {process.env.EXPO_PUBLIC_API_URL === "https://api-test.pingpingme.now" &&
      <T weight="600">Test server. Use sample files only. Do not upload real IDs or bank statements.</T>}
    <View style={{ padding: 16, gap: 12 }}>
      <T weight="600" color={c.accentStrong} size={14}>Movement check passed</T>
      <T muted size={13}>{uploadWindow}</T>
      {!!review?.reason && <View style={{ backgroundColor: c.note, padding: 12, borderRadius: 12, gap: 4 }}>
        <T weight="600" color={c.noteText}>Changes requested</T><T color={c.noteText}>{review.reason}</T>
      </View>}
      {!id.length && !bank.length && <Button variant="ghost" small icon="refresh-outline" title="Retake face check" onPress={() => run("p2p.face.camera", { step: "reset" })} />}
      <T muted size={13}>{uploadHelp}</T>
      {[false, true].map(statement => {
        const files = statement ? bank : id;
        const title = statement ? "Bank statements" : "Original identity document";
        return <View key={title} style={{ gap: 6 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={(files.length ? "Replace " : "Choose ") + title}
            onPress={() => pick(statement)} disabled={busy}
            style={({ pressed }) => ({ backgroundColor: pressed ? c.accentSoft : c.card, flexDirection: "row", gap: 10,
              alignItems: "center", minHeight: 58, borderRadius: 12, borderWidth: 1, borderColor: c.borderStrong, padding: 12 })}>
            <Ionicons name={files.length ? "checkmark-circle" : statement ? "business-outline" : "document-attach-outline"} color={c.accentStrong} size={22} />
            <View style={{ flex: 1, gap: 2 }}>
              <T size={14} weight="600">{title}</T>
              {files.map((f, i) => <T key={i} muted size={12} numberOfLines={1}>{f.name}</T>)}
            </View>
            <T weight="600" size={13} color={c.accentStrong}>{files.length ? "Replace" : "Choose"}</T>
          </Pressable>
          {statement && <T muted size={13}>{statementHelp}</T>}
        </View>;
      })}
      <Check label={reviewConsent} value={consent} onChange={setConsent} />
      {!!error && <View accessibilityRole="alert"><T color={c.danger} size={14}>{error}</T></View>}
      <Button title={busy ? "Submitting…" : "Submit for admin review"} disabled={busy || !id.length || !bank.length || !consent} onPress={submit} />
    </View>
  </Card>;
}

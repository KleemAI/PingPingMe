import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import { PdfReader } from "../../modules/pdf-reader";
import { track } from "@/lib/busy";
import { nativeCopy, previewOptions, webCopy, type PdfRequest } from "@/lib/pdf";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { canSharePdf, downloadPdfHint, isPdf, openBrowserPdf, privatePdfHint } from "@/shared/pdf";
import type { Attachment } from "@/lib/types";
import { Row, Sheet, T, type IconName } from "./ui";

const PdfContext = createContext<((request: PdfRequest) => void) | null>(null);

export function usePdf() {
  const show = useContext(PdfContext);
  if (!show) throw new Error("PdfProvider missing");
  return show;
}

// Explicit Share actions still use the original share flow.
export function useOpenAttachment() {
  const show = usePdf();
  const { openFile } = useStore();
  return (file: Attachment) => isPdf(file) ? show({ file }) : openFile(file);
}

export function PdfProvider({ children }: { children: ReactNode }) {
  const { state, api, server, token, toast } = useStore();
  const owner = state?.me.id;
  const [choice, setChoice] = useState<{ owner: string; request: PdfRequest }>();
  const opening = useRef<PdfRequest | null>(null);
  useLayoutEffect(() => () => { opening.current = null; }, [owner, server, token]);

  const show = useCallback((request: PdfRequest) => {
    if (!owner) return;
    if (Platform.OS !== "android") {
      setChoice({ owner, request });
      return;
    }
    // A single tap goes straight to Android. Ignore repeat taps and stale downloads after logout.
    if (opening.current) return;
    opening.current = request;
    void track(async () => {
      let ready = false;
      try {
        const file = await nativeCopy(request, { api, server, token });
        if (opening.current !== request) return;
        ready = true;
        if (PdfReader) await PdfReader.choose(file.contentUri);
        else await file.preview(previewOptions); // Expo Go has no custom native modules.
      } catch {
        if (opening.current === request) {
          toast(ready ? "Couldn’t open this PDF. Check that a PDF reader is installed." : "Couldn’t load this PDF. Try again.", "error");
        }
      } finally {
        if (opening.current === request) opening.current = null;
      }
    });
  }, [owner, api, server, token, toast]);
  if (choice && choice.owner !== owner) setChoice(undefined);
  return <PdfContext.Provider value={show}>
    {children}
    {choice && choice.owner === owner && <PdfSheet request={choice.request} close={() => setChoice(undefined)} />}
  </PdfContext.Provider>;
}

function PdfOption({ icon, title, subtitle, onPress, busy }: {
  icon: IconName; title: string; subtitle?: string; onPress: () => void; busy: boolean;
}) {
  const { c } = useTheme();
  return <Row title={title} subtitle={subtitle} onPress={busy ? undefined : onPress}
    left={<Ionicons name={icon} size={22} color={c.accentStrong} />}
    right={<Ionicons name="chevron-forward" size={16} color={c.muted} />} />;
}

function PdfSheet({ request, close }: { request: PdfRequest; close: () => void }) {
  const { c } = useTheme();
  const { api, server, token } = useStore();
  const [browserFile, setBrowserFile] = useState<File>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const review = request.review;
  const name = review ? review.name : request.file.name;
  const web = Platform.OS === "web";
  useEffect(() => {
    active.current = true;
    if (web) {
      webCopy(request, { api, server, token })
        .then(file => { if (active.current) setBrowserFile(file); })
        .catch(() => { if (active.current) setError("Couldn’t open this PDF. Close and try again."); });
    }
    return () => { active.current = false; };
  }, [api, request, server, token, web]);

  const open = async (action: "reader" | "share") => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (web) {
        if (!browserFile) return;
        await navigator.share({ files: [browserFile] });
      } else {
        const file = await nativeCopy(request, { api, server, token });
        if (!active.current) return;
        if (action === "share") {
          if (!await Sharing.isAvailableAsync() || !active.current) throw new Error("Unavailable");
          await Sharing.shareAsync(file.uri, { ...previewOptions, UTI: "com.adobe.pdf", dialogTitle: "Open PDF with" });
        } else {
          await file.preview(previewOptions);
        }
      }
      if (active.current) close();
    } catch (e) {
      if (active.current && (e as Error).name !== "AbortError") {
        setError(action === "reader" ? "Couldn’t open the PDF. Try another app or install a PDF reader." : "Couldn’t open another app. Please try again.");
      }
    } finally { if (active.current) setBusy(false); }
  };

  return <Sheet open title="Open PDF" onClose={close}>
    <View style={{ flexDirection: "row", alignItems: "center", padding: 14, gap: 12, backgroundColor: c.card2, borderRadius: 16 }}>
      <Ionicons name="document-text-outline" size={26} color={c.danger} />
      <T weight="600" style={{ flex: 1 }} numberOfLines={2}>{name}</T>
      {(busy || (web && !browserFile && !error)) && <ActivityIndicator color={c.accentStrong} />}
    </View>
    {review && <T size={13} muted>{privatePdfHint}</T>}
    <View>
      {review && <PdfOption busy={busy} icon="shield-checkmark-outline" title="Preview here" onPress={() => { close(); review.preview(); }} />}
      {web && browserFile && <>
        {!review && <PdfOption busy={busy} icon="globe-outline" title="Open in browser" onPress={() => { openBrowserPdf(browserFile, false); close(); }} />}
        {canSharePdf(browserFile) && <PdfOption busy={busy} icon="apps-outline" title="Open with another app" onPress={() => open("share")} />}
        <PdfOption busy={busy} icon="download-outline" title="Download PDF" subtitle={downloadPdfHint} onPress={() => { openBrowserPdf(browserFile, true); close(); }} />
      </>}
      {!web && <>
        {!review && <PdfOption busy={busy} icon="eye-outline" title="Preview PDF" onPress={() => open("reader")} />}
        <PdfOption busy={busy} icon="share-outline" title="Open with another app"
          onPress={() => open("share")} subtitle="Choose an app from the share menu." />
      </>}
    </View>
    {!!error && <T size={14} color={c.danger}>{error}</T>}
  </Sheet>;
}

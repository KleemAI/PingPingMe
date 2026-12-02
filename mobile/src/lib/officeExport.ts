import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { EXPORT_AS, exportPath, type OfficeKind } from "@/lib/office";

const MIME: Record<OfficeKind, string> = {
  doc: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  sheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  slides: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pdf: "application/pdf",
};

/**
 * Save an Office file as a real Word / Excel / PowerPoint / PDF file and hand it to the phone's share sheet
 * (WhatsApp, Drive, email, "Save to Files"…). The /m web preview downloads it instead.
 */
export async function shareAsFile(server: string, token: string | null, f: { id: string; kind: OfficeKind; title: string }) {
  const base = server.replace(/\/$/, "");
  const url = `${base}${exportPath(f.id)}`;
  const ext = EXPORT_AS[f.kind].ext;
  const name = `${(f.title || "file").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "file"}.${ext}`;
  if (Platform.OS === "web") {
    globalThis.open?.(`${url}?access_token=${encodeURIComponent(token ?? "")}`, "_blank");
    return;
  }
  const dest = new File(Paths.cache, name);
  if (dest.exists) dest.delete();
  const file = await File.createDownloadTask(url, dest, { headers: { Authorization: `Bearer ${token ?? ""}` } }).downloadAsync();
  if (!file) throw new Error("Couldn't download it");
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this phone");
  await Sharing.shareAsync(file.uri, { mimeType: MIME[f.kind], dialogTitle: `Save or send ${name}` });
}

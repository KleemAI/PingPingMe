import { File, Paths } from "expo-file-system";
import { browserPdf, PDF_MIME, pdfName } from "@/shared/pdf";
import { reviewPreview } from "@/shared/sellerReview";
import { decryptedUri } from "./e2e";
import type { useStore } from "./store";
import type { Attachment } from "./types";

type Session = Pick<ReturnType<typeof useStore>, "api" | "server" | "token">;
export type PdfRequest =
  | { file: Attachment; review?: never }
  | { review: { name: string; path: string; preview: () => void }; file?: never };

const pathFor = (file: Attachment) => "/api/v1/files/" + encodeURIComponent(file.id);

export async function webCopy({ file, review }: PdfRequest, { server, token, api }: Session) {
  if (review) return browserPdf(await api(review.path, { cache: "no-store" }), review.name, true);
  if (file.e2e) {
    const url = await decryptedUri(file, server, token);
    if (!url) throw new Error("Couldn’t decrypt this PDF.");
    return browserPdf(await fetch(url), file.name);
  }
  return browserPdf(await api(pathFor(file), { cache: "no-store", redirect: "error" }), file.name);
}

// A reader may still need the file after the picker returns. Only remove copies we own.
function removeCopy(file: File) {
  try { if (file.exists) file.delete(); } catch { /* cache may have been cleared */ }
}

export async function nativeCopy({ file, review }: PdfRequest, { server, token, api }: Session) {
  if (file?.e2e) {
    const uri = await decryptedUri(file, server, token);
    if (!uri) throw new Error("Couldn’t decrypt this PDF.");
    return new File(uri);
  }
  if (!token) throw new Error("Sign in to open the PDF.");
  const name = pdfName(review ? review.name : file.name);
  const temp = new File(Paths.cache, `reader-${Date.now()}-${name}`);
  try {
    if (review) {
      const data = await reviewPreview(await api(review.path, { cache: "no-store" }), "pdf");
      await temp.write(data.split(",")[1], { encoding: "base64" });
    } else {
      const url = server.replace(/\/$/, "") + pathFor(file);
      const result = await File.createDownloadTask(url, temp, {
        headers: { Authorization: `Bearer ${token}` },
      }).downloadAsync();
      if (!result || result.size !== file.size) throw new Error("Incomplete download");
    }
    setTimeout(() => removeCopy(temp), 10 * 60_000);
    return temp;
  } catch (e) {
    removeCopy(temp);
    throw e;
  }
}

export const previewOptions = { mimeType: PDF_MIME };

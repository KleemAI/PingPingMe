export const PDF_MIME = "application/pdf";

export function isPdf(file: { mime: string; name: string }) {
  const mime = file.mime.split(";")[0].trim().toLowerCase();
  return mime === PDF_MIME || ((!mime || mime === "application/octet-stream") && /\.pdf$/i.test(file.name));
}

export function pdfName(name: string) {
  const base = name.replace(/[\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/g, "_")
    .replace(/^\.+/, "").trim().replace(/\.pdf$/i, "").slice(0, 100);
  return (base || "Document") + ".pdf";
}

export const privatePdfHint = "Preview here to mark this document as opened. Other apps may keep a copy.";
export const downloadPdfHint = "Open the saved file in Adobe Acrobat or another PDF reader.";

// Share the file itself, never an authenticated URL. This also handles decrypted chat blobs.
export async function browserPdf(response: Response, name: string, review = false) {
  if (!response.ok) throw new Error("PDF unavailable. Try again.");
  const blob = await response.blob();
  if (review && (blob.type !== PDF_MIME || blob.size > 5 * 1024 * 1024)) throw new Error("Invalid review file.");
  if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("This file isn’t a valid PDF.");
  return new File([blob], pdfName(name), { type: PDF_MIME });
}

export function canSharePdf(file: File) {
  return typeof navigator.share === "function" && navigator.canShare?.({ files: [file] }) === true;
}

export function openBrowserPdf(file: File, download: boolean) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.rel = "noopener noreferrer";
  if (download) link.download = file.name;
  else link.target = "_blank";
  document.body.appendChild(link);
  try { link.click(); }
  finally {
    link.remove();
    const url = link.href;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

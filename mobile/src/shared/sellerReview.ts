import type { P2PState } from "../lib/p2p-types";

// Shared between Next and Expo. Private documents never go through chat/file storage.
export const reviewPath = "/api/v1/p2p/reviews";
export const reviewTypes = ["application/pdf", "image/jpeg", "image/png"];
export const statementHelp = "Cover the last 3 months with one combined statement or three monthly files.";
export const uploadHelp = "PDF, JPG or PNG · 5 MB per file. Use sample files only in development.";
export const reviewConsent = "I agree to share these files with a pingpingme admin for seller review.";
export const idCheck = "I independently confirmed the seller’s identity and checked their original ID.";
export const movementNotice = "The camera checks movement only. It cannot match a face to an ID.";
export const uploadWindow = "Submit within 30 minutes of starting the camera check or retake it.";
export const bankCheck = "I checked the account holder and all three months of statements.";
export const reviewText = {
  pending: ["Awaiting admin review", "Your files were submitted. Your products stay private until approval and email confirmation."],
  email_pending: ["Approved · email pending", "Selling will unlock once your confirmation email has been sent. Contact support if this status doesn’t change."],
  approved: ["Ready to sell", "An admin approved your account. We sent confirmation to your registered email."],
};

export function fileLabel(slot: number, count: number) {
  return slot === 0 ? "Original ID" : count === 2 ? "3-month statement" : "Statement " + slot;
}

export function fileIssue(files: { name: string; size?: number }[], bank: boolean) {
  if (bank ? ![1, 3].includes(files.length) : files.length !== 1) return bank ? statementHelp : "Select one ID file.";
  if (files.some(f => !/\.(pdf|jpe?g|png)$/i.test(f.name))) return "Choose a PDF, JPG or PNG file.";
  if (files.some(f => f.size !== undefined && (f.size <= 0 || f.size > 5 * 1024 * 1024))) return "Choose non-empty files up to 5 MB each.";
  return "";
}

// Only pass the expected file format to the read-only viewer. No shared or persistent file copies.
export async function reviewPreview(res: Response, ext: string) {
  const mime = ext === "pdf" ? "application/pdf" : ext === "jpg" ? "image/jpeg" : ext === "png" ? "image/png" : "";
  if (!res.ok || !mime || res.headers.get("content-type")?.split(";")[0] !== mime) {
    throw new Error("File unavailable. Refresh seller reviews.");
  }
  const blob = await res.blob();
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error("Invalid review file size.");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const encoded = String(reader.result).split(",")[1];
      if (encoded) resolve("data:" + mime + ";base64," + encoded);
      else reject(new Error("File unavailable."));
    };
    reader.onerror = () => reject(new Error("Could not read the document."));
    reader.readAsDataURL(blob);
  });
}

export async function reviewResult(res: Response) {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.status) throw new Error(data?.error || "Review request failed. Please try again.");
  return data.status as string;
}

export const verificationSteps = ["Live face", "Documents", "Review", "Email"] as const;

// The current step is the number of completed steps. Only server approval unlocks selling.
export function sellerProgress(
  s: Pick<P2PState, "faceCamera" | "faceSimulation" | "sellerReview">,
  canSell: boolean,
  hasPendingAd: boolean,
  checksEnabled: boolean,
) {
  const status = s.sellerReview?.status;
  if (canSell) return { step: 4, view: status === "approved" ? "review" : "verified" } as const;
  if (status === "email_pending") return { step: 3, view: "review" } as const;
  if (status === "pending") return { step: 2, view: "review" } as const;
  if (!hasPendingAd) return { step: 0, view: "start" } as const;
  if (!checksEnabled || (!s.faceCamera && !s.faceSimulation) || status === "approved") {
    return { step: 0, view: "unavailable" } as const;
  }
  if (s.faceCamera === "passed") return { step: 1, view: "review" } as const;
  return { step: 0, view: "face" } as const;
}

export const verificationInfo = {
  start: ["Start with a product", "Save your first product for sale to begin verification. It stays private while you complete the steps."],
  unavailable: ["Verification unavailable", "Your product is saved. Seller checks aren’t available on this server. Contact support for help."],
  verified: ["Ready to sell", "Your seller account is verified. You only need to complete verification once."],
};

export const approvalNotice = {
  title: "Seller verification approved",
  body: "You can now sell on pingpingme. Tap to view your verification.",
  path: "/p2p/verification",
};

// Recover a recent approval missed while this device was offline, once per account.
export function recentApproval(me?: { id: string; role: string; verified?: boolean; sellerApprovedAt?: number }, now = Date.now()) {
  const at = me?.sellerApprovedAt;
  if (!at || !me?.verified || !["customer", "reseller"].includes(me.role) || now - at > 24 * 60 * 60 * 1000) return;
  return { key: "seller_approval_" + me.id, at };
}

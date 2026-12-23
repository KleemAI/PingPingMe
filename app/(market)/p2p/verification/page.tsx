"use client";

import Link from "next/link";
import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { Card } from "@/components/ui";
import { useP2P } from "@/lib/p2p/store";
import { sellerProgress, verificationInfo, verificationSteps } from "@/mobile/src/shared/sellerReview";
import { FaceCheck } from "../_components/FaceCheck";
import { ReviewQueue, SellerReview } from "../_components/SellerReview";

const action = "inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--primary)] px-5 text-sm font-semibold text-[var(--on-primary)]";

function Progress({ step }: { step: number }) {
  return (
    <ol aria-label="Verification progress" className="flex py-2">
      {verificationSteps.map((label, index) => {
        const done = index < step;
        return (
          <li key={label} aria-current={index === step ? "step" : undefined}
            className="relative flex flex-1 flex-col items-center gap-2">
            {index > 0 && <span aria-hidden className={`absolute right-[calc(50%+1rem)] top-[15px] h-0.5 w-[calc(100%-2rem)] ${index <= step ? "bg-[var(--accent)]" : "bg-[var(--border)]"}`} />}
            <span aria-hidden className={`relative grid size-8 place-items-center rounded-full text-sm font-semibold ${done
              ? "bg-[var(--primary)] text-[var(--on-primary)]" : index === step
              ? "border-2 border-[var(--accent)] bg-[var(--panel-solid)] text-[var(--accent-strong)]"
              : "border border-[var(--border)] bg-[var(--panel-solid)] text-[var(--muted)]"}`}>
              {done ? <Check size={16} strokeWidth={3} /> : index + 1}
            </span>
            <span className={`text-center text-xs sm:text-sm ${index === step ? "font-semibold text-[var(--accent-strong)]" : "text-[var(--muted)]"}`}>
              {label}{done && <span className="sr-only"> completed</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function SellerVerification() {
  const { s, me, canSell } = useP2P();
  const pending = s.ads.some(a => a.merchantId === s.meId && a.pendingReason === "verification");
  const { step, view } = sellerProgress(s, canSell, pending, !!s.faceCamera || process.env.NODE_ENV === "development");
  const needsPayment = !me.payTo?.bank && !me.payTo?.upi;
  return (
    <>
      {view !== "unavailable" && <Progress step={step} />}
      {view === "face" && s.sellerReview?.reason && <p role="alert">Changes requested · {s.sellerReview.reason}</p>}
      {view === "face" ? <FaceCheck /> : view === "review" ? <SellerReview key={s.sellerReview?.status} /> : (
        <Card className="space-y-2 p-5">
          <h2 className="text-lg font-semibold">{verificationInfo[view][0]}</h2>
          <p className="text-sm text-[var(--muted)]">{verificationInfo[view][1]}</p>
          {view === "start" && <Link href="/p2p/ads#post-ad" className={action}>Add a product</Link>}
        </Card>
      )}
      {canSell && <Link className={action} href={needsPayment ? "/p2p/profile" : "/p2p/ads"}>
        {needsPayment ? "Add payment details" : "View My Products"}
      </Link>}
    </>
  );
}

export default function VerificationPage() {
  const { s, isAdmin, isTeam } = useP2P();
  if (isTeam && !isAdmin) redirect("/p2p");
  return (
    <section className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-2xl font-semibold">Seller verification</h1>
      {isAdmin ? (s.sellerApplications ? <ReviewQueue /> : <p>Seller reviews aren’t enabled on this server.</p>)
        : <SellerVerification key={s.meId} />}
    </section>
  );
}

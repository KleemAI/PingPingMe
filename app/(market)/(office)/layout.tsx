"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/client/store";

export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  const { state } = useStore();
  const router = useRouter();
  const scope = state?.scope;

  useEffect(() => {
    if (scope === "reseller") router.replace("/portal");
  }, [scope, router]);

  return scope === "team" || scope === "customer" ? children : null;
}

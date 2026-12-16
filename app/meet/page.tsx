"use client";
import { useState,useEffect } from "react";
import { StoreProvider } from "@/lib/client/store";
import { Meetings } from "@/components/calls/Meetings";
import { meetingCode } from "@/mobile/src/shared/meetings";

export default function Meet() {
  const [code,setCode]=useState("");
  useEffect(()=>{
    const sync = () => setCode(meetingCode(window.location.hash));
    sync();
    window.addEventListener("hashchange",sync);
    return () => window.removeEventListener("hashchange",sync);
  },[]);
  return <StoreProvider expect={["team","customer","reseller"]}>
    <main className="mx-auto max-w-lg p-5"><h1 className="text-2xl font-semibold">pingpingme calls</h1>
      {code && <Meetings key={code} initial={code}/>}
    </main>
  </StoreProvider>;
}
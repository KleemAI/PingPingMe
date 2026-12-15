"use client";
import { useRef } from "react";
import { useStore } from "@/lib/client/store";
import { usePersonalChats } from "./People";
import { ask } from "./Confirm";

export function ChatPhoto({ groupId }: {groupId?: string}) {
  const file = useRef<HTMLInputElement>(null);
  const { act, toast } = useStore();
  const { reload } = usePersonalChats();
  const save = async (photo: string | null) => {
    await act(groupId ? "group.photo" : "profile.photo", { groupId, photo }, photo ? "Photo updated" : "Photo removed");
    await reload();
  };
  return <div className="flex items-center gap-4 text-sm text-[var(--accent-strong)]">
    <button type="button" className="min-h-11" onClick={() => file.current?.click()}>{groupId ? "Change group photo" : "My profile photo"}</button>
    <button type="button" onClick={async () => {
      if (await ask({title:"Remove photo?", message:"Show initials or the group icon instead.", ok:"Remove"})) await save(null).catch(() => {});
    }}>Remove photo</button>
    <input hidden ref={file} type="file" accept="image/jpeg,image/png,image/webp" onChange={async e => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try {
        const image = await createImageBitmap(f);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 128;
        const side = Math.min(image.width, image.height);
        canvas.getContext("2d")!.drawImage(image, (image.width-side)/2, (image.height-side)/2, side, side, 0, 0, 128, 128);
        image.close();
        await save(canvas.toDataURL("image/jpeg", 0.74));
      } catch { toast("Could not set photo. Try another image.", "error"); }
    }} />
  </div>;
}

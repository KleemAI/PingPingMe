import {useState} from "react";
import type {ChatRef} from "@/lib/chatList";
import {useStore} from "@/lib/client/store";
import {ask} from "./Confirm";

export function useChatSelection<Row>(refOf:(row:Row)=>ChatRef, reloadGroups:()=>unknown) {
  const {act}=useStore();
  const [selection, setSelection] = useState<ChatRef[] | null>(null);
  const [clearing, setClearing] = useState(false);
  const checked = (row: Row) => selection?.some(chat => chat.kind === refOf(row).kind && chat.id === refOf(row).id) ?? false;
  function toggleRow(row: Row) {
    if (!selection || clearing) return;
    if (checked(row)) setSelection(selection.filter(chat => chat.kind !== refOf(row).kind || chat.id !== refOf(row).id));
    else if (selection.length < 50) setSelection([...selection, refOf(row)]);
  }
  async function clearSelected() {
    if (!selection?.length || clearing) return;
    const title = "Clear " + selection.length + (selection.length === 1 ? " chat?" : " chats?");
    if (!await ask({title, message:"Your message history in the selected chats will be cleared. Others keep their copies. This cannot be undone.", ok:"Clear selected", danger:true})) return;
    setClearing(true);
    try {
      await act("chat.clearSelected", {chats:selection}, "Selected chats cleared");
      setSelection(null);
      await reloadGroups();
    } catch { /* Store reports errors. */ } finally { setClearing(false); }
  }

  return {selection,setSelection,clearing,checked,toggleRow,clearSelected};
}

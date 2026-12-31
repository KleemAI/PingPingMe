import { Linking } from "react-native";
import { callConfirmation } from "@/shared/calls";
import { confirm } from "@/components/Confirm";

export async function openExternalLink(url: string, contactName?: string) {
  const link = url.trim();
  if (/^tel:/i.test(link)) {
    const number = decodeURIComponent(link.slice(4)).trim();
    if (!number) return;
    const approved = await confirm({
      ...callConfirmation("audio", contactName || number, false),
      message: contactName ? `Phone call · ${number}` : "Phone call",
    });
    if (!approved) return;
  }
  await Linking.openURL(link);
}

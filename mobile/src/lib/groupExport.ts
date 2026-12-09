import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { filesOf, myDevice, openMessage } from "./e2e";
import type { GroupChat } from "./types";

export async function exportGroupChat(
  group: GroupChat,
  userId: string,
  api: (path: string, init?: RequestInit) => Promise<Response>,
  token: string | null,
) {
  const now = Date.now();
  const canExport = group.messages.filter((message) =>
    !message.deleted && !message.viewOnce && (!message.expiresAt || message.expiresAt > now),
  );
  const device = canExport.some((message) => message.e2e) ? await myDevice(userId, api, token ?? "") : null;
  const entries = canExport.flatMap((message) => {
    const body = message.e2e ? openMessage(message.id, message.e2e, device) : null;
    if (message.e2e && !body) return [];
    const text = body?.text ?? message.text;
    const files = message.e2e ? filesOf(body, message.attachments) : message.attachments;
    const bodyText = [text, ...files.map((file) => "[Attachment: " + file.name + "]")].filter(Boolean).join("\n");
    if (!bodyText) return [];
    const stamp = new Date(message.createdAt).toLocaleString();
    return ["[" + stamp + "] " + message.authorName + ": " + bodyText];
  });

  if (!entries.length) throw new Error("There are no readable messages to export.");
  const content = [group.name, ...entries].join("\n\n") + "\n";
  const name = (group.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").trim().slice(0, 60) || "Group chat") + ".txt";
  const mimeType = "text/plain";
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this phone.");
  const file = new File(Paths.cache, Date.now() + "-" + name);
  file.create();
  file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: "Export group chat" });
}

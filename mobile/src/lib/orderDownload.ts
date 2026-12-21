import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import type { P2PAttachment } from "./p2p-types";

type Session = {
  server: string;
  token: string | null;
  api: (path: string, init?: RequestInit) => Promise<Response>;
  openFile: (file: P2PAttachment) => Promise<void>;
  toast: (message: string, kind?: "error") => void;
};

// Keep bearer credentials out of browser history, download URLs and the system picker.
export async function saveOrderFile(session: Session, file: P2PAttachment) {
  const path = "/api/v1/files/" + encodeURIComponent(file.id);
  const name = file.name.replace(/[\\/:*?"<>|]/g, "_").trim().replace(/^\.+/, "") || "product";
  try {
    if (Platform.OS === "web") {
      const res = await session.api(path, { cache: "no-store", redirect: "error" });
      if (!res.ok) throw new Error("File unavailable");
      const blob = await res.blob();
      if (blob.size !== file.size) throw new Error("Incomplete download");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = name;
      document.body.appendChild(link);
      try { link.click(); }
      finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
      return;
    }
    if (Platform.OS !== "android") return await session.openFile(file);
    if (!session.token) throw new Error("Sign in again");
    const folder = await Directory.pickDirectoryAsync();
    const temp = new Directory(Paths.cache, "order-" + Date.now() + "-" + Math.random().toString(36).slice(2));
    temp.create();
    try {
      const task = File.createDownloadTask(session.server.replace(/\/$/, "") + path, new File(temp, name), {
        headers: { Authorization: "Bearer " + session.token },
      });
      const result = await task.downloadAsync();
      if (!result || result.size !== file.size) throw new Error("Incomplete download");
      // A folder destination preserves the filename and refuses to overwrite an existing file.
      await result.copy(folder);
      session.toast("Saved " + name);
    } finally {
      try { if (temp.exists) temp.delete(); } catch { /* Cache may already have been evicted. */ }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/picker.*cancel/i.test(message)) return;
    session.toast(/already exists/i.test(message)
      ? "This file already exists. Choose another folder."
      : "Couldn't save the file. Check your connection and try again.", "error");
  }
}

import { createHash } from "node:crypto";

const endpoint = "https://exp.host/--/api/v2/push/";
const chatTypes = new Set(["pm", "group", "conv", "support"]);

// Only an explicitly paired device gets real alerts from the local database.
// Only use the backend's privacy-filtered title and body for a preview opt-in.
export function usbMessage(message, fingerprint, previews = false) {
  if (!fingerprint || typeof message?.to !== "string") return null;
  if (createHash("sha256").update(message.to).digest("hex") !== fingerprint) return null;
  const { type, id } = message.data ?? {};
  if (type === "meeting" && message.channelId === "reminders") {
    if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return null;
    return {to:message.to,title:"Upcoming call",body:"Your scheduled meeting starts soon",
      data:{type,id},channelId:"reminders",priority:"high",sound:"default",
      ttl:Number.isInteger(message.ttl) ? Math.max(1,Math.min(message.ttl,300)) : 300};
  }
  if (message.data?.localPreview === "true" && (type === "pm" || type === "group") &&
      typeof id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && /^\d{13}$/.test(message.data.at)) {
    if (!previews) return {to:message.to, title:"pingpingme",body:"New message",data:{type,id},channelId:"messages",priority:"high",sound:"default"};
    return {to:message.to, priority:"high",data:{type,id,localPreview:"true",
      heading:String(message.data.heading || "pingpingme").slice(0,100),at:message.data.at}};
  }
  if (message.channelId !== "messages" || !chatTypes.has(type)) return null;
  const data = { type };
  if (type !== "support" && typeof id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id)) data.id = id;
  const clean = value => previews && typeof value === "string" && value.replace(/\s+/g, " ").trim();
  return { to: message.to, title: clean(message.title) || "pingpingme", body: clean(message.body) || "You have a new message",
    data, channelId: "messages", priority: "high", sound: "default" };
}

async function post(path, payload) {
  const response = await fetch(endpoint + path, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Expo HTTP " + response.status);
  return (await response.json()).data;
}

export async function sendUsb(messages, hash, test = false, previews = false) {
  const data = messages.map(() => ({ status: "ok" }));
  const batch = [], indices = [];
  messages.forEach((message, i) => {
    const payload = usbMessage(message, hash, previews && !test);
    if (!payload) return;
    if (test) {
      payload.body = "Module 2 test notification";
      payload.data = {};
    }
    batch.push(payload);
    indices.push(i);
  });
  if (batch.length) {
    const tickets = await post("send", batch);
    indices.forEach((index, i) => {
      const ticket = tickets?.[i];
      if (!ticket?.id) throw new Error("USB push failed: " + (ticket?.details?.error ?? "no ticket"));
      data[index] = {status:"ok", id:ticket.id};
    });
  }
  return data;
}

export async function usbReceipts(ids) {
  const receipts = await post("getReceipts", {ids});
  for (const id of ids) {
    const result = receipts?.[id];
    console.log("USB Expo receipt:", result?.details?.error ?? result?.status ?? "pending");
  }
}

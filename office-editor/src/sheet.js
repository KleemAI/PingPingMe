// The spreadsheet editor page (Univer — the open-source engine GenOffice also uses for Sheets).
// The app shows it in a WebView (phone) or an iframe (web) and talks to it with messages only — the page never sees a
// sign-in token and never calls the API itself.
//   app → page:  window.officeLoad({ snapshot, editable, dark })       (the page says "ready" first)
//                window.officeFlush()                                   (send the latest copy now, e.g. before closing)
//   page → app:  { type: "ready" } | { type: "change", snapshot } | { type: "error", message }
import { createUniver, LocaleType, mergeLocales } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import en from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";

const post = (m) => {
  const s = JSON.stringify(m);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
  else if (window.parent !== window) window.parent.postMessage(s, "*");
};

let univerAPI = null;
let timer = null;
let dirty = false;
const MUTATION = 2;

function snapshot() {
  const wb = univerAPI?.getActiveWorkbook();
  return wb ? wb.save() : null;
}
function flush() {
  clearTimeout(timer);
  if (!dirty) return;
  dirty = false;
  const s = snapshot();
  if (s) post({ type: "change", snapshot: s });
}

window.officeFlush = flush;
window.officeLoad = (o) => {
  try {
    if (univerAPI) return;
    const editable = o.editable !== false;
    const made = createUniver({
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: mergeLocales(en) },
      darkMode: !!o.dark,
      presets: [UniverSheetsCorePreset({ container: "app", header: editable, toolbar: editable, footer: { sheetBar: true, statisticBar: false, menus: false, zoomSlider: false } })],
    });
    univerAPI = made.univerAPI;
    const data = o.snapshot && typeof o.snapshot === "object" ? o.snapshot : { name: "Sheet" };
    const wb = univerAPI.createWorkbook(data);
    if (!editable) wb.setEditable?.(false);
    univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e) => {
      if (e.type !== MUTATION || e.options?.fromCollab) return;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    });
  } catch (err) {
    post({ type: "error", message: String(err?.message ?? err) });
  }
};
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
window.addEventListener("message", (ev) => {
  // web: the parent page sends the same calls as JSON
  let m; try { m = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data; } catch { return; }
  if (m?.office === "load") window.officeLoad(m);
  else if (m?.office === "flush") flush();
});
post({ type: "ready" });

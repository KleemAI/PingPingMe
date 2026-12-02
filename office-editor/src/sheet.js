// The spreadsheet editor page (Univer — the open-source engine GenOffice also uses for Sheets), with find & replace.
// The app shows it in a WebView (phone) or an iframe (web) and talks to it with messages only — the page never sees a
// sign-in token and never calls the API itself.
//   app → page:  window.officeLoad({ snapshot, editable, dark })       (the page says "ready" first)
//                window.officeFlush()                                   (send the latest copy now, e.g. before closing)
//   page → app:  { type: "ready" } | { type: "change", snapshot } | { type: "error", message }
import { createUniver, defaultTheme, LocaleType, mergeLocales } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import en from "@univerjs/preset-sheets-core/locales/en-US";
import { UniverSheetsFindReplacePreset } from "@univerjs/preset-sheets-find-replace";
import enFind from "@univerjs/preset-sheets-find-replace/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-find-replace/lib/index.css";

// the app's own blue (#2f7fe0, as in the web app and the phone app) instead of Univer's
const appTheme = {
  ...defaultTheme,
  primary: { 50: "#eef5fd", 100: "#d8e8fa", 200: "#b4d3f5", 300: "#84b6ee", 400: "#5498e6", 500: "#2f7fe0", 600: "#1f6fd1", 700: "#195aab", 800: "#164a8a", 900: "#133d70" },
};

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
// the app's light / dark switch, while the file is open
window.officeTheme = (o) => { try { univerAPI?.toggleDarkMode(!!o.dark); document.documentElement.classList.toggle("dark", !!o.dark); } catch { /* not loaded yet */ } };
window.officeLoad = (o) => {
  try {
    if (univerAPI) return;
    const editable = o.editable !== false;
    const made = createUniver({
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: mergeLocales(en, enFind) },
      darkMode: !!o.dark,
      theme: appTheme,
      presets: [
        // phones: the short toolbar (the most used buttons; the rest under "More")
        UniverSheetsCorePreset({ container: "app", header: editable, toolbar: editable, ribbonType: window.innerWidth < 700 ? "simple" : "classic", footer: { sheetBar: true, statisticBar: false, menus: false, zoomSlider: false } }),
        // Find & replace: Ctrl+F / Ctrl+H, or the search button in the toolbar
        UniverSheetsFindReplacePreset(),
      ],
    });
    univerAPI = made.univerAPI;
    const data = o.snapshot && typeof o.snapshot === "object" ? o.snapshot : { name: "Sheet" };
    const wb = univerAPI.createWorkbook(data);
    if (!editable) wb.setEditable?.(false);
    univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e) => {
      if (e.type !== MUTATION || e.options?.fromCollab) return;
      // only real changes to the workbook count: not the formula engine's own bookkeeping (local-only), not the cell
      // editor's typing box (a "doc." mutation) — opening a file must not save it again
      if (e.options?.onlyLocal || !String(e.id).startsWith("sheet.")) return;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 0); // right away (several changes from one action go together)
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
  else if (m?.office === "theme") window.officeTheme(m);
});
post({ type: "ready" });

/**
 * The page inside the note editor's WebView: the editable note AND its toolbar / Formatting / colour panels.
 * The buttons live in the page (not in the app) so tapping them never takes the cursor or the selection away from the
 * note — on Android that is what made Bold & co. do nothing. Taps act on `touchend` with preventDefault (no focus change).
 * App ↔ page: window.cmd({ type, … }) / ReactNativeWebView.postMessage(JSON) (on the web: parent.postMessage, the editor runs in an iframe): "ready" | "change" { html, text } |
 * "state" | "focus" | "blur" | "photo" | "link" (the last two ask the app to open its own sheet).
 * Photos are stored as <img data-file="id">; the page fills in their address (with the sign-in token) only for display.
 */
export type EditorTheme = { bg: string; text: string; muted: string; accent: string; accentSoft: string; accentStrong: string; border: string; card2: string };

const ICON: Record<string, string> = {
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>',
  ul: '<circle cx="5" cy="7" r="1.3" fill="currentColor"/><circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="5" cy="17" r="1.3" fill="currentColor"/><path d="M9 7h11M9 12h11M9 17h11"/>',
  ol: '<path d="M9 7h11M9 12h11M9 17h11"/><text x="2.5" y="9" font-size="6" fill="currentColor" stroke="none">1</text><text x="2.5" y="14.5" font-size="6" fill="currentColor" stroke="none">2</text><text x="2.5" y="20" font-size="6" fill="currentColor" stroke="none">3</text>',
  left: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
  center: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
  right: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1 1"/><path d="M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1-1"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12h-2" transform="translate(0,-6)"/>',
  redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 0 0 0 12h2" transform="translate(0,-6)"/>',
  clear: '<path d="M6 5h12M12 5l-3 14"/><path d="M15 15l5 5M20 15l-5 5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  previous: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>',
  kb: '<rect x="3" y="5" width="18" height="10" rx="2"/><path d="M7 9h1M11 9h1M15 9h1M8 12h8"/><path class="kb-arrow" d="M8.5 21l3.5-3 3.5 3"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  quote: '<path d="M3 5h7v7c0 4-2 6-6 7m-1-7V5m11 0h7v7c0 4-2 6-6 7m-1-7V5"/>',
};
const svg = (n: string) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;

const COLORS = ["#cccccc", "#9e9e9e", "#6b6b6b", "#3d3d3d", "#000000", "#7c4dff", "#e040fb", "#ff3355", "#f07850", "#f5c400", "#4cd97b", "#4dd8e0", "#03a9f4", "#2f6fff"];
const HIGHLIGHTS = ["#fff59d", "#ffcc80", "#ef9a9a", "#f48fb1", "#ce93d8", "#90caf9", "#80deea", "#a5d6a7", "#e6ee9c", "#bcaaa4"];

export function noteEditorHtml(t: EditorTheme, opts: { editable: boolean; placeholder: string; html: string; fileBase: string; formatOnly?: boolean; desktopToolbar?: boolean; nativeToolbar?: boolean; fontOrigin?: string }) {
  const js = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  const b = (act: string, inner: string, label: string, extra = "") => opts.formatOnly
    ? `<button type="button" class="tb" data-act="${act}" aria-label="${label}" title="${label}"${extra}>${inner}</button>`
    : `<span class="tb" data-act="${act}" role="button" aria-label="${label}" title="${label}"${extra}>${inner}</span>`;
  const keyboardButton = b("showkb", svg("kb"), "Show keyboard");
  const cell = (act: string, inner: string, label: string) => `<span class="cell" data-act="${act}" role="button" aria-label="${label}" title="${label}">${inner}</span>`;
  const swatches = (kind: string, list: string[]) => list.map((c) => {
    const style = `style="background:${c}${c === "#000000" ? `;border:1px solid ${t.muted}` : ""}"`;
    return opts.formatOnly ? `<button type="button" class="sw" data-act="${kind}:${c}" aria-label="${c}" ${style}></button>`
      : `<span class="sw" data-act="${kind}:${c}" role="button" aria-label="${c}" ${style}></span>`;
  }).join("");
  const isRestricted = !!opts.formatOnly;
  // Keep the sandboxed editor offline except for the two application font files.
  const origin = opts.fontOrigin && /^https?:\/\/[a-z0-9.\[\]:-]+$/i.test(opts.fontOrigin) ? opts.fontOrigin : "";
  const fonts = origin + "/office-editor/fonts/InterVariable";
  const fontPolicy = origin ? `font-src ${fonts}.woff2 ${fonts}-Italic.woff2;` : "";
  const desktop = isRestricted && !!opts.desktopToolbar;
  const mobile = isRestricted && !!opts.nativeToolbar;
  const options = (items: [string, string][]) => items.map(([action, label]) => `<button type="button" class="chip" data-act="${action}">${label}</button>`).join("");
  const group = (label: string, controls: string) => `<div class="tool-group" role="group" aria-label="${label}">${controls}</div>`;
  const menu = (name: string, inner: string, label: string) => b(`pane:${name}`, `${inner}<span aria-hidden="true" class="chevron"></span>`, label, ' aria-expanded="false"');
  const desktopTools = desktop ? [
    group("History", b("undo", svg("undo"), "Undo") + b("redo", svg("redo"), "Redo")),
    group("Typography", menu("style", "Aa", "Text styles") + menu("font", '<span data-font-label>Sans Serif</span>', "Font family") + menu("size", '<span data-size-label>16</span>', "Text size")),
    group("Emphasis and color", b("bold", "<b>B</b>", "Bold") + b("italic", "<i>I</i>", "Italic") + b("underline", "<u>U</u>", "Underline") + menu("color", '<span class="color-sample" data-color-sample aria-hidden="true"></span>', "Text Color") + menu("highlight", '<span class="highlight-sample" data-highlight-sample aria-hidden="true">A</span>', "Highlight")),
    group("Paragraph", b("insertUnorderedList", svg("ul"), "Bulleted list") + b("insertOrderedList", svg("ol"), "Numbered list") + b("check", svg("check"), "Checklist") + menu("align", svg("left"), "Alignment") + b("quote", svg("quote"), "Quote")),
    group("More formatting", b("strikeThrough", "<s>S</s>", "Strikethrough") + b("code", svg("code"), "Inline code") + b("superscript", "x²", "Superscript") + b("subscript", "x₂", "Subscript") + b("clear", svg("clear"), "Clear formatting")),
  ].join("") : "";
  const mobileTools = mobile ? [
    group("Paragraph", b("check", svg("check"), "Checklist") + b("insertUnorderedList", svg("ul"), "Bulleted list") + b("insertOrderedList", svg("ol"), "Numbered list") + b("pane:align", svg("left"), "Alignment") + b("pane:style", "Aa", "Text styles")),
    group("Emphasis", b("bold", "<b>B</b>", "Bold") + b("italic", "<i>I</i>", "Italic") + b("underline", "<u>U</u>", "Underline") + b("strikeThrough", "<s>S</s>", "Strikethrough") + b("code", svg("code"), "Inline code") + b("quote", svg("quote"), "Quote")),
    group("Color and font", b("pane:color", '<span class="mobile-color" aria-hidden="true">A</span>', "Text Color") + b("pane:highlight", '<span class="mobile-highlight" aria-hidden="true">A</span>', "Highlight") + b("pane:font", "Ff", "Font family") + b("pane:size", "A↕", "Text size")),
  ].join("") : "";
  const moreOption = (action: string, icon: string, label: string, selectionRequired = false) =>
    `<button type="button" class="more-option" data-act="${action}"${selectionRequired ? " data-selection disabled" : ""}><span aria-hidden="true">${icon}</span>${label}</button>`;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
${isRestricted ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; ${fontPolicy} base-uri 'none'; form-action 'none'">` : ""}
<style>
  @font-face{font-family:Inter;src:url("${fonts}.woff2") format("woff2");font-weight:100 900;font-display:swap}
  @font-face{font-family:Inter;src:url("${fonts}-Italic.woff2") format("woff2");font-weight:100 900;font-style:italic;font-display:swap}
  html,body{margin:0;padding:0;background:${t.bg};color:${t.text};font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-size:17px;line-height:1.5;-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
  #ed{min-height:calc(100vh - 60px);box-sizing:border-box;padding:14px 16px ${opts.editable ? "140px" : "40px"};outline:none;word-wrap:break-word;overflow-wrap:anywhere;caret-color:${t.accent}}
  #ed:empty:before{content:attr(data-ph);color:${t.muted}}
  h1{font-size:1.6em;margin:.4em 0}h2{font-size:1.35em;margin:.4em 0}h3{font-size:1.15em;margin:.4em 0}
  p{margin:.2em 0}ul,ol{padding-left:1.4em;margin:.2em 0}
  blockquote{border-left:3px solid ${t.accent};margin:.4em 0;padding:.1em .8em;color:${t.muted}}
  a{color:${t.accent}}
  ::highlight(fr){background:#ffe066;color:#111}::highlight(frcur){background:#ff9f1a;color:#111}
  table{border-collapse:collapse;margin:8px 0;max-width:100%}td,th{border:1px solid ${t.border};padding:6px 10px;vertical-align:top}td p,th p{margin:0}
  img{max-width:100%;border-radius:10px;display:block;margin:8px 0;background:${t.card2};min-height:40px}
  img.sel{outline:3px solid ${t.accent}}
  hr{border:0;border-top:1px solid ${t.border};margin:12px 0}
  .ck{position:relative;padding-left:32px;min-height:1.5em}
  .ck:before{content:"";position:absolute;left:2px;top:.22em;width:18px;height:18px;border:2px solid ${t.muted};border-radius:5px;box-sizing:border-box}
  .ck.done{color:${t.muted};text-decoration:line-through}
  .ck.done:before{background:${t.accent};border-color:${t.accent}}
  .ck.done:after{content:"";position:absolute;left:8px;top:.32em;width:5px;height:10px;border:solid #fff;border-width:0 2.5px 2.5px 0;transform:rotate(45deg)}
  /* toolbar + panels (in the page, so the note keeps the cursor) */
  #bar{position:fixed;left:0;right:0;bottom:0;background:${t.bg};border-top:1px solid ${t.border};z-index:5;user-select:none;-webkit-user-select:none}
  #tools{display:flex;align-items:center;gap:2px;overflow-x:auto;padding:4px 6px;scrollbar-width:none}
  #tools::-webkit-scrollbar{display:none}
  .tb{flex:0 0 auto;min-width:40px;height:40px;padding:0 7px;box-sizing:border-box;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;gap:3px;font-weight:600;font-size:17px;color:${t.text}}
  .tb.on,.cell.on,.chip.on{background:${t.accentSoft};color:${t.accentStrong}}
  .tb.off{opacity:.35}
  [data-act=hidekb] .kb-arrow{transform-box:fill-box;transform-origin:center;transform:rotate(180deg)}
  .sep{flex:0 0 1px;height:26px;background:${t.border};margin:0 4px}
  #panel{display:none;padding:12px 14px 16px;max-height:52vh;overflow-y:auto;border-top-left-radius:16px;border-top-right-radius:16px}
  #panel.open{display:block}
  .ph{display:flex;justify-content:space-between;align-items:center;font-size:14px;font-weight:600;letter-spacing:.5px;margin-bottom:10px}
  .row{display:flex;gap:6px;margin-bottom:8px}
  .chips{display:flex;gap:6px;overflow-x:auto;margin-bottom:8px;scrollbar-width:none}
  .chips::-webkit-scrollbar{display:none}
  .chip{flex:0 0 auto;padding:0 14px;height:40px;line-height:40px;border-radius:8px;background:${t.card2};font-size:15px}
  .cell{flex:1;height:46px;border-radius:8px;background:${t.card2};display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:600}
  .size{flex:2;display:flex;align-items:center;justify-content:space-between;background:${t.card2};border-radius:8px;height:46px}
  .size span.v{background:${t.bg};border-radius:6px;padding:4px 14px}
  .size .cell{background:none;flex:0 0 52px}
  .sws{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;padding-top:6px}
  .sw{width:40px;height:40px;border-radius:50%;display:inline-block;box-sizing:border-box}
  .auto{height:46px;border-radius:8px;border:2px solid ${t.accent};background:${t.card2};display:flex;align-items:center;justify-content:center;gap:8px;font-size:16px;margin-bottom:4px}
  .pane{display:none}.pane.open{display:block}
  ${isRestricted ? `
  html,body{height:100%;overflow:hidden}
  body{display:flex;flex-direction:column;font-size:16px}
  #ed{flex:1;min-height:0;overflow:auto;padding:14px 18px;white-space:pre-wrap}
  #ed code{font-family:monospace;background:${t.card2};border-radius:4px;padding:0 .2em}
  #bar{position:relative;flex:none;padding:6px 10px 8px;border:0}
  #bar button{appearance:none;font-family:inherit;border:0;cursor:pointer}
  #bar button:focus-visible{outline:2px solid ${t.accent};outline-offset:-2px}
  #tools{padding:3px;gap:2px;background:${t.card2};border:1px solid ${t.border};border-radius:13px}
  .tb{background:transparent}
  .tb:hover{background:${t.accentSoft}}
  #panel{position:absolute;bottom:calc(100% - 1px);left:10px;right:10px;z-index:1;max-height:calc(100vh - 64px);padding:8px;background:${t.bg};border:1px solid ${t.border};border-radius:13px;box-shadow:0 3px 14px rgba(0,0,0,.12)}
  .ph{margin:0 0 4px 5px;font-size:12px;letter-spacing:.2px;color:${t.muted}}
  .ph .tb{height:32px;min-width:32px}
  .sws{flex-wrap:nowrap;gap:7px;justify-content:flex-start;overflow-x:auto;scrollbar-width:none;padding:2px}
  .sw{flex:none;width:34px;height:34px;border-radius:8px}
  #panel .sw{border:1px solid ${t.border}}
  #panel .auto{flex:none;margin:0;width:34px;height:34px;min-width:34px;color:${t.text};border:1px solid ${t.border};font-size:19px}
  #panel .chips{margin:0;padding:2px}
  #panel .chip{color:${t.text}}
  #panel .chip.on{color:${t.accentStrong};background:${t.accentSoft}}
  ` : ""}
  ${desktop ? `
  #ed{padding:20px 24px}
  #bar{order:-1;padding:8px 10px 5px}
  #tools{padding:5px;gap:5px;border-radius:11px;scrollbar-width:thin}
  #tools::-webkit-scrollbar{display:block;height:4px}
  #tools::-webkit-scrollbar-thumb{background:${t.border};border-radius:8px}
  .tool-group{flex:none;display:flex;align-items:center;gap:2px;padding:2px;background:${t.bg};border:1px solid ${t.border};border-radius:8px}
  #tools .tb{min-width:32px;height:34px;border-radius:6px;font-size:15px;gap:6px;padding:0 7px;white-space:nowrap}
  #tools .tb svg{width:17px;height:17px}
  #tools [data-font-label]{min-width:65px;text-align:left;font-size:13px}
  #tools [data-size-label]{min-width:18px;font-variant-numeric:tabular-nums;font-size:13px}
  .chevron{display:inline-block;width:5px;height:5px;border-right:1px solid currentColor;border-bottom:1px solid currentColor;transform:rotate(45deg);margin-top:-3px;opacity:.7}
  .color-sample{display:inline-block;width:15px;height:15px;box-sizing:border-box;background:${t.text};border:2px solid ${t.bg};outline:1px solid ${t.accent};border-radius:50%}
  .highlight-sample{display:inline-block;padding:0 4px;border-radius:4px;background:#fff59d;color:#222;line-height:17px}
  #panel{top:100%;bottom:auto;left:10px;right:auto;width:max-content;max-width:calc(100% - 20px);box-sizing:border-box;max-height:calc(100vh - 72px)}
  #panel .sws{max-width:330px;flex-wrap:wrap}
  #panel .sw{width:29px;height:29px;border-radius:50%}
  #panel .auto{width:29px;height:29px;min-width:29px}
  ` : ""}
${mobile ? `
  #bar{padding:5px 8px 8px}
  .mobile-dock{display:flex;align-items:center;gap:6px}
  .mobile-strip{flex:1;min-width:0;display:flex;align-items:center}
  #tools{min-width:0;flex:1;gap:7px;border:0;background:none;padding:2px 1px;border-radius:0}
  .tool-group{flex:none;display:flex;align-items:center;gap:6px}
  .tool-group+.tool-group{border-left:1px solid ${t.border};padding-left:7px}
  #tools .tb{width:44px;height:44px;padding:0;border:1px solid ${t.border};border-radius:50%;background:${t.card2}}
  #tools .tb.on,#tools .tb:hover,#tools .tb:active{background:${t.accentSoft}}
  #tools .tb.on{border-color:${t.accent}}
  .mobile-strip>.tb{min-width:24px;padding:0;opacity:.85}
  .mobile-strip>.tb svg{width:14px;height:14px}
  .mobile-strip>.tb:disabled{opacity:.2;cursor:default}
  .mobile-dock>.tb{min-width:43px;height:46px;border:1px solid ${t.border}!important;border-radius:15px;background:${t.card2}}
  .mobile-color{border-bottom:3px solid #5b94ff;line-height:1.12}
  .mobile-highlight{background:#fff59d;color:#222;border-radius:4px;padding:0 4px;line-height:1.1}
  #more{box-sizing:border-box;position:fixed;inset:auto 0 0;margin:0 auto;width:100%;max-width:480px;max-height:90%;overflow:auto;padding:8px 14px 12px;border:1px solid ${t.border};border-bottom:0;border-radius:20px 20px 0 0;color:${t.text};background:${t.bg}}
  #more::backdrop{background:rgba(12,17,25,.38)}
  .more-grip{display:block;width:30px;height:3px;margin:2px auto 6px;border-radius:4px;background:${t.muted};opacity:.5}
  #more .ph{font-size:16px;margin:0 0 2px 6px;color:${t.text}}
  #more .more-option{width:100%;display:flex;align-items:center;gap:12px;text-align:left;min-height:45px;padding:6px 9px;border-radius:8px;font-size:15px;background:transparent;color:${t.text}}
  #more .more-option:hover:not(:disabled){background:${t.accentSoft}}
  #more .more-option:disabled{opacity:.4;cursor:default}
  #more .more-option span{width:24px;display:inline-flex;justify-content:center;color:${t.accentStrong}}
  #more .more-option:nth-of-type(3){border-top:1px solid ${t.border}!important}
  ` : ""}
</style></head><body>
<div id="ed" contenteditable="${opts.editable ? "true" : "false"}" ${isRestricted ? 'role="textbox" aria-label="Note text" aria-multiline="true"' : ""} data-ph="${opts.placeholder.replace(/"/g, "&quot;")}"></div>
${opts.editable ? `<div id="bar">
  <div id="panel">
    ${isRestricted ? `
    <div class="pane" id="p-style">
      <div class="ph"><span>Text style</span>${b("close", svg("close"), "Close")}</div>
      <div class="chips">${options([["block:p", "Normal"], ["block:h1", "Title"], ["block:h2", "Heading"], ["block:h3", "Subheading"]])}</div>
    </div>
    <div class="pane" id="p-font">
      <div class="ph"><span>Font family</span>${b("close", svg("close"), "Close")}</div>
      <div class="chips">${options([["font:sans-serif", "Sans Serif"], ["font:serif", "Serif"], ["font:monospace", "Monospace"], ["font:cursive", "Script"]])}</div>
    </div>
    <div class="pane" id="p-size">
      <div class="ph"><span>Text size</span>${b("close", svg("close"), "Close")}</div>
      <div class="chips">${options([12, 14, 16, 18, 20, 24, 28, 32].map((size) => ["size:" + size, size + " px"]))}</div>
    </div>` : ""}
    ${desktop || mobile ? `<div class="pane" id="p-align">
      <div class="ph"><span>Alignment</span>${b("close", svg("close"), "Close")}</div>
      <div class="chips">${options([["justifyLeft", "Left"], ["justifyCenter", "Center"], ["justifyRight", "Right"], ["justifyFull", "Justify"]])}</div>
    </div>` : ""}
    ${isRestricted ? "" : `<div class="pane" id="p-format">
      <div class="ph"><span>FORMATTING</span>${b("close", svg("close"), "Close")}</div>
      <div class="chips">
        <span class="chip" data-act="block:p" role="button">Normal</span><span class="chip" data-act="block:h1" role="button"><b>Title</b></span>
        <span class="chip" data-act="block:h2" role="button"><b>Heading</b></span><span class="chip" data-act="block:h3" role="button"><b>Subheading</b></span>
        <span class="chip" data-act="block:blockquote" role="button">Quote</span>
      </div>
      <div class="row">
        <div class="size">${cell("smaller", "−", "Smaller")}<span class="v" id="sizev">17</span>${cell("bigger", "+", "Bigger")}</div>
        ${cell("pane:color", `<span style="border-bottom:4px solid #ff3355;line-height:1">A</span>`, "Text colour")}
        ${cell("pane:highlight", `<span style="background:#fff59d;color:#222;padding:0 5px;border-radius:3px">A</span>`, "Highlight")}
      </div>
      <div class="chips">
        <span class="chip" data-act="font:sans-serif" role="button">Sans Serif</span><span class="chip" data-act="font:serif" role="button" style="font-family:serif">Serif</span>
        <span class="chip" data-act="font:monospace" role="button" style="font-family:monospace">Monospace</span><span class="chip" data-act="font:cursive" role="button" style="font-family:cursive">Handwriting</span>
      </div>
      <div class="row">${cell("bold", "<b>B</b>", "Bold")}${cell("italic", "<i>I</i>", "Italic")}${cell("underline", "<u>U</u>", "Underline")}${cell("justifyLeft", svg("left"), "Align left")}${cell("justifyCenter", svg("center"), "Align centre")}${cell("justifyRight", svg("right"), "Align right")}</div>
      <div class="row">${cell("strikeThrough", "<s>S</s>", "Strikethrough")}${cell("superscript", "x²", "Superscript")}${cell("subscript", "x₂", "Subscript")}${cell("link", svg("link"), "Link")}${cell("check", svg("check"), "Checklist")}${cell("clear", svg("clear"), "Clear formatting")}</div>
    </div>`}
    <div class="pane" id="p-color">
      <div class="ph"><span>FONT COLOR</span>${b("close", svg("close"), "Close")}</div>
      ${isRestricted ? "" : '<div class="auto" data-act="color:" role="button">◐ Auto</div>'}
      <div class="sws">${isRestricted ? '<button type="button" class="auto" data-act="color:" aria-label="Default color" title="Default color">◐</button>' : ""}${swatches("color", COLORS)}</div>
    </div>
    <div class="pane" id="p-highlight">
      <div class="ph"><span>HIGHLIGHT</span>${b("close", svg("close"), "Close")}</div>
      ${isRestricted ? "" : '<div class="auto" data-act="highlight:" role="button">⊘ None</div>'}
      <div class="sws">${isRestricted ? '<button type="button" class="auto" data-act="highlight:" aria-label="No highlight" title="No highlight">⊘</button>' : ""}${swatches("highlight", HIGHLIGHTS)}</div>
    </div>
  </div>
  ${mobile ? `<div class="mobile-dock"><div class="mobile-strip">${b("scroll-left", svg("previous"), "Previous formatting tools", " disabled")}` : ""}
  <div id="tools"${isRestricted ? ' role="toolbar" aria-label="Note formatting"' : ""}>
    ${desktop ? desktopTools : mobile ? mobileTools : `
    ${isRestricted ? `${b("undo", svg("undo"), "Undo")}${b("redo", svg("redo"), "Redo")}<span class="sep"></span>` : ""}
    ${isRestricted ? "" : `
    ${b("photo", svg("camera"), "Add photo")}${b("check", svg("check"), "Checklist")}<span class="sep"></span>
    ${b("pane:format", "Aa", "Formatting")}`}
    ${b("bold", "<b>B</b>", "Bold")}${b("italic", '<i style="font-family:serif">I</i>', "Italic")}${b("underline", "<u>U</u>", "Underline")}
    ${isRestricted ? `${b("strikeThrough", "<s>S</s>", "Strikethrough")}${b("code", svg("code"), "Inline code")}${b("quote", svg("quote"), "Quote")}${b("pane:style", "Aa", "Text styles")}` : ""}
    ${isRestricted ? '<span class="sep"></span>' : `${b("insertUnorderedList", svg("ul"), "Bulleted list")}${b("insertOrderedList", svg("ol"), "Numbered list")}`}
    ${b("pane:color", `<span style="border-bottom:4px solid #ff3355;line-height:1">A</span>`, isRestricted ? "Text Color" : "Text colour")}${b("pane:highlight", `<span style="background:#fff59d;color:#222;padding:0 5px;border-radius:3px">A</span>`, "Highlight")}
    ${isRestricted ? `${b("pane:font", '<span style="font-family:serif">Ff</span>', "Font family")}${b("pane:size", "A↕", "Text size")}` : ""}
    ${isRestricted ? "" : `${b("link", svg("link"), "Link")}<span class="sep"></span>${b("undo", svg("undo"), "Undo")}${b("redo", svg("redo"), "Redo")}${keyboardButton}`}
    `}
  </div>
  ${mobile ? `${b("scroll-right", svg("next"), "More formatting tools")}</div>${b("more", svg("more"), "More formatting options", ' aria-haspopup="dialog"')}${keyboardButton}</div>
  <dialog id="more" aria-label="More formatting options">
    <span class="more-grip" aria-hidden="true"></span>
    <div class="ph"><span>More formatting</span>${b("close-more", svg("close"), "Close")}</div>
    ${moreOption("superscript", "x²", "Superscript")}
    ${moreOption("subscript", "x₂", "Subscript")}
    ${moreOption("simplify", "Aa", "Simplify formatting", true)}
    ${moreOption("clear", svg("clear"), "Remove formatting", true)}
  </dialog>` : ""}
</div>` : ""}
<script>
(function(){
  var ed = document.getElementById('ed');
  var formatOnly = ${js(isRestricted)};
  var desktopToolbar = ${js(desktop)};
  var mobileToolbar = ${js(mobile)};
  var fileBase = ${js(opts.fileBase)};
  var saved = null, run, lastState = {};
  // phone: the app's WebView · web: the page around this editor's iframe
  var post = function(m){
    var s = JSON.stringify(m);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
    else if (window.parent !== window) window.parent.postMessage(s, '*');
  };
  // a saved note is shown as HTML: keep only harmless markup (no scripts, frames, event handlers or javascript: links)
  function safe(html){
    if (formatOnly) {
      var template = document.createElement('template');
      template.innerHTML = html || '';
      template.content.querySelectorAll('*').forEach(function(n){
        if (n.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !/^(DIV|P|BR|B|STRONG|I|EM|U|S|STRIKE|DEL|CODE|BLOCKQUOTE|H[123]|SPAN|FONT|UL|OL|LI|SUP|SUB)$/.test(n.tagName)) { n.remove(); return; }
        var styles = ['color','background-color','font-weight','font-style','text-decoration','font-family','font-size','text-align'].map(function(k){ return [k,n.style.getPropertyValue(k)]; });
        var color = n.tagName === 'FONT' && n.getAttribute('color');
        var face = n.tagName === 'FONT' && n.getAttribute('face');
        var cls = /^(DIV|LI|UL)$/.test(n.tagName) ? Array.from(n.classList).filter(function(c){ return c === 'ck' || c === 'done' || c === 'cklist'; }) : [];
        var align = n.getAttribute('align');
        Array.from(n.attributes).forEach(function(a){ n.removeAttribute(a.name); });
        styles.forEach(function(entry){ if (entry[1]) n.style.setProperty(entry[0],entry[1]); });
        if (color && /^#?[a-z0-9]{3,20}$/i.test(color)) n.setAttribute('color', color);
        if (face && /^(sans-serif|serif|monospace|cursive)$/i.test(face)) n.setAttribute('face', face);
        if (cls.length) n.className = cls.join(' ');
        if (align && /^(left|center|right|justify)$/i.test(align)) n.style.textAlign = align;
      });
      return template.innerHTML;
    }
    var doc = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html');
    doc.body.querySelectorAll('script,style,iframe,object,embed,link,meta,form,input,button,textarea,select').forEach(function(n){ n.remove(); });
    doc.body.querySelectorAll('*').forEach(function(n){
      for (var i = n.attributes.length - 1; i >= 0; i--){
        var a = n.attributes[i], name = a.name.toLowerCase();
        if (name.indexOf('on') === 0 || ((name === 'href' || name === 'src') && /^\\s*(javascript|data|vbscript):/i.test(a.value))) n.removeAttribute(a.name);
      }
    });
    return doc.body.innerHTML;
  }
  var BLOCKS = {P:1,DIV:1,H1:1,H2:1,H3:1,BLOCKQUOTE:1,LI:1};
  var ACTIVE = {bold:'bold', italic:'italic', underline:'underline', strikeThrough:'strike', code:'code', quote:'quote', superscript:'sup', subscript:'sub', insertUnorderedList:'ul', insertOrderedList:'ol', check:'check', justifyLeft:'alignleft', justifyCenter:'aligncenter', justifyRight:'alignright'};

  function paint(st){
    lastState = st;
    var bar = document.getElementById('bar'); if (!bar) return;
    bar.querySelectorAll('[data-act]').forEach(function(el){
      var a = el.getAttribute('data-act'), key = ACTIVE[a], on = false;
      if (key === 'alignleft') on = st.align === 'left'; else if (key === 'aligncenter') on = st.align === 'center'; else if (key === 'alignright') on = st.align === 'right';
      else if (a === 'justifyFull') on = st.align === 'justify';
      else if (key) on = !!st[key];
      else if (a.indexOf('block:') === 0) on = st.block === a.slice(6);
      else if (a.indexOf('font:') === 0) on = st.font === a.slice(5);
      else if (a.indexOf('size:') === 0) on = String(st.size) === a.slice(5);
      else if (formatOnly && a.indexOf('pane:') === 0) on = !!document.getElementById('p-' + a.slice(5))?.classList.contains('open');
      el.classList.toggle('on', on);
      if (formatOnly && key) el.setAttribute('aria-pressed', String(on));
      if (a === 'undo') el.classList.toggle('off', !st.canUndo);
      if (a === 'redo') el.classList.toggle('off', !st.canRedo);
    });
    var v = document.getElementById('sizev'); if (v) v.textContent = st.size || 17;
    if (desktopToolbar) {
      bar.querySelector('[data-font-label]').textContent = ({ 'sans-serif':'Sans Serif', serif:'Serif', monospace:'Monospace', cursive:'Script' })[st.font];
      bar.querySelector('[data-size-label]').textContent = st.size;
      bar.querySelector('[data-color-sample]').style.backgroundColor = st.color;
    }
  }

  function fixImages(root){ (root||ed).querySelectorAll('img[data-file]').forEach(function(i){ if(fileBase) i.src = fileBase.replace('{id}', i.getAttribute('data-file')); }); }
  function cleanHtml(){
    var c = ed.cloneNode(true);
    c.querySelectorAll('img').forEach(function(i){ i.removeAttribute('src'); i.classList.remove('sel'); if(!i.className) i.removeAttribute('class'); });
    // font size=7 placeholders that never got converted
    c.querySelectorAll('font[size="7"]').forEach(function(f){ f.removeAttribute('size'); });
    c.querySelectorAll('b,strong,i,em,u,strike,s,del,code,sup,sub,span').forEach(function(n){ if (!n.textContent.replace(/\u200B/g, '') && !n.querySelector('img')) n.parentNode.removeChild(n); });
    var h = (formatOnly ? safe(c.innerHTML) : c.innerHTML).replace(/\u200B/g, '');
    return /^\\s*(<br>|<div><br><\\/div>)?\\s*$/.test(h) ? '' : h;
  }
  function text(){ return ed.innerText.replace(/\u200B/g, '').replace(/\\n{3,}/g,'\\n\\n').trim(); }
  var tm = null;
  function changed(){
    clearTimeout(tm);
    var send = function(){ post({type:'change', html: cleanHtml(), text: text()}); };
    if (formatOnly) send(); else tm = setTimeout(send, 120);
  }

  function sel(){ return window.getSelection(); }
  function save(){ var s = sel(); if (s.rangeCount && ed.contains(s.anchorNode)) saved = s.getRangeAt(0).cloneRange(); }
  function restore(){
    var s = sel();
    // still typing here: the live cursor is the right one (the saved copy can lag behind)
    if (document.activeElement === ed && s.rangeCount && ed.contains(s.anchorNode)) return;
    ed.focus(); if (saved){ s.removeAllRanges(); s.addRange(saved); }
  }
  function blockOf(node){
    while (node && node !== ed){ if (node.nodeType === 1 && BLOCKS[node.nodeName] && node.parentNode === ed) return node; if (node.nodeType===1 && node.nodeName==='LI') return node; node = node.parentNode; }
    return null;
  }
  function topBlock(node){ while (node && node.parentNode !== ed) node = node.parentNode; return node && node !== ed ? node : null; }
  function selectedBlocks(){
    var s = sel(); if (!s.rangeCount) return [];
    var r = s.getRangeAt(0), out = [];
    var a = topBlock(r.startContainer), b = topBlock(r.endContainer);
    if (!a){ document.execCommand('formatBlock', false, 'div'); a = topBlock(sel().getRangeAt(0).startContainer); b = a; }
    for (var n = a; n; n = n.nextSibling){ if (n.nodeType === 1) out.push(n); if (n === b) break; }
    return out;
  }

  function state(){
    var s = sel(); if (!s.rangeCount || !ed.contains(s.anchorNode)) return;
    var el = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentNode;
    var cs = getComputedStyle(el);
    var b = topBlock(s.anchorNode);
    var q = function(c){ try { return document.queryCommandState(c); } catch(e){ return false; } };
    var en = function(c){ try { return document.queryCommandEnabled(c); } catch(e){ return false; } };
    var st = ({type:'state',
      bold:q('bold'), italic:q('italic'), underline:q('underline'), strike:q('strikeThrough'), sup:q('superscript'), sub:q('subscript'),
      code:!!el.closest('code'), quote:!!(b && b.nodeName === 'BLOCKQUOTE'),
      ul:q('insertUnorderedList'), ol:q('insertOrderedList'), check: !!(b && b.classList && b.classList.contains('ck')),
      block: b ? (b.nodeName === 'DIV' || b.nodeName === 'P' ? 'p' : b.nodeName.toLowerCase()) : 'p',
      align: cs.textAlign === 'center' || cs.textAlign === 'justify' ? cs.textAlign : cs.textAlign === 'right' || cs.textAlign === 'end' ? 'right' : 'left',
      color: cs.color,
      size: Math.round(parseFloat(cs.fontSize)) || 17,
      font: /mono/i.test(cs.fontFamily) ? 'monospace' : /cursive/i.test(cs.fontFamily) ? 'cursive' : /^serif|, ?serif|georgia/i.test(cs.fontFamily) && !/sans/i.test(cs.fontFamily) ? 'serif' : 'sans-serif',
      canUndo: en('undo'), canRedo: en('redo')
    });
    post(st); paint(st);
  }

  // Bold / italic / … with just a cursor (nothing selected): on phones the keyboard's word suggestions throw away the
  // browser's "next letters are bold" flag, so put the cursor inside a real <b> (holding an invisible character) instead.
  var INLINE = {bold:'B', italic:'I', underline:'U', strikeThrough:'STRIKE', superscript:'SUP', subscript:'SUB'};
  var SAME = {B:['B','STRONG'], I:['I','EM'], U:['U'], STRIKE:['STRIKE','S','DEL'], SUP:['SUP'], SUB:['SUB']};
  function caretIn(node, offset){ var r = document.createRange(); r.setStart(node, offset); r.collapse(true); var s = sel(); s.removeAllRanges(); s.addRange(r); }
  function toggleInline(cmd){
    var s = sel();
    if (!s.rangeCount || !s.isCollapsed){ document.execCommand(cmd, false, null); return; }
    var tag = INLINE[cmd], r = s.getRangeAt(0);
    var anc = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode;
    while (anc && anc !== ed && SAME[tag].indexOf(anc.nodeName) < 0) anc = anc.parentNode;
    if (!anc || anc === ed){
      var el = document.createElement(tag.toLowerCase()); var z = document.createTextNode('\u200B'); el.appendChild(z);
      r.insertNode(el); caretIn(z, 1); return;
    }
    if (anc.textContent === '\u200B'){ var t0 = document.createTextNode('\u200B'); anc.parentNode.replaceChild(t0, anc); caretIn(t0, 1); return; }
    // split the bold part at the cursor and continue in plain text between the two halves
    // formatting inside the bold part (italic, colour…) carries on
    var inner = [];
    for (var n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode; n && n !== anc; n = n.parentNode) inner.unshift(n.cloneNode(false));
    var rest = document.createRange(); rest.setStart(r.startContainer, r.startOffset); rest.setEnd(anc, anc.childNodes.length);
    var frag = rest.extractContents();
    var z2 = document.createTextNode('\u200B');
    var wrap = z2;
    for (var k = inner.length - 1; k >= 0; k--){ inner[k].appendChild(wrap); wrap = inner[k]; }
    anc.parentNode.insertBefore(wrap, anc.nextSibling);
    if (frag.textContent.replace(/\u200B/g, '')){ var clone = anc.cloneNode(false); clone.appendChild(frag); wrap.parentNode.insertBefore(clone, wrap.nextSibling); }
    caretIn(z2, 1);
  }

  function withCss(fn){ document.execCommand('styleWithCSS', false, true); fn(); document.execCommand('styleWithCSS', false, false); }
  function toggleCode(){
    var s = sel(); if (!s.rangeCount || !ed.contains(s.anchorNode)) return;
    var a = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentNode;
    var code = a.closest('code');
    if (code && code.contains(s.focusNode)) {
      var range = document.createRange(); range.selectNode(code);
      s.removeAllRanges(); s.addRange(range);
      document.execCommand('insertHTML', false, code.innerHTML.replace(/\u200B/g, '') || '\u200B');
      return;
    }
    var inline = document.createElement('code');
    inline.setAttribute('data-note-insert', '');
    var empty = s.isCollapsed;
    if (empty) inline.textContent = '\u200B';
    else inline.appendChild(s.getRangeAt(0).cloneContents());
    document.execCommand('insertHTML', false, inline.outerHTML);
    var inserted = ed.querySelector('[data-note-insert]');
    if (!inserted) return;
    inserted.removeAttribute('data-note-insert');
    if (empty) caretIn(inserted.firstChild, 1);
    else { var selected = document.createRange(); selected.selectNodeContents(inserted); s.removeAllRanges(); s.addRange(selected); }
  }
  function setSize(px){
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontSize', false, '7');
    var made = [];
    ed.querySelectorAll('font[size="7"]').forEach(function(f){ var sp = document.createElement('span'); sp.style.fontSize = px + 'px'; while (f.firstChild) sp.appendChild(f.firstChild); f.parentNode.replaceChild(sp, f); made.push(sp); });
    ed.querySelectorAll('span[style*="font-size: xxx-large"],span[style*="font-size: -webkit-xxx-large"]').forEach(function(s){ s.style.fontSize = px + 'px'; made.push(s); });
    // keep the same text selected, so the next button works on it too
    if (made.length){ var r = document.createRange(); r.setStartBefore(made[0].firstChild || made[0]); r.setEndAfter(made[made.length-1].lastChild || made[made.length-1]); var s2 = sel(); s2.removeAllRanges(); s2.addRange(r); }
  }
  function clearProp(prop){
    var s = sel(); if (!s.rangeCount) return;
    var r = s.getRangeAt(0);
    ed.querySelectorAll('span,font').forEach(function(n){
      if (!r.intersectsNode(n)) return;
      n.style.removeProperty(prop);
      if (prop === 'color') n.removeAttribute('color');
      if (n.nodeName === 'SPAN' && !n.getAttribute('style')) { while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n); n.parentNode.removeChild(n); }
    });
  }
  function toggleCheck(){
    var blocks = selectedBlocks();
    var allOn = blocks.length && blocks.every(function(b){ return b.classList.contains('ck'); });
    blocks.forEach(function(b){
      if (b.nodeName === 'UL' || b.nodeName === 'OL') return;
      if (allOn){ b.classList.remove('ck','done'); if (!b.className) b.removeAttribute('class'); return; }
      var d = b;
      if (b.nodeName !== 'DIV'){ d = document.createElement('div'); while (b.firstChild) d.appendChild(b.firstChild); b.parentNode.replaceChild(d, b); }
      d.classList.add('ck');
    });
  }

  // ── Find & replace ─────────────────────────────────────────────────────────────────────────────────────────────
  // app → page: { type: 'find', query, matchCase, wholeWord } · { type: 'findStep', dir: 1 | -1 } · { type: 'findClear' }
  //             { type: 'replaceOne', with } · { type: 'replaceAll', with } · { type: 'replaceUndo' }
  // page → app: { type: 'found', count, at } (at = 0-based current match, -1 = none) · { type: 'replaced', count }
  // Matches are marked with the CSS Custom Highlight API (no change to the note); a match stays inside one text run.
  var fr = { q: '', cs: false, ww: false, hits: [], at: -1, undo: null };
  var canMark = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
  function frRegex(){
    var q = fr.q.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    if (fr.ww) q = '(?<![\\\\p{L}\\\\p{M}\\\\p{N}_])' + q + '(?![\\\\p{L}\\\\p{M}\\\\p{N}_])';
    try { return new RegExp(q, fr.cs ? 'gu' : 'giu'); } catch (e) { return null; }
  }
  function frSearch(){
    fr.hits = [];
    if (!fr.q) return;
    var re = frRegex(); if (!re) return;
    var walk = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, null), n, m;
    while ((n = walk.nextNode())){
      re.lastIndex = 0;
      while ((m = re.exec(n.nodeValue))){
        if (!m[0].length){ re.lastIndex++; continue; }
        var r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        fr.hits.push(r);
      }
    }
  }
  function frPaint(scroll){
    if (canMark){
      CSS.highlights.set('fr', new Highlight(...fr.hits));
      if (fr.at >= 0 && fr.hits[fr.at]) CSS.highlights.set('frcur', new Highlight(fr.hits[fr.at])); else CSS.highlights.delete('frcur');
    }
    var cur = fr.at >= 0 ? fr.hits[fr.at] : null;
    if (cur){
      if (!canMark){ var s = sel(); s.removeAllRanges(); s.addRange(cur.cloneRange()); }
      if (scroll !== false){
        var b = cur.getBoundingClientRect();
        if (b.top < 70 || b.bottom > window.innerHeight - 150) window.scrollBy({ top: b.top - window.innerHeight / 3, behavior: 'smooth' });
      }
    }
    post({ type: 'found', count: fr.hits.length, at: fr.at });
  }
  function frClear(){ fr.q = ''; fr.hits = []; fr.at = -1; if (canMark){ CSS.highlights.delete('fr'); CSS.highlights.delete('frcur'); } }
  function frCmd(m){
    switch (m.type){
      case 'find':
        fr.q = m.query || ''; fr.cs = !!m.matchCase; fr.ww = !!m.wholeWord;
        frSearch(); fr.at = fr.hits.length ? 0 : -1; frPaint(); return true;
      case 'findStep':
        if (!fr.hits.length) return true;
        fr.at = (fr.at + (m.dir < 0 ? -1 : 1) + fr.hits.length) % fr.hits.length; frPaint(); return true;
      case 'findClear': frClear(); return true;
      case 'replaceOne': {
        if (fr.at < 0 || !fr.hits[fr.at] || !opts.editable) return true;
        fr.undo = ed.innerHTML;
        var r = fr.hits[fr.at];
        r.deleteContents(); r.insertNode(document.createTextNode(m.with || '')); ed.normalize();
        var keep = fr.at; frSearch(); fr.at = fr.hits.length ? Math.min(keep, fr.hits.length - 1) : -1;
        changed(); frPaint(); post({ type: 'replaced', count: 1 }); return true;
      }
      case 'replaceAll': {
        if (!fr.hits.length || !opts.editable) { post({ type: 'replaced', count: 0 }); return true; }
        fr.undo = ed.innerHTML;
        var count = fr.hits.length;
        // from the last match back, so the earlier ranges in the same text run stay right
        for (var i = fr.hits.length - 1; i >= 0; i--){ var h = fr.hits[i]; h.deleteContents(); h.insertNode(document.createTextNode(m.with || '')); }
        ed.normalize(); frSearch(); fr.at = fr.hits.length ? 0 : -1;
        changed(); frPaint(false); post({ type: 'replaced', count: count }); return true;
      }
      case 'replaceUndo':
        if (fr.undo === null) return true;
        ed.innerHTML = fr.undo; fr.undo = null; fixImages(); frSearch(); fr.at = fr.hits.length ? 0 : -1; changed(); frPaint(false); return true;
    }
    return false;
  }
  // Ctrl+F / Ctrl+H while typing in the note: the app opens its Find (and Replace) bar
  document.addEventListener('keydown', function(e){
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'h')){ e.preventDefault(); post({ type: 'findKey', replace: e.key === 'h' }); }
  });
  var opts = { editable: ${opts.editable ? "true" : "false"} };

  var keyboardButton = document.querySelector('#bar [data-act=showkb]');
  function setKeyboardVisible(visible){
    if (!keyboardButton) return;
    keyboardButton.dataset.act = visible ? 'hidekb' : 'showkb';
    keyboardButton.title = visible ? 'Hide keyboard' : 'Show keyboard';
    keyboardButton.setAttribute('aria-label', keyboardButton.title);
  }

  window.cmd = run = function(m){
    if (m.type === 'keyboard'){ setKeyboardVisible(m.visible); return; }
    if (frCmd(m)) return;
    if (m.type === 'set'){
      fileBase = m.fileBase || fileBase;
      ed.innerHTML = safe(m.html);
      fixImages();
      return;
    }
    if (m.type === 'closeMore'){ document.getElementById('more')?.close(); return; }
    if (m.type === 'blur'){ ed.blur(); return; }
    if (m.type === 'focus'){ restore(); return; }
    // commands from a panel keep the keyboard closed: put the selection back without focusing
    if (m.keep){ if (saved){ var ss = sel(); ss.removeAllRanges(); ss.addRange(saved); } } else restore();
    switch (m.type){
      case 'exec': if (INLINE[m.cmd]) toggleInline(m.cmd); else document.execCommand(m.cmd, false, m.value == null ? null : m.value); break;
      case 'block': document.execCommand('formatBlock', false, m.value === 'p' ? 'div' : m.value); break;
      case 'size': setSize(m.value); break;
      case 'code': toggleCode(); break;
      case 'font': withCss(function(){ document.execCommand('fontName', false, m.value); }); break;
      case 'color': if (m.value) withCss(function(){ document.execCommand('foreColor', false, m.value); }); else clearProp('color'); break;
      case 'highlight': if (m.value) withCss(function(){ document.execCommand('hiliteColor', false, m.value); }); else clearProp('background-color'); break;
      case 'check': toggleCheck(); break;
      case 'link':
        if (sel().isCollapsed) document.execCommand('insertHTML', false, '<a href="' + m.value.replace(/"/g,'&quot;') + '">' + (m.text || m.value).replace(/</g,'&lt;') + '</a>&nbsp;');
        else document.execCommand('createLink', false, m.value);
        break;
      case 'image':
        document.execCommand('insertHTML', false, '<img data-file="' + m.id + '"><div><br></div>');
        fixImages();
        break;
      case 'replace': document.execCommand('selectAll'); document.execCommand('insertHTML', false, m.html); fixImages(); break;
      case 'simplify':
        if (!sel().isCollapsed) {
          document.execCommand('removeFormat');
          clearProp('font-size');
        }
        break;
      case 'clear': document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'div'); break;
    }
    save(); changed(); state();
  };

  ed.addEventListener('input', function(){ changed(); state(); });
  if (formatOnly) {
    ed.addEventListener('paste', function(e){ e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    ed.addEventListener('drop', function(e){ e.preventDefault(); });
  }
  document.addEventListener('selectionchange', function(){ save(); state(); });
  ed.addEventListener('focus', function(){ setKeyboardVisible(true); post({type:'focus'}); });
  ed.addEventListener('blur', function(){ setKeyboardVisible(false); post({type:'blur'}); });
  ed.addEventListener('keydown', function(e){
    if (e.key !== 'Enter') return;
    var b = topBlock(sel().anchorNode);
    if (b && b.classList && b.classList.contains('ck')){
      if (!b.textContent.trim()){ e.preventDefault(); b.classList.remove('ck','done'); if (!b.className) b.removeAttribute('class'); changed(); state(); return; }
      setTimeout(function(){ var n = topBlock(sel().anchorNode); if (n && n !== b && n.classList) n.classList.remove('done'); changed(); }, 0);
    }
  });
  // tick a checklist item by tapping its box (works when reading too)
  ed.addEventListener('click', function(e){
    ed.querySelectorAll('img.sel').forEach(function(i){ i.classList.remove('sel'); });
    var t = e.target;
    if (t.nodeName === 'IMG'){ t.classList.add('sel'); return; }
    var b = t.nodeType === 1 && t.classList && t.classList.contains('ck') ? t : null;
    if (b && e.clientX - b.getBoundingClientRect().left < 30){ e.preventDefault(); b.classList.toggle('done'); changed(); post({type:'tick'}); }
  });
  document.execCommand('defaultParagraphSeparator', false, 'div');

  // ---- toolbar & panels: act on touchend (preventDefault = the note keeps focus, cursor and selection)
  function pane(name){
    var panel = document.getElementById('panel');
    document.querySelectorAll('.pane').forEach(function(p){ p.classList.toggle('open', p.id === 'p-' + name); });
    panel.classList.toggle('open', !!name);
    if (formatOnly) document.querySelectorAll('#tools [data-act^="pane:"]').forEach(function(b){
      var open = b.getAttribute('data-act') === 'pane:' + name;
      b.classList.toggle('on', open); b.setAttribute('aria-expanded', String(open));
      if (desktopToolbar && open) {
        var bounds = document.getElementById('bar').getBoundingClientRect();
        var left = b.getBoundingClientRect().left - bounds.left;
        panel.style.left = Math.max(10, Math.min(left, bounds.width - panel.offsetWidth - 10)) + 'px';
      }
    });
  }
  function act(a){
    var i = a.indexOf(':'), kind = i < 0 ? a : a.slice(0, i), val = i < 0 ? null : a.slice(i + 1);
    if (kind === 'scroll-left' || kind === 'scroll-right'){
      var tools = document.getElementById('tools');
      tools.scrollBy({left: (kind === 'scroll-left' ? -1 : 1) * tools.clientWidth * .75, behavior:'smooth'});
      return;
    }
    var more = document.getElementById('more');
    if (kind === 'more'){
      save(); pane(null);
      more.querySelectorAll('[data-selection]').forEach(function(el){ el.disabled = !saved || saved.collapsed; });
      ed.blur(); more.showModal(); post({type:'more', open:true}); return;
    }
    if (kind === 'close-more'){ more.close(); return; }
    if (more?.open) more.close();
    if (kind === 'pane'){ pane(formatOnly && document.getElementById('p-' + val)?.classList.contains('open') ? null : val); return; }
    if (kind === 'close'){ pane(null); return; }
    if (kind === 'photo' || kind === 'link'){ save(); post({type: kind}); return; }
    if (kind === 'showkb'){
      pane(null);
      // Android Back can hide the keyboard while the editor still has focus.
      if (document.activeElement === ed){ save(); ed.blur(); }
      restore();
      return;
    }
    if (kind === 'hidekb'){
      pane(null); save(); ed.blur();
      if (mobileToolbar) post({type:'dismissKeyboard'});
      return;
    }
    if (kind === 'smaller' || kind === 'bigger'){ var sz = (lastState.size || 17) + (kind === 'bigger' ? 1 : -1); run({type:'size', value: Math.max(10, Math.min(40, sz))}); return; }
    if (kind === 'quote'){ run({type:'block', value:lastState.quote ? 'p' : 'blockquote'}); return; }
    if (kind === 'code'){ run({type:'code'}); return; }
    if (kind === 'block' || kind === 'font' || kind === 'size' || kind === 'color' || kind === 'highlight'){
      run({type: kind, value: kind === 'size' ? Number(val) : val});
      if (formatOnly) pane(null);
      return;
    }
    if (kind === 'check' || kind === 'clear' || kind === 'simplify'){ run({type: kind}); return; }
    run({type:'exec', cmd: kind});
    if ((desktopToolbar || mobileToolbar) && kind.indexOf('justify') === 0) pane(null);
  }
  var bar = document.getElementById('bar');
  if (bar){
    var start = null;
    bar.addEventListener('touchstart', function(e){ var t = e.touches[0]; start = {x: t.clientX, y: t.clientY}; }, {passive: true});
    bar.addEventListener('touchend', function(e){
      var t = e.changedTouches[0], el = e.target.closest ? e.target.closest('[data-act]') : null;
      var moved = start && (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10);
      if (moved) return; // native horizontal scrolling keeps its momentum
      // Let the tap focus the Android WebView before the click handler focuses the note.
      if (el?.dataset.act === 'showkb') return;
      e.preventDefault(); // no mouse events → no focus change
      if (el && !el.disabled) act(el.getAttribute('data-act'));
      var sheet = document.getElementById('more');
      if (sheet?.open && e.target === sheet && t.clientY < sheet.getBoundingClientRect().top) sheet.close();
    });
    if (mobileToolbar) {
      var strip = document.getElementById('tools');
      function measureTools(){
        bar.querySelector('[data-act=scroll-left]').disabled = strip.scrollLeft <= 1;
        bar.querySelector('[data-act=scroll-right]').disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
      }
      strip.addEventListener('scroll', measureTools, {passive:true});
      window.addEventListener('resize', measureTools);
      measureTools();
      var sheet = document.getElementById('more');
      sheet.addEventListener('close', function(){ post({type:'more', open:false}); });
      sheet.addEventListener('click', function(e){ if(e.target === sheet && e.offsetY < 0) sheet.close(); });
    }
    bar.addEventListener('mousedown', function(e){ e.preventDefault(); });
    bar.addEventListener('click', function(e){ var el = e.target.closest('[data-act]'); if (el) act(el.getAttribute('data-act')); });
    if (desktopToolbar) {
      ed.addEventListener('pointerdown', function(){ pane(null); });
      document.addEventListener('keydown', function(e){ if (e.key === 'Escape') pane(null); });
    }
  }

  document.execCommand('defaultParagraphSeparator', false, 'div');
  ed.innerHTML = safe(${js(opts.html)});
  fixImages();
  post({type:'ready'});
})();
</script></body></html>`;
}

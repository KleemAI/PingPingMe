// Shared scoped styles for the Next.js page and the embedded Expo screen.
export const adsCss = `
.za{
  --ink:var(--text,#182937);--soft:var(--muted,#536675);--line:var(--border,#dce4ea);
  --sheet:var(--panel-solid,#fff);--wash:var(--hover,#f3f6f8);--brand:#076b60;
  --tint:#e6f6f0;--strong:#055e52;--focus:#139483;
  margin:0 auto;max-width:1080px;color:var(--ink);font:14px/1.5 var(--font-inter,system-ui),sans-serif;
  padding:6px 0 36px;overflow-wrap:anywhere
}
.za,.za *{box-sizing:border-box;min-width:0}
.za.embedded{background:#f5f7fa;width:100%;max-width:100vw;padding:14px 14px 32px;min-height:100vh}
.za.embedded.night{color-scheme:dark;background:#111b27;--ink:#edf4fa;--soft:#b0c1d0;--wash:#243547;
  --line:#354659;--sheet:#192837;--accent-strong:#85efce}
.za.embedded header small{color:var(--ink);font-size:16px;font-weight:620}
.za h1,.za h2,.za p{margin:0}
.za h1{font-size:26px;line-height:1.2;letter-spacing:-.9px;font-weight:700}
.za h2{font-size:18px;line-height:1.35;letter-spacing:-.4px;font-weight:650}
.za small,.za p{font-size:13px;color:var(--soft);font-weight:400}
.za small{display:block}
.za strong{font-weight:620}
.za .row,.za label.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.za .apart{justify-content:space-between}
.za .stack{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;align-content:start}
.za svg{flex-shrink:0}
.za .brandIcon,.za .slotIcon{width:48px;height:48px;border-radius:15px;display:grid;place-items:center;background:var(--brand);color:#fff}
.za .brandIcon svg{width:25px;height:25px}
.za .slotIcon{background:var(--tint);color:var(--strong);width:42px;height:42px;border-radius:13px}
.za .box{border:1px solid var(--line);background:var(--sheet);padding:22px;border-radius:19px;box-shadow:0 2px 5px #1a324004}
.za .box.stack{gap:15px}
.za .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.za .builder{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(280px,1fr);gap:22px;align-items:start}
.za aside{position:sticky;top:135px}
.za label{display:grid;gap:7px;font-size:13px;font-weight:590}
.za input,.za select,.za button{font:inherit;color:inherit;border:1px solid var(--line);background:var(--sheet);border-radius:11px;padding:9px 13px;min-height:42px}
.za input,.za select{width:100%;font-size:15px;font-weight:400;text-align:start}
.za select option{background:var(--sheet)}
.za input[type=checkbox]{width:19px;height:19px;min-height:0;accent-color:var(--brand)}
.za button{display:inline-flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;font-size:14px;font-weight:580;transition:background .15s,border-color .15s}
.za button:hover:not(:disabled){border-color:var(--focus)}
.za :focus-visible{outline:3px solid #169f9059;outline-offset:2px}
.za input:focus,.za select:focus{border-color:var(--focus)}
.za button:disabled{opacity:.5;cursor:default}
.za .primary{background:var(--brand);color:white;border-color:var(--brand);padding-inline:17px}
.za .primary:hover:not(:disabled){background:#05584f}
.za button.negative{color:#a52932;background:#fff4f4;border-color:transparent}
.za .textLink{min-height:32px;border:0;padding:0;color:var(--accent-strong,var(--strong));background:transparent;text-align:left}
.za .textLink:hover{text-decoration:underline}
.za nav{display:flex;gap:18px;border-bottom:1px solid var(--line);overflow:auto;scrollbar-width:thin}
.za nav button{flex:none;min-height:44px;background:transparent;border:0;border-bottom:3px solid transparent;border-radius:0;padding:6px 2px;color:var(--soft)}
.za nav button[aria-pressed=true]{border-color:var(--focus);color:var(--ink)}
.za .tag{display:inline-flex;align-items:center;padding:5px 11px;background:var(--tint);color:var(--strong);font-size:12px;border-radius:24px;font-weight:630}
.za .tag[data-status]{text-transform:capitalize}
.za .tag[data-status]::before{content:"";width:6px;height:6px;background:currentColor;border-radius:50%;margin-right:6px}
.za .tag:is([data-status="pending review"],[data-status="paused"]){color:#91530d;background:#fff2d9}
.za .tag:is([data-status="ended"],[data-status="expired"],[data-status="rejected"]){background:var(--wash);color:var(--soft)}
.za .stats,.za .overview{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.za .stats{padding:15px 0;border-block:1px solid var(--line)}
.za .overview{grid-template-columns:repeat(4,minmax(0,1fr))}
.za .overview>div{border:1px solid var(--line);background:var(--sheet);padding:18px;border-radius:16px}
.za .overview>div:last-child{background:#0b4946;color:white;border-color:transparent}
.za .overview>div:last-child small{color:#bfede1}
.za .stats strong,.za .overview strong{display:block;font-size:19px;font-variant-numeric:tabular-nums;letter-spacing:-.45px}
.za .overview strong{font-size:25px}
.za progress{width:100%;appearance:none;border:0;height:6px;margin:9px 0 10px;display:block;background:var(--wash);border-radius:8px;accent-color:var(--focus)}
.za progress::-webkit-progress-bar{background:var(--wash);border-radius:8px}
.za progress::-webkit-progress-value{background:var(--focus);border-radius:8px}
.za .notice,.za .estimate{padding:12px 14px;background:var(--tint);color:var(--strong);border-radius:12px}
.za .notice[role=alert],.za p[role=alert]{background:#fff0f1;color:#982232;border-radius:10px;padding:10px 14px}
.za .notice{scroll-margin-top:100px}
.za .preview{display:block;max-width:100%;max-height:240px;border-radius:12px}
.za .cover{border-radius:14px;overflow:hidden;background:var(--wash);display:grid;place-items:center;min-height:125px}
.za .cover img{display:block;width:100%;height:clamp(170px,24vh,275px);object-fit:contain}
.za .price{font-size:21px;color:var(--accent-strong,var(--strong))}
.za .destination{display:flex;align-items:center;gap:12px;padding-top:13px;border-top:1px solid var(--line)}
.za .destination svg{color:var(--soft)}
.za .spots{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.za .spots label{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:9px;cursor:pointer;
  padding:14px;border:1px solid var(--line);border-radius:12px;line-height:1.35;background:var(--sheet);font-size:14px}
.za .spots label:hover,.za .spots label:focus-within{border-color:var(--focus)}
.za .spots small{margin-top:5px;font-size:12px}
.za .spots input[type=checkbox]{position:absolute;top:13px;right:13px;margin:0;padding:0;cursor:pointer}
.za .spots label[data-selected=true]{border-color:var(--focus);background:var(--tint);color:var(--strong);box-shadow:inset 0 0 0 1px var(--focus)}
.za .spots label[data-selected=true] small{color:var(--strong)}
.za .placementList{display:grid;gap:3px;text-align:right}
.za details summary{font-size:16px;font-weight:620;cursor:pointer}
.za details summary small{margin-top:3px}
.za details[open] summary{margin-bottom:16px}
.za .reviewNote{background:#fff5e0;color:#804607;padding:13px 16px;border-radius:12px}
.za .reviewNote ul{margin:4px 0 0;padding-left:18px;list-style:disc}
.za .empty{text-align:center;padding:35px 18px}
.za .empty svg{width:32px;height:32px;margin:0 auto 8px}
.za .empty p{margin-top:7px}
.za .account.stack{gap:5px}
@media(max-width:850px){
  .za .builder{grid-template-columns:minmax(0,1fr);gap:14px}
  .za aside{position:static;grid-row:1}
  .za aside .summary{display:none}
  .za .product{grid-template-columns:100px minmax(0,1fr);align-items:center}
  .za .product .row{grid-column:1/-1}
  .za .product .cover{grid-row:2/4;min-height:96px}
  .za .product .cover img{height:112px}
  .za .product .destination{padding:0;border:none}
  .za .product .destination svg{display:none}
  .za .product .price{font-size:18px}
  .za .product.box.stack{gap:10px 15px}
  .za .overview{grid-template-columns:repeat(2,minmax(0,1fr))}
  .za .spots{grid-template-columns:1fr}
  .za .spots label{padding:10px 46px 10px 12px;flex-direction:row;align-items:center;gap:14px}
  .za .spots small{margin-top:1px}
  .za .spots input[type=checkbox]{top:50%;transform:translateY(-50%)}
}
@media(max-width:600px){
  .za{padding:10px 0 34px}
  .za .stack{gap:14px}
  .za .box{padding:16px;border-radius:16px}
  .za .pair{grid-template-columns:minmax(0,1fr)}
  .za h1{font-size:21px;letter-spacing:-.5px}
  .za h2{font-size:17px}
  .za .brandIcon{display:none}
  .za header.row,.za header .row{gap:6px}
  .za .row{gap:8px}
  .za .refresh span{display:none}
  .za header .primary{padding-inline:11px;font-size:13px}
  .za nav{gap:14px}
  .za nav button{font-size:13px}
  .za .stats{grid-template-columns:repeat(3,minmax(0,1fr))}
  .za .stats strong{font-size:17px}
  .za .overview>div{padding:14px}
  .za .overview strong{font-size:22px}
  .za button{min-height:44px}
  .za .submit button{width:100%}
  .za input,.za select{font-size:16px;min-height:46px}
  .za article .product{padding:10px}
}
@media(prefers-reduced-motion:reduce){.za *{transition:none}}
`;

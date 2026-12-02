/**
 * Office "New …" chooser: Blank, or a ready-made template to start from (like Word / Excel / PowerPoint).
 * Each template is the content a new Office file starts with. The same file is in lib/officeTemplates.ts (web) and
 * mobile/src/lib/officeTemplates.ts (app): keep them identical.
 */
import type { OfficeKind } from "./office";

export type Template = {
  id: string;
  name: string;
  /** one line shown under the name */
  hint: string;
  /** the new file's name ("" = the usual "Untitled …") */
  title: string;
  /** the new file's content ("" = blank) */
  content: () => string;
};

const today = () => {
  const d = new Date();
  return `${d.getDate()} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getMonth()]} ${d.getFullYear()}`;
};

// ── documents (editor HTML) ────────────────────────────────────────────────────────────────────────────────────────
const DOCS: Template[] = [
  { id: "blank", name: "Blank document", hint: "Start from an empty page", title: "", content: () => "" },
  {
    id: "letter", name: "Letter", hint: "A business letter with date, greeting and signature", title: "Letter",
    content: () => `<div>${today()}</div><div><br></div><div>To,</div><div>Name</div><div>Company</div><div>Address</div><div><br></div>`
      + `<div><b>Subject: </b>Write the subject here</div><div><br></div><div>Dear Sir / Madam,</div><div><br></div>`
      + `<div>Write your letter here.</div><div><br></div><div>Thank you,</div><div><br></div><div>Your name</div><div>Your company</div>`,
  },
  {
    id: "meeting", name: "Meeting notes", hint: "Date, people, points discussed and action items", title: "Meeting notes",
    content: () => `<h1>Meeting notes</h1><div><b>Date:</b> ${today()}</div><div><b>People:</b> </div><div><br></div>`
      + `<h2>Agenda</h2><ul><li>First topic</li><li>Second topic</li></ul>`
      + `<h2>Discussed</h2><div>Write what was decided here.</div><div><br></div>`
      + `<h2>Action items</h2><div class="ck">Who does what, by when</div><div class="ck">Next step</div>`,
  },
  {
    id: "quote", name: "Quotation", hint: "A price quote for a customer", title: "Quotation",
    content: () => `<h1>Quotation</h1><div><b>Date:</b> ${today()}</div><div><b>Quote no.:</b> Q-001</div><div><b>For:</b> Customer name</div><div><br></div>`
      + `<table><tr><td><b>Item</b></td><td><b>Qty</b></td><td><b>Price</b></td><td><b>Amount</b></td></tr>`
      + `<tr><td>Product or service</td><td>1</td><td>₹0</td><td>₹0</td></tr><tr><td></td><td></td><td><b>Total</b></td><td><b>₹0</b></td></tr></table>`
      + `<div><br></div><div><b>Valid until:</b> </div><div><b>Payment terms:</b> </div><div><br></div><div>Thank you for your business.</div>`,
  },
];

// ── spreadsheets (Univer workbook JSON) ─────────────────────────────────────────────────────────────────────────────
type Cell = { v?: string | number; f?: string; s?: { bl?: 1 } };
function workbook(name: string, rows: (string | number | null)[][], widths: number[] = []) {
  const cellData: Record<number, Record<number, Cell>> = {};
  rows.forEach((r, ri) => r.forEach((v, ci) => {
    if (v === null || v === "") return;
    const cell: Cell = typeof v === "string" && v.startsWith("=") ? { f: v } : { v };
    if (ri === 0) cell.s = { bl: 1 };
    (cellData[ri] ??= {})[ci] = cell;
  }));
  return JSON.stringify({
    id: `wb${Date.now().toString(36)}`, name, sheetOrder: ["sheet1"],
    sheets: { sheet1: { id: "sheet1", name, rowCount: 100, columnCount: 26, cellData, columnData: Object.fromEntries(widths.map((w, i) => [i, { w }])) } },
  });
}
const SHEETS: Template[] = [
  { id: "blank", name: "Blank spreadsheet", hint: "Start from empty cells", title: "", content: () => "" },
  {
    id: "prices", name: "Price list", hint: "Items with quantity × price and a total", title: "Price list",
    content: () => workbook("Price list", [
      ["Item", "Qty", "Price (₹)", "Amount (₹)"],
      ["Item 1", 1, 0, "=B2*C2"], ["Item 2", 1, 0, "=B3*C3"], ["Item 3", 1, 0, "=B4*C4"], ["Item 4", 1, 0, "=B5*C5"],
      [null, null, "Total", "=SUM(D2:D5)"],
    ], [180, 60, 90, 110]),
  },
  {
    id: "budget", name: "Monthly budget", hint: "Income and spending with what's left", title: "Monthly budget",
    content: () => workbook("Budget", [
      ["", "Planned (₹)", "Actual (₹)", "Difference (₹)"],
      ["Income", 0, 0, "=C2-B2"],
      ["Rent", 0, 0, "=B3-C3"], ["Salaries", 0, 0, "=B4-C4"], ["Stock", 0, 0, "=B5-C5"], ["Transport", 0, 0, "=B6-C6"], ["Other", 0, 0, "=B7-C7"],
      ["Total spending", "=SUM(B3:B7)", "=SUM(C3:C7)", "=B8-C8"],
      ["Left over", "=B2-B8", "=C2-C8", null],
    ], [150, 110, 110, 120]),
  },
  {
    id: "orders", name: "Order tracker", hint: "Customers, dates, amounts and status", title: "Order tracker",
    content: () => workbook("Orders", [
      ["Date", "Customer", "Phone", "Item", "Amount (₹)", "Status"],
      [today(), "Customer name", "", "", 0, "New"],
    ], [110, 150, 120, 160, 100, 100]),
  },
];

// ── presentations (slides JSON) ─────────────────────────────────────────────────────────────────────────────────────
const deck = (slides: [layout: "title" | "content", title: string, body: string, theme: number][]) => () => JSON.stringify({
  v: 1, slides: slides.map(([layout, title, body, theme], i) => ({ id: `s${i + 1}`, layout, title, body, theme })),
});
const SLIDES: Template[] = [
  { id: "blank", name: "Blank presentation", hint: "Start with one empty slide", title: "", content: () => "" },
  {
    id: "pitch", name: "Business pitch", hint: "Problem, solution, market, plan", title: "Business pitch",
    content: deck([
      ["title", "Your company", "What you do, in one line", 1],
      ["content", "The problem", "Who has it\nWhy it matters\nWhat it costs them", 0],
      ["content", "Our solution", "What we offer\nHow it works\nWhy it's better", 0],
      ["content", "The market", "Who our customers are\nHow many there are", 0],
      ["content", "The plan", "Next 3 months\nNext year\nWhat we need", 0],
      ["title", "Thank you", "Name · phone · email", 1],
    ]),
  },
  {
    id: "product", name: "Product introduction", hint: "Show a product to customers or resellers", title: "Product introduction",
    content: deck([
      ["title", "Product name", "A short tagline", 3],
      ["content", "What it is", "One point per line", 0],
      ["content", "Why choose it", "Quality\nPrice\nService", 0],
      ["content", "Prices", "Pack / size — price\nPack / size — price", 0],
      ["title", "Order now", "Contact us on WhatsApp", 3],
    ]),
  },
  {
    id: "review", name: "Monthly review", hint: "Highlights, numbers and next steps", title: "Monthly review",
    content: deck([
      ["title", "Monthly review", today(), 2],
      ["content", "Highlights", "What went well", 0],
      ["content", "Numbers", "Sales\nOrders\nNew customers", 0],
      ["content", "Next month", "Goals\nWho does what", 0],
    ]),
  },
];

export const TEMPLATES: Record<Exclude<OfficeKind, "pdf">, Template[]> = { doc: DOCS, sheet: SHEETS, slides: SLIDES };
/** the "Open a … file" line in the chooser */
export const OPEN_LABEL: Record<Exclude<OfficeKind, "pdf">, { label: string; accept: string }> = {
  doc: { label: "Open a Word or text file", accept: ".docx,.doc,.txt" },
  sheet: { label: "Open an Excel or CSV file", accept: ".xlsx,.xls,.csv" },
  slides: { label: "Open a PowerPoint file", accept: ".pptx,.ppt" },
};

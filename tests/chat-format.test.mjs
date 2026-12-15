import assert from "node:assert/strict";
import test from "node:test";
import * as web from "../lib/chatFormat.ts";
import * as mobile from "../mobile/src/lib/chatFormat.ts";

for (const [platform, { plain, wrapSelection }] of Object.entries({ web, mobile })) {
  test(platform+" bold and italic at the caret and on a selection", () => {
    for (const mark of ["*", "_"]) {
      const result = wrapSelection("hello world",11,11,mark);
      assert.equal(result.text,"hello "+mark+"world"+mark);
      assert.equal(wrapSelection(result.text,7,12,mark).text,"hello world");
      assert.equal(wrapSelection("hello world",0,5,mark).text,mark+"hello"+mark+" world");
    }
  });
  test(platform + " preserves line breaks in shares and keeps previews on one line", () => {
    const message = "*Shopping*\n- Milk\n- Tea";
    assert.equal(plain(message, "\n"), "Shopping\n• Milk\n• Tea");
    assert.equal(plain(message), "Shopping • Milk • Tea");
  });

  test(platform + " formats a mixed selection without doubling list or quote markers", () => {
    for (const mark of ["- ", "> "]) {
      const mixed = mark + "A\nB";
      const formatted = wrapSelection(mixed, 0, mixed.length, mark);
      assert.equal(formatted.text, mark + "A\n" + mark + "B");
      assert.equal(formatted.cursor, formatted.text.length);
      assert.deepEqual(wrapSelection(formatted.text, 0, formatted.cursor, mark), { text: "A\nB", cursor: 3 });
    }
  });

  test(platform + " keeps selected whitespace once and puts the cursor between markers", () => {
    assert.deepEqual(wrapSelection("a  b", 1, 3, "*"), { text: "a  **b", cursor: 4 });
  });
}

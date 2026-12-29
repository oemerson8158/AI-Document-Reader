// Section splitting, document sanitizing, highlight offsets, and the autosave
// backup. Pure functions, so no browser is needed:  npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitIntoParagraphs, splitIntoSections } from "../modules/text.js";
import { sanitizeDocumentData } from "../modules/sanitize.js";
import { normalizeHighlights, removeHighlightRange, buildParagraphHtml } from "../modules/highlights.js";
import { readBackup, backupDiffers, createAutosave } from "../modules/autosave.js";

const hl = (startOffset, endOffset, color = "#ffff00", id = `${startOffset}-${endOffset}`) =>
  ({ id, type: "highlight", paragraphId: 0, startOffset, endOffset, color });
const spans = list => list.map(a => [a.startOffset, a.endOffset, a.color]);

test("paragraphs split on any line break", () => {
  assert.deepEqual(splitIntoParagraphs(" a\r\nb\n\n\nc "), [{ id: 0, text: "a" }, { id: 1, text: "b" }, { id: 2, text: "c" }]);
});

test("sections keep every paragraph once, in order, within the limit", () => {
  const items = Array.from({ length: 23 }, (_, i) => ({ text: `${i}`.padEnd(100 + (i % 5) * 40, "x") }));
  const sections = splitIntoSections(items, 600);
  assert.deepEqual(sections.flatMap(s => s.paragraphs), items.map(i => i.text));
  let next = 0;
  for (const s of sections) {
    assert.equal(s.startIndex, next);
    assert.ok(s.chars <= 600);
    next += s.paragraphs.length;
  }
});

test("a paragraph over the limit gets its own section; nothing gives nothing", () => {
  assert.equal(splitIntoSections([{ text: "a" }, { text: "b".repeat(50) }, { text: "c" }], 10).length, 3);
  assert.deepEqual(splitIntoSections([], 10), []);
});

test("sanitizing drops bad offsets, unsafe colors, and unknown fields", () => {
  const clean = sanitizeDocumentData({
    evil: 1,
    ownerId: "someone",
    highlightColor: "red;}</style>",
    chunks: [{ id: 0, text: "Hello world", extra: 1 }, { id: "1", text: "no" }],
    annotations: [hl(0, 5, "url(x)"), hl(5, 99), hl(3, 3), { ...hl(0, 2), type: "script" }, { ...hl(0, 2), paragraphId: 4 }],
    provocations: [{ id: "p", paragraphId: 0, question: "q", status: "hacked" }]
  });
  assert.ok(!("evil" in clean) && !("ownerId" in clean));
  assert.equal(clean.highlightColor, "#ffff00");
  assert.deepEqual(clean.chunks, [{ id: 0, text: "Hello world" }]);
  assert.deepEqual(spans(clean.annotations), [[0, 5, "#ffff00"]]);
  assert.equal(clean.provocations[0].status, "pending");
});

test("sanitizing survives junk", () => {
  for (const junk of [null, 5, "x", { chunks: "no", lenses: [null] }]) {
    assert.deepEqual(sanitizeDocumentData(junk).chunks, []);
  }
});

test("overlapping highlights merge; the newest color wins", () => {
  assert.deepEqual(spans(normalizeHighlights([hl(0, 5), hl(3, 8)])), [[0, 8, "#ffff00"]]);
  assert.deepEqual(spans(normalizeHighlights([hl(0, 8), hl(2, 4, "#00ff00")])),
    [[0, 2, "#ffff00"], [2, 4, "#00ff00"], [4, 8, "#ffff00"]]);
});

test("unhighlighting the middle leaves both ends", () => {
  const out = removeHighlightRange([hl(0, 10)], { paragraphId: 0, startOffset: 3, endOffset: 6 });
  assert.deepEqual(spans(out), [[0, 3, "#ffff00"], [6, 10, "#ffff00"]]);
  assert.notEqual(out[0].id, out[1].id);
});

test("paragraph markup escapes text and covers exactly the offsets", () => {
  const html = buildParagraphHtml("<b>&ok</b>", [hl(3, 6)], [], null);
  assert.equal(html, '&lt;b&gt;<span class="highlighted" style="background-color:#ffff00;">&amp;ok</span>&lt;/b&gt;');
});

test("a backup is read only if well formed, and compared by content", () => {
  const storage = value => ({ getItem: () => value, removeItem() {} });
  assert.equal(readBackup(storage("{bad"), "k"), null);
  const backup = readBackup(storage(JSON.stringify({ savedAt: 1, data: { chunks: [], annotations: [1] } })), "k");
  assert.equal(backupDiffers(backup, { chunks: [], annotations: [1] }), false);
  assert.equal(backupDiffers(backup, { chunks: [], annotations: [] }), true);
});

test("autosave doesn't overwrite a newer revision without a choice", async () => {
  let saves = 0;
  const autosave = createAutosave({
    docId: "d", storage: null,
    collect: () => ({ chunks: [] }),
    getRevision: () => 1,
    setRevision: () => assert.fail("revision must not change"),
    save: async () => { saves++; throw Object.assign(new Error(), { code: "revision-conflict", currentRevision: 2 }); }
  });
  autosave.markDirty();
  assert.equal(await autosave.saveNow(), false);
  assert.equal(saves, 1);
  assert.equal(autosave.isDirty(), true);
  autosave.dispose();
});
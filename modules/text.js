///////////////////////////////////////////////////////////////////////////
// text.js
//  Pure text helpers, testable without a page.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////



///////////////////////////////////////////////////////////////////////////
//  Function: splitIntoParagraphs
//  Inputs: text (a whole document)
//  Outputs: [{ id, text }] — every blank line or single newline starts a new
//    paragraph
///////////////////////////////////////////////////////////////////////////
function splitIntoParagraphs(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n\s*\n|\n+/)
    .map(p => p.trim())
    .filter(p => p.length > 0)
    .map((p, i) => ({ id: i, text: p }));
}

///////////////////////////////////////////////////////////////////////////
//  Function: splitIntoSections
//  Inputs: items (the document's chunks, each with .text), maxChars (the
//    most text one request can carry)
//  Outputs: [{ startIndex, paragraphs: [text, ...], chars }]
//  Summary: Cuts the reading into as few, evenly-sized sections as the
//    limit allows, so a long reading doesn't end with a tiny last section
//    that still costs a full wait. Paragraphs are never split.
///////////////////////////////////////////////////////////////////////////
function splitIntoSections(items, maxChars) {
  const total = items.reduce((n, item) => n + item.text.length, 0);
  const sectionCount = Math.max(1, Math.ceil(total / maxChars));
  const target = total / sectionCount;

  const sections = [];
  let current = null;

  items.forEach((item, index) => {
    const len = item.text.length;
    const startNew =
      !current ||
      (current.paragraphs.length > 0 &&
        (current.chars + len > maxChars ||
          (current.chars >= target && sections.length < sectionCount)));

    if (startNew) {
      current = { startIndex: index, paragraphs: [], chars: 0 };
      sections.push(current);
    }
    current.paragraphs.push(item.text);
    current.chars += len;
  });

  return sections;
}

///////////////////////////////////////////////////////////////////////////
//  Function: escapeHtml
//  Inputs: str
//  Outputs: The string with &, <, >, and " escaped
//  Summary: Document text is untrusted, so it must be escaped before going
//    into innerHTML.
///////////////////////////////////////////////////////////////////////////
function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

///////////////////////////////////////////////////////////////////////////
//  Function: deriveTitleFromText
//  Inputs: text — the full document text
//  Outputs: A title taken from the first non-empty line, trimmed to 80
//    characters
//  Summary: Documents aren't titled on upload. This suits articles and
//    essays that open with a title line, and is imperfect otherwise.
///////////////////////////////////////////////////////////////////////////
function deriveTitleFromText(text) {
  const firstLine = text.split("\n").map(l => l.trim()).find(l => l.length > 0) || "Untitled document";
  return firstLine.length > 80 ? firstLine.slice(0, 77) + "..." : firstLine;
}

export { splitIntoParagraphs, splitIntoSections, escapeHtml, deriveTitleFromText };
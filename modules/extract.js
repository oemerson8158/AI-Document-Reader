///////////////////////////////////////////////////////////////////////////
// extract.js
//  Gets plain text out of .pdf and .docx files (pdf.js and mammoth, loaded
//  by index.html).
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////



///////////////////////////////////////////////////////////////////////////
//  Function: extractTextFromPdf
//  Inputs: arrayBuffer — raw bytes of a .pdf file
//  Outputs: Promise<string> — the text, with paragraphs separated by blank
//    lines
//  Summary: pdf.js only gives positioned text runs, so runs are grouped into
//    lines by y-position, and a paragraph break is inserted wherever the gap
//    between lines is well above the page's typical line spacing. Four
//    heuristics clean up common extraction artifacts:
//      1. Hyphens at line wraps ("mathe-" + "matics") are rejoined.
//      2. Footnote-marker digits are dropped (small pure-digit items).
//      3. Running headers, footers, and page numbers repeating across pages
//         are removed.
//      4. Drop caps split into their own run ("T he term") are merged back.
//    Multi-column layouts and tables may still need manual cleanup, and
//    scanned (image-only) PDFs have no text to extract.
///////////////////////////////////////////////////////////////////////////
async function extractTextFromPdf(arrayBuffer) {
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  // One entry per paragraph, tagged with its page and whether it was the
  // first or last on that page (used by header/footer detection, fix 3).
  const allEntries = [];

  // Fix 1
  function joinLine(paragraph, nextLineText) {
    const trimmedCurrent = paragraph.replace(/\s+$/, "");
    if (/[a-z]-$/.test(trimmedCurrent) && /^[a-z]/.test(nextLineText.trimStart())) {
      return trimmedCurrent.slice(0, -1) + nextLineText.trimStart();
    }
    return paragraph + " " + nextLineText;
  }

  // Fix 4: a capital, a space, then a lowercase letter at the start of a
  // paragraph is almost never real English.
  function fixDropCap(text) {
    return text.replace(/^([A-Z]) ([a-z])/, "$1$2");
  }

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    // Fix 2: footnote markers are small superscript digits, so compare each
    // item's height with the page's dominant text height.
    const nonEmptyItems = content.items.filter(item => item.str.trim().length > 0);
    const heightCounts = new Map();
    nonEmptyItems.forEach(item => {
      const h = Math.round(Math.abs(item.height) || 0);
      if (h > 0) heightCounts.set(h, (heightCounts.get(h) || 0) + 1);
    });
    let dominantHeight = 0;
    let dominantCount = 0;
    heightCounts.forEach((count, h) => {
      if (count > dominantCount) {
        dominantCount = count;
        dominantHeight = h;
      }
    });

    const filteredItems = content.items.filter(item => {
      const isPureDigits = /^\d+$/.test(item.str.trim());
      const h = Math.abs(item.height) || 0;
      const isNoticeablySmaller = dominantHeight > 0 && h > 0 && h < dominantHeight * 0.8;
      return !(isPureDigits && isNoticeablySmaller);
    });

    // Group items into lines by shared baseline y-position.
    const lines = [];
    let currentLine = null;

    filteredItems.forEach(item => {
      const y = Math.round(item.transform[5]);
      if (currentLine && Math.abs(currentLine.y - y) < 2) {
        currentLine.text += item.str;
      } else {
        if (currentLine) lines.push(currentLine);
        currentLine = { y, text: item.str };
      }
    });
    if (currentLine) lines.push(currentLine);
    if (lines.length === 0) continue;

    // A gap well above the median line spacing marks a paragraph break.
    const deltas = [];
    for (let i = 1; i < lines.length; i++) {
      deltas.push(Math.abs(lines[i - 1].y - lines[i].y));
    }
    const sorted = [...deltas].sort((a, b) => a - b);
    const medianDelta = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;
    const paragraphGapThreshold = medianDelta * 1.5 || 20;

    const pageParagraphs = [];
    let currentParagraph = lines[0].text;
    for (let i = 1; i < lines.length; i++) {
      const gap = Math.abs(lines[i - 1].y - lines[i].y);
      if (gap > paragraphGapThreshold) {
        pageParagraphs.push(fixDropCap(currentParagraph.trim()));
        currentParagraph = lines[i].text;
      } else {
        currentParagraph = joinLine(currentParagraph, lines[i].text);
      }
    }
    pageParagraphs.push(fixDropCap(currentParagraph.trim()));

    pageParagraphs
      .filter(p => p.length > 0)
      .forEach((text, idx, arr) => {
        allEntries.push({
          text,
          page: pageNum,
          isPageEdge: idx === 0 || idx === arr.length - 1
        });
      });
  }

  // Fix 3: only paragraphs at the very start or end of a page are header or
  // footer candidates, so repeated body text is never removed. Leading and
  // trailing digits are stripped before comparing, so "2 journal of world
  // history" and "3 journal of world history" match.
  function normalizeForRepeatDetection(text) {
    return text
      .toLowerCase()
      .replace(/^\d+\s*/, "")
      .replace(/\s*\d+$/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  const edgePageSets = new Map(); // normalized text -> pages it appeared on
  allEntries.forEach(entry => {
    if (!entry.isPageEdge) return;
    const norm = normalizeForRepeatDetection(entry.text);
    if (!norm) return;
    if (!edgePageSets.has(norm)) edgePageSets.set(norm, new Set());
    edgePageSets.get(norm).add(entry.page);
  });

  const repeatedHeaderFooterTexts = new Set();
  edgePageSets.forEach((pagesSeenOn, norm) => {
    if (pagesSeenOn.size >= 2) {
      repeatedHeaderFooterTexts.add(norm);
    }
  });

  const cleanedParagraphs = allEntries
    .filter(entry => {
      if (!entry.isPageEdge) return true;
      return !repeatedHeaderFooterTexts.has(normalizeForRepeatDetection(entry.text));
    })
    .map(entry => entry.text);

  return cleanedParagraphs.filter(p => p.length > 0).join("\n\n");
}

///////////////////////////////////////////////////////////////////////////
//  Function: extractTextFromDocx
//  Inputs: arrayBuffer — raw bytes of a .docx file
//  Outputs: Promise<string> — the text, with paragraphs separated by blank
//    lines
//  Summary: .docx has real paragraph markup, so mammoth.js is far more
//    reliable than the PDF heuristics.
///////////////////////////////////////////////////////////////////////////
async function extractTextFromDocx(arrayBuffer) {
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join("\n\n");
}

export { extractTextFromPdf, extractTextFromDocx };
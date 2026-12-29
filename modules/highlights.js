///////////////////////////////////////////////////////////////////////////
// highlights.js
//  Highlight offsets and paragraph markup. No page or Firebase code.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { escapeHtml } from "./text.js";
import { safeColor } from "./sanitize.js";
import { lensHitStyle } from "./lens-style.js";

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeHighlights
//  Inputs: annotations (the full annotations array)
//  Outputs: A new annotations array in which no two highlights overlap and
//    touching highlights of the same color are joined into one
//  Summary: Where highlights overlap, the one created last wins (array order
//    is creation order). Highlighting the same text twice therefore doesn't
//    stack duplicates, and highlighting over another color replaces it. Notes
//    and bookmarks are left alone.
///////////////////////////////////////////////////////////////////////////
function normalizeHighlights(annotations) {
  const others = annotations.filter(a => a.type !== "highlight");

  const byParagraph = new Map();
  annotations.filter(a => a.type === "highlight").forEach(h => {
    if (!byParagraph.has(h.paragraphId)) byParagraph.set(h.paragraphId, []);
    byParagraph.get(h.paragraphId).push(h);
  });

  const result = [];
  byParagraph.forEach((list, paragraphId) => {
    const cuts = [...new Set(list.flatMap(h => [h.startOffset, h.endOffset]))].sort((a, b) => a - b);

    let run = null;
    const flush = () => {
      if (run) {
        result.push(run);
        run = null;
      }
    };

    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i];
      const b = cuts[i + 1];

      let winner = null;
      for (let j = list.length - 1; j >= 0; j--) {
        if (list[j].startOffset <= a && list[j].endOffset >= b) {
          winner = list[j];
          break;
        }
      }

      if (!winner) {
        flush();
        continue;
      }

      const color = winner.color || "#ffff00";
      if (run && run.endOffset === a && run.color.toLowerCase() === color.toLowerCase()) {
        run.endOffset = b;
      } else {
        flush();
        run = {
          id: crypto.randomUUID(),
          type: "highlight",
          paragraphId,
          startOffset: a,
          endOffset: b,
          color
        };
      }
    }
    flush();
  });

  return others.concat(result);
}

///////////////////////////////////////////////////////////////////////////
//  Function: removeHighlightRange
//  Inputs: annotations, sel ({ paragraphId, startOffset, endOffset })
//  Outputs: A new list with the selected part of any highlight removed: a
//    highlight that extends past the selection is cut down, not deleted
///////////////////////////////////////////////////////////////////////////
function removeHighlightRange(annotations, sel) {
  const next = [];
  annotations.forEach(a => {
    const overlaps =
      a.type === "highlight" &&
      a.paragraphId === sel.paragraphId &&
      a.startOffset < sel.endOffset &&
      a.endOffset > sel.startOffset;
    if (!overlaps) {
      next.push(a);
      return;
    }
    if (a.startOffset < sel.startOffset) {
      next.push({ ...a, endOffset: sel.startOffset });
    }
    if (a.endOffset > sel.endOffset) {
      next.push({ ...a, id: crypto.randomUUID(), startOffset: sel.endOffset });
    }
  });
  return next;
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildParagraphHtml
//  Inputs: text (the paragraph), highlights (the student's highlight
//    annotations), lensHits (hits from the applied lens), lens
//  Outputs: An HTML string for the paragraph
//  Summary: Highlights and lens hits can overlap in any way, so the text is
//    cut at every boundary any of them has, and each piece is styled by
//    whichever highlight and/or lens hit covers it. The lens shading is the
//    outer span and the highlight the inner one, so both stay visible.
//    Colors and ids go into attributes, so colors are checked and ids
//    escaped here as well as when a document is opened.
///////////////////////////////////////////////////////////////////////////
function buildParagraphHtml(text, highlights, lensHits, lens, currentHitId = null) {
  const len = text.length;
  const clamp = n => Math.max(0, Math.min(len, n));

  const points = new Set([0, len]);
  highlights.forEach(h => { points.add(clamp(h.startOffset)); points.add(clamp(h.endOffset)); });
  lensHits.forEach(h => { points.add(clamp(h.startOffset)); points.add(clamp(h.endOffset)); });
  const cuts = Array.from(points).sort((a, b) => a - b);

  let html = "";

  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (b <= a) continue;

    let piece = escapeHtml(text.slice(a, b));

    const highlight = highlights.find(h => h.startOffset <= a && h.endOffset >= b);
    if (highlight) {
      const color = safeColor(highlight.color);
      piece = `<span class="highlighted" style="background-color:${color};">${piece}</span>`;
    }

    // Where lens hits overlap, a strong one wins over a partial one.
    const covering = lensHits.filter(h => h.startOffset <= a && h.endOffset >= b);
    const hit = covering.find(h => h.strength === "strong") || covering[0];
    if (hit && lens) {
      const current = hit.id === currentHitId ? " lens-hit-current" : "";
      piece = `<span class="lens-hit${current}" data-hit-id="${escapeHtml(String(hit.id))}" style="${lensHitStyle(lens.color, hit.strength)}">${piece}</span>`;
    }

    html += piece;
  }

  return html;
}

export { normalizeHighlights, removeHighlightRange, buildParagraphHtml };
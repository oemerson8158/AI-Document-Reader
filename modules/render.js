///////////////////////////////////////////////////////////////////////////
// render.js
//  Draws the open document: paragraphs, highlights, lens hits, and the icons
//  beside them. Other modules ask for a redraw with EVENTS.RENDER_REQUESTED.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state, on, EVENTS } from "./state.js";
import { buildParagraphHtml } from "./highlights.js";
import { lensParagraphColor } from "./lens-style.js";
import { refreshLensMinimap, refreshCustomLenses } from "./lens.js";
import { showNotePopup, openBookmarkPopup } from "./popups.js";

///////////////////////////////////////////////////////////////////////////
//  Function: renderDocument
//  Inputs: None (reads state.chunks and the annotations, provocations, and
//    applied lens)
//  Outputs: Rebuilds #document-pane with one <p> per chunk (data-id is the
//    chunk id), plus highlights, lens shading, and note, provocation, and
//    bookmark icons
//  Summary: Rebuilding resets scrolling, so the scroll position is restored.
///////////////////////////////////////////////////////////////////////////
function renderDocument() {
  const pane = document.getElementById("document-pane");
  const savedScroll = pane.scrollTop;
  pane.innerHTML = "";

  // Custom lenses are a live view of the highlights, so they're brought up to
  // date before anything is drawn.
  refreshCustomLenses();

  const activeLens = state.lenses.find(l => l.id === state.activeLensId) || null;

  state.chunks.forEach(chunk => {
    const p = document.createElement("p");
    p.dataset.id = chunk.id;

    // Highlights and lens hits are drawn as spans over the text; a paragraph
    // with neither stays plain text.
    const highlights = state.annotations
      .filter(a => a.paragraphId === chunk.id && a.type === "highlight")
      .sort((a, b) => a.startOffset - b.startOffset);

    const lensHits = activeLens
      ? activeLens.hits.filter(h => h.paragraphId === chunk.id)
      : [];

    if (highlights.length === 0 && lensHits.length === 0) {
      p.textContent = chunk.text;
    } else {
      p.innerHTML = buildParagraphHtml(chunk.text, highlights, lensHits, activeLens, state.lensCurrentHitId);
    }

    // A paragraph containing a hit of an AI lens gets a light wash of the lens
    // color, lighter than the partial-match shade. Custom lenses show only
    // their own highlighted passages, so they get no wash.
    if (activeLens && !activeLens.custom && lensHits.length > 0) {
      p.classList.add("lens-paragraph");
      p.style.backgroundColor = lensParagraphColor(activeLens.color);
    }

    // Green for an incorrectly answered provocation; takes priority over the
    // lens wash.
    const provForParagraph = state.provocations.filter(
      prov => prov.paragraphId === chunk.id && prov.status === "incorrect"
    );

    if (provForParagraph.length > 0) {
      p.style.backgroundColor = "#b7ff8f";
      p.dataset.provIncorrect = "1"; // lets lens.js skip this paragraph when recoloring
    }

    // Note icons
    const notes = state.annotations.filter(a =>
      a.paragraphId === chunk.id && a.type === "note"
    );

    notes.forEach(note => {
      const icon = document.createElement("span");
      icon.classList.add("note-icon");
      icon.dataset.noteId = note.id;
      icon.dataset.startOffset = note.startOffset; // used to place the icon beside its selection
      icon.textContent = "📝";

      icon.addEventListener("click", (event) => {
        event.stopPropagation();
        showNotePopup(note, icon);
      });

      p.appendChild(icon);
    });

    // Provocation icons
    const provs = state.provocations.filter(
      prov => prov.paragraphId === chunk.id
    );

    provs.forEach(prov => {
      const icon = document.createElement("span");
      icon.classList.add("provocation-icon");
      icon.dataset.provId = prov.id;
      icon.textContent = "💡";

      icon.style.position = "absolute";
      icon.style.right = "0px";
      icon.style.top = "0px";

      icon.addEventListener("click", (event) => {
        event.stopPropagation();

        window.dispatchEvent(new CustomEvent("provocation:selected", {
          detail: { provId: prov.id }
        }));
      });

      p.appendChild(icon);
    });

    pane.appendChild(p);
  });

  renderBookmarkIcons();
  pane.scrollTop = savedScroll;
}

///////////////////////////////////////////////////////////////////////////
//  Function: getTextOffsetTop
//  Inputs: p (paragraph element), charOffset (index into the paragraph's
//    real text), icon (the icon being placed)
//  Outputs: Distance in px from the paragraph's top edge to the line holding
//    the character at charOffset, adjusted to center the icon on that line
//  Summary: Walks the paragraph's text nodes (skipping icon emoji) and
//    measures where the character is drawn. Highlight and lens spans split
//    the text into several nodes, so the offset is counted across all of them.
///////////////////////////////////////////////////////////////////////////
function getTextOffsetTop(p, charOffset, icon) {
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, {
    acceptNode: node =>
      node.parentElement.closest(".note-icon, .provocation-icon, .bookmark-icon")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
  });

  let remaining = charOffset;
  let node = null;
  let last = null;
  while ((node = walker.nextNode())) {
    last = node;
    if (remaining < node.length) break;
    remaining -= node.length;
    node = null;
  }

  const target = node || last;
  if (!target || target.length === 0) return 0;

  const start = node ? remaining : target.length - 1;
  const range = document.createRange();
  range.setStart(target, start);
  range.setEnd(target, start + 1);

  const rect = range.getClientRects()[0];
  if (!rect) return 0;

  const centering = Math.max(0, ((icon.offsetHeight || rect.height) - rect.height) / 2);
  return Math.max(0, rect.top - p.getBoundingClientRect().top - centering);
}

const ICON_STEP_PX = 22;    // horizontal spacing between icons on the same line
const BASE_GUTTER_PX = 24;  // gutter width for a single column of icons
const SAME_LINE_PX = 16;    // icons closer together than this would overlap

///////////////////////////////////////////////////////////////////////////
//  Function: assignColumns
//  Inputs: tops (each icon's distance from the top of its paragraph)
//  Outputs: { columns, count } — a column for each icon (0 is the right
//    edge) and how many columns are needed
//  Summary: Every icon goes in column 0 unless one already there is on the
//    same line, so only icons that would overlap sit side by side. The
//    provocation icon keeps column 0; otherwise text order, top down, with
//    the earlier icon on the right.
///////////////////////////////////////////////////////////////////////////
function assignColumns(icons, tops) {
  const rank = i => (icons[i].classList.contains("provocation-icon") ? -1 : Number(icons[i].dataset.startOffset) || 0);
  const order = icons.map((_, i) => i).sort((a, b) => rank(a) - rank(b));

  const columns = new Array(icons.length);
  const used = []; // used[column] = tops already taken in it
  order.forEach(i => {
    let column = 0;
    while (used[column] && used[column].some(top => Math.abs(top - tops[i]) < SAME_LINE_PX)) column++;
    (used[column] = used[column] || []).push(tops[i]);
    columns[i] = column;
  });
  return { columns, count: used.length };
}

///////////////////////////////////////////////////////////////////////////
//  Function: layoutParagraphIcons
//  Inputs: None
//  Outputs: Positions every icon in the document pane and sizes each
//    paragraph's right-hand gutter to fit its icons
//  Summary: Icons form one column along the paragraph's right edge. Note and
//    bookmark icons sit beside the first line of the text they were created
//    from; provocation icons stay at the top, since they belong to the whole
//    paragraph. Icons that share a line sit side by side. A wider gutter
//    re-wraps the text and can change which icons share a line, so paragraphs
//    that needed one are measured again. Gutters only grow, so this ends.
///////////////////////////////////////////////////////////////////////////
function layoutParagraphIcons() {
  const pane = document.getElementById("document-pane");
  if (!pane) return;

  const layouts = Array.from(pane.querySelectorAll("p")).map(p => {
    p.style.paddingRight = `${BASE_GUTTER_PX}px`;
    const icons = Array.from(p.querySelectorAll(".note-icon, .provocation-icon, .bookmark-icon"));
    icons.forEach(icon => { icon.style.position = "absolute"; });
    return { p, icons, gutter: BASE_GUTTER_PX };
  });

  let pending = layouts.filter(layout => layout.icons.length > 0);
  while (pending.length > 0) {
    // Measure everything first, then change gutters, so the browser lays out
    // once per pass, not once per paragraph.
    pending.forEach(layout => {
      layout.tops = layout.icons.map(icon => {
        if (icon.classList.contains("provocation-icon")) return 0;
        if (icon.dataset.startOffset === undefined) return 0;
        return getTextOffsetTop(layout.p, Number(icon.dataset.startOffset), icon);
      });
      Object.assign(layout, assignColumns(layout.icons, layout.tops));
    });

    pending = pending.filter(layout => {
      const needed = Math.max(BASE_GUTTER_PX, layout.count * ICON_STEP_PX + 4);
      if (needed <= layout.gutter) return false;
      layout.gutter = needed;
      layout.p.style.paddingRight = `${needed}px`;
      return true;
    });
  }

  layouts.forEach(({ icons, tops, columns }) => {
    icons.forEach((icon, i) => {
      icon.style.top = `${tops[i]}px`;
      icon.style.right = `${columns[i] * ICON_STEP_PX}px`;
    });
  });

  // New gutters can change wrapping, which moves every lens hit, so the
  // minimap is refreshed once layout has settled.
  refreshLensMinimap();
}

// Resizing re-wraps paragraphs, which moves the selected lines.
window.addEventListener("resize", layoutParagraphIcons);

///////////////////////////////////////////////////////////////////////////
//  Function: renderBookmarkList
//  Inputs: None
//  Outputs: Fills the sidebar's #bookmark-items with one button per
//    bookmark; clicking one jumps to it
///////////////////////////////////////////////////////////////////////////
function renderBookmarkList() {
  const container = document.getElementById("bookmark-items");
  container.innerHTML = "";

  const bookmarks = state.annotations.filter(a => a.type === "bookmark");

  bookmarks.forEach(b => {
    const btn = document.createElement("button");
    btn.textContent = b.name;

    btn.addEventListener("click", () => {
      jumpToBookmark(b);
    });

    container.appendChild(btn);
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: renderBookmarkIcons
//  Inputs: None
//  Outputs: Places a 🔖 icon on each bookmarked paragraph, then lays out all
//    paragraph icons
//  Summary: Several call sites call this directly, instead of the full
//    renderDocument(), when only bookmarks changed. Re-running
//    layoutParagraphIcons() here keeps the icons from overlapping those of
//    notes and provocations on the same paragraph.
///////////////////////////////////////////////////////////////////////////
function renderBookmarkIcons() {
  const pane = document.getElementById("document-pane");
  const paragraphs = pane.querySelectorAll("p");

  pane.querySelectorAll(".bookmark-icon").forEach(icon => icon.remove());

  const bookmarks = state.annotations.filter(a => a.type === "bookmark");

  bookmarks.forEach(b => {
    const p = Array.from(paragraphs).find(
      el => Number(el.dataset.id) === b.paragraphId
    );
    if (!p) return;

    const icon = document.createElement("span");
    icon.textContent = "🔖";
    icon.className = "bookmark-icon";
    icon.dataset.id = b.id;
    icon.dataset.startOffset = b.startOffset; // used to place the icon beside its selection

    icon.style.top = "0px";

    icon.addEventListener("click", () => {
      openBookmarkPopup(b, icon);
    });

    p.appendChild(icon);
  });

  layoutParagraphIcons();
}

///////////////////////////////////////////////////////////////////////////
//  Function: jumpToBookmark
//  Inputs: bookmark ({ paragraphId, startOffset })
//  Outputs: Smoothly scrolls the document pane to the bookmarked text
///////////////////////////////////////////////////////////////////////////
function jumpToBookmark(bookmark) {
  const pane = document.getElementById("document-pane");
  const paragraphs = pane.querySelectorAll("p");

  const p = Array.from(paragraphs).find(
    el => Number(el.dataset.id) === bookmark.paragraphId
  );

  if (!p) return;

  const range = document.createRange();
  let walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let offset = bookmark.startOffset;

  while (node && offset > node.length) {
    offset -= node.length;
    node = walker.nextNode();
  }

  if (node) {
    range.setStart(node, offset);
    const rect = range.getBoundingClientRect();
    pane.scrollTo({
      top: pane.scrollTop + rect.top - pane.getBoundingClientRect().top - 40,
      behavior: "smooth"
    });
  }
}

on(EVENTS.RENDER_REQUESTED, renderDocument);

export { renderDocument, renderBookmarkList, renderBookmarkIcons };
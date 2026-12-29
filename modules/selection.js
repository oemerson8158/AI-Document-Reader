///////////////////////////////////////////////////////////////////////////
// selection.js
//  Tracks the student's text selection in the document.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state } from "./state.js";
import { handleDocumentPaneClick } from "./lens.js";

// The student's current text selection, as [{ paragraphId, startOffset,
// endOffset, text }]. Read by the annotation tools and lens.js.
let currentSelections = [];

///////////////////////////////////////////////////////////////////////////
//  Function: captureSelection
//  Inputs: None
//  Outputs: Fills currentSelections with a paragraph id and offsets for each
//    paragraph the selection touches, and stores the selected text for the
//    Rephrase tool
///////////////////////////////////////////////////////////////////////////
function captureSelection() {
  const sel = window.getSelection();
  currentSelections = [];

  if (state.chunks.length === 0) return;
  if (!sel || sel.isCollapsed) return;

  const range = sel.getRangeAt(0);
  const selectedText = sel.toString().trim();
  if (!selectedText) return;

  const paragraphs = Array.from(document.querySelectorAll("#document-pane p"));
  if (paragraphs.length === 0) return;

  paragraphs.forEach(p => {
    const paragraphRange = document.createRange();
    paragraphRange.selectNodeContents(p);

    // Comparing ranges can throw if they don't share a root.
    try {
      const intersects =
        range.compareBoundaryPoints(Range.END_TO_START, paragraphRange) < 0 &&
        range.compareBoundaryPoints(Range.START_TO_END, paragraphRange) > 0;

      if (!intersects) return;
    } catch (e) {
      return;
    }

    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let startOffset = null;
    let endOffset = null;

    while (walker.nextNode()) {
      const textNode = walker.currentNode;
      const length = textNode.textContent.length;

      if (textNode === range.startContainer) {
        startOffset = offset + range.startOffset;
      }
      if (textNode === range.endContainer) {
        endOffset = offset + range.endOffset;
      }

      offset += length;
    }

    // Measure against the chunk's real text: the DOM text also includes the
    // icon emoji appended to the paragraph.
    const paragraphId = parseInt(p.dataset.id, 10);
    const chunkText = state.chunks.find(c => c.id === paragraphId)?.text ?? p.textContent;

    if (startOffset === null) startOffset = 0;
    if (endOffset === null) endOffset = chunkText.length;
    startOffset = Math.min(startOffset, chunkText.length);
    endOffset = Math.min(endOffset, chunkText.length);
    if (endOffset <= startOffset) return; // the selection only touched an icon

    currentSelections.push({
      paragraphId,
      startOffset,
      endOffset,
      text: chunkText.slice(startOffset, endOffset)
    });
  });

  state.rephrase = state.rephrase || {};
  state.rephrase.selectedText = selectedText;
  state.rephrase.selectedParagraphIds = currentSelections.map(sel => sel.paragraphId);
  // The paragraphs array is what the worker's /rephrase route receives.
  state.rephrase.paragraphs = currentSelections.map(sel => sel.text);
}

///////////////////////////////////////////////////////////////////////////
//  Function: getCurrentSelections
//  Inputs: None
//  Outputs: The student's current selection (see currentSelections)
//  Summary: Lets other modules, e.g. lens.js's "Add selection", read it.
///////////////////////////////////////////////////////////////////////////
function getCurrentSelections() {
  return currentSelections;
}

// Forgets the selection (another document was opened, or it has been used).
function clearSelection() {
  currentSelections = [];
}

// A click on a lens-highlighted sentence shows why it matched.
document.getElementById("document-pane").addEventListener("click", handleDocumentPaneClick);

document.getElementById("document-pane").addEventListener("mouseup", () => {
  if (state.chunks.length === 0) return;
  captureSelection();
});

///////////////////////////////////////////////////////////////////////////
//  Function: captureLiveSelection
//  Inputs: None
//  Outputs: If text inside the document pane is selected right now, stores
//    it (see captureSelection). Otherwise leaves the stored selection alone.
//  Summary: Never clears. On iPadOS, tapping a sidebar button can collapse
//    the selection before the click lands, and clearing would make the
//    button do nothing.
///////////////////////////////////////////////////////////////////////////
function captureLiveSelection() {
  if (state.chunks.length === 0) return;

  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

  const pane = document.getElementById("document-pane");
  if (!pane.contains(sel.anchorNode) || !pane.contains(sel.focusNode)) return;

  captureSelection();
}

// Touch and keyboard selections never fire "mouseup", so these re-read the
// selection at every point where it might have changed or be about to be used:
//  - "selectionchange" fires whenever the selection moves, however it was
//    made, including while a touch handle is dragged to extend it. It fires
//    many times per drag, so it's debounced.
//  - Releasing a finger, pen, or mouse anywhere on the page. Dragging a
//    selection handle can end in a cancelled pointer instead of a normal
//    release, so both are listened for.
//  - Pressing anything in the sidebar (before the press can collapse the
//    selection), so Highlight, Add Note, Bookmark, Rephrase, and Add
//    selection always act on what is selected right now, even if an earlier
//    event was missed.
//  - A tap (touchend) in the pane clears or re-reads the selection after a
//    short delay, like mouseup does for a click.
let selectionChangeTimer = null;

document.addEventListener("selectionchange", () => {
  clearTimeout(selectionChangeTimer);
  selectionChangeTimer = setTimeout(captureLiveSelection, 100);
});

["pointerup", "pointercancel"].forEach(type => {
  document.addEventListener(type, () => setTimeout(captureLiveSelection, 150));
});

document.getElementById("tool-pane").addEventListener("pointerdown", captureLiveSelection, true);

document.getElementById("document-pane").addEventListener("touchend", () => {
  setTimeout(() => {
    if (state.chunks.length === 0) return;
    captureSelection();
  }, 300);
});

export { getCurrentSelections, clearSelection };
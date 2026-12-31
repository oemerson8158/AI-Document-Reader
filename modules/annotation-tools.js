///////////////////////////////////////////////////////////////////////////
// annotation-tools.js
//  The highlight, bookmark, and note buttons.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state } from "./state.js";
import { addAnnotation, createBookmark } from "./annotations.js";
import { normalizeHighlights, removeHighlightRange } from "./highlights.js";
import { renderDocument, renderBookmarkList, renderBookmarkIcons } from "./render.js";
import { getCurrentSelections, clearSelection } from "./selection.js";
import { alertDialog } from "./modal.js";

// What was selected when Add Note or Bookmark was pressed. Touching the
// document while typing (to scroll, say) can clear the live selection, so it
// isn't read again when Enter is pressed.
let noteTarget = null;
let bookmarkTarget = null;

// The first selected paragraph (notes and bookmarks attach to one), tied to
// the document it was made in.
function holdSelection() {
  const selection = getCurrentSelections()[0];
  return selection ? { selection, chunks: state.chunks } : null;
}

// The held selection, or null if a different copy of a document is open now.
// Asks the student to select again rather than throwing their text away.
function heldSelection(target) {
  const held = target && target.chunks === state.chunks ? target : holdSelection();
  if (!held) alertDialog("Select the text in the document again, then press Enter. What you typed is still there.");
  return held && held.selection;
}

document.getElementById("highlight-color").addEventListener("input", (e) => {
  state.highlightColor = e.target.value;
});

document.getElementById("btn-highlight").addEventListener("click", () => {
  if (getCurrentSelections().length === 0) return;

  getCurrentSelections().forEach(sel => {
    addAnnotation("highlight", sel, { color: state.highlightColor });
  });

  state.annotations = normalizeHighlights(state.annotations);
  renderDocument();
});

// Removes only the selected part of any highlight it overlaps: a highlight
// that extends past the selection is cut down, not deleted.
document.getElementById("btn-unhighlight").addEventListener("click", () => {
  if (getCurrentSelections().length === 0) return;

  getCurrentSelections().forEach(sel => {
    state.annotations = removeHighlightRange(state.annotations, sel);
  });
  renderDocument();
  window.getSelection().removeAllRanges();
  clearSelection();
});

document.getElementById("btn-bookmark").addEventListener("click", () => {
  if (getCurrentSelections().length === 0) {
    return;
  }

  // Only one of the bookmark and note inputs is open at a time.
  bookmarkTarget = holdSelection();
  delete document.getElementById("bookmark-input-container").dataset.editingId;
  document.getElementById("note-input-container").style.display = "none";
  document.getElementById("bookmark-input-container").style.display = "flex";
});

// Enter: creates a new bookmark, or saves an edit if editingId is set.
document.getElementById("bookmark-submit").addEventListener("click", () => {
  const container = document.getElementById("bookmark-input-container");
  const input = document.getElementById("bookmark-input");
  const name = input.value.trim();

  if (!name) {
    return;
  }

  if (container.dataset.editingId) {
    const bookmark = state.annotations.find(a => a.id === container.dataset.editingId);
    if (bookmark) {
      bookmark.name = name;
    }

    delete container.dataset.editingId;

    input.value = "";
    container.style.display = "none";

    renderBookmarkList();
    renderBookmarkIcons();
    return;
  }

  const selection = heldSelection(bookmarkTarget);
  if (!selection) return;

  createBookmark(name, selection);
  bookmarkTarget = null;

  input.value = "";
  container.style.display = "none";

  renderBookmarkList();
  renderBookmarkIcons();
});

document.getElementById("bookmark-cancel").addEventListener("click", () => {
  const container = document.getElementById("bookmark-input-container");
  const input = document.getElementById("bookmark-input");

  input.value = "";
  delete container.dataset.editingId;
  container.style.display = "none";
});

document.getElementById("bookmark-toggle").addEventListener("click", () => {
  const items = document.getElementById("bookmark-items");
  const toggle = document.getElementById("bookmark-toggle");

  if (items.style.display === "none") {
    items.style.display = "block";
    toggle.textContent = "Bookmarks ▲";
  } else {
    items.style.display = "none";
    toggle.textContent = "Bookmarks ▼";
  }
});

document.getElementById("bookmark-close").addEventListener("click", () => {
  document.getElementById("bookmark-popup").style.display = "none";
});

document.getElementById("bookmark-delete").addEventListener("click", () => {
  const popup = document.getElementById("bookmark-popup");

  state.annotations = state.annotations.filter(a => a.id !== popup.dataset.id);

  popup.style.display = "none";
  renderBookmarkList();
  renderBookmarkIcons();
});

document.getElementById("bookmark-edit").addEventListener("click", () => {
  const popup = document.getElementById("bookmark-popup");
  const id = popup.dataset.id;

  const bookmark = state.annotations.find(a => a.id === id);
  if (!bookmark) return;

  popup.style.display = "none";

  // Reuse the bookmark input box, pre-filled, in edit mode.
  const container = document.getElementById("bookmark-input-container");
  container.style.display = "flex";
  document.getElementById("bookmark-input").value = bookmark.name;
  container.dataset.editingId = id;
});

document.getElementById("btn-add-note").addEventListener("click", () => {
  if (getCurrentSelections().length === 0) {
    return;
  }

  noteTarget = holdSelection();

  // Only one of the bookmark and note inputs is open at a time.
  document.getElementById("bookmark-input-container").style.display = "none";

  delete document.getElementById("note-input-container").dataset.editingId;
  document.getElementById("note-input-container").style.display = "flex";
  document.getElementById("note-input").value = "";
});

// Enter: creates a new note, or saves an edit if editingId is set.
document.getElementById("note-submit").addEventListener("click", () => {
  const container = document.getElementById("note-input-container");
  const noteText = document.getElementById("note-input").value.trim();
  if (!noteText) {
    return;
  }

  if (container.dataset.editingId) {
    const note = state.annotations.find(a => a.id === container.dataset.editingId);
    if (note) note.noteText = noteText;
    delete container.dataset.editingId;
  } else {
    const selection = heldSelection(noteTarget);
    if (!selection) return;
    addAnnotation("note", selection, { noteText });
    noteTarget = null;
  }

  container.style.display = "none";
  renderDocument();
});

document.getElementById("note-cancel").addEventListener("click", () => {
  const container = document.getElementById("note-input-container");
  document.getElementById("note-input").value = "";
  delete container.dataset.editingId;
  container.style.display = "none";
});

document.getElementById("note-edit").addEventListener("click", () => {
  const popup = document.getElementById("note-popup");
  const note = state.annotations.find(a => a.id === popup.dataset.noteId);
  if (!note) return;

  const container = document.getElementById("note-input-container");
  container.dataset.editingId = note.id;
  container.style.display = "flex";
  document.getElementById("note-input").value = note.noteText;

  popup.style.display = "none";
});

document.getElementById("note-delete").addEventListener("click", () => {
  const popup = document.getElementById("note-popup");

  state.annotations = state.annotations.filter(a => a.id !== popup.dataset.noteId);

  popup.style.display = "none";
  renderDocument();
});

document.getElementById("note-close").addEventListener("click", () => {
  document.getElementById("note-popup").style.display = "none";
});
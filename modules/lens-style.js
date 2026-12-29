///////////////////////////////////////////////////////////////////////////
// home.js
//  The home screen: the list of documents and each row's menu.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state, on, EVENTS } from "./state.js";
import { h } from "./dom.js";
import { alertDialog, confirmDialog } from "./modal.js";
import { showScreen } from "./router.js";
import { createDocumentRecord, renameDocumentRecord, deleteDocumentRecord, listUserDocuments } from "./firebase.js";
import { sanitizeDocumentData } from "./sanitize.js";
import { backupKeyFor } from "./autosave.js";
import { openSendCopyDialog } from "./share.js";
import { openDocument } from "./saving.js";

// The floating Rename / Delete menu on a document row, if open.
let docMenuEl = null;

///////////////////////////////////////////////////////////////////////////
//  Function: formatRelativeTime
//  Inputs: timestamp (a Firestore Timestamp)
//  Outputs: Text like "5 minutes ago"; a date after 30 days; "" if missing
///////////////////////////////////////////////////////////////////////////
function formatRelativeTime(timestamp) {
  if (!timestamp || typeof timestamp.toDate !== "function") return "";
  const date = timestamp.toDate();
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.round(diffMs / 60000);
  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins} minute${diffMins === 1 ? "" : "s"} ago`;
  const diffHours = Math.round(diffMins / 60);
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays < 30) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
  return date.toLocaleDateString();
}

///////////////////////////////////////////////////////////////////////////
//  Function: closeDocMenu
//  Inputs: None
//  Outputs: Removes the document menu if open
///////////////////////////////////////////////////////////////////////////
function closeDocMenu() {
  if (docMenuEl) {
    docMenuEl.remove();
    docMenuEl = null;
  }
}

document.addEventListener("click", closeDocMenu);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDocMenu(); });
window.addEventListener("resize", closeDocMenu);
window.addEventListener("scroll", closeDocMenu, true);

///////////////////////////////////////////////////////////////////////////
//  Function: openDocMenu
//  Inputs: anchor (the three-dots button), docRecord, itemEl (the row),
//    titleEl (the row's title element)
//  Outputs: Shows a menu with Rename, Make a copy, Send a copy, and Delete
//    under the button, or above it if there's no room below
///////////////////////////////////////////////////////////////////////////
function openDocMenu(anchor, docRecord, itemEl, titleEl) {
  closeDocMenu();

  const menu = document.createElement("div");
  menu.id = "home-doc-menu";
  menu.setAttribute("role", "menu");

  const addEntry = (label, className, onClick) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    btn.className = "home-doc-menu-item" + (className ? ` ${className}` : "");
    btn.textContent = label;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeDocMenu();
      onClick();
    });
    menu.appendChild(btn);
    return btn;
  };

  const renameEntry = addEntry("Rename", "", () => startRenameDocument(docRecord, titleEl));
  addEntry("Make a copy", "", () => makeCopyOfDocument(docRecord));
  addEntry("Send a copy", "", () => openSendCopyDialog(docRecord));
  addEntry("Delete", "home-doc-menu-danger", () => deleteDocument(docRecord, itemEl));

  document.body.appendChild(menu);
  docMenuEl = menu;

  const rect = anchor.getBoundingClientRect();
  menu.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
  let top = rect.bottom + 4;
  if (top + menu.offsetHeight > window.innerHeight - 8) top = rect.top - menu.offsetHeight - 4;
  menu.style.top = `${Math.max(8, top)}px`;

  renameEntry.focus();
}

///////////////////////////////////////////////////////////////////////////
//  Function: startRenameDocument
//  Inputs: docRecord, titleEl (the row's title element)
//  Outputs: Replaces the title with a text box; Enter or clicking away
//    saves the new name, Escape cancels
//  Summary: Reverts the title if saving to Firestore fails.
///////////////////////////////////////////////////////////////////////////
function startRenameDocument(docRecord, titleEl) {
  const originalTitle = docRecord.title || "Untitled document";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "home-doc-rename-input";
  input.value = originalTitle;
  input.maxLength = 120;
  input.setAttribute("aria-label", "Document name");
  // Clicking inside the box mustn't open the document.
  input.addEventListener("click", (e) => e.stopPropagation());

  titleEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;

    const newTitle = input.value.trim();
    if (!save || !newTitle || newTitle === originalTitle) {
      input.replaceWith(titleEl);
      return;
    }

    titleEl.textContent = newTitle;
    input.replaceWith(titleEl);

    try {
      await renameDocumentRecord(docRecord.id, newTitle);
      docRecord.title = newTitle;
    } catch (err) {
      console.error("HOME: failed to rename document:", err);
      titleEl.textContent = originalTitle;
      alertDialog("Couldn't rename that document. Try again in a moment.");
    }
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
}

///////////////////////////////////////////////////////////////////////////
//  Function: deleteDocument
//  Inputs: docRecord, itemEl (the row)
//  Outputs: After confirmation, deletes the document and removes its row
///////////////////////////////////////////////////////////////////////////
async function deleteDocument(docRecord, itemEl) {
  const name = docRecord.title || "Untitled document";
  const confirmed = await confirmDialog({
    title: "Delete document",
    message: `Delete "${name}"? This can't be undone.`,
    confirmLabel: "Delete",
    danger: true
  });
  if (!confirmed) return;

  try {
    await deleteDocumentRecord(docRecord.id);
  } catch (err) {
    console.error("HOME: failed to delete document:", err);
    alertDialog("Couldn't delete that document. Try again in a moment.");
    return;
  }

  localStorage.removeItem(backupKeyFor(state.currentUser.uid, docRecord.id));
  itemEl.remove();
  if (state.currentDocId === docRecord.id) state.currentDocId = null;

  const listEl = document.getElementById("home-document-list");
  if (listEl.children.length === 0) {
    listEl.replaceChildren(h("p", { class: "tool-hint", text: 'You don\'t have any documents yet — click "+ New Document" to get started.' }));
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: makeCopyOfDocument
//  Inputs: docRecord (a document from the home list)
//  Outputs: Creates a new document in the student's own account, titled
//    "Copy of <title>", and refreshes the home list
//  Summary: Copies the last saved version, with everything in it: text,
//    highlights, notes, bookmarks, lenses, provocations with their answers,
//    and the annotations summary. The saved data is validated on the way
//    through (see sanitizeDocumentData).
///////////////////////////////////////////////////////////////////////////
async function makeCopyOfDocument(docRecord) {
  const name = docRecord.title || "Untitled document";
  const clean = sanitizeDocumentData(docRecord);

  try {
    await createDocumentRecord(state.currentUser.uid, {
      title: `Copy of ${name}`.slice(0, 120),
      purpose: clean.purpose,
      analysisType: clean.analysisType,
      highlightColor: clean.highlightColor,
      chunks: clean.chunks,
      annotations: clean.annotations,
      annotationsSummary: clean.annotationsSummary,
      provocations: clean.provocations,
      lenses: clean.lenses
    });
  } catch (err) {
    console.error("HOME: failed to copy document:", err);
    alertDialog("Couldn't make a copy of that document. Try again in a moment.");
    return;
  }

  loadHomeScreen();
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadHomeScreen
//  Inputs: None
//  Outputs: Fills #home-document-list with the user's documents, most
//    recently edited first
///////////////////////////////////////////////////////////////////////////
async function loadHomeScreen() {
  const listEl = document.getElementById("home-document-list");
  listEl.replaceChildren(h("p", { class: "tool-hint", text: "Loading your documents..." }));

  let docs;
  try {
    docs = await listUserDocuments(state.currentUser.uid);
  } catch (err) {
    console.error("HOME: failed to load documents:", err);
    listEl.replaceChildren(h("p", { style: "color:#b00;", text: "Couldn't load your documents right now. Try refreshing." }));
    return;
  }

  if (docs.length === 0) {
    listEl.replaceChildren(h("p", { class: "tool-hint", text: 'You don\'t have any documents yet — click "+ New Document" to get started.' }));
    return;
  }

  listEl.replaceChildren();
  docs.forEach(docRecord => {
    const item = document.createElement("div");
    item.className = "home-doc-item";

    const left = document.createElement("div");
    const title = document.createElement("p");
    title.className = "home-doc-title";
    title.textContent = docRecord.title || "Untitled document";

    const meta = document.createElement("p");
    meta.className = "home-doc-meta";
    const purposeLabel = docRecord.purpose === "memorize" ? "Memorize" : "Analysis";
    const relTime = formatRelativeTime(docRecord.updatedAt);
    meta.textContent = relTime ? `${purposeLabel} · Edited ${relTime}` : purposeLabel;

    left.appendChild(title);
    left.appendChild(meta);
    item.appendChild(left);

    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.className = "home-doc-menu-btn";
    menuBtn.textContent = "\u22EE"; // vertical three dots
    menuBtn.title = "More actions";
    menuBtn.setAttribute("aria-label", `Actions for ${docRecord.title || "Untitled document"}`);
    menuBtn.setAttribute("aria-haspopup", "menu");
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation(); // don't open the document
      openDocMenu(menuBtn, docRecord, item, title);
    });
    item.appendChild(menuBtn);

    item.addEventListener("click", () => openDocument(docRecord.id));

    listEl.appendChild(item);
  });
}

on(EVENTS.HOME_REQUESTED, () => {
  if (!state.currentUser) return;
  showScreen("home");
  loadHomeScreen();
});

export { loadHomeScreen };
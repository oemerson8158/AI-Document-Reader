///////////////////////////////////////////////////////////////////////////
// saving.js
//  Opening, creating, and saving documents: connects autosave.js to Firestore
//  and the reader screen.
//  
//  Changes are found by comparing snapshots once a second, so no feature has
//  to remember to report that it changed something.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state, on, emit, EVENTS } from "./state.js";
import { h } from "./dom.js";
import { openModal, closeModal, alertDialog } from "./modal.js";
import { getDocumentRecord, createDocumentRecord, saveDocumentWithRevision } from "./firebase.js";
import { createAutosave, readBackup, backupDiffers, backupKeyFor } from "./autosave.js";
import { sanitizeDocumentData } from "./sanitize.js";
import { deriveTitleFromText } from "./text.js";
import { loadDocument, showDocument, enterReader, closeReader } from "./reader.js";
import { isWithinLengthLimit } from "./upload.js";

const CHECK_MS = 1000;

let session = null;  // { autosave, docId, revision, lastSeen, timer } for the open document
let openToken = 0;   // goes up on each open, so a slow one can't overwrite a newer one

///////////////////////////////////////////////////////////////////////////
//  Function: getSaveablePayload
//  Inputs: None
//  Outputs: The fields of the open document that are saved. The title isn't
//    one: it is only changed from Home, and saving it from here would undo a
//    rename made in another tab.
///////////////////////////////////////////////////////////////////////////
function getSaveablePayload() {
  return {
    purpose: state.purpose,
    analysisType: state.analysisType,
    highlightColor: state.highlightColor,
    chunks: state.chunks,
    annotations: state.annotations,
    annotationsSummary: state.annotationsSummary,
    provocations: state.provocations,
    lenses: state.lenses
  };
}

// For spotting changes. Picking a highlight color alone isn't one.
function snapshot() {
  const { highlightColor, ...rest } = getSaveablePayload();
  return JSON.stringify(rest);
}

// Tells autosave if the document changed since the last look.
function checkForChanges() {
  if (!session) return;
  const now = snapshot();
  if (now === session.lastSeen) return;
  session.lastSeen = now;
  session.autosave.markDirty();
}

function renderStatus({ state: status, text, detail }) {
  const el = document.getElementById("save-status");
  el.textContent = detail ? `${text}. ${detail}` : text;
  el.style.color = status === "error" || status === "conflict" ? "#b00" : "";
}

///////////////////////////////////////////////////////////////////////////
//  Function: askChoice
//  Inputs: title, message, choices ([{ label, className, value }])
//  Outputs: Promise of the chosen value, or null if the dialog was dismissed
///////////////////////////////////////////////////////////////////////////
function askChoice(title, message, choices) {
  return new Promise(resolve => {
    let chosen = null;
    openModal(title, h("p", { class: "modal-text", text: message }),
      choices.map(c => ({
        label: c.label,
        className: c.className,
        onClick: () => { chosen = c.value; closeModal(); }
      })),
      () => resolve(chosen));
  });
}

function askConflict() {
  return askChoice(
    "Changed somewhere else",
    "This document was changed on another device or browser tab. Keep mine replaces that version with what is on this screen. Load theirs replaces this screen with it, and your changes here are lost. Save a copy keeps both.",
    [
      { label: "Load theirs", className: "btn-secondary", value: "theirs" },
      { label: "Save a copy", className: "btn-secondary", value: "copy" },
      { label: "Keep mine", className: "btn-primary", value: "mine" }
    ]
  );
}

function endSession() {
  if (!session) return;
  clearInterval(session.timer);
  checkForChanges();           // so a change in the last second is backed up
  session.autosave.dispose();  // keeps a local backup of anything unsaved
  session = null;
}

///////////////////////////////////////////////////////////////////////////
//  Function: startSession
//  Inputs: uid, docId, revision (of the copy now on screen)
//  Outputs: Starts autosave for the document in the reader
///////////////////////////////////////////////////////////////////////////
function startSession(uid, docId, revision) {
  const own = { docId, revision, lastSeen: snapshot(), timer: null, autosave: null };

  own.autosave = createAutosave({
    docId,
    collect: getSaveablePayload,
    getRevision: () => own.revision,
    setRevision: n => { own.revision = n; },
    save: saveDocumentWithRevision,
    resolveConflict: askConflict,
    applyTheirs: async () => {
      const fresh = await getDocumentRecord(docId);
      if (!fresh) throw new Error("The document is gone.");
      if (session !== own) return;
      showDocument(docId, sanitizeDocumentData(fresh));
      own.revision = fresh.revision ?? 0;
      own.lastSeen = snapshot();
    },
    saveCopy: async data => {
      const title = `Copy of ${state.documentTitle}`.slice(0, 120);
      await createDocumentRecord(uid, { ...data, title });
      alertDialog(`Your version was saved as "${title}". You'll find it under Your Documents.`, "Copy saved");
    },
    onStatus: renderStatus,
    onSizeWarning: () => alertDialog("This document is getting close to the size limit for saving. Removing old lenses or notes will help."),
    backupKey: backupKeyFor(uid, docId)
  });

  own.timer = setInterval(checkForChanges, CHECK_MS);
  session = own;
}

///////////////////////////////////////////////////////////////////////////
//  Function: openDocument
//  Inputs: docId
//  Outputs: Reads the saved record, offers back any unsaved changes kept on
//    this device, shows the reader, and starts autosave
//  Summary: Everything is validated first (see sanitize.js), since a
//    document added from a share link was written by someone else, and the
//    local backup is only as trustworthy as the browser's storage.
///////////////////////////////////////////////////////////////////////////
async function openDocument(docId) {
  const token = ++openToken;
  const user = state.currentUser;
  const stale = () => token !== openToken || state.currentUser !== user;

  let record;
  try {
    record = await getDocumentRecord(docId);
  } catch (err) {
    console.error("OPEN DOCUMENT: failed to load:", err);
    alertDialog("Couldn't open that document. Try again in a moment.");
    return;
  }
  if (stale()) return;

  if (!record) {
    alertDialog("That document couldn't be found — it may have been deleted.");
    return;
  }

  let clean = sanitizeDocumentData(record);
  let revision = record.revision ?? 0;
  let restored = false;

  const key = backupKeyFor(user.uid, docId);
  const backup = readBackup(localStorage, key);
  if (backup) {
    const mine = sanitizeDocumentData({ ...backup.data, title: clean.title });
    if (backupDiffers({ data: mine }, clean)) {
      const choice = await askChoice(
        "Unsaved changes found",
        "This device has changes to this document that were never saved. Restore them?",
        [
          { label: "Discard them", className: "btn-secondary", value: "discard" },
          { label: "Restore", className: "btn-primary", value: "restore" }
        ]
      );
      // Dismissed: leave the backup alone and don't open.
      if (stale() || !choice) return;
      if (choice === "restore") {
        clean = mine;
        // The revision the changes were made on, so a newer saved copy is
        // reported as a conflict instead of being overwritten.
        revision = Number.isInteger(backup.baseRevision) ? backup.baseRevision : revision;
        restored = true;
      }
    }
    if (!restored) localStorage.removeItem(key);
  }

  endSession();
  showDocument(docId, clean);
  document.getElementById("save-status").textContent = "";
  startSession(user.uid, docId, revision);

  if (restored) {
    session.lastSeen = "";
    checkForChanges();
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: createDocumentAndEnterReader
//  Inputs: text, purpose, analysisType
//  Outputs: Loads the document into state, creates its Firestore record,
//    and shows the reader
//  Summary: Shared by the paste-text and file-upload paths. Text over the
//    length limit is rejected first, before anything is created. If the
//    record can't be created, the student can still read, but nothing is
//    saved.
///////////////////////////////////////////////////////////////////////////
async function createDocumentAndEnterReader(text, purpose, analysisType) {
  if (!isWithinLengthLimit(text)) return;

  endSession();
  loadDocument(text, purpose, analysisType);
  state.documentTitle = deriveTitleFromText(text);

  const user = state.currentUser;
  let failed = false;
  try {
    state.currentDocId = await createDocumentRecord(user.uid, {
      title: state.documentTitle,
      ...getSaveablePayload()
    });
  } catch (err) {
    console.error("NEW DOCUMENT: failed to create Firestore record:", err);
    failed = true;
  }
  if (state.currentUser !== user) return; // signed out while it was being created

  enterReader();
  document.getElementById("save-status").textContent = "";

  if (failed) {
    alertDialog("Couldn't save this as a new document. You can still read it, but your work on it won't be saved.");
  } else {
    startSession(user.uid, state.currentDocId, 0);
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: leaveReader
//  Inputs: None
//  Outputs: Saves, then goes Home. If the save fails, asks first; the changes
//    stay on this device and are offered when the document is reopened.
///////////////////////////////////////////////////////////////////////////
async function leaveReader() {
  const own = session;
  if (own) {
    checkForChanges();
    if (own.autosave.isDirty()) {
      const saved = await own.autosave.saveNow();
      if (session !== own) return;
      if (!saved && own.autosave.isDirty()) {
        const choice = await askChoice(
          "Not saved yet",
          "Your latest changes couldn't be saved. If you leave, they stay on this device and you'll be offered them when you open this document again.",
          [
            { label: "Keep editing", className: "btn-secondary", value: "stay" },
            { label: "Leave", className: "btn-primary", value: "leave" }
          ]
        );
        if (choice !== "leave" || session !== own) return;
      }
    }
  }
  closeReader();
  emit(EVENTS.HOME_REQUESTED);
}

on(EVENTS.READER_CLOSED, () => {
  openToken++;
  closeModal();
  endSession();
});

document.getElementById("save-document").addEventListener("click", () => {
  if (!session) return;
  checkForChanges();
  session.autosave.saveNow({ reason: "manual" });
});

document.getElementById("back-to-documents").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  try {
    await leaveReader();
  } finally {
    button.disabled = false;
  }
});

// Registered before any autosave's own listeners, so a change made in the last
// second is noticed before autosave saves on the way out.
document.addEventListener("visibilitychange", checkForChanges);
window.addEventListener("pagehide", checkForChanges);

window.addEventListener("beforeunload", (e) => {
  checkForChanges();
  if (session && session.autosave.isDirty()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

export { openDocument, createDocumentAndEnterReader };
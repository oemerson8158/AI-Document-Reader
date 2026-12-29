///////////////////////////////////////////////////////////////////////////
// share.js
//  "Send a copy": share links, and adding a document someone shared.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state, emit, EVENTS } from "./state.js";
import { openModal, closeModal, alertDialog } from "./modal.js";
import { createDocumentRecord, createShareRecord, getShareRecord, SHARE_LIFETIME_DAYS } from "./firebase.js";
import { sanitizeDocumentData } from "./sanitize.js";
import { copyTextToClipboard } from "./annotations.js";

// Share id from the URL the app was opened with; handled once signed in.
let pendingShareId = new URLSearchParams(window.location.search).get("share");

///////////////////////////////////////////////////////////////////////////
//  Function: buildShareUrl
//  Inputs: shareId
//  Outputs: A link to this app carrying the share id
///////////////////////////////////////////////////////////////////////////
function buildShareUrl(shareId) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("share", shareId);
  return url.toString();
}

///////////////////////////////////////////////////////////////////////////
//  Function: openLinkDialog
//  Inputs: url (the share link)
//  Outputs: Shows the finished link with a Copy button
///////////////////////////////////////////////////////////////////////////
function openLinkDialog(url) {
  const content = document.createElement("div");

  const text = document.createElement("p");
  text.className = "modal-text";
  text.textContent = `Send this link to the person you want to share with. They'll need to sign in to add their copy. Anyone who has the link can add a copy, and it stops working after ${SHARE_LIFETIME_DAYS} days.`;

  const row = document.createElement("div");
  row.className = "modal-link-row";

  const input = document.createElement("input");
  input.type = "text";
  input.readOnly = true;
  input.value = url;
  input.className = "modal-link-input";
  input.setAttribute("aria-label", "Share link");
  input.addEventListener("focus", () => input.select());

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "btn-secondary modal-copy-btn";
  copyBtn.textContent = "Copy";

  let resetTimer = null;
  copyBtn.addEventListener("click", async () => {
    const ok = await copyTextToClipboard(url);
    copyBtn.textContent = ok ? "Copied!" : "Couldn't copy";
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { copyBtn.textContent = "Copy"; }, 2000);
  });

  row.append(input, copyBtn);
  content.append(text, row);

  openModal("Link ready", content, [
    { label: "Done", className: "btn-primary", onClick: closeModal }
  ]);
}

///////////////////////////////////////////////////////////////////////////
//  Function: openSendCopyDialog
//  Inputs: docRecord (a document from the home list)
//  Outputs: Shows the Send a copy dialog; "Create link" saves a snapshot of
//    the document's last saved version and shows its link
//  Summary: The snapshot includes everything saved with the document,
//    including the sender's notes and provocation answers, and the dialog
//    says so.
///////////////////////////////////////////////////////////////////////////
function openSendCopyDialog(docRecord) {
  const name = docRecord.title || "Untitled document";

  const content = document.createElement("div");

  const intro = document.createElement("p");
  intro.className = "modal-text";
  intro.textContent = `Create a link that lets someone add their own copy of "${name}" to their documents. The copy includes everything in the last saved version: the text, your highlights, notes, bookmarks, lenses, provocations, and your answers to them. Your own document isn't changed. Anyone who has the link can add a copy, so only send it to people you trust.`;

  const error = document.createElement("p");
  error.className = "modal-error";

  content.append(intro, error);

  openModal("Send a copy", content, [
    { label: "Cancel", className: "btn-secondary", onClick: closeModal },
    {
      label: "Create link",
      className: "btn-primary",
      onClick: async (btn) => {
        btn.disabled = true;
        btn.textContent = "Creating...";
        error.textContent = "";

        try {
          const shareId = await createShareRecord(state.currentUser.uid, {
            title: name,
            purpose: docRecord.purpose || "analysis",
            analysisType: docRecord.analysisType || "literary",
            highlightColor: docRecord.highlightColor || "#ffff00",
            chunks: docRecord.chunks || [],
            annotations: docRecord.annotations || [],
            annotationsSummary: docRecord.annotationsSummary || null,
            provocations: docRecord.provocations || [],
            lenses: docRecord.lenses || []
          });
          openLinkDialog(buildShareUrl(shareId));
        } catch (err) {
          console.error("SHARE: failed to create share:", err);
          error.textContent = "Couldn't create the link. Try again in a moment.";
          btn.disabled = false;
          btn.textContent = "Create link";
        }
      }
    }
  ]);
}

///////////////////////////////////////////////////////////////////////////
//  Function: handleIncomingShare
//  Inputs: None (reads pendingShareId)
//  Outputs: Looks up the shared document and asks the recipient whether to
//    add a copy; "Add to my documents" creates it under their account and
//    refreshes the home list
//  Summary: The share id is removed from the address bar first, so a page
//    refresh doesn't prompt again. A missing or expired share is refused by
//    the security rules and reported as an invalid or expired link. A share
//    was written by someone else, so it is validated (see
//    sanitizeDocumentData) before anything is shown or stored.
///////////////////////////////////////////////////////////////////////////
async function handleIncomingShare() {
  const shareId = pendingShareId;
  pendingShareId = null;
  document.getElementById("auth-share-note").style.display = "none";

  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("share");
  window.history.replaceState({}, "", cleanUrl.toString());

  let rawShare;
  try {
    rawShare = await getShareRecord(shareId);
  } catch (err) {
    console.error("SHARE: failed to open shared document:", err);
    alertDialog(err && err.code === "permission-denied"
      ? "This link is invalid or has expired. Ask the sender for a new one."
      : "Couldn't open that shared document. Check your connection and try the link again.");
    return;
  }

  if (!rawShare) {
    alertDialog("This link is invalid or has expired. Ask the sender for a new one.");
    return;
  }

  const share = sanitizeDocumentData(rawShare);
  if (share.chunks.length === 0) {
    alertDialog("This shared document couldn't be read. Ask the sender for a new link.");
    return;
  }

  const wordCount = share.chunks.reduce(
    (n, c) => n + c.text.split(/\s+/).filter(Boolean).length,
    0
  );
  const purposeLabel = share.purpose === "memorize" ? "Memorize" : "Analysis";
  const hasExtras =
    share.annotations.length > 0 ||
    share.lenses.length > 0 ||
    share.provocations.length > 0;

  const content = document.createElement("div");

  const text = document.createElement("p");
  text.className = "modal-text";
  text.textContent = `"${share.title}" (${purposeLabel}, about ${wordCount.toLocaleString()} words) was shared with you. Add a copy to your documents?` +
    (hasExtras ? " It includes the sender's highlights, notes, bookmarks, lenses, and provocations with their answers." : "");

  const error = document.createElement("p");
  error.className = "modal-error";

  content.append(text, error);

  openModal("Add a shared document", content, [
    { label: "Not now", className: "btn-secondary", onClick: closeModal },
    {
      label: "Add to my documents",
      className: "btn-primary",
      onClick: async (btn) => {
        btn.disabled = true;
        btn.textContent = "Adding...";
        error.textContent = "";

        try {
          await createDocumentRecord(state.currentUser.uid, {
            title: share.title,
            purpose: share.purpose,
            analysisType: share.analysisType,
            highlightColor: share.highlightColor,
            chunks: share.chunks,
            annotations: share.annotations,
            annotationsSummary: share.annotationsSummary,
            provocations: share.provocations,
            lenses: share.lenses
          });
          closeModal();
          emit(EVENTS.HOME_REQUESTED);
        } catch (err) {
          console.error("SHARE: failed to add shared document:", err);
          error.textContent = "Couldn't add that document. Try again in a moment.";
          btn.disabled = false;
          btn.textContent = "Add to my documents";
        }
      }
    }
  ]);
}

// true if the app was opened from a share link that hasn't been handled yet.
function hasPendingShare() {
  return !!pendingShareId;
}

export { openSendCopyDialog, handleIncomingShare, hasPendingShare };
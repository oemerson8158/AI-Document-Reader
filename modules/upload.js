///////////////////////////////////////////////////////////////////////////
// upload.js
//  The new-document screen: pasting text or choosing a file.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { showScreen } from "./router.js";
import { alertDialog } from "./modal.js";
import { extractTextFromPdf, extractTextFromDocx } from "./extract.js";
import { createDocumentAndEnterReader } from "./saving.js";

///////////////////////////////////////////////////////////////////////////
//  Function: syncAnalysisTypeVisibility
//  Inputs: None
//  Outputs: Shows the "Analysis Focus" dropdown only when the purpose is
//    Analysis
///////////////////////////////////////////////////////////////////////////
function syncAnalysisTypeVisibility() {
  const purposeSelect = document.getElementById("purpose-select");
  const container = document.getElementById("analysis-type-container");
  if (!purposeSelect || !container) return;
  container.style.display = purposeSelect.value === "analysis" ? "block" : "none";
}

document.getElementById("purpose-select").addEventListener("change", syncAnalysisTypeVisibility);

// Limits on new documents. Long readings take a long time on the free AI tier
// (see worker-sections.js), and a document must fit in one Firestore record.
// File size limits are only a safety net; the real gate is the character
// limit, applied to the text extracted from a file.
const MAX_DOCUMENT_CHARS = 60000;
const MAX_FILE_BYTES = {
  txt: 1 * 1024 * 1024,
  pdf: 10 * 1024 * 1024,
  docx: 10 * 1024 * 1024
};

///////////////////////////////////////////////////////////////////////////
//  Function: approxWords
//  Inputs: chars
//  Outputs: Rough word count (about 6 characters per word), rounded to 100
///////////////////////////////////////////////////////////////////////////
function approxWords(chars) {
  return Math.round(chars / 6 / 100) * 100;
}

///////////////////////////////////////////////////////////////////////////
//  Function: updateCharCount
//  Inputs: None
//  Outputs: Updates the live "N / 60,000 characters" counter under the paste
//    box, turning it red when over the limit
///////////////////////////////////////////////////////////////////////////
function updateCharCount() {
  const countEl = document.getElementById("char-count");
  const length = document.getElementById("document-input").value.trim().length;
  countEl.textContent = `${length.toLocaleString()} / ${MAX_DOCUMENT_CHARS.toLocaleString()} characters`;
  countEl.classList.toggle("char-count-over", length > MAX_DOCUMENT_CHARS);
}

document.getElementById("document-input").addEventListener("input", updateCharCount);

///////////////////////////////////////////////////////////////////////////
//  Function: isWithinLengthLimit
//  Inputs: text (a new document's text)
//  Outputs: true if it fits; otherwise shows a popup and returns false
///////////////////////////////////////////////////////////////////////////
function isWithinLengthLimit(text) {
  const length = text.trim().length;
  if (length <= MAX_DOCUMENT_CHARS) return true;

  alertDialog(
    `This document is about ${approxWords(length).toLocaleString()} words ` +
    `(${length.toLocaleString()} characters), which is over the limit of about ` +
    `${approxWords(MAX_DOCUMENT_CHARS).toLocaleString()} words ` +
    `(${MAX_DOCUMENT_CHARS.toLocaleString()} characters). Try a shorter document, ` +
    `or paste in just the section you want to work with.`
  );
  return false;
}

document.getElementById("home-new-document").addEventListener("click", () => {
  document.getElementById("document-input").value = "";
  updateCharCount();
  document.getElementById("file-input").value = "";
  document.getElementById("file-upload-status").textContent = "";
  showScreen("upload");
});

document.getElementById("file-input").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;

  const statusEl = document.getElementById("file-upload-status");
  const extension = file.name.split(".").pop().toLowerCase();

  const maxBytes = MAX_FILE_BYTES[extension];
  if (maxBytes && file.size > maxBytes) {
    const toMb = bytes => (bytes / (1024 * 1024)).toFixed(1);
    statusEl.textContent = "";
    event.target.value = ""; // so the same file can be chosen again later
    alertDialog(`That file is ${toMb(file.size)} MB, which is over the ${toMb(maxBytes)} MB limit for .${extension} files. Try a smaller file, or paste in just the section you want to work with.`);
    return;
  }

  statusEl.textContent = extension === "pdf" || extension === "docx"
    ? "Reading file..."
    : "";

  let text;
  try {
    if (extension === "txt") {
      text = await file.text();
    } else if (extension === "pdf") {
      const arrayBuffer = await file.arrayBuffer();
      text = await extractTextFromPdf(arrayBuffer);
    } else if (extension === "docx") {
      const arrayBuffer = await file.arrayBuffer();
      text = await extractTextFromDocx(arrayBuffer);
    } else {
      statusEl.textContent = "";
      alertDialog("Unsupported file type. Please upload a .txt, .pdf, or .docx file.");
      return;
    }
  } catch (err) {
    console.error("FILE UPLOAD: failed to extract text:", err);
    statusEl.textContent = "";
    alertDialog("Couldn't read that file. Make sure it's a valid .txt, .pdf, or .docx file — scanned/image-only PDFs aren't supported since they have no embedded text.");
    return;
  }

  statusEl.textContent = "";

  const purpose = document.getElementById("purpose-select").value;
  const analysisType = document.getElementById("analysis-type-select").value;

  // Also catches scanned PDFs, which have no extractable text.
  if (!text || !text.trim()) {
    alertDialog("No readable text was found in that file. If it's a scanned or image-only PDF, this tool can't extract text from it — try pasting the text directly instead.");
    return;
  }

  await createDocumentAndEnterReader(text, purpose, analysisType);
});

document.getElementById("start-reading").addEventListener("click", async () => {
  const text = document.getElementById("document-input").value;
  const purpose = document.getElementById("purpose-select").value;
  const analysisType = document.getElementById("analysis-type-select").value;

  if (!text.trim()) {
    alertDialog("Please paste text or upload a .txt file before continuing.");
    return;
  }

  await createDocumentAndEnterReader(text, purpose, analysisType);
});

export { syncAnalysisTypeVisibility, updateCharCount, isWithinLengthLimit };
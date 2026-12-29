///////////////////////////////////////////////////////////////////////////
// reader.js
//  The reader screen: loading a document into it, the sidebar tabs, and closing it.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state, emit, EVENTS } from "./state.js";
import { showScreen } from "./router.js";
import { h } from "./dom.js";
import { splitIntoParagraphs } from "./text.js";
import { normalizeHighlights } from "./highlights.js";
import { initRephraseUI } from "./rephrase.js";
import { initLensUI, normalizeLens } from "./lens.js";
import { loadProvocationsUI } from "./provocations.js";
import { loadAnnotationsUI } from "./annotations.js";
import { setHelpTab, hideHelp } from "./help.js";
import { renderDocument, renderBookmarkList } from "./render.js";
import { clearSelection } from "./selection.js";

///////////////////////////////////////////////////////////////////////////
//  Function: setupTabs
//  Inputs: None
//  Outputs: Wires up tab switching in the sidebar
//  Summary: Highlights the clicked tab, points the "?" button at its
//    tutorial, and loads that tab's UI. The annotation tools show only on
//    the Annotations tab. Called once at startup, since the tab buttons are
//    static HTML.
///////////////////////////////////////////////////////////////////////////
function setupTabs() {
  const tabs = document.querySelectorAll("#tool-tabs button");
  const content = document.getElementById("tool-content");
  const annotationTools = document.getElementById("annotation-tools");

  tabs.forEach(tab => {
    tab.addEventListener("click", () => {
      tabs.forEach(t => t.classList.remove("active"));
      tab.classList.add("active");

      setHelpTab(tab.dataset.tab);

      content.innerHTML = "";

      if (tab.dataset.tab === "annotations") {
        annotationTools.style.display = "block";
        loadAnnotationsUI();
      } else {
        annotationTools.style.display = "none";
      }

      if (tab.dataset.tab === "rephrase") {
        loadRephraseUI();
        return;
      }

      if (tab.dataset.tab === "lenses") {
        loadLensesUI();
        return;
      }

      if (tab.dataset.tab === "provocations") {
        loadProvocationsUI();
        return;
      }
    });
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadRephraseUI
//  Inputs: None
//  Outputs: Injects the Rephrase tab into #tool-content and wires it to
//    initRephraseUI
//  Summary: The "Include an example" checkbox appears only in Memorize mode.
///////////////////////////////////////////////////////////////////////////
function loadRephraseUI() {
  const content = document.getElementById("tool-content");

  const levels = [
    [200, "200L (K)"],
    [400, "400L (1st Grade)"],
    [550, "550L (2nd Grade)"],
    [670, "670L (3rd Grade)"],
    [770, "770L (4th Grade)"],
    [860, "860L (5th Grade)"],
    [950, "950L (6th Grade)"],
    [1000, "1000L (7th Grade)"],
    [1050, "1050L (8th Grade)"],
    [1100, "1100L (9th Grade)"],
    [1150, "1150L (10th Grade)"],
    [1200, "1200L (11th Grade)"],
    [1300, "1300L (12th Grade)"]
  ];
  const wrapper = h("label", { id: "rephrase-example-wrapper" },
    h("input", { type: "checkbox", id: "rephrase-include-example" }),
    " Include an example"
  );
  wrapper.style.display = state.purpose === "memorize" ? "block" : "none";

  content.replaceChildren(
    h("div", { class: "rephrase-top-row" },
      h("select", { id: "rephrase-lexile" }, levels.map(([value, label]) => h("option", { value, text: label }))),
      h("button", { id: "rephrase-submit", text: "Rephrase" })
    ),
    wrapper,
    h("textarea", { id: "rephrase-output", class: "output-box", style: "display:none;" })
  );

  initRephraseUI({
    getState: () => state,
    setResult: (text) => {
      state.rephrase.result = text;

      // The tab may have been closed while a request was still running.
      const box = document.getElementById("rephrase-output");
      if (!box) return;

      box.style.display = "block";
      box.value = text;

      // Grow the box to fit its content.
      box.style.height = "auto";
      box.style.height = box.scrollHeight + "px";
    }
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadLensesUI
//  Inputs: None
//  Outputs: Loads the Lenses tab (all lens logic lives in lens.js)
///////////////////////////////////////////////////////////////////////////
function loadLensesUI() {
  initLensUI();
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadDocument
//  Inputs: text, purpose ("analysis" | "memorize"), analysisType
//  Outputs: Resets the per-document state, then stores the purpose and
//    splits the text into paragraph chunks
//  Summary: The chunks are the structural base for lenses, provocations,
//    annotations, and rephrasing. Starting from a clean slate stops
//    annotations, lenses, and provocations of the previously open document
//    carrying over (and getting saved) into this one.
///////////////////////////////////////////////////////////////////////////
function loadDocument(text, purpose, analysisType) {
  state.currentDocId = null;
  state.annotations = [];
  state.annotationsSummary = null;
  state.provocations = [];
  state.lenses = [];
  state.activeLensId = null;
  state.lensCurrentHitId = null;
  resetTransientState();

  state.purpose = purpose;
  state.analysisType = purpose === "analysis" ? (analysisType || "literary") : "literary";

  state.chunks = splitIntoParagraphs(text);
}

///////////////////////////////////////////////////////////////////////////
//  Function: showDocument
//  Inputs: docId (or null if it has no record), clean (from
//    sanitizeDocumentData)
//  Outputs: Loads the record into state and shows the reader
///////////////////////////////////////////////////////////////////////////
function showDocument(docId, clean) {
  state.currentDocId = docId;
  state.documentTitle = clean.title;
  state.purpose = clean.purpose;
  state.analysisType = clean.analysisType;
  state.highlightColor = clean.highlightColor;
  state.chunks = clean.chunks;
  state.annotations = normalizeHighlights(clean.annotations);
  state.annotationsSummary = clean.annotationsSummary;
  state.provocations = clean.provocations;
  state.lenses = clean.lenses.map(normalizeLens); // chunks must be set first
  state.activeLensId = null;
  state.lensCurrentHitId = null;

  enterReader();
}

///////////////////////////////////////////////////////////////////////////
//  Function: enterReader
//  Inputs: None (the document is already in state)
//  Outputs: Shows the reader and draws the document
///////////////////////////////////////////////////////////////////////////
function enterReader() {
  resetTransientState();
  resetReaderView();

  // The reader must be visible before rendering: icon placement measures
  // where text is drawn, and a hidden screen has no layout.
  showScreen("reader");
  renderDocument();
  renderBookmarkList();
}

///////////////////////////////////////////////////////////////////////////
//  Function: resetReaderView
//  Inputs: None
//  Outputs: Puts the reader's chrome back to a blank start: no active tab,
//    empty sidebar, annotation tools hidden, popups closed, document
//    scrolled to the top
///////////////////////////////////////////////////////////////////////////
function resetReaderView() {
  document.querySelectorAll("#tool-tabs button").forEach(t => t.classList.remove("active"));
  document.getElementById("tool-content").innerHTML = "";
  document.getElementById("annotation-tools").style.display = "none";
  hideHelp();
  document.getElementById("note-popup").style.display = "none";
  document.getElementById("bookmark-popup").style.display = "none";
  document.getElementById("save-status").textContent = "";
  document.getElementById("document-pane").scrollTop = 0;
}

///////////////////////////////////////////////////////////////////////////
//  Function: resetTransientState
//  Inputs: None
//  Outputs: Clears the current selection and the Rephrase draft
//  Summary: Stops working state of one document leaking into the next.
///////////////////////////////////////////////////////////////////////////
function resetTransientState() {
  clearSelection();
  state.rephrase = {
    selectedParagraphIds: [],
    selectedText: "",
    paragraphs: [],
    lexile: null,
    includeExample: false,
    result: ""
  };
}

///////////////////////////////////////////////////////////////////////////
//  Function: closeReader
//  Inputs: None
//  Outputs: Empties the open document's state and clears the reader
//  Summary: Called when the student leaves the reader (or signs out).
//    Replacing state.chunks is what tells a lens or provocation run still in
//    flight that its document is gone, so it stops instead of carrying on
//    against a hidden reader.
///////////////////////////////////////////////////////////////////////////
function closeReader() {
  // First, while the state is still intact, so autosave can keep a backup.
  emit(EVENTS.READER_CLOSED);

  state.currentDocId = null;
  state.chunks = [];
  state.annotations = [];
  state.annotationsSummary = null;
  state.provocations = [];
  state.lenses = [];
  state.activeLensId = null;
  state.lensCurrentHitId = null;

  resetTransientState();
  resetReaderView();
  document.getElementById("document-pane").innerHTML = "";
}

export { setupTabs, loadDocument, showDocument, enterReader, closeReader };
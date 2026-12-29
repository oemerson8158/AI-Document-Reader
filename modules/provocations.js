///////////////////////////////////////////////////////////////////////////
// provocations.js
//  Implements the provocation engine: generates questions about the
//  document that match the reading purpose (Analysis or Memorize), then
//  checks the student's answers and gives targeted feedback.
//
//  A long reading can't go to the AI in one request, so it is cut into
//  sections and sent one at a time (see worker-sections.js). Provocations
//  appear as each section finishes, and Stop keeps whatever is there.
//
//  Module-level state and listeners are set up once, when the module first
//  loads. Every DOM lookup happens at the moment it's needed and no-ops if
//  the element isn't on screen, so nothing breaks when another sidebar tab
//  is open.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { state, emit, EVENTS } from "./state.js";
import { h } from "./dom.js";
import { confirmDialog } from "./modal.js";
import { splitIntoSections, requestWithRetry } from "./worker-sections.js";

// Roughly how much text goes to the AI per request. Anything up to this is
// one request; longer readings are split into evenly-sized sections. Kept
// well under the worker's per-request token budget: the prompt itself (the
// instructions for the chosen analysis focus) and the room reserved for the
// answer also count against it.
const SECTION_MAX_CHARS = 11000;

// Generation state lives at module level so generation keeps going, and the
// tab shows the right state, if the student switches tabs and back.
// Ids of provocations whose answer is being checked.
const pendingChecks = new Set();

const genState = {
  running: false,
  cancelRequested: false,
  text: "",        // status line shown under the button
  isError: false,
  forChunks: null  // which document that status belongs to
};

///////////////////////////////////////////////////////////////////////////
// Rendering and answer checking
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: updateProvocationState
//  Inputs: updated (a provocation object)
//  Outputs: Replaces the matching provocation in state and re-renders
//  Summary: Re-renders the sidebar list and the document (green highlight
//    on incorrect answers, icon updates).
///////////////////////////////////////////////////////////////////////////
function updateProvocationState(updated) {
  const idx = state.provocations.findIndex(p => p.id === updated.id);
  if (idx !== -1) state.provocations[idx] = updated;
  renderProvocationList();
  emit(EVENTS.RENDER_REQUESTED);
}

///////////////////////////////////////////////////////////////////////////
//  Function: renderProvocationList
//  Inputs: None
//  Outputs: Shows the status line (progress, errors, or "N provocations
//    ready") in #prov-list
//  Summary: No-ops if the Provocations tab isn't open.
///////////////////////////////////////////////////////////////////////////
function renderProvocationList() {
  const listEl = document.getElementById("prov-list");
  if (!listEl) return;

  // A status message left over from a different document shouldn't show here.
  if (!genState.running && genState.forChunks !== state.chunks) {
    genState.text = "";
    genState.isError = false;
  }

  listEl.replaceChildren();

  let message = genState.text;
  if (!message && state.provocations.length > 0) {
    const n = state.provocations.length;
    message = `${n} provocation${n === 1 ? "" : "s"} ready — click a 💡 icon in the document to begin.`;
  }

  if (message) {
    const status = document.createElement("p");
    status.className = "tool-hint";
    status.style.margin = "0";
    if (genState.isError) status.style.color = "#b00";
    status.textContent = message;
    listEl.appendChild(status);
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: renderDetail
//  Inputs: prov (a provocation object)
//  Outputs: Fills #prov-detail with the question, answer box, feedback, and
//    the "include in summary" checkbox, and wires up Submit
//  Summary: Submitting sends the answer to /provocations/check. A failed
//    check leaves the question unanswered and shows the error instead of
//    recording a wrong answer. No-ops if the Provocations tab isn't open.
///////////////////////////////////////////////////////////////////////////
function renderDetail(prov) {
  const detailEl = document.getElementById("prov-detail");
  if (!detailEl) return;

  const alreadyAnswered = prov.status === "correct" || prov.status === "incorrect";

  const answerBox = h("textarea", { id: "prov-answer", rows: 3, maxlength: 3000 });
  answerBox.value = prov.answer || "";
  const submitBtn = h("button", {
    id: "prov-submit",
    class: "btn-primary",
    text: alreadyAnswered ? "Submit new answer" : "Submit Answer"
  });
  const feedbackEl = h("div", { id: "prov-feedback" });

  let includeBox = null;
  let includeLabel = null;
  if (alreadyAnswered) {
    includeBox = h("input", { type: "checkbox", id: "prov-include-summary" });
    includeBox.checked = prov.includeInSummary !== false;
    includeLabel = h("label", { class: "prov-include-summary" }, includeBox, " Include this response in the annotations summary");
    includeBox.addEventListener("change", () => {
      updateProvocationState({ ...prov, includeInSummary: includeBox.checked });
    });
    feedbackEl.className = prov.status;
    feedbackEl.textContent = prov.feedback || (prov.status === "correct" ? "✅ Nice—that matches the key idea." : "❌ Not quite. Re-read the highlighted section.");
  }

  const card = h("div", { class: "prov-card" },
    h("p", { class: "prov-question" }, h("strong", { text: "Question:" }), ` ${prov.question}`),
    answerBox,
    h("div", { class: "submit-row", style: "justify-content: flex-start;" }, submitBtn),
    feedbackEl,
    includeLabel
  );
  card.dataset.provId = prov.id;
  detailEl.replaceChildren(card);

  if (pendingChecks.has(prov.id)) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Checking...";
  }

  submitBtn.addEventListener("click", async () => {
    const answer = answerBox.value.trim();
    if (!answer || pendingChecks.has(prov.id)) return;

    const originalLabel = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = "Checking...";
    feedbackEl.className = "";
    feedbackEl.style.color = "";
    feedbackEl.textContent = "";
    pendingChecks.add(prov.id);

    const startedWith = state.chunks;
    const isStale = () => state.chunks !== startedWith;

    // Through the shared queue, so it takes turns with lens and provocation
    // runs and waits out the per-minute limit like they do.
    let result;
    try {
      result = await requestWithRetry({
        path: "/provocations/check",
        body: {
          paragraph: state.chunks.find(c => c.id === prov.paragraphId)?.text || "",
          purpose: state.purpose,
          question: prov.question,
          takeaway: prov.takeaway,
          answer
        },
        label: "Checking...",
        isStale,
        shouldStop: isStale,
        setStatus: text => { feedbackEl.textContent = text; },
        fallbackMessage: "Couldn't check that answer right now. Try again in a moment."
      });
    } finally {
      pendingChecks.delete(prov.id);
    }
    if (result.cancelled) return;

    // The student may have opened another question while this one waited.
    const showing = document.querySelector("#prov-detail .prov-card")?.dataset.provId === prov.id;
    const current = state.provocations.find(p => p.id === prov.id);
    if (!current) return; // replaced by a new run

    if (!result.ok || typeof result.data?.correct !== "boolean") {
      if (showing) {
        const box = document.getElementById("prov-feedback");
        const button = document.getElementById("prov-submit");
        box.textContent = result.message || "Couldn't check that answer right now. Try again in a moment.";
        box.style.color = "#b00";
        button.disabled = false;
        button.textContent = originalLabel;
      }
      return;
    }

    const updated = {
      ...current,
      status: result.data.correct ? "correct" : "incorrect",
      feedback: result.data.feedback,
      answer,
      includeInSummary: current.includeInSummary !== undefined ? current.includeInSummary : true
    };

    updateProvocationState(updated);
    if (showing) renderDetail(updated); // shows the feedback, restores the answer text, adds the checkbox
  });
}

window.addEventListener("provocation:selected", (event) => {
  const prov = state.provocations.find(p => p.id === event.detail.provId);
  if (prov) renderDetail(prov);
});

///////////////////////////////////////////////////////////////////////////
// Generating provocations
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: setGenStatus
//  Inputs: text (string), isError (boolean)
//  Outputs: Stores the status line and redraws it
///////////////////////////////////////////////////////////////////////////
function setGenStatus(text, isError = false) {
  genState.text = text;
  genState.isError = isError;
  renderProvocationList();
}

///////////////////////////////////////////////////////////////////////////
//  Function: syncGenerateButton
//  Inputs: None
//  Outputs: Sets the button to "Generate Provocations", "Stop", or
//    "Stopping..." to match genState
///////////////////////////////////////////////////////////////////////////
function syncGenerateButton() {
  const btn = document.getElementById("prov-generate");
  if (!btn) return;

  if (genState.running) {
    btn.textContent = genState.cancelRequested ? "Stopping..." : "Stop";
    btn.className = "btn-secondary";
    btn.disabled = genState.cancelRequested;
  } else {
    btn.textContent = "Generate Provocations";
    btn.className = "btn-primary";
    btn.disabled = false;
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: requestSection
//  Inputs: section (from splitIntoSections), label (status text), ctx
//    ({ isStale, shouldStop })
//  Outputs: { ok: true, provocations } or the failure result from
//    requestWithRetry (cancelled, tooLong, or message)
//  Summary: Asks the worker for one section's provocations, waiting and
//    retrying if the AI is at its per-minute limit.
///////////////////////////////////////////////////////////////////////////
async function requestSection(section, label, ctx) {
  const result = await requestWithRetry({
    path: "/provocations",
    body: {
      paragraphs: section.paragraphs,
      startIndex: section.startIndex,
      purpose: state.purpose,
      analysisType: state.analysisType
    },
    label,
    ...ctx,
    setStatus: setGenStatus,
    fallbackMessage: "Couldn't generate provocations right now. Try again in a moment."
  });

  if (!result.ok) return result;

  const provocations = (result.data.provocations || []).map(p => ({
    ...p,
    // The worker answers with positions in the reading; store the
    // paragraph's own id.
    paragraphId: state.chunks[p.paragraphId]?.id ?? p.paragraphId
  }));
  return { ok: true, provocations };
}

///////////////////////////////////////////////////////////////////////////
//  Function: generateProvocations
//  Inputs: None
//  Outputs: Replaces state.provocations with newly generated ones, one
//    section at a time, and reports the outcome in the status line
//  Summary: Sends the reading one section at a time. As each section comes
//    back, it replaces only the provocations of the paragraphs in that
//    section, so a stopped or failed run leaves the sections it never
//    reached exactly as they were, answers included. Asks for confirmation
//    first if the student has answers that would be replaced.
///////////////////////////////////////////////////////////////////////////
async function generateProvocations() {
  const startedWith = state.chunks;
  const isStale = () => state.chunks !== startedWith;
  const shouldStop = () => genState.cancelRequested || isStale();

  const sections = splitIntoSections(startedWith, SECTION_MAX_CHARS);
  if (sections.length === 0) return;

  const hadPrevious = state.provocations.length > 0;
  const hasAnswers = state.provocations.some(p => p.status === "correct" || p.status === "incorrect");
  if (hasAnswers) {
    const replace = await confirmDialog({
      title: "Generate new provocations?",
      message: "Generating new provocations replaces your current ones, including any answers you've written, one section at a time as each finishes. If you stop partway, sections not yet reached keep their current provocations.",
      confirmLabel: "Continue"
    });
    // Things may have moved on while the dialog was open.
    if (!replace || isStale() || genState.running) return;
  }

  genState.running = true;
  genState.cancelRequested = false;
  genState.forChunks = startedWith;
  syncGenerateButton();

  let added = 0;
  let skipped = 0;
  let failure = null;
  let stopped = false;

  try {
    for (let i = 0; i < sections.length; i++) {
      if (shouldStop()) { stopped = true; break; }

      const label = sections.length > 1 ? `Reading section ${i + 1} of ${sections.length}...` : "Reading...";
      setGenStatus(
        sections.length > 1 && i === 0
          ? `${label} A long reading takes a few minutes because of the AI's per-minute limit.`
          : label
      );

      const result = await requestSection(sections[i], label, { isStale, shouldStop });

      if (result.cancelled) { stopped = true; break; }
      if (result.tooLong) { skipped++; continue; }
      if (!result.ok) { failure = result.message; break; }

      // Replace only this section's provocations. Built from the current
      // state, so answers typed while the run is going aren't lost.
      const sec = sections[i];
      const sectionIds = new Set(
        startedWith.slice(sec.startIndex, sec.startIndex + sec.paragraphs.length).map(c => c.id)
      );
      state.provocations = [
        ...state.provocations.filter(p => !sectionIds.has(p.paragraphId)),
        ...result.provocations
      ].sort((a, b) => a.paragraphId - b.paragraphId);
      added += result.provocations.length;
      emit(EVENTS.RENDER_REQUESTED); // show this section's icons right away
    }
  } finally {
    genState.running = false;
    genState.cancelRequested = false;
  }

  syncGenerateButton();

  // Another document was opened (or the reader closed) meanwhile: don't
  // report on it.
  if (isStale()) {
    setGenStatus("");
    return;
  }

  const n = state.provocations.length;
  const plural = n === 1 ? "" : "s";
  const note = skipped > 0
    ? ` ${skipped} section${skipped === 1 ? " was" : "s were"} too large to read and was left as it was.`
    : "";
  const keptOld = hadPrevious ? " Sections it didn't reach keep their earlier provocations." : "";

  if (failure) {
    const kept = added > 0
      ? ` Kept the ${added} new provocation${added === 1 ? "" : "s"} generated so far.`
      : "";
    setGenStatus(`${failure}${kept}${keptOld}${note}`, true);
  } else if (stopped) {
    setGenStatus(`Stopped. ${n} provocation${plural} ready.${keptOld} Click a 💡 icon in the document to begin.`);
  } else if (n === 0) {
    setGenStatus(`Nothing in this reading stood out as worth a provocation.${note}`);
  } else if (note) {
    setGenStatus(`${n} provocation${plural} ready — click a 💡 icon in the document to begin.${note}`);
  } else {
    setGenStatus(""); // the default "N provocations ready" line is shown
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadProvocationsUI
//  Inputs: None
//  Outputs: Injects the Provocations tab UI into #tool-content
//  Summary: Called each time the tab is selected. Only sets up the Generate
//    button; the state and rendering logic above is module-level, so a
//    generation already in progress is reflected when the tab reopens.
///////////////////////////////////////////////////////////////////////////
function loadProvocationsUI() {
  const content = document.getElementById("tool-content");
  const style = h("style", { text: `
    #tool-content, #tool-content * { box-sizing: border-box; max-width: 100%; }
    #tool-content p, #tool-content div { overflow-wrap: break-word; word-wrap: break-word; }
  ` });

  content.replaceChildren(style, h("div", {},
    h("button", { id: "prov-generate", class: "btn-primary", text: "Generate Provocations" }),
    h("div", { id: "prov-list" }),
    h("div", { id: "prov-detail", style: "margin-top: 16px;" })
  ));

  document.getElementById("prov-generate").addEventListener("click", () => {
    if (genState.running) {
      genState.cancelRequested = true;
      syncGenerateButton();
      return;
    }
    generateProvocations();
  });

  syncGenerateButton();
  renderProvocationList();
}

export { loadProvocationsUI };
///////////////////////////////////////////////////////////////////////////
// sanitize.js
//  Rebuilds saved and shared documents from known-good pieces. No page or
//  Firebase code, so it can be tested directly.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////



const SAFE_COLOR_RE = /^#[0-9a-f]{6}$/i;

///////////////////////////////////////////////////////////////////////////
//  Function: safeColor
//  Inputs: c (any value), fallback
//  Outputs: c if it is a "#rrggbb" color, otherwise the fallback
///////////////////////////////////////////////////////////////////////////
function safeColor(c, fallback = "#ffff00") {
  return typeof c === "string" && SAFE_COLOR_RE.test(c) ? c : fallback;
}

///////////////////////////////////////////////////////////////////////////
//  Function: cleanString
//  Inputs: v (any value), max (length cap)
//  Outputs: v cut to max characters if it is a string, otherwise ""
///////////////////////////////////////////////////////////////////////////
function cleanString(v, max) {
  return typeof v === "string" ? v.slice(0, max) : "";
}

///////////////////////////////////////////////////////////////////////////
//  Function: validRange
//  Inputs: item ({ paragraphId, startOffset, endOffset }), lengthOf (Map of
//    paragraph id -> text length)
//  Outputs: true if the item points at a non-empty span inside a real
//    paragraph
///////////////////////////////////////////////////////////////////////////
function validRange(item, lengthOf) {
  return (
    lengthOf.has(item.paragraphId) &&
    Number.isInteger(item.startOffset) &&
    Number.isInteger(item.endOffset) &&
    item.startOffset >= 0 &&
    item.endOffset > item.startOffset &&
    item.endOffset <= lengthOf.get(item.paragraphId)
  );
}

///////////////////////////////////////////////////////////////////////////
//  Function: sanitizeLens
//  Inputs: lens (as saved), lengthOf (Map of paragraph id -> text length)
//  Outputs: A clean copy of the lens, or null if it isn't an object
//  Summary: A lens in the older keyword-based shape is kept in that shape
//    (with its fields checked); normalizeLens converts it once the
//    document's chunks are loaded.
///////////////////////////////////////////////////////////////////////////
function sanitizeLens(lens, lengthOf) {
  if (!lens || typeof lens !== "object") return null;

  const id = typeof lens.id === "string" ? cleanString(lens.id, 100) : crypto.randomUUID();
  const color = safeColor(lens.color, "#c0e7ff");

  if (typeof lens.query !== "string" || !Array.isArray(lens.hits)) {
    const keywords = Array.isArray(lens.keywords) ? lens.keywords : [lens.keywords];
    return {
      id,
      color,
      keywords: keywords.filter(k => typeof k === "string").map(k => k.slice(0, 100)).slice(0, 50),
      matches: (Array.isArray(lens.matches) ? lens.matches : []).filter(Number.isInteger)
    };
  }

  const hits = lens.hits
    .filter(h => h && typeof h.id === "string" && validRange(h, lengthOf))
    .map(h => ({
      id: cleanString(h.id, 200),
      paragraphId: h.paragraphId,
      startOffset: h.startOffset,
      endOffset: h.endOffset,
      strength: h.strength === "strong" ? "strong" : "partial",
      reason: cleanString(h.reason, 300),
      source: h.source === "user" ? "user" : "ai"
    }));

  const clean = { id, query: cleanString(lens.query, 400), color, hits };
  if (lens.custom) clean.custom = true;
  if (lens.incomplete) clean.incomplete = true;
  if (Number.isInteger(lens.resumeFrom) && lens.resumeFrom >= 0) clean.resumeFrom = lens.resumeFrom;
  return clean;
}

///////////////////////////////////////////////////////////////////////////
//  Function: sanitizeDocumentData
//  Inputs: raw (a saved or shared document record)
//  Outputs: { title, purpose, analysisType, highlightColor, chunks,
//    annotations, annotationsSummary, provocations, lenses }, rebuilt from
//    known-good pieces only
///////////////////////////////////////////////////////////////////////////
function sanitizeDocumentData(raw) {
  raw = raw && typeof raw === "object" ? raw : {};

  const chunks = (Array.isArray(raw.chunks) ? raw.chunks : [])
    .filter(c => c && Number.isInteger(c.id) && typeof c.text === "string")
    .map(c => ({ id: c.id, text: c.text }));
  const lengthOf = new Map(chunks.map(c => [c.id, c.text.length]));

  const annotations = (Array.isArray(raw.annotations) ? raw.annotations : [])
    .filter(a =>
      a && typeof a.id === "string" &&
      ["highlight", "note", "bookmark"].includes(a.type) &&
      validRange(a, lengthOf)
    )
    .map(a => {
      const out = {
        id: cleanString(a.id, 100),
        type: a.type,
        paragraphId: a.paragraphId,
        startOffset: a.startOffset,
        endOffset: a.endOffset
      };
      if (a.type === "highlight") out.color = safeColor(a.color);
      if (a.type === "note") out.noteText = cleanString(a.noteText, 5000);
      if (a.type === "bookmark") out.name = cleanString(a.name, 200);
      return out;
    });

  const provocations = (Array.isArray(raw.provocations) ? raw.provocations : [])
    .filter(p =>
      p && typeof p.id === "string" &&
      lengthOf.has(p.paragraphId) &&
      typeof p.question === "string"
    )
    .map(p => ({
      id: cleanString(p.id, 100),
      paragraphId: p.paragraphId,
      focus: cleanString(p.focus, 50),
      question: cleanString(p.question, 2000),
      takeaway: cleanString(p.takeaway, 2000),
      status: ["pending", "correct", "incorrect"].includes(p.status) ? p.status : "pending",
      feedback: typeof p.feedback === "string" ? p.feedback.slice(0, 2000) : null,
      answer: cleanString(p.answer, 5000),
      includeInSummary: p.includeInSummary !== false
    }));

  return {
    title: cleanString(raw.title, 120) || "Untitled document",
    purpose: raw.purpose === "memorize" ? "memorize" : "analysis",
    analysisType: ["literary", "textual", "rhetorical", "purpose", "research"].includes(raw.analysisType)
      ? raw.analysisType
      : "literary",
    highlightColor: safeColor(raw.highlightColor),
    chunks,
    annotations,
    annotationsSummary: typeof raw.annotationsSummary === "string" ? raw.annotationsSummary.slice(0, 10000) : null,
    provocations,
    lenses: (Array.isArray(raw.lenses) ? raw.lenses : [])
      .map(l => sanitizeLens(l, lengthOf))
      .filter(Boolean)
  };
}

export { safeColor, sanitizeLens, sanitizeDocumentData };
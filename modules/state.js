///////////////////////////////////////////////////////////////////////////
// state.js
//  Shared state and a small event bus. Modules talk through events instead of
//  importing each other. Import nothing here, to avoid cycles.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

// Names of the events the app emits.
const EVENTS = {
  RENDER_REQUESTED: "document:render",  // redraw the open document
  READER_CLOSED: "reader:closed",       // fired before the reader's state is cleared
  HOME_REQUESTED: "home:requested"      // show Home and reload the list
};

// Shared application data. Every module reads and updates this object.
const state = {
  currentUser: null,
  currentDocId: null,
  documentTitle: "",
  purpose: "",
  analysisType: "literary",
  highlightColor: "#ffff00",
  chunks: [],              // the document's paragraphs: [{ id, text }]
  annotations: [],
  annotationsSummary: null,
  provocations: [],
  lenses: [],
  activeLensId: null,      // lens currently applied to the reader, if any
  lensCurrentHitId: null,  // hit last navigated to (for Previous/Next)
  rephrase: {
    selectedParagraphIds: [],
    selectedText: "",
    paragraphs: [],
    lexile: null,
    includeExample: false,
    result: ""
  }
};

const listeners = new Map(); // event name -> Set of handlers

///////////////////////////////////////////////////////////////////////////
//  Function: on
//  Inputs: event (string), handler(detail)
//  Outputs: A function that removes this handler when called
///////////////////////////////////////////////////////////////////////////
function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => off(event, handler);
}

///////////////////////////////////////////////////////////////////////////
//  Function: off
//  Inputs: event (string), handler (the same function passed to on)
//  Outputs: Removes the handler if it was registered
///////////////////////////////////////////////////////////////////////////
function off(event, handler) {
  const set = listeners.get(event);
  if (!set) return;
  set.delete(handler);
  if (set.size === 0) listeners.delete(event);
}

///////////////////////////////////////////////////////////////////////////
//  Function: emit
//  Inputs: event (string), detail (anything, passed to each handler)
//  Outputs: Calls every handler registered for the event
//  Summary: One throwing handler can't stop the others.
///////////////////////////////////////////////////////////////////////////
function emit(event, detail) {
  const set = listeners.get(event);
  if (!set) return;
  // Copy first, so a handler that unsubscribes itself doesn't disturb the loop.
  [...set].forEach(handler => {
    try {
      handler(detail);
    } catch (err) {
      console.error(`STATE: a handler for "${event}" threw:`, err);
    }
  });
}

export { state, on, off, emit, EVENTS };
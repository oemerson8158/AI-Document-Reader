///////////////////////////////////////////////////////////////////////////
// autosave.js
//  Ported from the AI Essay Assistant. Keeps the open document saved. It has no Firebase or page code; the editor
//  passes in the functions it needs.
//
//    Autosave      3 s after the last change and when the page is hidden
//    Two devices   a revision check offers Keep mine, Load theirs, or Save a copy
//    Offline       stays unsaved and retries
//    Local backup  unsaved content is mirrored to localStorage and offered back
//    Size guard    warns at about 700 KB, refuses over Firestore's 1 MB
//
//  Status is { state, text, detail }; state is "saved", "saving", "unsaved",
//  "conflict", or "error".
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

const DEFAULTS = {
  debounceMs: 3000,
  backupMs: 1000,
  retryDelaysMs: [5000, 15000, 30000],
  warnBytes: 700 * 1024,
  maxBytes: 1000000
};

const STATUS_TEXT = {
  saved: "Saved",
  saving: "Saving\u2026",
  unsaved: "Not saved",
  conflict: "Not saved",
  error: "Not saved"
};

///////////////////////////////////////////////////////////////////////////
//  Function: toMillis
//  Inputs: value (a Firestore Timestamp, a Date, a number, or anything)
//  Outputs: Milliseconds since 1970, or 0 if it can't be read
///////////////////////////////////////////////////////////////////////////
function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.seconds === "number") return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  return 0;
}

///////////////////////////////////////////////////////////////////////////
//  Function: backupKeyFor
//  Inputs: uid, docId
//  Outputs: The localStorage key for that student's backup of that document
///////////////////////////////////////////////////////////////////////////
function backupKeyFor(uid, docId) {
  return `documentReader.backup.${uid}.${docId}`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: readBackup
//  Inputs: storage, key
//  Outputs: { savedAt, baseRevision, data } if a well-formed backup is
//    stored, otherwise null. A damaged backup is removed.
///////////////////////////////////////////////////////////////////////////
function readBackup(storage, key) {
  try {
    const raw = storage && storage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    const good =
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.savedAt === "number" &&
      parsed.data &&
      typeof parsed.data === "object" &&
      Array.isArray(parsed.data.chunks);

    if (good) return parsed;
    storage.removeItem(key);
  } catch {
    try { storage.removeItem(key); } catch { /* nothing more to do */ }
  }
  return null;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

///////////////////////////////////////////////////////////////////////////
//  Function: backupDiffers
//  Inputs: backup (from readBackup), record (the saved document)
//  Outputs: true if the backup holds something the saved copy doesn't
//  Summary: A backup only survives while there are unsaved changes, so any
//    difference is unsaved work, even if another device saved more recently
//    (restoring then goes through the conflict check). The highlight color
//    alone doesn't count.
///////////////////////////////////////////////////////////////////////////
function backupDiffers(backup, record) {
  if (!backup || !record) return false;
  return Object.keys(backup.data)
    .filter(key => key !== "highlightColor")
    .some(key => stable(backup.data[key] ?? null) !== stable(record[key] ?? null));
}

///////////////////////////////////////////////////////////////////////////
//  Function: byteLength
//  Inputs: data (anything that can be turned into JSON)
//  Outputs: About how many bytes it will take to store
///////////////////////////////////////////////////////////////////////////
function byteLength(data) {
  const text = JSON.stringify(data) || "";
  return typeof TextEncoder !== "undefined" ? new TextEncoder().encode(text).length : text.length;
}

///////////////////////////////////////////////////////////////////////////
//  Function: createAutosave
//  Inputs: an options object:
//    docId
//    collect() — the fields to save right now, e.g. { mainHtml }
//    getRevision(), setRevision(n) — the revision this device last
//      loaded or saved
//    save(docId, expectedRevision, data) — resolves to the new revision;
//      rejects with code "revision-conflict" (and currentRevision) or
//      "not-found"
//    resolveConflict({ currentRevision }) — resolves to "mine", "theirs",
//      "copy", or null (decide later)
//    applyTheirs() — loads the other version into the editor
//    saveCopy(data) — saves the given data as a new document
//    onStatus({ state, text, detail })
//    onSizeWarning(bytes), onGone() — optional
//    storage, backupKey — where the local backup lives
//    debounceMs, backupMs, retryDelaysMs, warnBytes, maxBytes, now — tuning
//      (and clock) for tests
//  Outputs: { markDirty, saveNow, flush, whenIdle, isDirty, getState,
//    resetClean, discardBackup, dispose }
///////////////////////////////////////////////////////////////////////////
function createAutosave(options) {
  const {
    docId,
    collect,
    getRevision,
    setRevision,
    save,
    resolveConflict = async () => null,
    applyTheirs = async () => {},
    saveCopy = async () => {},
    onStatus = () => {},
    onSizeWarning = () => {},
    onGone = () => {},
    storage = (typeof localStorage !== "undefined" ? localStorage : null),
    backupKey = null,
    debounceMs = DEFAULTS.debounceMs,
    backupMs = DEFAULTS.backupMs,
    retryDelaysMs = DEFAULTS.retryDelaysMs,
    warnBytes = DEFAULTS.warnBytes,
    maxBytes = DEFAULTS.maxBytes,
    now = Date.now
  } = options;

  let dirty = false;
  let version = 0;           // goes up on every change, to spot edits made during a save
  let state = "saved";
  let inFlight = null;       // the save in progress, as a promise
  let savedAgain = false;    // a save was asked for while one was running
  let retryIndex = 0;
  let sizeWarned = false;
  let tooLarge = false;
  let disposed = false;
  let debounceTimer = null;
  let backupTimer = null;
  let retryTimer = null;

  ///////////////////////////////////////////////////////////////////////////
  //  Function: setStatus
  //  Inputs: next (a state name), detail (optional sentence)
  //  Outputs: Records the state and tells the shell
  ///////////////////////////////////////////////////////////////////////////
  function setStatus(next, detail = "") {
    state = next;
    onStatus({ state: next, text: STATUS_TEXT[next], detail });
  }

  // ---- Backup ----

  function writeBackup() {
    if (!storage || !backupKey || !dirty) return;
    try {
      storage.setItem(backupKey, JSON.stringify({ savedAt: now(), baseRevision: getRevision(), data: collect() }));
    } catch (err) {
      // Usually storage is full or blocked. The save itself still works.
      console.warn("AUTOSAVE: couldn't write the local backup:", err && err.name);
    }
  }

  function clearBackup() {
    if (!storage || !backupKey) return;
    try { storage.removeItem(backupKey); } catch { /* nothing more to do */ }
  }

  function scheduleBackup() {
    if (backupTimer || !storage || !backupKey) return;
    backupTimer = setTimeout(() => {
      backupTimer = null;
      writeBackup();
    }, backupMs);
  }

  // ---- Timers ----

  function clearTimers() {
    clearTimeout(debounceTimer);
    clearTimeout(retryTimer);
    debounceTimer = null;
    retryTimer = null;
  }

  function scheduleDebounce() {
    clearTimeout(debounceTimer);
    clearTimeout(retryTimer);
    retryTimer = null;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      saveNow({ reason: "auto" });
    }, debounceMs);
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    const delay = retryDelaysMs[Math.min(retryIndex, retryDelaysMs.length - 1)];
    retryIndex++;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      saveNow({ reason: "retry" });
    }, delay);
  }

  // ---- Saving ----

  ///////////////////////////////////////////////////////////////////////////
  //  Function: markSaved
  //  Inputs: startVersion (the version the saved data was read at)
  //  Outputs: If nothing changed while the save ran, the document is clean;
  //    otherwise it is still unsaved and another autosave is scheduled
  ///////////////////////////////////////////////////////////////////////////
  function markSaved(startVersion) {
    retryIndex = 0;
    if (version === startVersion) {
      dirty = false;
      clearBackup();
      setStatus("saved");
    } else {
      setStatus("unsaved");
      scheduleDebounce();
    }
  }

  ///////////////////////////////////////////////////////////////////////////
  //  Function: attempt
  //  Inputs: reason
  //  Outputs: Promise of true (saved), false (failed; will retry or can be
  //    tried again), or "stopped" (don't try again by itself: a conflict was
  //    left undecided, the document is gone, or it is too large)
  ///////////////////////////////////////////////////////////////////////////
  async function attempt(reason) {
    let startVersion = version;
    let data;

    try {
      data = collect();
    } catch (err) {
      console.error("AUTOSAVE: couldn't read the document:", err);
      setStatus("error", "Couldn't read the document to save it.");
      return false;
    }

    const bytes = byteLength(data);
    if (bytes > maxBytes) {
      tooLarge = true;
      setStatus("error", "This document is too large to save. Remove some notes or lenses.");
      return "stopped";
    }
    tooLarge = false;
    if (bytes > warnBytes && !sizeWarned) {
      sizeWarned = true;
      onSizeWarning(bytes);
    }

    setStatus("saving");
    let expected = getRevision();

    for (let round = 0; round < 3; round++) {
      try {
        const newRevision = await save(docId, expected, data);
        if (disposed) return false;
        setRevision(newRevision);
        markSaved(startVersion);
        return true;
      } catch (err) {
        if (disposed) return false;
        const code = err && err.code;

        if (code === "not-found") {
          setStatus("error", "This document no longer exists, so it can't be saved.");
          onGone();
          return "stopped";
        }

        if (code === "permission-denied") {
          setStatus("error", "The database refused this save. Your work is kept on this device.");
          writeBackup();
          return "stopped";
        }
        if (code === "revision-conflict") {
          setStatus("conflict", "This document was changed on another device or browser tab.");
          let choice = null;
          try {
            choice = await resolveConflict({ currentRevision: err.currentRevision });
          } catch (dialogError) {
            console.error("AUTOSAVE: the conflict dialog failed:", dialogError);
          }
          if (disposed) return false;

          if (choice === "mine") {
            // Overwrite the other version, on top of its revision.
            expected = err.currentRevision;
            setRevision(expected);
            startVersion = version;
            try { data = collect(); } catch { /* keep the data we have */ }
            setStatus("saving");
            continue;
          }

          if (choice === "theirs" || choice === "copy") {
            try {
              if (choice === "copy") await saveCopy(data);
              await applyTheirs();
            } catch (copyError) {
              console.error("AUTOSAVE: couldn't finish the conflict choice:", copyError);
              setStatus("error", choice === "copy"
                ? "Couldn't save a copy. Your changes are still here; try again."
                : "Couldn't load the other version. Your changes are still here; try again.");
              return "stopped";
            }
            dirty = false;
            version++;
            clearBackup();
            setStatus("saved");
            return "stopped";
          }

          // Undecided: keep everything, and ask again at the next save.
          setStatus("unsaved", "Not saved yet: this document was changed on another device.");
          return "stopped";
        }

        // Anything else: probably offline or a dropped connection.
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        setStatus("error", offline
          ? "You appear to be offline. Your work is kept on this device and will be saved when you're back online."
          : "Couldn't reach the server. Your work is kept on this device, and the app will try again.");
        console.error(`AUTOSAVE: save failed (${reason}):`, code || (err && err.name));
        writeBackup();
        scheduleRetry();
        return false;
      }
    }

    setStatus("unsaved", "Not saved yet: this document keeps changing on another device.");
    return "stopped";
  }

  ///////////////////////////////////////////////////////////////////////////
  //  Function: run
  //  Inputs: reason
  //  Outputs: Promise<boolean> — true if everything is saved afterwards.
  //    Saves again if more was asked for while a save was running.
  ///////////////////////////////////////////////////////////////////////////
  async function run(reason) {
    let result = await attempt(reason);

    while (savedAgain && dirty && !disposed && result !== "stopped") {
      savedAgain = false;
      result = await attempt("queued");
    }
    savedAgain = false;

    return result === true;
  }

  ///////////////////////////////////////////////////////////////////////////
  //  Function: saveNow
  //  Inputs: { reason } — "auto", "manual" (the Save button, which saves even
  //    if nothing is marked unsaved), "hide", "flush", and so on
  //  Outputs: Promise<boolean> — true if the document is saved
  ///////////////////////////////////////////////////////////////////////////
  function saveNow({ reason = "flush" } = {}) {
    clearTimers();
    if (disposed) return Promise.resolve(false);

    if (inFlight) {
      savedAgain = true;
      return inFlight;
    }
    if (!dirty && reason !== "manual") return Promise.resolve(true);

    inFlight = run(reason).finally(() => { inFlight = null; });
    return inFlight;
  }

  // ---- Page lifecycle: save when the page is hidden, and when back online ----

  function onVisibility() {
    if (document.visibilityState === "hidden") {
      writeBackup();
      saveNow({ reason: "hide" });
    }
  }

  function onPageHide() {
    writeBackup();
    saveNow({ reason: "hide" });
  }

  function onOnline() {
    if (dirty && (state === "error" || state === "unsaved") && !tooLarge) saveNow({ reason: "online" });
  }

  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", onOnline);
  }

  return {
    ///////////////////////////////////////////////////////////////////////////
    //  Function: markDirty
    //  Inputs: None
    //  Outputs: Records an unsaved change, shows "Not saved", and (re)starts
    //    the autosave countdown
    ///////////////////////////////////////////////////////////////////////////
    markDirty() {
      if (disposed) return;
      dirty = true;
      version++;
      if (state !== "conflict") setStatus("unsaved");
      scheduleDebounce();
      scheduleBackup();
    },

    saveNow,

    ///////////////////////////////////////////////////////////////////////////
    //  Function: flush
    //  Inputs: None
    //  Outputs: Promise<boolean> — saves right now if anything is unsaved
    //    (for a tab switch or stage change)
    ///////////////////////////////////////////////////////////////////////////
    flush() {
      return saveNow({ reason: "flush" });
    },

    ///////////////////////////////////////////////////////////////////////////
    //  Function: whenIdle
    //  Inputs: None
    //  Outputs: Promise that resolves once no save is running
    ///////////////////////////////////////////////////////////////////////////
    async whenIdle() {
      while (inFlight) {
        try { await inFlight; } catch { /* run() never rejects, but be safe */ }
      }
    },

    isDirty: () => dirty,
    getState: () => state,

    ///////////////////////////////////////////////////////////////////////////
    //  Function: resetClean
    //  Inputs: None
    //  Outputs: Treats the editor's content as saved (after loading a
    //    document or the other version), and forgets any local backup
    ///////////////////////////////////////////////////////////////////////////
    resetClean() {
      clearTimers();
      clearTimeout(backupTimer);
      backupTimer = null;
      dirty = false;
      version++;
      retryIndex = 0;
      clearBackup();
      setStatus("saved");
    },

    ///////////////////////////////////////////////////////////////////////////
    //  Function: discardBackup
    //  Inputs: None
    //  Outputs: Removes the local backup (the student chose to leave without
    //    saving)
    ///////////////////////////////////////////////////////////////////////////
    discardBackup() {
      clearTimeout(backupTimer);
      backupTimer = null;
      dirty = false; // the changes are being thrown away, so dispose() mustn't keep them
      clearBackup();
    },

    ///////////////////////////////////////////////////////////////////////////
    //  Function: dispose
    //  Inputs: None
    //  Outputs: Stops every timer and listener. If anything is unsaved, the
    //    local backup is written first (the throttled write may not have
    //    happened yet), and the backup is never removed, so work isn't lost
    //    if the editor is closed, switched, or signed out by accident.
    ///////////////////////////////////////////////////////////////////////////
    dispose() {
      if (!disposed) writeBackup();
      disposed = true;
      clearTimers();
      clearTimeout(backupTimer);
      backupTimer = null;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("online", onOnline);
      }
    }
  };
}

export { createAutosave, readBackup, backupDiffers, backupKeyFor, toMillis, byteLength, DEFAULTS };
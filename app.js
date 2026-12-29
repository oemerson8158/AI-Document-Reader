///////////////////////////////////////////////////////////////////////////
// app.js
//  Entry point. Wires the feature modules together and picks a screen from the
//  sign-in state. State and events live in modules/state.js, so modules never
//  import this file.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { onAuthChange } from "./modules/firebase.js";
import { state, emit, EVENTS } from "./modules/state.js";
import { showScreen } from "./modules/router.js";
import "./modules/auth-screen.js";
import "./modules/annotation-tools.js";
import { setupTabs, closeReader } from "./modules/reader.js";
import { handleIncomingShare, hasPendingShare } from "./modules/share.js";
import { syncAnalysisTypeVisibility, updateCharCount } from "./modules/upload.js";
import "./modules/home.js";

syncAnalysisTypeVisibility();
updateCharCount();
setupTabs();

// A share link opened while signed out: tell the student why they're being
// asked to sign in.
if (hasPendingShare()) {
  document.getElementById("auth-share-note").style.display = "block";
}

// Drives which screen shows on load and after login or logout.
onAuthChange((user) => {
  state.currentUser = user;
  if (user) {
    showScreen("home");
    emit(EVENTS.HOME_REQUESTED);
    if (hasPendingShare()) handleIncomingShare();
  } else {
    closeReader(); // stops any AI run still going for the previous user
    showScreen("login");
  }
});
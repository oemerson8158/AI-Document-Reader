///////////////////////////////////////////////////////////////////////////
// auth-screen.js
//  The sign-in / create-account form and the Sign Out button.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { signUpEmail, signInEmail, signInGoogle, signOutUser } from "./firebase.js";

let authMode = "signin"; // "signin" | "signup"

///////////////////////////////////////////////////////////////////////////
//  Function: showAuthError
//  Inputs: message (string)
//  Outputs: Shows the message above the login form
///////////////////////////////////////////////////////////////////////////
function showAuthError(message) {
  const errEl = document.getElementById("auth-error");
  errEl.textContent = message;
  errEl.style.display = "block";
}

///////////////////////////////////////////////////////////////////////////
//  Function: clearAuthError
//  Inputs: None
//  Outputs: Hides the login error message
///////////////////////////////////////////////////////////////////////////
function clearAuthError() {
  const errEl = document.getElementById("auth-error");
  errEl.style.display = "none";
  errEl.textContent = "";
}

///////////////////////////////////////////////////////////////////////////
//  Function: setAuthMode
//  Inputs: mode — "signin" or "signup"
//  Outputs: Updates the form's button and toggle text to match
///////////////////////////////////////////////////////////////////////////
function setAuthMode(mode) {
  authMode = mode;
  clearAuthError();
  const submitBtn = document.getElementById("auth-submit");
  const toggleText = document.getElementById("auth-toggle-text");
  const toggleLink = document.getElementById("auth-toggle-link");

  if (mode === "signup") {
    submitBtn.textContent = "Create Account";
    toggleText.textContent = "Already have an account?";
    toggleLink.textContent = "Sign in";
  } else {
    submitBtn.textContent = "Sign In";
    toggleText.textContent = "Don't have an account?";
    toggleLink.textContent = "Create one";
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: friendlyAuthErrorMessage
//  Inputs: err (a Firebase auth error)
//  Outputs: Plain-English text for the error codes a user is likely to hit
///////////////////////////////////////////////////////////////////////////
function friendlyAuthErrorMessage(err) {
  const code = err && err.code ? err.code : "";
  switch (code) {
    case "auth/invalid-email":
      return "That doesn't look like a valid email address.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Incorrect email or password.";
    case "auth/email-already-in-use":
      return "An account with that email already exists — try signing in instead.";
    case "auth/weak-password":
      return "Password should be at least 6 characters.";
    case "auth/popup-closed-by-user":
      return "Google sign-in was closed before finishing.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment and try again.";
    case "auth/network-request-failed":
      return "Couldn't reach the server. Check your connection and try again.";
    default:
      return "Something went wrong signing in. Please try again.";
  }
}

document.getElementById("auth-toggle-link").addEventListener("click", (e) => {
  e.preventDefault();
  setAuthMode(authMode === "signin" ? "signup" : "signin");
});

document.getElementById("auth-submit").addEventListener("click", async () => {
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  clearAuthError();

  if (!email || !password) {
    showAuthError("Please enter both an email and a password.");
    return;
  }

  const submitBtn = document.getElementById("auth-submit");
  submitBtn.disabled = true;

  try {
    if (authMode === "signup") {
      await signUpEmail(email, password);
    } else {
      await signInEmail(email, password);
    }
    // onAuthChange (registered at startup) navigates to the home screen.
  } catch (err) {
    console.error("AUTH: sign-in/sign-up failed:", err);
    showAuthError(friendlyAuthErrorMessage(err));
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById("auth-google").addEventListener("click", async () => {
  clearAuthError();
  try {
    await signInGoogle();
  } catch (err) {
    console.error("AUTH: Google sign-in failed:", err);
    showAuthError(friendlyAuthErrorMessage(err));
  }
});

document.getElementById("home-sign-out").addEventListener("click", async () => {
  try {
    await signOutUser();
  } catch (err) {
    console.error("AUTH: sign-out failed:", err);
  }
});
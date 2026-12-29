///////////////////////////////////////////////////////////////////////////
// api.js
//  The one place the app calls the AI worker from. Every request carries the
//  signed-in user's Firebase ID token, which the worker verifies. The SDK
//  refreshes an expired token automatically when getIdToken() is called.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

import { getIdToken } from "./firebase.js";

const WORKER_BASE_URL = "https://plain-band-2d43.oemerson8158.workers.dev";

const REQUEST_TIMEOUT_MS = 90000; // a request with no answer by now is given up on

///////////////////////////////////////////////////////////////////////////
//  Function: postOnce
//  Inputs: path (worker route), body (JSON-serializable), token (or null)
//  Outputs: Promise<Response> — the raw fetch response
//  Summary: Aborts after REQUEST_TIMEOUT_MS so a stuck request can't block
//    the queue.
///////////////////////////////////////////////////////////////////////////
async function postOnce(path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(`${WORKER_BASE_URL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: workerFetch
//  Inputs: path (worker route, e.g. "/lens"), body (JSON-serializable)
//  Outputs: Promise<Response> — the raw fetch response
//  Summary: On a 401 (token expired while the tab sat open), retries once
//    with a fresh token. With no token it still sends, so the worker can
//    explain.
///////////////////////////////////////////////////////////////////////////
async function workerFetch(path, body) {
  let token = null;
  try {
    token = await getIdToken();
  } catch (err) {
    console.warn("API: couldn't get an ID token:", err);
  }

  const response = await postOnce(path, body, token);
  if (response.status !== 401) return response;

  let freshToken = null;
  try {
    freshToken = await getIdToken(true);
  } catch (err) {
    console.warn("API: couldn't refresh the ID token after a 401:", err);
    return response;
  }

  return postOnce(path, body, freshToken);
}

export { workerFetch, WORKER_BASE_URL };
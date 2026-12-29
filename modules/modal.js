///////////////////////////////////////////////////////////////////////////
// modal.js
//  Dialogs, including confirmDialog(), which returns a promise. One is open at a
//  time; Escape or an outside click closes it.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

let modalEl = null;      // the open dialog's overlay, if any
let modalOnClose = null; // called once when the open dialog goes away
let modalOpener = null;  // what had focus before, to give it back

///////////////////////////////////////////////////////////////////////////
//  Function: closeModal
//  Inputs: None
//  Outputs: Removes the open dialog, if any, and calls its onClose callback
//    (once)
///////////////////////////////////////////////////////////////////////////
function closeModal() {
  const onClose = modalOnClose;
  modalOnClose = null;

  if (modalEl) {
    modalEl.remove();
    modalEl = null;
    if (modalOpener && modalOpener.isConnected) modalOpener.focus();
    modalOpener = null;
  }
  if (onClose) onClose();
}

///////////////////////////////////////////////////////////////////////////
//  Function: openModal
//  Inputs: title (string), contentEl (the dialog's body), actions
//    ([{ label, className, onClick(button), autofocus? }], shown as a row of
//    buttons), onClose (optional; called when the dialog closes for any
//    reason, including Escape, a click outside, or being replaced)
//  Outputs: Shows a dialog over the page, replacing any open one
///////////////////////////////////////////////////////////////////////////
function openModal(title, contentEl, actions, onClose = null) {
  closeModal();
  modalOpener = document.activeElement;

  const overlay = document.createElement("div");
  overlay.id = "modal-overlay";
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
  });

  const modal = document.createElement("div");
  modal.className = "modal";
  modal.tabIndex = -1;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-label", title);

  const heading = document.createElement("h3");
  heading.className = "modal-title";
  heading.textContent = title;

  const actionRow = document.createElement("div");
  actionRow.className = "modal-actions";

  let focusTarget = modal;
  actions.forEach(({ label, className, onClick, autofocus }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener("click", () => onClick(btn));
    actionRow.appendChild(btn);
    if (autofocus) focusTarget = btn;
  });

  modal.append(heading, contentEl, actionRow);

  // Tab stays inside the dialog
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const stops = [...modal.querySelectorAll("button, input, select, textarea, a[href], [tabindex='0']")]
      .filter(el => !el.disabled && el.getClientRects().length);
    if (!stops.length) { e.preventDefault(); return; }
    const first = stops[0];
    const last = stops[stops.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === modal)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  });
  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  modalEl = overlay;
  modalOnClose = onClose;
  focusTarget.focus();
}

///////////////////////////////////////////////////////////////////////////
//  Function: confirmDialog
//  Inputs: { title, message, confirmLabel, cancelLabel, danger }
//  Outputs: Promise<boolean> — true if the student confirmed; false if they
//    cancelled, pressed Escape, or clicked outside
//  Summary: Focus starts on Cancel, so a stray Enter never confirms.
///////////////////////////////////////////////////////////////////////////
function confirmDialog({
  title,
  message,
  confirmLabel = "OK",
  cancelLabel = "Cancel",
  danger = false
}) {
  return new Promise(resolve => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const content = document.createElement("div");
    const text = document.createElement("p");
    text.className = "modal-text";
    text.textContent = message;
    content.appendChild(text);

    openModal(
      title,
      content,
      [
        {
          label: cancelLabel,
          className: "btn-secondary",
          autofocus: true,
          onClick: () => { settle(false); closeModal(); }
        },
        {
          label: confirmLabel,
          className: danger ? "btn-danger" : "btn-primary",
          onClick: () => { settle(true); closeModal(); }
        }
      ],
      () => settle(false)
    );
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: alertDialog
//  Inputs: message, title (optional)
//  Outputs: Promise that resolves when the dialog is closed
///////////////////////////////////////////////////////////////////////////
function alertDialog(message, title = "Heads up") {
  return new Promise(resolve => {
    const text = document.createElement("p");
    text.className = "modal-text";
    text.textContent = message;
    openModal(title, text,
      [{ label: "OK", className: "btn-primary", autofocus: true, onClick: closeModal }],
      resolve);
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && modalEl) closeModal();
});

export { openModal, closeModal, confirmDialog, alertDialog };
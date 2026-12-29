///////////////////////////////////////////////////////////////////////////
// popups.js
//  The note and bookmark popups.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////



///////////////////////////////////////////////////////////////////////////
//  Function: showNotePopup
//  Inputs: note ({ id, noteText, ... }), iconElement (the clicked 📝)
//  Outputs: Shows #note-popup in the sidebar, level with the icon, with the
//    note's text and Edit/Delete/Close buttons
//  Summary: Display only; editing and deleting are handled by the buttons'
//    own listeners below.
///////////////////////////////////////////////////////////////////////////
function showNotePopup(note, iconElement) {
  const popup = document.getElementById("note-popup");
  const text = document.getElementById("note-popup-text");

  text.textContent = note.noteText;
  popup.dataset.noteId = note.id;

  const iconRect = iconElement.getBoundingClientRect();
  const sidebar = document.getElementById("tool-pane");
  const sidebarRect = sidebar.getBoundingClientRect();

  // Inside the sidebar, so the popup uses the sidebar's coordinate system.
  if (popup.parentElement !== sidebar) {
    sidebar.appendChild(popup);
  }

  const topOffset = iconRect.top - sidebarRect.top + sidebar.scrollTop;
  const leftOffset = 5;

  popup.style.position = "absolute";
  popup.style.left = `${leftOffset}px`;
  popup.style.top = `${topOffset}px`;

  popup.style.display = "block";
}

///////////////////////////////////////////////////////////////////////////
//  Function: openBookmarkPopup
//  Inputs: bookmark, icon (the clicked 🔖 element)
//  Outputs: Shows the popup, with the bookmark's name and Edit/Delete/Close
//    buttons, next to the icon
///////////////////////////////////////////////////////////////////////////
function openBookmarkPopup(bookmark, icon) {
  const popup = document.getElementById("bookmark-popup");
  const text = document.getElementById("bookmark-popup-text");

  text.textContent = bookmark.name;

  const rect = icon.getBoundingClientRect();
  const paneRect = document.getElementById("tool-pane").getBoundingClientRect();

  popup.style.left = `${rect.right + 10}px`;
  popup.style.top = `${rect.top - paneRect.top}px`;
  popup.style.display = "block";

  popup.dataset.id = bookmark.id;
}

export { showNotePopup, openBookmarkPopup };
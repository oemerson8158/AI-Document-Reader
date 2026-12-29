///////////////////////////////////////////////////////////////////////////
// router.js
//  Shows one top-level screen at a time.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

// Screen name -> container id and display value.
const SCREENS = {
  login: { id: "login-screen", display: "flex" },
  home: { id: "home-screen", display: "block" },
  upload: { id: "upload-screen", display: "block" },
  reader: { id: "reader-screen", display: "flex" }
};

///////////////////////////////////////////////////////////////////////////
//  Function: showScreen
//  Inputs: screenName — a key of SCREENS
//  Outputs: Shows that screen and hides the others
///////////////////////////////////////////////////////////////////////////
function showScreen(screenName) {
  if (!SCREENS[screenName]) {
    console.error(`ROUTER: unknown screen "${screenName}"`);
    return;
  }
  Object.entries(SCREENS).forEach(([name, config]) => {
    const el = document.getElementById(config.id);
    if (el) el.style.display = name === screenName ? config.display : "none";
  });
}

export { showScreen };
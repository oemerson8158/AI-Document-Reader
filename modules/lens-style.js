///////////////////////////////////////////////////////////////////////////
// lens-style.js
//  The colors a lens paints with.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////



///////////////////////////////////////////////////////////////////////////
//  Function: hexToRgba
//  Inputs: hex ("#rrggbb"), alpha (0-1)
//  Outputs: A CSS rgba() string; falls back to light blue for a bad hex
///////////////////////////////////////////////////////////////////////////
function hexToRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = m ? parseInt(m[1], 16) : 0xc0e7ff;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: lensHitStyle
//  Inputs: color (hex), strength ("strong" | "partial")
//  Outputs: Inline CSS for a lens hit
//  Summary: Strong matches are solid; partial matches are a faded wash with
//    a dashed underline, so the two read differently even in a light color.
///////////////////////////////////////////////////////////////////////////
function lensHitStyle(color, strength) {
  if (strength === "strong") {
    return `background-color: ${hexToRgba(color, 1)};`;
  }
  return `background-color: ${hexToRgba(color, 0.4)}; border-bottom: 1px dashed rgba(0, 0, 0, 0.4);`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: lensParagraphColor
//  Inputs: color (hex)
//  Outputs: The background color for a paragraph containing a hit
//  Summary: Deliberately lighter than the partial-match shade, so matching
//    sentences still stand out against it.
///////////////////////////////////////////////////////////////////////////
function lensParagraphColor(color) {
  return hexToRgba(color, 0.15);
}

export { hexToRgba, lensHitStyle, lensParagraphColor };
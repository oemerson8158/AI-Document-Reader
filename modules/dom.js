///////////////////////////////////////////////////////////////////////////
// dom.js
//  Small element builder. Strings become text nodes, never HTML.
//
//  Oliver Emerson - 2025-2026
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: h
//  Inputs: tag, props (attributes; "class" and "text" are special),
//    children (elements, strings, or arrays of them)
//  Outputs: A new element
///////////////////////////////////////////////////////////////////////////
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  });
  children.flat().forEach(child => {
    if (child === null || child === undefined || child === false) return;
    el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  });
  return el;
}

export { h };
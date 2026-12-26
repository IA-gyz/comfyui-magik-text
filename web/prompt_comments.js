// Comment stripping with an offset map, for the Anatomy widget.
//
// Same rules as stripComments() in magik_text_editor.js and strip_comments() in comment_strip.py
// (a `#` as the first non-space character of a line, and /* ... */ blocks, are removed;
// everything else is kept). Additionally returns `map`, where map[i] is the index in the
// original text of the i-th kept character, so a span in the stripped text can be selected
// in the original text. tests/test_web.mjs proves parity between this module and
// the magik_text_editor.js copy; both mirror the backend rules tested by
// tests/test_comment_strip.py.

export function stripCommentsWithMap(text) {
  const src = typeof text === "string" ? text : "";
  const n = src.length;
  const out = [];
  const map = [];
  let i = 0;
  let lineStart = true;
  while (i < n) {
    const c = src[i];
    if (lineStart && c === "#") {
      while (i < n && src[i] !== "\n" && src[i] !== "\r") i++;
      continue;
    }
    if (c === "/" && i + 1 < n && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      // Preserve the original line state while removing a block comment.
      for (let k = i; k < stop; k++) {
        const commented = src[k];
        if (commented === "\n" || commented === "\r") lineStart = true;
        else if (commented !== " " && commented !== "\t") lineStart = false;
      }
      i = stop;
      continue;
    }
    out.push(c);
    map.push(i);
    if (c === "\n" || c === "\r") lineStart = true;
    else if (c !== " " && c !== "\t") lineStart = false;
    i++;
  }
  return { text: out.join(""), map };
}

// [start, end) in the stripped text -> [start, end) in the original text. The range covers any
// comment that sits inside it, which is what "select this item in the panel" should do.
export function originalRange(map, start, end) {
  if (!map.length || start >= end) return [0, 0];
  const s = Math.max(0, Math.min(map.length - 1, start));
  const e = Math.max(s, Math.min(map.length - 1, end - 1));
  return [map[s], map[e] + 1];
}

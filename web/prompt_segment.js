// Prompt segmenter for the "Anatomy" feature (step 1 of the deterministic prompt sorter).
//
// Splits a natural-language prompt (comments already stripped) into clause-sized
// segments. Pure ES module, no DOM, no ComfyUI imports, so it can be unit-tested
// in Node and reused by other Magik features.
//
// Guarantees:
//   * Lossless: every segment is an exact slice of the input (`text === src.slice(start, end)`)
//     and everything outside the segments is only whitespace, delimiters or list markers.
//     No letter or digit of the content is ever dropped, so the classifier can never lose a detail.
//   * Atomic units are never split: (...) [...] {...} groups, <...> tags, "..." quotes,
//     and --flag params (--ar 16:9).
//   * Each segment records the strongest delimiter that preceded it (`before`) and a
//     `group` number: segments joined only by commas share a group, any stronger
//     delimiter (dash, semicolon, newline, sentence end) starts a new one. Later steps
//     use this to merge fragments such as "calm, melancholic and quietly magical".

export const MAX_GROUP_CHARS = 300; // a bracket/quote pair farther apart than this is treated as stray

const RANK = { start: 0, comma: 1, dash: 2, semicolon: 2, newline: 2, sentence: 3, paragraph: 4 };
const ABBREVIATIONS = new Set(["e.g", "i.e", "vs", "approx", "cf", "ca", "mr", "mrs", "ms", "dr", "st", "fig"]);
const CLOSERS = { "(": ")", "[": "]", "{": "}" };

const isSpace = (c) => c !== undefined && /\s/.test(c);
const isDigit = (c) => c !== undefined && c >= "0" && c <= "9";

function findClose(src, i) {
  const open = src[i];
  const close = CLOSERS[open];
  const limit = Math.min(src.length, i + MAX_GROUP_CHARS);
  let depth = 0;
  for (let j = i; j < limit; j++) {
    if (src[j] === open) depth++;
    else if (src[j] === close && --depth === 0) return j;
  }
  return -1;
}

function findQuoteClose(src, i, closeChar) {
  const limit = Math.min(src.length, i + MAX_GROUP_CHARS);
  for (let j = i + 1; j < limit; j++) {
    if (src[j] === "\n") return -1;
    if (src[j] === closeChar) return j;
  }
  return -1;
}

// Returns [start, end) ranges of atomic units that must never be split.
export function protectedRanges(text) {
  const src = typeof text === "string" ? text : "";
  const ranges = [];
  const tag = /<[^<>\n]{1,200}>/y;
  const flag = /--[A-Za-z][\w-]*(?:[ =]\d[\w.:/-]*)?/y;
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    let end = -1;
    if (c === "(" || c === "[" || c === "{") {
      const j = findClose(src, i);
      if (j !== -1) end = j + 1;
    } else if (c === '"') {
      const j = findQuoteClose(src, i, '"');
      if (j !== -1) end = j + 1;
    } else if (c === "\u201c") {
      const j = findQuoteClose(src, i, "\u201d");
      if (j !== -1) end = j + 1;
    } else if (c === "<") {
      tag.lastIndex = i;
      const m = tag.exec(src);
      if (m) end = i + m[0].length;
    } else if (c === "-" && src[i + 1] === "-" && (i === 0 || isSpace(src[i - 1]))) {
      flag.lastIndex = i;
      const m = flag.exec(src);
      if (m) end = i + m[0].length;
    }
    if (end !== -1) {
      ranges.push([i, end]);
      i = end;
    } else {
      i++;
    }
  }
  return ranges;
}

function isAbbreviation(src, dotIndex) {
  let j = dotIndex;
  while (j > 0 && /[A-Za-z.]/.test(src[j - 1])) j--;
  const token = src.slice(j, dotIndex).replace(/^\.+/, "").toLowerCase();
  return ABBREVIATIONS.has(token);
}

function merge(pending, kind) {
  if (kind === "newline" && pending === "newline") return "paragraph";
  if (pending === null) return kind;
  return RANK[kind] > RANK[pending] ? kind : pending;
}

const LIST_MARKER = /[ \t]*(?:[-*\u2022][ \t]+|\d{1,2}[.)][ \t]+)/y;

// Splits `text` into segments: [{ index, start, end, text, before, group }].
export function segment(text) {
  const src = typeof text === "string" ? text : "";
  const n = src.length;
  const prot = new Uint8Array(n);
  for (const [s, e] of protectedRanges(src)) prot.fill(1, s, e);

  const out = [];
  let open = -1; // start of the segment being built, -1 if none
  let last = -1; // index just after its last non-whitespace char
  let pending = null; // strongest delimiter seen since the last closed segment
  let before = "start";
  let group = -1;
  let lineStart = true; // only whitespace seen since the last newline

  const close = () => {
    out.push({ index: out.length, start: open, end: last, text: src.slice(open, last), before, group });
    open = -1;
  };

  let i = 0;
  while (i < n) {
    const c = src[i];

    if (lineStart && open === -1) {
      LIST_MARKER.lastIndex = i;
      const m = LIST_MARKER.exec(src);
      if (m) {
        i += m[0].length;
        lineStart = false;
        continue;
      }
    }

    let kind = null;
    let skip = 1;
    if (!prot[i]) {
      if (c === "\n") {
        kind = "newline";
      } else if (c === "," && !(isDigit(src[i - 1]) && isDigit(src[i + 1]))) {
        kind = "comma";
      } else if (c === ";") {
        kind = "semicolon";
      } else if (c === "." || c === "!" || c === "?") {
        let j = i;
        while (j < n && !prot[j] && (src[j] === "." || src[j] === "!" || src[j] === "?")) j++;
        const endsClause = j >= n || isSpace(src[j]);
        if (endsClause && !(c === "." && j === i + 1 && isAbbreviation(src, i))) {
          kind = "sentence";
          skip = j - i;
        }
      } else if (c === "\u2014") {
        kind = "dash";
      } else if (c === "\u2013" && isSpace(src[i - 1]) && isSpace(src[i + 1])) {
        kind = "dash";
      } else if (c === "-" && (i === 0 || isSpace(src[i - 1]))) {
        const double = src[i + 1] === "-";
        if (isSpace(src[i + (double ? 2 : 1)])) {
          kind = "dash";
          skip = double ? 2 : 1;
        }
      }
    }

    if (kind) {
      if (open !== -1) close();
      pending = merge(pending, kind);
      if (c === "\n") lineStart = true;
      i += skip;
      continue;
    }

    if (isSpace(c)) {
      i++;
      continue;
    }

    if (open === -1) {
      open = i;
      before = pending || "start";
      pending = null;
      if (group === -1 || RANK[before] >= 2) group++;
    }
    last = i + 1;
    lineStart = false;
    i++;
  }
  if (open !== -1) close();
  return out;
}

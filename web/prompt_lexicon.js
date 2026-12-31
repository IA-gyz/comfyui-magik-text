// Lexicon engine for the "Anatomy" prompt sorter: compiles human-editable term lists into the
// regex rules prompt_sort.js runs, merges the shipped defaults with a small user layer, and
// persists that layer (localStorage in the browser, any {getItem,setItem} object in tests).
//
// Pure ES module: no DOM, no ComfyUI imports.
//
// ---- Term syntax (one string per term, case-insensitive, matched as whole words)
//   close-up      a hyphen between letters also matches a space or nothing: close up, closeup
//   sound design  a space also matches a hyphen
//   walk~         inflections: walk, walks, walked, walking (move~ -> moves, moved, moving)
//   bioluminescen*  any letters after the stem (bioluminescent, bioluminescence)
//   #mm  # fps    # is a number (35mm, 24 fps, 2.39)
//   f/#           any other character is literal
// Entries may also carry raw `patterns` (JS regex source strings) as an escape hatch.
//
// ---- Entry
//   { id, section, label, weight, scope, terms: [], patterns: [], enabled?, caseSensitive?, splitBefore? }
//   weight: "strong" (3) | "medium" (2) | "weak" (0.6) | a number
//   scope:  "piece" = the whole clause around the match becomes the item
//           "match" = only the matched text becomes the item (tokens like 4K, 16:9)
//   splitBefore: matches also start a new clause (used for action verbs)
//
// ---- User layer (what gets stored)
//   { version: 1,
//     add:     { [entryId]: { terms: [], patterns: [] } },   extra terms for a shipped entry
//     remove:  { [entryId]: [term, ...] },                   shipped terms to suppress
//     disable: [entryId, ...],                               switch a shipped entry off
//     entries: [entry, ...],                                 entirely new entries
//     lists:   { [listName]: { add: [], remove: [] } },      joiners, avoid_starts, stopwords, ...
//     headers: { add: [{ terms, section, label, inherit }] } }

export const LEXICON_KEY = "magik-text.anatomy-lexicon.v1";
export const LEXICON_REVISION_KEY = `${LEXICON_KEY}.revision`;
export const LEXICON_EVENT = "magik-text-lexicon-changed";
export const SECTIONS = ["scene", "persona", "atmosphere_location", "camera_style", "other", "avoid"];
export const WEIGHTS = { strong: 3, medium: 2, weak: 0.6 };
export const LIST_NAMES = [
  "joiners", "tail_preps", "avoid_starts", "determiners", "stopwords", "tail_stops", "video_cues", "image_cues",
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const isAlnum = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

function chars(str) {
  let out = "";
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "#") out += "\\d+(?:\\.\\d+)?";
    else if (ch === "-" && isAlnum(str[i - 1]) && isAlnum(str[i + 1])) out += "[- ]?";
    else if (ch === "'" || ch === "\u2019") out += "['\u2019]";
    else out += escapeRe(ch);
  }
  return out;
}

function inflected(word) {
  if (/[^aeiou]y$/i.test(word)) return `${chars(word.slice(0, -1))}(?:y|ies|ied|ying)`;
  if (/e$/i.test(word)) return `${chars(word.slice(0, -1))}(?:e|es|ed|ing)`;
  const last = escapeRe(word.slice(-1));
  return `${chars(word)}(?:s|es|ed|ing|${last}ed|${last}ing)?`;
}

// One term -> regex source (without word-boundary guards), or null when empty.
export function termToSource(term) {
  const t = String(term ?? "").trim();
  if (!t) return null;
  return t
    .split(/\s+/)
    .map((word) => {
      if (word.endsWith("~") && word.length > 1) return inflected(word.slice(0, -1));
      if (word.endsWith("*") && word.length > 1) return `${chars(word.slice(0, -1))}\\w*`;
      return chars(word);
    })
    .join("[- ]");
}

const guard = (src) => `(?<!\\w)(?:${src})(?!\\w)`;
const byLengthDesc = (a, b) => b.length - a.length;

// Alternation of terms, longest first, without boundary guards.
function termsSource(terms) {
  return [...new Set(terms.map((t) => String(t).trim()).filter(Boolean))]
    .sort(byLengthDesc)
    .map(termToSource)
    .filter(Boolean)
    .join("|");
}

function termsRegex(terms, flags = "gi") {
  const src = termsSource(terms);
  return src ? new RegExp(guard(src), flags) : null;
}

function weightOf(w) {
  if (typeof w === "number" && Number.isFinite(w) && w > 0) return w;
  if (typeof w === "string" && w in WEIGHTS) return WEIGHTS[w];
  return null;
}

const MAX_PATTERN_LENGTH = 500;
const MAX_PATTERNS_PER_ENTRY = 20;

// User-imported patterns compile verbatim and run on every Anatomy refresh,
// so a catastrophic-backtracking pattern in a shared lexicon would freeze the
// tab — and a stored one re-arms the freeze on every reload. Patterns are
// therefore gated before compiling: bounded length/count, and no group that is
// repeated unboundedly (+, *, {m,}) may itself repeat or branch at its top
// level — the catastrophic shapes are (a+)+, (a*)*b, (a|ab)+, (\s*)*, ...
// This is a heuristic, not a proof of safety; it blocks the known vectors.
function patternProblem(pattern) {
  if (pattern.length > MAX_PATTERN_LENGTH) return "pattern is too long";
  // Blank escapes and character classes so the scanner sees only structure.
  const body = pattern.replace(/\\./g, " ").replace(/\[[^\]]*\]/g, "C");
  const stack = []; // group-body start, after '(' and any "?:" modifier
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "(") {
      let s2 = i + 1;
      if (body[s2] === "?" && body[s2 + 1] !== ")" && ":=!<".includes(body[s2 + 1] ?? "")) s2 += 2;
      stack.push(s2);
      continue;
    }
    if (c !== ")" || !stack.length) continue;
    const start = stack.pop();
    let j = i + 1;
    let unbounded = body[j] === "+" || body[j] === "*";
    if (body[j] === "{") {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(body.slice(j));
      if (m) {
        // {m,n} is a bounded repeat: an inner quantifier can only multiply its
        // work polynomially. Only an open-ended {m,} repeats without limit.
        const upper = m[2] === undefined ? null : m[3] === "" ? Infinity : Number(m[3]);
        unbounded = upper === null || upper === Infinity;
        j += m[0].length;
      }
    }
    if (!unbounded) continue;
    let depth = 0;
    for (let k = start; k < i; k++) {
      const d = body[k];
      if (d === "(") depth++;
      else if (d === ")") depth--;
      else if (d === "+" || d === "*") return "nested quantifier";
      else if (d === "{" && /^\{\d*(,\d*)?\}/.test(body.slice(k))) return "nested quantifier";
      else if (d === "|" && depth === 0) return "alternation inside an unbounded group";
    }
  }
  return null;
}

function patternsWithProblems(patterns, label, problems) {
  if (patterns.length > MAX_PATTERNS_PER_ENTRY) {
    problems.push(`${label}: too many patterns (max ${MAX_PATTERNS_PER_ENTRY})`);
  }
  for (const pattern of patterns) {
    const problem = patternProblem(pattern);
    if (problem) problems.push(`${label}: rejecting unsafe pattern ${JSON.stringify(pattern)} (${problem})`);
  }
  try {
    for (const pattern of patterns) new RegExp(pattern);
  } catch (e) {
    problems.push(`${label}: invalid pattern: ${e.message}`);
  }
  return patterns;
}

// ---------------------------------------------------------------- compile
function entryRegex(entry, errors) {
  const parts = [];
  const src = termsSource(entry.terms || []);
  if (src) parts.push(guard(src));
  for (const p of entry.patterns || []) {
    const problem = patternProblem(p);
    if (problem) {
      errors.push({ where: entry.id, message: `unsafe pattern ${JSON.stringify(p)} rejected (${problem})` });
      continue;
    }
    try {
      new RegExp(p);
      parts.push(`(?:${p})`);
    } catch (e) {
      errors.push({ where: entry.id, message: `invalid pattern ${JSON.stringify(p)}: ${e.message}` });
    }
  }
  if (!parts.length) return null;
  try {
    return new RegExp(parts.join("|"), entry.caseSensitive ? "g" : "gi");
  } catch (e) {
    errors.push({ where: entry.id, message: e.message });
    return null;
  }
}

export function compileLexicon(lex) {
  const errors = [];
  const rules = [];
  const seen = new Set();
  (lex.entries || []).forEach((e, order) => {
    if (!e || e.enabled === false) return;
    if (!e.id || seen.has(e.id)) {
      errors.push({ where: e && e.id, message: "missing or duplicate id" });
      return;
    }
    seen.add(e.id);
    if (!SECTIONS.includes(e.section)) return errors.push({ where: e.id, message: `unknown section "${e.section}"` });
    if (!e.label || typeof e.label !== "string") return errors.push({ where: e.id, message: "missing label" });
    const weight = weightOf(e.weight);
    if (weight === null) return errors.push({ where: e.id, message: `bad weight "${e.weight}"` });
    const re = entryRegex(e, errors);
    if (!re) return undefined;
    rules.push({ id: e.id, section: e.section, label: e.label, scope: e.scope === "match" ? "match" : "piece", weight, re, order, splitBefore: !!e.splitBefore });
    return undefined;
  });

  const list = (name) => ((lex.lists && lex.lists[name]) || []).map((t) => String(t).trim()).filter(Boolean);
  const wordSet = (name) => new Set(list(name).map((t) => t.toLowerCase()));
  const startsWith = (name) => {
    const re = termsRegex(list(name));
    return re ? new RegExp(`^${re.source}`, "i") : /(?!)/;
  };
  const joinerSrc = termsSource(list("joiners"));
  const avoidRe = termsRegex(list("avoid_starts"));

  const headers = [];
  for (const h of lex.headers || []) {
    const re = termsRegex(h.terms || []);
    if (!re || !SECTIONS.includes(h.section) || !h.label) {
      errors.push({ where: "headers", message: `bad header ${JSON.stringify(h && h.terms)}` });
      continue;
    }
    headers.push({ re: new RegExp(`^${re.source}\\s*:\\s*\\S`, "i"), name: String(h.terms[0]), section: h.section, label: h.label, inherit: !!h.inherit });
  }

  return {
    errors,
    rules,
    pieceRules: rules.filter((r) => r.scope === "piece"),
    matchRules: rules.filter((r) => r.scope === "match"),
    verbRules: rules.filter((r) => r.splitBefore),
    threshold: typeof lex.threshold === "number" ? lex.threshold : 2,
    joiners: joinerSrc ? new RegExp(`(?<=\\s)(?:${joinerSrc})(?=\\s)`, "gi") : /(?!)/g,
    tailPreps: (() => {
      const re = termsRegex(list("tail_preps"));
      return re ? new RegExp(`^${re.source}\\s+\\S`, "i") : /(?!)/;
    })(),
    avoidStart: avoidRe
      ? new RegExp(`^(?:(?:and|but|also|please)\\s+)?${avoidRe.source}`, "i")
      : /(?!)/,
    determinerStart: startsWith("determiners"),
    stopwords: wordSet("stopwords"),
    tailStops: wordSet("tail_stops"),
    videoCues: termsRegex(list("video_cues")) || /(?!)/g,
    imageCues: termsRegex(list("image_cues")) || /(?!)/g,
    headers,
  };
}

// ---------------------------------------------------------------- user layer
export function emptyUserLayer() {
  return { version: 1, add: {}, remove: {}, disable: [], entries: [], lists: {}, headers: { add: [] } };
}

const strings = (a) => (Array.isArray(a) ? a.map((x) => String(x).trim()).filter(Boolean) : []);
const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);

function stringsWithProblems(value, label, problems) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.push(`${label} must be an array`);
    return [];
  }
  return value
    .map((entry, index) => {
      if (typeof entry !== "string") problems.push(`${label}[${index}] must be a string`);
      return String(entry).trim();
    })
    .filter(Boolean);
}

function recordField(value, label, problems) {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    problems.push(`${label} must be an object`);
    return {};
  }
  return value;
}

// Normalizes stored/imported data into a user layer and reports every repair.
// Callers can therefore distinguish a valid layer from a lossy sanitization.
export function sanitizeUserLayer(input) {
  const out = emptyUserLayer();
  const problems = [];
  if (!isRecord(input)) {
    if (input !== undefined && input !== null) problems.push("not an object");
    return { layer: out, problems };
  }
  if (input.version !== undefined && input.version !== 1) problems.push(`unsupported version: ${JSON.stringify(input.version)}`);

  const add = recordField(input.add, "add", problems);
  for (const [id, value] of Object.entries(add)) {
    if (!isRecord(value)) {
      problems.push(`add.${id} must be an object`);
      continue;
    }
    out.add[id] = {
      terms: stringsWithProblems(value.terms, `add.${id}.terms`, problems),
      patterns: patternsWithProblems(stringsWithProblems(value.patterns, `add.${id}.patterns`, problems), `add.${id}.patterns`, problems),
    };
  }

  const remove = recordField(input.remove, "remove", problems);
  for (const [id, value] of Object.entries(remove)) {
    if (!Array.isArray(value)) {
      problems.push(`remove.${id} must be an array`);
      continue;
    }
    out.remove[id] = stringsWithProblems(value, `remove.${id}`, problems);
  }
  if (input.disable !== undefined) out.disable = [...new Set(stringsWithProblems(input.disable, "disable", problems))];

  let entries = [];
  if (input.entries !== undefined) {
    if (!Array.isArray(input.entries)) problems.push("entries must be an array");
    else entries = input.entries;
  }
  const ids = new Set();
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || ids.has(entry.id)) {
      problems.push(`entry skipped: ${JSON.stringify(entry && entry.id)}`);
      continue;
    }
    const before = problems.length;
    if (!SECTIONS.includes(entry.section)) problems.push(`entry skipped (unknown section): ${JSON.stringify(entry.id)}`);
    if (typeof entry.label !== "string" || !entry.label.trim()) problems.push(`entry skipped (missing label): ${JSON.stringify(entry.id)}`);
    const weight = entry.weight === undefined ? "medium" : entry.weight;
    if (weightOf(weight) === null) problems.push(`entry skipped (bad weight): ${JSON.stringify(entry.id)}`);
    if (entry.scope !== undefined && entry.scope !== "match" && entry.scope !== "piece") problems.push(`entry skipped (bad scope): ${JSON.stringify(entry.id)}`);
    for (const key of ["enabled", "caseSensitive", "splitBefore"]) {
      if (entry[key] !== undefined && typeof entry[key] !== "boolean") problems.push(`entry skipped (bad ${key}): ${JSON.stringify(entry.id)}`);
    }
    const terms = stringsWithProblems(entry.terms, `entry ${entry.id}.terms`, problems);
    const patterns = patternsWithProblems(stringsWithProblems(entry.patterns, `entry ${entry.id}.patterns`, problems), `entry ${entry.id}.patterns`, problems);
    if (problems.length !== before) continue;
    ids.add(entry.id);
    out.entries.push({
      id: entry.id,
      section: entry.section,
      label: entry.label,
      weight,
      scope: entry.scope === "match" ? "match" : "piece",
      terms,
      patterns,
      ...(entry.enabled === false ? { enabled: false } : {}),
      ...(entry.caseSensitive ? { caseSensitive: true } : {}),
      ...(entry.splitBefore ? { splitBefore: true } : {}),
    });
  }

  const lists = recordField(input.lists, "lists", problems);
  for (const name of LIST_NAMES) {
    const value = lists[name];
    if (value === undefined) continue;
    if (!isRecord(value)) {
      problems.push(`lists.${name} must be an object`);
      continue;
    }
    out.lists[name] = {
      add: stringsWithProblems(value.add, `lists.${name}.add`, problems),
      remove: stringsWithProblems(value.remove, `lists.${name}.remove`, problems),
    };
  }

  const headers = recordField(input.headers, "headers", problems);
  if (headers.add !== undefined && !Array.isArray(headers.add)) problems.push("headers.add must be an array");
  for (const header of Array.isArray(headers.add) ? headers.add : []) {
    if (!isRecord(header)) {
      problems.push(`header skipped: ${JSON.stringify(header && header.terms)}`);
      continue;
    }
    const before = problems.length;
    const terms = stringsWithProblems(header.terms, "header.terms", problems);
    if (!SECTIONS.includes(header.section) || typeof header.label !== "string" || !header.label || !terms.length) {
      problems.push(`header skipped: ${JSON.stringify(header && header.terms)}`);
    }
    if (header.inherit !== undefined && typeof header.inherit !== "boolean") problems.push("header.inherit must be a boolean");
    if (problems.length !== before) continue;
    out.headers.add.push({ terms, section: header.section, label: header.label, inherit: !!header.inherit });
  }
  return { layer: out, problems };
}

const without = (arr, drop) => {
  const d = new Set(drop.map((t) => t.toLowerCase()));
  return arr.filter((t) => !d.has(String(t).toLowerCase()));
};

// Effective lexicon = shipped defaults + user layer. Never mutates its inputs.
export function mergeLexicon(base, userLayer) {
  const { layer } = sanitizeUserLayer(userLayer);
  const disabled = new Set(layer.disable);
  const entries = (base.entries || []).map((e) => {
    const add = layer.add[e.id] || { terms: [], patterns: [] };
    const gone = layer.remove[e.id] || [];
    return {
      ...e,
      terms: [...without(e.terms || [], gone), ...add.terms],
      patterns: [...(e.patterns || []), ...add.patterns],
      ...(disabled.has(e.id) ? { enabled: false } : {}),
    };
  });
  const known = new Set(entries.map((e) => e.id));
  for (const e of layer.entries) if (!known.has(e.id)) entries.push(e);
  const lists = {};
  for (const name of LIST_NAMES) {
    const l = layer.lists[name] || { add: [], remove: [] };
    lists[name] = [...without((base.lists && base.lists[name]) || [], l.remove), ...l.add];
  }
  return { ...base, entries, lists, headers: [...(base.headers || []), ...layer.headers.add] };
}

export function compileWithUser(base, userLayer) {
  return compileLexicon(mergeLexicon(base, userLayer));
}

// ---------------------------------------------------------------- persistence
const userLayerStates = new WeakMap();

function trackUserLayerState(storage, state) {
  if (storage && (typeof storage === "object" || typeof storage === "function")) userLayerStates.set(storage, state);
}

function readUserLayerState(storage, track = true) {
  const state = { layer: emptyUserLayer(), raw: null, revision: null, problems: [], error: "", valid: false, locked: true, readError: false };
  const finish = () => {
    if (track) trackUserLayerState(storage, state);
    return state;
  };
  if (!storage) {
    state.error = "Browser storage is unavailable; the lexicon cannot be saved.";
    state.readError = true;
    return finish();
  }
  let raw;
  let revision;
  try {
    raw = storage.getItem(LEXICON_KEY) ?? null;
  } catch (e) {
    state.error = `Could not read the lexicon: ${e?.message || String(e)}`;
    state.readError = true;
    return finish();
  }
  state.raw = raw;
  try {
    revision = storage.getItem(LEXICON_REVISION_KEY) ?? null;
  } catch (e) {
    state.error = `Could not read the lexicon revision: ${e?.message || String(e)}`;
    state.readError = true;
    return finish();
  }
  state.revision = revision || null;
  if (raw === null) {
    state.valid = true;
    state.locked = false;
    return finish();
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    state.problems = [`invalid JSON: ${e?.message || String(e)}`];
    state.error = `Lexicon data is corrupt: ${state.problems[0]}`;
    return finish();
  }
  let sanitized;
  try {
    sanitized = sanitizeUserLayer(data);
  } catch (e) {
    state.problems = [`sanitize error: ${e?.message || String(e)}`];
    state.error = `Lexicon data needs repair: ${state.problems[0]}`;
    return finish();
  }
  state.layer = sanitized.layer;
  state.problems = sanitized.problems;
  if (state.problems.length) {
    state.error = `Lexicon data needs repair: ${state.problems.join("; ")}`;
    return finish();
  }
  state.valid = true;
  state.locked = false;
  return finish();
}

export function loadUserLayerState(storage) {
  return readUserLayerState(storage, true);
}

// Backwards-compatible layer-only API. Anatomy uses loadUserLayerState() so it
// can display corruption and revision information instead of discarding it.
export function loadUserLayer(storage) {
  return loadUserLayerState(storage).layer;
}

function sameUserLayerSnapshot(a, b) {
  return !!a && !!b && a.raw === b.raw && a.revision === b.revision;
}

function makeUserLayerRevision() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function restoreUserLayerRevision(storage, oldRaw, oldRevision, newRevision) {
  try {
    if ((storage.getItem(LEXICON_KEY) ?? null) !== oldRaw) return;
    if ((storage.getItem(LEXICON_REVISION_KEY) || null) !== newRevision) return;
    if (oldRevision === null) {
      if (typeof storage.removeItem === "function") storage.removeItem(LEXICON_REVISION_KEY);
      else storage.setItem(LEXICON_REVISION_KEY, "");
    } else storage.setItem(LEXICON_REVISION_KEY, oldRevision);
  } catch {
    // Never overwrite an unknown newer revision while attempting cleanup.
  }
}

function writeUserLayerSnapshot(storage, candidate, raw, current) {
  // localStorage has no atomic compare-and-swap. The raw+revision checks narrow
  // the race, but a competing tab can write after the final check and before
  // setItem(); its storage event must trigger a reload/conflict report.
  const revision = makeUserLayerRevision();
  try {
    storage.setItem(LEXICON_REVISION_KEY, revision);
  } catch (e) {
    const currentState = readUserLayerState(storage, false);
    return { ok: false, error: `Could not save the lexicon: ${e?.message || String(e)}`, currentState, conflict: !sameUserLayerSnapshot(currentState, current) };
  }
  let latestRaw;
  let latestRevision;
  try {
    latestRaw = storage.getItem(LEXICON_KEY) ?? null;
    latestRevision = storage.getItem(LEXICON_REVISION_KEY) || null;
  } catch (e) {
    restoreUserLayerRevision(storage, current.raw, current.revision, revision);
    const currentState = readUserLayerState(storage, false);
    return { ok: false, error: `Could not verify the lexicon before saving: ${e?.message || String(e)}`, currentState, conflict: !sameUserLayerSnapshot(currentState, current) };
  }
  if (latestRaw !== current.raw || latestRevision !== revision) {
    const currentState = readUserLayerState(storage, false);
    return { ok: false, conflict: true, error: "The lexicon changed while saving; reload before retrying.", currentState };
  }
  try {
    storage.setItem(LEXICON_KEY, raw);
  } catch (e) {
    restoreUserLayerRevision(storage, current.raw, current.revision, revision);
    const currentState = readUserLayerState(storage, false);
    return {
      ok: false,
      error: `Could not save the lexicon: ${e?.message || String(e)}`,
      currentState,
      conflict: !sameUserLayerSnapshot(currentState, current),
    };
  }
  return {
    ok: true,
    raw,
    revision,
    state: { ...current, layer: candidate, raw, revision, problems: [], error: "", valid: true, locked: false, readError: false },
  };
}

// Detailed form used by Anatomy for rollback/conflict UI. The boolean wrapper
// below remains available to existing pure callers.
export function saveUserLayerResult(storage, layer, expected, options = {}) {
  options = options || {};
  let sanitized;
  try {
    sanitized = sanitizeUserLayer(layer);
  } catch (e) {
    return { ok: false, error: `Could not sanitize the lexicon: ${e?.message || String(e)}` };
  }
  if (sanitized.problems.length) {
    return { ok: false, error: `Invalid lexicon: ${sanitized.problems.join("; ")}`, problems: sanitized.problems };
  }
  if (!storage) return { ok: false, error: "Browser storage is unavailable; the lexicon cannot be saved." };
  let base = expected;
  if (!base && userLayerStates.has(storage)) base = userLayerStates.get(storage);
  if (!base) base = readUserLayerState(storage, false);
  if (base.readError) return { ok: false, error: base.error || "The lexicon snapshot is unavailable." };
  const current = readUserLayerState(storage, false);
  if (current.readError) return { ok: false, error: current.error, currentState: current };
  if (!sameUserLayerSnapshot(current, base)) {
    return { ok: false, conflict: true, error: "The lexicon changed in another tab; reload before saving.", currentState: current };
  }
  if ((base.locked || current.locked) && !options.force) {
    return { ok: false, error: base.error || current.error || "The lexicon must be repaired before saving.", currentState: current };
  }
  if (!current.valid && !options.force) {
    return { ok: false, error: current.error || "The lexicon must be repaired before saving.", currentState: current };
  }
  let raw;
  try {
    raw = JSON.stringify(sanitized.layer);
  } catch (e) {
    return { ok: false, error: `Could not serialize the lexicon: ${e?.message || String(e)}` };
  }
  const result = writeUserLayerSnapshot(storage, sanitized.layer, raw, current);
  if (result.ok) {
    trackUserLayerState(storage, result.state);
    return { ...result, layer: sanitized.layer };
  }
  return result;
}

// Boolean convenience wrapper: returns only ok/fail. Anatomy and any caller
// that must distinguish a conflict from a write error uses saveUserLayerResult().
export function saveUserLayer(storage, layer, expected, options) {
  return saveUserLayerResult(storage, layer, expected, options).ok;
}

export const exportUserLayer = (layer) => JSON.stringify(sanitizeUserLayer(layer).layer, null, 2);

export function importUserLayer(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, layer: emptyUserLayer(), problems: [`invalid JSON: ${e?.message || String(e)}`] };
  }
  const { layer, problems } = sanitizeUserLayer(data);
  return { ok: problems.length === 0, layer, problems };
}

// Adds one term to a shipped entry (or a user entry); returns a new layer.
export function addTerm(layer, entryId, term) {
  const next = sanitizeUserLayer(layer).layer;
  const t = String(term).trim();
  if (!t) return next;
  const own = next.entries.find((e) => e.id === entryId);
  if (own) {
    if (!own.terms.includes(t)) own.terms.push(t);
    return next;
  }
  const slot = next.add[entryId] || (next.add[entryId] = { terms: [], patterns: [] });
  if (!slot.terms.includes(t)) slot.terms.push(t);
  next.remove[entryId] = (next.remove[entryId] || []).filter((x) => x.toLowerCase() !== t.toLowerCase());
  if (!next.remove[entryId].length) delete next.remove[entryId];
  return next;
}

// Removes a term: drops it from the user's own additions, or suppresses it if it ships by default.
export function removeTerm(layer, entryId, term, base) {
  const next = sanitizeUserLayer(layer).layer;
  const t = String(term).trim();
  const own = next.entries.find((e) => e.id === entryId);
  if (own) own.terms = own.terms.filter((x) => x !== t);
  const slot = next.add[entryId];
  if (slot) {
    slot.terms = slot.terms.filter((x) => x !== t);
    if (!slot.terms.length && !slot.patterns.length) delete next.add[entryId];
  }
  const shipped = base && (base.entries || []).find((e) => e.id === entryId);
  if (shipped && (shipped.terms || []).some((x) => x.toLowerCase() === t.toLowerCase())) {
    next.remove[entryId] = [...new Set([...(next.remove[entryId] || []), t])];
  }
  return next;
}

// ---------------------------------------------------------------- editor helpers
// Terms of `entry` whose pattern matches `text` exactly: used to turn "this word matched" into
// "remove this term" (e.g. matched "cliffs" -> term "cliff~").
export function termsMatching(entry, text) {
  const t = String(text ?? "").trim();
  if (!t || !entry) return [];
  return (entry.terms || []).filter((term) => {
    const src = termToSource(term);
    return src && new RegExp(`^(?:${src})$`, "i").test(t);
  });
}

// Flat description of every entry for the editor: where each term comes from and whether it is
// switched off. Shipped entries come first (in shipped order), then the user's own.
export function lexiconView(base, userLayer) {
  const { layer } = sanitizeUserLayer(userLayer);
  const disabled = new Set(layer.disable);
  const view = [];
  for (const e of base.entries || []) {
    const gone = new Set((layer.remove[e.id] || []).map((t) => t.toLowerCase()));
    const add = layer.add[e.id] || { terms: [], patterns: [] };
    view.push({
      id: e.id, section: e.section, label: e.label, weight: e.weight, scope: e.scope === "match" ? "match" : "piece",
      enabled: e.enabled !== false && !disabled.has(e.id), user: false, splitBefore: !!e.splitBefore,
      terms: [
        ...(e.terms || []).map((term) => ({ term, origin: "default", removed: gone.has(term.toLowerCase()) })),
        ...add.terms.map((term) => ({ term, origin: "user", removed: false })),
      ],
      patterns: (e.patterns || []).length + add.patterns.length,
    });
  }
  for (const e of layer.entries) {
    view.push({
      id: e.id, section: e.section, label: e.label, weight: e.weight, scope: e.scope, enabled: e.enabled !== false, user: true,
      splitBefore: !!e.splitBefore, terms: e.terms.map((term) => ({ term, origin: "user", removed: false })), patterns: e.patterns.length,
    });
  }
  return view;
}

export function setEntryEnabled(layer, entryId, enabled) {
  const next = sanitizeUserLayer(layer).layer;
  const own = next.entries.find((e) => e.id === entryId);
  if (own) {
    if (enabled) delete own.enabled;
    else own.enabled = false;
    return next;
  }
  const rest = next.disable.filter((id) => id !== entryId);
  next.disable = enabled ? rest : [...rest, entryId];
  return next;
}

// Adds a user-defined entry. Returns { layer, id, problems }; on problems the layer is unchanged.
export function addEntry(layer, entry) {
  const next = sanitizeUserLayer(layer).layer;
  const problems = [];
  const label = String((entry && entry.label) || "").trim();
  if (!entry || !SECTIONS.includes(entry.section)) problems.push("choose a section");
  if (!label) problems.push("a label is required");
  const weight = entry && entry.weight !== undefined ? entry.weight : "medium";
  if (weightOf(weight) === null) problems.push(`bad weight "${weight}"`);
  const terms = strings(entry && entry.terms);
  const patterns = strings(entry && entry.patterns);
  for (const pattern of patterns) {
    const problem = patternProblem(pattern);
    if (problem) problems.push(`rejecting unsafe pattern ${JSON.stringify(pattern)} (${problem})`);
  }
  if (!terms.length && !patterns.length) problems.push("add at least one term");
  if (problems.length) return { layer: next, id: null, problems };
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "entry";
  let id = `user.${slug}`;
  for (let n = 2; next.entries.some((e) => e.id === id); n++) id = `user.${slug}-${n}`;
  next.entries.push({
    id, section: entry.section, label, weight, scope: entry.scope === "match" ? "match" : "piece", terms, patterns,
    ...(entry.splitBefore ? { splitBefore: true } : {}),
  });
  return { layer: next, id, problems: [] };
}

export function removeEntry(layer, entryId) {
  const next = sanitizeUserLayer(layer).layer;
  next.entries = next.entries.filter((e) => e.id !== entryId);
  return next;
}

// Undoes removeTerm for a shipped term (it must not become a second, user-added copy).
export function restoreTerm(layer, entryId, term) {
  const next = sanitizeUserLayer(layer).layer;
  const t = String(term).trim().toLowerCase();
  const left = (next.remove[entryId] || []).filter((x) => x.toLowerCase() !== t);
  if (left.length) next.remove[entryId] = left;
  else delete next.remove[entryId];
  return next;
}

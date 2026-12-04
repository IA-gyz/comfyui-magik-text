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

// ---------------------------------------------------------------- compile
function entryRegex(entry, errors) {
  const parts = [];
  const src = termsSource(entry.terms || []);
  if (src) parts.push(guard(src));
  for (const p of entry.patterns || []) {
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

// Normalizes whatever was stored/imported into a valid user layer; problems are reported, never thrown.
export function sanitizeUserLayer(input) {
  const out = emptyUserLayer();
  const problems = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    if (input !== undefined && input !== null) problems.push("not an object");
    return { layer: out, problems };
  }
  for (const [id, v] of Object.entries(input.add || {})) {
    out.add[id] = { terms: strings(v && v.terms), patterns: strings(v && v.patterns) };
  }
  for (const [id, v] of Object.entries(input.remove || {})) out.remove[id] = strings(v);
  out.disable = [...new Set(strings(input.disable))];
  const ids = new Set();
  for (const e of Array.isArray(input.entries) ? input.entries : []) {
    if (!e || typeof e !== "object" || !e.id || ids.has(e.id)) {
      problems.push(`entry skipped: ${JSON.stringify(e && e.id)}`);
      continue;
    }
    if (!SECTIONS.includes(e.section) || !String(e.label || "").trim() || weightOf(e.weight ?? "medium") === null) {
      problems.push(`entry skipped (needs a valid section, label and weight): ${JSON.stringify(e.id)}`);
      continue;
    }
    ids.add(e.id);
    out.entries.push({
      id: String(e.id), section: e.section, label: String(e.label || ""), weight: e.weight ?? "medium",
      scope: e.scope === "match" ? "match" : "piece", terms: strings(e.terms), patterns: strings(e.patterns),
      ...(e.enabled === false ? { enabled: false } : {}), ...(e.caseSensitive ? { caseSensitive: true } : {}), ...(e.splitBefore ? { splitBefore: true } : {}),
    });
  }
  for (const name of LIST_NAMES) {
    const l = input.lists && input.lists[name];
    if (l) out.lists[name] = { add: strings(l.add), remove: strings(l.remove) };
  }
  for (const h of (input.headers && Array.isArray(input.headers.add)) ? input.headers.add : []) {
    if (h && SECTIONS.includes(h.section) && h.label && strings(h.terms).length) {
      out.headers.add.push({ terms: strings(h.terms), section: h.section, label: String(h.label), inherit: !!h.inherit });
    } else problems.push(`header skipped: ${JSON.stringify(h && h.terms)}`);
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
export function loadUserLayer(storage) {
  try {
    const raw = storage && storage.getItem(LEXICON_KEY);
    return raw ? sanitizeUserLayer(JSON.parse(raw)).layer : emptyUserLayer();
  } catch {
    return emptyUserLayer();
  }
}

export function saveUserLayer(storage, layer) {
  try {
    storage.setItem(LEXICON_KEY, JSON.stringify(sanitizeUserLayer(layer).layer));
    return true;
  } catch {
    return false;
  }
}

export const exportUserLayer = (layer) => JSON.stringify(sanitizeUserLayer(layer).layer, null, 2);

export function importUserLayer(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, layer: emptyUserLayer(), problems: [`invalid JSON: ${e.message}`] };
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

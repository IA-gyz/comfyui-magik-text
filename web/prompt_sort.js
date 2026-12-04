// Deterministic prompt sorter for the "Anatomy" feature (no LLM).
//
// Classifies all six sections from an editable lexicon (see prompt_lexicon.js / prompt_sort_lexicon.js).
// Text no rule recognizes is returned in `unsorted` (never dropped).
//
// sortPrompt(text) -> {
//   prompt_type: "image" | "video" | "unclear",
//   summary: "",                                  // an LLM-free summary is not attempted yet
//   sections: { scene, persona, atmosphere_location, camera_style, other, avoid: [item] },
//   unsorted: [item],                             // text no rule recognized
// }
// item = { label, text, display, start, end, why }   text = exact slice of the input (start/end index into it);
//                                                display = text without a leading connector, for the UI
//                                                why = [{ rule, text }]: the lexicon entry (or context rule) and matched words
//
// Pipeline per comma-level segment (see prompt_segment.js):
//   1. A segment that starts with an exclusion cue ("no ...", "avoid ...") is one avoid item.
//   2. Token rules (scope "match": 4K, 16:9, 8-second, quality tags, ...) are carved out.
//   3. The remaining text is split at joiner words (with, while, at, and ...) unless a rule
//      match straddles the joiner; each piece is scored against the clause rules.
//   4. Weakly scored pieces adopt the section of the item right before them in the same
//      comma group ("the mood calm, melancholic and quietly magical").
//   5. Short "and ..." tails are glued to the previous item, stopword-only leftovers are
//      absorbed into a neighbor, and adjacent items with the same label are merged.

import { segment } from "./prompt_segment.js";
import { compileLexicon } from "./prompt_lexicon.js";
import { DEFAULT_LEXICON } from "./prompt_sort_lexicon.js";

export const SECTION_KEYS = ["scene", "persona", "atmosphere_location", "camera_style", "other", "avoid"];

const SCORED_SECTIONS = ["camera_style", "atmosphere_location", "other", "scene", "persona"]; // tie-break order

let defaultCompiled = null;
export function defaultLexicon() {
  return defaultCompiled || (defaultCompiled = compileLexicon(DEFAULT_LEXICON));
}
// Accepts a compiled lexicon, a raw lexicon object, or nothing (the shipped default).
const resolveLexicon = (lexicon) => (!lexicon ? defaultLexicon() : lexicon.rules ? lexicon : compileLexicon(lexicon));

function collect(text, rules) {
  const out = [];
  for (const rule of rules) {
    for (const m of text.matchAll(rule.re)) {
      if (m[0].length) out.push({ rule, start: m.index, end: m.index + m[0].length });
    }
  }
  return out;
}

// Narrows [a, b) to exclude surrounding whitespace; null if nothing is left.
function trimRange(str, a, b) {
  while (a < b && /\s/.test(str[a])) a++;
  while (b > a && /\s/.test(str[b - 1])) b--;
  return a < b ? [a, b] : null;
}

// Token rules: non-overlapping, strongest (then longest, then earliest) first.
function pickCarves(lx, t) {
  const found = collect(t, lx.matchRules).sort(
    (x, y) =>
      y.rule.weight - x.rule.weight ||
      y.end - y.start - (x.end - x.start) ||
      x.start - y.start ||
      x.rule.order - y.rule.order,
  );
  const kept = [];
  for (const c of found) {
    if (!kept.some((k) => c.start < k.end && c.end > k.start)) kept.push(c);
  }
  return kept.sort((x, y) => x.start - y.start);
}

// Scores one clause. Each rule counts once (weak rules up to three distinct words). Returns
// { section, label } when the best section reaches the threshold, { section: null, weakSection,
// weakLabel } for a weak hint, or { section: null }.
function classifyPiece(lx, text) {
  const words = new Map(); // rule id -> { rule, distinct matched words (lower-case key -> original) }
  for (const m of collect(text, lx.pieceRules)) {
    const entry = words.get(m.rule.id) || { rule: m.rule, found: new Map() };
    const hit = text.slice(m.start, m.end);
    entry.found.set(hit.toLowerCase(), hit);
    words.set(m.rule.id, entry);
  }
  const score = {};
  const best = {};
  for (const { rule, found } of words.values()) {
    // A weak rule counts up to 3 distinct words (3 x 0.6 stays below the threshold).
    score[rule.section] = (score[rule.section] || 0) + rule.weight * (rule.weight < 1 ? Math.min(3, found.size) : 1);
    const b = best[rule.section];
    if (!b || rule.weight > b.weight || (rule.weight === b.weight && rule.order < b.order)) best[rule.section] = rule;
  }
  let top = null;
  for (const s of SCORED_SECTIONS) {
    if (score[s] && (top === null || score[s] > score[top])) top = s;
  }
  if (top === null) return { section: null };
  // which entries (and which matched words) produced the winning score, for the "why this label" UI
  const why = [];
  for (const { rule, found } of words.values()) {
    if (rule.section === top) for (const hit of found.values()) why.push({ rule: rule.id, text: hit });
  }
  if (score[top] >= lx.threshold) return { section: top, label: best[top].label, why };
  return { section: null, weakSection: top, weakLabel: best[top].label, why };
}

// Splits text[s, e) at joiner words and action verbs that no clause rule straddles; returns
// classified pieces with offsets relative to `t`.
function splitFragment(lx, t, s, e) {
  const frag = t.slice(s, e);
  const matches = collect(frag, lx.pieceRules);
  const straddled = (at) => matches.some((x) => x.start < at && x.end > at);
  const cuts = new Set([0]);
  for (const m of frag.matchAll(lx.joiners)) {
    if (!straddled(m.index)) cuts.add(m.index);
  }
  for (const rule of lx.verbRules) {
    for (const m of frag.matchAll(rule.re)) {
      let at = m.index;
      if (at === 0 || !/\s/.test(frag[at - 1])) continue;
      if (matches.some((x) => !x.rule.splitBefore && x.start <= at && x.end > at)) continue; // "slow push-in"
      // "slowly pushes in": the adverb stays with its verb.
      for (;;) {
        const before = /(\S+)\s+$/.exec(frag.slice(0, at));
        if (!before || !/ly$/i.test(before[1])) break;
        at -= before[0].length;
      }
      if (/\bto\s+$/i.test(frag.slice(0, at))) continue; // "starts to laugh": the infinitive stays with its phrase
      if (at > 0 && !straddled(at)) cuts.add(at);
    }
  }
  const points = [...cuts, frag.length].sort((a, b) => a - b);
  const items = [];
  for (let k = 0; k < points.length - 1; k++) {
    const range = trimRange(frag, points[k], points[k + 1]);
    if (!range) continue;
    const [a, b] = range;
    items.push({ start: s + a, end: s + b, ...classifyPiece(lx, frag.slice(a, b)) });
  }
  return items;
}

// Raw items for one segment, absolute offsets, in document order.
function analyzeSegment(lx, seg) {
  const t = seg.text;
  const cue = lx.avoidStart.exec(t);
  if (cue) return [{ start: seg.start, end: seg.end, section: "avoid", label: "Avoid", why: [{ rule: "list:avoid_starts", text: cue[0].trim() }] }];

  const rel = [];
  let pos = 0;
  const addFragment = (a, b) => {
    const range = trimRange(t, a, b);
    if (range) rel.push(...splitFragment(lx, t, range[0], range[1]));
  };
  for (const c of pickCarves(lx, t)) {
    addFragment(pos, c.start);
    rel.push({ start: c.start, end: c.end, section: c.rule.section, label: c.rule.label, token: true, why: [{ rule: c.rule.id, text: t.slice(c.start, c.end) }] });
    pos = c.end;
  }
  addFragment(pos, t.length);
  return rel.map((it) => ({ ...it, start: it.start + seg.start, end: it.end + seg.start }));
}

const wordsOf = (s) => s.toLowerCase().match(/[\p{L}\p{N}'\u2019-]+/gu) || [];
const isActor = (it) => it.section === "persona" || it.section === "scene";

// Glue tails, name subjects, absorb stopword-only leftovers, merge same-label neighbors.
function postprocess(lx, src, items) {
  const list = items.slice();

  // "ambient sound of lapping water | and distant gulls"   -> one item (short "and ..." tail)
  // "the glow reflecting | on his face"                     -> one item (preposition tail of a participle)
  // "climbs | through the hatch", "a courier | in a jacket" -> persona/scene keep their prepositional tails
  for (let k = 1; k < list.length; k++) {
    const it = list[k];
    const prev = list[k - 1];
    // A persona tail ("on his face") may also join a non-persona clause that ends in a participle;
    // a scene participle ("rising off the waves") joins the atmosphere clause it modifies ("mist").
    const text0 = src.slice(it.start, it.end);
    const participle = it.section === "scene" && !it.token && prev.section === "atmosphere_location" && /^[\p{L}]+ing\b/iu.test(text0);
    if (!prev.section || (it.section && !participle && !(it.section === "persona" && !isActor(prev)))) continue;
    const text = text0;
    const words = wordsOf(text);
    let glue = false;
    if (participle) {
      glue = words.length <= 8;
    } else if (it.section) {
      const lead = wordsOf(src.slice(prev.start, prev.end));
      glue = lx.tailPreps.test(text) && words.length <= 5 && /ing$/.test(lead[lead.length - 1] || "");
    } else if (/^(?:and|or)\s+\S/i.test(text)) {
      glue = words.length - 1 <= 6 && !lx.tailStops.has(words[1]);
    } else if (lx.tailPreps.test(text)) {
      const lead = wordsOf(src.slice(prev.start, prev.end));
      glue = (words.length <= 5 && /ing$/.test(lead[lead.length - 1] || "")) || (isActor(prev) && words.length <= 10);
    }
    if (!glue) continue;
    prev.end = it.end;
    list.splice(k, 1);
    k--;
  }

  // "A courier | climbs through the hatch": a short noun phrase in front of a persona/scene clause is the subject.
  for (let k = 0; k < list.length - 1; k++) {
    const it = list[k];
    if (it.section || !isActor(list[k + 1])) continue;
    const text = src.slice(it.start, it.end);
    if (lx.determinerStart.test(text) && wordsOf(text).length <= 3) {
      it.section = "persona";
      it.label = "Subject";
      it.why = [{ rule: "context:subject", text: "named by the persona/scene clause that follows" }];
    }
  }

  // "a | highly detailed" -> "a highly detailed";  "as she | kneels ..." -> "as she kneels ..."
  for (let k = 0; k < list.length; k++) {
    const it = list[k];
    if (it.section) continue;
    const words = wordsOf(src.slice(it.start, it.end));
    if (!words.length || !words.every((w) => lx.stopwords.has(w))) continue;
    const next = list[k + 1];
    const prev = list[k - 1];
    if (next && next.section) {
      next.start = it.start;
      list.splice(k, 1);
      k--;
    } else if (prev && prev.section) {
      prev.end = it.end;
      list.splice(k, 1);
      k--;
    }
  }

  return mergeAdjacent(list);
}

// Adjacent unsorted pieces, or adjacent pieces with the same section and label, become one.
function mergeAdjacent(list) {
  const merged = [];
  for (const it of list) {
    const last = merged[merged.length - 1];
    if (last && last.section === it.section && (!it.section || last.label === it.label)) {
      last.end = it.end;
      last.why = [...(last.why || []), ...(it.why || []).filter((w) => !(last.why || []).some((x) => x.rule === w.rule && x.text === w.text))];
    } else merged.push({ ...it });
  }
  return merged;
}

// Text for the UI: the exact span minus one leading connector ("of a lone knight" -> "a lone knight").
// Tokens, references, style references, timing and avoid items keep their exact text.
const CONNECTORS = /^(?:of|and|or|but|with|while|as|at|in|on|to|then)\s+(?=\S)/i;
const KEEP_EXACT = new Set(["Avoid", "Style reference", "Reference", "Timing", "Timecode", "Beat"]);
function displayText(text, item) {
  if (item.token || KEEP_EXACT.has(item.label) || item.section === "avoid") return text;
  return text.replace(CONNECTORS, "");
}

export function detectPromptType(text, lexicon) {
  const lx = resolveLexicon(lexicon);
  const src = typeof text === "string" ? text : "";
  const video = (src.match(lx.videoCues) || []).length;
  const image = (src.match(lx.imageCues) || []).length;
  if (video > image) return "video";
  if (image > video) return "image";
  return "unclear";
}

const LINE_BREAKS = new Set(["sentence", "paragraph", "newline"]);

export function sortPrompt(text, lexicon) {
  const lx = resolveLexicon(lexicon);
  const src = typeof text === "string" ? text : "";
  const sections = Object.fromEntries(SECTION_KEYS.map((k) => [k, []]));
  const unsorted = [];
  let prev = null; // last item of the previous segment
  let ctx = null; // active header ("Audio: ...") until the next sentence or line

  for (const seg of segment(src)) {
    const startsLine = seg.before === "start" || LINE_BREAKS.has(seg.before);
    if (startsLine) ctx = null;
    const header = startsLine ? lx.headers.find((h) => h.re.test(seg.text)) || null : null;
    if (header) ctx = header.inherit ? header : null;

    let items = analyzeSegment(lx, seg);
    for (const it of items) it.group = seg.group;
    const whole = (section, label, why) => [{ start: seg.start, end: seg.end, section, label, group: seg.group, why: [why] }];

    // Lists that continue until the sentence ends.
    if (prev && prev.group === seg.group && !lx.determinerStart.test(seg.text)) {
      if (prev.section === "avoid") items = whole("avoid", "Avoid", { rule: "context:list", text: "continues the avoid list" }); // "no gore, cheap horror, or ..."
      else if (prev.label === "Reference") items = whole("other", "Reference", { rule: "context:list", text: "continues the reference list" }); // "Use Image 1 for the mood, location, ..."
    }

    // A weak hint is accepted when the item right before it has the same section and label
    // (same comma group; sound lists may continue across sentences).
    const accepts = (nb, it) =>
      nb && nb.section === it.weakSection && nb.label === it.weakLabel &&
      (nb.group === seg.group || nb.label === "Audio");
    let before = prev;
    for (const it of items) {
      if (!it.section && it.weakSection && accepts(before, it)) {
        it.section = it.weakSection;
        it.label = it.weakLabel;
      }
      before = it;
    }
    for (let k = items.length - 2; k >= 0; k--) {
      const it = items[k];
      const next = items[k + 1];
      if (!it.section && it.weakSection && next.section === it.weakSection && next.label === it.weakLabel &&
          /^(?:and|or)\s/i.test(src.slice(next.start, next.end))) {
        it.section = it.weakSection;
        it.label = it.weakLabel;
      }
    }

    items = postprocess(lx, src, items);

    // Header context: what is unclassified (or only guessed as persona/scene) belongs to the header's section.
    const hdr = header || ctx;
    if (hdr) {
      const actorHeader = hdr.section === "persona" || hdr.section === "scene";
      for (const it of items) {
        if (!it.section || (!actorHeader && isActor(it) && !it.token)) {
          it.section = hdr.section;
          it.label = hdr.label;
          it.why = [{ rule: "header", text: `${hdr.name}:` }];
        }
      }
      items = mergeAdjacent(items);
    }
    for (const it of items) it.group = seg.group;
    prev = items[items.length - 1] || prev;

    for (const it of items) {
      const exact = src.slice(it.start, it.end);
      const entry = { label: it.section ? it.label : "", text: exact, display: displayText(exact, it), start: it.start, end: it.end, why: it.section ? it.why || [] : [] };
      (it.section ? sections[it.section] : unsorted).push(entry);
    }
  }

  return { prompt_type: detectPromptType(src, lx), summary: "", sections, unsorted };
}

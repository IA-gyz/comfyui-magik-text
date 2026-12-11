// Styles for the Anatomy widget. Everything is scoped under .magik-ana and scales with the node's
// global UI size (--magik-ui-scale), like the Magik Text editor. Section colors follow a
// colour-blind-safe palette and only mark identity; text stays in the theme's own colors.
export const ANATOMY_CSS = `
.magik-ana {
  --u: var(--magik-ui-scale, 1);
  --ana-bg: var(--comfy-menu-bg, #262626);
  --ana-bg2: var(--comfy-input-bg, #1e1e1e);
  --ana-fg: var(--fg-color, #ddd);
  --ana-line: var(--border-color, #444);
  --ana-muted: color-mix(in srgb, var(--ana-fg) 58%, transparent);
  --ana-scene: #56b4e9;
  --ana-persona: #e69f00;
  --ana-atmosphere_location: #009e73;
  --ana-camera_style: #cc79a7;
  --ana-other: #d4b94a;
  --ana-avoid: #8b949e;
  --ana-unsorted: #6d7480;
  position: fixed;
  z-index: 10000;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  min-width: min(calc(320px * var(--u)), 96vw);
  min-height: min(calc(220px * var(--u)), 94vh);
  max-width: 96vw;
  max-height: 94vh;
  resize: both;
  overflow: hidden;
  background: var(--ana-bg);
  color: var(--ana-fg);
  border: 1px solid var(--ana-line);
  border-radius: calc(8px * var(--u));
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.55);
  font: calc(12px * var(--u)) / 1.45 system-ui, sans-serif;
}
.magik-ana * { box-sizing: border-box; }
.magik-ana button, .magik-ana select, .magik-ana input, .magik-ana textarea {
  font: inherit; color: inherit;
}
.magik-ana button {
  background: transparent; border: 1px solid var(--ana-line); border-radius: calc(4px * var(--u));
  padding: calc(1px * var(--u)) calc(7px * var(--u)); cursor: pointer;
}
.magik-ana button { white-space: nowrap; }
.magik-ana button:hover { background: color-mix(in srgb, var(--ana-fg) 12%, transparent); }
.magik-ana button.on { background: color-mix(in srgb, var(--ana-fg) 20%, transparent); border-color: var(--ana-fg); }
.magik-ana input, .magik-ana select, .magik-ana textarea {
  background: var(--ana-bg2); border: 1px solid var(--ana-line); border-radius: calc(4px * var(--u));
  padding: calc(2px * var(--u)) calc(6px * var(--u)); min-width: 0;
}
.magik-ana-head {
  display: flex; align-items: center; gap: calc(6px * var(--u)); flex: 0 0 auto; cursor: move;
  padding: calc(5px * var(--u)) calc(8px * var(--u)); border-bottom: 1px solid var(--ana-line);
}
.magik-ana-title { flex: 1 1 auto; min-width: 0; font-weight: 700; font-size: calc(13px * var(--u)); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.magik-ana-badge { flex: 0 0 auto; border: 1px solid var(--ana-line); border-radius: 999px; padding: 0 calc(8px * var(--u)); color: var(--ana-muted); }
.magik-ana-tabs { display: flex; gap: calc(2px * var(--u)); flex: 0 0 auto; padding: calc(4px * var(--u)) calc(8px * var(--u)) 0; border-bottom: 1px solid var(--ana-line); }
.magik-ana-tabs button { border-bottom: none; border-radius: calc(4px * var(--u)) calc(4px * var(--u)) 0 0; }
.magik-ana-sub { flex: 0 0 auto; display: flex; align-items: center; gap: calc(8px * var(--u)); padding: calc(4px * var(--u)) calc(8px * var(--u)); color: var(--ana-muted); }
.magik-ana-sub .grow { flex: 1 1 auto; min-width: 0; }
.magik-ana-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: calc(8px * var(--u)); display: flex; flex-direction: column; gap: calc(8px * var(--u)); }
.magik-ana-empty, .magik-ana-note { color: var(--ana-muted); padding: calc(6px * var(--u)) 0; }
.magik-ana-status { color: var(--ana-fg); background: color-mix(in srgb, #009e73 25%, transparent); border-radius: calc(4px * var(--u)); padding: calc(2px * var(--u)) calc(8px * var(--u)); }
.magik-ana-error { background: color-mix(in srgb, #d55e00 28%, transparent); border-radius: calc(4px * var(--u)); padding: calc(4px * var(--u)) calc(8px * var(--u)); }

.magik-ana-card { --c: var(--ana-unsorted); border: 1px solid var(--ana-line); border-top: calc(3px * var(--u)) solid var(--c); border-radius: calc(6px * var(--u)); background: var(--ana-bg2); }
.magik-ana-card[data-s="scene"] { --c: var(--ana-scene); }
.magik-ana-card[data-s="persona"] { --c: var(--ana-persona); }
.magik-ana-card[data-s="atmosphere_location"] { --c: var(--ana-atmosphere_location); }
.magik-ana-card[data-s="camera_style"] { --c: var(--ana-camera_style); }
.magik-ana-card[data-s="other"] { --c: var(--ana-other); }
.magik-ana-card[data-s="avoid"] { --c: var(--ana-avoid); }
.magik-ana-card-head { display: flex; align-items: baseline; gap: calc(6px * var(--u)); padding: calc(5px * var(--u)) calc(8px * var(--u)); }
.magik-ana-card-title { font-weight: 700; color: var(--c); }
.magik-ana-card-hint { flex: 1 1 auto; color: var(--ana-muted); }
.magik-ana-group { padding: calc(4px * var(--u)) calc(8px * var(--u)) 0; color: var(--ana-muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: calc(10px * var(--u)); }
.magik-ana-item { display: grid; grid-template-columns: calc(96px * var(--u)) 1fr auto; gap: calc(6px * var(--u)); align-items: start; padding: calc(3px * var(--u)) calc(8px * var(--u)); cursor: pointer; }
.magik-ana-item:hover { background: color-mix(in srgb, var(--ana-fg) 7%, transparent); }
.magik-ana-item.sel { background: color-mix(in srgb, var(--c) 22%, transparent); }
.magik-ana-pill { justify-self: start; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 999px; padding: 0 calc(8px * var(--u)); background: color-mix(in srgb, var(--c) 24%, transparent); border: 1px solid color-mix(in srgb, var(--c) 55%, transparent); }
.magik-ana-text { min-width: 0; overflow-wrap: anywhere; }
.magik-ana-acts { display: flex; gap: calc(2px * var(--u)); opacity: 0.55; }
.magik-ana-item:hover .magik-ana-acts, .magik-ana-item.sel .magik-ana-acts { opacity: 1; }
.magik-ana-acts button { padding: 0 calc(5px * var(--u)); border-color: transparent; }

.magik-ana-pop { margin: calc(2px * var(--u)) calc(8px * var(--u)) calc(6px * var(--u)); padding: calc(6px * var(--u)) calc(8px * var(--u)); border: 1px solid var(--ana-line); border-radius: calc(6px * var(--u)); background: var(--ana-bg); display: flex; flex-direction: column; gap: calc(6px * var(--u)); cursor: default; }
.magik-ana-pop h4 { margin: 0; font-size: calc(11px * var(--u)); color: var(--ana-muted); text-transform: uppercase; letter-spacing: 0.06em; }
.magik-ana-row { display: flex; flex-wrap: wrap; align-items: center; gap: calc(4px * var(--u)); }
.magik-ana-row .grow { flex: 1 1 calc(150px * var(--u)); }
.magik-ana-chip { display: inline-flex; align-items: center; gap: calc(3px * var(--u)); border: 1px solid var(--ana-line); border-radius: 999px; padding: 0 calc(7px * var(--u)); background: var(--ana-bg2); cursor: default; }
.magik-ana-chip.user { border-color: var(--ana-atmosphere_location); }
.magik-ana-chip.removed { text-decoration: line-through; opacity: 0.55; }
.magik-ana-chip.pick { cursor: pointer; }
.magik-ana-chip.pick.on { background: color-mix(in srgb, var(--ana-persona) 30%, transparent); border-color: var(--ana-persona); }
.magik-ana-chip button { border: none; padding: 0 calc(2px * var(--u)); line-height: 1; }

.magik-ana-src-wrap { border: 1px solid var(--ana-line); border-radius: calc(6px * var(--u)); background: var(--ana-bg2); }
.magik-ana-src-head { display: flex; align-items: center; gap: calc(6px * var(--u)); padding: calc(4px * var(--u)) calc(8px * var(--u)); color: var(--ana-muted); }
.magik-ana-src { padding: calc(4px * var(--u)) calc(8px * var(--u)) calc(8px * var(--u)); white-space: pre-wrap; overflow-wrap: anywhere; max-height: calc(220px * var(--u)); overflow: auto; font-family: ui-monospace, monospace; }
.magik-ana-src span[data-i] { --c: var(--ana-unsorted); border-bottom: calc(2px * var(--u)) solid var(--c); cursor: pointer; }
.magik-ana-src span[data-s="scene"] { --c: var(--ana-scene); }
.magik-ana-src span[data-s="persona"] { --c: var(--ana-persona); }
.magik-ana-src span[data-s="atmosphere_location"] { --c: var(--ana-atmosphere_location); }
.magik-ana-src span[data-s="camera_style"] { --c: var(--ana-camera_style); }
.magik-ana-src span[data-s="other"] { --c: var(--ana-other); }
.magik-ana-src span[data-s="avoid"] { --c: var(--ana-avoid); }
.magik-ana-src span.sel { background: color-mix(in srgb, var(--c) 35%, transparent); }

.magik-ana-sec { border: 1px solid var(--ana-line); border-radius: calc(6px * var(--u)); background: var(--ana-bg2); }
.magik-ana-sec > summary, .magik-ana-ent > summary { cursor: pointer; padding: calc(4px * var(--u)) calc(8px * var(--u)); }
.magik-ana-sec > summary { font-weight: 700; }
.magik-ana-ent { border-top: 1px solid var(--ana-line); }
.magik-ana-ent > summary { display: flex; align-items: center; gap: calc(6px * var(--u)); list-style-position: inside; }
.magik-ana-ent.off .magik-ana-ent-name { text-decoration: line-through; opacity: 0.6; }
.magik-ana-ent-body { padding: calc(4px * var(--u)) calc(8px * var(--u)) calc(8px * var(--u)) calc(22px * var(--u)); display: flex; flex-direction: column; gap: calc(6px * var(--u)); }
.magik-ana-id { color: var(--ana-muted); font-family: ui-monospace, monospace; font-size: calc(10px * var(--u)); }
.magik-ana-form { display: flex; flex-direction: column; gap: calc(6px * var(--u)); padding: calc(6px * var(--u)) calc(8px * var(--u)); }
.magik-ana-form textarea { min-height: calc(60px * var(--u)); resize: vertical; font-family: ui-monospace, monospace; }
`;

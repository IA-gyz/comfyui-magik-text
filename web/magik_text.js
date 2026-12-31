// Magik Text frontend extension entry: registers the node hooks for Magik.Text
// (panels — see magik_text_panels.js) and Magik.Text7Concat (text widgets).

import { app } from "../../scripts/app.js";
import { panelsControls, processDynamicPrompt, setupPanelsNode } from "./magik_text_panels.js";
import { makeUiScaleController, pruneOrphanPrefKeys, uiScaleConfigured, upgradeWidget } from "./magik_text_editor.js";
import {
  installMagikTextPromptRemap,
  installTextWidgetSerializer,
} from "./magik_text_prompt.js";

const TEXT_FIELDS = {
  "Magik.Text7Concat": ["text1", "text2", "text3", "text4", "text5", "text6", "text7"],
};

const PANELS_NODE = "Magik.Text";

function warnRawPrompt(error, context = {}) {
  context ??= {};
  const name = context.widgetName ?? "text";
  const where = context.nodeId == null ? "" : ` (node ${context.nodeId})`;
  const message = context.expansionFailed
    ? `[magik-text] Dynamic prompt expansion failed for ${name}${where}; raw text was queued.`
    : `[magik-text] Editor value unavailable for ${name}${where}; the raw widget value was used.`;
  try {
    console.warn(message, error);
  } catch {}
  try {
    const toast = app.extensionManager?.toast?.add;
    if (typeof toast === "function") {
      toast.call(app.extensionManager.toast, {
        severity: "warn",
        summary: "Magik Text prompt was not expanded",
        detail: context.expansionFailed
          ? "Dynamic prompt expansion failed; raw text was queued."
          : "The editor value was unavailable; the raw widget value was used.",
        life: 8000,
      });
      return;
    }
  } catch (toastError) {
    try {
      console.warn("[magik-text] could not show prompt warning toast", toastError);
    } catch {}
  }
  // The toast API is preferred; alert is a visible last-resort fallback when
  // a frontend build does not expose it. Never let warning UI abort the queue.
  try {
    if (typeof globalThis.alert === "function") globalThis.alert(message);
  } catch {}
}

let pruneTimer = null;
function schedulePrefPrune() {
  // After a quiet period following any node configure (a workflow load
  // configures every node), drop legacy preference keys whose node id is not
  // in the graph. Cheap to re-run, so a later recycled id is covered too.
  if (typeof setTimeout !== "function") return;
  clearTimeout(pruneTimer);
  pruneTimer = setTimeout(() => {
    try {
      const nodes = app.graph?._nodes ?? app.graph?.nodes ?? [];
      const keep = new Set();
      for (const node of nodes ?? []) {
        if (node?.id != null) keep.add(String(node.id));
      }
      pruneOrphanPrefKeys(keep);
    } catch (err) {
      console.warn("[magik-text] could not prune stale panel preferences", err);
    }
  }, 500);
}

app.registerExtension({
  name: "magik.text.editor",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    installMagikTextPromptRemap(app);
    const isPanels = nodeData?.name === PANELS_NODE;
    if (!isPanels && !TEXT_FIELDS[nodeData?.name]) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function (...args) {
      if (onNodeCreated) onNodeCreated.apply(this, args);
      if (isPanels) setupPanelsNode(this);
    };
    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function (...args) {
      if (onConfigure) onConfigure.apply(this, args);
      schedulePrefPrune();
      const controls = isPanels ? panelsControls.get(this) : null;
      if (controls) {
        try {
          controls.sync({ preserveSize: true });
        } catch (err) {
          console.error("[magik-text] panel sync after load failed", err);
        }
      }
      // re-apply the per-node UI scale now that saved properties are loaded
      const applyScale = uiScaleConfigured.get(this);
      if (applyScale) {
        try {
          applyScale();
        } catch (err) {
          console.error("[magik-text] ui scale apply after load failed", err);
        }
      }
      if (controls) {
        try {
          controls.refitAfterLoad?.();
        } catch (err) {
          console.error("[magik-text] panel refit after load failed", err);
        }
      }
    };
    if (!isPanels) return;
    const getExtraMenuOptions = nodeType.prototype.getExtraMenuOptions;
    nodeType.prototype.getExtraMenuOptions = function (...args) {
      const options = (getExtraMenuOptions ? getExtraMenuOptions.apply(this, args) : args[1]) ?? args[1];
      const controls = panelsControls.get(this);
      if (controls && Array.isArray(options)) {
        options.push(
          {
            content: "Add text panel (adds one output)",
            callback: () => controls.setCount(controls.getCount() + 1),
          },
          {
            content: "Remove last text panel (removes its output)",
            callback: () => controls.closePanel(controls.getCount() - 1),
          },
        );
      }
      return options;
    };
  },
  async nodeCreated(node) {
    const nodeClass = node.comfyClass ?? node.type;
    if (nodeClass === PANELS_NODE) {
      setupPanelsNode(node);
      return;
    }
    const fields = TEXT_FIELDS[nodeClass];
    if (!fields || !node.widgets) return;
    const textEditors = [];
    for (const name of fields) {
      const widget = node.widgets.find((w) => w?.name === name);
      if (!widget) continue;
      let editor = null;
      try {
        editor = upgradeWidget(widget, name);
      } catch (err) {
        console.warn("[magik-text] could not upgrade widget", name, err);
      }
      if (editor) textEditors.push(editor);
      // Install even after a failed upgrade or when widget.element is absent.
      // The pure helper falls back to widget.value and contains expansion errors.
      installTextWidgetSerializer(widget, editor, processDynamicPrompt, {
        name,
        onWarning: warnRawPrompt,
      });
    }
    if (textEditors.length) makeUiScaleController(node, () => textEditors);
  },
});

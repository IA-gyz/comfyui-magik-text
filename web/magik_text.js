// Magik Text frontend extension entry: registers the node hooks for Magik.Text
// (panels — see magik_text_panels.js) and Magik.Text7Concat (text widgets).

import { app } from "../../scripts/app.js";
import { panelsControls, processDynamicPrompt, setupPanelsNode } from "./magik_text_panels.js";
import { makeUiScaleController, uiScaleConfigured, upgradeWidget } from "./magik_text_editor.js";

const TEXT_FIELDS = {
  "Magik.Text7Concat": ["text1", "text2", "text3", "text4", "text5", "text6", "text7"],
};

const PANELS_NODE = "Magik.Text";

app.registerExtension({
  name: "magik.text.editor",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    const isPanels = nodeData.name === PANELS_NODE;
    if (!isPanels && !TEXT_FIELDS[nodeData.name]) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function (...args) {
      if (onNodeCreated) onNodeCreated.apply(this, args);
      if (isPanels) setupPanelsNode(this);
    };
    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function (...args) {
      if (onConfigure) onConfigure.apply(this, args);
      if (isPanels) {
        const controls = panelsControls.get(this);
        if (controls) {
          try {
            controls.sync({ preserveSize: true });
          } catch (err) {
            console.error("[magik-text] panel sync after load failed", err);
          }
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
      const widget = node.widgets.find((w) => w.name === name && w.element);
      if (widget) {
        const editor = upgradeWidget(widget, name);
        if (editor) {
          textEditors.push(editor);
          // The schema's dynamic_prompts=True makes the core Comfy.DynamicPrompts
          // extension wrap these widgets with its `//`-anywhere comment stripper,
          // which truncates URLs ("https://host" → "https:") at every queue (F3).
          // Replace it with the pack's line-start-`//`-safe implementation — the
          // same swap setupPanelsNode does for Magik.Text panels — and contain
          // pathological input instead of letting a throw abort the whole queue.
          widget.dynamicPrompts = false;
          widget.serializeValue = () => {
            const v = editor.getValue();
            try {
              return processDynamicPrompt(v);
            } catch (err) {
              console.warn("[magik-text] dynamic prompt expansion failed; sending raw text", err);
              return v;
            }
          };
        }
      }
    }
    if (textEditors.length) makeUiScaleController(node, () => textEditors);
  },
});

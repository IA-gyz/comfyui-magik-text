"""Tests for the node classes. ``comfy_api`` is stubbed so no ComfyUI install is needed."""

import importlib.util
import sys
import types
import unittest
from pathlib import Path

ROOT = str(Path(__file__).resolve().parent.parent)


def _load_module():
    class _Spec:
        def __init__(self, id_, **kw):
            self.id = id_
            self.kw = kw

    def _kind():
        class Kind:
            class Input(_Spec):
                pass

            class Output(_Spec):
                pass

        return Kind

    io = types.SimpleNamespace(
        ComfyNode=object,
        Int=_kind(),
        String=_kind(),
        Boolean=_kind(),
        Schema=lambda **kw: types.SimpleNamespace(**kw),
        NodeOutput=lambda *a: a,
    )
    api = types.ModuleType("comfy_api")
    latest = types.ModuleType("comfy_api.latest")
    latest.ComfyExtension = object
    latest.io = io
    sys.modules["comfy_api"] = api
    sys.modules["comfy_api.latest"] = latest

    # Load as a throw-away package so the real __init__.py (which needs ComfyUI) is not run.
    pkg = types.ModuleType("magik_text_pkg")
    pkg.__path__ = [ROOT]
    sys.modules["magik_text_pkg"] = pkg
    spec = importlib.util.spec_from_file_location("magik_text_pkg.magik_text", str(Path(ROOT) / "magik_text.py"))
    mod = importlib.util.module_from_spec(spec)
    sys.modules["magik_text_pkg.magik_text"] = mod
    spec.loader.exec_module(mod)
    return mod


mt = _load_module()


class MagikTextSchemaTests(unittest.TestCase):
    def setUp(self):
        self.schema = mt.MagikText.define_schema()
        self.in_ids = [i.id for i in self.schema.inputs]
        self.out_ids = [o.id for o in self.schema.outputs]

    def test_panel_one_keeps_legacy_names(self):
        self.assertEqual(mt._panel_names()[:3], ["text", "text2", "text3"])
        self.assertEqual(mt._wildcard_names()[:2], ["wildcards", "wildcards2"])
        self.assertEqual(mt._collapse_names()[:2], ["collapse", "collapse2"])

    def test_output_layout_matches_fixed_schema(self):
        # The backend always returns ten panel slots followed by ten concat slots.
        # The frontend's compact display layout is a separate API-link remap concern.
        self.assertEqual(len(self.out_ids), 2 * mt.PANEL_COUNT)
        self.assertEqual(self.out_ids[:2], ["text", "text2"])
        self.assertEqual(self.out_ids[mt.PANEL_COUNT : mt.PANEL_COUNT + 2], ["concat", "concat2"])
        self.assertEqual(self.out_ids[-1], f"concat{mt.PANEL_COUNT}")

    def test_frontend_only_inputs_are_optional(self):
        # The frontend leaves collapse* out of the prompt, so the backend must not require them.
        optional = {i.id: i.kw.get("optional", False) for i in self.schema.inputs}
        for name in mt._collapse_names() + mt._wildcard_names() + ["links"]:
            self.assertTrue(optional[name], name)
        for name in ["count"] + mt._panel_names():
            self.assertFalse(optional[name], name)


class MagikTextExecuteTests(unittest.TestCase):
    def run_node(self, count, links="[]", **texts):
        return mt.MagikText.execute(count, links=links, **texts)

    def test_returns_all_outputs(self):
        self.assertEqual(len(self.run_node(1, text="a")), 2 * mt.PANEL_COUNT)

    def test_comments_stripped_and_unset_undefined_cleaned(self):
        out = self.run_node(2, text="a # not a comment\n# comment\nb", text2="undefined")
        self.assertEqual(out[0], "a # not a comment\n\nb")
        self.assertEqual(out[1], "")

    def test_undefined_word_inside_text_survives_execution(self):
        # B4: only the bare sentinel becomes empty; content is preserved.
        out = self.run_node(2, text="undefined style undefined", text2="undefined")
        self.assertEqual(out[0], "undefined style undefined")
        self.assertEqual(out[1], "")

    def test_panels_beyond_count_are_empty(self):
        out = self.run_node(1, text="a", text2="hidden")
        self.assertEqual(out[1], "")

    def test_concat_outputs_use_fixed_slots(self):
        out = self.run_node(2, links="[[0,1]]", text="a", text2="b", text3="hidden")
        self.assertEqual(out[:mt.PANEL_COUNT], ("a", "b") + ("",) * (mt.PANEL_COUNT - 2))
        self.assertEqual(out[mt.PANEL_COUNT], "a b")
        self.assertEqual(out[mt.PANEL_COUNT + 1:], ("",) * (mt.PANEL_COUNT - 1))

    def test_concat_links_use_masked_values_and_filter_hidden_panels(self):
        out = self.run_node(2, links="[[1,0],[0,2]]", text="a", text2="b", text3="hidden")
        self.assertEqual(out[:mt.PANEL_COUNT], ("a", "b") + ("",) * (mt.PANEL_COUNT - 2))
        self.assertEqual(out[mt.PANEL_COUNT], "b a")
        self.assertEqual(out[mt.PANEL_COUNT + 1:], ("",) * (mt.PANEL_COUNT - 1))

    def test_multiple_concats_keep_fixed_positions(self):
        out = self.run_node(3, links="[[1,0],[0,2]]", text="a", text2="b", text3="c")
        self.assertEqual(out[mt.PANEL_COUNT:mt.PANEL_COUNT + 2], ("b a", "a c"))
        self.assertEqual(out[mt.PANEL_COUNT + 2:], ("",) * (mt.PANEL_COUNT - 2))

    def test_no_links_means_only_count_outputs_are_nonempty(self):
        out = self.run_node(3, text="a", text2="b", text3="c", text4="hidden")
        self.assertEqual(out[:3], ("a", "b", "c"))
        self.assertEqual(out[3:], tuple([""] * (2 * mt.PANEL_COUNT - 3)))

    def test_frontend_only_kwargs_are_ignored(self):
        out = self.run_node(1, text="a", collapse=True, wildcards=False, collapse2=True)
        self.assertEqual(out[0], "a")

    def test_missing_texts_do_not_raise(self):
        self.assertEqual(self.run_node(1)[0], "")


class Text7ConcatTests(unittest.TestCase):
    def run_node(self, delimiter, **over):
        texts = {f"text{i}": over.get(f"text{i}", str(i)) for i in range(1, 8)}
        return mt.MagikText7Concat.execute(delimiter=delimiter, **texts)

    def test_comma(self):
        self.assertEqual(self.run_node(",")[-1], "1,2,3,4,5,6,7")

    def test_literal_backslash_n_becomes_newline(self):
        self.assertEqual(self.run_node("\\n")[-1], "1\n2\n3\n4\n5\n6\n7")

    def test_escape_inside_longer_delimiter(self):
        self.assertEqual(self.run_node(", \\n", text3="x")[-1].split("\n")[0], "1, ")
        self.assertIn("2, \nx, \n4", self.run_node(", \\n", text3="x")[-1])

    def test_tab_escape_and_empty_entries_kept(self):
        self.assertEqual(self.run_node("\\t", text2="")[-1], "1\t\t3\t4\t5\t6\t7")

    def test_individual_outputs_stripped(self):
        out = self.run_node(",", text1="a /* b */ c", text2="# gone\nkept")
        self.assertEqual(out[0], "a  c")
        self.assertEqual(out[1], "\nkept")

    def test_escaped_backslash_is_literal(self):
        # "\\n" is an escaped backslash followed by "n", not a newline escape.
        self.assertEqual(self.run_node("\\\\n")[-1], "1\\n2\\n3\\n4\\n5\\n6\\n7")

    def test_missing_widgets_default_to_empty(self):
        # An API-style prompt may omit widgets entirely; the node must not raise.
        out = mt.MagikText7Concat.execute(text1="a", text2="b", delimiter=",")
        self.assertEqual(out[:7], ("a", "b", "", "", "", "", ""))
        self.assertEqual(out[-1], "a,b,,,,,")

    def test_no_arguments_at_all(self):
        out = mt.MagikText7Concat.execute()
        self.assertEqual(out[-1], ",,,,,,")

    def test_none_values_are_cleaned(self):
        out = mt.MagikText7Concat.execute(text1=None, text2="b", delimiter=",")
        self.assertEqual(out[0], "")
        self.assertEqual(out[-1], ",b,,,,,")


class CleanTests(unittest.TestCase):
    def test_none_and_undefined_become_empty(self):
        self.assertEqual(mt._clean(None), "")
        self.assertEqual(mt._clean("undefined"), "")
        self.assertEqual(mt._clean("  undefined  "), "")

    def test_undefined_inside_prompt_text_is_kept(self):
        # B4: only the bare sentinel is stripped; prompt content survives.
        self.assertEqual(mt._clean("the undefined object"), "the undefined object")
        self.assertEqual(mt._clean("undefined, undefined"), "undefined, undefined")

    def test_other_strings_pass_through(self):
        self.assertEqual(mt._clean("a # b"), "a # b")
        self.assertEqual(mt._clean(""), "")

    def test_non_strings_are_converted(self):
        self.assertEqual(mt._clean(0), "0")
        self.assertEqual(mt._clean(3.5), "3.5")


if __name__ == "__main__":
    unittest.main()

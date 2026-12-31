import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from panels import clamp_count, concat_outputs, concat_values, node_outputs, panel_outputs, parse_links


class TestClampCount(unittest.TestCase):
    def test_normal(self):
        self.assertEqual(clamp_count(3, 10), 3)

    def test_bounds(self):
        self.assertEqual(clamp_count(0, 10), 1)
        self.assertEqual(clamp_count(-5, 10), 1)
        self.assertEqual(clamp_count(99, 10), 10)

    def test_messy_values(self):
        self.assertEqual(clamp_count(None, 10), 1)
        self.assertEqual(clamp_count("undefined", 10), 1)
        self.assertEqual(clamp_count("4", 10), 4)

    def test_nonfinite_values_do_not_raise(self):
        # Defense in depth (P5): core validation rejects these before execute,
        # but the helper must still never raise.
        self.assertEqual(clamp_count(float("inf"), 10), 1)
        self.assertEqual(clamp_count(float("-inf"), 10), 1)
        self.assertEqual(clamp_count(float("nan"), 10), 1)
        self.assertEqual(clamp_count("1e999", 10), 1)
        self.assertEqual(clamp_count(2.7, 10), 2)


class TestPanelOutputs(unittest.TestCase):
    def test_first_count_texts_then_empty(self):
        texts = ["a", "b", "c"]
        self.assertEqual(panel_outputs(2, texts, 4), ["a", "b", "", ""])

    def test_all_panels(self):
        texts = ["a", "b", "c"]
        self.assertEqual(panel_outputs(3, texts, 4), ["a", "b", "c", ""])

    def test_count_beyond_texts_pads_empty(self):
        self.assertEqual(panel_outputs(5, ["a"], 6), ["a", "", "", "", "", ""])

    def test_removed_panel_not_output(self):
        texts = ["a", "b", "c", "d"]
        self.assertEqual(panel_outputs(1, texts, 4), ["a", "", "", ""])

    def test_always_max_length(self):
        self.assertEqual(len(panel_outputs(1, [], 10)), 10)
        self.assertEqual(panel_outputs(1, [], 10), [""] * 10)

    def test_count_clamped(self):
        self.assertEqual(panel_outputs(99, ["a"], 3), ["a", "", ""])
        self.assertEqual(panel_outputs(0, ["a", "b"], 3), ["a", "", ""])


class TestParseLinks(unittest.TestCase):
    def test_valid_pair(self):
        self.assertEqual(parse_links("[[2, 0]]", 10), [(2, 0)])

    def test_integral_floats_are_accepted(self):
        self.assertEqual(parse_links("[[0.0, 1.0], [2, 3.0]]", 10), [(0, 1), (2, 3)])

    def test_already_decoded_pairs_are_accepted(self):
        self.assertEqual(parse_links([[0.0, 1.0], [2, 3.0]], 10), [(0, 1), (2, 3)])
        self.assertEqual(parse_links(((0.0, 1.0),), 10), [(0, 1)])

    def test_coercive_and_non_finite_values_are_rejected(self):
        raw = (
            '[[true, 1], [false, 1], ["0", 1], [null, 1], '
            '[0, 1.5], [0, NaN], [0, Infinity], [0, -Infinity], [0, 1e999], '
            '[0.0, 1.0]]'
        )
        self.assertEqual(parse_links(raw, 10), [(0, 1)])

    def test_active_count_is_applied_before_cap(self):
        raw = str([[0, 9], [0, 1], [1, 2]])
        self.assertEqual(parse_links(raw, 1, active_count=2), [(0, 1)])

    def test_empty_and_invalid(self):
        self.assertEqual(parse_links("", 10), [])
        self.assertEqual(parse_links(None, 10), [])
        self.assertEqual(parse_links("nope", 10), [])
        self.assertEqual(parse_links("undefined", 10), [])
        self.assertEqual(parse_links('{"a": 1}', 10), [])

    def test_filters_bad_entries(self):
        raw = '[[0, 0], [-1, 2], ["a", 1], [1], [0, 2], [2, 0]]'
        self.assertEqual(parse_links(raw, 10), [(0, 2)])

    def test_order_preserved_but_deduped_regardless_of_order(self):
        self.assertEqual(parse_links("[[2, 0], [0, 2]]", 10), [(2, 0)])

    def test_capped(self):
        raw = str([[i, i + 1] for i in range(10)])
        self.assertEqual(parse_links(raw, 3), [(0, 1), (1, 2), (2, 3)])


class TestConcatOutputs(unittest.TestCase):
    def test_space_join(self):
        self.assertEqual(concat_outputs("[[0, 2]]", ["a", "b", "c"], 10), ["a c"] + [""] * 9)

    def test_multiple_links(self):
        self.assertEqual(concat_outputs("[[0, 1], [2, 0]]", ["a", "b", "c"], 10), ["a b", "c a"] + [""] * 8)

    def test_out_of_range_index_is_empty(self):
        self.assertEqual(concat_outputs("[[0, 5]]", ["a"], 10), ["a"] + [""] * 9)

    def test_empty_sides_are_not_space_padded(self):
        self.assertEqual(concat_outputs("[[1, 2]]", ["a"], 10), [""] * 10)
        self.assertEqual(concat_outputs("[[0, 1]]", ["a", ""], 10), ["a"] + [""] * 9)

    def test_always_max_length(self):
        self.assertEqual(len(concat_outputs("[]", ["a"], 10)), 10)
        self.assertEqual(concat_outputs("[]", ["a"], 10), [""] * 10)
        self.assertEqual(len(concat_outputs("[[0, 1]]", ["a", "b"], 3)), 3)


class TestConcatValues(unittest.TestCase):
    def test_no_padding(self):
        self.assertEqual(concat_values("[[0, 2]]", ["a", "b", "c"], 10), ["a c"])
        self.assertEqual(concat_values("[]", ["a"], 10), [])


class TestNodeOutputs(unittest.TestCase):
    def test_fixed_panels_then_concats(self):
        self.assertEqual(
            node_outputs(2, "[[0, 1]]", ["a", "b", "c"], 10),
            ["a", "b"] + [""] * 8 + ["a b"] + [""] * 9,
        )

    def test_no_links(self):
        self.assertEqual(
            node_outputs(3, "[]", ["a", "b", "c"], 10),
            ["a", "b", "c"] + [""] * 7 + [""] * 10,
        )

    def test_hidden_panels_and_out_of_range_links_are_empty_or_omitted(self):
        out = node_outputs(2, "[[0, 1], [0, 2], [1, 2]]", ["a", "b", "hidden"], 10)
        self.assertEqual(out[:10], ["a", "b"] + [""] * 8)
        self.assertEqual(out[10:], ["a b"] + [""] * 9)

    def test_multiple_concats_use_fixed_slots(self):
        out = node_outputs(3, "[[1, 0], [0, 2]]", ["a", "b", "c"], 10)
        self.assertEqual(out[:10], ["a", "b", "c"] + [""] * 7)
        self.assertEqual(out[10:12], ["b a", "a c"])
        self.assertEqual(out[12:], [""] * 8)

    def test_invalid_links_do_not_consume_concat_slots(self):
        out = node_outputs(3, "[[0, 3], [0, 1.5], [0, 1], [1, 2]]", ["a", "b", "c"], 10)
        self.assertEqual(out[10:], ["a b", "b c"] + [""] * 8)

    def test_always_double_max_length(self):
        self.assertEqual(len(node_outputs(1, "[]", ["a"], 10)), 20)
        self.assertEqual(len(node_outputs(10, "[[0, 1]]", list("abcdefghij"), 10)), 20)
        self.assertEqual(node_outputs(1, "[]", ["a"], 10), ["a"] + [""] * 19)
        self.assertEqual(node_outputs(10, "[[0, 1]]", list("abcdefghij"), 10)[10], "a b")


if __name__ == "__main__":
    unittest.main()

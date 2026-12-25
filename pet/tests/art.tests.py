"""Geometry regressions for the coding cat's right-facing facial features."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

from cat_art import (  # noqa: E402
    BLUSH,
    BLUE_D,
    INK,
    PINK,
    Pen,
    _code_ear_far,
    _code_gaze_eye,
    _code_profile_blush,
    _code_side_head,
    _path,
    front_face,
)


class RecordingPen:
    def __init__(self):
        self.target = Pen()
        self.ovals = []
        self.lines = []
        self.shapes = []

    def __getattr__(self, name):
        return getattr(self.target, name)

    def oval(self, cx, cy, rx, ry, fill, outline=INK, width=2.0, deg=0.0):
        self.ovals.append((cx, cy, rx, ry, fill, deg))
        self.target.oval(cx, cy, rx, ry, fill, outline, width, deg)

    def line(self, cmds, color=INK, width=1.8):
        self.lines.append((cmds, color))
        self.target.line(cmds, color, width)

    def shape(self, cmds, fill, outline=INK, width=2.0):
        self.shapes.append((cmds, fill))
        self.target.shape(cmds, fill, outline, width)


class ProfileArtTests(unittest.TestCase):
    def test_coding_head_has_one_narrow_forward_eye(self):
        pen = RecordingPen()
        _code_side_head(pen, (48.0, 3.0))
        irises = [oval for oval in pen.ovals if oval[4] == BLUE_D]
        self.assertEqual(len(irises), 1, "a profile has only one visible iris")
        cx, cy, rx, ry, _, _ = irises[0]
        self.assertLessEqual(rx * 2, 5.5, "profile iris must not reuse the frontal round eye")
        self.assertGreater(cx, 7.5, "visible eye sits on the forward side plane")
        pupils = [oval for oval in pen.ovals if oval[4] == "#14243E"]
        self.assertEqual(len(pupils), 1)
        self.assertGreater(pupils[0][0], cx, "pupil looks toward the screen, not the viewer")

    def test_profile_has_no_whiskers(self):
        pen = RecordingPen()
        _code_side_head(pen, (48.0, 3.0))
        muzzle_lines = [cmds for cmds, _ in pen.lines
                        if cmds[0][0] == "M" and cmds[0][1] >= 14.0
                        and 6.0 <= cmds[0][2] <= 14.0]
        self.assertEqual(muzzle_lines, [], "the clean profile muzzle has no whisker strokes")

    def test_far_ear_shows_its_back_not_pink_interior(self):
        far = RecordingPen()
        _code_ear_far(far)
        self.assertFalse(any(fill == PINK for _, fill in far.shapes),
                         "the far ear's pink inner face is not visible in profile")
        near_and_far = RecordingPen()
        _code_side_head(near_and_far, (48.0, 3.0))
        self.assertTrue(any(fill == PINK for _, fill in near_and_far.shapes),
                        "the near ear keeps its visible pink interior")

    def test_profile_blush_is_small_tilted_and_below_visible_eye(self):
        pen = RecordingPen()
        _code_side_head(pen, (48.0, 3.0))
        marks = [oval for oval in pen.ovals if oval[4] == BLUSH]
        self.assertEqual(len(marks), 1, "only the visible cheek carries blush")
        cx, cy, rx, ry, _, _ = marks[0]
        self.assertGreater(cx, 0.0, "blush is not on the rear silhouette")
        self.assertGreater(cy, 7.0)
        self.assertLess(rx, 2.5, "not the wide frontal blush oval")

        detail = RecordingPen()
        _code_profile_blush(detail)
        self.assertEqual(detail.ovals[0][5], 26.0,
                         "cheek mark follows the same tilt as the visible side plane")

    def test_profile_blink_does_not_leave_open_iris(self):
        pen = RecordingPen()
        _code_gaze_eye(pen, 7.4, -0.2, (1.0, 0.2), blink=True)
        self.assertFalse(any(oval[4] == BLUE_D for oval in pen.ovals))

    def test_front_face_still_has_two_full_size_eyes(self):
        pen = RecordingPen()
        front_face(pen)
        irises = [oval for oval in pen.ovals if oval[4] == BLUE_D]
        self.assertEqual(len(irises), 2)
        self.assertTrue(all(oval[2] == 4.2 for oval in irises))


if __name__ == "__main__":
    unittest.main()

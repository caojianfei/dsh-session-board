"""Ragdoll cat vector-style artwork on an 88x88 DIP canvas.

Each frame is drawn at 4x supersampling with a small transform-stacking brush
(translate / rotate / scale, similar to a 2D canvas), then downsampled to
176x176 so WPF renders crisp anti-aliased frames at an 88x88 DIP stage.
"""
from __future__ import annotations

import math
from PIL import Image, ImageDraw

W = 88
H = 88
SS = 4
OUT = 176  # packed PNG frame size (2x supersampled relative to 88 DIP)
# Draw onto a wider padded canvas so animated extremities (ears, tails, hearts)
# are never cropped by the 88x88 stage before fit_frames() measures and fits them.
PAD_DIP = 36
CANVAS_DIP = W + 2 * PAD_DIP
CANVAS_OUT = CANVAS_DIP * 2
PAD_OUT = PAD_DIP * 2

# Ragdoll palette: warm cream coat, seal-point extremities, sapphire eyes
INK = "#3A2B2E"
CREAM = "#FCF8F1"
CREAM_HI = "#FFFFFF"
CREAM_SH = "#EADFD3"
SEAL = "#6A5855"
SEAL_D = "#503F3C"
SEAL_L = "#85716D"
PINK = "#F3A7B9"
PINK_D = "#D9758D"
BLUSH = "#F6AEC0"
BLUE_D = "#1958BA"
BLUE_M = "#2E90FF"
BLUE_L = "#8AD3FF"
PUPIL = "#14243E"
LID = "#E7EDF5"
LID_SH = "#BECAD8"
LID_D = "#3D4B5F"
KEY = "#64748B"
SCREEN_D = "#17384A"
MINT = "#34D399"
MINT_D = "#0D9488"
SKY = "#38BDF8"
AMBER = "#F59E0B"
AMBER_BG = "#FFFBEB"
AMBER_D = "#B45309"
LILAC = "#A78BFA"
LILAC_L = "#EDE9FE"
HEART = "#FB7185"
HEART_D = "#E11D48"


class Pen:
    def __init__(self, size=CANVAS_DIP * SS):
        self.im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        self.draw = ImageDraw.Draw(self.im)
        # 2x3 affine: x' = a*x + c*y + e ; y' = b*x + d*y + f
        # Local art coordinates still use the 88x88 stage space; shift origin by PAD_DIP.
        self.mat = (1.0, 0.0, 0.0, 1.0, PAD_DIP, PAD_DIP)
        self.stack = []

    def _mul(self, m2):
        # Compose so m2 applies in the CURRENT local coordinate system (post-multiply).
        a1, b1, c1, d1, e1, f1 = self.mat
        a2, b2, c2, d2, e2, f2 = m2
        self.mat = (
            a1 * a2 + c1 * b2,
            b1 * a2 + d1 * b2,
            a1 * c2 + c1 * d2,
            b1 * c2 + d1 * d2,
            a1 * e2 + c1 * f2 + e1,
            b1 * e2 + d1 * f2 + f1,
        )

    def push(self, dx=0.0, dy=0.0, deg=0.0, s=1.0):
        self.stack.append(self.mat)
        self._mul((1.0, 0.0, 0.0, 1.0, dx, dy))
        if deg:
            r = math.radians(deg)
            self._mul((math.cos(r), math.sin(r), -math.sin(r), math.cos(r), 0.0, 0.0))
        if s != 1.0:
            self._mul((s, 0.0, 0.0, s, 0.0, 0.0))

    def pop(self):
        self.mat = self.stack.pop()

    def pt(self, x, y):
        a, b, c, d, e, f = self.mat
        return ((a * x + c * y + e) * SS, (b * x + d * y + f) * SS)

    def poly(self, pts, fill=None, outline=INK, width=2.0, closed=True):
        if len(pts) < 2:
            return
        p = [self.pt(x, y) for x, y in pts]
        if fill is not None and closed:
            self.draw.polygon(p, fill=fill)
        if outline is not None and width > 0:
            seq = p if closed else p
            w = max(1, int(round(width * SS)))
            self.draw.line(seq + ([seq[0]] if closed else []), fill=outline, width=w, joint="curve")
            r = w / 2.0
            for x, y in seq:
                self.draw.ellipse((x - r, y - r, x + r, y + r), fill=outline)

    def shape(self, cmds, fill, outline=INK, width=2.0):
        self.poly(_path(cmds), fill, outline, width, True)

    def line(self, cmds, color=INK, width=1.8):
        self.poly(_path(cmds), None, color, width, False)

    def oval(self, cx, cy, rx, ry, fill, outline=INK, width=2.0, deg=0.0):
        self.poly(_ellipse(cx, cy, rx, ry, deg), fill, outline, width, True)

    def rrect(self, x, y, w, h, r, fill, outline=INK, width=2.0):
        pts = []
        for cx, cy, a0, a1 in (
            (x + w - r, y + r, -90, 0),
            (x + w - r, y + h - r, 0, 90),
            (x + r, y + h - r, 90, 180),
            (x + r, y + r, 180, 270),
        ):
            for i in range(7):
                a = math.radians(a0 + (a1 - a0) * i / 6)
                pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
        self.poly(pts, fill, outline, width, True)


def _bez(p0, p1, p2, p3, n=18):
    out = []
    for i in range(n):
        t = i / n
        u = 1 - t
        out.append((
            u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
            u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        ))
    return out


def _path(cmds):
    pts = []
    cur = (0.0, 0.0)
    start = (0.0, 0.0)
    for c in cmds:
        if c[0] == "M":
            cur = (c[1], c[2]); start = cur; pts.append(cur)
        elif c[0] == "L":
            cur = (c[1], c[2]); pts.append(cur)
        elif c[0] == "C":
            p3 = (c[5], c[6])
            seg = _bez(cur, (c[1], c[2]), (c[3], c[4]), p3)
            pts.extend(seg[1:]); pts.append(p3); cur = p3
        elif c[0] == "Q":
            ex, ey = c[3], c[4]
            p1 = (cur[0] + 2 / 3 * (c[1] - cur[0]), cur[1] + 2 / 3 * (c[2] - cur[1]))
            p2 = (ex + 2 / 3 * (c[1] - ex), ey + 2 / 3 * (c[2] - ey))
            p3 = (ex, ey)
            seg = _bez(cur, p1, p2, p3)
            pts.extend(seg[1:]); pts.append(p3); cur = p3
        elif c[0] == "Z":
            if pts and pts[-1] != start:
                pts.append(start)
            cur = start
    return pts


def _ellipse(cx, cy, rx, ry, deg=0.0, n=44):
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    return [(cx + rx * math.cos(2 * math.pi * i / n) * ca - ry * math.sin(2 * math.pi * i / n) * sa,
             cy + rx * math.cos(2 * math.pi * i / n) * sa + ry * math.sin(2 * math.pi * i / n) * ca) for i in range(n)]


def finish(pen: Pen) -> Image.Image:
    """Downsample the padded authoring canvas to 2px per DIP (CANVAS_OUT square).

    Local (0, 0) of the 88x88 stage lands at (PAD_OUT, PAD_OUT).
    """
    return pen.im.resize((CANVAS_OUT, CANVAS_OUT), Image.Resampling.LANCZOS)


def heart(pen: Pen, cx, cy, s, color=HEART):
    pen.shape([
        ("M", cx, cy + s * 0.85),
        ("C", cx - s * 1.35, cy - s * 0.05, cx - s * 0.95, cy - s * 1.1, cx, cy - s * 0.42),
        ("C", cx + s * 0.95, cy - s * 1.1, cx + s * 1.35, cy - s * 0.05, cx, cy + s * 0.85),
        ("Z",),
    ], color, HEART_D, max(0.8, s * 0.14))


# ---------------------------------------------------------------------------
# Ragdoll parts (local coordinates; caller positions with pen.push)
# ---------------------------------------------------------------------------

def shadow(pen: Pen, cx=44, cy=81.5, rx=23, ry=3.0):
    pen.oval(cx, cy, rx, ry, "#0F172A", None, 0)


def ear(pen: Pen, dx=0, dy=0, deg=0, scale=1.0, fluff=True):
    """Seal-point pointed cat ear; base center at (0,0), tip points up (-Y)."""
    pen.push(dx, dy, deg, scale)
    pen.shape([
        ("M", -9.5, 3.0), ("Q", -9.5, -6.5, -2.8, -16.5),
        ("Q", 0.2, -19.8, 3.0, -16.0), ("Q", 9.2, -6.5, 9.5, 3.0),
        ("Q", 0, 6.0, -9.5, 3.0), ("Z",),
    ], SEAL, INK, 2.0)
    pen.shape([
        ("M", -5.0, 1.2), ("Q", -4.6, -4.8, -0.6, -12.2),
        ("Q", 3.8, -4.5, 4.8, 1.4), ("Q", 0, 2.8, -5.0, 1.2), ("Z",),
    ], PINK, None, 0)
    if fluff:
        # soft cream inner-ear tufts at base (classic Ragdoll earmuffs)
        pen.shape([
            ("M", -5.8, 2.2), ("Q", -2.0, -1.8, 0.2, 0.4),
            ("Q", 2.4, -1.6, 5.5, 2.2), ("Q", 0, 4.0, -5.8, 2.2), ("Z",),
        ], CREAM_HI, None, 0)
    pen.pop()


def tail(pen: Pen, pts, width=6.8):
    """Plush seal-point plume tail drawn as thick rounded stroke."""
    cmds = [("M", *pts[0])]
    i = 1
    while i < len(pts):
        rem = len(pts) - i
        if rem >= 3:
            cmds.append(("C", pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], pts[i + 2][0], pts[i + 2][1]))
            i += 3
        elif rem == 2:
            cmds.append(("Q", pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))
            i += 2
        else:
            cmds.append(("L", *pts[i])); i += 1
    pen.line(cmds, INK, width + 3.8)
    pen.line(cmds, SEAL, width)
    # warm rim highlight along one side so plume doesn't look flat
    pen.line(cmds, SEAL_L, width * 0.28)


def eye(pen: Pen, cx, cy, rx=4.1, ry=4.9, look=(0.0, 0.0), happy=False, blink=False):
    if happy:
        pen.line([("M", cx - rx, cy + 1.4), ("Q", cx, cy - ry * 0.85, cx + rx, cy + 1.4)], INK, 2.1)
        return
    if blink:
        pen.line([("M", cx - rx, cy + 0.8), ("Q", cx, cy + 3.2, cx + rx, cy + 0.8)], INK, 2.0)
        return
    lx, ly = look
    pen.oval(cx, cy, rx, ry, BLUE_D, INK, 1.5)
    pen.oval(cx + lx * 0.35, cy + ly * 0.3 + ry * 0.14, rx * 0.84, ry * 0.78, BLUE_M, None, 0)
    pen.oval(cx + lx * 0.45, cy + ly * 0.25 + ry * 0.5, rx * 0.58, ry * 0.28, BLUE_L, None, 0)
    pen.oval(cx + lx * 0.3, cy + ly * 0.25, rx * 0.5, ry * 0.64, PUPIL, None, 0)
    pen.oval(cx - rx * 0.32 + lx * 0.4, cy - ry * 0.4 + ly * 0.3, rx * 0.34, ry * 0.27, "#FFFFFF", None, 0)
    pen.oval(cx + rx * 0.36 + lx * 0.4, cy + ry * 0.28 + ly * 0.3, rx * 0.16, ry * 0.14, "#FFFFFF", None, 0)


def nose_mouth(pen: Pen, x, y, kind="w", scale=1.0):
    pen.push(x, y, 0, scale)
    pen.shape([("M", -2.4, -1.2), ("L", 2.4, -1.2), ("L", 0, 1.3), ("Z",)], PINK_D, INK, 1.0)
    if kind == "w":
        pen.line([("M", -4.2, 2.6), ("Q", -2.4, 4.6, -0.2, 2.5), ("Q", 2.2, 4.6, 4.2, 2.6)], INK, 1.6)
    elif kind == "o":
        pen.oval(0, 3.4, 1.9, 2.2, PINK, INK, 1.3)
    elif kind == "smile":
        pen.line([("M", -4.2, 2.4), ("Q", 0, 5.4, 4.2, 2.4)], INK, 1.7)
    elif kind == "tiny":
        pen.line([("M", -2.2, 2.6), ("Q", 0, 3.8, 2.2, 2.6)], INK, 1.5)
    pen.pop()


def blush(pen: Pen, cx, cy, rx=3.4, ry=2.0):
    pen.oval(cx, cy, rx, ry, BLUSH, None, 0)


def front_face(pen: Pen, expr="open", look=(0, 0), mouth="w", dx=44.0, dy=34.5, deg=0.0, blink=False):
    """Front-facing Ragdoll head: wide fluffy cheeks, bicolor mask, white inverted V blaze, sapphire eyes.

    Head center is placed at (dx, dy); local extent roughly x in [-28, 28], y in [-28, 24].
    """
    pen.push(dx, dy, deg, 1.0)
    ear(pen, -15.5, -14.5, -20, 1.04)
    ear(pen, 15.5, -14.5, 20, 1.04)

    head = [
        ("M", -24.5, -5),
        ("C", -24, -18.5, -11.5, -23, 0, -22.8),
        ("C", 11.5, -23, 24, -18.5, 24.5, -5),
        ("L", 28.0, -0.2), ("L", 24.8, 2.0), ("L", 27.2, 6.0),
        ("C", 23.5, 16.5, 12.5, 21.0, 0, 21.0),
        ("C", -12.5, 21.0, -23.5, 16.5, -27.2, 6.0),
        ("L", -24.8, 2.0), ("L", -28.0, -0.2),
        ("Z",),
    ]
    pen.shape(head, CREAM, INK, 2.1)

    # Seal-point eye patches: teardrop masks over the outer eye regions, leaving an open white blaze
    for sx in (-1, 1):
        pen.push(sx, 0, 0, 1.0)
        if sx == -1:
            pen.mat = (-pen.mat[0], -pen.mat[1], pen.mat[2], pen.mat[3], pen.mat[4], pen.mat[5])
        pen.shape([
            ("M", 5.6, -13.5), ("C", 12, -16.5, 22.5, -13, 23.2, -3.5),
            ("C", 23.8, 4.5, 18.2, 12.2, 11.5, 11.5), ("C", 6.2, 10.8, 4.6, 1.5, 5.6, -13.5), ("Z",),
        ], SEAL, None, 0)
        pen.pop()

    # White inverted-V blaze from crown between eyes widening down to nose bridge
    pen.shape([
        ("M", -4.8, -22.8), ("Q", 0, -24.2, 4.8, -22.8),
        ("C", 3.5, -12, 2.8, -3, 3.6, 5.5), ("Q", 0, 8, -3.6, 5.5),
        ("C", -2.8, -3, -3.5, -12, -4.8, -22.8), ("Z",),
    ], CREAM_HI, None, 0)
    # cream-white muzzle
    pen.shape([
        ("M", -10.5, 8), ("Q", 0, 4.6, 10.5, 8),
        ("C", 13.5, 13.5, 8.5, 20, 0, 20.4), ("C", -8.5, 20, -13.5, 13.5, -10.5, 8), ("Z",),
    ], CREAM_HI, None, 0)
    pen.line(head, INK, 2.0)

    if expr == "sleep":
        for ex in (-11.2, 11.2):
            pen.line([("M", ex - 3.6, -0.5), ("Q", ex, 2.6, ex + 3.6, -0.5)], INK, 1.9)
    elif expr == "happy":
        eye(pen, -11.2, 0.2, happy=True)
        eye(pen, 11.2, 0.2, happy=True)
    elif expr == "worried":
        eye(pen, -11.2, 0.6, 4.0, 4.7, (look[0], 0.4))
        eye(pen, 11.2, 0.6, 4.0, 4.7, (look[0], 0.4))
        # tiny soft worried brows above patches
        pen.line([("M", -16, -8.5), ("L", -8, -6.2)], SEAL_D, 1.8)
        pen.line([("M", 16, -8.5), ("L", 8, -6.2)], SEAL_D, 1.8)
    else:
        eye(pen, -11.2, 0.2, 4.2, 5.1, look, blink=blink)
        eye(pen, 11.2, 0.2, 4.2, 5.1, look, blink=blink)

    # blush sits on cream-white cheek edge below seal patch
    blush(pen, -17.5, 8.8, 3.2, 1.9)
    blush(pen, 17.5, 8.8, 3.2, 1.9)
    nose_mouth(pen, 0, 6.8, mouth, 1.0)
    pen.pop()


# ---------------------------------------------------------------------------
# Coding: side-view Ragdoll cat seated on a lilac cushion at a small desk, typing
# on a laptop in clean 2D (no 3D perspective warping on anatomy).
#   - Head & torso share ONE local space and OVERLAP at the neck, so head and body
#     never separate. White chest fluff covers the shoulder root of the near leg.
#   - Far paw (left hand) types far-row keys; near paw (right hand) types near-row
#     keys. Paw positions are mapped from target key centers via inverse affine
#     transform, so breathing bob NEVER pulls a paw off its key.
#   - Gaze lock: pupil offset is computed from (eye -> screen target) vector in
#     current local space EVERY frame, so the cat always looks AT the screen it is
#     typing on (during thinking it looks down at the keyboard/lower screen, never up).
#   - Key feedback: pressed key sinks and glows mint; code lines grow on screen only
#     on frames with a key press and hold still during the thinking pause.
# ---------------------------------------------------------------------------

DESK_TOP = 64.0
# Keyboard key grid in 2D desk coordinates: 4 rows x 5 cols
# Back row (far from viewer) at y=58.5, near row at y=67.5? Let's fit within desk top depth.
# Desk top spans y=57..72 (back edge y=57, front edge y=72). Laptop base covers x=35..68, y=56..70.
# Key cells centers:
CODE_KEY_CELLS = {}
for r in range(4):
    # r=0 is far row (top of desk in image, closer to screen hinge? Wait: cat is on LEFT at x<34, laptop screen on RIGHT at x>65.
    # Laptop keyboard front edge faces LEFT (toward cat at x=35), hinge/screen at RIGHT (x=65).
    # So rows along X (distance from cat): X=0 (closest to cat) .. X=3 (closest to hinge/screen).
    # Columns along Y (depth on desk, toward/away from viewer): Y=0 (back/far, higher on screen) .. Y=3 (near, lower on screen).
    for c in range(4):
        x = 41.5 + r * 5.3
        y = 57.2 + c * 3.3 + r * 0.35  # slight perspective skew (farther-right rows shift slightly down-right)
        CODE_KEY_CELLS[(r, c)] = (x, y)

def _code_draw_key(pen, cx, cy, pressed=False):
    # Small rounded diamond-ish keycap on the sloped deck
    w, h = 4.4, 2.5
    dy = 0.7 if pressed else 0.0
    # side thickness (front face facing viewer)
    pen.poly([(cx - w/2, cy - h/2 + dy), (cx + w/2, cy - h/2 + dy), (cx + w/2, cy + h/2 + dy), (cx - w/2, cy + h/2 + dy)],
             "#94A3B8" if not pressed else "#3EB896", None, 0)
    pen.rrect(cx - w/2, cy - h/2 - 0.3 + dy, w, h - 0.3, 0.9, "#7CF2CB" if pressed else "#F8FAFC", "#64748B", 0.45)

# Let's redefine laptop cleanly with an explicit affine screen frame (origin, u_vec, v_vec) so lines/cursor map perfectly!
# Screen bottom-left (hinge far, x=62, y=55) to bottom-right (hinge near, x=69, y=67.5) -> width vector U = (7, 12.5) (length ~14.3 DIP).
# Screen vertical vector V (from hinge up to top) = (5.5, -21.5) (length ~22.2 DIP).
# Then lid top-left = (62+5.5, 55-21.5) = (67.5, 33.5); lid top-right = (69+5.5, 67.5-21.5) = (74.5, 46.0).
CODE_SCR_O = (62.0, 55.0)
CODE_SCR_U = (7.2, 12.6)
CODE_SCR_V = (5.4, -21.5)

def _code_scr_pt(u, v, v_vec=CODE_SCR_V):
    # u: 0..1 along hinge from far to near; v: 0..1 from hinge bottom to top of lid
    return (CODE_SCR_O[0] + CODE_SCR_U[0]*u + v_vec[0]*v, CODE_SCR_O[1] + CODE_SCR_U[1]*u + v_vec[1]*v)

def _lid_vector(lid: float):
    """lid=1 fully open (original pose); lid=0 closed flat onto the keyboard deck."""
    close_t = max(0.0, min(1.0, 1.0 - lid))
    vx = (1.0 - close_t) * CODE_SCR_V[0] + close_t * (-24.8)
    vy = (1.0 - close_t) * CODE_SCR_V[1] + close_t * (-0.6) - 4.0 * math.sin(math.pi * close_t)
    return (vx, vy)

def _code_draw_laptop(pen, pressed_set, written, frame_idx, lid=1.0):
    # Desk legs
    for lx, ly_top, ly_bot, col in ((36.5, 70.0, 80.5, "#EADBC8"), (72.0, 68.5, 79.5, "#DCC8B0"), (75.5, 63.5, 74.5, "#E5D3BE")):
        pen.rrect(lx - 1.7, ly_top - 2, 3.4, ly_bot - ly_top + 2, 1.3, col, INK, 1.35)
    # Desk top slab
    pen.shape([
        ("M", 34.5, 53.5), ("L", 75.0, 53.5), ("Q", 78.0, 53.5, 78.5, 55.5),
        ("L", 80.5, 68.5), ("Q", 81.0, 71.0, 78.0, 71.0), ("L", 35.5, 71.0),
        ("Q", 33.0, 71.0, 33.0, 68.5), ("L", 33.0, 56.0), ("Q", 33.0, 53.5, 34.5, 53.5), ("Z",),
    ], "#E6D2BA", INK, 1.8)
    pen.shape([
        ("M", 34.8, 54.0), ("L", 74.8, 54.0), ("Q", 77.2, 54.0, 77.7, 55.8),
        ("L", 79.2, 68.5), ("L", 35.0, 68.5), ("Q", 34.0, 68.5, 34.0, 67.0),
        ("L", 34.0, 55.5), ("Q", 34.0, 54.0, 34.8, 54.0), ("Z",),
    ], "#FCF6EE", None, 0)

    # Laptop base parallelogram matching screen hinge: front edge near cat at X=35.5, hinge from (62.0,55.0) to (69.2,67.6)
    pen.poly([(35.8, 54.6), CODE_SCR_O, (CODE_SCR_O[0]+CODE_SCR_U[0], CODE_SCR_O[1]+CODE_SCR_U[1]), (37.2, 67.8)], "#CBD5E1", INK, 1.6)
    pen.poly([(36.2, 54.8), (62.0, 55.0), (69.2, 67.6), (37.4, 67.4)], "#EEF3F9", None, 0)
    # Front edge thickness lip (cat side)
    pen.poly([(35.8, 54.6), (36.2, 54.8), (37.4, 67.4), (37.2, 67.8)], "#94A3B8", INK, 1.2)
    # Trackpad strip between front lip and keys
    pen.poly([(37.8, 56.2), (40.0, 56.4), (41.6, 66.2), (39.4, 66.0)], "#CBD5E1", "#94A3B8", 0.5)

    v_vec = _lid_vector(lid)
    close_t = max(0.0, min(1.0, 1.0 - lid))

    # Keyboard well and keys (covered by the lid once it closes past halfway)
    if close_t < 0.98:
        pen.poly([(40.4, 55.4), (62.0, 55.8), (67.5, 66.8), (41.8, 66.4)], "#64748B", None, 0)
        items = sorted([(ky, kx, r, c) for (r, c), (kx, ky) in CODE_KEY_CELLS.items()])
        for ky, kx, r, c in items:
            _code_draw_key(pen, kx, ky, pressed=((r, c) in pressed_set))

    bl = _code_scr_pt(0, 0, v_vec)
    br = _code_scr_pt(1, 0, v_vec)
    tl = _code_scr_pt(0, 1, v_vec)
    tr = _code_scr_pt(1, 1, v_vec)

    if close_t < 0.5:
        # Inner screen visible: bezel + code lines mapped with the moving lid vector
        pen.poly([br, (br[0]+1.3, br[1]-0.5), (tr[0]+1.3, tr[1]-0.5), tr], LID_SH, INK, 1.4)
        pen.poly([tl, tr, (tr[0]+1.3, tr[1]-0.5), (tl[0]+1.3, tl[1]-0.5)], "#F8FAFC", INK, 1.3)
        pen.poly([bl, br, tr, tl], LID, INK, 1.85)

        s0 = _code_scr_pt(0.11, 0.07, v_vec)
        s1 = _code_scr_pt(0.89, 0.07, v_vec)
        s2 = _code_scr_pt(0.89, 0.90, v_vec)
        s3 = _code_scr_pt(0.11, 0.90, v_vec)
        pen.poly([s0, s1, s2, s3], SCREEN_D, None, 0)

        for u, col in ((0.24, "#FB7185"), (0.34, "#FBBF24"), (0.44, MINT)):
            p = _code_scr_pt(u, 0.84, v_vec)
            pen.oval(p[0], p[1], 0.65, 0.65, col, None, 0)

        def scr_seg(u0, u1, v, col, w=1.2):
            p0, p1 = _code_scr_pt(u0, v, v_vec), _code_scr_pt(u1, v, v_vec)
            pen.line([("M", *p0), ("L", *p1)], col, w)

        palettes = (
            (("#A78BFA", 0.18), (SKY, 0.24), ("#FBBF24", 0.16)),
            ((MINT, 0.16), (SKY, 0.26), (MINT, 0.14)),
            (("#A78BFA", 0.18), ("#F472B6", 0.22), (SKY, 0.16)),
            (("#FBBF24", 0.16), (MINT, 0.24), ("#94A3B8", 0.14)),
            ((SKY, 0.24), ("#A78BFA", 0.18), (MINT, 0.14)),
        )
        row_h_v = 0.112
        scroll_base = written - 4.0
        v_anchor = 0.70
        min_v, max_v = 0.13, 0.77
        k_min = int(math.floor(scroll_base + (v_anchor - max_v) / row_h_v))
        k_max = int(math.ceil(scroll_base + (v_anchor - min_v) / row_h_v))
        for k in range(max(0, k_min), min(int(written), k_max) + 1):
            v = v_anchor - (k - scroll_base) * row_h_v
            if not (min_v <= v <= max_v):
                continue
            u_left = 0.18 + (k % 3) * 0.055
            frac = 1.0 if k < int(written) else max(0.12, written - int(written))
            budget = 0.66 * frac
            cur_u = u_left
            for col, tw in palettes[k % len(palettes)]:
                seg = min(tw, max(0.0, budget))
                if seg <= 0.01:
                    break
                nu = min(0.86, cur_u + seg)
                scr_seg(cur_u, nu, v, col, 1.2)
                cur_u = nu + 0.035
                budget -= (seg + 0.035)
                if cur_u >= 0.86:
                    break
            if k == int(written) and (frame_idx % 2 == 0 or frame_idx >= 8):
                c = _code_scr_pt(min(0.86, cur_u), v, v_vec)
                pen.oval(c[0], c[1], 0.6, 0.85, MINT, None, 0)
    else:
        # Outer lid back faces the viewer once past halfway down
        pen.poly([bl, br, tr, tl], "#CBD5E1", INK, 1.85)
        pen.poly([bl, br, tl, tr], "#E2E8F0", None, 0)
        pen.poly([_code_scr_pt(0.06, 0.1, v_vec), _code_scr_pt(0.94, 0.1, v_vec),
                  _code_scr_pt(0.94, 0.9, v_vec), _code_scr_pt(0.06, 0.9, v_vec)], "#F1F5F9", None, 0)
        c = _code_scr_pt(0.5, 0.5, v_vec)
        pen.oval(c[0], c[1], 2.6, 2.6, SEAL, None, 0)

    # Hinge bar
    pen.line([("M", *bl), ("L", *br)], LID_D, 2.0)

# ---------------------------------------------------------------------------
# Chibi side-view cat built from ORIGINAL Ragdoll components (same `ear`, `eye` style)
# All body/head/limbs drawn in ONE local coordinate space -> zero disconnection.
# ---------------------------------------------------------------------------

def _code_gaze_eye(pen, cx, cy, look_dir, rx=2.6, ry=4.7, blink=False, half=False):
    """The single visible eye on a right-facing profile.

    A frontal eye must not be reused here: the visible side plane is narrow, the
    iris leans toward the nose, and the slit pupil sits on its forward edge.
    ``look_dir`` still controls vertical gaze as the cat looks down to think.
    """
    if blink:
        pen.line([("M", cx - rx, cy + 0.2), ("Q", cx + 0.4, cy + 2.3, cx + rx + 0.7, cy - 0.7)], INK, 1.9)
        return
    lx, ly = look_dir
    tilt = -16.0
    oy_base = max(-0.45, min(0.75, (ly - 0.25) * 2.2))
    ox = cx + 0.65
    oy = cy + oy_base
    forward = max(0.25, min(1.0, lx))
    pen.oval(ox, oy, rx, ry, BLUE_D, INK, 1.45, deg=tilt)
    pen.oval(ox + 0.10, oy + 0.30, rx * 0.76, ry * 0.80, BLUE_M, None, 0, deg=tilt)
    pen.oval(ox + 0.16, oy + ry * 0.37, rx * 0.62, ry * 0.20, BLUE_L, None, 0, deg=tilt)
    pen.oval(ox + rx * (0.24 + 0.16 * forward), oy - 0.10 + oy_base * 0.2,
             rx * 0.25, ry * 0.57, PUPIL, None, 0, deg=-10)
    pen.oval(ox - rx * 0.32, oy - ry * 0.38, rx * 0.31, ry * 0.18, "#FFFFFF", None, 0)
    pen.oval(ox + rx * 0.40, oy + ry * 0.30, rx * 0.14, ry * 0.09, "#FFFFFF", None, 0)
    if half:
        # A seal-coloured upper lid leaves only a narrow forward-facing crescent.
        pen.oval(ox - 0.10, oy - ry * 0.55, rx + 0.85, ry * 0.67, SEAL, None, 0, deg=tilt)
        pen.line([("M", ox - rx - 0.55, oy - 0.75),
                  ("Q", ox + 0.15, oy + 0.85, ox + rx + 0.70, oy - 0.85)], INK, 1.8)


def _code_profile_blush(pen):
    """One small cheek mark below the visible eye, aligned with the side plane."""
    pen.oval(5.2, 9.0, 2.05, 1.05, BLUSH, None, 0, deg=26.0)

def _code_side_head(pen, look_target_local, blink=False, half=False):
    """Chibi Ragdoll side-profile head in local coords centered at (0,0), nose to the right (+X).
    Width ~46, height ~35, ears reach y=-33 -> chibi big head matching `front_face` style.
    """
    # Far ear (cat's left ear, peeking behind crown on upper-right)
    pen.push(10.5, -14.0, 22, 0.92)
    _code_ear_far(pen)
    pen.pop()

    # Head silhouette: fluffy cheek ruff on left, rounded crown, gentle forehead, profile nose, round chin
    head = [
        ("M", -16.5, -12.0),
        ("C", -9.0, -19.5, 4.0, -20.5, 11.5, -15.5),
        ("C", 16.0, -12.5, 18.5, -8.0, 19.5, -3.5),
        ("Q", 23.0, -1.8, 23.2, 1.2),
        ("Q", 23.2, 3.8, 20.6, 4.6),
        ("C", 20.5, 10.5, 15.5, 14.8, 6.5, 15.4),
        ("Q", -3.5, 16.0, -11.0, 13.0),
        ("L", -15.5, 13.8), ("L", -15.8, 10.8), ("L", -21.5, 9.2), ("L", -19.5, 5.8),
        ("L", -23.5, 3.2), ("L", -19.8, 0.5),
        ("C", -20.5, -5.0, -19.5, -9.0, -16.5, -12.0), ("Z",),
    ]
    pen.shape(head, CREAM, INK, 2.1)

    # One seal-point patch on the visible side plane, not a mirrored frontal pair.
    pen.push(4.0, -0.5, -12, 1.0)
    pen.shape([
        ("M", -7.5, -6.0), ("C", -2.0, -9.8, 6.8, -8.5, 9.8, -2.5),
        ("C", 11.6, 3.5, 8.4, 9.5, 2.5, 9.8), ("C", -4.0, 10.0, -8.5, 5.5, -8.0, -0.5),
        ("Q", -8.8, -3.5, -7.5, -6.0), ("Z",),
    ], SEAL, None, 0)
    pen.pop()

    # White blaze on forehead/nose bridge (front of patch)
    pen.shape([
        ("M", 3.0, -19.8), ("Q", 8.5, -19.8, 12.5, -16.5),
        ("Q", 15.5, -10.5, 18.2, -4.0), ("Q", 15.2, -2.2, 12.5, -4.5),
        ("Q", 8.5, -12.0, 3.0, -19.8), ("Z",),
    ], CREAM_HI, None, 0)

    # Cream-white muzzle & chin
    pen.shape([
        ("M", 10.5, 4.8), ("Q", 16.0, 2.4, 21.5, 4.2),
        ("C", 22.2, 9.8, 17.5, 14.2, 9.5, 14.6), ("C", 4.0, 14.6, 3.8, 8.5, 7.2, 6.2),
        ("Q", 8.8, 5.2, 10.5, 4.8), ("Z",),
    ], CREAM_HI, None, 0)

    # Re-outline silhouette cleanly
    pen.line(head, INK, 2.0)

    _code_profile_blush(pen)

    # Compute unit vector from eye to target in current local coordinates
    ex, ey = 7.4, -0.2
    dx, dy = look_target_local[0] - ex, look_target_local[1] - ey
    d = math.hypot(dx, dy) or 1.0
    _code_gaze_eye(pen, ex, ey, (dx/d, dy/d), blink=blink, half=half)

    # Profile nose and a single mouth curve back toward the visible cheek.
    pen.push(21.1, 2.5, 0, 0.88)
    pen.shape([("M", -2.0, -1.2), ("L", 1.9, -0.7),
               ("Q", 2.2, 0.4, 0.3, 1.3), ("L", -1.4, 0.3), ("Z",)], PINK_D, INK, 1.0)
    pen.line([("M", 0.3, 1.3), ("Q", -0.2, 3.5, -3.0, 3.1)], INK, 1.4)
    pen.pop()

    # Near ear (plush seal ear with pink inside and cream earmuff, modeled on original `ear()`)
    _code_ear_near(pen)

def _code_ear_far(pen):
    # From this side we see the outside of the far ear, never its pink interior.
    pen.shape([
        ("M", -7.5, 2.5), ("Q", -7.0, -5.5, -2.2, -14.5),
        ("Q", 0.5, -17.5, 3.0, -14.0), ("Q", 8.0, -5.5, 8.5, 2.5),
        ("Q", 0.5, 4.5, -7.5, 2.5), ("Z",),
    ], SEAL, INK, 2.0)
    pen.shape([
        ("M", -4.2, 1.2), ("Q", -3.6, -4.8, -0.6, -11.8),
        ("Q", 0.2, -13.5, 1.8, -11.5), ("Q", -1.5, -4.5, -4.2, 1.2), ("Z",),
    ], SEAL_D, None, 0)

def _code_ear_near(pen):
    # Positioned on top-left of head
    pen.push(-8.0, -14.5, -12, 1.06)
    pen.shape([
        ("M", -9.0, 3.0), ("Q", -9.2, -6.0, -2.8, -16.0),
        ("Q", 0.0, -19.5, 2.8, -15.5), ("Q", 8.8, -6.0, 9.0, 3.0),
        ("Q", 0, 5.8, -9.0, 3.0), ("Z",),
    ], SEAL, INK, 2.05)
    pen.shape([
        ("M", -5.0, 1.0), ("Q", -4.4, -4.8, -0.4, -11.8),
        ("Q", 3.5, -4.5, 4.5, 1.2), ("Q", 0, 2.5, -5.0, 1.0), ("Z",),
    ], PINK, None, 0)
    pen.shape([
        ("M", -5.8, 2.2), ("Q", -2.0, -1.8, 0.2, 0.4),
        ("Q", 2.4, -1.6, 5.5, 2.2), ("Q", 0, 4.0, -5.8, 2.2), ("Z",),
    ], CREAM_HI, None, 0)
    pen.pop()

def _code_limb_arm(pen, sh, paw, w=9.0, fill=CREAM_HI):
    """Curved foreleg drawn as smooth open-path stroke (caps hidden inside body or under paw mitten),
    plus a clean oval paw pad with two toe grooves at the wrist end."""
    sx, sy = sh
    px, py = paw
    # Elbow bows slightly downward below the shoulder-wrist line for a natural cat arm curve
    cx = sx + (px - sx) * 0.45
    cy = sy + (py - sy) * 0.45 + 4.2
    cmds = [("M", sx, sy), ("Q", cx, cy, px, py)]
    pen.line(cmds, INK, w + 3.2)
    pen.line(cmds, fill, w)
    toe_c = "#DFCFC3" if fill == CREAM_HI else "#D8C8BC"
    pen.line([("M", px + 2.6, py - 1.5), ("L", px + 3.0, py + 0.2)], toe_c, 1.2)
    pen.line([("M", px + 0.4, py - 1.3), ("L", px + 0.8, py + 0.5)], toe_c, 1.2)

def _code_cat_torso(pen):
    body = [
        ("M", -12.0, -25.0),
        ("C", -19.5, -19.0, -20.5, -5.0, -15.0, 0.5),
        ("Q", -2.0, 4.5, 12.5, 0.8),
        ("C", 18.5, -3.5, 18.5, -17.0, 11.0, -24.5),
        ("Q", 0.0, -30.0, -12.0, -25.0), ("Z",),
    ]
    pen.shape(body, CREAM, INK, 2.1)
    pen.shape([
        ("M", -11.5, -23.5), ("C", -17.5, -16.0, -18.0, -5.0, -13.5, 0.5), ("Q", -8.5, 2.0, -6.5, -0.5),
        ("Q", -10.5, -10.0, -8.5, -22.0), ("Z",),
    ], CREAM_SH, None, 0)

def _code_cat_chest_bib(pen):
    # White chest fluff on front-right of chest (covers near shoulder root cleanly, no inner seam line)
    pen.shape([
        ("M", 6.5, -24.0), ("L", 11.5, -19.5), ("L", 10.2, -17.5), ("L", 14.0, -13.0), ("L", 12.2, -11.5),
        ("Q", 14.8, -4.5, 11.5, -0.5), ("Q", 5.0, -2.0, 5.5, -10.0), ("Q", 7.5, -17.0, 6.5, -24.0), ("Z",),
    ], CREAM_HI, None, 0)

def _code_hind_paw(pen):
    pen.oval(9.5, 0.2, 5.0, 2.6, SEAL, INK, 1.7, deg=-8)
    pen.line([("M", 10.5, -0.5), ("L", 10.8, 1.3)], SEAL_D, 1.1)
    pen.line([("M", 12.4, -0.4), ("L", 12.7, 1.1)], SEAL_D, 1.1)

def _code_to_local(pen, sx, sy):
    a, b, c, d, e, f = pen.mat
    # pen.pt maps local (lx, ly) -> ((a*lx + c*ly + e)*SS, (b*lx + d*ly + f)*SS)
    px = (sx + PAD_DIP)
    py = (sy + PAD_DIP)
    dx, dy = px - e, py - f
    det = a*d - b*c
    return ((d*dx - c*dy)/det, (-b*dx + a*dy)/det)

# Typing choreography (12 frames): left/right paws alternate strictly
# Far paw = cat's left paw (behind near side), works far rows c in (2,3) of left keys (r=0,1)
# Near paw = cat's right paw (front), works near rows c in (0,1) of right-ish keys (r=1,2,3)
CODE_NEAR_CELLS = [(3, 2), (3, 3), (2, 2), (3, 3), (2, 3), (3, 2), (2, 2)]
CODE_FAR_CELLS  = [(1, 0), (2, 0), (1, 1), (2, 0), (2, 1), (1, 0), (1, 0)]
CODE_LIFT_SEQ = [
    # (near_target_cell, near_lift, far_target_cell, far_lift, near_press, far_press)
    (0, 0.0, 0, 3.2, True, False),
    (0, 2.6, 1, 0.0, False, True),
    (1, 0.0, 1, 3.2, True, False),
    (1, 2.6, 2, 0.0, False, True),
    (3, 0.0, 2, 3.2, True, False),
    (3, 2.6, 3, 0.0, False, True),
    (4, 0.0, 3, 3.2, True, False),
    (5, 0.0, 4, 0.0, False, False),  # settle: both on keys
    (5, 0.0, 4, 0.0, False, False),  # think 8..11
    (5, 0.0, 4, 0.0, False, False),
    (5, 0.0, 4, 0.0, False, False),
    (5, 0.0, 4, 0.0, False, False),
]
CODE_WRITTEN = (3.25, 3.68, 4.12, 4.55, 4.98, 5.42, 5.85, 5.85, 5.85, 5.85, 5.85, 5.85)
CODE_HEAD_TILT = (5.0, 3.0, 5.5, 3.2, 5.0, 3.0, 5.2, 5.5, 12.0, 14.5, 13.0, 8.0)

def draw_cushion(pen: Pen):
    pen.push(20.5, 79.2)
    pen.shape([
        ("M", -16.0, -1.2), ("L", -16.0, 0.8), ("C", -16.0, 3.5, -8.0, 4.2, 0, 4.2),
        ("C", 8.0, 4.2, 16.0, 3.5, 16.0, 0.8), ("L", 16.0, -1.2), ("Z",),
    ], "#A594EA", INK, 1.75)
    pen.oval(0, -1.4, 16.0, 4.6, "#DDD6FE", INK, 1.75)
    pen.pop()


def draw_coding_cat(pen: Pen, i: int = 0, paw_lift: float = 0.0, paw_retract: float = 0.0,
                    head_tilt=None, look_target=None, blink=None, half=None,
                    bob_override=None, sw_override=None, cushion=True,
                    cat_dx: float = 0.0, body_sx: float = 1.0):
    """Side-seated coding cat body only (no desk, bubble or ground shadow).

    Optional offsets let transition frames lift/retract paws, turn the head or
    lean the body while reusing the exact loop anatomy and colours.
    """
    if cushion:
        draw_cushion(pen)
    nc_idx, nlift, fc_idx, flift, npress, fpress = CODE_LIFT_SEQ[i]
    ncell, fcell = CODE_NEAR_CELLS[nc_idx], CODE_FAR_CELLS[fc_idx]
    bob = (0, -0.35, 0, -0.35, 0, -0.35, 0, 0, 0, -0.4, -0.6, -0.2)[i] if bob_override is None else bob_override
    sw = (0, 1.0, 1.8, 1.0, 0, -0.8, -1.2, -0.5, 0.3, 1.0, 0.5, 0)[i] if sw_override is None else sw_override
    tilt = (5.0, 3.0, 5.5, 3.2, 5.0, 3.0, 5.2, 5.5, 12.0, 14.5, 13.0, 8.0)[i] if head_tilt is None else head_tilt
    thinking = (i >= 8) if half is None else half
    do_blink = (i == 4) if blink is None else blink

    CAT_X, CAT_Y = 20.5 + cat_dx, 78.0
    pen.push(CAT_X, CAT_Y + bob * 0.4, 0.0, 1.0)
    if body_sx != 1.0:
        pen._mul((body_sx, 0.0, 0.0, 1.0, 0.0, 0.0))

    tail(pen, [(-11.0, -3.0), (-17.5, 2.2), (-20.5, -5.0 + sw), (-17.5, -12.0 + sw)], width=6.0)

    far_stage = CODE_KEY_CELLS[fcell]
    far_local = _code_to_local(pen, far_stage[0] - paw_retract * 12.0, far_stage[1] - flift - paw_lift)
    _code_limb_arm(pen, (-1.5, -21.5), far_local, w=8.4, fill="#F2E9DE")
    _code_cat_torso(pen)

    near_stage = CODE_KEY_CELLS[ncell]
    near_local = _code_to_local(pen, near_stage[0] - paw_retract * 14.0, near_stage[1] - nlift - paw_lift)
    _code_limb_arm(pen, (5.5, -19.5), near_local, w=9.0, fill=CREAM_HI)
    _code_cat_chest_bib(pen)
    _code_hind_paw(pen)

    pen.push(2.0, -40.0, tilt, 1.0)
    if look_target is not None:
        tgt_stage = look_target
    elif thinking:
        tgt_stage = _code_scr_pt(0.48, 0.30)
    else:
        v_anchor = 0.70
        row_h_v = 0.112
        written = CODE_WRITTEN[i]
        scroll_base = written - 4.0
        v_cur = max(0.2, min(0.72, v_anchor - (int(written) - scroll_base) * row_h_v))
        tgt_stage = _code_scr_pt(0.48, v_cur)
    a, b, c, d, e, f = pen.mat
    px_t = tgt_stage[0] + PAD_DIP - e
    py_t = tgt_stage[1] + PAD_DIP - f
    det = a*d - b*c
    tl_x = (d*px_t - c*py_t)/det
    tl_y = (-b*px_t + a*py_t)/det
    _code_side_head(pen, (tl_x, tl_y), blink=do_blink, half=thinking)
    pen.pop()
    pen.pop()


def frame_coding(i):
    pen = Pen()
    thinking = i >= 8
    nc_idx, nlift, fc_idx, flift, npress, fpress = CODE_LIFT_SEQ[i]
    ncell, fcell = CODE_NEAR_CELLS[nc_idx], CODE_FAR_CELLS[fc_idx]
    pressed_set = set()
    if npress: pressed_set.add(ncell)
    if fpress: pressed_set.add(fcell)

    # Ground shadow (desk feet at y~80.5, cushion bottom at y~80.5)
    pen.oval(43, 81.0, 37, 3.2, "#0F172A", None, 0)
    draw_cushion(pen)
    _code_draw_laptop(pen, pressed_set, CODE_WRITTEN[i], i)
    draw_coding_cat(pen, i, cushion=False)

    # Tap impact ticks right next to pressed key in stage coords
    if npress:
        kp = CODE_KEY_CELLS[ncell]
        pen.line([("M", kp[0]+3.0, kp[1]+2.0), ("L", kp[0]+5.0, kp[1]+2.8)], MINT_D, 1.4)
        pen.line([("M", kp[0]+1.0, kp[1]+3.2), ("L", kp[0]+2.4, kp[1]+4.6)], MINT_D, 1.3)
    if fpress:
        kp = CODE_KEY_CELLS[fcell]
        pen.line([("M", kp[0]-3.2, kp[1]-2.0), ("L", kp[0]-4.8, kp[1]-3.4)], MINT_D, 1.4)
        pen.line([("M", kp[0]-0.8, kp[1]-2.8), ("L", kp[0]-1.4, kp[1]-4.8)], MINT_D, 1.3)

    draw_code_bubble(pen, thinking=thinking)
    return finish(pen)


def draw_code_bubble(pen: Pen, thinking=False, scale: float = 1.0):
    """Bubble at top-right above screen (fixed slot, clear of both ears and screen)."""
    if scale <= 0.05:
        return
    pen.push(62.7, 9.4, 0.0, scale)
    pen.push(-62.7, -9.4, 0.0, 1.0)
    bx_b, by_b = 51.0, 2.5
    if thinking:
        pen.oval(54.0, by_b + 19.5, 1.5, 1.5, "#FFFFFF", INK, 1.3)
        pen.oval(52.2, by_b + 14.8, 2.0, 2.0, "#FFFFFF", INK, 1.35)
        pen.rrect(bx_b, by_b, 23.5, 13.8, 6.8, "#FFFFFF", INK, 1.65)
        for dx in (6.8, 11.75, 16.7):
            pen.oval(bx_b + dx, by_b + 6.9, 1.55, 1.55, MINT_D, None, 0)
    else:
        x, y, w, h, r = bx_b, by_b, 23.5, 13.8, 6.2
        pen.shape([
            ("M", x + r, y), ("L", x + w - r, y),
            ("Q", x + w, y, x + w, y + r), ("L", x + w, y + h - r),
            ("Q", x + w, y + h, x + w - r, y + h),
            ("L", x + 10.5, y + h), ("L", x + 5.5, y + h + 5.2), ("L", x + 6.5, y + h),
            ("L", x + r, y + h), ("Q", x, y + h, x, y + h - r),
            ("L", x, y + r), ("Q", x, y, x + r, y), ("Z",),
        ], "#FFFFFF", INK, 1.65)
        cy_b = y + h/2
        pen.line([("M", 8.8 + bx_b, cy_b - 2.6), ("L", 5.8 + bx_b, cy_b), ("L", 8.8 + bx_b, cy_b + 2.6)], MINT_D, 1.8)
        pen.line([("M", 16.6 + bx_b, cy_b - 2.6), ("L", 19.6 + bx_b, cy_b), ("L", 16.6 + bx_b, cy_b + 2.6)], MINT_D, 1.8)
        pen.line([("M", 13.8 + bx_b, cy_b - 3.2), ("L", 11.4 + bx_b, cy_b + 3.2)], SKY, 1.65)
    pen.pop()
    pen.pop()


def draw_wait_badge(pen: Pen, pulse: float = 1.0):
    pen.push(13, 16, 0, pulse)
    pen.oval(0, 0, 10.0, 10.0, AMBER, "#FFFFFF", 2.6)
    pen.oval(0, 0, 10.0, 10.0, None, INK, 1.3)
    pen.rrect(-1.7, -5.4, 3.4, 6.8, 1.6, "#FFFFFF", None, 0)
    pen.oval(0, 4.6, 1.8, 1.8, "#FFFFFF", None, 0)
    pen.pop()


def draw_sleep_zzz(pen: Pen, drift: float):
    pen.push(74 + drift, 28 - drift * 0.7)
    pen.line([("M", -2.3, -2.3), ("L", 2.3, -2.3), ("L", -2.3, 2.3), ("L", 2.3, 2.3)], LILAC, 1.8)
    pen.pop()
    pen.push(80.5 + drift, 15.5 - drift)
    pen.line([("M", -3.2, -3.2), ("L", 3.2, -3.2), ("L", -3.2, 3.2), ("L", 3.2, 3.2)], LILAC, 2.1)
    pen.pop()
    pen.oval(85.2 + drift, 6.5, 1.2, 1.2, LILAC_L, None, 0)


# ---------------------------------------------------------------------------
# Waiting: seated front-facing ragdoll with both front paws resting on the floor
# (no waving arm), calm expectant breathing + blink, crisp amber ! badge.
# ---------------------------------------------------------------------------

def draw_waiting_cat(pen: Pen, i: int = 0, bob=None, sway=None, blink=None,
                     look=(0.0, 0.2), head_deg=None, mouth="w", paw_raise=0.0):
    """Front-facing seated Ragdoll body only (no ground shadow or ! badge)."""
    b = (0, -0.4, -0.7, -0.5, 0, -0.2, 0.2, 0, -0.3, -0.6, -0.3, 0)[i % 12] if bob is None else bob
    sw = (-0.8, -0.5, 0, 0.5, 0.8, 0.4, 0, -0.4, -0.7, -0.3, 0, -0.5)[i % 12] if sway is None else sway
    bl = (i % 12) in (5, 6) if blink is None else blink
    deg = -2.0 + sw * 1.4 if head_deg is None else head_deg

    tail(pen, [(26, 74 + b), (13, 73 + b), (8, 62 - sw + b), (13, 55 - sw + b)], width=6.8)
    pen.shape([
        ("M", 30, 49 + b), ("C", 20, 58 + b, 20, 75 + b, 28, 79.5 + b),
        ("Q", 43, 82 + b, 58, 79.5 + b), ("C", 66, 75 + b, 66, 58 + b, 56, 49 + b),
        ("Z",),
    ], CREAM, INK, 2.1)
    pen.shape([
        ("M", 54, 55 + b), ("C", 63, 63 + b, 62, 76 + b, 53, 79.2 + b),
        ("C", 62, 76 + b, 60, 62 + b, 55, 55 + b), ("Z",),
    ], CREAM_SH, None, 0)
    pen.shape([
        ("M", 32, 50 + b), ("Q", 28, 58 + b, 32, 62 + b), ("Q", 29, 67 + b, 36, 70 + b),
        ("Q", 43, 74 + b, 50, 70 + b), ("Q", 57, 67 + b, 54, 62 + b),
        ("Q", 58, 58 + b, 54, 50 + b), ("Z",),
    ], CREAM_HI, None, 0)
    pen.oval(29.0, 79.0, 4.8, 2.5, SEAL, INK, 1.7)
    pen.oval(57.0, 79.0, 4.8, 2.5, SEAL, INK, 1.7)

    for px, side in ((35.5, -1), (50.5, 1)):
        pen.shape([
            ("M", px - 4.8, 59 + b - paw_raise), ("Q", px - 5.2, 68 + b - paw_raise * 0.5, px - 4.6, 76.5 - paw_raise),
            ("C", px - 4.2, 79.8 - paw_raise, px + 4.2, 79.8 - paw_raise, px + 4.6, 76.5 - paw_raise),
            ("Q", px + 5.0, 68 + b - paw_raise * 0.5, px + 4.2, 59 + b - paw_raise), ("Z",),
        ], CREAM_HI, INK, 1.9)
        pen.line([("M", px - 1.6, 75.6 - paw_raise), ("L", px - 1.6, 78.0 - paw_raise)], CREAM_SH, 1.2)
        pen.line([("M", px + 1.6, 75.6 - paw_raise), ("L", px + 1.6, 78.0 - paw_raise)], CREAM_SH, 1.2)

    front_face(pen, expr="open", look=look, mouth=mouth, dx=43.0, dy=34.5 + b, deg=deg, blink=bl)


def frame_waiting(i: int) -> Image.Image:
    pen = Pen()
    bob = (0, -0.4, -0.7, -0.5, 0, -0.2, 0.2, 0, -0.3, -0.6, -0.3, 0)[i % 12]
    shadow(pen, 43, 81.2, 25, 3.1)
    draw_waiting_cat(pen, i)
    pulse = 1.0 + (0.06 if i % 6 in (1, 2) else 0.0)
    draw_wait_badge(pen, pulse)
    return finish(pen)


# ---------------------------------------------------------------------------
# Sleeping: curled round mochi ball, wrapped plume tail, floating Zzz
# ---------------------------------------------------------------------------

def draw_sleeping_cat(pen: Pen, i: int = 0, breath=None, face="sleep", blink=False,
                      look=(0.0, 0.2), mouth="w", head_dy=0.0, head_deg=None, squash=(1.0, 1.0)):
    """Curled mochi sleeping cat body only (no ground shadow or Zzz)."""
    br = (0, 0.6, 1.2, 1.6, 1.5, 1.0, 0.4, 0)[i % 8] if breath is None else breath
    if squash != (1.0, 1.0):
        sx, sy = squash
        pen.push(43, 80.0)
        pen._mul((sx, 0.0, 0.0, sy, 0.0, 0.0))
        pen.push(-43, -80.0)
    pen.shape([
        ("M", 14, 67 - br * 0.3),
        ("C", 12, 50 - br, 27, 44 - br, 45, 44 - br),
        ("C", 64, 44 - br, 77, 53 - br * 0.8, 75, 68),
        ("C", 74, 78, 62, 80, 44, 80), ("C", 25, 80, 15, 77, 14, 67), ("Z",),
    ], CREAM, INK, 2.1)
    pen.shape([
        ("M", 62, 75), ("C", 74, 69, 72, 53 - br, 62, 48 - br),
        ("C", 75, 53 - br, 77, 73, 62, 79), ("Z",),
    ], CREAM_SH, None, 0)

    tail(pen, [(70, 70), (73, 80), (46, 82), (21, 78)], width=6.4)
    pen.line([("M", 32, 75.2), ("L", 33.4, 80.0)], SEAL_D, 1.6)
    pen.line([("M", 38, 76.0), ("L", 39.2, 80.8)], SEAL_D, 1.6)

    deg = -5.0 if head_deg is None else head_deg
    dy = 55.5 - br * 0.5 + head_dy
    if face == "sleep":
        front_face(pen, expr="sleep", mouth=mouth, dx=43, dy=dy, deg=deg)
    else:
        front_face(pen, expr="open", look=look, mouth=mouth, dx=43, dy=dy, deg=deg, blink=blink)
    pen.oval(37.0, 73.5, 4.5, 2.7, CREAM_HI, INK, 1.6)
    pen.oval(46.0, 73.8, 4.5, 2.7, CREAM_HI, INK, 1.6)
    if squash != (1.0, 1.0):
        pen.pop()
        pen.pop()


def frame_sleeping(i: int) -> Image.Image:
    pen = Pen()
    breath = (0, 0.6, 1.2, 1.6, 1.5, 1.0, 0.4, 0)[i % 8]
    shadow(pen, 43, 80.5, 28, 3.4)
    draw_sleeping_cat(pen, i)
    drift = (-0.8, -0.3, 0.3, 0.8, 1.0, 0.8, 0.3, -0.4)[i % 8]
    draw_sleep_zzz(pen, drift)
    return finish(pen)


# ---------------------------------------------------------------------------
# Cheer (click to say hi, ~900ms one-shot): happy jump + squash landing + hearts
# ---------------------------------------------------------------------------

def frame_cheer(i: int) -> Image.Image:
    lift = (0.0, -5.0, -9.0, -10.0, -8.0, -1.0, 1.2, 0.0)[i]
    sx = (1.10, 0.94, 1.03, 1.05, 1.0, 1.14, 1.04, 1.0)[i]
    sy = (0.88, 1.08, 1.02, 1.0, 1.02, 0.86, 0.98, 1.0)[i]
    tilt = (-5, 6, -5, 4, -2, 0, 0, 0)[i]

    pen = Pen()
    shadow(pen, 44, 81.2, 22 - lift * 0.6, 3.0 + lift * 0.05)

    # Transform body around ground pivot (44, 80.5) with squash/stretch and lift
    pen.push(0, lift)
    pen.push(44, 80.5, tilt)
    pen._mul((sx, 0.0, 0.0, sy, 44 * (1.0 - sx), 80.5 * (1.0 - sy)))
    pen.push(-44, -80.5)

    # Joyful raised tail high behind
    tail(pen, [(28, 68), (14, 63), (10, 48), (16, 42)], width=6.4)

    # Chubby floating body
    pen.shape([
        ("M", 30, 46), ("C", 21, 55, 22, 74, 29, 78), ("Q", 44, 81, 59, 78),
        ("C", 66, 74, 67, 55, 58, 46), ("Z",),
    ], CREAM, INK, 2.1)
    pen.oval(44, 65, 11, 9, CREAM_HI, None, 0)
    pen.oval(34, 77.5, 4.5, 3.0, SEAL, INK, 1.7, deg=12)
    pen.oval(54, 77.5, 4.5, 3.0, SEAL, INK, 1.7, deg=-12)

    # Both paws raised high in celebration
    for side, ang in ((-1, -36), (1, 36)):
        pen.push(44 + side * 15, 56, ang, 1.0)
        pen.shape([
            ("M", -5, 5), ("Q", -6, -6, -4.5, -12), ("C", -3.5, -17, 5.5, -17, 6.5, -12),
            ("Q", 8, -5, 5, 5), ("Z",),
        ], CREAM_HI, INK, 1.9)
        pen.oval(1, -10.5, 2.8, 3.0, PINK, None, 0)
        pen.pop()

    front_face(pen, expr="happy", mouth="smile", dy=33, deg=0)
    for _ in range(3):
        pen.pop()

    # Hearts + sparkles bloom well outside the face silhouette
    t = i / 7.0
    if i >= 1:
        heart(pen, 9 - t * 1.5, 21 - t * 7, 4.8 * min(1.0, 0.5 + t * 2), HEART)
        heart(pen, 78 + t * 1.5, 19 - t * 8, 5.4 * min(1.0, 0.5 + t * 2), HEART)
    for sx2, sy2 in ((7, 38), (81, 37)):
        pen.line([("M", sx2 - 2.0, sy2), ("L", sx2 + 2.0, sy2)], AMBER, 1.4)
        pen.line([("M", sx2, sy2 - 2.0), ("L", sx2, sy2 + 2.0)], AMBER, 1.4)
    return finish(pen)

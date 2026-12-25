"""Transition bridge choreography for Ragdoll cat mood changes.

Each bridge builder returns ``n_total - 2`` interior padded-canvas frames
(``CANVAS_OUT`` squares, stage origin at ``(PAD_OUT, PAD_OUT)``). ``build_sprites``
wraps them with the exact source loop frame 0 at index 0 and the exact target
loop frame 0 at the final index, guaranteeing zero jump on entry or landing.
"""
from __future__ import annotations

import math
from PIL import Image

from cat_art import (
    AMBER, CREAM, CREAM_HI, CREAM_SH, INK, LILAC, SEAL, SKY, MINT_D,
    Pen, finish, shadow, tail, front_face, eye, nose_mouth, blush, ear,
    _code_limb_arm, _code_side_head, _code_gaze_eye, _code_profile_blush,
    draw_cushion, draw_coding_cat, draw_waiting_cat, draw_sleeping_cat,
    draw_code_bubble, draw_wait_badge, draw_sleep_zzz,
    _code_draw_laptop,
)


def _smooth(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def _draw_desk_scaled(pen: Pen, lid: float = 1.0, drop: float = 0.0,
                      scale: float = 1.0, bubble_scale: float = 0.0):
    """Desk + laptop anchored at stage ground point (56, 80.5).

    drop>0 sinks it toward the floor; scale<1 shrinks it toward its own centre.
    Single matrix composition avoids cumulative push/scale offset drift.
    """
    if scale <= 0.05:
        return
    # Shrink toward the desk's own geometric centre (57, 62) so a small desk stays
    # in place in front of the cat instead of sliding away to the right.
    ax, ay = 57.0, 62.0
    pen.push(ax, ay + drop, 0.0, 1.0)
    pen._mul((scale, 0.0, 0.0, scale, 0.0, 0.0))
    pen.push(-ax, -ay)
    _code_draw_laptop(pen, set(), 4.55, 2, lid=lid)
    pen.pop()
    pen.pop()
    if bubble_scale > 0.05:
        draw_code_bubble(pen, thinking=True, scale=bubble_scale)


# ---------------------------------------------------------------------------
# Three-quarter "turning" cat: ONE unified front-ish head with sliding mask/eye
# offset so mid-turn frames never switch head templates abruptly.
# ---------------------------------------------------------------------------

def _draw_turn_cat(pen: Pen, turn: float, paw_lift: float = 0.0, bob: float = 0.0,
                   blink: bool = False, mouth: str = "w", squash=(1.0, 1.0)):
    """turn=0.0 seated sideways facing right; turn=1.0 front-facing seated."""
    t = max(0.0, min(1.0, turn))
    e = _smooth(t)
    # Body centre moves from side-sit x~29 to front-sit x~43; head moves similarly.
    body_cx = 29.0 + 14.0 * e
    head_cx = 22.5 + 20.5 * e
    head_cy = 38.5 + bob

    shadow(pen, body_cx + 3.0, 81.0, 22.0 + 4.0 * e, 3.2)
    pen.push(0.0, bob)
    pen.push(body_cx, 79.5, 0.0, 1.0)
    pen._mul((squash[0], 0.0, 0.0, squash[1], 0.0, 0.0))
    pen.push(-body_cx, -79.5)

    # Tail curls on the left in both poses -> same tail works throughout!
    tail(pen, [
        (body_cx - 13.0, 73.0),
        (body_cx - 20.0, 79.0),
        (body_cx - 24.0, 66.0 - 4.0 * e),
        (body_cx - 19.0, 58.0 - 4.0 * e),
    ], width=6.6)

    # Single coherent body silhouette (slightly wider as cat faces front)
    w = 16.5 + 4.5 * e
    pen.shape([
        ("M", body_cx - w * 0.5, 49.5), ("C", body_cx - w, 58.0, body_cx - w, 75.0, body_cx - w * 0.72, 79.3),
        ("Q", body_cx, 82.0, body_cx + w * 0.78, 79.3),
        ("C", body_cx + w * 1.02, 74.0, body_cx + w * 0.92, 58.0, body_cx + w * 0.5, 49.5),
        ("Q", body_cx, 45.0, body_cx - w * 0.5, 49.5), ("Z",),
    ], CREAM, INK, 2.1)
    pen.shape([
        ("M", body_cx - w * 0.2, 51.0), ("Q", body_cx - 7, 60, body_cx - 3, 71),
        ("Q", body_cx + 5, 74, body_cx + w * 0.35, 64), ("Q", body_cx + w * 0.35, 55, body_cx + w * 0.2, 50), ("Z",),
    ], CREAM_HI, None, 0)
    pen.oval(body_cx - w * 0.66, 79.0, 4.8, 2.5, SEAL, INK, 1.6)
    pen.oval(body_cx + w * 0.64, 79.0, 4.8, 2.5, SEAL, INK, 1.6)

    # Front paws: at turn=0 right paw reaches right toward keys; as turn->1 paws plant symmetrically
    paw_positions = []
    for side in (-1, 1):
        plant_x = body_cx + side * 7.5
        plant_y = 67.0
        # Side-sit paw targets: both paws extended right toward keyboard (y~62)
        reach_x = body_cx + (16.5 if side == 1 else 13.0)
        reach_y = 62.0 if side == 1 else 61.0
        px = reach_x * (1.0 - e) + plant_x * e
        py = reach_y * (1.0 - e) + plant_y * e - paw_lift
        paw_positions.append((px, py, side))
    # Draw far paw, torso bib already drawn -> draw arms on top of body chest
    for px, py, side in paw_positions:
        if py < 70.5:
            _code_limb_arm(pen, (body_cx + side * 6.0, 57.0), (px, py), w=8.8, fill=CREAM_HI)
            pen.oval(px + 0.6, py, 4.4, 3.8, CREAM_HI, INK, 1.8)
        else:
            # Planted leg with grounded paw
            pen.shape([
                ("M", px - 4.7, 58), ("Q", px - 5.1, 68, px - 4.5, py - 0.5),
                ("C", px - 4.1, py + 4.2, px + 4.1, py + 4.2, px + 4.5, py - 0.5),
                ("Q", px + 5.0, 68, px + 4.3, 58), ("Z",),
            ], CREAM_HI, INK, 1.9)
            pen.line([("M", px - 1.6, py - 1.2), ("L", px - 1.6, py + 1.2)], CREAM_SH, 1.2)
            pen.line([("M", px + 1.6, py - 1.2), ("L", px + 1.6, py + 1.2)], CREAM_SH, 1.2)
    pen.pop()
    pen.pop()

    # Keep the same profile anatomy as the coding loop until the head has turned
    # far enough for its far eye to become visible. This avoids a frontal-eyed
    # side cat in the first/last frames of a mood transition.
    if t <= 0.20:
        pen.push(head_cx, head_cy, 5.0 * (1.0 - e), 1.0)
        _code_side_head(pen, (45.0, 4.0), blink=blink)
        pen.pop()
        return body_cx

    # Turning head: the far eye appears only after the face is mostly frontal.
    pen.push(head_cx, head_cy, -4.0 * (1.0 - e), 1.0)
    ear_dx = 14.0 + 1.5 * e
    ear(pen, -ear_dx, -14.5, -20 + 2 * (1.0 - e), 1.02)
    ear(pen, ear_dx + 2.5 * (1.0 - e), -14.5, 20 + 6 * (1.0 - e), 1.04)
    head = [
        ("M", -24.5, -5), ("C", -24, -18.5, -11.5, -23, 0, -22.8),
        ("C", 11.5, -23, 24, -18.5, 24.5, -5), ("L", 28.0, -0.2), ("L", 24.8, 2.0),
        ("L", 27.2, 6.0), ("C", 23.5, 16.5, 12.5, 21.0, 0, 21.0),
        ("C", -12.5, 21.0, -23.5, 16.5, -27.2, 6.0), ("L", -24.8, 2.0), ("L", -28.0, -0.2), ("Z",),
    ]
    pen.shape(head, CREAM, INK, 2.1)
    off = 7.5 * (1.0 - e)  # face features shifted toward nose (+X) when sideways
    for sx in (-1, 1):
        pen.push(sx * off, 0)
        pen.shape([
            ("M", 5.6, -13.5), ("C", 12, -16.5, 22.5, -13, 23.2, -3.5),
            ("C", 23.8, 4.5, 18.2, 12.2, 11.5, 11.5), ("C", 6.2, 10.8, 4.6, 1.5, 5.6, -13.5), ("Z",),
        ], SEAL, None, 0)
        pen.pop()
    pen.shape([
        ("M", -4.8 + off, -22.8), ("Q", off, -24.2, 4.8 + off, -22.8),
        ("C", 3.5 + off, -12, 2.8 + off, -3, 3.6 + off, 5.5), ("Q", off, 8, -3.6 + off, 5.5),
        ("C", -2.8 + off, -3, -3.5 + off, -12, -4.8 + off, -22.8), ("Z",),
    ], CREAM_HI, None, 0)
    pen.shape([
        ("M", -10.5 + off, 8), ("Q", off, 4.6, 10.5 + off, 8),
        ("C", 13.5 + off, 13.5, 8.5 + off, 20, off, 20.4), ("C", -8.5 + off, 20, -13.5 + off, 13.5, -10.5 + off, 8), ("Z",),
    ], CREAM_HI, None, 0)
    pen.line(head, INK, 2.0)
    eye_dx = 10.2 + 1.0 * e
    if e < 0.50:
        _code_gaze_eye(pen, 7.4, -0.2, (0.95, 0.25), blink=blink)
        _code_profile_blush(pen)
    else:
        eye(pen, -eye_dx + off, 0.2, 4.2, 5.1, (0.8 * (1.0 - e), 0.2), blink=blink)
        eye(pen, eye_dx + off, 0.2, 4.2, 5.1, (0.8 * (1.0 - e), 0.2), blink=blink)
        blush(pen, -17.5 + off * 0.6, 8.8, 3.2, 1.9)
        blush(pen, 17.5 + off, 8.8, 3.2, 1.9)
    nose_mouth(pen, off, 6.8, mouth, 1.0)
    pen.pop()
    return body_cx


# ---------------------------------------------------------------------------
# Bridge builders: each returns (count - 2) interior frames.
# ---------------------------------------------------------------------------

def _coding_waiting():
    """Stop typing -> turn toward you -> desk sinks away -> '!' pops at frame 2."""
    # (turn, paw_lift, desk_scale, desk_drop, bubble_scale, badge_scale, bob, blink)
    steps = [
        (0.14, 3.5, 0.96, 0.5, 0.70, 0.00, -0.4, False),
        (0.34, 7.0, 0.74, 1.5, 0.00, 0.70, -0.9, True),
        (0.62, 4.0, 0.48, 2.0, 0.00, 1.12, -0.6, False),
        (0.88, 1.0, 0.00, 3.0, 0.00, 1.00, -0.3, False),
        (1.00, 0.0, 0.00, 3.0, 0.00, 1.04, 0.0, False),
        (1.00, 0.0, 0.00, 3.0, 0.00, 1.00, 0.0, False),
    ]
    out = []
    for turn, pl, ds, dd, bs, badge, bob, blink in steps:
        pen = Pen()
        if ds > 0.05:
            _draw_desk_scaled(pen, lid=1.0, drop=dd, scale=ds, bubble_scale=bs)
        _draw_turn_cat(pen, turn, paw_lift=pl, bob=bob, blink=blink)
        if badge > 0.05:
            draw_wait_badge(pen, badge)
        out.append(finish(pen))
    return out


def _waiting_coding():
    """'!' shrinks away -> glance right -> desk rises into place -> paws land on keys."""
    steps = [
        # turn, paw_lift, desk_scale, desk_drop, bubble_scale, badge_scale, bob
        (0.90, 2.0, 0.00, 0.0, 0.00, 0.72, -0.6),
        (0.74, 5.0, 0.52, 1.5, 0.00, 0.36, -1.0),
        (0.46, 7.0, 0.92, 0.5, 0.75, 0.00, -0.8),
        (0.20, 7.5, 1.00, 0.0, 1.00, 0.00, -0.5),
        (0.04, 4.0, 1.00, 0.0, 1.00, 0.00, -0.2),
        (0.00, 1.0, 1.00, 0.0, 1.00, 0.00, 0.0),
    ]
    out = []
    for turn, pl, ds, dd, bs, badge, bob in steps:
        pen = Pen()
        if ds > 0.05:
            _draw_desk_scaled(pen, lid=1.0, drop=dd, scale=ds, bubble_scale=bs)
        _draw_turn_cat(pen, turn, paw_lift=pl, bob=bob, mouth="o" if 0.3 < turn < 0.7 else "w")
        if badge > 0.05:
            draw_wait_badge(pen, badge)
        out.append(finish(pen))
    return out


def _coding_sleeping():
    """Paw pauses -> lid closes -> desk sinks -> cat curls into one solid mochi -> Zzz.

    Frames 0..3 keep the seated cat on the cushion while the lid closes and desk
    lowers; frames 4..6 draw ONE shrinking-curl body (never two cats at once).
    """
    out = []
    # Phase A: lid closes at the desk, side cat stops typing, paws pull back
    phase_a = [
        # lid, desk_scale, paw_lift, paw_retract, tilt, bubble_scale
        (0.72, 1.00, 5.0, 0.15, 9.0, 0.55),
        (0.28, 1.00, 6.0, 0.45, 14.0, 0.00),
        (0.00, 0.62, 3.0, 0.75, 19.0, 0.00),
        (0.00, 0.00, 1.0, 0.95, 22.0, 0.00),
    ]
    for lid, ds, pl, pr, tilt, bub in phase_a:
        pen = Pen()
        shadow(pen, 43, 81.0, 30 + 4 * ds, 3.2)
        _draw_desk_scaled(pen, lid=lid, drop=0.0, scale=ds, bubble_scale=bub)
        draw_coding_cat(pen, 8, paw_lift=pl, paw_retract=pr, head_tilt=tilt,
                        look_target=(58.0, 62.0), blink=(lid < 0.2), half=False,
                        cushion=True, bob_override=0.5)
        out.append(finish(pen))

    # Phase B: seated cat rounds into ONE mochi ball (no desk left, no double head).
    phase_b = [
        # body_scale, face, mouth, head_dy, squash, zzz
        (0.84, "sleep", "w", 0.5, (1.06, 0.92), 0.0),
        (0.94, "sleep", "w", 0.2, (1.03, 0.97), 0.40),
        (1.00, "sleep", "w", 0.0, (1.00, 1.00), 0.85),
    ]
    # n_total=10 -> 8 interior frames: phase_a(4) + phase_b(3) = 7 -> add one more curl frame below
    phase_b.insert(0, (0.76, "sleep", "w", 1.5, (1.08, 0.88), 0.0))
    for sc, face, mouth, hdy, sq, zzz in phase_b:
        pen = Pen()
        shadow(pen, 43, 80.8, 26.0, 3.2)
        pen.push(43.0, 80.0)
        pen._mul((sc, 0.0, 0.0, sc, 0.0, 0.0))
        pen.push(-43.0, -80.0)
        draw_sleeping_cat(pen, 0, breath=0.4, face=face, mouth=mouth, head_dy=hdy,
                          head_deg=-5.0, squash=sq)
        pen.pop()
        pen.pop()
        if zzz > 0.05:
            pen.push(76, 26, 0, max(0.3, zzz))
            pen.push(-76, -26)
            draw_sleep_zzz(pen, 0.0)
            pen.pop()
            pen.pop()
        out.append(finish(pen))
    assert len(out) == 8, len(out)
    return out


def _sleeping_coding():
    """Zzz fade -> stretch & open eyes -> uncurl to seated front/side -> desk rises -> keys."""
    out = []
    # Phase A: wake inside mochi body (3 frames)
    phase_a = [
        # face, blink, mouth, hdy, squash, zzz
        ("sleep", False, "o", -2.0, (0.96, 1.06), 0.45),
        ("open", True, "o", -4.5, (0.90, 1.16), 0.10),
        ("open", False, "w", -5.0, (0.94, 1.10), 0.0),
    ]
    for face, blink, mouth, hdy, sq, zzz in phase_a:
        pen = Pen()
        shadow(pen, 43, 80.8, 26.0, 3.2)
        draw_sleeping_cat(pen, 0, breath=0.5, face=face, blink=blink, mouth=mouth,
                          look=(0.3, -0.1), head_dy=hdy, head_deg=-5.0, squash=sq)
        if zzz > 0.05:
            pen.push(76, 26, 0, max(0.3, zzz))
            pen.push(-76, -26)
            draw_sleep_zzz(pen, 0.0)
            pen.pop()
            pen.pop()
        out.append(finish(pen))

    # Phase B: cat uncurls into side seat while desk + open laptop rise (4 frames)
    phase_b = [
        # turn, paw_lift, desk_scale, desk_drop, bubble_scale
        (0.12, 5.0, 0.55, 1.5, 0.0),
        (0.04, 7.0, 0.88, 0.5, 0.65),
        (0.00, 5.0, 1.00, 0.0, 1.00),
        (0.00, 1.5, 1.00, 0.0, 1.00),
    ]
    for turn, pl, ds, dd, bub in phase_b:
        pen = Pen()
        _draw_desk_scaled(pen, lid=1.0, drop=dd, scale=ds, bubble_scale=bub)
        _draw_turn_cat(pen, turn, paw_lift=pl, bob=-1.0 * pl / 7.0, mouth="w")
        out.append(finish(pen))
    assert len(out) == 7, len(out)
    return out


def _draw_sitting_to_sleep(pen: Pen, crouch: float, badge: float, zzz: float):
    """Front-sit body sinking lower with drooping eyelids before rounding into a ball.

    crouch=0 upright front sit; crouch=1 fully flat-mochi (squashed round ball).
    """
    e = _smooth(crouch)
    shadow(pen, 43, 80.8, 25.0 + 2.0 * e, 3.1)
    # Blend vertical position of head downward and widen lower body toward mochi oval
    head_y = 34.5 + 14.0 * e
    body_top = 49.5 + 8.0 * e
    body_w = 16.0 + 12.0 * e
    tail(pen, [(26, 74), (13, 73 - 6 * e), (8 + 6 * e, 62 + 6 * e), (13 + 8 * e, 55 + 12 * e)], width=6.8 * (1.0 - 0.15 * e))
    pen.shape([
        ("M", 43 - body_w * 0.55, body_top),
        ("C", 43 - body_w, body_top + 10, 43 - body_w, 74, 43 - body_w * 0.8, 79.2),
        ("Q", 43, 82.0, 43 + body_w * 0.8, 79.2),
        ("C", 43 + body_w, 74, 43 + body_w, body_top + 10, 43 + body_w * 0.55, body_top), ("Z",),
    ], CREAM, INK, 2.1)
    # Front paws tuck inward as cat crouches
    for px in (35.5 - 1.5 * e, 50.5 + 1.5 * e):
        py_b = 78.5
        py_t = 59 + 10 * e
        pen.oval(px, (py_t + py_b) / 2, 4.5 - 0.5 * e, max(2.8, (py_b - py_t) / 2), CREAM_HI, INK, 1.8)
    front_face(pen, expr="open", look=(0.0, 0.4), mouth="w" if crouch < 0.5 else "o",
               dx=43.0, dy=head_y, deg=-2.0 - 3.0 * e, blink=(crouch >= 0.2))
    if badge > 0.05:
        draw_wait_badge(pen, badge)


def _waiting_sleeping():
    """'!' dims -> crouch down with heavy eyelids -> round into mochi -> Zzz."""
    out = []
    # Step 1: upright front sit crouching (uses front-sit geometry, no jump to mochi)
    for crouch, badge in ((0.25, 0.62), (0.62, 0.0)):
        pen = Pen()
        _draw_sitting_to_sleep(pen, crouch, badge, 0.0)
        out.append(finish(pen))
    # Step 2: round mochi settles in
    for sx, sy, zzz in ((1.05, 0.91, 0.0), (1.02, 0.97, 0.4), (1.0, 1.0, 0.9)):
        pen = Pen()
        shadow(pen, 43, 80.8, 25.5, 3.2)
        draw_sleeping_cat(pen, 0, breath=0.4, face="sleep", mouth="w",
                          head_dy=0.0, head_deg=-5.0, squash=(sx, sy))
        if zzz > 0.05:
            pen.push(76, 26, 0, max(0.3, zzz))
            pen.push(-76, -26)
            draw_sleep_zzz(pen, 0.0)
            pen.pop()
            pen.pop()
        out.append(finish(pen))
    assert len(out) == 5, len(out)
    return out


def _sleeping_waiting():
    """Stir -> lift chin & open eyes -> uncurl upward into front sit -> '!' pops."""
    out = []
    # Phase A: mochi wakes and lifts head (3 frames)
    for face, blink, mouth, hdy, sq in (
        ("open", True, "o", -4.0, (0.94, 1.10)),
        ("open", False, "o", -7.0, (0.90, 1.14)),
        ("open", False, "w", -5.0, (0.96, 1.06)),
    ):
        pen = Pen()
        shadow(pen, 43, 80.8, 26.0, 3.2)
        draw_sleeping_cat(pen, 0, breath=0.4, face=face, blink=blink, mouth=mouth,
                          look=(0.0, 0.2), head_dy=hdy, head_deg=-2.0, squash=sq)
        out.append(finish(pen))
    # Bridge pose via sit-rise interpolation then exact front sit bounce (3 frames)
    for bob, badge, pl, mouth in (
        (1.5, 0.0, 4.0, "w"),
        (0.5, 0.65, 2.0, "w"),
        (-0.4, 1.12, 0.0, "w"),
    ):
        pen = Pen()
        shadow(pen, 43, 81.0, 25.0, 3.1)
        draw_waiting_cat(pen, 0, bob=bob, sway=0.0, blink=False, head_deg=-2.0, mouth=mouth, paw_raise=pl)
        if badge > 0.05:
            draw_wait_badge(pen, badge)
        out.append(finish(pen))
    assert len(out) == 6, len(out)
    return out


BUILDERS = {
    "coding-waiting": _coding_waiting,
    "waiting-coding": _waiting_coding,
    "coding-sleeping": _coding_sleeping,
    "sleeping-coding": _sleeping_coding,
    "waiting-sleeping": _waiting_sleeping,
    "sleeping-waiting": _sleeping_waiting,
}

# Total frame counts INCLUDING exact source frame 0 and exact target frame 0.
# With 80ms per frame: 8 frames = 640ms, 9 frames = 720ms.
COUNTS = {
    "coding-waiting": 8,     # 6 interior + 2 exact endpoint frames = 0.64s
    "waiting-coding": 8,     # 0.64s
    "coding-sleeping": 10,   # 8 interior + 2 exact endpoint frames = 0.80s
    "sleeping-coding": 9,    # 7 interior + 2 exact endpoint frames = 0.72s
    "waiting-sleeping": 7,   # 5 interior + 2 exact endpoint frames = 0.56s
    "sleeping-waiting": 8,   # 6 interior + 2 exact endpoint frames = 0.64s
}

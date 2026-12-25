"""Build Ragdoll cat frame sheets and alpha hit-masks.

Runtime contract (kept simple: the pet only reads PNGs, never Python):
  - Frame size: 176x176 PNG, drawn by WPF at 88x88 DIP (2x supersampling).
  - Stage DIP size: 88x88.
  - Frame counts match pet/animation.ps1 ($script:PetAnimationSpecs):
      coding            12 frames (3.45s loop, ~2.6s typing + ~0.85s thinking)
      waiting           12 frames (1.8s loop)
      sleeping           8 frames (3.2s loop)
      cheer              8 frames (0.9s one-shot)
      coding-waiting     8 frames (0.64s one-shot transition bridge)
      waiting-coding     8 frames (0.64s one-shot transition bridge)
      coding-sleeping    9 frames (0.81s one-shot transition bridge)
      sleeping-coding    9 frames (0.81s one-shot transition bridge)
      waiting-sleeping   8 frames (0.64s one-shot transition bridge)
      sleeping-waiting   8 frames (0.64s one-shot transition bridge)

Bridge frame 0 equals source loop frame 0 and bridge last frame equals target
loop frame 0 (same packed pixels), so transitions never pop on entry or exit.

Usage (Python + Pillow, authoring only):
    python pet/tools/build_sprites.py
    python pet/tools/build_sprites.py --preview <path.png>
"""
from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image

from cat_art import CANVAS_OUT, PAD_OUT, frame_cheer, frame_coding, frame_sleeping, frame_waiting
from transition_art import BUILDERS, COUNTS

ROOT = Path(__file__).resolve().parents[1]
FRAMES = ROOT / "frames"
MASKS = ROOT / "hit-masks"
FRAME_PX = 176

WIDTHS = {"coding": 12, "waiting": 12, "sleeping": 8, "cheer": 8}
SAFE_L, SAFE_T, SAFE_R, SAFE_B = 10, 10, FRAME_PX - 10, FRAME_PX - 10


def compute_fit(frames):
    boxes = []
    for im in frames:
        b = im.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
        assert b is not None, "empty frame"
        assert b[0] > 2 and b[1] > 2 and b[2] < CANVAS_OUT - 2 and b[3] < CANVAS_OUT - 2, f"art hit padded canvas edge: {b}"
        boxes.append(b)
    ux0 = min(b[0] for b in boxes)
    uy0 = min(b[1] for b in boxes)
    ux1 = max(b[2] for b in boxes)
    uy1 = max(b[3] for b in boxes)
    s = min((SAFE_R - SAFE_L) / (ux1 - ux0), (SAFE_B - SAFE_T) / (uy1 - uy0), 1.0)
    ax = (ux0 + ux1) / 2.0
    ay = uy1
    dst_cx = (SAFE_L + SAFE_R) / 2.0
    dst_by = SAFE_B
    return {
        "s": s,
        "px": int(round(dst_cx - ax * s)),
        "py": int(round(dst_by - ay * s)),
        "ax": ax,
        "ay": ay,
    }


def apply_fit(im, fit):
    s = fit["s"]
    nw, nh = int(round(CANVAS_OUT * s)), int(round(CANVAS_OUT * s))
    scaled = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (FRAME_PX, FRAME_PX), (0, 0, 0, 0))
    canvas.alpha_composite(scaled, (fit["px"], fit["py"]))
    b2 = canvas.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    assert b2 and b2[0] >= 4 and b2[1] >= 4 and b2[2] <= FRAME_PX - 4 and b2[3] <= FRAME_PX - 4, b2
    return canvas


def fit_frames(frames, shared_fit=None):
    """Fit a loop uniformly, or map bridge middles using an explicit interpolated fit."""
    fit = shared_fit or compute_fit(frames)
    return [apply_fit(im, fit) for im in frames], fit


def pack_frames(fitted_frames) -> Image.Image:
    sheet = Image.new("RGBA", (FRAME_PX * len(fitted_frames), FRAME_PX), (0, 0, 0, 0))
    for i, im in enumerate(fitted_frames):
        sheet.alpha_composite(im, (i * FRAME_PX, 0))
    return sheet


def build_all():
    raw = {
        "coding": [frame_coding(i) for i in range(WIDTHS["coding"])],
        "waiting": [frame_waiting(i) for i in range(WIDTHS["waiting"])],
        "sleeping": [frame_sleeping(i) for i in range(WIDTHS["sleeping"])],
        "cheer": [frame_cheer(i) for i in range(WIDTHS["cheer"])],
    }
    fitted_loops = {}
    loop_fits = {}
    for name, frames in raw.items():
        fitted, fit = fit_frames(frames)
        fitted_loops[name] = fitted
        loop_fits[name] = fit

    all_fitted = dict(fitted_loops)
    for bridge, builder in BUILDERS.items():
        src, dst = bridge.split("-")
        n_total = COUNTS[bridge]
        middles = builder()  # builders return n_total - 2 interior frames
        assert len(middles) == n_total - 2, f"{bridge}: builder returned {len(middles)} middles, expected {n_total - 2}"
        f_src, f_dst = loop_fits[src], loop_fits[dst]
        tiles = [fitted_loops[src][0]]  # exact source loop frame 0
        for j, im in enumerate(middles):
            u = (j + 1) / (n_total - 1)  # interior frames at 1/(N-1) .. (N-2)/(N-1)
            s = f_src["s"] * (1.0 - u) + f_dst["s"] * u
            # Keep the same stage ground point (43, 80.5) at the exact interpolated
            # position between source and target ground anchors; never drift vertically.
            pad = PAD_OUT  # stage (0,0) lands at PAD_OUT in the padded authoring canvas
            ground_src_x = f_src["px"] + (2.0 * 43.0 + pad) * f_src["s"]
            ground_src_y = f_src["py"] + (2.0 * 80.5 + pad) * f_src["s"]
            ground_dst_x = f_dst["px"] + (2.0 * 43.0 + pad) * f_dst["s"]
            ground_dst_y = f_dst["py"] + (2.0 * 80.5 + pad) * f_dst["s"]
            gx = ground_src_x * (1.0 - u) + ground_dst_x * u
            gy = ground_src_y * (1.0 - u) + ground_dst_y * u
            px = gx - (2.0 * 43.0 + pad) * s
            py = gy - (2.0 * 80.5 + pad) * s
            bb = im.getchannel("A").point(lambda v: 255 if v > 16 else 0).getbbox()
            # Soft horizontal clamp into safe margin [6..170] (rarely moves more than ~3px)
            if bb[0] * s + px < 6:
                px = 6 - bb[0] * s
            if bb[2] * s + px > 170:
                px = 170 - bb[2] * s
            tiles.append(_apply_fit_float(im, s, px, py))
        tiles.append(fitted_loops[dst][0])  # exact target loop frame 0
        all_fitted[bridge] = tiles

    sheets = {name: pack_frames(frames) for name, frames in all_fitted.items()}
    return sheets


def _apply_fit_float(im, s, px, py):
    """Composite with bilinear sub-pixel translation so positions never snap by 1px."""
    nw, nh = int(round(CANVAS_OUT * s)), int(round(CANVAS_OUT * s))
    scaled = im.resize((nw, nh), Image.Resampling.LANCZOS)
    # Affine output->input: x_in = x_out - px, y_in = y_out - py (in scaled canvas coords)
    warped = scaled.transform(
        (FRAME_PX, FRAME_PX), Image.Transform.AFFINE, (1, 0, -px, 0, 1, -py),
        resample=Image.Resampling.BILINEAR, fillcolor=(0, 0, 0, 0),
    )
    out = Image.new("RGBA", (FRAME_PX, FRAME_PX), (0, 0, 0, 0))
    out.alpha_composite(warped)
    b2 = out.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    assert b2 and b2[0] >= 2 and b2[1] >= 2 and b2[2] <= FRAME_PX - 2 and b2[3] <= FRAME_PX - 1, f"bridge fit out of bounds: {b2}"
    return out


def build_art():
    """Back-compat helper returning raw loop art."""
    return {
        "coding": [frame_coding(i) for i in range(WIDTHS["coding"])],
        "waiting": [frame_waiting(i) for i in range(WIDTHS["waiting"])],
        "sleeping": [frame_sleeping(i) for i in range(WIDTHS["sleeping"])],
        "cheer": [frame_cheer(i) for i in range(WIDTHS["cheer"])],
    }


def pack(frames) -> Image.Image:
    fitted, _ = fit_frames(frames)
    return pack_frames(fitted)


def build_masks(sheet: Image.Image) -> list[Image.Image]:
    """Soft-alpha hit masks: WPF transparent ImageBrush hit-tests alpha>0.05."""
    count = sheet.width // FRAME_PX
    masks = []
    for i in range(count):
        src = sheet.crop((i * FRAME_PX, 0, (i + 1) * FRAME_PX, FRAME_PX))
        alpha = src.getchannel("A").point(lambda a: a if a >= 28 else 0)
        im = Image.new("RGBA", (FRAME_PX, FRAME_PX), (0, 0, 0, 0))
        im.putalpha(alpha)
        masks.append(im)
    return masks


def preview(sheets, target: Path):
    bg = (233, 237, 244)
    max_cols = 12
    cols = 1
    rows = len(sheets)
    tile = 110
    canvas = Image.new("RGBA", (cols * (tile + 6) + 180 + max_cols * (tile + 6), rows * (tile + 22) + 24), (*bg, 255))
    y = 24
    from PIL import ImageDraw
    draw = ImageDraw.Draw(canvas)
    for name, sheet in sheets.items():
        count = sheet.width // FRAME_PX
        draw.text((10, y + 42), f"{name} ({count})", fill=(30, 41, 59))
        for i in range(count):
            x = 175 + i * (tile + 6)
            fr = sheet.crop((i * FRAME_PX, 0, (i + 1) * FRAME_PX, FRAME_PX)).resize((tile, tile), Image.Resampling.LANCZOS)
            canvas.alpha_composite(fr, (x, y))
        y += tile + 22
    canvas.convert("RGB").save(target)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", nargs="?", const=str(ROOT / "tools" / "_preview.png"))
    opts = parser.parse_args()

    sheets = build_all()

    if opts.preview:
        target = Path(opts.preview)
        preview(sheets, target)
        print(f"preview: {target}")
        return

    FRAMES.mkdir(exist_ok=True)
    MASKS.mkdir(exist_ok=True)
    for old in FRAMES.glob("*.png"):
        old.unlink()
    for old in MASKS.glob("*.png"):
        old.unlink()

    total_masks = 0
    for name, sheet in sheets.items():
        sheet.save(FRAMES / f"{name}.png", optimize=True)
        for i, mask in enumerate(build_masks(sheet)):
            mask.save(MASKS / f"{name}-{i}.png", optimize=True)
            total_masks += 1
    print(f"built {len(sheets)} sheets ({sum(s.width // FRAME_PX for s in sheets.values())} frames at {FRAME_PX}px) and {total_masks} hit masks")


if __name__ == "__main__":
    main()

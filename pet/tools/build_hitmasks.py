"""Regenerate alpha hit-masks from the packed Ragdoll cat frame sheets.

Mask tiles are 176x176 (same as the runtime frames, stretched into the 88x88 DIP
stage). Only pixels with alpha >= 28 carry input, so transparent studio space
around the cat stays click-through.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "hit-masks"
FRAME_PX = 176


def main():
    OUT.mkdir(exist_ok=True)
    for old in OUT.glob("*.png"):
        old.unlink()
    count = 0
    names = sorted(p.stem for p in (ROOT / "frames").glob("*.png"))
    for name in names:
        sheet = Image.open(ROOT / "frames" / f"{name}.png").convert("RGBA")
        assert sheet.height == FRAME_PX
        for i in range(sheet.width // FRAME_PX):
            src = sheet.crop((i * FRAME_PX, 0, (i + 1) * FRAME_PX, FRAME_PX))
            alpha = src.getchannel("A").point(lambda a: a if a >= 28 else 0)
            im = Image.new("RGBA", (FRAME_PX, FRAME_PX), (0, 0, 0, 0))
            im.putalpha(alpha)
            im.save(OUT / f"{name}-{i}.png", optimize=True)
            count += 1
    print(f"hit masks: {count} Ragdoll silhouettes ready ({FRAME_PX}x{FRAME_PX})")


if __name__ == "__main__":
    main()

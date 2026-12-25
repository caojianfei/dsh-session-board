// Run: node --test pet/tests/layout.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { clampStage, placeBoard, pickWorkArea, inside, overlaps, LAYOUT } from '../tools/layout.mjs';

const area = { x: 0, y: 0, w: 1920, h: 1040 };
const stageAt = (x, y, scale = 1) => ({ x, y, w: 88 * scale, h: 88 * scale });
const full = { width: 286, height: 320 };

test('prefers the right with the pet vertically centered', () => {
  const s = stageAt(500, 400);
  const p = placeBoard(s, area, 1, full);
  assert.equal(p.dir, 'right');
  assert.equal(p.outer.x, s.x + s.w + 10);
  assert.equal(p.outer.y + p.outer.h / 2, s.y + s.h / 2);
  assert.ok(p.arrowDip >= 30 && p.arrowDip <= 290);
  assert.ok(inside(p.outer, area));
  assert.equal(overlaps(p.outer, s), false);
});

test('flips right to left, then bottom, then top around the edges', () => {
  const right = placeBoard(stageAt(1810, 450), area, 1, full);
  assert.equal(right.dir, 'left');
  assert.equal(right.outer.x + right.outer.w, 1810 - 10);
  const short = { x: 0, y: 0, w: 340, h: 900 };
  const bottom = placeBoard(stageAt(120, 100), short, 1, full);
  assert.equal(bottom.dir, 'below');
  assert.ok(inside(bottom.outer, short) && !overlaps(bottom.outer, stageAt(120, 100)));
  const corner = placeBoard(stageAt(1822, 900), area, 1, full);
  assert.equal(corner.dir, 'left');
  assert.equal(corner.outer.x + corner.outer.w, 1822 - 10);
  assert.equal(corner.outer.y + corner.outer.h, area.h);
  assert.ok(inside(corner.outer, area) && !overlaps(corner.outer, stageAt(1822, 900)));
  // With an 88 DIP cat, (100, 880) on a 768x1040 screen still fits to the right (x=100..188, right space=580 > card 286+pad).
  const sideRoom = placeBoard(stageAt(100, 880), { x: 0, y: 0, w: 768, h: 1040 }, 1, full);
  assert.equal(sideRoom.dir, 'right');
  // A narrow display pinned to top-left with no right space flips above.
  const top = placeBoard(stageAt(100, 880), { x: 0, y: 0, w: 330, h: 1040 }, 1, full);
  assert.equal(top.dir, 'above');
  assert.equal(top.outer.y + top.outer.h, 880 - 10);
  assert.ok(inside(top.outer, { x: 0, y: 0, w: 330, h: 1040 }));
});

test('all four corners and wall midpoints stay fully in the work area without overlap', () => {
  for (const x of [0, 80, 900, 1750, 1832]) for (const y of [0, 80, 500, 870, 952]) {
    const s = stageAt(x, y);
    assert.ok(inside(s, area));
    const p = placeBoard(s, area, 1, full);
    assert.ok(inside(p.outer, area), `inside at ${x},${y}: ${JSON.stringify(p.outer)}`);
    assert.equal(overlaps(p.outer, s), false);
    assert.ok(p.arrowDip >= 30 && p.arrowDip <= (['right', 'left'].includes(p.dir) ? p.cardHeight : p.cardWidth) - 30);
  }
});

test('honors a top taskbar, a left taskbar, and negative secondary coordinates', () => {
  const topBar = { x: 0, y: 40, w: 400, h: 900 };
  const a = placeBoard(stageAt(120, 44), topBar, 1, full);
  assert.equal(a.dir, 'below');
  assert.ok(a.outer.y >= topBar.y && inside(a.outer, topBar));
  const sideAway = placeBoard(stageAt(80, 44), area, 1, full);
  assert.equal(sideAway.dir, 'right');
  assert.ok(inside(sideAway.outer, area));
  const leftBar = { x: 60, y: 0, w: 1800, h: 1040 };
  const b = placeBoard(stageAt(64, 200), leftBar, 1, full);
  assert.ok(inside(b.outer, leftBar) && b.outer.x >= 60);
  const secondary = { x: -1707, y: 1067, w: 1707, h: 1067 };
  const c = placeBoard(stageAt(-1707, 1880), secondary, 1, full);
  assert.ok(inside(c.outer, secondary));
  assert.ok(c.outer.x >= -1707 && c.outer.y >= 1067);
  assert.equal(overlaps(c.outer, stageAt(-1707, 1880)), false);
});

test('uses physical work area per monitor and scales both windows at 125% and 200%', () => {
  for (const scale of [1.25, 1.5, 2]) {
    const s = stageAt(320, 240, scale);
    assert.equal(s.w, 88 * scale);
    const p = placeBoard(s, { x: 0, y: 0, w: 1920, h: 1040 }, scale, full);
    assert.ok(Math.abs(p.outer.x - (s.x + s.w + 10 * scale)) < 1.0);
    assert.ok(inside(p.outer, area));
    assert.equal(overlaps(p.outer, s), false);
    assert.equal(Math.round((p.cardWidth + 24) * scale), p.outer.w);
  }
});

test('clamped pet keeps its full 88 DIP stage inside every corner and the display is picked by overlap', () => {
  const displays = [
    { bounds: { x: 0, y: 0, w: 1920, h: 1080 }, work: { x: 0, y: 0, w: 1920, h: 1040 } },
    { bounds: { x: -1707, y: 1067, w: 1707, h: 1067 }, work: { x: -1707, y: 1067, w: 1707, h: 1067 } },
  ];
  const saved = clampStage({ x: -851, y: 1644 }, displays[1].work, 1.25);
  assert.deepEqual([saved.w, saved.h], [110, 110]);
  assert.ok(inside(saved, displays[1].work));
  const a = pickWorkArea({ x: -151, y: 0, w: 88, h: 88 }, displays);
  assert.equal(a.w, 1920);
  const b = pickWorkArea({ x: -900, y: 1650, w: 110, h: 110 }, displays);
  assert.equal(b.x, -1707);
  assert.ok(pickWorkArea({ x: 0, y: 0, w: 88, h: 88 }, displays).h === 1040);
});

test('short or long card content preserves preference and only shrinks when necessary', () => {
  const s = stageAt(1750, 430);
  const short = placeBoard(s, area, 1, { width: 286, height: 190 });
  assert.equal(short.dir, 'left');
  assert.equal(short.cardHeight, 190);
  assert.equal(short.scroll, false);
  const tall = placeBoard(stageAt(80, 440), area, 1, { width: 286, height: 640 });
  assert.equal(tall.cardHeight, 320);
  assert.equal(tall.scroll, true);
  const narrowArea = { x: 0, y: 0, w: 780, h: 900 };
  const narrow = placeBoard(stageAt(380, 440), narrowArea, 1, full);
  assert.equal(narrow.dir, 'right');
  assert.equal(narrow.cardWidth, 278); // right space = 780 - (380+88) = 312 minus gap 10 and 2*12 pad = 278
  assert.ok(narrow.cardWidth >= LAYOUT.cardMinWidth && narrow.cardWidth <= LAYOUT.cardWidth);
  assert.ok(inside(narrow.outer, narrowArea) && !overlaps(narrow.outer, stageAt(380, 440)));
  const verticalFit = placeBoard(stageAt(140, 140), { x: 0, y: 0, w: 560, h: 360 }, 1, full);
  assert.equal(verticalFit.dir, 'right');
  assert.ok(verticalFit.cardWidth >= 250);
  assert.ok(verticalFit.cardHeight >= 160 && verticalFit.cardHeight <= 320);
  assert.ok(verticalFit.outer.h <= 360);
  assert.equal(overlaps(verticalFit.outer, stageAt(140, 140)), false);
});

test('tiny areas fall back to a visible board with the outer rect clamped to its origin', () => {
  for (const small of [{ x: 0, y: 0, w: 360, h: 280 }, { x: -400, y: 20, w: 320, h: 260 }, { x: 10, y: -80, w: 330, h: 240 }]) {
    const s = stageAt(small.x + Math.max(0, (small.w - 88) / 2), small.y + Math.max(0, (small.h - 88) / 2));
    const p = placeBoard(s, small, 1, full);
    assert.equal(p.fallback, true);
    assert.ok(p.outer.x >= small.x && p.outer.y >= small.y, JSON.stringify({ p, small }));
    assert.ok(p.outer.x + Math.min(p.outer.w, small.w) <= small.x + small.w + 1e-7);
    assert.ok(p.arrowDip >= LAYOUT.arrowInsetDip && p.arrowDip <= (['right', 'left'].includes(p.dir) ? p.cardHeight : p.cardWidth) - LAYOUT.arrowInsetDip);
  }
});

test('high-DPI screen edges keep the board inside the work area without covering the cat', () => {
  for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
    for (const corner of ['tl', 'tr', 'bl', 'br']) {
      const side = 88 * scale;
      const s = stageAt(corner.includes('l') ? -2000 : 2460, corner.startsWith('t') ? 35 : 1070, scale);
      const work = { x: -2560, y: 40, w: 5120, h: 1360 };
      const p = placeBoard(s, work, scale, { width: 286, height: 640 });
      assert.ok(inside(p.outer, work), `${corner} at ${scale}`);
      assert.equal(overlaps(p.outer, s), false);
      assert.ok(p.outer.w <= work.w && p.outer.h <= work.h);
      assert.ok(side > 0);
    }
  }
});

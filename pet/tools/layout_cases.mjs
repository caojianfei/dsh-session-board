// Export shared JS office coordinates for PowerShell parity tests. Run from root.
import { writeFileSync } from 'node:fs';
import { placeBoard, overlaps, inside, LAYOUT, clampStage } from '../tools/layout.mjs';
const cases = [];
const S = LAYOUT.stageDip; // 88
function add(name, stage, area, scale, desired) {
  const p = placeBoard(stage, area, scale, desired);
  if (p.outer.x < area.x || p.outer.y < area.y) throw Error('negative-origin: ' + name);
  if (p.outer.w <= area.w && p.outer.h <= area.h && !inside(p.outer, area)) throw Error('outside: ' + name);
  if (p.outer.x >= area.x + area.w || p.outer.y >= area.y + area.h) throw Error('fully-hidden: ' + name);
  if (!p.fallback && overlaps(p.outer, stage)) throw Error('overlap: ' + name);
  cases.push({ name, stage, area, scale, width: desired.width, height: desired.height, dir: p.dir,
    out: p.outer, cardWidthDip: p.cardWidth, cardHeightDip: p.cardHeight, fallback: p.fallback,
    arrowDip: p.arrowDip, scroll: p.scroll });
}
const big = { width: 286, height: 320 }, short = { width: 286, height: 190 }, tall = { width: 286, height: 520 };
const st = (x, y, s = 1) => ({ x, y, w: S * s, h: S * s });
for (const [x, y] of [[0,0],[500,400],[1620,734],[1760,0],[0,880],[1740,880],[1832,1040 - S]]) {
  const a = { x: 0, y: 0, w: 1920, h: 1040 }; add('main-corner', st(x,y), a, 1, big);
}
for (const scale of [1.25, 1.5, 1.75, 2]) {
  const a = { x: 0, y: 0, w: 1920, h: 1040 };
  add('scale center', st(260, 200, scale), a, scale, big);
  add('scale bottom right', st(1920 - S * scale, 1040 - S * scale, scale), a, scale, big);
  add('scale left', st(0, 300, scale), a, scale, big);
}
for (const area of [{ x: -1707, y: 1067, w: 1707, h: 1067 }, { x: -1707, y: 1067, w: 1707, h: 1000 }, { x: 0, y: 40, w: 1920, h: 1040 }, { x: 60, y: 0, w: 1800, h: 1040 }]) {
  for (const d of [big, short, tall]) {
    add('work area high', st(area.x + 40, area.y + 70), area, 1, d);
    add('work area right', st(area.x + area.w - S, area.y + area.h - 220), area, 1, d);
  }
}
for (const [w, h] of [[900, 900], [640, 400], [520, 460], [860, 500], [400, 900], [768, 1040], [600, 400]]) {
  const area = { x: 0, y: 0, w, h };
  for (const [x, y] of [[120, 100], [380, 200], [410, 200], [304, 340], [140, 140], [0, 0]]) {
    if (x + S > w || y + S > h) continue;
    for (const d of [big, tall, short, { width: 260, height: 280 }]) add('compact', st(x, y), area, 1, d);
  }
}
for (const area of [{ x: 0, y: 0, w: 360, h: 280 }, { x: -400, y: 20, w: 320, h: 260 }, { x: 10, y: -80, w: 330, h: 240 }]) {
  add('tiny fallback', st(area.x + Math.max(0, (area.w - S) / 2), area.y + Math.max(0, (area.h - S) / 2)), area, 1, big);
}
add('short', st(1750, 430), { x: 0, y: 0, w: 1920, h: 1040 }, 1, short);
add('tall', st(80, 440), { x: 0, y: 0, w: 1920, h: 1040 }, 1, tall);
writeFileSync(new URL('../tests/layout-cases.json', import.meta.url), JSON.stringify(cases));
console.log(`layout cases: ${cases.length} (${cases.filter(c=>c.fallback).length} fallback, ${cases.filter(c=>c.scroll).length} scrolling)`);

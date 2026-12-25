// Pure layout for the desktop whale. All inputs and outputs are physical
// pixels except the explicitly named DIP card dimensions and arrow offsets.
// No DOM, Node, or WPF dependencies: tests import this file directly.

export const LAYOUT = Object.freeze({
  stageDip: 88,
  pixelDip: 2,
  spriteSize: 176,
  cardWidth: 286,
  cardMinWidth: 250,
  cardMaxHeight: 320,
  cardMinHeight: 160,
  // The transparent padding contains the drop shadow and the protruding arrow.
  shadowPadDip: 12,
  gapDip: 10,
  arrowDip: 8,
  arrowInsetDip: 30,
  order: Object.freeze(['right', 'left', 'below', 'above']),
});

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/** Work area (without taskbar) of the display holding most of the stage. */
export function pickWorkArea(stage, displays) {
  if (!Array.isArray(displays) || displays.length === 0) return { x: 0, y: 0, w: 1280, h: 720 };
  const cx = stage.x + stage.w / 2;
  const cy = stage.y + stage.h / 2;
  let best = displays[0].work;
  let bestArea = -Infinity;
  let bestDistance = Infinity;
  for (const display of displays) {
    const b = display.bounds;
    const iw = Math.max(0, Math.min(stage.x + stage.w, b.x + b.w) - Math.max(stage.x, b.x));
    const ih = Math.max(0, Math.min(stage.y + stage.h, b.y + b.h) - Math.max(stage.y, b.y));
    const overlap = iw * ih;
    const dx = Math.max(0, b.x - cx, cx - (b.x + b.w));
    const dy = Math.max(0, b.y - cy, cy - (b.y + b.h));
    const distance = dx * dx + dy * dy;
    if (overlap > bestArea || (overlap === bestArea && distance < bestDistance)) {
      bestArea = overlap;
      bestDistance = distance;
      best = display.work;
    }
  }
  return { x: best.x, y: best.y, w: best.w, h: best.h };
}

/** Keep the entire stage (not just its anchor) in the work area. */
export function clampStage(anchor, area, scale) {
  const w = LAYOUT.stageDip * scale;
  const h = w;
  return {
    x: videoRound(clamp(anchor.x, area.x, area.x + area.w - w)),
    y: videoRound(clamp(anchor.y, area.y, area.y + area.h - h)),
    w: videoRound(w),
    h: videoRound(h),
  };
}

// JS Math.round rounds a .5 upward. Windows PowerShell 5.1's [Math]::Round
// defaults to banker's rounding, so the port uses half-up explicitly to keep
// the board and stage on the SAME physical pixel for fractional DPI values.
function videoRound(value) {
  return Math.floor(value + 0.5);
}

export function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function inside(rect, area) {
  return rect.x >= area.x && rect.y >= area.y
    && rect.x + rect.w <= area.x + area.w && rect.y + rect.h <= area.y + area.h;
}

function place(dir, stage, area, scale, cardW, cardH) {
  const { shadowPadDip: pad, gapDip: gap } = LAYOUT;
  const outerW = Math.ceil((cardW + 2 * pad) * scale - 1e-7);
  const outerH = Math.ceil((cardH + 2 * pad) * scale - 1e-7);
  let left;
  let top;
  if (dir === 'right') {
    left = stage.x + stage.w + gap * scale;
    top = clamp(stage.y + stage.h / 2 - outerH / 2, area.y, Math.max(area.y, area.y + area.h - outerH));
  } else if (dir === 'left') {
    left = stage.x - gap * scale - outerW;
    top = clamp(stage.y + stage.h / 2 - outerH / 2, area.y, Math.max(area.y, area.y + area.h - outerH));
  } else if (dir === 'below') {
    top = stage.y + stage.h + gap * scale;
    left = clamp(stage.x + stage.w / 2 - outerW / 2, area.x, Math.max(area.x, area.x + area.w - outerW));
  } else {
    top = stage.y - gap * scale - outerH;
    left = clamp(stage.x + stage.w / 2 - outerW / 2, area.x, Math.max(area.x, area.x + area.w - outerW));
  }
  // Round both window origins to integral physical pixels. Even-size outer
  // boxes stay exactly pixel-aligned when the pet is also clamped to pixels.
  return { left: videoRound(left), top: videoRound(top), outerW, outerH };
}

/**
 * Place an outer transparent board rect in the work area beside the stage.
 * Preference is right, left, below, above. Feasible sides may shrink width
 * (to cardMinWidth) and height (to cardMinHeight) before any overlap fallback.
 * Card sizes returned are DIPs for WPF; window coordinates are physical px.
 */
export function placeBoard(stage, area, scale, desired) {
  const d = LAYOUT;
  const wantedW = clamp(desired.width ?? d.cardWidth, d.cardMinWidth, d.cardWidth);
  const wantedH = clamp(desired.height, d.cardMinHeight, d.cardMaxHeight);
  const pad = d.shadowPadDip;
  const gap = d.gapDip;
  // Available outer-window extent from the work-area edge on each side to the
  // stage's actual boundary. These are measured against the stage, not its centre.
  const dx = {
    right: area.x + area.w - (stage.x + stage.w),
    left: stage.x - area.x,
    below: area.y + area.h - (stage.y + stage.h),
    above: stage.y - area.y,
  };
  // The cross-axis can use almost the whole work area; the attachment axis
  // must leave room for the stage, the 12 DIP gap, and the shadow on the far side.
  const candidates = [];
  for (const dir of d.order) {
    const side = dir === 'right' || dir === 'left';
    const maxOuterW = side ? dx[dir] - gap * scale : area.w;
    const maxOuterH = side ? area.h : dx[dir] - gap * scale;
    const maxW = maxOuterW / scale - 2 * pad;
    const maxH = maxOuterH / scale - 2 * pad;
    if (maxW < d.cardMinWidth - 1e-7 || maxH < d.cardMinHeight - 1e-7) continue;
    const width = Math.min(wantedW, maxW);
    const height = Math.min(wantedH, maxH);
    const pos = place(dir, stage, area, scale, width, height);
    const outer = { x: pos.left, y: pos.top, w: pos.outerW, h: pos.outerH };
    if (inside(outer, area) && !overlaps(outer, stage)) {
      candidates.push({ ...pos, dir, width, height });
      // First feasible direction wins; it already uses all height/width it can.
      break;
    }
  }
  let fallback = false;
  let chosen = candidates[0];
  if (!chosen) {
    fallback = true;
    const dir = d.order.reduce((best, cur) => (dx[cur] > dx[best] ? cur : best), d.order[0]);
    // Best-effort directional content size keeps readable hierarchy above
    // the hard work-area clip. Even on a tiny area, the outer window never
    // extends beyond the work area; the footer/list adapt to the clip.
    const width = wantedW;
    const height = wantedH;
    const pos = place(dir, stage, area, scale, width, height);
    // Preserve the preferred edge in fallback even though the card may cover
    // part of the whale: right anchors to the stage's right, left to its left.
    if (dir === 'right' && pos.outerW <= area.w) pos.left = clamp(stage.x + stage.w + gap * scale, area.x, area.x + area.w - pos.outerW);
    if (dir === 'left' && pos.outerW <= area.w) pos.left = clamp(stage.x - gap * scale - pos.outerW, area.x, area.x + area.w - pos.outerW);
    const left = pos.outerW > area.w ? area.x : clamp(pos.left, area.x, area.x + area.w - pos.outerW);
    const top = pos.outerH > area.h ? area.y : clamp(pos.top, area.y, area.y + area.h - pos.outerH);
    chosen = { ...pos, left, top, dir, width, height };
  }
  const { dir, left, top, outerW, outerH, width, height } = chosen;
  const cardX = left + pad * scale;
  const cardY = top + pad * scale;
  const arrow = clamp(
    (dir === 'right' || dir === 'left')
      ? (stage.y + stage.h / 2 - cardY) / scale
      : (stage.x + stage.w / 2 - cardX) / scale,
    d.arrowInsetDip,
    (dir === 'right' || dir === 'left' ? height : width) - d.arrowInsetDip,
  );
  return {
    dir, fallback, cardWidth: width, cardHeight: height,
    outer: { x: left, y: top, w: outerW, h: outerH },
    scale, arrowDip: videoRound(arrow * 10) / 10,
    // The source card is measured naturally and clamped separately by the view.
    scroll: !fallback && desired.height > height + 1e-6,
  };
}

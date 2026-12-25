import { RING_COORDS, BOARD_CELLS, BOARD_CELL_BY_POS } from '/shared/config.js';

export const LOGICAL = { w: 1920, h: 1080 };

export const BOARD = { x: 480, y: 112, size: 800, cell: 100 };
export const PANEL = { x: 1440, y: 88, w: 456, h: 952 };
export const ACTION_BAR = { x: 480, y: 940, w: 800, h: 96 };
export const LEFT_PANEL = { x: 24, y: 88, w: 300 };
export const TAG_POS = { x: 24, y: 24, h: 44 };
export const TICKER = { x: 378, y: 24, w: 878, h: 48 };
export const BUBBLE = { x: 1280, y: 24, w: 616, h: 48 };

export { RING_COORDS, BOARD_CELLS, BOARD_CELL_BY_POS };

export function cellRect(pos) {
  const c = RING_COORDS[pos] || { x: 0, y: 0 };
  return {
    x: BOARD.x + c.x * BOARD.cell,
    y: BOARD.y + c.y * BOARD.cell,
    w: BOARD.cell,
    h: BOARD.cell,
  };
}

export function cellCenter(pos) {
  const r = cellRect(pos);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** 同一格内 10 枚棋子的固定 5×2 槽位 */
export function tokenSlot(seat) {
  const col = seat % 5;
  const row = Math.floor(seat / 5);
  return { dx: (col - 2) * 16, dy: row === 0 ? 24 : 39 };
}

export function tokenPos(pos, seat) {
  const c = cellCenter(pos);
  const s = tokenSlot(seat);
  return { x: c.x + s.dx, y: c.y + s.dy };
}

export function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

export function easeOutBack(t, s = 1.4) {
  return 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
}

export function inRect(px, py, r) {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

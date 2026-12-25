import { CHARACTERS, CHARACTER_BY_ID, BOSS } from '/shared/config.js';

const cache = new Map();
const pending = new Map();

export function loadImage(src) {
  if (!src) return Promise.resolve(null);
  if (cache.has(src)) return Promise.resolve(cache.get(src));
  if (pending.has(src)) return pending.get(src);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      cache.set(src, img);
      pending.delete(src);
      resolve(img);
    };
    img.onerror = () => {
      cache.set(src, null);
      pending.delete(src);
      resolve(null);
    };
    img.src = src;
  });
  pending.set(src, p);
  return p;
}

export function getImage(src) {
  return cache.get(src) || null;
}

/**
 * 统一玩家头像地址：优先玩家自身上传的 avatarUrl；AI 或历史数据回退到内置角色图。
 * 服务端已在每个玩家对象上提供 avatarUrl（AI = 内置角色图，真人 = /api/avatars/... 或回退图）。
 */
export function avatarSrc(player, fallbackCharId = null) {
  if (!player) return CHARACTER_BY_ID[fallbackCharId]?.image || null;
  return player.avatarUrl || CHARACTER_BY_ID[player.charId || fallbackCharId]?.image || null;
}

/** 预加载一组玩家/榜单条目里的自定义头像，供 Canvas 缓存使用 */
export function preloadPlayerAvatars(players = []) {
  for (const p of players) {
    const src = avatarSrc(p);
    if (src) loadImage(src);
  }
}

export const RULE_IMAGES = ['/assets/rules/rule-1.webp', '/assets/rules/rule-2.webp', '/assets/rules/rule-3.webp'];

export async function preloadCoreImages() {
  const urls = [
    ...CHARACTERS.map((c) => c.image),
    BOSS.image,
    ...RULE_IMAGES,
    '/assets/map/deepsea-backdrop.svg',
    '/assets/map/deepsea-board.svg',
    '/assets/map/aurora-backdrop.svg',
    '/assets/map/aurora-board.svg',
  ];
  await Promise.all(urls.map((u) => loadImage(u)));
}

/** 圆形裁剪头像，居中铺满 */
export function drawAvatar(ctx, img, cx, cy, r, ringColor = '#FBBF24', opts = {}) {
  const { ring = 2.5, bg = '#13213A', fallbackText = '', alpha = 1, ring2 = null, ring2Width = 0 } = opts;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.save();
  ctx.clip();
  if (img) {
    const s = Math.min(img.width, img.height);
    const sx = (img.width - s) / 2;
    const sy = (img.height - s) / 2;
    // 人物插画头部略偏上，优先裁上半身
    const sy2 = Math.max(0, sy - img.height * 0.04);
    ctx.drawImage(img, sx, sy2, s, s, cx - r, cy - r, r * 2, r * 2);
  } else if (fallbackText) {
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `700 ${Math.round(r * 0.9)}px "Microsoft YaHei UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fallbackText.slice(0, 1), cx, cy + 1);
  }
  ctx.restore();
  if (ring > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r - ring / 2, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = ring;
    ctx.stroke();
  }
  if (ring2 && ring2Width > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + ring2Width / 2 + 1, 0, Math.PI * 2);
    ctx.strokeStyle = ring2;
    ctx.lineWidth = ring2Width;
    ctx.stroke();
  }
  ctx.restore();
}

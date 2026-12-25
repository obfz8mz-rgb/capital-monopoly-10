import { getImage, loadImage, drawAvatar, avatarSrc } from '../assets.js';
import { BOARD, cellRect, cellCenter, inRect } from './geometry.js';
import {
  drawText,
  drawWrapped,
  fillRound,
  roundRect,
  withAlpha,
  font,
  drawPill,
  FONT_CN,
  FONT_NUM,
} from './draw.js';
import { drawIcon } from './icons.js';
import { SECTORS, WIND_FALL, INTERNET_EVENTS, BLACK_MARKET, BOARD_CELLS } from '/shared/config.js';

function charImage(player) {
  return getImage(avatarSrc(player));
}

const artCache = new Map();

export async function loadThemeArt(theme) {
  if (!theme) return null;
  if (artCache.has(theme.id)) return artCache.get(theme.id);
  const assets = theme.board?.assets || {};
  const entries = await Promise.all(
    Object.entries(assets).map(async ([key, val]) => {
      if (!val) return [key, null];
      if (key === 'icons' && typeof val === 'object') {
        const pairs = await Promise.all(Object.entries(val).map(async ([k, u]) => [k, await loadImage(u)]));
        return [key, Object.fromEntries(pairs)];
      }
      return [key, await loadImage(val)];
    }),
  );
  const art = Object.fromEntries(entries);
  if (art.icons) {
    for (const [k, img] of Object.entries(art.icons)) {
      if (img && !artCache.has(`${theme.id}:${k}`)) artCache.set(`${theme.id}:${k}`, img);
    }
  }
  artCache.set(theme.id, art);
  return art;
}

export function getThemeArt(theme) {
  return artCache.get(theme.id) || null;
}

export function boardSignature(state, theme) {
  if (!state) return '';
  const comp = state.companies.map((c) => `${c.id}:${c.price}:${c.ownerId || '-'}:${c.delisted ? 1 : 0}`).join('|');
  // 自上传头像加载完成后需要重建静态棋盘缓存（控股股东头像绘在棋盘格上）
  const avatars = (state.players || []).map((p) => `${p.id}:${p.avatarUrl || ''}:${p.avatarUrl && getImage(p.avatarUrl) ? 1 : 0}`).join('|');
  return `${theme.id}#${state.round}#${state.phase}#${comp}#${(state.consumedSwanPositions || []).join(',')}#${avatars}`;
}

function sectorOf(theme, id) {
  return theme.board?.sector?.[id] || { color: SECTORS[id]?.color || '#94A3B8', soft: SECTORS[id]?.soft || '#EEF2F6', ink: SECTORS[id]?.ink || '#334155', label: SECTORS[id]?.label || id, mark: SECTORS[id]?.mark || '?' };
}

function iconForCell(cell) {
  if (cell.kind === 'windfall') {
    return { subsidy: 'money', unicorn: 'star', hot: 'spark', angel: 'rocket' }[cell.variant] || 'wind';
  }
  if (cell.kind === 'internet') {
    return { lao: 'user', live: 'megaphone', layoff: 'ledger', reversal: 'swap' }[cell.variant] || 'news';
  }
  if (cell.kind === 'gang') {
    return { short: 'short', shield: 'shield', exempt: 'exempt', intel: 'intel' }[cell.variant] || 'blackmarket';
  }
  if (cell.kind === 'swan') return 'swan';
  return 'chart';
}

function drawDiagStripes(ctx, x, y, w, h, r, color, alpha = 0.12, gap = 10) {
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  ctx.strokeStyle = withAlpha(color, alpha);
  ctx.lineWidth = 5;
  for (let i = -h; i < w + h; i += gap) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + h, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSectorLabel(ctx, theme, sectorId, x, y, w, h) {
  const sec = sectorOf(theme, sectorId);
  fillRound(ctx, x, y, w, h, h / 2, theme.palette.panelSoft, withAlpha(sec.color, 0.5), 1);
  ctx.beginPath();
  ctx.arc(x + 14, y + h / 2, 4, 0, Math.PI * 2);
  ctx.fillStyle = sec.color;
  ctx.fill();
  drawText(ctx, SECTORS[sectorId]?.fullLabel || sec.label, x + 24, y + h / 2 + 0.5, { size: 11, weight: 700, color: theme.palette.text });
}

/** 绘制背景 + 棋盘框 + 28 格 + 板块标签（可缓存） */
export function drawBoardStatic(ctx, state, theme, art, time = 0) {
  const P = theme.palette;
  // 背景
  ctx.fillStyle = P.bgTop;
  ctx.fillRect(0, 0, 1920, 1080);
  if (art?.backdrop) {
    ctx.drawImage(art.backdrop, 0, 0, 1920, 1080);
  } else {
    const g = ctx.createLinearGradient(0, 0, 1920, 1080);
    g.addColorStop(0, P.bgTop);
    g.addColorStop(1, P.bgBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1920, 1080);
  }
  // 背景顶部暗角，保证 HUD 可读
  const topShade = ctx.createLinearGradient(0, 0, 0, 130);
  topShade.addColorStop(0, 'rgba(2,6,16,0.72)');
  topShade.addColorStop(1, 'rgba(2,6,16,0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, 1920, 130);
  const sideShade = ctx.createLinearGradient(0, 0, 380, 0);
  sideShade.addColorStop(0, 'rgba(2,6,16,0.68)');
  sideShade.addColorStop(1, 'rgba(2,6,16,0)');
  ctx.fillStyle = sideShade;
  ctx.fillRect(0, 70, 380, 1010);
  const rightShade = ctx.createLinearGradient(1920, 0, 1400, 0);
  rightShade.addColorStop(0, 'rgba(2,6,16,0.70)');
  rightShade.addColorStop(1, 'rgba(2,6,16,0)');
  ctx.fillStyle = rightShade;
  ctx.fillRect(1400, 70, 520, 990);

  // 棋盘底框
  if (art?.board) {
    ctx.drawImage(art.board, BOARD.x, BOARD.y, BOARD.size, BOARD.size);
  } else {
    fillRound(ctx, BOARD.x, BOARD.y, BOARD.size, BOARD.size, 36, '#0A1527', theme.board.boardFrame?.stroke || P.gold, 2);
  }

  // 外圈棋盘格
  const tile = theme.board.tile;
  const special = theme.board.special;
  const iconOverrides = art?.icons || {};
  for (const cell of BOARD_CELLS) {
    const rect = cellRect(cell.pos);
    const x = rect.x + tile.inset;
    const y = rect.y + tile.inset;
    const w = rect.w - tile.inset * 2;
    const h = rect.h - tile.inset * 2;
    const r = tile.radius;
    ctx.save();
    if (cell.kind === 'company') {
      const c = state.companies.find((x2) => x2.id === cell.companyId);
      if (!c) {
        ctx.restore();
        continue;
      }
      const sec = sectorOf(theme, c.sector);
      // 阴影 + 底板
      fillRound(ctx, x, y + 2.5, w, h, r, 'rgba(2,6,23,0.32)');
      const delisted = c.delisted;
      const sp = special.delisted;
      if (delisted) {
        fillRound(ctx, x, y, w, h, r, sp.bg, withAlpha(sp.accent, 0.5), 1.4);
      } else {
        fillRound(ctx, x, y, w, h, r, tile.bg, withAlpha(sec.color, 0.45), 1.4);
        // 顶部色带
        ctx.save();
        roundRect(ctx, x, y, w, h, r);
        ctx.clip();
        ctx.fillStyle = sec.color;
        ctx.fillRect(x, y, w, tile.topBand);
        // 柔光
        const gg = ctx.createLinearGradient(x, y, x, y + h);
        gg.addColorStop(0, withAlpha(sec.color, 0.14));
        gg.addColorStop(0.55, withAlpha(sec.color, 0));
        ctx.fillStyle = gg;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
      }
      // 可选纹理
      if (art?.tileTexture) {
        ctx.save();
        ctx.globalAlpha = 0.12;
        roundRect(ctx, x, y, w, h, r);
        ctx.clip();
        ctx.drawImage(art.tileTexture, x, y, w, h);
        ctx.restore();
      }
      // 板块角标
      ctx.beginPath();
      ctx.arc(x + 16, y + 21, 9, 0, Math.PI * 2);
      ctx.fillStyle = delisted ? sp.accent : sec.color;
      ctx.fill();
      drawText(ctx, SECTORS[c.sector]?.mark || '?', x + 16, y + 21.5, { size: 10, weight: 800, color: '#FFFFFF', align: 'center' });
      // 控股股东头像
      const owner = c.ownerId ? state.players.find((p) => p.id === c.ownerId) : null;
      if (owner) {
        ctx.beginPath();
        ctx.arc(x + w - 18, y + 21, 12, 0, Math.PI * 2);
        ctx.fillStyle = '#0B1428';
        ctx.fill();
        drawAvatar(ctx, charImage(owner), x + w - 18, y + 21, 9.5, owner.color, { ring: 2, bg: '#13213A' });
      } else {
        ctx.beginPath();
        ctx.arc(x + w - 18, y + 20, 8, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(tile.muted, 0.5);
        ctx.lineWidth = 1.4;
        ctx.setLineDash([2.5, 2.5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // 公司名
      const nameColor = delisted ? sp.ink : tile.text;
      drawText(ctx, c.short || c.name, x + w / 2, y + 37, { size: 14.5, weight: 800, color: nameColor, align: 'center', maxWidth: w - 8 });
      // 价格 / 涨跌
      if (delisted) {
        drawText(ctx, '已退市', x + w / 2, y + 54, { size: 12.5, weight: 700, color: sp.accent, align: 'center' });
      } else {
        const up = (c.changePct || 0) >= 0;
        drawText(ctx, `¥${Number(c.price).toFixed(2)}`, x + w / 2, y + 53, {
          size: 13.5,
          weight: 700,
          color: up ? theme.palette.up : theme.palette.down,
          align: 'center',
          numeric: true,
        });
      }
    } else {
      // 特殊格
      const iconName = iconForCell(cell);
      let bg = special.windfall.bg;
      let bgAlt = special.windfall.bgAlt;
      let ink = special.windfall.ink;
      let accent = special.windfall.accent;
      let title = cell.name || WIND_FALL[cell.variant]?.name || '';
      let kicker = '风口';
      let iconSize = 30;
      if (cell.kind === 'swan') {
        const consumed = (state.consumedSwanPositions || []).includes(cell.pos);
        if (consumed) {
          bg = special.swanRelic.bg;
          bgAlt = special.swanRelic.bgAlt;
          ink = special.swanRelic.ink;
          accent = special.swanRelic.accent;
          title = '黑天鹅遗迹';
          kicker = '已触发';
        } else {
          bg = special.swan.bg;
          bgAlt = special.swan.bgAlt;
          ink = special.swan.ink;
          accent = special.swan.accent;
          title = '黑天鹅';
          kicker = '随机事件';
        }
      } else if (cell.kind === 'internet') {
        bg = special.internet.bg;
        bgAlt = special.internet.bgAlt;
        ink = special.internet.ink;
        accent = special.internet.accent;
        title = cell.name || INTERNET_EVENTS[cell.variant]?.name || '互联网梗';
        kicker = '互联网梗';
      } else if (cell.kind === 'gang') {
        bg = special.gang.bg;
        bgAlt = special.gang.bgAlt;
        ink = special.gang.ink;
        accent = special.gang.accent;
        title = cell.name || BLACK_MARKET[cell.variant]?.name || '黑市';
        kicker = '江湖';
        iconSize = 28;
      }
      fillRound(ctx, x, y + 2.5, w, h, r, 'rgba(2,6,23,0.38)');
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, bg);
      g.addColorStop(1, bgAlt);
      fillRound(ctx, x, y, w, h, r, g, withAlpha(accent, 0.60), 1.5);
      if (cell.kind === 'swan' && !(state.consumedSwanPositions || []).includes(cell.pos)) {
        drawDiagStripes(ctx, x, y, w, h, r, accent, 0.16, 13);
      }
      if ((cell.kind === 'gang' || cell.kind === 'internet') && (state.consumedSwanPositions || []).includes(-1)) {
        /* noop */
      }
      // 顶部小标
      drawText(ctx, kicker, x + 11, y + 17, { size: 9.5, weight: 700, color: withAlpha(ink, 0.72), letterSpacing: 1 });
      // 图标（支持主题图片覆盖）
      const overKey = iconOverrides[`${cell.kind}_${cell.variant || ''}`] || iconOverrides[cell.kind] || null;
      if (overKey) {
        ctx.drawImage(overKey, x + w / 2 - 16, y + 22, 32, 32);
      } else {
        drawIcon(ctx, iconName, x + w / 2, y + 38, iconSize, accent, { accent: ink });
      }
      // 标题（最多两行）
      const lines = title.length <= 5 ? [title] : title.match(/.{1,4}/g)?.slice(0, 2) || [title];
      lines.forEach((ln, i) => {
        drawText(ctx, ln, x + w / 2, y + 61 + i * 13 - (lines.length - 1) * 6.5, {
          size: lines.length > 1 ? 11.5 : 12.5,
          weight: 800,
          color: ink,
          align: 'center',
          maxWidth: w - 10,
        });
      });
    }
    ctx.restore();
  }

  // 板块标签
  if (theme.board.labels) {
    drawSectorLabel(ctx, theme, 'finance', 842, 92, 76, 18);
    drawSectorLabel(ctx, theme, 'tech', 842, 918, 76, 18);
    drawSectorLabel(ctx, theme, 'realty', 1294, 498, 98, 24);
    drawSectorLabel(ctx, theme, 'consumer', 336, 498, 100, 24);
  }

  // 棋盘角落装饰光
  ctx.save();
  ctx.strokeStyle = withAlpha(theme.board.boardFrame?.stroke || P.gold, 0.5);
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 6]);
  roundRect(ctx, 468, 100, 824, 824, 46);
  ctx.stroke();
  ctx.restore();
}

export function computeCellHit(px, py) {
  for (const cell of BOARD_CELLS_ALL) {
    const r = cellRect(cell.pos);
    if (inRect(px, py, r)) return cell;
  }
  return null;
}

const BOARD_CELLS_ALL = BOARD_CELLS;

/** 动态绘制棋子（含落格波纹、跳跃） */
export function drawToken(ctx, player, x, y, theme, opts = {}) {
  const { isHuman = false, radius = theme.board.token?.radius || 10.5, alpha = 1, pulse = 0, hop = 0 } = opts;
  const r = radius;
  ctx.save();
  ctx.globalAlpha *= alpha;
  const yy = y - hop;
  // 阴影
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.92, r * 0.9, r * 0.36, 0, 0, Math.PI * 2);
  ctx.fillStyle = withAlpha(theme.board.token?.shadow || '#000000', 0.5);
  ctx.fill();
  // 光晕
  if (isHuman) {
    ctx.beginPath();
    ctx.arc(x, yy, r + 5 + pulse * 1.4, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(theme.palette.gold, 0.16 + pulse * 0.05);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, yy, r + 2.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(4,10,22,0.82)';
  ctx.fill();
  drawAvatar(ctx, charImage(player), x, yy, r, isHuman ? theme.palette.gold : player.color, {
    ring: isHuman ? 2.4 : 1.8,
    bg: '#13213A',
    fallbackText: player.name,
  });
  if (isHuman) {
    ctx.beginPath();
    ctx.arc(x, yy, r + 4.2, 0, Math.PI * 2);
    ctx.strokeStyle = withAlpha(theme.palette.gold, 0.75);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

/** 单格高亮（hover / 期权提示） */
export function drawCellHighlight(ctx, pos, theme, color, alpha = 1) {
  const r = cellRect(pos);
  const inset = (theme.board.tile?.inset ?? 4);
  ctx.save();
  ctx.globalAlpha *= alpha;
  fillRound(ctx, r.x + inset - 2, r.y + inset - 2, r.w - inset * 2 + 4, r.h - inset * 2 + 4, (theme.board.tile?.radius || 15) + 3, null, withAlpha(color, 0.92), 2.6);
  ctx.restore();
}

/** 棋盘整体重绘（缓存层） */
export function renderBoardLayer(layerCtx, state, theme, art) {
  layerCtx.save();
  layerCtx.setTransform(1, 0, 0, 1, 0, 0);
  layerCtx.clearRect(0, 0, layerCtx.canvas.width, layerCtx.canvas.height);
  const scale = layerCtx.canvas.width / 1920;
  layerCtx.setTransform(scale, 0, 0, scale, 0, 0);
  drawBoardStatic(layerCtx, state, theme, art, 0);
  layerCtx.restore();
}

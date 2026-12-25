import { CHARACTER_BY_ID, CARDS, BOSS, actForRound } from '/shared/config.js';
import {
  drawText,
  fillRound,
  roundRect,
  withAlpha,
  font,
  formatMoney,
  formatPct,
  formatSignedInt,
  measureText,
  wrapText,
  drawPill,
  toneColor,
  toneBg,
} from './draw.js';
import { clamp, easeOutCubic, easeOutBack } from './geometry.js';
import { drawIcon } from './icons.js';
import { getImage, drawAvatar, avatarSrc } from '../assets.js';
import { cycleTheme } from '../theme.js';

const PICKER_LIST = { x: 0, y: 0, w: 0, h: 0 };
const SEAL = '#B91C1C';

function avatarOf(p) {
  return getImage(avatarSrc(p));
}

function drawModalBackdrop(c, alpha = 0.64) {
  c.fillStyle = `rgba(2, 6, 16, ${alpha})`;
  c.fillRect(0, 0, 1920, 1080);
}

function closeButton(view, c, x, y, size = 32) {
  const P = view.theme.palette;
  const hovered = view.hoverId === 'modal:close';
  fillRound(c, x, y, size, size, 10, hovered ? 'rgba(244,63,94,0.18)' : 'rgba(148,163,184,0.10)', hovered ? withAlpha(P.danger, 0.5) : 'rgba(148,163,184,0.22)', 1);
  drawIcon(c, 'close', x + size / 2, y + size / 2, 14, hovered ? P.danger : P.muted);
  view.hotspot('modal:close', x, y, size, size, () => {
    view.modal = null;
    view.syncChatInput();
  }, { layer: 'modal' });
}

function modalButton(view, c, { id, x, y, w, h, label, icon, color, fill, border, disabled = false, reason = '', onClick, layer = 'modal', size = 13.5, iconSize = 17 }) {
  const P = view.theme.palette;
  const hovered = view.hoverId === id;
  fillRound(c, x, y, w, h, Math.min(14, h / 2.5), disabled ? 'rgba(100,116,139,0.12)' : hovered ? withAlpha(color, 0.24) : fill || withAlpha(color, 0.14), disabled ? 'rgba(100,116,139,0.22)' : border || withAlpha(color, 0.5), 1.3);
  const tw = measureText(c, label, size, 800);
  const iw = icon ? iconSize + 6 : 0;
  const sx = x + (w - tw - iw) / 2;
  if (icon) drawIcon(c, icon, sx + iconSize / 2, y + h / 2, iconSize, disabled ? P.dim : color);
  drawText(c, label, sx + iw, y + h / 2 + 0.5, { size, weight: 800, color: disabled ? P.dim : color, numeric: false });
  if (onClick) {
    view.hotspot(id, x, y, w, h, () => {
      if (disabled) {
        if (reason) view.pushToast(reason, 'warning');
        return;
      }
      onClick();
    }, { layer });
  }
}

export const overlayRenderers = {
  // ───────────────────────── Toast ─────────────────────────

  _renderToasts(c) {
    const now = performance.now();
    const list = this.toasts.filter((t) => t.until > now).slice(-2);
    if (!list.length) return;
    const theme = this.theme;
    const rightSide = !this.panelOpen && (this.state.phase === 'opening' || this.state.phase === 'closing');
    let topY = 104;
    let bottom = 764;
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i];
      const remain = t.until - now;
      const alpha = clamp(remain / 450, 0, 1);
      const tone = t.tone || 'info';
      const col = toneColor(theme, tone === 'info' ? 'cyan' : tone);
      c.save();
      c.globalAlpha = alpha;
      const text = String(t.text || '');
      const maxTextW = 500;
      const lines = wrapText(c, text, maxTextW, font(12.3, 600), 2);
      const tw = Math.min(maxTextW, Math.max(...lines.map((ln) => measureText(c, ln, 12.3, 600))));
      const w = Math.min(566, tw + 62);
      const h = lines.length > 1 ? 50 : 34;
      const x = rightSide ? 1560 - w / 2 : 880 - w / 2;
      const y = rightSide ? topY : bottom - h - 2;
      fillRound(c, x, y, w, h, h > 40 ? 14 : 17, 'rgba(7,14,28,0.95)', withAlpha(col, 0.52), 1.2);
      drawIcon(c, tone === 'income' || tone === 'deal' ? 'money' : tone === 'expense' ? 'minus' : tone === 'card' ? 'card' : tone === 'leak' ? 'leak' : tone === 'insider' ? 'shield' : tone === 'warning' || tone === 'error' || tone === 'danger' ? 'alarm' : 'news', x + 24, y + (lines.length > 1 ? 18 : h / 2), 15, col);
      lines.forEach((ln, li) => {
        drawText(c, ln, x + 38, y + (lines.length > 1 ? 18 + li * 17 : h / 2 + 0.5), { size: 12.3, weight: 600, color: '#F1F5FB', maxWidth: w - 52 });
      });
      c.restore();
      if (rightSide) topY += h + 7;
      else bottom -= h + 7;
    }
  },

  // ───────────────────────── 泄露卡（屏幕边缘滑出） ─────────────────────────

  _renderLeakCard(c, leak) {
    const theme = this.theme;
    const now = performance.now();
    const t = this.leakShownId === leak.id ? clamp((now - this.leakShownAt) / 280, 0, 1) : 1;
    const ease = easeOutCubic(t);
    const w = 462;
    const h = 456;
    const x = 1428 + (1 - ease) * 500;
    const y = 316;
    const P = theme.palette;
    const leaks = this.state.you.leaks || [];
    c.save();
    c.globalAlpha = ease;
    // 阴影
    for (let i = 3; i >= 1; i--) fillRound(c, x + i * 2, y + i * 4, w, h, 14, `rgba(0,0,0,${0.10 + i * 0.05})`);
    // 纸张
    const paper = c.createLinearGradient(x, y, x + w, y + h);
    paper.addColorStop(0, '#F7EBD0');
    paper.addColorStop(0.55, '#F1E1C0');
    paper.addColorStop(1, '#E8D4AC');
    fillRound(c, x, y, w, h, 14, paper, 'rgba(120,90,44,0.55)', 1.4);
    // 纸纹线
    c.save();
    roundRect(c, x, y, w, h, 14);
    c.clip();
    for (let ly = y + 28; ly < y + h; ly += 27) {
      c.strokeStyle = 'rgba(120,90,44,0.08)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x, ly);
      c.lineTo(x + w, ly);
      c.stroke();
    }
    c.strokeStyle = 'rgba(185,28,28,0.16)';
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(x + 18, y);
    c.lineTo(x + 18, y + h);
    c.stroke();
    // 顶部胶带
    c.save();
    c.translate(x + w - 96, y - 9);
    c.rotate(-0.14);
    fillRound(c, -38, -9, 92, 22, 3, 'rgba(255,255,255,0.42)');
    c.restore();
    c.restore();

    // 文字
    drawText(c, 'TOP SECRET · 仅你可见', x + 32, y + 28, { size: 9.5, weight: 800, color: '#8A6B3B', letterSpacing: 1.6, numeric: true });
    drawText(c, '暗群截屏', x + 32, y + 60, { size: 25, weight: 900, color: '#2A2118' });
    if (leaks.length > 1) {
      fillRound(c, x + 150, y + 44, 62, 22, 11, 'rgba(42,33,24,0.12)', 'rgba(42,33,24,0.3)', 1);
      drawText(c, `1 / ${leaks.length}`, x + 181, y + 55.5, { size: 10, weight: 800, color: '#4A3A26', align: 'center', numeric: true });
    }
    // 红章
    c.save();
    c.translate(x + w - 74, y + 66);
    c.rotate(-0.11);
    c.globalAlpha = 0.88;
    fillRound(c, -46, -30, 92, 60, 6, 'rgba(185,28,28,0.06)', SEAL, 2.8);
    fillRound(c, -40, -24, 80, 48, 4, null, 'rgba(185,28,28,0.6)', 1);
    drawText(c, '绝密', 0, -9, { size: 17, weight: 900, color: SEAL, align: 'center' });
    drawText(c, '泄露', 0, 11, { size: 17, weight: 900, color: SEAL, align: 'center' });
    c.restore();

    drawText(c, `来自【${leak.groupName}】 · 第 ${leak.round} 轮`, x + 32, y + 88, { size: 11.5, weight: 700, color: '#6B5230', maxWidth: w - 150 });
    c.strokeStyle = 'rgba(120,90,44,0.32)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x + 30, y + 102);
    c.lineTo(x + w - 30, y + 102);
    c.stroke();
    drawText(c, `发言人：${leak.speakerName}`, x + 32, y + 122, { size: 13, weight: 800, color: '#2A2118' });
    drawText(c, leak.source === 'intel' ? '黑市情报截获' : leak.source === '5msg' ? '群聊每 5 条触发' : leak.source === 'closing' ? '收盘结算触发' : '随机泄露', x + w - 30, y + 122, { size: 9.5, weight: 600, color: '#8A6B3B', align: 'right' });

    // 引用块
    const qx = x + 30;
    const qy = y + 138;
    const qw = w - 60;
    const qh = 178;
    fillRound(c, qx, qy, qw, qh, 8, 'rgba(232,212,172,0.72)', 'rgba(120,90,44,0.34)', 1);
    drawText(c, '“', qx + 10, qy + 22, { size: 36, weight: 900, color: 'rgba(120,90,44,0.55)', numeric: false });
    const qlines = wrapText(c, leak.text, qw - 44, font(15.2, 600), 5);
    qlines.forEach((ln, i) => drawText(c, ln, qx + 32, qy + 38 + i * 25.5, { size: 15.2, weight: 600, color: '#2A2118' }));
    if (leak.source === 'intel') drawText(c, '— 黑市匿名线人', qx + qw - 14, qy + qh - 16, { size: 10, weight: 600, color: '#8A6B3B', align: 'right' });

    drawText(c, '其他玩家无感知 · 仅你收到这条截屏；公开曝光会立刻上公屏并广播。', x + 32, y + 336, { size: 9.8, weight: 500, color: '#6B5230', maxWidth: w - 64 });

    // 按钮
    const by = y + 354;
    const bh = 42;
    const b1 = { x: x + 30, w: 124, label: '公开曝光', id: 'leak:expose' };
    const b2 = { x: x + 162, w: 144, label: '勒索 ¥5,000', id: 'leak:blackmail' };
    const b3 = { x: x + 314, w: 118, label: '先留着', id: 'leak:keep' };
    const hovered = (id) => this.hoverId === id;
    fillRound(c, b1.x, by, b1.w, bh, 10, hovered(b1.id) ? '#A51D2D' : '#7F1D1D', 'rgba(42,33,24,0.35)', 1.2);
    drawText(c, b1.label, b1.x + b1.w / 2, by + bh / 2 + 0.5, { size: 12.5, weight: 800, color: '#F8F4EA', align: 'center' });
    this.hotspot(b1.id, b1.x, by, b1.w, bh, () => this.doLeak(leak.id, 'expose'), { layer: 'leak' });

    fillRound(c, b2.x, by, b2.w, bh, 10, hovered(b2.id) ? '#3A2F1F' : '#262016', 'rgba(42,33,24,0.35)', 1.2);
    drawIcon(c, 'money', b2.x + 24, by + bh / 2, 15, '#F6C453');
    drawText(c, b2.label, b2.x + 40, by + bh / 2 + 0.5, { size: 12, weight: 800, color: '#F6C453' });
    this.hotspot(b2.id, b2.x, by, b2.w, bh, () => this.doLeak(leak.id, 'blackmail'), { layer: 'leak' });

    fillRound(c, b3.x, by, b3.w, bh, 10, hovered(b3.id) ? 'rgba(42,33,24,0.16)' : 'rgba(255,255,255,0.14)', 'rgba(120,90,44,0.5)', 1.2);
    drawText(c, b3.label, b3.x + b3.w / 2, by + bh / 2 + 0.5, { size: 12.5, weight: 800, color: '#3A2F1F', align: 'center' });
    this.hotspot(b3.id, b3.x, by, b3.w, bh, () => this.doLeak(leak.id, 'keep'), { layer: 'leak' });

    drawText(c, '15 秒不处理将自动“先留着” · 收盘时未处理默认保留', x + 32, y + h - 26, { size: 9.2, weight: 500, color: '#8A6B3B' });
    c.restore();
  },

  // ───────────────────────── 模态总入口 ─────────────────────────

  _renderModal(c, modal) {
    if (modal.type === 'decision') return this._renderDecisionModal(c, modal.decision);
    if (modal.type === 'picker') return this._renderPickerModal(c, modal);
    if (modal.type === 'groupCreate') return this._renderGroupCreateModal(c, modal);
    if (modal.type === 'system') return this._renderSystemModal(c);
  },

  _renderDecisionModal(c, d) {
    const theme = this.theme;
    const P = theme.palette;
    drawModalBackdrop(c, 0.66);
    const w = 600;
    const h = 446;
    const x = 660;
    const y = 296;
    const isAcquire = d.kind === 'acquire';
    const tone = isAcquire ? P.gold : P.purple;
    c.save();
    for (let i = 3; i >= 1; i--) fillRound(c, x + i * 2, y + i * 4, w, h, 22, `rgba(0,0,0,${i * 0.08})`);
    fillRound(c, x, y, w, h, 22, P.panel, withAlpha(tone, 0.55), 1.6);
    // 顶部渐变
    const gg = c.createLinearGradient(x, y, x, y + 140);
    gg.addColorStop(0, withAlpha(tone, 0.13));
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    c.save();
    roundRect(c, x, y, w, h, 22);
    c.clip();
    c.fillStyle = gg;
    c.fillRect(x, y, w, 140);
    c.restore();

    const iconName = isAcquire ? 'deal' : d.card ? CARDS[d.card]?.icon || 'card' : 'blackmarket';
    fillRound(c, x + 30, y + 34, 56, 56, 16, withAlpha(tone, 0.16), withAlpha(tone, 0.55), 1.4);
    drawIcon(c, iconName, x + 58, y + 62, 30, tone);
    drawText(c, isAcquire ? 'LANDING DECISION · 控股机会' : 'BLACK MARKET · 黑市机会', x + 102, y + 44, { size: 10, weight: 800, color: tone, letterSpacing: 1.5, numeric: true });
    drawText(c, d.title, x + 102, y + 74, { size: 24, weight: 900, color: P.text, maxWidth: w - 140 });
    const descLines = wrapText(c, d.desc, w - 64, font(13.2, 500), 3);
    descLines.forEach((ln, i) => drawText(c, ln, x + 32, y + 122 + i * 21, { size: 13.2, weight: 500, color: '#D8E1EE' }));

    // 费用块
    const costY = y + 190;
    fillRound(c, x + 32, costY, w - 64, 66, 13, 'rgba(148,163,184,0.07)', 'rgba(148,163,184,0.18)', 1);
    drawText(c, isAcquire ? '控股出资（获得 1,000 股 + 控股权）' : '黑市售价', x + 48, costY + 22, { size: 10.5, weight: 600, color: P.muted });
    drawText(c, formatMoney(d.cost), x + w - 48, costY + 36, { size: 26, weight: 800, color: tone, align: 'right', numeric: true });
    const canAfford = (this.state.you.cash || 0) >= d.cost;
    drawText(c, canAfford ? `可用现金 ${formatMoney(this.state.you.cash)} · 购买后 ${formatMoney(this.state.you.cash - d.cost)}` : `现金不足：当前现金 ${formatMoney(this.state.you.cash)}`, x + 48, costY + 45, { size: 10, weight: 600, color: canAfford ? P.muted : P.danger });

    // 倒计时
    const now = this.serverNow();
    const remain = Math.max(0, (d.expiresAt || now) - now);
    const secs = Math.ceil(remain / 1000);
    const total = Math.max(1, (d.expiresAt || now) - (d.createdAt || now));
    const frac = clamp(remain / total, 0, 1);
    const urgent = remain < 5000;
    drawText(c, `剩余决定时间 ${secs} 秒`, x + 32, y + 278, { size: 11, weight: 700, color: urgent ? P.danger : P.muted });
    drawText(c, '交易倒计时仍在继续，逾期自动放弃', x + w - 32, y + 278, { size: 9.8, weight: 500, color: P.dim, align: 'right' });
    fillRound(c, x + 32, y + 290, w - 64, 6, 3, 'rgba(148,163,184,0.16)');
    fillRound(c, x + 32, y + 290, Math.max(4, (w - 64) * frac), 6, 3, urgent ? P.danger : tone);

    // 按钮
    const by = y + h - 78;
    modalButton(this, c, { id: 'dec:decline', x: x + 32, y: by, w: 210, h: 50, label: '放弃', icon: 'close', color: P.muted, fill: 'rgba(148,163,184,0.09)', border: 'rgba(148,163,184,0.3)', onClick: () => this.doDecision(d.id, false) });
    modalButton(this, c, { id: 'dec:accept', x: x + w - 32 - 316, y: by, w: 316, h: 50, label: isAcquire ? `确认出资 ${formatMoney(d.cost)}` : `确认购买 ${formatMoney(d.cost)}`, icon: isAcquire ? 'deal' : 'card', color: canAfford ? tone : P.dim, fill: canAfford ? withAlpha(tone, 0.2) : 'rgba(100,116,139,0.12)', border: withAlpha(tone, 0.65), onClick: () => this.doDecision(d.id, true), disabled: false });
    if (!canAfford) {
      // 点击时给出提示：覆盖 accept 按钮逻辑
      this.hotspots = this.hotspots.filter((h) => h.id !== 'dec:accept');
      this.hotspot('dec:accept', x + w - 32 - 316, by, 316, 50, () => this.pushToast('现金不足，无法支付', 'warning'), { layer: 'modal' });
    }
    c.restore();
  },

  _renderPickerModal(c, modal) {
    const theme = this.theme;
    const P = theme.palette;
    drawModalBackdrop(c, 0.66);
    const w = 680;
    const h = 820;
    const x = 620;
    const y = 126;
    c.save();
    for (let i = 3; i >= 1; i--) fillRound(c, x + i * 2, y + i * 4, w, h, 22, `rgba(0,0,0,${i * 0.08})`);
    fillRound(c, x, y, w, h, 22, P.panel, withAlpha(P.gold, 0.35), 1.4);
    drawText(c, 'SELECT TARGET', x + 32, y + 32, { size: 9.5, weight: 800, color: P.gold, letterSpacing: 1.6, numeric: true });
    drawText(c, modal.title || '请选择', x + 32, y + 62, { size: 24, weight: 900, color: P.text });
    closeButton(this, c, x + w - 48, y + 24, 32);
    const descLines = wrapText(c, modal.desc || '', w - 64, font(12, 500), 2);
    descLines.forEach((ln, i) => drawText(c, ln, x + 32, y + 88 + i * 19, { size: 12, weight: 500, color: P.muted }));

    const listX = x + 24;
    const listY = y + 138;
    const listW = w - 48;
    const listH = 548;
    const rowH = 62;
    const options = modal.options || [];
    const maxScroll = Math.max(0, options.length * rowH - listH);
    this.pickerScroll = clamp(Number(this.pickerScroll) || 0, 0, maxScroll);
    const scroll = this.pickerScroll;
    const edges = { top: listY, bottom: listY + listH, left: listX, right: listX + listW };
    c.save();
    roundRect(c, listX, listY, listW, listH, 14);
    c.clip();
    if (!options.length) {
      drawText(c, modal.emptyText || '暂无可选项', x + w / 2, listY + 120, { size: 13, weight: 600, color: P.muted, align: 'center' });
    }
    options.forEach((opt, i) => {
      const ry = listY + i * rowH - scroll;
      if (ry + rowH < listY || ry > listY + listH) return;
      const id = `pick:${opt.id}:${i}`;
      const hovered = this.hoverId === id;
      fillRound(c, listX + 2, ry + 2, listW - 4, rowH - 4, 12, hovered ? withAlpha(P.gold, 0.11) : 'rgba(148,163,184,0.045)', hovered ? withAlpha(P.gold, 0.5) : 'rgba(148,163,184,0.12)', 1);
      const cx = listX + 40;
      const cy = ry + rowH / 2;
      if (opt.charId || opt.avatarUrl) {
        drawAvatar(c, avatarOf({ charId: opt.charId, avatarUrl: opt.avatarUrl }), cx, cy, 21, opt.color || P.gold, { ring: 2, bg: '#15223A' });
      } else {
        fillRound(c, cx - 21, cy - 21, 42, 42, 12, withAlpha(opt.color || P.gold, 0.15), withAlpha(opt.color || P.gold, 0.45), 1);
        drawIcon(c, opt.icon || 'chart', cx, cy, 22, opt.color || P.gold);
      }
      drawText(c, opt.label, listX + 74, ry + 23, { size: 14, weight: 800, color: P.text, maxWidth: 350 });
      drawText(c, opt.sub || '', listX + 74, ry + 43, { size: 10.2, weight: 500, color: P.muted, maxWidth: 440 });
      if (opt.badge) {
        const bw2 = measureText(c, opt.badge, 9.5, 800) + 16;
        fillRound(c, listX + listW - bw2 - 16, ry + 19, bw2, 24, 12, withAlpha(opt.badgeColor || P.gold, 0.14), withAlpha(opt.badgeColor || P.gold, 0.45), 1);
        drawText(c, opt.badge, listX + listW - bw2 / 2 - 16, ry + 31.5, { size: 9.5, weight: 800, color: opt.badgeColor || P.gold, align: 'center' });
      }
      const inView = ry >= listY - 1 && ry + rowH <= listY + listH + 1;
      if (inView || (ry > listY && ry < listY + listH)) {
        this.hotspot(id, Math.max(listX, edges.left), clamp(ry, listY, listY + listH - 4), listW, Math.min(rowH, listH), () => {
          modal.onPick?.(opt, i);
        }, { layer: 'modal' });
      }
    });
    c.restore();
    if (maxScroll > 0) {
      const trackH = listH - 8;
      const thumbH = Math.max(26, (listH / (options.length * rowH)) * trackH);
      const thumbY = listY + 4 + (scroll / maxScroll) * (trackH - thumbH);
      fillRound(c, listX + listW - 5, listY + 4, 3, trackH, 1.5, 'rgba(148,163,184,0.12)');
      fillRound(c, listX + listW - 5, thumbY, 3, thumbH, 1.5, withAlpha(P.gold, 0.6));
    }
    drawText(c, options.length ? `共 ${options.length} 项 · 滚轮可滚动 · 点击选择` : '', x + 32, y + h - 34, { size: 10, weight: 500, color: P.dim });
    modalButton(this, c, { id: 'pick:cancel', x: x + w - 32 - 110, y: y + h - 54, w: 110, h: 36, label: '取消', icon: 'close', color: P.muted, fill: 'rgba(148,163,184,0.09)', border: 'rgba(148,163,184,0.28)', size: 11.5, iconSize: 13, onClick: () => { this.modal = null; this.syncChatInput(); } });
    c.restore();
  },

  _renderGroupCreateModal(c, modal) {
    const theme = this.theme;
    const P = theme.palette;
    drawModalBackdrop(c, 0.66);
    const w = 760;
    const h = 600;
    const x = 600;
    const y = 230;
    c.save();
    for (let i = 3; i >= 1; i--) fillRound(c, x + i * 2, y + i * 4, w, h, 22, `rgba(0,0,0,${i * 0.08})`);
    fillRound(c, x, y, w, h, 22, P.panel, withAlpha(P.cyan, 0.38), 1.4);
    drawText(c, 'GROUP CHAT · 明暗群聊', x + 32, y + 32, { size: 9.5, weight: 800, color: P.cyan, letterSpacing: 1.6, numeric: true });
    drawText(c, '拉个群聊', x + 32, y + 62, { size: 24, weight: 900, color: P.text });
    closeButton(this, c, x + w - 48, y + 24, 32);
    drawText(c, '勾选 1–9 名玩家；明群公开成员名单，暗群完全静默。群内所有发言都有 20% 概率被随机泄露。', x + 32, y + 92, { size: 11.5, weight: 500, color: P.muted, maxWidth: w - 64 });
    const selected = modal.selected || [];
    const others = this.state.players.filter((p) => p.id !== this.playerId);
    const gridX = x + 28;
    const gridY = y + 116;
    const cw = (w - 56 - 12) / 2;
    const ch = 50;
    others.forEach((p, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const px = gridX + col * (cw + 12);
      const py = gridY + row * (ch + 6);
      const isSel = selected.includes(p.id);
      const id = `gc:${p.id}`;
      const hovered = this.hoverId === id;
      fillRound(c, px, py, cw, ch, 11, isSel ? withAlpha(P.cyan, 0.16) : hovered ? 'rgba(148,163,184,0.09)' : 'rgba(148,163,184,0.045)', isSel ? withAlpha(P.cyan, 0.65) : 'rgba(148,163,184,0.15)', 1.2);
      drawAvatar(c, avatarOf(p), px + 28, py + ch / 2, 16, p.color, { ring: 1.8, bg: '#15223A' });
      drawText(c, p.name, px + 54, py + 19, { size: 12.5, weight: 800, color: isSel ? P.cyan : P.text, maxWidth: 150 });
      const tags = [];
      if (p.id === this.state.you.id) tags.push('你');
      if (p.isBossInsider) tags.push('帮内');
      else if (p.gangName) tags.push(p.gangName);
      else tags.push('散人');
      if (p.isBot) tags.push('AI');
      drawText(c, tags.join(' · '), px + 54, py + 35, { size: 9, weight: 600, color: P.muted, maxWidth: 160 });
      // 勾选
      fillRound(c, px + cw - 32, py + ch / 2 - 11, 22, 22, 6, isSel ? P.cyan : 'rgba(148,163,184,0.10)', isSel ? P.cyan : 'rgba(148,163,184,0.35)', 1.3);
      if (isSel) drawIcon(c, 'check', px + cw - 21, py + ch / 2, 13, '#04141F');
      this.hotspot(id, px, py, cw, ch, () => {
        const idx = selected.indexOf(p.id);
        if (idx >= 0) selected.splice(idx, 1);
        else selected.push(p.id);
        modal.selected = selected;
      }, { layer: 'modal' });
    });
    const noteY = y + 424;
    fillRound(c, x + 28, noteY, w - 56, 40, 10, withAlpha(P.gold, 0.07), withAlpha(P.gold, 0.28), 1);
    drawIcon(c, 'leak', x + 48, noteY + 20, 16, P.gold);
    drawText(c, '泄露规则：单群累计每满 5 条发言，或每轮收盘时，20% 概率被内鬼截屏悄悄转发给群外玩家；明群建群会公屏广播成员。', x + 64, noteY + 14, { size: 10, weight: 600, color: P.gold, maxWidth: w - 112 });
    drawText(c, '其他玩家会看到明群成员名单，但看不到聊天内容；暗群连建群都不留痕。', x + 64, noteY + 29, { size: 9.5, weight: 500, color: P.muted, maxWidth: w - 112 });

    const by = y + h - 66;
    const count = selected.length;
    modalButton(this, c, { id: 'gc:open', x: x + 28, y: by, w: 230, h: 46, label: `创建明群（公开名单）`, icon: 'group', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.5), disabled: count < 1, reason: '至少选择 1 名玩家', onClick: () => { this.doCreateGroup([...modal.selected], false); }, size: 12 });
    modalButton(this, c, { id: 'gc:secret', x: x + 270, y: by, w: 230, h: 46, label: `创建暗群（完全静默）`, icon: 'lock', color: P.purple, fill: P.purpleSoft, border: withAlpha(P.purple, 0.5), disabled: count < 1, reason: '至少选择 1 名玩家', onClick: () => { this.doCreateGroup([...modal.selected], true); }, size: 12 });
    modalButton(this, c, { id: 'gc:cancel', x: x + w - 28 - 114, y: by, w: 114, h: 46, label: '取消', icon: 'close', color: P.muted, fill: 'rgba(148,163,184,0.09)', border: 'rgba(148,163,184,0.28)', onClick: () => { this.modal = null; this.syncChatInput(); }, size: 11.5 });
    drawText(c, `已选 ${count} 人${count > 9 ? '（最多 9 人）' : ''}`, x + 516, by - 14, { size: 10, weight: 700, color: count ? P.cyan : P.dim, align: 'right' });
    c.restore();
  },

  _renderSystemModal(c) {
    const theme = this.theme;
    const P = theme.palette;
    drawModalBackdrop(c, 0.6);
    const w = 620;
    const h = 508;
    const x = 650;
    const y = 286;
    c.save();
    for (let i = 3; i >= 1; i--) fillRound(c, x + i * 2, y + i * 4, w, h, 22, `rgba(0,0,0,${i * 0.08})`);
    fillRound(c, x, y, w, h, 22, P.panel, withAlpha(P.gold, 0.35), 1.4);
    fillRound(c, x + 30, y + 28, 46, 46, 14, P.goldSoft, withAlpha(P.gold, 0.5), 1.2);
    drawIcon(c, 'gear', x + 53, y + 51, 26, P.gold);
    drawText(c, 'OPTIONS · 牌桌设置', x + 90, y + 34, { size: 9.5, weight: 800, color: P.gold, letterSpacing: 1.6, numeric: true });
    drawText(c, '牌桌设置', x + 90, y + 64, { size: 23, weight: 900, color: P.text });
    closeButton(this, c, x + w - 48, y + 24, 32);

    const rows = [
      { id: 'sys:resume', icon: 'chevronLeft', label: '继续游戏', sub: '回到牌桌，继续盯盘', color: P.text, onClick: () => { this.modal = null; this.syncChatInput(); } },
      { id: 'sys:theme', icon: 'spark', label: `地图主题：${theme.name}`, sub: `${theme.subtitle || ''} · 点击切换下一套主题（快捷键 T）`, color: P.gold, onClick: () => { const next = cycleTheme(); this.pushToast(`地图主题：${next.name}`, 'info'); } },
      { id: 'sys:sound', icon: this.sound.enabled ? 'sound' : 'mute', label: `音效：${this.sound.enabled ? '开启' : '关闭'}`, sub: '合成音效 · 点击或按 M 切换', color: P.cyan, onClick: () => { const on = this.sound.toggle(); this.ctx.onSoundChange?.(on); this.pushToast(`音效已${on ? '开启' : '关闭'}`, 'info'); } },
      { id: 'sys:rules', icon: 'news', label: '规则手册与开屏轮播', sub: '重看 3 张规则介绍图', color: P.cyan, onClick: () => { this.modal = null; this.syncChatInput(); this.ctx.onShowRules?.(); } },
    ];
    let ry = y + 102;
    rows.forEach((r) => {
      const hovered = this.hoverId === r.id;
      fillRound(c, x + 28, ry, w - 56, 56, 12, hovered ? 'rgba(148,163,184,0.10)' : 'rgba(148,163,184,0.045)', hovered ? withAlpha(P.gold, 0.35) : 'rgba(148,163,184,0.14)', 1);
      drawIcon(c, r.icon, x + 54, ry + 28, 20, r.color);
      drawText(c, r.label, x + 76, ry + 20, { size: 13.5, weight: 800, color: P.text });
      drawText(c, r.sub, x + 76, ry + 38, { size: 9.8, weight: 500, color: P.muted, maxWidth: w - 140 });
      drawIcon(c, 'chevronRight', x + w - 46, ry + 28, 14, P.dim);
      this.hotspot(r.id, x + 28, ry, w - 56, 56, r.onClick, { layer: 'modal' });
      ry += 62;
    });
    c.strokeStyle = 'rgba(148,163,184,0.16)';
    c.beginPath();
    c.moveTo(x + 28, ry + 2);
    c.lineTo(x + w - 28, ry + 2);
    c.stroke();
    drawText(c, '快捷键：T 切换地图主题 · M 音效 · 空格 掷骰 · Esc 收起面板/菜单 · 点击棋盘公司格查看行情', x + 32, ry + 24, { size: 9.8, weight: 500, color: P.muted, maxWidth: w - 64 });
    drawText(c, '当前版本已完成核心对局与可替换地图主题；4K 录屏与双云高可用为后置项，高光打点与全量日志已落盘。', x + 32, ry + 42, { size: 9.2, weight: 500, color: P.dim, maxWidth: w - 64 });
    c.restore();
  },

  // ───────────────────────── 终局结算 ─────────────────────────

  _renderFinalOverlay(c) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const final = s.final;
    if (!final) return;
    const now = performance.now();
    const t = clamp((now - (this.finalShownAt || now)) / 520, 0, 1);
    const ease = easeOutCubic(t);
    c.save();
    c.globalAlpha = ease;
    // 背景
    const bg = c.createLinearGradient(0, 0, 0, 1080);
    bg.addColorStop(0, 'rgba(4,9,20,0.95)');
    bg.addColorStop(0.5, 'rgba(6,13,27,0.94)');
    bg.addColorStop(1, 'rgba(3,8,18,0.97)');
    c.fillStyle = bg;
    c.fillRect(0, 0, 1920, 1080);
    // 装饰环
    c.save();
    c.translate(960, 190);
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.arc(0, 0, 190 + i * 46 + Math.sin(this.t * 0.7 + i) * 5, 0, Math.PI * 2);
      c.strokeStyle = withAlpha(i === 0 ? P.gold : P.cyan, 0.12 - i * 0.025);
      c.lineWidth = 1.5;
      if (i === 1) c.setLineDash([6, 12]);
      c.stroke();
      c.setLineDash([]);
    }
    c.restore();

    drawText(c, 'FINAL SETTLEMENT · 第 10 轮收盘', 960, 48, { size: 11, weight: 800, color: P.gold, align: 'center', letterSpacing: 3, numeric: true });
    drawText(c, '资本之王诞生', 960, 88, { size: 38, weight: 900, color: P.text, align: 'center' });
    const champion = final.rankings[0];
    drawText(c, `${champion.name} 以 ${formatMoney(champion.assets)} 总净资产登顶`, 960, 126, { size: 14, weight: 600, color: P.muted, align: 'center' });

    // 冠军展示
    drawIcon(c, 'crown', 960, 164, 36, P.gold);
    drawAvatar(c, avatarOf(champion), 960, 208, 44, P.gold, { ring: 3.2, bg: '#15223A', ring2: withAlpha(P.gold, 0.35), ring2Width: 7 });
    // 两侧装饰
    c.strokeStyle = withAlpha(P.gold, 0.4);
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(790, 208);
    c.lineTo(892, 208);
    c.moveTo(1028, 208);
    c.lineTo(1130, 208);
    c.stroke();
    drawIcon(c, 'star', 790, 208, 12, P.gold);
    drawIcon(c, 'star', 1130, 208, 12, P.gold);
    drawText(c, champion.name, 960, 272, { size: 24, weight: 900, color: P.gold, align: 'center' });
    drawText(c, formatMoney(champion.assets), 960, 304, { size: 22, weight: 800, color: P.text, align: 'center', numeric: true });

    // 完整榜单
    const lx = 468;
    const lw = 984;
    const ly = 332;
    const lh = 516;
    fillRound(c, lx, ly, lw, lh, 18, P.panelSoft, withAlpha(P.gold, 0.3), 1.2);
    drawText(c, '终局资产榜', lx + 24, ly + 24, { size: 12.5, weight: 800, color: P.gold, letterSpacing: 1 });
    drawText(c, '总净资产 = 现金 + 股票 + 帮派权益 + 融券权益 − 融资负债 − 融券负债', lx + lw - 24, ly + 24, { size: 9.8, weight: 500, color: P.dim, align: 'right' });
    c.strokeStyle = 'rgba(148,163,184,0.16)';
    c.beginPath();
    c.moveTo(lx + 20, ly + 40);
    c.lineTo(lx + lw - 20, ly + 40);
    c.stroke();
    const rowH = 46;
    final.rankings.forEach((r, i) => {
      const ry = ly + 48 + i * rowH;
      const isChamp = i === 0;
      const isMe = r.id === this.playerId;
      if (isChamp || isMe) fillRound(c, lx + 12, ry, lw - 24, rowH - 4, 11, isChamp ? withAlpha(P.gold, 0.12) : withAlpha(P.cyan, 0.08), isChamp ? withAlpha(P.gold, 0.5) : withAlpha(P.cyan, 0.35), 1);
      drawText(c, String(r.rank), lx + 40, ry + 21, { size: 17, weight: 800, color: r.rank <= 3 ? P.gold : P.muted, align: 'center', numeric: true });
      const delta = r.rankDelta || 0;
      drawText(c, delta > 0 ? `▲${delta}` : delta < 0 ? `▼${Math.abs(delta)}` : '', lx + 40, ry + 35, { size: 8.5, weight: 700, color: delta > 0 ? P.down : P.up, align: 'center', numeric: true });
      drawAvatar(c, avatarOf(r), lx + 74, ry + 21, 15, r.color, { ring: 1.8, bg: '#15223A' });
      drawText(c, r.name, lx + 98, ry + 21, { size: 13.5, weight: 800, color: isMe ? P.gold : P.text, maxWidth: 170 });
      if (r.name.length < 9) {
        let tx = lx + 104 + measureText(c, r.name, 13.5, 800);
        const tags = [];
        if (r.isInsider) tags.push({ t: '帮内', c: P.gold });
        if (r.gangName) tags.push({ t: r.gangName, c: r.gangName === '合帮' ? P.cyan : P.purple });
        if (r.bailoutUsed) tags.push({ t: '天台逆袭', c: P.muted });
        if (isMe) tags.unshift({ t: '你', c: P.cyan });
        tags.slice(0, 2).forEach((tg) => {
          const tw2 = Math.min(86, measureText(c, tg.t, 9, 700) + 12);
          fillRound(c, tx, ry + 12, tw2, 17, 8.5, withAlpha(tg.c, 0.12), withAlpha(tg.c, 0.3), 1);
          drawText(c, tg.t, tx + tw2 / 2, ry + 21, { size: 9, weight: 700, color: tg.c, align: 'center', maxWidth: tw2 - 6 });
          tx += tw2 + 5;
        });
      }
      // 资产构成
      drawText(c, `现 ${formatMoney(r.breakdown?.cash || 0)}`, lx + 610, ry + 21, { size: 9.6, weight: 500, color: P.muted, align: 'right', numeric: true });
      drawText(c, `股 ${formatMoney((r.breakdown?.stocks || 0) + (r.breakdown?.marginValue || 0))}`, lx + 752, ry + 21, { size: 9.6, weight: 500, color: P.muted, align: 'right', numeric: true });
      drawText(c, `帮 ${formatMoney(r.breakdown?.gangEquity || 0)}`, lx + 880, ry + 21, { size: 9.6, weight: 500, color: P.muted, align: 'right', numeric: true });
      drawText(c, formatMoney(r.assets), lx + lw - 24, ry + 21, { size: 16.5, weight: 800, color: isChamp ? P.gold : P.text, align: 'right', numeric: true });
    });
    // 高光打点摘要
    const mk = final.markers || { total: 0, byCategory: {} };
    const cA = mk.byCategory || {};
    const summary = `本局高光打点 ${mk.total || 0} 处：泡沫引爆 ${cA.bubble || 0} · 中石油 ${cA.cnpc || 0} · 市场异动 ${cA.swan || 0} · 暗群泄露 ${cA.leak || 0} · 帮派剧变 ${cA.gang || 0} · 天台逆袭 ${cA.comeback || 0} · 终局 ${cA.final || 0}`;
    drawText(c, summary, 960, 868, { size: 10.5, weight: 600, color: P.muted, align: 'center', maxWidth: 1380 });
    drawText(c, '高光时间码与全量事件日志已落盘（data/archive）；4K 录屏分片与双云高可用按当前排期后置。', 960, 890, { size: 9.2, weight: 500, color: P.dim, align: 'center', maxWidth: 1380 });

    // 按钮
    const by = 926;
    const bh = 48;
    const isHost = !!s.you.isHost;
    const buttons = [
      { id: 'final:rematch', label: isHost ? '再来一局（房主）' : '等待房主重开', icon: 'swap', color: P.gold, fill: P.goldSoft, border: withAlpha(P.gold, 0.55), w: 216, disabled: !isHost, reason: '只有房主可以发起再来一局' },
      { id: 'final:csv', label: '下载高光标记 CSV', icon: 'ledger', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.45), w: 210 },
      { id: 'final:jsonl', label: '下载全量日志', icon: 'news', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.45), w: 176 },
      { id: 'final:title', label: '返回标题', icon: 'home', color: P.muted, fill: 'rgba(148,163,184,0.09)', border: 'rgba(148,163,184,0.3)', w: 150 },
    ];
    const totalW = buttons.reduce((n, b) => n + b.w, 0) + 12 * (buttons.length - 1);
    let bx2 = 960 - totalW / 2;
    buttons.forEach((b) => {
      modalButton(this, c, {
        id: b.id, x: bx2, y: by, w: b.w, h: bh, label: b.label, icon: b.icon, color: b.color, fill: b.fill, border: b.border, disabled: !!b.disabled, reason: b.reason || '', layer: 'final', size: 12.5, iconSize: 16,
        onClick: () => {
          if (b.id === 'final:rematch') this.requestRematch();
          else if (b.id === 'final:csv') this.downloadArchive('highlights_markers.csv');
          else if (b.id === 'final:jsonl') this.downloadArchive('full_game_data.jsonl');
          else if (b.id === 'final:title') this.ctx.onReturnTitle?.();
        },
      });
      bx2 += b.w + 12;
    });
    c.restore();
  },

  // ───────────────────────── 高亮特写 ─────────────────────────

  _renderHighlightOverlay(c, evt, ts) {
    const theme = this.theme;
    const P = theme.palette;
    const now = performance.now();
    const dur = evt.durationMs || 2800;
    const elapsed = now - this.highlightStartedAt;
    const progress = clamp(elapsed / dur, 0, 1);
    const anim = clamp(elapsed / 280, 0, 1);
    const ease = easeOutCubic(anim);
    const tone = toneColor(theme, evt.tone || 'gold');
    const col = evt.tone === 'danger' ? P.danger : evt.tone === 'warning' ? '#F59E0B' : evt.tone === 'cyan' ? P.cyan : evt.tone === 'purple' ? P.purple : P.gold;

    c.save();
    // 遮罩
    c.fillStyle = `rgba(2, 6, 16, ${0.74 * ease})`;
    c.fillRect(0, 0, 1920, 1080);
    // 全屏警报边框
    if (evt.kind === 'bubble' || evt.kind === 'swan' || evt.tone === 'danger') {
      const pulse = 0.5 + 0.5 * Math.sin(now / 180);
      c.strokeStyle = withAlpha(col, (0.35 + pulse * 0.35) * ease);
      c.lineWidth = 10;
      roundRect(c, 10, 10, 1900, 1060, 22);
      c.stroke();
    }
    // 背景特效
    if (evt.kind === 'bubble') {
      for (let i = 0; i < 16; i++) {
        const bx = 260 + ((i * 197 + 80) % 1420);
        const by = 900 - ((elapsed * 0.09 * (1 + (i % 3) * 0.4) + i * 53) % 900);
        c.beginPath();
        c.arc(bx, by, 6 + (i % 4) * 5, 0, Math.PI * 2);
        c.strokeStyle = withAlpha(i % 2 ? '#F87171' : '#FBBF24', 0.28 * (1 - by / 1100));
        c.lineWidth = 2;
        c.stroke();
      }
    }
    if (evt.kind === 'cnpc-list' || evt.kind === 'cnpc-drop') {
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(960, 540, 220 + i * 80 + ((elapsed * 0.12) % 80), 0, Math.PI * 2);
        c.strokeStyle = withAlpha(P.gold, 0.22 - i * 0.04);
        c.lineWidth = 2;
        c.stroke();
      }
    }
    if (evt.kind === 'swan') {
      c.save();
      c.globalAlpha = 0.24 * ease;
      c.beginPath();
      c.rect(0, 0, 1920, 58);
      c.rect(0, 1022, 1920, 58);
      c.clip();
      for (let i = -1080; i < 1920; i += 64) {
        c.strokeStyle = col;
        c.lineWidth = 14;
        c.beginPath();
        c.moveTo(i, 1080);
        c.lineTo(i + 1080, 0);
        c.stroke();
      }
      c.restore();
    }
    if (evt.kind === 'alliance' || evt.kind === 'gang-chaos' || evt.kind === 'gang-create') {
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + elapsed * 0.0003;
        const r = 520 + Math.sin(i * 2.1 + elapsed * 0.002) * 40;
        c.beginPath();
        c.arc(960 + Math.cos(a) * r, 540 + Math.sin(a) * r * 0.62, 3, 0, Math.PI * 2);
        c.fillStyle = withAlpha(col, 0.28);
        c.fill();
      }
    }
    if (evt.kind === 'final') {
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2 + elapsed * 0.0005;
        c.beginPath();
        c.moveTo(960 + Math.cos(a) * 260, 540 + Math.sin(a) * 180);
        c.lineTo(960 + Math.cos(a) * 760, 540 + Math.sin(a) * 480);
        c.strokeStyle = withAlpha(P.gold, 0.07);
        c.lineWidth = 2;
        c.stroke();
      }
    }

    // 卡片
    const w = 800;
    const h = 470;
    const x = 960 - w / 2;
    const y = 540 - h / 2;
    const scale = 0.94 + 0.06 * easeOutBack(anim, 1.1);
    c.translate(960, 540);
    c.scale(scale, scale);
    c.translate(-960, -540);
    c.globalAlpha = 0.15 + 0.85 * ease;
    for (let i = 4; i >= 1; i--) fillRound(c, x + i * 2, y + i * 5, w, h, 26, `rgba(0,0,0,${0.1 + i * 0.05})`);
    fillRound(c, x, y, w, h, 26, 'rgba(8,15,30,0.96)', withAlpha(col, 0.65), 2);
    // 顶部光晕
    const gg = c.createLinearGradient(x, y, x + w, y + 180);
    gg.addColorStop(0, withAlpha(col, 0.16));
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    c.save();
    roundRect(c, x, y, w, h, 26);
    c.clip();
    c.fillStyle = gg;
    c.fillRect(x, y, w, 200);
    // 角落装饰
    c.strokeStyle = withAlpha(col, 0.45);
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x + 24, y + 46);
    c.lineTo(x + 24, y + 24);
    c.lineTo(x + 60, y + 24);
    c.moveTo(x + w - 60, y + 24);
    c.lineTo(x + w - 24, y + 24);
    c.lineTo(x + w - 24, y + 46);
    c.moveTo(x + 24, y + h - 46);
    c.lineTo(x + 24, y + h - 24);
    c.lineTo(x + 60, y + h - 24);
    c.moveTo(x + w - 60, y + h - 24);
    c.lineTo(x + w - 24, y + h - 24);
    c.lineTo(x + w - 24, y + h - 46);
    c.stroke();
    c.restore();

    // 图标
    fillRound(c, x + w - 96, y + 34, 60, 60, 18, withAlpha(col, 0.14), withAlpha(col, 0.5), 1.4);
    drawIcon(c, evt.icon || (evt.category === 'bubble' ? 'bubble' : evt.category === 'final' ? 'crown' : 'bell'), x + w - 66, y + 64, 34, col);

    drawText(c, evt.kicker || 'HIGHLIGHT', x + 44, y + 48, { size: 10.5, weight: 800, color: col, letterSpacing: 2, numeric: true });
    if (this.highlightQueue.length) {
      drawText(c, `还有 ${this.highlightQueue.length} 条高光`, x + w - 112, y + 48, { size: 9.5, weight: 600, color: P.dim, align: 'right' });
    }
    const titleLines = wrapText(c, evt.title || '', w - 160, font(32, 900), 2);
    let cy = y + 86;
    titleLines.forEach((ln) => {
      drawText(c, ln, x + 44, cy, { size: 32, weight: 900, color: P.text });
      cy += 40;
    });
    if (evt.subtitle) {
      cy += 2;
      const subLines = wrapText(c, evt.subtitle, w - 88, font(15, 700), 2);
      subLines.forEach((ln) => {
        drawText(c, ln, x + 44, cy, { size: 15, weight: 700, color: col });
        cy += 22;
      });
    }
    cy += 8;
    c.strokeStyle = withAlpha(col, 0.24);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x + 44, cy);
    c.lineTo(x + w - 44, cy);
    c.stroke();
    cy += 22;

    // 要点
    const body = c.createLinearGradient(0, 0, w, 0);
    void body;
    let lineCount = 0;
    for (const raw of evt.lines || []) {
      if (cy > y + h - 96 || lineCount >= 6) break;
      const wrapped = wrapText(c, raw, w - 112, font(14.5, 500), 2);
      // 小菱形
      c.save();
      c.translate(x + 54, cy + 1);
      c.rotate(Math.PI / 4);
      c.fillStyle = withAlpha(col, 0.9);
      c.fillRect(-3.5, -3.5, 7, 7);
      c.restore();
      wrapped.forEach((ln, i) => {
        if (cy > y + h - 96) return;
        drawText(c, ln, x + 72, cy + 1, { size: 14.5, weight: 500, color: i === 0 ? '#EEF3FB' : '#D3DDEC' });
        cy += 24;
        lineCount += 1;
      });
      cy += 3;
    }

    // 进度条 & 提示
    const barX = x + 44;
    const barY = y + h - 30;
    const barW = w - 88;
    fillRound(c, barX, barY, barW, 4, 2, 'rgba(148,163,184,0.18)');
    fillRound(c, barX, barY, Math.max(4, barW * (1 - progress)), 4, 2, col);
    drawText(c, '点击任意处继续 · 或等待自动关闭', x + 44, barY - 16, { size: 9.8, weight: 500, color: P.dim });
    drawText(c, evt.category ? `${evt.category}` : 'EVENT', x + w - 44, barY - 16, { size: 9, weight: 600, color: P.dim, align: 'right', numeric: true });
    c.restore();
  },
};

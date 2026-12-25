import {
  GAME,
  CHARACTERS,
  CHARACTER_BY_ID,
  CARDS,
  BLACK_MARKET,
  SECTORS,
  BOARD_CELLS,
  BOSS,
  MARKET_V2,
  SHORT_CONFIG,
} from '/shared/config.js';
import { PANEL, clamp } from './geometry.js';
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
  drawWrapped,
  drawKline,
  drawPill,
  toneColor,
} from './draw.js';
import { drawIcon } from './icons.js';
import { getImage, drawAvatar, avatarSrc } from '../assets.js';

const CARD_ORDER = ['snipe', 'exempt'];
const CARD_COLORS = {
  snipe: '#FBBF24',
  exempt: '#34D399',
};
const TAB_META = [
  { id: 'stocks', label: '股市', icon: 'chart' },
  { id: 'gangs', label: '帮派', icon: 'flag' },
  { id: 'chat', label: '群聊', icon: 'group' },
  { id: 'hand', label: '手牌', icon: 'card' },
];

function charImg(p) {
  return getImage(avatarSrc(p));
}

function panelButton(view, c, opts) {
  const { x, y, w, h, label, icon = null, fill = 'rgba(148,163,184,0.10)', color = '#F8FAFC', border = null, size = 12.5, weight = 800, disabled = false, reason = '', onClick, id, layer = 'panel', iconSize = 16 } = opts;
  const P = view.theme.palette;
  const hovered = view.hoverId === id;
  const bg = disabled ? 'rgba(100,116,139,0.10)' : hovered ? withAlpha(color, 0.18) : fill;
  const bcol = disabled ? 'rgba(100,116,139,0.22)' : border || withAlpha(color, 0.36);
  fillRound(c, x, y, w, h, Math.min(12, h / 2.6), bg, bcol, 1.2);
  const tw = measureText(c, label, size, weight);
  const iw = icon ? iconSize + 5 : 0;
  const startX = x + (w - tw - iw) / 2;
  if (icon) drawIcon(c, icon, startX + iconSize / 2, y + h / 2, iconSize, disabled ? P.dim : color);
  drawText(c, label, startX + iw, y + h / 2 + 0.5, { size, weight, color: disabled ? P.dim : color });
  if (onClick) {
    view.hotspot(id, x, y, w, h, () => {
      if (disabled && reason) {
        view.pushToast(reason, 'warning');
        return;
      }
      onClick();
    }, { layer });
  }
}

export const panelRenderers = {
  _renderRightPanel(c) {
    const P = this.theme.palette;
    const x = PANEL.x;
    const y = PANEL.y;
    const w = PANEL.w;
    const h = PANEL.h;
    fillRound(c, x, y, w, h, 22, P.panel, P.panelBorder, 1.2);
    // 顶部高光
    const g = c.createLinearGradient(0, y, 0, y + 90);
    g.addColorStop(0, withAlpha(P.gold, 0.07));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.save();
    roundRect(c, x, y, w, h, 22);
    c.clip();
    c.fillStyle = g;
    c.fillRect(x, y, w, 90);
    c.restore();

    // Tab 栏
    const tabX0 = x + 12;
    const tabY = y + 12;
    const tabW = 92;
    const tabH = 34;
    const gap = 6;
    TAB_META.forEach((t, i) => {
      const tx = tabX0 + i * (tabW + gap);
      const active = this.activeTab === t.id;
      const hovered = this.hoverId === `tab:${t.id}`;
      fillRound(c, tx, tabY, tabW, tabH, 11, active ? P.goldSoft : hovered ? 'rgba(148,163,184,0.10)' : 'transparent', active ? withAlpha(P.gold, 0.55) : 'rgba(148,163,184,0.12)', 1);
      drawIcon(c, t.icon, tx + 18, tabY + tabH / 2, 16, active ? P.gold : P.muted);
      drawText(c, t.label, tx + 32, tabY + tabH / 2 + 0.5, { size: 12.5, weight: 800, color: active ? P.gold : P.text });
      if (t.id === 'chat') {
        const n = this.state.groups.length;
        if (n > 0) {
          c.beginPath();
          c.arc(tx + tabW - 12, tabY + 10, 8, 0, Math.PI * 2);
          c.fillStyle = P.cyan;
          c.fill();
          drawText(c, String(n), tx + tabW - 12, tabY + 10.5, { size: 9.5, weight: 800, color: '#04141F', align: 'center', numeric: true });
        }
      }
      this.hotspot(`tab:${t.id}`, tx, tabY, tabW, tabH, () => {
        this.activeTab = t.id;
        this.modal = null;
        if (t.id === 'chat') {
          if (this.chatScope === 'group' && !this.activeGroupId) this.chatScope = this.state.groups.length ? 'group' : 'public';
          this.feedAuto = true;
          this.groupAuto = true;
        }
        this.syncChatInput();
      }, { layer: 'panel' });
    });
    // 折叠按钮
    const colX = x + w - 44;
    fillRound(c, colX, tabY, 32, tabH, 10, this.hoverId === 'panel:collapse' ? 'rgba(148,163,184,0.14)' : 'transparent', 'rgba(148,163,184,0.16)', 1);
    drawIcon(c, 'chevronRight', colX + 16, tabY + tabH / 2, 15, P.muted);
    this.hotspot('panel:collapse', colX, tabY, 32, tabH, () => {
      this.panelOpen = false;
      this.modal = null;
      this.syncChatInput();
    }, { layer: 'panel' });

    const bx = x + 12;
    const by = y + 54;
    const bw = w - 24;
    const bh = h - 66;
    if (this.activeTab === 'stocks') this._renderStocksTab(c, bx, by, bw, bh);
    else if (this.activeTab === 'gangs') this._renderGangsTab(c, bx, by, bw, bh);
    else if (this.activeTab === 'chat') this._renderChatTab(c, bx, by, bw, bh);
    else this._renderHandTab(c, bx, by, bw, bh);
  },

  _renderCollapsedRail(c) {
    const P = this.theme.palette;
    const x = 1858;
    const y = 94;
    const w = 54;
    const h = 214;
    fillRound(c, x, y, w, h, 18, P.panel, P.panelBorder, 1.2);
    TAB_META.forEach((t, i) => {
      const iy = y + 10 + i * 50;
      const hovered = this.hoverId === `rail:${t.id}`;
      if (hovered) fillRound(c, x + 6, iy, w - 12, 46, 11, withAlpha(P.gold, 0.14), withAlpha(P.gold, 0.35), 1);
      drawIcon(c, t.icon, x + w / 2, iy + 17, 20, hovered ? P.gold : P.muted);
      drawText(c, t.label, x + w / 2, iy + 36, { size: 9.5, weight: 700, color: hovered ? P.gold : P.muted, align: 'center' });
      this.hotspot(`rail:${t.id}`, x + 6, iy, w - 12, 46, () => {
        this.panelOpen = true;
        this.activeTab = t.id;
        if (t.id === 'chat') {
          if (!this.activeGroupId && this.state.groups.length) this.chatScope = 'group';
          else if (!this.activeGroupId) this.chatScope = 'public';
          else this.chatScope = 'group';
          this.feedAuto = true;
          this.groupAuto = true;
        }
        this.syncChatInput();
      }, { layer: 'panel' });
    });
  },

  // ───────────────────────── 股市 ─────────────────────────

  _resolveQty(side) {
    const c = this.companiesById.get(this.stockSelectedId);
    const you = this.state.you;
    if (!c || c.delisted || !c.price) return 0;
    if (this.qtyPreset !== 'all') return Number(this.qtyPreset) || 100;
    if (side === 'sell') {
      const h = you.holdings.find((x) => x.stockId === c.id);
      const owned = h?.shares || 0;
      const lock = c.ownerId === this.playerId ? GAME.CONTROL_SHARES : 0;
      return Math.max(0, Math.floor((owned - lock) / 100) * 100);
    }
    if (side === 'margin') {
      const max = Math.floor((you.cash * 2) / c.price / 100) * 100;
      return clamp(max, 0, MARKET_V2.MAX_ORDER_SHARES);
    }
    if (side === 'short') {
      const avail = this.state.market?.shortAvail?.[c.id] ?? 0;
      const marginCap = Math.floor((you.cash * 2) / c.price / 100) * 100;
      return Math.min(MARKET_V2.MAX_ORDER_SHARES, Math.floor(avail / 100) * 100, marginCap);
    }
    if (side === 'cover') {
      return (you.shorts || []).filter((x) => x.stockId === c.id).reduce((a, x) => a + x.shares, 0);
    }
    const max = Math.floor(you.cash / c.price / 100) * 100;
    return clamp(max, 0, MARKET_V2.MAX_ORDER_SHARES);
  },

  _renderStocksTab(c, bx, by, bw, bh) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const you = s.you;
    const canTrade = you.canTrade;

    // 状态行
    drawText(c, '实时行情', bx + 2, by + 14, { size: 13, weight: 800, color: P.text });
    const statusCol = canTrade ? P.down : P.muted;
    c.beginPath();
    c.arc(bx + bw - 92, by + 14, 3.2, 0, Math.PI * 2);
    c.fillStyle = statusCol;
    c.fill();
    drawText(c, canTrade ? '交易中 · 自由买卖' : s.phase === 'opening' || s.phase === 'rolling' ? '尚未开盘 · 仅查看' : '已收盘 · 仅查看', bx + bw - 84, by + 14, { size: 10.5, weight: 700, color: statusCol, align: 'right' });

    const listY = by + 28;
    const listH = 352;
    const rowH = 44;
    const rows = s.companies;
    const maxScroll = Math.max(0, rows.length * rowH - listH);
    this.stockScroll = clamp(Number(this.stockScroll) || 0, 0, maxScroll);
    const scroll = this.stockScroll;

    c.save();
    roundRect(c, bx, listY, bw, listH, 14);
    c.clip();
    rows.forEach((co, i) => {
      const ry = listY + i * rowH - scroll;
      if (ry + rowH < listY || ry > listY + listH) return;
      const selected = co.id === this.stockSelectedId;
      const hovered = this.hoverId === `stock:${co.id}`;
      const sec = theme.board.sector?.[co.sector] || { color: SECTORS[co.sector]?.color || '#94A3B8' };
      if (selected) fillRound(c, bx + 1, ry + 1, bw - 2, rowH - 2, 10, withAlpha(P.gold, 0.13), withAlpha(P.gold, 0.55), 1.2);
      else if (hovered) fillRound(c, bx + 1, ry + 1, bw - 2, rowH - 2, 10, 'rgba(148,163,184,0.08)', 'rgba(148,163,184,0.14)', 1);
      // 板块色点
      c.beginPath();
      c.arc(bx + 14, ry + 17, 4.2, 0, Math.PI * 2);
      c.fillStyle = co.delisted ? P.dim : sec.color;
      c.fill();
      // 名称
      const nameCol = co.delisted ? P.dim : selected ? P.gold : P.text;
      drawText(c, co.name, bx + 24, ry + 15, { size: 13.5, weight: 800, color: nameCol, maxWidth: 140 });
      // 副信息
      let sub = `${SECTORS[co.sector]?.label || ''}`;
      if (co.special === 'cnpc') sub += co.delisted ? ' · 已退市' : co.ipoRound === s.round ? ' · 首日 48 元' : ' · 特殊行情';
      else if (co.delisted) sub += ' · 已退市';
      else if (co.ownerId) sub += ` · ${this.playersById.get(co.ownerId)?.name || '—'}控股`;
      else if (co.ipoRound) sub += co.ipoRound === s.round ? ' · 今日上市' : ' · IPO';
      else sub += ' · 无主';
      drawText(c, sub, bx + 24, ry + 32, { size: 9.5, weight: 600, color: co.ownerId === this.playerId ? P.gold : P.muted, maxWidth: 172 });
      if (co.ownerId) {
        const owner = this.playersById.get(co.ownerId);
        if (owner) drawAvatar(c, charImg(owner), bx + 208, ry + 22, 8, owner.color, { ring: 1.4, bg: '#13213A' });
      }
      // 价格 / 涨跌
      const up = (co.changePct || 0) >= 0;
      drawText(c, co.delisted ? '—' : `¥${co.price.toFixed(2)}`, bx + 316, ry + 15, { size: 13.5, weight: 800, color: co.delisted ? P.dim : P.text, align: 'right', numeric: true });
      drawText(c, co.delisted ? '退市' : formatPct(co.changePct), bx + 316, ry + 32, { size: 10.5, weight: 700, color: co.delisted ? P.dim : up ? P.up : P.down, align: 'right', numeric: true });
      // 迷你走势
      const vals = (co.kline || []).map((k) => k.close);
      if (s.round > (co.kline?.at(-1)?.round || 0) && !co.delisted) vals.push(co.price);
      if (vals.length >= 2) {
        const min = Math.min(...vals);
        const max = Math.max(...vals);
        const span = max - min || 1;
        const sx = bx + 330;
        const sy = ry + 12;
        const sw = 84;
        const sh = 22;
        c.beginPath();
        vals.forEach((v, idx) => {
          const px = sx + (idx / (vals.length - 1)) * sw;
          const py = sy + sh - ((v - min) / span) * sh;
          if (idx) c.lineTo(px, py);
          else c.moveTo(px, py);
        });
        c.strokeStyle = up ? P.up : P.down;
        c.lineWidth = 1.5;
        c.lineJoin = 'round';
        c.stroke();
      }
      this.hotspot(`stock:${co.id}`, bx, ry, bw, rowH, () => {
        this.stockSelectedId = co.id;
      }, { layer: 'panel' });
    });
    c.restore();
    // 滚动条
    if (maxScroll > 0) {
      const trackH = listH - 8;
      const thumbH = Math.max(24, (listH / (rows.length * rowH)) * trackH);
      const thumbY = listY + 4 + (scroll / maxScroll) * (trackH - thumbH);
      fillRound(c, bx + bw - 5, listY + 4, 3, trackH, 1.5, 'rgba(148,163,184,0.12)');
      fillRound(c, bx + bw - 5, thumbY, 3, thumbH, 1.5, withAlpha(P.gold, 0.6));
    }

    // 详情
    const dy = listY + listH + 10;
    const dh = by + bh - dy;
    fillRound(c, bx, dy, bw, dh, 16, P.panelSoft, 'rgba(148,163,184,0.16)', 1);
    const co = this.companiesById.get(this.stockSelectedId);
    if (!co) {
      drawText(c, '选择一家公司查看行情', bx + bw / 2, dy + dh / 2, { size: 13, color: P.muted, align: 'center' });
      return;
    }
    const sec = theme.board.sector?.[co.sector] || { color: SECTORS[co.sector]?.color || '#94A3B8' };
    // 标题行
    drawText(c, co.name, bx + 14, dy + 24, { size: 18, weight: 800, color: P.text, maxWidth: 190 });
    drawText(c, `¥${co.delisted ? '0.00' : co.price.toFixed(2)}`, bx + bw - 14, dy + 24, { size: 22, weight: 800, color: co.delisted ? P.dim : P.text, align: 'right', numeric: true });
    // 标签行
    let chipX = bx + 14;
    const chipY = dy + 40;
    const chips = [{ text: SECTORS[co.sector]?.label || co.sector, bg: withAlpha(sec.color, 0.18), col: sec.color }];
    if (co.special === 'cnpc') chips.push({ text: '中石油', bg: P.goldSoft, col: P.gold });
    if (co.ipoRound === s.round) chips.push({ text: '新上市', bg: P.cyanSoft, col: P.cyan });
    if (co.delisted) chips.push({ text: '已退市', bg: P.dangerSoft, col: P.danger });
    if (co.ownerId) chips.push({ text: `${this.playersById.get(co.ownerId)?.name || '—'}控股`, bg: P.goldSoft, col: P.gold });
    else if (!co.delisted) chips.push({ text: '无主', bg: 'rgba(148,163,184,0.12)', col: P.muted });
    chips.forEach((ch) => {
      const cw = measureText(c, ch.text, 9.5, 700) + 14;
      fillRound(c, chipX, chipY, cw, 18, 9, ch.bg, withAlpha(ch.col, 0.35), 1);
      drawText(c, ch.text, chipX + cw / 2, chipY + 9.5, { size: 9.5, weight: 700, color: ch.col, align: 'center' });
      chipX += cw + 5;
    });
    const up = (co.changePct || 0) >= 0;
    drawText(c, co.delisted ? '—' : formatPct(co.changePct), bx + bw - 14, dy + 50, { size: 11.5, weight: 700, color: co.delisted ? P.dim : up ? P.up : P.down, align: 'right', numeric: true });

    // 分时 + 五档匿名盘口（订单流 / 做市流动性）
    const ky = dy + 70;
    const kh = 110;
    fillRound(c, bx + 6, ky, bw - 12, kh, 10, withAlpha(P.bgTop, 0.55), 'rgba(148,163,184,0.14)', 1);
    const rawPts = co.intraday && co.intraday.length >= 2 ? co.intraday : [{ t: 0, price: co.roundStartPrice || co.price }, { t: 1, price: co.price }];
    const pts = rawPts.slice(-120);
    const minP = Math.min(...pts.map((p) => p.price), co.price);
    const maxP = Math.max(...pts.map((p) => p.price), co.price);
    const span = maxP - minP || Math.max(0.01, co.price * 0.01);
    const gx = bx + 18;
    const gy = ky + 42;
    const gw = Math.floor((bw - 28) * 0.38);
    const gh = 43;
    drawText(c, '分时', gx, ky + 17, { size: 9.6, weight: 700, color: P.muted });
    drawText(c, `净流 ${(co.netFlow || 0) >= 0 ? '+' : ''}${(co.netFlow || 0).toLocaleString()}股`, gx + gw, ky + 17, { size: 9, weight: 700, color: (co.netFlow || 0) >= 0 ? P.up : P.down, align: 'right', numeric: true });
    drawText(c, `买量 ${(co.buyVolume || 0).toLocaleString()} · 卖量 ${(co.sellVolume || 0).toLocaleString()}`, gx, ky + 31, { size: 8.5, weight: 500, color: P.dim, maxWidth: bw * 0.42 });
    c.beginPath();
    pts.forEach((p, i) => {
      const px = gx + (i / Math.max(1, pts.length - 1)) * gw;
      const py = gy + gh - ((p.price - minP) / span) * gh;
      if (i) c.lineTo(px, py);
      else c.moveTo(px, py);
    });
    c.strokeStyle = up ? P.up : P.down;
    c.lineWidth = 1.5;
    c.lineJoin = 'round';
    c.stroke();
    // 五档盘口：买盘/卖盘并列
    const ob = co.orderBook || { bids: [], asks: [], bidTotal: 0, askTotal: 0 };
    const ox = bx + Math.floor(bw * 0.48);
    const ow = bw - Math.floor(bw * 0.48) - 16;
    drawText(c, '买盘', ox, ky + 17, { size: 9.6, weight: 700, color: P.up });
    drawText(c, '卖盘', ox + ow * 0.54, ky + 17, { size: 9.6, weight: 700, color: P.down });
    for (let i = 0; i < 5; i++) {
      const b = ob.bids?.[i];
      const a = ob.asks?.[i];
      const yy = ky + 31 + i * 12.5;
      if (b) {
        drawText(c, `买${b.level} ${b.price.toFixed(2)}`, ox, yy, { size: 8.7, weight: 600, color: P.up, numeric: true });
        drawText(c, `${b.qty}`, ox + ow * 0.30, yy, { size: 8.3, weight: 500, color: P.muted, align: 'right', numeric: true });
      }
      if (a) {
        drawText(c, `卖${a.level} ${a.price.toFixed(2)}`, ox + ow * 0.42, yy, { size: 8.7, weight: 600, color: P.down, numeric: true });
        drawText(c, `${a.qty}`, ox + ow * 0.97, yy, { size: 8.3, weight: 500, color: P.muted, align: 'right', numeric: true });
      }
    }
    drawText(c, `买盘 ¥${Math.round(ob.bidTotal || 0).toLocaleString()} · 卖盘 ¥${Math.round(ob.askTotal || 0).toLocaleString()}`, bx + 16, ky + kh - 6, { size: 8.4, weight: 600, color: P.dim, maxWidth: bw - 30 });

    // 持仓 / 融资 / 做空
    const own = you.holdings.find((h) => h.stockId === co.id);
    const mg = you.margins.find((m) => m.stockId === co.id);
    const shLots = you.shorts.filter((x) => x.stockId === co.id);
    const shShares = shLots.reduce((a, x) => a + x.shares, 0);
    const shCollateral = shLots.reduce((a, x) => a + (x.collateral || 0), 0);
    const shMargin = shLots.reduce((a, x) => a + (x.margin || 0), 0);
    const shLiability = shLots.reduce((a, x) => a + (x.liability || 0), 0);
    const shEntryAvg = shShares ? shLots.reduce((a, x) => a + x.entry * x.shares, 0) / shShares : 0;
    const sh = shShares ? { shares: shShares, entry: shEntryAvg, collateral: shCollateral, equity: shCollateral - shLiability, marginRatio: shLiability ? shCollateral / shLiability : 0, margin: shMargin } : null;
    let infoY = ky + kh + 18;
    if (own) {
      drawText(c, `持仓 ${own.shares} 股 · 均价 ¥${own.avgCost.toFixed(2)} · 浮盈 ${formatSignedInt(own.pnl)}`, bx + 14, infoY, { size: 10.8, weight: 600, color: own.pnl >= 0 ? P.down : P.up, maxWidth: 290 });
      drawText(c, `可用 ${formatMoney(you.cash)}`, bx + bw - 14, infoY, { size: 10.2, weight: 600, color: P.muted, align: 'right', numeric: true });
    } else {
      drawText(c, `未持仓 · 可用现金 ${formatMoney(you.cash)}`, bx + 14, infoY, { size: 10.8, weight: 600, color: P.muted });
    }
    infoY += 18;
    if (mg) {
      drawText(c, `融资 ${mg.shares} 股 · 入场 ¥${mg.entry.toFixed(2)} · 负债 ${formatMoney(mg.loan)} · 强平线 ¥${(mg.entry * 0.8).toFixed(2)}`, bx + 14, infoY, { size: 9.8, weight: 600, color: P.cyan, maxWidth: bw - 28 });
      infoY += 17;
    }
    if (sh) {
      drawText(c, `融券 ${sh.shares} 股 @ ¥${sh.entry.toFixed(2)} · 担保比 ${(sh.marginRatio * 100).toFixed(0)}% · 浮盈亏 ${formatSignedInt(sh.equity - (sh.margin || 0))}`, bx + 14, infoY, { size: 9.8, weight: 600, color: P.danger, maxWidth: bw - 28 });
      infoY += 17;
    }

    // 数量选择
    const qtyY = Math.max(infoY + 4, ky + kh + 34);
    const presets = [
      { id: 100, label: '100' },
      { id: 1000, label: '1000' },
      { id: 5000, label: '5000' },
      { id: 'all', label: '最大' },
    ];
    const qx0 = bx + 14;
    presets.forEach((p, i) => {
      const qx = qx0 + i * 62;
      const active = this.qtyPreset === p.id;
      const hovered = this.hoverId === `qty:${p.id}`;
      fillRound(c, qx, qtyY, 56, 28, 9, active ? P.goldSoft : hovered ? 'rgba(148,163,184,0.1)' : 'rgba(148,163,184,0.06)', active ? withAlpha(P.gold, 0.6) : 'rgba(148,163,184,0.18)', 1);
      drawText(c, p.label, qx + 28, qtyY + 14.5, { size: 11.5, weight: 800, color: active ? P.gold : P.text, align: 'center', numeric: p.id !== 'all' });
      this.hotspot(`qty:${p.id}`, qx, qtyY, 56, 28, () => {
        this.qtyPreset = p.id;
      }, { layer: 'panel' });
    });
    const previewQty = this._resolveQty('buy');
    drawText(c, this.qtyPreset === 'all' ? `最大可买 ${previewQty} 股` : `数量 ${this.qtyPreset} 股`, bx + bw - 14, qtyY + 14, { size: 9.8, weight: 600, color: P.muted, align: 'right', numeric: this.qtyPreset !== 'all' });

    // 交易按钮：第 1 行 买入 / 卖出 / 2× 融资；第 2 行在买入正下方放「融券做空」，卖出正下方放「买券还券」
    const btnY = qtyY + 36;
    const btnW = 136;
    const btnH = 38;
    const btnGap = 8;
    const btnH2 = 34;
    const row2Y = btnY + btnH + 6;
    const buyQty = this._resolveQty('buy');
    const sellQty = this._resolveQty('sell');
    const marginQty = this._resolveQty('margin');
    const shortQty = this._resolveQty('short');
    const coverQty = this._resolveQty('cover');
    const shortAvail = s.market.shortAvail?.[co.id] ?? 0;
    const buyCost = Math.round(buyQty * co.price);
    const marginOwn = Math.round((marginQty * co.price) / 2);
    const shortMargin = Math.round(shortQty * co.price * SHORT_CONFIG.INITIAL_MARGIN_RATIO);
    const noSell = s.market.noSellRound === s.round || (s.market.lockedRound === s.round && (s.market.lockedSellIds || []).includes(co.id));
    let buyReason = '';
    if (!canTrade) buyReason = '当前不是集中交易阶段，暂不能交易';
    else if (co.delisted) buyReason = '该公司已退市，无法交易';
    else if (buyQty < 100) buyReason = `现金不足，买入 100 股需 ${formatMoney(Math.round(co.price * 100))}`;
    else if (you.cash < buyCost) buyReason = '现金不足';
    let sellReason = '';
    if (!canTrade) sellReason = '当前不是集中交易阶段，暂不能交易';
    else if (co.delisted) sellReason = '该公司已退市，无法交易';
    else if (noSell) sellReason = s.market.noSellRound === s.round ? '全盘熔断中，本轮禁止卖出' : '跌停锁死，当轮禁止卖出';
    else if (!own || own.shares < sellQty || sellQty < 100) sellReason = own ? '可卖数量不足 100 股（控股股东须保留 1,000 股）' : '你没有持仓';
    else if (co.ownerId === this.playerId && own.shares - sellQty < GAME.CONTROL_SHARES) sellReason = '控股股东至少保留 1,000 股，可卖数量不足';
    let marginReason = '';
    if (!canTrade) marginReason = '当前不是集中交易阶段，暂不能融资';
    else if (co.delisted) marginReason = '该公司已退市，无法融资';
    else if (marginQty < 100) marginReason = '可用现金不足以融资买入 100 股';
    else if (you.cash < marginOwn) marginReason = '现金不足';
    let shortReason = '';
    if (!canTrade) shortReason = '当前不是集中交易阶段，暂不能融券做空';
    else if (co.delisted) shortReason = '该公司已退市，无法融券做空';
    else if (noSell) shortReason = s.market.noSellRound === s.round ? '全盘熔断中，本轮禁止融券卖出' : '跌停锁死，当轮禁止融券卖出';
    else if (shortAvail < 100) shortReason = '可借券源不足';
    else if (shortQty < 100) shortReason = '保证金不足（融券保证金比例 50%）';
    else if (shortQty > shortAvail) shortReason = `可借券源不足（当前可借 ${shortAvail.toLocaleString()} 股）`;
    else if (you.cash < shortMargin) shortReason = `保证金不足：约需 ${formatMoney(shortMargin)}`;
    let coverReason = '';
    if (!canTrade) coverReason = '当前不是集中交易阶段，暂不能还券';
    else if (!coverQty) coverReason = '没有该股票的融券空头持仓';

    panelButton(this, c, {
      x: bx + 14, y: btnY, w: btnW, h: btnH, label: '买入', icon: 'plus', color: P.up,
      fill: withAlpha(P.up, 0.14), border: withAlpha(P.up, 0.45), disabled: !!buyReason, reason: buyReason,
      id: 'trade:buy',
      onClick: () => this.doTrade('buy', co.id, buyQty),
    });
    panelButton(this, c, {
      x: bx + 14 + btnW + btnGap, y: btnY, w: btnW, h: btnH, label: '卖出', icon: 'minus', color: P.down,
      fill: withAlpha(P.down, 0.14), border: withAlpha(P.down, 0.45), disabled: !!sellReason, reason: sellReason,
      id: 'trade:sell',
      onClick: () => this.doTrade('sell', co.id, sellQty),
    });
    panelButton(this, c, {
      x: bx + 14 + (btnW + btnGap) * 2, y: btnY, w: btnW, h: btnH, label: '2× 融资', icon: 'swap', color: P.cyan,
      fill: P.cyanSoft, border: withAlpha(P.cyan, 0.45), disabled: !!marginReason, reason: marginReason,
      id: 'trade:margin',
      onClick: () => this.doTrade('margin', co.id, marginQty),
    });
    // 融券做空：固定在「买入」按钮正下方
    panelButton(this, c, {
      x: bx + 14, y: row2Y, w: btnW, h: btnH2, label: '融券做空', icon: 'short', color: P.danger,
      fill: withAlpha(P.danger, 0.12), border: withAlpha(P.danger, 0.42), disabled: !!shortReason, reason: shortReason,
      id: 'trade:short', iconSize: 14,
      onClick: () => this.doTrade('short', co.id, shortQty),
    });
    // 买券还券：在「卖出」正下方
    panelButton(this, c, {
      x: bx + 14 + btnW + btnGap, y: row2Y, w: btnW, h: btnH2, label: '买券还券', icon: 'swap', color: P.gold,
      fill: withAlpha(P.gold, 0.10), border: withAlpha(P.gold, 0.38), disabled: !!coverReason, reason: coverReason,
      id: 'trade:cover', iconSize: 14,
      onClick: () => this.doTrade('cover', co.id, coverQty || null),
    });
    drawText(c, '保证金 50%', bx + 14 + (btnW + btnGap) * 2 + 8, row2Y + 8, { size: 8.8, weight: 600, color: P.dim });
    drawText(c, '维持线 130%', bx + 14 + (btnW + btnGap) * 2 + 8, row2Y + 21, { size: 8.8, weight: 600, color: P.dim });

    // 提示
    const hintY = row2Y + btnH2 + 9;
    let hint = '';
    if (co.special === 'cnpc') {
      hint = '中国石油行情由独立市场机制驱动；请以实时盘面为准。';
    } else if (co.delisted) {
      hint = '公司已退市，持仓市值归零，无法继续交易。';
    } else if (co.ownerId === this.playerId) {
      hint = '控股股东须保留 ≥1,000 股；其他玩家踩中时支付“股价 × 20% × 1,000 股”合作费。';
    } else if (co.ownerId) {
      hint = `控股股东：${this.playersById.get(co.ownerId)?.name || '—'}；踩中合作费 ¥${Math.round(co.price * 0.2 * 1000 * this.rentMultiplier()).toLocaleString()}。`;
    } else {
      hint = '股价由订单流与做市流动性驱动；卖出、融券做空会压低价格，买券还券会推高价格。';
    }
    const hintLines = wrapText(c, hint, bw - 28, font(9.5, 500), 2);
    hintLines.forEach((ln, i) => drawText(c, ln, bx + 14, hintY + i * 14, { size: 9.5, weight: 500, color: P.dim }));
  },

  // ───────────────────────── 帮派 ─────────────────────────

  _openPicker(modal) {
    this.pickerScroll = 0;
    this.modal = { type: 'picker', ...modal };
    this.syncChatInput();
  },

  _openGangPartnerPicker() {
    const s = this.state;
    const bots = s.players.filter((p) => p.isBot && !p.gangName && !p.gangId && p.isHuman === false);
    // 注意：public player 的 gangId 字段已提供；未被任何帮派收编的 AI
    const eligible = bots.filter((p) => !p.gangId);
    const anyBots = s.players.some((p) => p.isBot);
    const options = eligible.map((p) => ({
      id: p.id,
      label: p.name,
      sub: `总净资产 ${formatMoney(p.assets)} · 无帮派`,
      charId: p.charId,
      avatarUrl: p.avatarUrl || null,
      color: p.color,
      badge: 'AI 联名',
      badgeColor: this.theme.palette.cyan,
    }));
    if (!anyBots) {
      options.push({ id: '__solo__', label: '单人兜底出资', sub: '无 AI 伙伴时由你独立出资 ¥20,000 成立合帮', charId: null, avatarUrl: null, color: this.theme.palette.gold, badge: '¥20,000', badgeColor: this.theme.palette.gold });
    }
    this._openPicker({
      title: '联名创立合帮',
      desc: '选择一位 AI 玩家作为联名伙伴：双方各出资 ¥10,000，公账共 ¥20,000；你将成为合帮帮主。',
      options,
      emptyText: '当前没有可联名的 AI 玩家（都已加入其他帮派）',
      onPick: (opt) => {
        this.modal = null;
        this.doGang('createAlliance', { partnerId: opt.id === '__solo__' ? null : opt.id });
      },
    });
  },

  _openGangInvitePicker() {
    const s = this.state;
    const you = s.you;
    const options = s.players
      .filter((p) => p.id !== this.playerId && p.isBot && p.gangId !== you.gangId)
      .map((p) => ({
        id: p.id,
        label: p.name,
        sub: `${p.gangName ? `当前：${p.gangName}` : '无帮派'} · 总净资产 ${formatMoney(p.assets)}${p.isBossInsider ? ' · 掰帮帮内人' : ''}`,
        charId: p.charId,
        avatarUrl: p.avatarUrl || null,
        color: p.color,
        badge: p.gangName ? '挖角' : '邀请',
        badgeColor: p.gangName ? this.theme.palette.purple : this.theme.palette.cyan,
      }));
    this._openPicker({
      title: '邀请 / 挖角 AI 玩家',
      desc: 'AI 玩家会接受邀请；若对方在别的帮派，将离开原帮派加入你的帮派。对方若仍是掰帮帮内人，会成为双面间谍。',
      options,
      emptyText: '没有可邀请的 AI 玩家',
      onPick: (opt) => {
        this.modal = null;
        this.doGang('invite', { targetId: opt.id });
      },
    });
  },

  _openGangStockPicker(mode, amount) {
    const s = this.state;
    if (s.phase !== 'trading') {
      this.pushToast('帮派公账拉盘/砸盘只能在集中交易阶段操作', 'warning');
      return;
    }
    const options = s.companies
      .filter((co) => co.listed && !co.delisted && co.special !== 'cnpc')
      .map((co) => ({
        id: co.id,
        label: co.name,
        sub: `现价 ¥${co.price.toFixed(2)} · ${formatPct(co.changePct)} · 本轮被踩 ${co.landings || 0} 次`,
        color: this.theme.board.sector?.[co.sector]?.color || '#94A3B8',
        badge: mode === 'pump' ? `拉盘 +${Math.round((amount / GAME.GANG_OPS_AMOUNT) * 6)}%` : `砸盘 -${Math.round((amount / GAME.GANG_OPS_AMOUNT) * 6)}%`,
        badgeColor: mode === 'pump' ? this.theme.palette.up : this.theme.palette.down,
      }));
    this._openPicker({
      title: mode === 'pump' ? '公账拉盘 · 选择标的' : '公账砸盘 · 选择标的',
      desc: `从帮派公账支出 ¥${amount.toLocaleString()}：${mode === 'pump' ? '拉升' : '打压'}目标股价约 ${Math.round((amount / GAME.GANG_OPS_AMOUNT) * 6)}%。中国石油不受公账操盘影响。`,
      options,
      emptyText: '没有可操作的上市公司',
      onPick: (opt) => {
        this.modal = null;
        this.doGang('op', { mode, stockId: opt.id, amount });
      },
    });
  },

  _renderGangsTab(c, bx, by, bw, bh) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const you = s.you;
    const canGang = s.phase === 'opening' || s.phase === 'trading';
    const round = s.round;
    const boss = s.boss;
    const alliance = s.gangs.find((g) => g.isAlliance);
    const playerGangs = s.gangs.filter((g) => !g.isBoss && !g.isAlliance);
    const myGang = s.gangs.find((g) => g.id === you.gangId);
    const myGangRole = myGang ? (myGang.leaderId === this.playerId ? 'leader' : 'member') : null;

    // 计算高度
    const bossH = 186;
    let allianceH = 180;
    if (!alliance) allianceH = round >= 3 ? 118 : 62;
    const otherH = playerGangs.reduce((n) => n + 96 + 8, 0);
    const selfH = round >= 5 ? 86 : 54;
    const contentH = bossH + 10 + allianceH + 10 + otherH + (playerGangs.length ? 8 : 0) + selfH + 8;
    const maxScroll = Math.max(0, contentH - (bh - 4));
    this.gangScroll = clamp(Number(this.gangScroll) || 0, 0, maxScroll);
    const scroll = this.gangScroll;

    const topY = by + 4;
    const bottomY = by + bh;
    c.save();
    roundRect(c, bx, topY, bw, bh - 4, 12);
    c.clip();
    this._clipRect = { x: bx, y: topY, w: bw, h: bh - 4 };
    let yy = topY - scroll;

    // ── 掰帮 ──
    {
      const x = bx;
      const y = yy;
      fillRound(c, x, y, bw, bossH, 16, 'rgba(245,158,11,0.07)', withAlpha(P.gold, 0.4), 1.2);
      drawAvatar(c, getImage('/assets/characters/boss.webp'), x + 44, y + 44, 30, P.gold, { ring: 2.4, bg: '#1A2338' });
      drawText(c, '掰帮 · 大肥鱼帮主', x + 86, y + 28, { size: 15, weight: 800, color: P.gold });
      drawText(c, `${boss.name} · 公账 ${formatMoney(boss.treasury)}`, x + 86, y + 48, { size: 10.5, weight: 600, color: P.muted, numeric: true });
      // 帮内人
      drawText(c, '本轮帮内人', x + 14, y + 88, { size: 9.8, weight: 700, color: P.muted });
      let ix = x + 78;
      if (boss.insiderNames.length) {
        boss.insiderNames.slice(0, 3).forEach((nm) => {
          const w = measureText(c, nm, 10, 700) + 14;
          if (ix + w > x + bw - 10) return;
          fillRound(c, ix, y + 77, w, 20, 10, P.goldSoft, withAlpha(P.gold, 0.45), 1);
          drawText(c, nm, ix + w / 2, y + 87.5, { size: 10, weight: 700, color: P.gold, align: 'center' });
          ix += w + 5;
        });
      } else {
        drawText(c, '暂无（帮主亲自下场）', ix, y + 87, { size: 10, weight: 600, color: P.dim });
      }
      // 护盘目标
      drawText(c, '护盘目标', x + 14, y + 113, { size: 9.8, weight: 700, color: P.muted });
      drawText(c, boss.targetStockName ? `【${boss.targetStockName}】 · 帮内人净买入 ≥ ${boss.taskMinShares} 股` : '本轮无护盘目标', x + 72, y + 113, { size: 10.8, weight: 700, color: P.gold, maxWidth: bw - 86 });
      // 你的状态
      let statusText = '';
      let statusCol = P.muted;
      if (you.leftBoss) {
        statusText = '你已叛变退帮：不再被选为帮内人，每轮照缴 8% 保护费';
        statusCol = P.danger;
      } else if (you.isInsider) {
        statusText = '你本轮是帮内人：免 8% 保护费 · 享 30% 保护费分成 · 须完成护盘任务';
        statusCol = P.gold;
      } else {
        statusText = `你本轮是帮外人：收盘需缴总净资产 8% 保护费${you.cards.exempt ? '（有豁免令，将自动抵消）' : ''}`;
        statusCol = P.muted;
      }
      drawText(c, statusText, x + 14, y + 136, { size: 9.8, weight: 600, color: statusCol, maxWidth: bw - 28 });
      if (you.insiderTask) {
        const t = you.insiderTask;
        const pct = clamp(t.netBuy / t.minShares, 0, 1);
        fillRound(c, x + 14, y + 150, 150, 7, 3.5, 'rgba(148,163,184,0.16)');
        fillRound(c, x + 14, y + 150, Math.max(6, 150 * pct), 7, 3.5, t.compliant ? P.down : P.gold);
        drawText(c, `护盘任务 ${t.netBuy}/${t.minShares} 股${t.compliant ? ' · 已完成' : ''}`, x + 172, y + 153.5, { size: 9.5, weight: 700, color: t.compliant ? P.down : P.gold, maxWidth: 138 });
      }
      if (you.isInsider && round >= 5) {
        panelButton(this, c, { x: x + bw - 112, y: y + 146, w: 100, h: 28, label: '叛变退帮', icon: 'flag', color: P.danger, fill: withAlpha(P.danger, 0.12), border: withAlpha(P.danger, 0.4), size: 10.5, iconSize: 13, id: 'gang:leaveBoss', onClick: () => this.doGang('leave') });
      } else if (you.isInsider) {
        drawText(c, '第 5 轮起可叛变退帮', x + bw - 14, y + 160, { size: 9, weight: 500, color: P.dim, align: 'right' });
      }
      if (boss.targetStockId) {
        this.hotspot('gang:bossTarget', x + 70, y + 100, 220, 26, () => {
          this.stockSelectedId = boss.targetStockId;
          this.activeTab = 'stocks';
          this.syncChatInput();
        }, { layer: 'panel' });
      }
      yy += bossH + 10;
    }

    // ── 合帮 ──
    if (alliance) {
      const x = bx;
      const y = yy;
      const isMember = alliance.members.includes(this.playerId);
      const isLeader = alliance.leaderId === this.playerId;
      fillRound(c, x, y, bw, allianceH, 16, 'rgba(6,182,212,0.07)', withAlpha(P.cyan, 0.42), 1.2);
      drawIcon(c, 'flag', x + 24, y + 25, 20, P.cyan);
      drawText(c, '合帮', x + 40, y + 25, { size: 16, weight: 800, color: P.cyan });
      fillRound(c, x + 84, y + 15, 78, 19, 9.5, P.cyanSoft, withAlpha(P.cyan, 0.4), 1);
      drawText(c, '唯一反抗帮派', x + 123, y + 25, { size: 9.5, weight: 700, color: P.cyan, align: 'center' });
      drawText(c, `公账 ${formatMoney(alliance.treasury)}`, x + bw - 14, y + 25, { size: 10.5, weight: 700, color: P.text, align: 'right', numeric: true });
      drawText(c, `帮主 ${alliance.leaderName} · 成员 ${alliance.memberNames.join('、')}`, x + 14, y + 50, { size: 10, weight: 600, color: P.muted, maxWidth: bw - 28 });
      let note;
      let noteCol = P.muted;
      if (isMember) {
        note = isLeader ? '你是合帮帮主：可操作公账拉盘/砸盘、邀请/挖角 AI；第 5 轮起可退帮。' : '你是合帮成员：可向公账注资；第 5 轮起可退帮、自立门户。';
        noteCol = P.cyan;
      } else if (round < 3) {
        note = '第 3 轮起可出资 ¥10,000 联名加入合帮。';
      } else {
        note = `你尚未加入：出资 ¥${GAME.ALLIANCE_CONTRIBUTION.toLocaleString()} 可联名加入；若你同时是掰帮帮内人，将成为双面内鬼。`;
      }
      const noteLines = wrapText(c, note, bw - 28, font(9.8, 600), 2);
      noteLines.forEach((ln, i) => drawText(c, ln, x + 14, y + 72 + i * 15, { size: 9.8, weight: 600, color: noteCol }));
      const btnRow1 = y + 108;
      const gap = 6;
      if (!isMember && round >= 3) {
        panelButton(this, c, { x: x + 14, y: btnRow1, w: 190, h: 32, label: `出资 ¥10,000 加入合帮`, icon: 'flag', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.45), size: 11.5, iconSize: 15, id: 'gang:joinAlliance', onClick: () => this.doGang('joinAlliance') });
        if (isLeader) {
          // 不可能：未加入却为帮主，保留防御
        }
      } else if (isMember) {
        if (isLeader) {
          const amt = alliance.treasury >= 10000 ? 10000 : 5000;
          panelButton(this, c, { x: x + 14, y: btnRow1, w: 104, h: 32, label: '拉盘', icon: 'pump', color: P.up, fill: withAlpha(P.up, 0.12), border: withAlpha(P.up, 0.4), size: 11.5, iconSize: 14, id: 'gang:allyPump', onClick: () => this._openGangStockPicker('pump', amt) });
          panelButton(this, c, { x: x + 14 + 110, y: btnRow1, w: 104, h: 32, label: '砸盘', icon: 'dump', color: P.down, fill: withAlpha(P.down, 0.12), border: withAlpha(P.down, 0.4), size: 11.5, iconSize: 14, id: 'gang:allyDump', onClick: () => this._openGangStockPicker('dump', amt) });
          panelButton(this, c, { x: x + 14 + 220, y: btnRow1, w: 96, h: 32, label: '注资 ¥5k', icon: 'plus', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.4), size: 11, iconSize: 13, id: 'gang:allyDonate', onClick: () => this.doGang('donate', { amount: 5000 }) });
          panelButton(this, c, { x: x + 14 + 322, y: btnRow1, w: 96, h: 32, label: '邀请/挖角', icon: 'user', color: P.purple, fill: P.purpleSoft, border: withAlpha(P.purple, 0.4), size: 11, iconSize: 13, id: 'gang:allyInvite', onClick: () => this._openGangInvitePicker() });
          if (round >= 5) {
            panelButton(this, c, { x: x + 14, y: btnRow1 + 38, w: 120, h: 28, label: '退出合帮', icon: 'flag', color: P.danger, fill: withAlpha(P.danger, 0.1), border: withAlpha(P.danger, 0.35), size: 10.5, iconSize: 13, id: 'gang:allyLeave', onClick: () => this.doGang('leave') });
          }
        } else {
          panelButton(this, c, { x: x + 14, y: btnRow1, w: 120, h: 32, label: '注资 ¥5k', icon: 'plus', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.4), size: 11, iconSize: 13, id: 'gang:allyDonate', onClick: () => this.doGang('donate', { amount: 5000 }) });
          if (round >= 5) {
            panelButton(this, c, { x: x + 140, y: btnRow1, w: 120, h: 32, label: '退出合帮', icon: 'flag', color: P.danger, fill: withAlpha(P.danger, 0.1), border: withAlpha(P.danger, 0.35), size: 11, iconSize: 13, id: 'gang:allyLeave', onClick: () => this.doGang('leave') });
          }
        }
      } else if (round >= 3) {
        drawText(c, `交易/开盘阶段可加入；公账 ¥${Math.round(alliance.treasury).toLocaleString()}`, x + 14, btnRow1 + 16, { size: 9.8, weight: 500, color: P.dim });
      }
      yy += allianceH + 10;
    } else {
      const x = bx;
      const y = yy;
      if (round >= 3) {
        fillRound(c, x, y, bw, allianceH, 16, 'rgba(6,182,212,0.05)', withAlpha(P.cyan, 0.32), 1.2);
        drawIcon(c, 'flag', x + 24, y + 25, 20, P.cyan);
        drawText(c, '合帮筹备中', x + 40, y + 25, { size: 15, weight: 800, color: P.cyan });
        drawText(c, `第 3 轮开放：≥2 人联名各出资 ¥${GAME.ALLIANCE_CONTRIBUTION.toLocaleString()}，成立全服唯一反抗帮派`, x + 14, y + 50, { size: 10, weight: 600, color: P.muted, maxWidth: bw - 28 });
        drawText(c, '第 3 轮收盘前无人成立时，AI 玩家会自动联名组建，第二幕双雄商战照常开幕。', x + 14, y + 68, { size: 9.5, weight: 500, color: P.dim, maxWidth: bw - 28 });
        panelButton(this, c, { x: x + 14, y: y + 82, w: 180, h: 30, label: '联名创立合帮', icon: 'flag', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.45), size: 11.5, iconSize: 15, id: 'gang:createAlliance', onClick: () => this._openGangPartnerPicker() });
        drawText(c, '选择 AI 伙伴，或第 5 轮后自立门户', x + bw - 14, y + 97, { size: 9, weight: 500, color: P.dim, align: 'right' });
      } else {
        fillRound(c, x, y, bw, allianceH, 16, 'rgba(148,163,184,0.05)', 'rgba(148,163,184,0.18)', 1);
        drawIcon(c, 'flag', x + 24, y + 25, 18, P.dim);
        drawText(c, '第 3 轮起开放合帮筹备', x + 40, y + 25, { size: 12, weight: 700, color: P.muted });
        drawText(c, '当前为第一幕：掰帮一家独大，先交保护费吧。', x + 14, y + 47, { size: 9.8, weight: 500, color: P.dim });
      }
      yy += allianceH + 10;
    }

    // ── 其他玩家帮派 ──
    playerGangs.forEach((g) => {
      const x = bx;
      const y = yy;
      const h = 96;
      const isMember = g.members.includes(this.playerId);
      const isLeader = g.leaderId === this.playerId;
      const hovered = false;
      fillRound(c, x, y, bw, h, 14, isMember ? 'rgba(167,139,250,0.10)' : P.panelSoft, isMember ? withAlpha(P.purple, 0.5) : 'rgba(148,163,184,0.16)', 1);
      drawIcon(c, 'flag', x + 22, y + 23, 17, g.color || P.purple);
      drawText(c, g.name, x + 36, y + 23, { size: 13.5, weight: 800, color: P.text, maxWidth: 200 });
      drawText(c, `公账 ${formatMoney(g.treasury)}`, x + bw - 12, y + 23, { size: 10, weight: 700, color: P.gold, align: 'right', numeric: true });
      drawText(c, `帮主 ${g.leaderName} · ${g.memberNames.join('、')}`, x + 14, y + 45, { size: 9.8, weight: 600, color: P.muted, maxWidth: bw - 28 });
      if (isMember) {
        drawText(c, isLeader ? '你是帮主' : '你在帮内', x + 14, y + 63, { size: 9.5, weight: 700, color: P.purple });
      }
      if (round >= 5) {
        const by2 = y + 58;
        if (isLeader) {
          const amt = g.treasury >= 10000 ? 10000 : 5000;
          panelButton(this, c, { x: x + 14, y: by2, w: 84, h: 30, label: '注资', icon: 'plus', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.35), size: 10.5, iconSize: 12, id: `gang:donate:${g.id}`, onClick: () => this.doGang('donate', { amount: 5000 }) });
          panelButton(this, c, { x: x + 104, y: by2, w: 84, h: 30, label: '拉盘', icon: 'pump', color: P.up, fill: withAlpha(P.up, 0.12), border: withAlpha(P.up, 0.35), size: 10.5, iconSize: 12, id: `gang:pump:${g.id}`, onClick: () => this._openGangStockPicker('pump', amt) });
          panelButton(this, c, { x: x + 194, y: by2, w: 84, h: 30, label: '砸盘', icon: 'dump', color: P.down, fill: withAlpha(P.down, 0.12), border: withAlpha(P.down, 0.35), size: 10.5, iconSize: 12, id: `gang:dump:${g.id}`, onClick: () => this._openGangStockPicker('dump', amt) });
          panelButton(this, c, { x: x + 284, y: by2, w: 94, h: 30, label: '邀请/挖角', icon: 'user', color: P.purple, fill: P.purpleSoft, border: withAlpha(P.purple, 0.35), size: 10.5, iconSize: 12, id: `gang:invite:${g.id}`, onClick: () => this._openGangInvitePicker() });
        } else if (isMember) {
          panelButton(this, c, { x: x + 14, y: by2, w: 100, h: 30, label: '注资 ¥5k', icon: 'plus', color: P.cyan, fill: P.cyanSoft, border: withAlpha(P.cyan, 0.35), size: 10.5, iconSize: 12, id: `gang:donate:${g.id}`, onClick: () => this.doGang('donate', { amount: 5000 }) });
          panelButton(this, c, { x: x + 120, y: by2, w: 90, h: 30, label: '退帮', icon: 'flag', color: P.danger, fill: withAlpha(P.danger, 0.1), border: withAlpha(P.danger, 0.35), size: 10.5, iconSize: 12, id: `gang:leave:${g.id}`, onClick: () => this.doGang('leave') });
        } else {
          panelButton(this, c, { x: x + 14, y: by2, w: 100, h: 30, label: '加入帮派', icon: 'user', color: P.purple, fill: P.purpleSoft, border: withAlpha(P.purple, 0.35), size: 10.5, iconSize: 12, id: `gang:join:${g.id}`, onClick: () => this.doGang('join', { gangId: g.id }) });
        }
      } else {
        drawText(c, '第 5 轮起可加入、挖角与自立门户', x + 14, y + 69, { size: 9.2, weight: 500, color: P.dim });
      }
      yy += h + 8;
    });

    // ── 自立门户 ──
    {
      const x = bx;
      const y = yy;
      if (round >= 5) {
        fillRound(c, x, y, bw, selfH, 14, P.panelSoft, 'rgba(148,163,184,0.16)', 1);
        drawIcon(c, 'flag', x + 22, y + 24, 17, P.purple);
        if (myGang && myGangRole === 'leader') {
          drawText(c, `你已创立【${myGang.name}】`, x + 36, y + 24, { size: 12.5, weight: 800, color: P.text, maxWidth: 240 });
          drawText(c, '可邀请/挖角 AI 玩家；公账可在交易期拉盘/砸盘', x + 36, y + 44, { size: 9.5, weight: 500, color: P.muted });
          panelButton(this, c, { x: x + bw - 118, y: y + 20, w: 106, h: 30, label: '邀请/挖角', icon: 'user', color: P.purple, fill: P.purpleSoft, border: withAlpha(P.purple, 0.35), size: 10.5, iconSize: 12, id: 'gang:selfInvite', onClick: () => this._openGangInvitePicker() });
        } else {
          drawText(c, '自立门户 · 一人一帮也能狙击', x + 36, y + 24, { size: 12.5, weight: 800, color: P.text });
          drawText(c, '出资 ¥5,000 创立自己的帮派；若在合帮/掰帮内，将自动退出/叛变', x + 36, y + 44, { size: 9.5, weight: 500, color: P.muted, maxWidth: bw - 150 });
          panelButton(this, c, { x: x + bw - 134, y: y + 24, w: 122, h: 36, label: '自立门户 ¥5k', icon: 'flag', color: P.purple, fill: P.purpleSoft, border: withAlpha(P.purple, 0.45), size: 11, iconSize: 14, id: 'gang:create', onClick: () => this.doGang('create') });
        }
      } else {
        fillRound(c, x, y, bw, selfH, 14, P.panelSoft, 'rgba(148,163,184,0.14)', 1);
        drawText(c, '第 5 轮起解除帮派数量限制：可叛变退帮、自立门户、挖角，甚至一人一帮。', x + 14, y + 27, { size: 9.8, weight: 500, color: P.muted, maxWidth: bw - 28 });
      }
    }

    c.restore();
    this._clipRect = null;
    // 滚动条
    if (maxScroll > 0) {
      const trackH = bh - 12;
      const thumbH = Math.max(24, ((bh - 4) / contentH) * trackH);
      const thumbY = topY + 4 + (scroll / maxScroll) * (trackH - thumbH);
      fillRound(c, bx + bw - 5, topY + 4, 3, trackH, 1.5, 'rgba(148,163,184,0.12)');
      fillRound(c, bx + bw - 5, thumbY, 3, thumbH, 1.5, withAlpha(P.gold, 0.6));
    }
  },

  // ───────────────────────── 群聊 ─────────────────────────

  _feedLayout(text, tone, kind, sender, isGroup, maxW) {
    const senderFont = font(11.5, 800);
    const bodyFont = font(12.5, 500);
    const bodyW = maxW - 14;
    const ctx = this.ctx2d;
    ctx.save();
    ctx.font = bodyFont;
    const lines = wrapText(ctx, text, bodyW, bodyFont, isGroup ? 4 : 3);
    ctx.restore();
    return { senderFont, bodyFont, lines, bodyW, h: 22 + lines.length * 18 + 10 };
  },

  _renderChatTab(c, bx, by, bw, bh) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const groups = s.groups;
    const inputReserve = 52;
    const subY = by;
    const subH = 32;
    // 子标签
    const makeSub = (id, label, active, onClick) => {
      const w = 86;
      const x = bx + 2 + (id === 'groups' ? 92 : 0);
      fillRound(c, x, subY, w, subH, 10, active ? P.goldSoft : 'transparent', active ? withAlpha(P.gold, 0.45) : 'rgba(148,163,184,0.14)', 1);
      drawText(c, label, x + w / 2, subY + subH / 2 + 0.5, { size: 11.5, weight: 800, color: active ? P.gold : P.muted, align: 'center' });
      this.hotspot(`chat:sub:${id}`, x, subY, w, subH, onClick, { layer: 'panel' });
    };
    makeSub('public', '公屏', this.chatScope === 'public', () => {
      this.chatScope = 'public';
      this.feedAuto = true;
      this.feedScroll = Infinity;
      this.syncChatInput();
    });
    makeSub('groups', `群聊 ${groups.length ? `(${groups.length})` : ''}`, this.chatScope === 'group', () => {
      this.chatScope = 'group';
      if (this.activeGroupId && !groups.some((g) => g.id === this.activeGroupId)) this.activeGroupId = null;
      this.groupAuto = true;
      this.syncChatInput();
    });
    // 拉群按钮
    const groupBtnX = bx + bw - 88;
    fillRound(c, groupBtnX, subY, 86, subH, 10, P.cyanSoft, withAlpha(P.cyan, 0.45), 1);
    drawIcon(c, 'plus', groupBtnX + 16, subY + subH / 2, 14, P.cyan);
    drawText(c, '拉群', groupBtnX + 30, subY + subH / 2 + 0.5, { size: 11.5, weight: 800, color: P.cyan });
    this.hotspot('chat:newGroup', groupBtnX, subY, 86, subH, () => {
      this.modal = { type: 'groupCreate', selected: [], secret: false };
      this.syncChatInput();
    }, { layer: 'panel' });

    const bodyTop = by + subH + 10;
    const bodyBottom = by + bh - (this.chatScope === 'public' || this.activeGroupId ? inputReserve : 6);
    const bodyH = bodyBottom - bodyTop;

    if (this.chatScope === 'public') {
      // 公屏
      const feed = s.publicFeed;
      const maxW = bw - 24;
      const layoutKey = `${feed.length}:${feed[feed.length - 1]?.id || ''}:${bw}`;
      if (this._feedKey !== layoutKey) {
        this._feedKey = layoutKey;
        this._feedItems = feed.map((f) => ({ f, ...this._feedLayout(f.text, f.tone, f.kind, f.senderName, false, maxW) }));
        this._feedTotal = this._feedItems.reduce((sum, it) => sum + it.h, 0);
      }
      const maxScroll = Math.max(0, this._feedTotal - bodyH);
      if (this.feedAuto) this.feedScroll = maxScroll;
      else this.feedScroll = clamp(Number(this.feedScroll) || 0, 0, maxScroll);
      const scroll = this.feedScroll;
      c.save();
      roundRect(c, bx, bodyTop, bw, bodyH, 12);
      c.clip();
      let yy = bodyTop - scroll;
      if (!this._feedItems?.length) {
        drawText(c, '公屏还没有人说话。', bx + bw / 2, bodyTop + 60, { size: 12, color: P.muted, align: 'center' });
        drawText(c, '发一条消息暖场，或去拉个群密谋大事。', bx + bw / 2, bodyTop + 82, { size: 10.5, color: P.dim, align: 'center' });
      }
      for (const item of this._feedItems || []) {
        if (yy + item.h < bodyTop) {
          yy += item.h;
          continue;
        }
        if (yy > bodyBottom) break;
        const f = item.f;
        let badge = '';
        let badgeCol = P.muted;
        let senderCol = P.text;
        let kindBg = 'rgba(148,163,184,0.06)';
        if (f.kind === 'boss') {
          badge = '帮主';
          badgeCol = P.gold;
          senderCol = P.gold;
          kindBg = 'rgba(245,158,11,0.08)';
        } else if (f.kind === 'chat') {
          const pl = this.playersById.get(f.senderId);
          senderCol = pl?.color || P.cyan;
          kindBg = 'rgba(148,163,184,0.05)';
        } else if (f.kind === 'news') {
          badge = '快讯';
          badgeCol = f.tone === 'danger' ? P.danger : P.cyan;
          senderCol = f.tone === 'danger' ? '#FDA4AF' : P.cyan;
        } else if (f.kind === 'leak') {
          badge = '泄露';
          badgeCol = P.danger;
          senderCol = '#FDA4AF';
          kindBg = 'rgba(244,63,94,0.08)';
        } else if (f.kind === 'group') {
          badge = '明群';
          badgeCol = P.cyan;
          senderCol = P.cyan;
        } else if (f.kind === 'trade') {
          badge = '交易';
          badgeCol = P.gold;
          senderCol = P.gold;
        } else if (f.kind === 'market') {
          badge = '盘面';
          badgeCol = P.purple;
          senderCol = P.purple;
        } else {
          badge = '系统';
          badgeCol = P.muted;
          senderCol = P.muted;
        }
        if (kindBg !== 'rgba(148,163,184,0.06)') fillRound(c, bx + 2, yy + 1, bw - 4, item.h - 4, 9, kindBg);
        let sx = bx + 10;
        if (badge) {
          const bw2 = measureText(c, badge, 9, 800) + 10;
          fillRound(c, sx, yy + 6, bw2, 16, 8, withAlpha(badgeCol, 0.14), withAlpha(badgeCol, 0.35), 1);
          drawText(c, badge, sx + bw2 / 2, yy + 14.5, { size: 9, weight: 800, color: badgeCol, align: 'center' });
          sx += bw2 + 6;
        }
        const showSender =
          f.kind === 'chat' ||
          f.kind === 'boss' ||
          (f.kind === 'system' && f.senderName && f.senderName !== '系统');
        if (showSender) {
          drawText(c, f.senderName || (f.kind === 'boss' ? '大肥鱼帮主' : '玩家'), sx, yy + 14.5, { size: 11.5, weight: 800, color: senderCol, maxWidth: maxW - (sx - bx) - 94 });
        }
        drawText(c, `R${f.round}`, bx + bw - 10, yy + 14.5, { size: 8.8, weight: 600, color: P.dim, align: 'right', numeric: true });
        item.lines.forEach((ln, i) => drawText(c, ln, bx + 10, yy + 33 + i * 18, { size: 12.5, weight: 500, color: f.kind === 'chat' ? '#EEF3FB' : '#D8E1EE' }));
        yy += item.h;
      }
      c.restore();
      // 滚动条
      if (maxScroll > 0) {
        const trackH = bodyH - 8;
        const thumbH = Math.max(24, (bodyH / this._feedTotal) * trackH);
        const thumbY = bodyTop + 4 + (scroll / maxScroll) * (trackH - thumbH);
        fillRound(c, bx + bw - 4, bodyTop + 4, 3, trackH, 1.5, 'rgba(148,163,184,0.10)');
        fillRound(c, bx + bw - 4, thumbY, 3, thumbH, 1.5, withAlpha(P.gold, 0.55));
        if (scroll >= maxScroll - 2 && !this.feedAuto) {
          // 到底提示
        }
      }
      return;
    }

    // 群聊模式
    const group = groups.find((g) => g.id === this.activeGroupId);
    if (!group) {
      // 群列表
      const maxScroll = Math.max(0, groups.length * 86 - bodyH + 9);
      this.groupScroll = clamp(Number(this.groupScroll) || 0, 0, maxScroll);
      const scroll = this.groupScroll;
      c.save();
      roundRect(c, bx, bodyTop, bw, bodyH, 12);
      c.clip();
      if (!groups.length) {
        drawIcon(c, 'group', bx + bw / 2, bodyTop + 64, 40, withAlpha(P.cyan, 0.6));
        drawText(c, '你还没有加入任何群聊', bx + bw / 2, bodyTop + 108, { size: 13, weight: 700, color: P.text, align: 'center' });
        drawText(c, '点右上角「＋ 拉群」，拉 1–9 名玩家建明群或暗群。', bx + bw / 2, bodyTop + 130, { size: 10.5, weight: 500, color: P.muted, align: 'center' });
        drawText(c, '明群公开成员名单，暗群完全静默；群聊内容都可能被随机泄露。', bx + bw / 2, bodyTop + 150, { size: 10, weight: 500, color: P.dim, align: 'center' });
      }
      groups.forEach((g, i) => {
        const gy = bodyTop + i * 86 - scroll;
        if (gy + 82 < bodyTop || gy > bodyBottom) return;
        const hovered = this.hoverId === `group:${g.id}`;
        fillRound(c, bx + 2, gy, bw - 4, 82, 13, hovered ? 'rgba(148,163,184,0.10)' : P.panelSoft, hovered ? withAlpha(g.secret ? P.purple : P.cyan, 0.5) : 'rgba(148,163,184,0.16)', 1);
        drawIcon(c, g.secret ? 'lock' : 'group', bx + 24, gy + 26, 18, g.secret ? P.purple : P.cyan);
        drawText(c, g.name, bx + 40, gy + 26, { size: 13.5, weight: 800, color: P.text, maxWidth: 210 });
        fillRound(c, bx + bw - 72, gy + 16, 58, 20, 10, g.secret ? P.purpleSoft : P.cyanSoft, withAlpha(g.secret ? P.purple : P.cyan, 0.4), 1);
        drawText(c, g.secret ? '暗群' : '明群', bx + bw - 43, gy + 26.5, { size: 9.5, weight: 800, color: g.secret ? P.purple : P.cyan, align: 'center' });
        drawText(c, `成员：${g.memberNames.join('、')}`, bx + 14, gy + 50, { size: 10, weight: 600, color: P.muted, maxWidth: bw - 28 });
        const last = g.messages[g.messages.length - 1];
        const preview = last ? `${last.senderName}：${last.text}` : '还没有消息，点进去说点什么…';
        drawText(c, preview, bx + 14, gy + 68, { size: 10, weight: 500, color: last ? '#C9D5E6' : P.dim, maxWidth: bw - 80 });
        drawText(c, `${g.messages.length} 条`, bx + bw - 14, gy + 68, { size: 9, weight: 600, color: P.dim, align: 'right' });
        this.hotspot(`group:${g.id}`, bx + 2, gy, bw - 4, 82, () => {
          this.activeGroupId = g.id;
          this.chatScope = 'group';
          this.groupAuto = true;
          this.groupScroll = Infinity;
          this.syncChatInput();
        }, { layer: 'panel' });
      });
      c.restore();
      return;
    }

    // 群聊消息视图
    const headH = 38;
    const headY = bodyTop;
    const backW = 66;
    fillRound(c, bx + 2, headY, backW, 28, 9, 'rgba(148,163,184,0.08)', 'rgba(148,163,184,0.18)', 1);
    drawIcon(c, 'chevronLeft', bx + 15, headY + 14, 12, P.muted);
    drawText(c, '群聊', bx + 26, headY + 14.5, { size: 10.5, weight: 700, color: P.muted });
    this.hotspot('group:back', bx + 2, headY, backW, 28, () => {
      this.activeGroupId = null;
      this.groupAuto = true;
      this.groupScroll = 0;
      this.syncChatInput();
    }, { layer: 'panel' });
    drawText(c, group.name, bx + 78, headY + 14, { size: 13.5, weight: 800, color: P.text, maxWidth: 170 });
    fillRound(c, bx + bw - 62, headY + 4, 58, 20, 10, group.secret ? P.purpleSoft : P.cyanSoft, withAlpha(group.secret ? P.purple : P.cyan, 0.4), 1);
    drawText(c, group.secret ? '暗群' : '明群', bx + bw - 33, headY + 14.5, { size: 9.5, weight: 800, color: group.secret ? P.purple : P.cyan, align: 'center' });
    drawText(c, `成员 ${group.memberNames.length} 人 · 发言可能被随机泄露（每 5 条 / 每轮收盘 20%）`, bx + 4, headY + 40, { size: 9.2, weight: 500, color: P.dim, maxWidth: bw - 8 });

    const msgTop = headY + 54;
    const msgBottom = bodyBottom;
    const msgH = msgBottom - msgTop;
    const msgs = group.messages;
    const maxW = bw - 28;
    const key = `${group.id}:${msgs.length}:${msgs[msgs.length - 1]?.id || ''}:${bw}`;
    if (this._groupKey !== key) {
      this._groupKey = key;
      this._groupItems = msgs.map((m) => {
        const mine = m.senderId === this.playerId;
        const pl = this.playersById.get(m.senderId);
        return { m, mine, ...this._feedLayout(m.text, 'chat', 'chat', m.senderName, true, maxW), senderColor: mine ? P.gold : pl?.color || P.cyan };
      });
      this._groupTotal = this._groupItems.reduce((sum, it) => sum + it.h, 0);
    }
    const maxScroll = Math.max(0, this._groupTotal - msgH);
    if (this.groupAuto) this.groupScroll = maxScroll;
    else this.groupScroll = clamp(Number(this.groupScroll) || 0, 0, maxScroll);
    const scroll = this.groupScroll;
    c.save();
    roundRect(c, bx, msgTop, bw, msgH, 12);
    c.clip();
    let yy = msgTop - scroll;
    if (!msgs.length) {
      drawIcon(c, 'lock', bx + bw / 2, msgTop + 80, 34, withAlpha(group.secret ? P.purple : P.cyan, 0.7));
      drawText(c, group.secret ? '暗群已建立：完全静默，公屏不会出现任何提示' : '明群已建立：成员名单已在公屏公开', bx + bw / 2, msgTop + 130, { size: 12.5, weight: 700, color: P.text, align: 'center' });
      drawText(c, '在下面输入框发言。注意：每 5 条发言或每轮收盘，有 20% 概率被内鬼截屏泄露。', bx + bw / 2, msgTop + 154, { size: 10.2, weight: 500, color: P.muted, align: 'center', maxWidth: bw - 40 });
    }
    for (const it of this._groupItems || []) {
      if (yy + it.h < msgTop) {
        yy += it.h;
        continue;
      }
      if (yy > msgBottom) break;
      if (it.mine) fillRound(c, bx + 2, yy + 1, bw - 4, it.h - 4, 9, withAlpha(P.gold, 0.07));
      drawText(c, it.m.senderName, bx + 10, yy + 14, { size: 11.5, weight: 800, color: it.senderColor, maxWidth: 200 });
      drawText(c, it.m.isBot ? 'AI' : it.mine ? '你' : '真人', bx + bw - 10, yy + 14, { size: 8.8, weight: 700, color: it.mine ? P.gold : P.dim, align: 'right' });
      it.lines.forEach((ln, i) => drawText(c, ln, bx + 10, yy + 33 + i * 18, { size: 12.5, weight: 500, color: '#EEF3FB' }));
      yy += it.h;
    }
    c.restore();
    if (maxScroll > 0) {
      const trackH = msgH - 8;
      const thumbH = Math.max(24, (msgH / this._groupTotal) * trackH);
      const thumbY = msgTop + 4 + (scroll / maxScroll) * (trackH - thumbH);
      fillRound(c, bx + bw - 4, msgTop + 4, 3, trackH, 1.5, 'rgba(148,163,184,0.10)');
      fillRound(c, bx + bw - 4, thumbY, 3, thumbH, 1.5, withAlpha(P.gold, 0.55));
    }
  },

  // ───────────────────────── 手牌 / 我的 ─────────────────────────

  _renderHandTab(c, bx, by, bw, bh) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const you = s.you;
    const b = you.breakdown;
    const ownedCards = CARD_ORDER.filter((id) => (you.cards[id] || 0) > 0);
    const posCount = you.shorts.length + you.margins.length;
    const contentH = 150 + 36 + ownedCards.length * 92 + (ownedCards.length ? 0 : 76) + 38 + Math.max(1, posCount) * 44 + (you.insiderTask || you.windfallDoubleActive || you.bailoutUsed || you.leftBoss ? 42 : 0) + 20;
    const maxScroll = Math.max(0, contentH - (bh - 6));
    this.handScroll = clamp(Number(this.handScroll) || 0, 0, maxScroll);
    const scroll = this.handScroll;
    c.save();
    roundRect(c, bx, by, bw, bh, 12);
    c.clip();
    this._clipRect = { x: bx, y: by, w: bw, h: bh };
    let yy = by + 2 - scroll;

    // 资产卡
    fillRound(c, bx, yy, bw, 150, 16, P.panelSoft, P.panelBorder, 1);
    drawText(c, '我的总净资产', bx + 14, yy + 22, { size: 12.5, weight: 800, color: P.gold });
    drawText(c, `净资产 ${formatMoney(you.totalAssets)}`, bx + bw - 14, yy + 22, { size: 11, weight: 700, color: P.text, align: 'right', numeric: true });
    drawText(c, formatMoney(you.totalAssets), bx + 14, yy + 54, { size: 26, weight: 800, color: P.text, numeric: true });
    const tags = [];
    if (you.isInsider) tags.push({ t: '掰帮帮内人', c: P.gold });
    if (you.gangName) tags.push({ t: `${you.gangRole === 'leader' ? '帮主' : '成员'} · ${you.gangName}`, c: P.cyan });
    if (you.leftBoss) tags.push({ t: '已叛变退帮', c: P.danger });
    let tgx = bx + 170;
    tags.slice(0, 2).forEach((tg) => {
      const tw = measureText(c, tg.t, 9.5, 700) + 14;
      fillRound(c, tgx, yy + 40, tw, 20, 10, withAlpha(tg.c, 0.13), withAlpha(tg.c, 0.4), 1);
      drawText(c, tg.t, tgx + tw / 2, yy + 50.5, { size: 9.5, weight: 700, color: tg.c, align: 'center' });
      tgx += tw + 5;
    });
    const cells = [
      ['现金', formatMoney(b.cash)],
      ['股票市值', formatMoney(b.stocks + b.marginValue)],
      ['帮派权益', formatMoney(b.gangEquity)],
      ['融资负债', b.marginDebt > 0 ? `-${formatMoney(b.marginDebt)}` : '¥0'],
      ['融券权益', formatMoney(b.shortEquity || 0)],
      ['融券负债', (b.shortLiability || 0) > 0 ? `-${formatMoney(b.shortLiability)}` : '¥0'],
    ];
    cells.forEach(([k, v], i) => {
      const cx2 = bx + 14 + (i % 2) * 206;
      const cy2 = yy + 82 + Math.floor(i / 2) * 17;
      drawText(c, k, cx2, cy2, { size: 10, weight: 500, color: P.muted });
      drawText(c, v, cx2 + 186, cy2, { size: 10.5, weight: 700, color: (i === 3 && b.marginDebt > 0) || i === 5 ? P.up : P.text, align: 'right', numeric: true });
    });
    yy += 158;

    // 策略卡包
    drawText(c, '策略卡包', bx + 2, yy + 14, { size: 12.5, weight: 800, color: P.text });
    drawText(c, '黑市购入 · 后三名补贴获得', bx + bw - 2, yy + 14, { size: 9.5, weight: 500, color: P.dim, align: 'right' });
    yy += 28;
    if (!ownedCards.length) {
      fillRound(c, bx, yy, bw, 68, 13, P.panelSoft, 'rgba(148,163,184,0.14)', 1);
      drawIcon(c, 'card', bx + 30, yy + 34, 24, P.dim);
      drawText(c, '暂时没有策略卡', bx + 52, yy + 26, { size: 11.5, weight: 700, color: P.muted });
      drawText(c, '踩中黑市格可购入保护费豁免令、黑市情报；每轮后三名也有机会获得卡牌。', bx + 52, yy + 45, { size: 9.5, weight: 500, color: P.dim, maxWidth: bw - 68 });
      yy += 76;
    } else {
      ownedCards.forEach((id) => {
        const card = CARDS[id];
        const col = CARD_COLORS[id] || P.gold;
        const h = 84;
        fillRound(c, bx, yy, bw, h, 13, P.panelSoft, 'rgba(148,163,184,0.16)', 1);
        fillRound(c, bx + 10, yy + 12, 46, 46, 11, withAlpha(col, 0.13), withAlpha(col, 0.4), 1);
        drawIcon(c, card.icon, bx + 33, yy + 35, 26, col);
        drawText(c, card.name, bx + 66, yy + 24, { size: 12.5, weight: 800, color: P.text });
        drawText(c, `×${you.cards[id]}`, bx + bw - 14, yy + 24, { size: 12, weight: 800, color: col, align: 'right', numeric: true });
        const descLines = wrapText(c, card.desc, bw - 80, font(9.6, 500), 2);
        descLines.forEach((ln, i) => drawText(c, ln, bx + 66, yy + 42 + i * 14.5, { size: 9.6, weight: 500, color: P.muted }));
        if (id === 'snipe') {
          const dis = !you.canTrade;
          panelButton(this, c, { x: bx + bw - 112, y: yy + 54, w: 98, h: 24, label: '狙击当前榜一', icon: 'snipe', color: P.gold, fill: P.goldSoft, border: withAlpha(P.gold, 0.4), size: 9.5, iconSize: 11, id: 'hand:useSnipe', disabled: dis, reason: '策略卡只能在集中交易阶段使用', onClick: () => this.doCard('snipe') });
        } else {
          drawText(c, '自动生效', bx + bw - 14, yy + 64, { size: 9.5, weight: 700, color: P.down, align: 'right' });
        }
        yy += h + 8;
      });
    }

    // 持仓状态
    yy += 6;
    drawText(c, '仓位与状态', bx + 2, yy + 14, { size: 12.5, weight: 800, color: P.text });
    yy += 28;
    if (!posCount) {
      drawText(c, '暂无融资 / 融券仓位', bx + 4, yy + 12, { size: 10.2, weight: 500, color: P.dim });
      yy += 34;
    } else {
      you.margins.forEach((m) => {
        fillRound(c, bx, yy, bw, 38, 10, 'rgba(34,211,238,0.07)', 'rgba(34,211,238,0.2)', 1);
        drawIcon(c, 'swap', bx + 20, yy + 19, 15, P.cyan);
        drawText(c, `融资 ${m.name} ${m.shares} 股 · 入场 ¥${m.entry.toFixed(2)} · 强平线 ¥${(m.entry * 0.8).toFixed(2)}`, bx + 34, yy + 13, { size: 9.8, weight: 700, color: P.cyan, maxWidth: bw - 50 });
        drawText(c, `负债 ${formatMoney(m.loan)} · 当前权益 ${formatMoney(m.equity)}`, bx + 34, yy + 28, { size: 9.2, weight: 500, color: P.muted });
        yy += 44;
      });
      you.shorts.forEach((sh) => {
        fillRound(c, bx, yy, bw, 38, 10, 'rgba(244,63,94,0.07)', 'rgba(244,63,94,0.2)', 1);
        drawIcon(c, 'short', bx + 20, yy + 19, 15, P.danger);
        drawText(c, `融券 ${sh.name} ${sh.shares} 股 @ ¥${sh.entry.toFixed(2)} · 担保比 ${(sh.marginRatio * 100).toFixed(0)}%`, bx + 34, yy + 13, { size: 9.8, weight: 700, color: P.danger, maxWidth: bw - 50 });
        drawText(c, `现价 ¥${sh.price.toFixed(2)} · 担保 ¥${formatMoney(sh.collateral)} · 浮盈亏 ${formatSignedInt(sh.equity - (sh.margin || 0))}`, bx + 34, yy + 28, { size: 9.2, weight: 500, color: P.muted });
        yy += 44;
      });
    }
    yy += 8;
    const statuses = [];
    if (you.isInsider) statuses.push({ t: you.insiderTask?.waived ? `护盘任务：目标【${you.insiderTask?.targetName || '—'}】已退市/不可交易 · 自动豁免` : `护盘任务：净买入【${you.insiderTask?.targetName || '—'}】${you.insiderTask?.netBuy || 0}/${you.insiderTask?.minShares || 100} 股`, c: you.insiderTask?.compliant ? P.down : P.gold });
    if (you.windfallDoubleActive) statuses.push({ t: `风口翻倍生效至第 ${you.windfallDoubleUntil} 轮`, c: P.gold });
    if (you.bailoutUsed) statuses.push({ t: '已触发天台逆袭（首次兜底已用）', c: P.muted });
    if (you.leftBoss) statuses.push({ t: '已叛变退出掰帮', c: P.danger });
    statuses.forEach((st) => {
      fillRound(c, bx, yy, bw, 32, 10, withAlpha(st.c, 0.08), withAlpha(st.c, 0.26), 1);
      drawText(c, st.t, bx + 12, yy + 16.5, { size: 10.2, weight: 600, color: st.c, maxWidth: bw - 24 });
      yy += 38;
    });
    c.restore();
    this._clipRect = null;
    if (maxScroll > 0) {
      const trackH = bh - 10;
      const thumbH = Math.max(24, (bh / contentH) * trackH);
      const thumbY = by + 4 + (scroll / maxScroll) * (trackH - thumbH);
      fillRound(c, bx + bw - 5, by + 4, 3, trackH, 1.5, 'rgba(148,163,184,0.10)');
      fillRound(c, bx + bw - 5, thumbY, 3, thumbH, 1.5, withAlpha(P.gold, 0.55));
    }
  },
};

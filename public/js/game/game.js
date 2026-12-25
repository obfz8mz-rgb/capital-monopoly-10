import {
  GAME,
  PHASE_META,
  ACTS,
  actForRound,
  BOARD_CELLS,
  BOARD_CELL_BY_POS,
  BLACK_MARKET,
  CARDS,
} from '/shared/config.js';
import {
  BOARD,
  PANEL,
  ACTION_BAR,
  LEFT_PANEL,
  TAG_POS,
  TICKER,
  BUBBLE,
  cellRect,
  cellCenter,
  tokenPos,
  tokenSlot,
  clamp,
  lerp,
  easeInOutCubic,
  inRect,
} from './geometry.js';
import {
  drawBoardStatic,
  drawToken,
  drawCellHighlight,
  loadThemeArt,
  getThemeArt,
  boardSignature,
  renderBoardLayer,
  computeCellHit,
} from './board.js';
import {
  drawText,
  fillRound,
  roundRect,
  withAlpha,
  font,
  formatMoney,
  formatPct,
  formatSignedInt,
  drawPill,
  drawArc,
  drawDie,
  measureText,
  wrapText,
  drawWrapped,
  toneColor,
  toneBg,
  FONT_CN,
  FONT_NUM,
} from './draw.js';
import { drawIcon } from './icons.js';
import { loadImage, getImage, drawAvatar, avatarSrc, preloadPlayerAvatars } from '../assets.js';
import { panelRenderers } from './panels.js';
import { overlayRenderers } from './overlays.js';
import { fetchArchiveSummary } from '../net.js';
import { currentTheme, onThemeChange, cycleTheme } from '../theme.js';

const TOTAL_PLAYERS = 10;
const PHASE_COLOR = { opening: '#FBBF24', rolling: '#22D3EE', trading: '#FBBF24', closing: '#A78BFA', finished: '#FBBF24' };

export class GameView {
  constructor(ctx) {
    this.ctx = ctx;
    this.canvas = ctx.canvas;
    this.frame = ctx.frame;
    this.chatWrap = ctx.chatWrap;
    this.chatInput = ctx.chatInput;
    this.chatSend = ctx.chatSend;
    this.net = ctx.net;
    this.sound = ctx.sound;
    this.theme = currentTheme();
    this.themeArt = getThemeArt(this.theme);
    this.running = false;
    this.playerId = null;
    this.roomCode = null;
    this.state = null;
    this.stateReceivedAt = 0;
    this.intro = true;

    this.canvas.width = 3840;
    this.canvas.height = 2160;
    this.scale = 2;
    this.ctx2d = this.canvas.getContext('2d', { alpha: false });
    this.layer = document.createElement('canvas');
    this.layer.width = this.canvas.width;
    this.layer.height = this.canvas.height;
    this.layerCtx = this.layer.getContext('2d');
    this.boardSig = '';
    this._lastBoardSig = '';

    this.playersById = new Map();
    this.companiesById = new Map();
    this.stockSelectedId = null;
    this.qtyPreset = 1000;
    this.panelOpen = false;
    this.activeTab = 'stocks';
    this.stockScroll = 0;
    this.feedScroll = 0;
    this.feedAuto = true;
    this.groupScroll = 0;
    this.groupAuto = true;
    this.gangScroll = 0;
    this.handScroll = 0;

    this.chatScope = 'public';
    this.activeGroupId = null;
    this.lastGroupIds = [];
    this.lastFeedLen = 0;

    this.mouse = { x: 960, y: 540, inside: false };
    this.hotspots = [];
    this.hoverId = null;
    this.cursor = 'default';
    this._clipRect = null;

    this.modal = null;
    this.highlightQueue = [];
    this.activeHighlight = null;
    this.highlightStartedAt = 0;
    this.seenHighlightIds = new Set();
    this.seenNoticeIds = new Set();
    this.toasts = [];
    this.toastSeq = 0;

    this.seenDiceSeq = null;
    this.diceAnim = null;
    this.ripples = [];
    this.lastPhase = null;
    this.lastRound = null;
    this.finalReady = false;
    this.finalShownAt = 0;
    this.winPlayed = false;

    this.leakShownAt = 0;
    this.leakShownId = null;
    this.leakAutoSent = new Set();
    this._pendingDecisionId = null;
    this.pickerScroll = 0;

    this.tickerLoop = 0;
    this.tickerSig = '';

    this._bound = {
      loop: this.loop.bind(this),
      pointermove: this.onPointerMove.bind(this),
      pointerdown: this.onPointerDown.bind(this),
      pointerleave: this.onPointerLeave.bind(this),
      wheel: this.onWheel.bind(this),
      keydown: this.onKeyDown.bind(this),
      chatKeydown: this.onChatKeydown.bind(this),
      chatSendClick: this.onChatSendClick.bind(this),
    };
    this._themeUnsub = null;
    this._attached = false;
    this.t = 0;
    this.lastFrame = 0;
  }

  // ───────────────────────── 生命周期 ─────────────────────────

  enter({ playerId, roomCode }) {
    this.playerId = playerId;
    this.roomCode = roomCode;
    this.resetRuntime();
    this.theme = currentTheme();
    this.themeArt = getThemeArt(this.theme);
    loadThemeArt(this.theme).then((art) => {
      this.themeArt = art;
      this.boardSig = '';
    });
    if (this._themeUnsub) this._themeUnsub();
    this._themeUnsub = onThemeChange((theme) => {
      this.theme = theme;
      this.themeArt = getThemeArt(theme);
      this.boardSig = '';
      loadThemeArt(theme).then((art) => {
        this.themeArt = art;
        this.boardSig = '';
      });
      this.pushToast(`地图主题：${theme.name}`, 'info');
    });
    if (!this._attached) {
      this.canvas.addEventListener('pointermove', this._bound.pointermove);
      this.canvas.addEventListener('pointerdown', this._bound.pointerdown);
      this.canvas.addEventListener('pointerleave', this._bound.pointerleave);
      this.canvas.addEventListener('wheel', this._bound.wheel, { passive: false });
      window.addEventListener('keydown', this._bound.keydown);
      this.chatInput.addEventListener('keydown', this._bound.chatKeydown);
      this.chatSend.addEventListener('click', this._bound.chatSendClick);
      this._attached = true;
    }
    this.running = true;
    this.lastFrame = 0;
    this.raf = requestAnimationFrame(this._bound.loop);
    this.syncChatInput();
  }

  leave() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    if (this._attached) {
      this.canvas.removeEventListener('pointermove', this._bound.pointermove);
      this.canvas.removeEventListener('pointerdown', this._bound.pointerdown);
      this.canvas.removeEventListener('pointerleave', this._bound.pointerleave);
      this.canvas.removeEventListener('wheel', this._bound.wheel);
      window.removeEventListener('keydown', this._bound.keydown);
      this.chatInput.removeEventListener('keydown', this._bound.chatKeydown);
      this.chatSend.removeEventListener('click', this._bound.chatSendClick);
      this._attached = false;
    }
    if (this._themeUnsub) {
      this._themeUnsub();
      this._themeUnsub = null;
    }
    this.chatWrap?.classList.add('hidden');
    this.state = null;
  }

  resetRuntime() {
    this.state = null;
    this.stateReceivedAt = 0;
    this.intro = true;
    this.playersById.clear();
    this.companiesById.clear();
    this.stockSelectedId = null;
    this.qtyPreset = 1000;
    this.panelOpen = false;
    this.activeTab = 'stocks';
    this.stockScroll = 0;
    this.feedScroll = 0;
    this.feedAuto = true;
    this.groupScroll = 0;
    this.groupAuto = true;
    this.gangScroll = 0;
    this.handScroll = 0;
    this.chatScope = 'public';
    this.activeGroupId = null;
    this.lastFeedLen = 0;
    this.hotspots = [];
    this.hoverId = null;
    this._clipRect = null;
    this.modal = null;
    this.highlightQueue = [];
    this.activeHighlight = null;
    this.highlightStartedAt = 0;
    this.seenHighlightIds = new Set();
    this.seenNoticeIds = new Set();
    this.toasts = [];
    this.seenDiceSeq = null;
    this.diceAnim = null;
    this.ripples = [];
    this.lastPhase = null;
    this.lastRound = null;
    this.finalReady = false;
    this.finalShownAt = 0;
    this.winPlayed = false;
    this.leakShownAt = 0;
    this.leakShownId = null;
    this.leakAutoSent = new Set();
    this._pendingDecisionId = null;
    this.pickerScroll = 0;
    this.boardSig = '';
    this._lastBoardSig = '';
    this.tickerLoop = 0;
    this.tickerSig = '';
    this.lastGroupIds = [];
  }

  // ───────────────────────── 状态更新 ─────────────────────────

  setState(view) {
    if (!view) return;
    const now = Date.now();
    const prev = this.state;
    const prevPhase = this.lastPhase;
    const prevRound = this.lastRound;
    this.state = view;
    this.stateReceivedAt = now;
    if (!this.playerId) this.playerId = view.you.id;
    this.roomCode = view.roomCode || this.roomCode;
    if (view.you?.id) this.playerId = view.you.id;
    this.playersById = new Map(view.players.map((p) => [p.id, p]));
    this.companiesById = new Map(view.companies.map((c) => [c.id, c]));
    // 预加载真人自上传头像（AI 使用内置角色图）；最终榜单中的自定义头像也一并预热
    preloadPlayerAvatars(view.players);
    if (view.you?.avatarUrl) loadImage(view.you.avatarUrl);
    if (view.final?.rankings) preloadPlayerAvatars(view.final.rankings);

    // 默认选中的股票
    if (!this.stockSelectedId || !this.companiesById.has(this.stockSelectedId)) {
      const first = view.companies.find((c) => !c.delisted) || view.companies[0];
      this.stockSelectedId = first?.id || null;
    }
    // 若当前群聊失效
    if (this.activeGroupId && !view.groups.some((g) => g.id === this.activeGroupId)) {
      this.activeGroupId = null;
    }

    // 首次进入默认面板
    if (this.intro) {
      this.intro = false;
      this.panelOpen = view.phase === 'trading';
      if (view.phase === 'finished') this.panelOpen = false;
      this.lastFeedLen = view.publicFeed.length;
      this.markExistingNotices(view, now);
    } else {
      this.diffNotices(view, now);
    }

    // 阶段变化
    if (prevPhase !== view.phase) {
      if (view.phase === 'trading' && prevPhase !== 'trading') {
        this.panelOpen = true;
        this.activeTab = this.activeTab || 'stocks';
      } else if ((view.phase === 'opening' || view.phase === 'closing') && prevPhase && prevPhase !== view.phase) {
        this.panelOpen = false;
        this.modal = null;
      } else if (view.phase === 'rolling' && prevPhase !== 'rolling') {
        // 保留用户手动展开的面板
      }
      if (view.phase === 'finished') {
        this.panelOpen = false;
        this.finalReady = true;
        this.finalShownAt = performance.now();
        if (!this.winPlayed) {
          this.winPlayed = true;
          this.sound.play('win');
        }
      }
      if (view.phase === 'opening' && prevRound != null && view.round !== prevRound) {
        this.ripples = [];
      }
    }
    if (view.status === 'finished') {
      this.finalReady = true;
    }

    // 新掷骰结果 → 触发同步跳棋动画
    const ld = view.lastDice;
    if (ld && ld.seq !== this.seenDiceSeq) {
      const fresh = view.serverNow - ld.at < 4200;
      const should = view.phase === 'trading' && fresh && (prevPhase === 'rolling' || (this.intro && false) || !!prev);
      if (should) {
        this.startDiceAnimation(ld);
      } else {
        this.seenDiceSeq = ld.seq;
      }
    }

    // 群聊/公屏自动滚动
    if (view.publicFeed.length > this.lastFeedLen) {
      if (this.feedAuto) this.feedScroll = Infinity;
      this.lastFeedLen = view.publicFeed.length;
      if (this.activeTab === 'chat') this.sound.play('chat');
    }
    const groupIds = view.groups.map((g) => g.id + ':' + g.messages.length).join('|');
    if (groupIds !== this.lastGroupIds.join('|')) {
      const prevSig = this.lastGroupIds.join('|');
      this.lastGroupIds = groupIds.split('|').filter(Boolean);
      if (prevSig && this.groupAuto) this.groupScroll = Infinity;
    }

    // 若终局且高亮未显示，保证最终界面可见
    this.lastPhase = view.phase;
    this.lastRound = view.round;
    this.syncChatInput();
  }

  markExistingNotices(view, now) {
    const list = view.you.notices || [];
    for (const n of list) {
      const recent = view.serverNow - n.at <= 6000;
      if (!recent) this.seenNoticeIds.add(n.id);
    }
    this.diffNotices(view, now);
  }

  diffNotices(view, now) {
    for (const n of view.you.notices || []) {
      if (this.seenNoticeIds.has(n.id)) continue;
      this.seenNoticeIds.add(n.id);
      if (n.tone === 'insider') continue; // 护盘任务已在电子大屏与帮派面板常驻展示，避免重复遮挡
      this.pushToast(n.text, n.tone || 'info');
    }
  }

  receiveEvents(events = []) {
    if (!this.state || this.state.status === 'finished' && !this.state.final) {
      // 仍接收
    }
    for (const evt of events) {
      if (!evt || !evt.id || this.seenHighlightIds.has(evt.id)) continue;
      this.seenHighlightIds.add(evt.id);
      this.highlightQueue.push(evt);
    }
    this.highlightQueue.sort((a, b) => (a.at || 0) - (b.at || 0));
  }

  startDiceAnimation(ld) {
    this.seenDiceSeq = ld.seq;
    this.ripples = [];
    const moves = {};
    for (const m of ld.moves || []) {
      moves[m.playerId] = { ...m, lastHop: 0, totalSteps: m.steps };
    }
    this.diceAnim = {
      seq: ld.seq,
      round: ld.round,
      moves,
      startPerf: performance.now(),
      stepMs: 220,
      maxSteps: Math.max(1, ...(ld.moves || []).map((m) => m.steps)),
      done: false,
    };
    this.sound.play('dice');
  }

  serverNow() {
    if (!this.state) return Date.now();
    return this.state.serverNow + (Date.now() - this.stateReceivedAt);
  }

  activeDecision() {
    const d = this.state?.you?.decisions?.[0] || null;
    if (d && this._pendingDecisionId === d.id) return null;
    if (this._pendingDecisionId && !this.state?.you?.decisions?.some((x) => x.id === this._pendingDecisionId)) {
      this._pendingDecisionId = null;
    }
    return d;
  }

  activeLeak() {
    return this.state?.you?.leaks?.[0] || null;
  }

  currentModal() {
    if (this.modal) return this.modal;
    if (this.activeHighlight || this.diceAnim) return null;
    const d = this.activeDecision();
    if (d) return { type: 'decision', decision: d };
    return null;
  }

  activeLayers() {
    if (this.activeHighlight) return ['top'];
    const modal = this.currentModal();
    if (modal) return ['modal', 'top'];
    if (this.finalReady) return ['final', 'top'];
    return ['base', 'panel', 'leak', 'top'];
  }

  pushToast(text, tone = 'info', duration = 3600) {
    if (!text) return;
    const item = { id: `t_${++this.toastSeq}`, text: String(text), tone, until: performance.now() + duration };
    this.toasts.push(item);
    if (this.toasts.length > 5) this.toasts.shift();
    const map = { danger: 'alarm', warning: 'expense', expense: 'expense', income: 'coin', gold: 'coin', card: 'card', leak: 'leak', error: 'error', insider: 'card', deal: 'coin', opportunity: 'card' };
    if (map[tone]) this.sound.play(map[tone]);
  }

  // ───────────────────────── 输入 ─────────────────────────

  toLogical(ev) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - r.left) / Math.max(1, r.width)) * 1920,
      y: ((ev.clientY - r.top) / Math.max(1, r.height)) * 1080,
    };
  }

  hotspot(id, x, y, w, h, onClick, opts = {}) {
    if (this._clipRect && opts.layer === 'panel') {
      const cr = this._clipRect;
      const ix = Math.max(x, cr.x);
      const iy = Math.max(y, cr.y);
      const ix2 = Math.min(x + w, cr.x + cr.w);
      const iy2 = Math.min(y + h, cr.y + cr.h);
      if (ix2 - ix < w * 0.5 || iy2 - iy < h * 0.5) return;
      x = ix;
      y = iy;
      w = ix2 - ix;
      h = iy2 - iy;
    }
    this.hotspots.push({ id, x, y, w, h, onClick, layer: 'base', ...opts });
  }

  findHotspot(x, y) {
    const layers = this.activeLayers();
    for (let i = this.hotspots.length - 1; i >= 0; i--) {
      const h = this.hotspots[i];
      if (!layers.includes(h.layer)) continue;
      if (h.enabled === false || h.disabled) continue;
      if (inRect(x, y, h)) return h;
    }
    return null;
  }

  onPointerMove(ev) {
    if (!this.running) return;
    const { x, y } = this.toLogical(ev);
    this.mouse.x = x;
    this.mouse.y = y;
    this.mouse.inside = true;
    // 悬停时即时重算（避免等待下一帧）
    const hit = this.activeHighlight ? { id: 'highlight' } : this.findHotspot(x, y);
    const nextId = hit?.id || null;
    if (nextId !== this.hoverId) {
      this.hoverId = nextId;
      this.canvas.style.cursor = hit ? 'pointer' : 'default';
    }
  }

  onPointerLeave() {
    this.mouse.inside = false;
    this.hoverId = null;
    this.canvas.style.cursor = 'default';
  }

  onPointerDown(ev) {
    if (!this.running || ev.button !== 0) return;
    const { x, y } = this.toLogical(ev);
    this.mouse.x = x;
    this.mouse.y = y;
    if (this.activeHighlight) {
      this.dismissHighlight();
      return;
    }
    const hit = this.findHotspot(x, y);
    if (hit) {
      ev.preventDefault();
      if (!hit.silent) this.sound.play('click');
      try {
        hit.onClick?.(hit, ev);
      } catch (err) {
        console.error(err);
        this.pushToast(err.message || '操作失败', 'error');
      }
    }
  }

  onWheel(ev) {
    if (!this.running || !this.state) return;
    const { x, y } = this.toLogical(ev);
    if (this.currentModal()?.type === 'picker') {
      ev.preventDefault();
      this.pickerScroll = clamp((Number(this.pickerScroll) || 0) + ev.deltaY * 0.6, 0, 99999);
      return;
    }
    if (!this.panelOpen || !inRect(x, y, PANEL)) return;
    if (this.currentModal() || this.activeHighlight) return;
    ev.preventDefault();
    const dy = ev.deltaY;
    if (this.activeTab === 'stocks') {
      this.stockScroll = clamp(this.stockScroll + dy * 0.6, 0, 9999);
    } else if (this.activeTab === 'gangs') {
      this.gangScroll = clamp(this.gangScroll + dy * 0.6, 0, 9999);
    } else if (this.activeTab === 'chat') {
      if (this.chatScope === 'public') {
        const base = this.feedAuto ? Math.max(0, (this._feedTotal || 0) - 830) : Number.isFinite(this.feedScroll) ? this.feedScroll : 0;
        this.feedAuto = false;
        this.feedScroll = clamp(base + dy * 0.6, 0, 99999);
      } else if (this.activeGroupId) {
        const base = this.groupAuto ? Math.max(0, (this._groupTotal || 0) - 680) : Number.isFinite(this.groupScroll) ? this.groupScroll : 0;
        this.groupAuto = false;
        this.groupScroll = clamp(base + dy * 0.6, 0, 99999);
      } else {
        this.groupScroll = clamp(this.groupScroll + dy * 0.6, 0, 9999);
      }
    } else if (this.activeTab === 'hand') {
      this.handScroll = clamp(this.handScroll + dy * 0.6, 0, 9999);
    }
  }

  onKeyDown(ev) {
    if (!this.running) return;
    if (document.querySelector('#carousel:not(.hidden), #char-modal:not(.hidden), #join-modal:not(.hidden)')) return;
    const target = ev.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (ev.key === 'Escape') {
      if (this.modal) {
        this.modal = null;
        this.syncChatInput();
      } else if (this.activeHighlight) {
        this.dismissHighlight();
      } else if (this.panelOpen && !this.finalReady) {
        this.panelOpen = false;
        this.syncChatInput();
      } else if (!this.finalReady) {
        this.modal = { type: 'system' };
        this.syncChatInput();
      }
      return;
    }
    if (this.finalReady) return;
    if (ev.key === 't' || ev.key === 'T') {
      const next = cycleTheme();
      this.pushToast(`地图主题：${next.name}`, 'info');
      return;
    }
    if (ev.key === 'm' || ev.key === 'M') {
      const on = this.sound.toggle();
      this.ctx.onSoundChange?.(on);
      this.pushToast(`音效已${on ? '开启' : '关闭'}`, 'info');
      return;
    }
    if ((ev.key === ' ' || ev.key === 'Enter') && this.state?.phase === 'rolling' && !this.currentModal() && !this.activeHighlight) {
      const me = this.state.players.find((p) => p.id === this.playerId);
      const rolled = this.state.rolls?.some((r) => r.playerId === this.playerId);
      if (!rolled) {
        ev.preventDefault();
        this.doRoll();
      }
    }
  }

  onChatKeydown(ev) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      this.sendChat();
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      this.chatInput.blur();
    }
    ev.stopPropagation();
  }

  onChatSendClick() {
    this.sendChat();
  }

  syncChatInput() {
    if (!this.chatWrap) return;
    const visible =
      this.running &&
      this.state &&
      this.state.status === 'playing' &&
      this.panelOpen &&
      this.activeTab === 'chat' &&
      !this.currentModal() &&
      !this.activeHighlight &&
      !this.finalReady &&
      (this.chatScope === 'public' || !!this.activeGroupId);
    this.chatWrap.classList.toggle('hidden', !visible);
    if (visible) {
      if (this.chatScope === 'public') {
        this.chatInput.placeholder = '在公屏发言…';
      } else if (this.activeGroupId) {
        const g = this.state.groups.find((x) => x.id === this.activeGroupId);
        this.chatInput.placeholder = g ? `在【${g.name}】里密谋…` : '在群聊里发言…';
      } else {
        this.chatInput.placeholder = '选择群聊后发言…';
      }
    } else if (document.activeElement === this.chatInput) {
      this.chatInput.blur();
    }
  }

  sendChat() {
    const text = this.chatInput.value.trim();
    if (!text) return;
    if (this.chatScope === 'group' && !this.activeGroupId) {
      this.pushToast('请先选择一个群聊', 'warning');
      return;
    }
    const payload = this.chatScope === 'group' ? { scope: 'group', groupId: this.activeGroupId, text } : { scope: 'public', text };
    this.net.emit('game:chat', payload);
    this.chatInput.value = '';
    this.sound.play('chat');
    this.groupAuto = true;
    this.feedAuto = true;
    if (this.chatScope === 'public') this.feedScroll = Infinity;
    else this.groupScroll = Infinity;
  }

  // ───────────────────────── 动作 ─────────────────────────

  doRoll() {
    this.sound.play('dice');
    this.net.emit('game:roll', {});
  }

  doDecision(decisionId, accept) {
    this._pendingDecisionId = decisionId;
    this.net.emit('game:decision', { decisionId, accept });
    this.sound.play(accept ? 'coin' : 'click');
    setTimeout(() => {
      if (this._pendingDecisionId === decisionId && !this.state?.you?.decisions?.some((x) => x.id === decisionId)) this._pendingDecisionId = null;
    }, 1500);
  }

  doTrade(side, stockId, qty) {
    this.net.emit('game:trade', { side, stockId, qty });
    this.sound.play('click');
  }

  doCard(card, stockId) {
    this.net.emit('game:card', { card, stockId });
    this.sound.play('card');
  }

  doGang(action, payload = {}) {
    this.net.emit('game:gang', { action, ...payload });
    this.sound.play('click');
  }

  doLeak(leakId, action) {
    this.net.emit('game:leak:resolve', { leakId, action });
    this.sound.play(action === 'expose' ? 'leak' : 'click');
  }

  async doCreateGroup(memberIds, secret) {
    try {
      const ack = await this.net.emitAck('game:group:create', { memberIds, secret });
      this.modal = null;
      this.panelOpen = true;
      this.activeTab = 'chat';
      this.chatScope = 'group';
      this.activeGroupId = ack.group?.id || null;
      this.groupAuto = true;
      this.groupScroll = Infinity;
      this.modal = null;
      this.syncChatInput();
      this.pushToast(`已建立${secret ? '暗群' : '明群'}【${ack.group?.name || ''}】`, secret ? 'purple' : 'cyan');
    } catch (err) {
      this.pushToast(err.message || '创建群聊失败', 'error');
    }
  }

  async downloadArchive(file = 'highlights_markers.csv') {
    try {
      if (!this.state?.roomCode) throw new Error('房间信息缺失');
      const arch = await fetchArchiveSummary(this.state.roomCode);
      const url = `/api/rooms/${encodeURIComponent(this.state.roomCode)}/archive/${encodeURIComponent(arch.gameId)}/${file}`;
      window.open(url, '_blank');
      this.pushToast(`正在打开 ${file}`, 'info');
    } catch (err) {
      this.pushToast(err.message || '归档暂不可用（对局结束后生成）', 'warning');
    }
  }

  async requestRematch() {
    try {
      await this.net.emitAck('room:rematch', {});
      this.ctx.onRematch?.();
    } catch (err) {
      this.pushToast(err.message || '无法重开', 'error');
    }
  }

  // ───────────────────────── 高亮动画 ─────────────────────────

  dismissHighlight() {
    if (!this.activeHighlight) return;
    this.activeHighlight = null;
    this.highlightStartedAt = 0;
    this.sound.play('click');
    this.startNextHighlightIfIdle();
    this.syncChatInput();
  }

  startNextHighlightIfIdle() {
    if (this.activeHighlight || this.diceAnim) return;
    if (!this.highlightQueue.length) {
      this.syncChatInput();
      return;
    }
    const evt = this.highlightQueue.shift();
    this.activeHighlight = evt;
    this.highlightStartedAt = performance.now();
    const sounds = {
      bubble: 'boom',
      'cnpc-list': 'bell',
      'cnpc-drop': 'alarm',
      swan: 'alarm',
      'leak-expose': 'leak',
      alliance: 'bell',
      'gang-chaos': 'flag',
      'gang-create': 'card',
      comeback: 'coin',
      subsidy: 'coin',
      final: 'win',
    };
    this.sound.play(sounds[evt.kind] || 'bell');
    this.syncChatInput();
    if (document.activeElement === this.chatInput) this.chatInput.blur();
  }

  // ───────────────────────── 主循环 ─────────────────────────

  loop(ts) {
    if (!this.running) return;
    const interval = 1000 / 30;
    if (ts - this.lastFrame >= interval - 1) {
      const dt = Math.min(0.1, (ts - (this.lastFrame || ts)) / 1000);
      this.lastFrame = ts;
      this.t = ts / 1000;
      this.updateAnimation(ts, dt);
      try {
        this.render(ts);
      } catch (err) {
        console.error('render error', err);
        this.renderFatal(err);
      }
      // 回放 UI 遥测：每秒上报当前页签/选中股票/面板/主题/视口（不带任何对局指令）
      if (!this._replayMode && this._attached && this.state && this.net && ts - (this._lastUiBeat || 0) > 1200) {
        this._lastUiBeat = ts;
        try {
          this.net.emit('client:ui', {
            tab: this.activeTab || 'stocks',
            selected: this.stockSelectedId || null,
            panelOpen: !!this.panelOpen,
            modal: this.modal?.type || null,
            highlight: !!this.activeHighlight,
            theme: this.theme?.id || this.theme?.name || null,
            width: window.innerWidth,
            height: window.innerHeight,
            dpr: window.devicePixelRatio || 1,
          });
        } catch { /* ignore telemetry errors */ }
      }
    }
    this.raf = requestAnimationFrame(this._bound.loop);
  }

  renderFatal(err) {
    const c = this.ctx2d;
    c.save();
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    c.fillStyle = '#07101F';
    c.fillRect(0, 0, 1920, 1080);
    drawText(c, '牌桌渲染出现异常，请刷新页面重连', 960, 520, { size: 30, weight: 700, align: 'center', color: '#F8FAFC' });
    drawText(c, String(err?.message || err), 960, 566, { size: 16, weight: 500, align: 'center', color: '#94A3B8', maxWidth: 1400 });
    c.restore();
  }

  updateAnimation(ts, dt) {
    const now = performance.now();
    // Toast 过期
    this.toasts = this.toasts.filter((t) => t.until > now);
    // 落格波纹
    this.ripples = this.ripples.filter((r) => now - r.start < 520);
    // 掷骰动画进度 & 波纹
    if (this.diceAnim) {
      const elapsed = now - this.diceAnim.startPerf;
      for (const m of Object.values(this.diceAnim.moves)) {
        const hop = Math.min(m.totalSteps, Math.floor(elapsed / this.diceAnim.stepMs));
        while (m.lastHop < hop) {
          m.lastHop += 1;
          const pos = (m.from + m.lastHop) % 28;
          const c = cellCenter(pos);
          this.ripples.push({ x: c.x, y: c.y, start: now, color: this.theme.palette.gold });
          if (m.playerId === this.playerId) this.sound.play('jump');
          else if (m.lastHop === hop) this.sound.play('jump');
        }
      }
      if (elapsed >= this.diceAnim.maxSteps * this.diceAnim.stepMs + 160) {
        this.diceAnim = null;
        this.startNextHighlightIfIdle();
        this.syncChatInput();
      }
    }
    // 高亮自动结束
    if (this.activeHighlight) {
      const dur = this.activeHighlight.durationMs || 2800;
      if (now - this.highlightStartedAt >= dur) {
        this.activeHighlight = null;
        this.highlightStartedAt = 0;
        this.startNextHighlightIfIdle();
        this.syncChatInput();
      }
    } else {
      this.startNextHighlightIfIdle();
    }
    // 泄露卡自动保留
    const leak = this.activeLeak();
    if (leak && !this.modal && !this.activeHighlight) {
      if (this.leakShownId !== leak.id) {
        this.leakShownId = leak.id;
        this.leakShownAt = now;
      }
      if (now - this.leakShownAt > 15000 && !this.leakAutoSent.has(leak.id)) {
        this.leakAutoSent.add(leak.id);
        this.doLeak(leak.id, 'keep');
      }
    } else if (!leak) {
      this.leakShownId = null;
      this.leakShownAt = 0;
    }
    // 终局入场
    if (this.finalReady && !this.finalShownAt) this.finalShownAt = now;
  }

  // ───────────────────────── 渲染总控 ─────────────────────────

  render(ts) {
    if (!this.state) {
      this.renderEmpty();
      return;
    }
    const c = this.ctx2d;
    const theme = this.theme;
    c.save();
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    c.clearRect(0, 0, 1920, 1080);
    this.hotspots = [];

    // 1. 静态棋盘层（背景 + 棋盘 + 28 格 + 标签），带缓存
    const sig = boardSignature(this.state, theme) + (this.themeArt ? ':art' : ':noart');
    if (sig !== this._lastBoardSig || this.boardSig !== sig) {
      this.boardSig = sig;
      this._lastBoardSig = sig;
      renderBoardLayer(this.layerCtx, this.state, theme, this.themeArt);
    }
    c.drawImage(this.layer, 0, 0, 1920, 1080);

    // 棋盘公司格点击 → 打开股市并选中该公司
    for (const cell of BOARD_CELLS) {
      if (cell.kind !== 'company') continue;
      const r = cellRect(cell.pos);
      this.hotspot(`cell:${cell.pos}`, r.x, r.y, r.w, r.h, () => {
        this.stockSelectedId = cell.companyId;
        this.activeTab = 'stocks';
        this.panelOpen = true;
        this.syncChatInput();
      });
    }

    // 2. 落格波纹 + 棋子
    this.renderRipples(c);
    this.renderTokens(c);
    this.renderHoverCell(c);

    // 3. 中央电子大屏
    this.renderCentralScreen(c);

    // 4. 顶部信息条 / 角标 / 泡沫条
    this.renderTopBars(c);

    // 5. 左侧资产榜
    this.renderLeaderboard(c);

    // 6. 右侧折叠面板
    if (this.panelOpen) {
      this.renderRightPanel(c);
    } else {
      this.renderCollapsedRail(c);
    }

    // 7. 底部操作栏
    this.renderBottomBar(c);
    this.renderSystemButton(c);

    // 8. 泄露卡（在面板之上、模态之下）
    const leak = this.activeLeak();
    const modal = this.currentModal();
    if (leak && !this.finalReady) this.renderLeakCard(c, leak);

    // 9. Toast
    this.renderToasts(c);

    // 10. 模态
    if (modal) this.renderModal(c, modal);

    // 11. 终局界面
    if (this.finalReady && !modal) this.renderFinalOverlay(c);

    // 12. 高亮特写（最上层）
    if (this.activeHighlight) this.renderHighlightOverlay(c, this.activeHighlight, ts);

    // 13. 悬停提示
    this.renderHoverTooltip(c);
    c.restore();

    // 光标
    if (this.activeHighlight || this.finalReady || modal) {
      this.canvas.style.cursor = this.activeHighlight ? 'pointer' : 'default';
    }
  }

  renderEmpty() {
    const c = this.ctx2d;
    c.save();
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    const theme = this.theme || currentTheme();
    const P = theme?.palette || { bgTop: '#07101F', bgBottom: '#0C172B', text: '#F8FAFC', muted: '#94A3B8', gold: '#FBBF24' };
    c.fillStyle = P.bgTop;
    c.fillRect(0, 0, 1920, 1080);
    if (this.themeArt?.backdrop) c.drawImage(this.themeArt.backdrop, 0, 0, 1920, 1080);
    drawText(c, '正在载入牌桌…', 960, 520, { size: 34, weight: 800, color: P.text, align: 'center' });
    drawText(c, '资本大富翁 · 十人商战', 960, 568, { size: 16, weight: 600, color: P.gold, align: 'center', letterSpacing: 2 });
    c.restore();
  }

  // ───────────────────────── 棋盘动态 ─────────────────────────

  tokenPosition(player, ts) {
    const seat = player.seat ?? 0;
    if (this.diceAnim && this.diceAnim.moves[player.id]) {
      const m = this.diceAnim.moves[player.id];
      const elapsed = performance.now() - this.diceAnim.startPerf;
      const total = m.totalSteps * this.diceAnim.stepMs;
      if (elapsed >= total) {
        const p = tokenPos(m.to, seat);
        return { x: p.x, y: p.y, hop: 0 };
      }
      const t = elapsed / this.diceAnim.stepMs;
      const idx = Math.min(m.totalSteps - 1, Math.floor(t));
      const frac = clamp(t - idx, 0, 1);
      const from = tokenPos((m.from + idx) % 28, seat);
      const to = tokenPos((m.from + idx + 1) % 28, seat);
      const e = easeInOutCubic(frac);
      return {
        x: lerp(from.x, to.x, e),
        y: lerp(from.y, to.y, e),
        hop: Math.sin(Math.PI * frac) * 26,
      };
    }
    const p = tokenPos(player.cell, seat);
    return { x: p.x, y: p.y, hop: 0 };
  }

  renderTokens(c) {
    const theme = this.theme;
    const now = this.serverNow();
    const players = [...this.state.players].sort((a, b) => {
      if (a.isHuman !== b.isHuman) return a.isHuman ? 1 : -1;
      return a.seat - b.seat;
    });
    for (const p of players) {
      const pos = this.tokenPosition(p, this.t);
      const isHuman = p.id === this.playerId;
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 3.2 + p.seat);
      // 正在被选中/掷骰的人稍微发光
      drawToken(c, p, pos.x, pos.y, theme, { isHuman, hop: pos.hop, pulse: isHuman ? pulse : 0 });
    }
    // 高亮当前玩家棋子
    const me = this.playersById.get(this.playerId);
    if (me) {
      const pos = this.tokenPosition(me, this.t);
      c.save();
      c.beginPath();
      c.arc(pos.x, pos.y - pos.hop, 19 + Math.sin(this.t * 4) * 2.5, 0, Math.PI * 2);
      c.strokeStyle = withAlpha(theme.palette.gold, 0.35);
      c.lineWidth = 2;
      c.stroke();
      c.restore();
    }
    // 掷骰阶段：在已掷骰玩家棋子上方显示骰子点数
    if (this.state.phase === 'rolling' && this.state.rolls?.length) {
      for (const r of this.state.rolls) {
        const p = this.playersById.get(r.playerId);
        if (!p) continue;
        const pos = this.tokenPosition(p, this.t);
        const bx = clamp(pos.x, BOARD.x + 18, BOARD.x + BOARD.size - 18);
        const by = clamp(pos.y - 34, BOARD.y - 4, BOARD.y + BOARD.size);
        fillRound(c, bx - 13, by - 13, 26, 26, 8, 'rgba(6,14,28,0.92)', withAlpha(theme.palette.gold, 0.8), 1.4);
        drawDie(c, bx, by, 17, r.value, { color: '#F8FAFC', pips: '#F8FAFC', face: 'transparent', stroke: null, radius: 5 });
      }
    }
  }

  renderRipples(c) {
    const now = performance.now();
    for (const rp of this.ripples) {
      const t = (now - rp.start) / 520;
      if (t < 0 || t > 1) continue;
      const r = 16 + t * 40;
      c.save();
      c.beginPath();
      c.arc(rp.x, rp.y, r, 0, Math.PI * 2);
      c.strokeStyle = withAlpha(rp.color || '#FBBF24', (1 - t) * 0.66);
      c.lineWidth = 2.2 * (1 - t) + 0.6;
      c.stroke();
      c.restore();
    }
  }

  renderHoverCell(c) {
    if (!this.hoverId || !this.hoverId.startsWith('cell:')) return;
    const pos = Number(this.hoverId.split(':')[1]);
    if (!Number.isFinite(pos)) return;
    drawCellHighlight(c, pos, this.theme, this.theme.palette.gold, 0.9);
  }

  renderHoverTooltip(c) {
    const hit = this.hoverId;
    if (!hit || !this.mouse.inside || this.currentModal() || this.activeHighlight) return;
    if (!hit.startsWith('cell:')) return;
    const pos = Number(hit.split(':')[1]);
    const def = BOARD_CELL_BY_POS[pos];
    if (!def) return;
    const theme = this.theme;
    let title = '';
    let lines = [];
    if (def.kind === 'company') {
      const comp = this.companiesById.get(def.companyId);
      if (comp) {
        title = comp.name;
        const owner = comp.ownerId ? this.playersById.get(comp.ownerId) : null;
        lines = [
          `${owner ? `控股：${owner.name}` : '无主公司 · 踩中可出资控股'}  ·  ${owner ? `合作费 ¥${Math.round((comp.price * 0.2 * 1000 * this.rentMultiplier())).toLocaleString()}` : `控股成本 ¥${Math.round(comp.price * 1000).toLocaleString()}`}`,
          `现价 ¥${comp.price.toFixed(2)}  ${formatPct(comp.changePct)}  ·  本轮被踩 ${comp.landings || 0} 次`,
        ];
      }
    } else if (def.kind === 'swan') {
      const consumed = (this.state.consumedSwanPositions || []).includes(pos);
      title = consumed ? '异动遗迹' : '未知异动';
      lines = [consumed ? '此格异动已发生，转为普通遗迹格' : '踩中触发随机市场异动（每格整局仅一次）'];
    } else if (def.kind === 'windfall') {
      title = def.name;
      lines = [def.desc];
    } else if (def.kind === 'internet') {
      title = def.name;
      lines = [def.desc];
    } else if (def.kind === 'gang') {
      title = def.name;
      lines = [def.desc];
    }
    if (!title) return;
    const w = 306;
    const linesWrapped = lines.flatMap((l) => wrapText(c, l, w - 24, font(12, 500), 2));
    const h = 44 + linesWrapped.length * 18;
    let x = this.mouse.x + 18;
    let y = this.mouse.y + 14;
    if (x + w > 1904) x = this.mouse.x - w - 14;
    if (y + h > 1060) y = this.mouse.y - h - 12;
    fillRound(c, x, y, w, h, 12, 'rgba(7,14,28,0.96)', withAlpha(theme.palette.gold, 0.35), 1.2);
    drawText(c, title, x + 13, y + 20, { size: 14, weight: 800, color: theme.palette.gold });
    linesWrapped.forEach((ln, i) => drawText(c, ln, x + 13, y + 42 + i * 18, { size: 12, weight: 500, color: '#D7E0EE' }));
  }

  rentMultiplier() {
    const m = this.state.market;
    let mult = 1;
    if (this.state.round <= (m.rentDoubleUntilRound || 0)) mult *= 2;
    if (m.deflationRound === this.state.round) mult *= 0.5;
    return mult;
  }

  // ───────────────────────── 顶部信息条 / 角标 / 泡沫 ─────────────────────────

  renderTopBars(c) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const me = s.you;

    // 录屏规范角标：左上角 24px（4K 下 48px），18px 字号（4K 下 36px）
    const tagText = `第 ${String(s.round).padStart(2, '0')} 回合  |  视角：${me.name}`;
    c.save();
    c.font = font(18, 700);
    const tagW = Math.min(340, c.measureText(tagText).width + 34);
    c.restore();
    fillRound(c, TAG_POS.x, TAG_POS.y, tagW, TAG_POS.h, 10, 'rgba(15, 23, 42, 0.72)', 'rgba(148,163,184,0.28)', 1);
    drawText(c, tagText, TAG_POS.x + 17, TAG_POS.y + TAG_POS.h / 2 + 1, { size: 18, weight: 700, color: '#F8FAFC', maxWidth: tagW - 28 });

    // 横向滚动快讯条
    this.renderTicker(c);

    // 全盘过热指数
    this.renderBubbleGauge(c);
  }

  renderTicker(c) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const items = s.ticker.slice(-7);
    const x = TICKER.x;
    const y = TICKER.y;
    const w = TICKER.w;
    const h = TICKER.h;
    fillRound(c, x, y, w, h, 24, P.panel, P.panelBorder, 1);

    // 左侧固定标签
    fillRound(c, x + 6, y + 8, 68, h - 16, 16, P.goldSoft, withAlpha(P.gold, 0.45), 1);
    drawText(c, '快讯', x + 40, y + h / 2 + 0.5, { size: 12.5, weight: 800, color: P.gold, align: 'center' });

    c.save();
    roundRect(c, x + 82, y + 6, w - 90, h - 12, 18);
    c.clip();
    if (!items.length) {
      drawText(c, '市场静候开盘，帮主正在数钱…', x + 96, y + h / 2, { size: 13.5, weight: 500, color: P.muted });
    } else {
      c.font = font(13.5, 600);
      const gap = 46;
      const parts = items.map((it) => {
        const text = String(it.text || '').replace(/\s+/g, ' ').slice(0, 110);
        const tw = c.measureText(text).width;
        return { it, text, tw };
      });
      const loopW = parts.reduce((sum, p) => sum + p.tw + gap + 18, 0);
      const sig = parts.map((p) => p.text).join('|');
      if (sig !== this.tickerSig) {
        this.tickerSig = sig;
        this.tickerLoop = 0;
      }
      const total = Math.max(loopW, w + 100);
      const scroll = (this.t * 56) % total;
      for (let rep = 0; rep < 2; rep++) {
        let px = x + 96 - scroll + rep * total;
        for (const p of parts) {
          if (px > x + w + 40) break;
          if (px + p.tw + 18 > x + 82) {
            const col = toneColor(theme, p.it.tone === 'info' ? 'cyan' : p.it.tone);
            c.beginPath();
            c.arc(px + 4, y + h / 2, 3.2, 0, Math.PI * 2);
            c.fillStyle = col;
            c.fill();
            drawText(c, p.text, px + 14, y + h / 2 + 0.5, { size: 13.5, weight: 600, color: p.it.tone === 'danger' ? '#FECDD3' : '#E9EEF7' });
          }
          px += p.tw + gap + 18;
        }
      }
    }
    c.restore();
    // 左右渐隐
    const gl = c.createLinearGradient(x + 80, 0, x + 106, 0);
    gl.addColorStop(0, P.panel);
    gl.addColorStop(1, 'rgba(10,18,34,0)');
    c.fillStyle = gl;
    c.fillRect(x + 80, y + 6, 26, h - 12);
    const gr = c.createLinearGradient(x + w - 34, 0, x + w, 0);
    gr.addColorStop(0, 'rgba(10,18,34,0)');
    gr.addColorStop(1, P.panel);
    c.fillStyle = gr;
    c.fillRect(x + w - 34, y + 6, 28, h - 12);
  }

  renderBubbleGauge(c) {
    const theme = this.theme;
    const P = theme.palette;
    const m = this.state.market;
    const x = BUBBLE.x;
    const y = BUBBLE.y;
    const w = BUBBLE.w;
    const h = BUBBLE.h;
    const dangerous = m.index >= m.threshold && !m.bubbleTriggered;
    const pulse = dangerous ? 0.5 + 0.5 * Math.sin(this.t * 5) : 0;
    fillRound(c, x, y, w, h, 24, P.panel, m.bubbleTriggered ? withAlpha(P.danger, 0.55) : dangerous ? withAlpha('#F59E0B', 0.5 + pulse * 0.35) : P.panelBorder, 1.2);
    drawText(c, '全盘过热指数', x + 18, y + 16, { size: 11.5, weight: 700, color: P.muted, letterSpacing: 1 });
    const valColor = m.bubbleTriggered ? P.danger : m.index >= m.threshold ? P.gold : P.cyan;
    drawText(c, `${m.index.toFixed(1)}%`, x + w - 18, y + 17, { size: 17, weight: 800, color: valColor, align: 'right', numeric: true });
    // 进度条
    const bx = x + 18;
    const by = y + 29;
    const bw = w - 36;
    const bh = 6;
    fillRound(c, bx, by, bw, bh, 3, 'rgba(148,163,184,0.18)');
    const scaleMax = 170;
    const frac = clamp(m.index / scaleMax, 0, 1);
    const grad = c.createLinearGradient(bx, 0, bx + bw, 0);
    grad.addColorStop(0, P.cyan);
    grad.addColorStop(0.55, P.gold);
    grad.addColorStop(0.8, '#F97316');
    grad.addColorStop(1, P.danger);
    fillRound(c, bx, by, Math.max(4, bw * frac), bh, 3, grad);
    // 135% 警戒线
    const tx = bx + bw * (m.threshold / scaleMax);
    c.beginPath();
    c.moveTo(tx, by - 3);
    c.lineTo(tx, by + bh + 3);
    c.strokeStyle = withAlpha(P.danger, 0.85);
    c.lineWidth = 1.6;
    c.stroke();
    // 状态
    let status = '';
    let sc = P.muted;
    if (m.bubbleTriggered) {
      status = '市场热度高位回落';
      sc = P.danger;
    } else if (m.hotStreak > 0) {
      status = '市场偏热 · 注意波动';
      sc = P.gold;
    } else {
      status = '基准 100% · 实时监测全盘热度';
      sc = P.muted;
    }
    drawText(c, status, x + 18, y + 43, { size: 9.8, weight: 600, color: sc, maxWidth: w - 160 });
    // 帮主头像小标
    drawAvatar(c, getImage('/assets/characters/boss.webp'), x + w - 30, y + 36, 14, P.gold, { ring: 2, bg: '#1A2338' });
  }

  // ───────────────────────── 中央电子大屏 ─────────────────────────

  renderCentralScreen(c) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const x = 580;
    const y = 212;
    const w = 600;
    const h = 600;
    fillRound(c, x, y, w, h, 26, withAlpha(P.panel, 0.94), withAlpha(P.panelBorder, 0.9), 1.3);
    // 内层细线
    fillRound(c, x + 8, y + 8, w - 16, h - 16, 20, null, withAlpha(P.gold, 0.10), 1);
    // 顶部高光
    const g = c.createLinearGradient(0, y, 0, y + 150);
    g.addColorStop(0, withAlpha(P.gold, 0.08));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.save();
    roundRect(c, x, y, w, h, 26);
    c.clip();
    c.fillStyle = g;
    c.fillRect(x, y, w, 150);
    c.restore();

    const round = s.round;
    const act = actForRound(round);
    const phase = s.phase;
    const meta = PHASE_META[phase] || PHASE_META.opening;
    const phaseColor = PHASE_COLOR[phase] || P.gold;

    // 幕次胶囊
    const actText = act.name;
    c.save();
    c.font = font(12, 700);
    const actW = Math.min(280, c.measureText(actText).width + 28);
    c.restore();
    fillRound(c, 880 - actW / 2, 232, actW, 26, 13, withAlpha(P.gold, 0.13), withAlpha(P.gold, 0.45), 1);
    drawText(c, actText, 880, 245.5, { size: 12, weight: 700, color: P.gold, align: 'center' });
    drawText(c, `ROUND ${String(round).padStart(2, '0')} / 10`, 610, 245, { size: 11, weight: 700, color: P.muted, numeric: true, letterSpacing: 0.5 });
    drawText(c, phase === 'finished' ? '终局' : `${Math.min(10, round)} / 10`, 1150, 245, { size: 11, weight: 700, color: P.muted, numeric: true, align: 'right' });

    // 10 轮进度点
    for (let i = 1; i <= 10; i++) {
      const px = 880 + (i - 5.5) * 17;
      const done = i < round || (i === round && (phase === 'closing' || phase === 'finished'));
      const cur = i === round;
      c.beginPath();
      c.arc(px, 274, cur ? 4 : 2.8, 0, Math.PI * 2);
      c.fillStyle = cur ? phaseColor : done ? withAlpha(P.gold, 0.65) : 'rgba(148,163,184,0.28)';
      c.fill();
      if (cur) {
        c.beginPath();
        c.arc(px, 274, 7, 0, Math.PI * 2);
        c.strokeStyle = withAlpha(phaseColor, 0.5);
        c.lineWidth = 1.2;
        c.stroke();
      }
    }

    // 计时环
    const now = this.serverNow();
    let target;
    let total;
    if (phase === 'rolling') {
      target = s.autoRollAt || s.phaseEndsAt || now;
      total = Math.max(1, target - (s.phaseStartedAt || now));
    } else if (phase === 'finished') {
      target = now;
      total = 1;
    } else {
      target = s.phaseEndsAt || now;
      total = Math.max(1, target - (s.phaseStartedAt || now));
    }
    const remain = Math.max(0, target - now);
    const frac = phase === 'finished' ? 0 : clamp(1 - remain / total, 0, 1);
    const secs = Math.max(0, Math.ceil(remain / 1000));
    const cx = 880;
    const cy = 404;
    const R = 68;
    drawArc(c, cx, cy, R, 8, frac, phaseColor, 'rgba(148,163,184,0.14)');
    // 外圈刻度
    for (let i = 0; i < 30; i++) {
      const a = -Math.PI / 2 + (i / 30) * Math.PI * 2;
      const r0 = R + 12;
      const r1 = R + (i % 5 === 0 ? 19 : 15);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      c.strokeStyle = withAlpha(P.muted, i % 5 === 0 ? 0.35 : 0.18);
      c.lineWidth = 1;
      c.stroke();
    }
    if (phase === 'rolling' && s.rolls?.some((r) => r.playerId === this.playerId)) {
      const me = s.rolls.find((r) => r.playerId === this.playerId);
      drawDie(c, cx, cy - 10, 52, me.value, { color: '#F8FAFC', pips: '#F8FAFC', face: withAlpha(P.cyan, 0.12), stroke: withAlpha(P.cyan, 0.8), radius: 12 });
      drawText(c, '已掷出', cx, cy + 27, { size: 10.5, weight: 600, color: P.muted, align: 'center' });
      drawText(c, '等待其他玩家', cx, cy + 43, { size: 9.5, weight: 500, color: withAlpha(P.muted, 0.8), align: 'center' });
    } else if (phase === 'finished') {
      drawIcon(c, 'crown', cx, cy - 2, 58, P.gold);
    } else {
      drawText(c, String(secs).padStart(2, '0'), cx, cy - 2, { size: 50, weight: 800, color: P.text, align: 'center', numeric: true });
      drawText(c, phase === 'rolling' ? '自动掷骰' : '秒', cx, cy + 32, { size: 11.5, weight: 700, color: phaseColor, align: 'center', letterSpacing: 1 });
    }

    // 阶段标题
    drawText(c, phase === 'finished' ? '终局结算' : meta.label, 880, 510, { size: 27, weight: 800, color: P.text, align: 'center' });
    // 阶段说明（最多 2 行）
    const desc = phase === 'rolling' && !s.rolls?.some((r) => r.playerId === this.playerId)
      ? (remain > 0 ? `点击掷骰或按空格；${Math.ceil(remain / 1000)} 秒后自动掷骰，10 枚棋子同步跳跃` : '正在结算落格…')
      : meta.desc;
    const descLines = wrapText(c, desc, 470, font(13, 500), 2);
    descLines.forEach((ln, i) => drawText(c, ln, 880, 536 + i * 19, { size: 13, weight: 500, color: P.muted, align: 'center' }));

    // 分隔线
    c.strokeStyle = withAlpha(P.muted, 0.16);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(612, 582);
    c.lineTo(1148, 582);
    c.stroke();

    // 帮主动态
    const boss = s.boss;
    drawAvatar(c, getImage('/assets/characters/boss.webp'), 634, 614, 21, P.gold, { ring: 2, bg: '#1A2338' });
    drawText(c, `${boss.title} · ${boss.name}`, 664, 602, { size: 12, weight: 800, color: P.gold });
    if (boss.speechSource === 'llm') drawText(c, 'LLM', 1132, 602, { size: 9, weight: 700, color: P.cyan, align: 'right', numeric: true });
    const speechLines = wrapText(c, boss.speech || boss.motto || '开盘即战场，保护费记账。', 454, font(12.3, 500), 2);
    speechLines.forEach((ln, i) => drawText(c, ln, 664, 622 + i * 17.5, { size: 12.3, weight: 500, color: '#D5DEEB' }));

    c.strokeStyle = withAlpha(P.muted, 0.13);
    c.beginPath();
    c.moveTo(612, 664);
    c.lineTo(1148, 664);
    c.stroke();

    // 播报 / 收盘清单
    let news = [];
    if (phase === 'closing' && s.lastClosing?.lines?.length) {
      news = s.lastClosing.lines.slice(0, 4).map((t) => ({ text: t, tone: 'gold' }));
    } else if (phase === 'finished' && s.lastClosing?.lines?.length) {
      news = s.lastClosing.lines.slice(0, 3).map((t) => ({ text: t, tone: 'gold' }));
    } else if (phase === 'rolling') {
      const rolled = s.rolls?.length || 0;
      news = [
        { text: `已掷骰 ${rolled} / 10`, tone: 'cyan' },
        { text: s.rolls?.some((r) => r.playerId === this.playerId) ? `你已掷出 ${s.rolls.find((r) => r.playerId === this.playerId).value} 点，等待其他玩家` : '点击下方掷骰按钮，或按空格键', tone: 'gold' },
        { text: (s.ticker[s.ticker.length - 1]?.text || '全员同步掷骰中…').slice(0, 44), tone: 'info' },
      ];
    } else {
      news = s.ticker.slice(-3).map((t) => ({ text: t.text, tone: t.tone, icon: t.icon }));
    }
    news.slice(0, 4).forEach((n, i) => {
      const ny = 690 + i * 23;
      const col = toneColor(theme, n.tone === 'info' ? 'cyan' : n.tone);
      c.beginPath();
      c.arc(620, ny, 3, 0, Math.PI * 2);
      c.fillStyle = col;
      c.fill();
      drawText(c, n.text, 632, ny + 0.5, { size: 12, weight: n.tone === 'danger' ? 700 : 500, color: n.tone === 'danger' ? '#FECDD3' : '#D7E0EE', maxWidth: 500 });
    });

    // 任务 / 状态条
    const task = s.you.insiderTask;
    if (task) {
      const ok = task.compliant;
      fillRound(c, 606, 776, 548, 26, 13, ok ? 'rgba(16,185,129,0.13)' : P.goldSoft, withAlpha(ok ? P.down : P.gold, 0.5), 1);
      drawIcon(c, ok ? 'check' : 'shield', 627, 789, 15, ok ? P.down : P.gold);
      const text = task.waived
        ? `护盘任务：目标【${task.targetName}】已退市/不可交易 · 自动豁免`
        : `护盘任务：净买入【${task.targetName}】≥ 100 股 · 当前 ${task.netBuy} 股${ok ? ' · 已完成' : ''}`;
      drawText(c, text, 642, 789.5, { size: 11.8, weight: 700, color: ok ? '#A7F3D0' : P.gold, maxWidth: 500 });
    } else {
      const tips = [];
      if (s.you.windfallDoubleActive) tips.push(`风口翻倍 · 剩余至第 ${s.you.windfallDoubleUntil} 轮`);
      if (s.you.leftBoss) tips.push('已叛变退帮');
      if (s.you.cards?.exempt) tips.push('保护费豁免待命');
      if (!tips.length) tips.push(s.you.isBossInsider ? '你本轮是掰帮帮内人 · 免 8% 保护费' : '帮外人 · 本轮需缴 8% 保护费');
      drawText(c, tips.join('   ·   '), 880, 789, { size: 11.2, weight: 600, color: P.muted, align: 'center', maxWidth: 540 });
    }
  }

  // ───────────────────────── 左侧资产榜 ─────────────────────────

  renderLeaderboard(c) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const x = LEFT_PANEL.x;
    const y = LEFT_PANEL.y;
    const w = LEFT_PANEL.w;
    const players = [...s.players].sort((a, b) => a.rank - b.rank);

    // 标题
    fillRound(c, x, y, w, 46, 14, P.panel, P.panelBorder, 1);
    drawIcon(c, 'trophy', x + 24, y + 23, 19, P.gold);
    drawText(c, '实时资产榜', x + 40, y + 23.5, { size: 15, weight: 800, color: P.text });
    drawText(c, `第 ${String(s.round).padStart(2, '0')} 轮`, x + w - 14, y + 23.5, { size: 11.5, weight: 700, color: P.gold, align: 'right', numeric: true });

    // 10 张卡片
    const cardY0 = y + 54;
    const cardH = 65;
    const gap = 5;
    players.forEach((p, idx) => {
      const cy = cardY0 + idx * (cardH + gap);
      const isMe = p.id === this.playerId;
      const top3 = p.rank <= 3;
      fillRound(c, x, cy, w, cardH, 13, isMe ? withAlpha(P.gold, 0.13) : P.panelSoft, isMe ? withAlpha(P.gold, 0.7) : P.panelBorder, isMe ? 1.5 : 1);
      // 左侧名次色条
      if (top3) {
        fillRound(c, x + 3, cy + 8, 3, cardH - 16, 2, p.rank === 1 ? P.gold : p.rank === 2 ? '#CBD5E1' : '#D97706');
      }
      // 名次
      drawText(c, String(p.rank), x + 23, cy + 24, { size: 19, weight: 800, color: top3 ? P.gold : P.muted, align: 'center', numeric: true });
      // 排名变化
      const delta = p.rankDelta || 0;
      const dcol = delta > 0 ? P.down : delta < 0 ? P.up : P.dim;
      drawText(c, delta > 0 ? `▲${delta}` : delta < 0 ? `▼${Math.abs(delta)}` : '—', x + 23, cy + 45, { size: 10, weight: 700, color: dcol, align: 'center', numeric: true });
      // 头像
      drawAvatar(c, getImage(avatarSrc(p)), x + 50, cy + 32, 18, p.color, { ring: 2, bg: '#15223A' });
      // 名字
      const nameCol = isMe ? P.gold : P.text;
      drawText(c, p.name, x + 76, cy + 23, { size: 13.5, weight: 800, color: nameCol, maxWidth: 108 });
      // 帮派/身份小标
      let tagText = '散人';
      let tagCol = P.muted;
      let tagBg = 'rgba(148,163,184,0.12)';
      if (p.isBossInsider) {
        tagText = '帮内';
        tagCol = P.gold;
        tagBg = P.goldSoft;
      } else if (p.isAlliance) {
        tagText = '合帮';
        tagCol = P.cyan;
        tagBg = P.cyanSoft;
      } else if (p.gangName) {
        tagText = p.gangName.length > 5 ? `${p.gangName.slice(0, 5)}…` : p.gangName;
        tagCol = P.purple;
        tagBg = P.purpleSoft;
      }
      const tagW = Math.min(72, Math.max(34, measureText(c, tagText, 9.5, 700) + 14));
      fillRound(c, x + 76, cy + 35, tagW, 17, 8.5, tagBg, withAlpha(tagCol, 0.35), 1);
      drawText(c, tagText, x + 76 + tagW / 2, cy + 44, { size: 9.5, weight: 700, color: tagCol, align: 'center' });
      if (p.bailoutUsed) drawText(c, '天台', x + 76 + tagW + 8, cy + 44, { size: 9, weight: 600, color: P.muted });
      // 总净资产
      drawText(c, formatMoney(p.assets), x + w - 12, cy + 24, { size: 16.5, weight: 800, color: P.text, align: 'right', numeric: true });
      drawText(c, isMe ? '你的总净资产' : '总净资产', x + w - 12, cy + 44, { size: 8.8, weight: 500, color: P.dim, align: 'right' });
    });

    // 我的资产摘要
    const sy = y + 54 + 10 * (cardH + gap) + 2;
    const sh = 1040 - sy;
    fillRound(c, x, sy, w, sh, 14, P.panel, P.panelBorder, 1);
    const me = s.you;
    const b = me.breakdown;
    drawText(c, '我的总净资产', x + 14, sy + 20, { size: 12.5, weight: 800, color: P.gold });
    let role = me.isBossInsider ? '掰帮帮内人' : me.gangName ? `${me.gangRole === 'leader' ? '帮主' : '成员'} · ${me.gangName}` : '散人';
    drawText(c, role, x + w - 14, sy + 20, { size: 10, weight: 600, color: me.isBossInsider ? P.gold : me.gangName ? P.cyan : P.muted, align: 'right', maxWidth: 160 });
    drawText(c, formatMoney(me.totalAssets), x + 14, sy + 45, { size: 23, weight: 800, color: P.text, numeric: true });
    drawText(c, `排名 #${me.rank}`, x + w - 14, sy + 45, { size: 11.5, weight: 700, color: P.gold, align: 'right', numeric: true });
    const rows = [
      ['现金', formatMoney(b.cash), P.text],
      ['股票市值', formatMoney(b.stocks + b.marginValue), P.text],
      ['帮派权益', formatMoney(b.gangEquity), P.text],
      ['融资负债', b.marginDebt > 0 ? `-${formatMoney(b.marginDebt).replace('¥', '¥')}` : '¥0', b.marginDebt > 0 ? P.up : P.dim],
      ['融券权益', formatMoney(b.shortEquity || 0), P.text],
      ['融券负债', (b.shortLiability || 0) > 0 ? `-${formatMoney(b.shortLiability)}` : '¥0', (b.shortLiability || 0) > 0 ? P.up : P.dim],
    ];
    rows.forEach((r, i) => {
      const rx = x + 14 + (i % 2) * 148;
      const ry = sy + 68 + Math.floor(i / 2) * 16;
      drawText(c, r[0], rx, ry, { size: 10, weight: 500, color: P.muted });
      drawText(c, r[1], rx + 132, ry, { size: 10.5, weight: 700, color: r[2], align: 'right', numeric: true });
    });
      if (sh >= 100) {
      const badges = [];
      if (me.isInsider) badges.push('帮内');
      if (me.cards.exempt) badges.push(`豁免×${me.cards.exempt}`);
      if (me.windfallDoubleActive) badges.push('风口翻倍');
      if (me.bailoutUsed) badges.push('已用天台');
      if (me.leftBoss) badges.push('已叛变');
      let bx = x + 14;
      badges.slice(0, 4).forEach((bt) => {
        const bw = measureText(c, bt, 9, 700) + 12;
        if (bx + bw > x + w - 10) return;
        fillRound(c, bx, sy + 116, bw, 16, 8, withAlpha(P.gold, 0.13), withAlpha(P.gold, 0.32), 1);
        drawText(c, bt, bx + bw / 2, sy + 124.5, { size: 9, weight: 700, color: P.gold, align: 'center' });
        bx += bw + 5;
      });
      if (!badges.length) drawText(c, '暂无增益状态', x + 14, sy + 124, { size: 9.5, weight: 500, color: P.dim });
      drawText(c, '总净资产 = 现金 + 股票 + 帮派权益 + 融券权益 − 融资负债 − 融券负债', x + 14, sy + sh - 12, { size: 8.2, weight: 500, color: withAlpha(P.dim, 0.85), maxWidth: w - 28 });
    }
  }

  // ───────────────────────── 底部操作栏 ─────────────────────────

  renderBottomBar(c) {
    const theme = this.theme;
    const P = theme.palette;
    const s = this.state;
    const x = ACTION_BAR.x;
    const y = ACTION_BAR.y;
    const w = ACTION_BAR.w;
    const h = ACTION_BAR.h;
    if (s.phase === 'finished') return;
    fillRound(c, x, y, w, h, 24, P.panel, P.panelBorder, 1);

    if (s.phase === 'opening') {
      drawIcon(c, 'bell', x + 40, y + h / 2, 28, P.gold);
      drawText(c, '开盘与播报', x + 66, y + 34, { size: 16, weight: 800, color: P.text });
    drawText(c, '帮主正在点名、放话；新股与实时盘面已同步', x + 66, y + 60, { size: 11.5, weight: 500, color: P.muted, maxWidth: 520 });
      const remain = Math.max(0, (s.phaseEndsAt || 0) - this.serverNow());
      drawText(c, `${Math.ceil(remain / 1000)} 秒后进入同步掷骰`, x + w - 26, y + h / 2, { size: 12.5, weight: 700, color: P.gold, align: 'right' });
      return;
    }
    if (s.phase === 'rolling') {
      const rolled = s.rolls?.some((r) => r.playerId === this.playerId);
      const myRoll = s.rolls?.find((r) => r.playerId === this.playerId);
      const count = s.rolls?.length || 0;
      const remainAuto = Math.max(0, (s.autoRollAt || 0) - this.serverNow());
      drawIcon(c, 'dice', x + 46, y + h / 2, 34, P.cyan);
      drawText(c, '全员同步掷骰', x + 74, y + 34, { size: 16, weight: 800, color: P.text });
      drawText(c, `已掷骰 ${count}/10 · 8 秒未掷自动掷`, x + 74, y + 60, { size: 11.5, weight: 600, color: P.muted });
      // 按钮
      const bw = 240;
      const bh = 58;
      const bx = x + w / 2 - bw / 2 + 40;
      const by = y + (h - bh) / 2;
      if (!rolled) {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 4.2);
        fillRound(c, bx, by, bw, bh, 18, P.gold, withAlpha('#FFFFFF', 0.35), 1.5);
        c.save();
        c.globalAlpha = 0.18 + pulse * 0.12;
        fillRound(c, bx - 6, by - 6, bw + 12, bh + 12, 22, null, P.gold, 2);
        c.restore();
        drawIcon(c, 'dice', bx + 44, by + bh / 2, 30, P.buttonText || '#0B1428');
        drawText(c, '掷骰子', bx + 68, by + bh / 2 + 1, { size: 20, weight: 900, color: P.buttonText || '#0B1428' });
        this.hotspot('roll', bx, by, bw, bh, () => this.doRoll(), { layer: 'base' });
      } else {
        fillRound(c, bx, by, bw, bh, 18, 'rgba(148,163,184,0.14)', withAlpha(P.cyan, 0.45), 1.2);
        drawDie(c, bx + 40, by + bh / 2, 36, myRoll?.value || 1, { color: P.cyan, pips: P.cyan, face: 'transparent', stroke: withAlpha(P.cyan, 0.7), radius: 9 });
        drawText(c, `已掷出 ${myRoll?.value || '—'} 点`, bx + 70, by + 22, { size: 16, weight: 800, color: P.text });
        drawText(c, count >= 10 ? '全员就绪，正在走棋…' : '等待其他玩家…', bx + 70, by + 43, { size: 11, weight: 500, color: P.muted });
      }
      drawText(c, `自动掷骰 ${Math.ceil(remainAuto / 1000)}s`, x + w - 26, y + h / 2, { size: 12, weight: 700, color: remainAuto < 3000 ? P.danger : P.muted, align: 'right', numeric: true });
      return;
    }
    if (s.phase === 'trading') {
      const tabs = [
        { id: 'stocks', label: '股市交易', icon: 'chart' },
        { id: 'gangs', label: '帮派公账', icon: 'flag' },
        { id: 'chat', label: '明暗群聊', icon: 'group' },
        { id: 'hand', label: '手牌策略', icon: 'card' },
      ];
      const bw = 158;
      const gap = 10;
      const total = bw * 4 + gap * 3;
      const startX = x + (w - total) / 2;
      const by = y + 24;
      const bh = 48;
      tabs.forEach((t, i) => {
        const bx = startX + i * (bw + gap);
        const active = this.panelOpen && this.activeTab === t.id;
        fillRound(c, bx, by, bw, bh, 14, active ? P.goldSoft : 'rgba(148,163,184,0.08)', active ? withAlpha(P.gold, 0.65) : P.panelBorder, active ? 1.4 : 1);
        drawIcon(c, t.icon, bx + 27, by + bh / 2, 19, active ? P.gold : P.muted);
        drawText(c, t.label, bx + 44, by + bh / 2 + 0.5, { size: 13.5, weight: 800, color: active ? P.gold : P.text });
    if (t.id === 'hand' && (s.you.cards.snipe || s.you.cards.exempt)) {
      const n = (s.you.cards.snipe || 0) + (s.you.cards.exempt || 0);
          c.beginPath();
          c.arc(bx + bw - 16, by + 13, 9, 0, Math.PI * 2);
          c.fillStyle = P.danger;
          c.fill();
          drawText(c, String(n), bx + bw - 16, by + 13.5, { size: 10, weight: 800, color: '#FFF', align: 'center', numeric: true });
        }
        this.hotspot(`tabbar:${t.id}`, bx, by, bw, bh, () => {
          this.activeTab = t.id;
          this.panelOpen = true;
          this.modal = null;
          if (t.id === 'chat') {
            this.chatScope = this.activeGroupId ? 'group' : 'public';
            this.feedAuto = true;
            this.groupAuto = true;
          }
          this.syncChatInput();
        });
      });
      return;
    }
    if (s.phase === 'closing') {
      drawIcon(c, 'ledger', x + 44, y + h / 2, 30, P.purple);
      drawText(c, '收盘电子记账中…', x + 72, y + 34, { size: 16, weight: 800, color: P.text });
      const remain = Math.max(0, (s.phaseEndsAt || 0) - this.serverNow());
      drawText(c, '股价结算 · 保护费 · 逆风补贴 · 暗群泄露判定', x + 72, y + 60, { size: 11.5, weight: 500, color: P.muted });
      drawText(c, `${Math.ceil(remain / 1000)}s`, x + w - 26, y + h / 2, { size: 20, weight: 800, color: P.purple, align: 'right', numeric: true });
      return;
    }
  }

  renderSystemButton(c) {
    if (this.finalReady) return;
    const P = this.theme.palette;
    const x = 1300;
    const y = 996;
    const w = 72;
    const h = 38;
    const hovered = this.hoverId === 'sys';
    fillRound(c, x, y, w, h, 19, hovered ? P.panelSoft : P.panel, withAlpha(P.panelBorder, 0.9), 1);
    drawIcon(c, 'gear', x + 21, y + h / 2, 16, hovered ? P.gold : P.muted);
    drawText(c, '设置', x + 34, y + h / 2 + 0.5, { size: 11.5, weight: 600, color: hovered ? P.gold : P.muted });
    this.hotspot('sys', x, y, w, h, () => {
      this.modal = { type: 'system' };
      this.syncChatInput();
    });
  }

  renderRightPanel(c) {
    // 由 panels.js mixin 实现
    this._renderRightPanel(c);
  }

  renderCollapsedRail(c) {
    this._renderCollapsedRail(c);
  }

  renderLeakCard(c, leak) {
    this._renderLeakCard(c, leak);
  }

  renderToasts(c) {
    this._renderToasts(c);
  }

  renderModal(c, modal) {
    this._renderModal(c, modal);
  }

  renderFinalOverlay(c) {
    this._renderFinalOverlay(c);
  }

  renderHighlightOverlay(c, evt, ts) {
    this._renderHighlightOverlay(c, evt, ts);
  }
}

Object.assign(GameView.prototype, panelRenderers, overlayRenderers);

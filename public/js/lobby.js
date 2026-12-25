import { BOSS, GAME } from '/shared/config.js';
import { getImage, drawAvatar, avatarSrc, preloadPlayerAvatars } from './assets.js';
import { sound } from './audio.js';
import { currentTheme, cycleTheme, onThemeChange } from './theme.js';
import { drawIcon } from './game/icons.js';
import { drawText, fillRound, roundRect, withAlpha, clamp } from './game/draw.js';
import { lerp, easeOutCubic } from './game/geometry.js';

const WORLD = { w: 1920, h: 1080, left: 70, right: 1850, top: 130, bottom: 980 };
const PROPS = {
  dabing: { label: 'PPT大饼', icon: 'dabing', color: '#F5C451' },
  banana: { label: '香蕉皮', icon: 'banana', color: '#FFE066' },
  tomato: { label: '西红柿', icon: 'tomato', color: '#EF4444' },
  plane: { label: '纸飞机', icon: 'plane', color: '#38BDF8' },
  megaphone: { label: '大喇叭', icon: 'megaphone', color: '#FB923C' },
};
const EMOTE_COLORS = ['#FFF7E6', '#EAF7FF', '#FFEFF5', '#EFFBF3'];
const KEY_MAP = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

export class LobbyView {
  constructor({ root, canvas, net, ctx }) {
    this.root = root;
    this.canvas = canvas;
    this.net = net;
    this.ctx = ctx;
    this.c2d = canvas.getContext('2d');
    this.active = false;
    this.state = null;
    this.receivedAt = 0;
    this.clockOffset = 0;
    this.playerId = null;
    this.roomCode = null;
    this.raf = null;
    this.keys = new Set();
    this.lastInput = { dx: 0, dy: 0 };
    this.mouse = { x: 960, y: 560, inside: false };
    this.renderPos = new Map();
    this.lastCarry = new Map();
    this.seenHitId = null;
    this.seenProjIds = new Set();
    this.bursts = [];
    this.showEmptyHintAt = 0;
    this.rosterSig = '';
    this.lastCountdownSec = null;
    this.readyBusy = false;
    this._readyBtnSig = '';
    this._bound = {
      loop: this.loop.bind(this),
      keydown: this.onKeyDown.bind(this),
      keyup: this.onKeyUp.bind(this),
      blur: this.onBlur.bind(this),
      pointermove: this.onPointerMove.bind(this),
      pointerdown: this.onPointerDown.bind(this),
      pointerleave: this.onPointerLeave.bind(this),
    };
    this._unsubTheme = onThemeChange(() => this.syncThemeLabel());
    this._bindDom();
    window.addEventListener('keydown', this._bound.keydown);
    window.addEventListener('keyup', this._bound.keyup);
    window.addEventListener('blur', this._bound.blur);
  }

  _q(sel) {
    return this.root.querySelector(sel);
  }

  _bindDom() {
    this.canvas.addEventListener('pointermove', this._bound.pointermove);
    this.canvas.addEventListener('pointerdown', this._bound.pointerdown);
    this.canvas.addEventListener('pointerleave', this._bound.pointerleave);
    this._q('#lobby-ready-btn').addEventListener('click', () => this.onReadyClick());
    this._q('#lobby-copy').addEventListener('click', () => this.copyInvite());
    this._q('#lobby-invite').addEventListener('click', () => this.copyInvite());
    this._q('#lobby-leave').addEventListener('click', () => this.onLeaveClick());
    this._q('#lobby-rules').addEventListener('click', () => {
      sound.play('click');
      this.ctx.onShowRules?.();
    });
    this._q('#lobby-theme').addEventListener('click', () => {
      sound.play('click');
      const t = cycleTheme();
      this.ctx.toast?.(`地图主题：${t.name}`, 'info');
    });
    this._q('#lobby-sound').addEventListener('click', () => {
      const on = sound.toggle();
      this.syncSoundLabel();
      sound.play('click');
      this.ctx.onSoundChange?.(on);
    });
    this._q('#lobby-speed-standard').addEventListener('click', () => this.setSpeed('standard'));
    this._q('#lobby-speed-fast').addEventListener('click', () => this.setSpeed('fast'));
  }

  syncThemeLabel() {
    const el = this._q('#lobby-theme');
    if (el) el.textContent = `主题 · ${currentTheme()?.name || '深海金环'}`;
  }

  syncSoundLabel() {
    const el = this._q('#lobby-sound');
    if (el) el.textContent = `音效 · ${sound.enabled ? '开' : '关'}`;
  }

  enter({ playerId, roomCode }) {
    this.playerId = playerId;
    this.roomCode = roomCode;
    this.active = true;
    this.state = null;
    this.receivedAt = 0;
    this.keys.clear();
    this.lastInput = { dx: 0, dy: 0 };
    this.renderPos.clear();
    this.lastCarry.clear();
    this.seenHitId = null;
    this.seenProjIds = new Set();
    this.bursts = [];
    this.rosterSig = '';
    this.lastCountdownSec = null;
    this.readyBusy = false;
    this._readyBtnSig = '';
    this.syncThemeLabel();
    this.syncSoundLabel();
    this._q('#lobby-room-code').textContent = roomCode;
    this._q('#lobby-room-code-inline').textContent = roomCode;
    this._q('#lobby-leave').textContent = '退出房间';
    this._q('#lobby-ready-btn').classList.remove('active');
    this._q('#lobby-countdown').classList.add('hidden');
    this.canvas.style.cursor = 'crosshair';
    this.lastFrame = 0;
    if (!this.raf) this.raf = requestAnimationFrame(this._bound.loop);
  }

  leave() {
    this.active = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    if (this.lastInput.dx || this.lastInput.dy) {
      this.net.emit('lobby:input', { dx: 0, dy: 0 });
      this.lastInput = { dx: 0, dy: 0 };
    }
    this.keys.clear();
  }

  destroy() {
    this.leave();
    window.removeEventListener('keydown', this._bound.keydown);
    window.removeEventListener('keyup', this._bound.keyup);
    window.removeEventListener('blur', this._bound.blur);
    this.canvas.removeEventListener('pointermove', this._bound.pointermove);
    this.canvas.removeEventListener('pointerdown', this._bound.pointerdown);
    this.canvas.removeEventListener('pointerleave', this._bound.pointerleave);
    if (this._unsubTheme) this._unsubTheme();
  }

  setState(data) {
    if (!data || data.status !== 'lobby') return;
    const prev = this.state;
    this.state = data;
    preloadPlayerAvatars(data.players);
    this.receivedAt = Date.now();
    this.clockOffset = data.now - Date.now();
    if (data.code && data.code !== this.roomCode) {
      this.roomCode = data.code;
      this._q('#lobby-room-code').textContent = data.code;
      this._q('#lobby-room-code-inline').textContent = data.code;
    }
    this.updateHud(prev, data);
    this.detectEvents(prev, data);
    // 初始化插值坐标
    for (const p of data.players) {
      if (!this.renderPos.has(p.id)) this.renderPos.set(p.id, { x: p.x, y: p.y });
    }
    const ids = new Set(data.players.map((p) => p.id));
    for (const id of [...this.renderPos.keys()]) if (!ids.has(id)) this.renderPos.delete(id);
  }

  serverNow() {
    return Date.now() + this.clockOffset;
  }

  detectEvents(prev, data) {
    const me = data.players.find((p) => p.id === this.playerId);
    // 拾取音效
    for (const p of data.players) {
      const was = this.lastCarry.get(p.id);
      if (!was && p.carrying) {
        if (p.id === this.playerId || (prev && !prev.players.find((x) => x.id === p.id)?.carrying)) {
          if (p.id === this.playerId) sound.play('pickup');
        }
      }
      this.lastCarry.set(p.id, p.carrying || null);
    }
    // 新投掷物
    for (const pr of data.projectiles || []) {
      if (!this.seenProjIds.has(pr.id)) {
        this.seenProjIds.add(pr.id);
        if (pr.ownerId === this.playerId) sound.play('throw');
      }
    }
    // 命中
    if (data.lastHit && data.lastHit.id !== this.seenHitId) {
      this.seenHitId = data.lastHit.id;
      sound.play('hit');
      this.bursts.push({ x: data.lastHit.x, y: data.lastHit.y, start: performance.now(), emote: data.lastHit.emote });
      if (this.bursts.length > 5) this.bursts.shift();
      if (data.lastHit.targetId === this.playerId) {
        // 被砸中的轻微震动感交给 squash/emote 表现
      }
    }
    // 倒计时开始/取消
    if (!prev && data.countdownEndsAt) sound.play('ready');
  }

  updateHud(prev, data) {
    const q = (s) => this._q(s);
    const me = data.players.find((p) => p.id === this.playerId);
    const readyCount = data.readyCount ?? data.players.filter((p) => p.ready).length;
    const threshold = data.threshold ?? 5;
    q('#lobby-ready-count').textContent = String(readyCount);
    q('#lobby-ready-total').textContent = '10';
    const pct = clamp(readyCount / 10, 0, 1);
    q('#lobby-ready-fill').style.width = `${pct * 100}%`;
    q('#lobby-ready-fill').classList.toggle('enough', readyCount >= threshold);
    let status = '';
    if (data.countdownEndsAt) status = `已达半数 · ${Math.max(1, Math.ceil((data.countdownEndsAt - this.serverNow()) / 1000))} 秒后自动开局`;
    else if (readyCount >= threshold) status = '达到半数 · 即将开局';
    else status = `半数即开局 · 还差 ${Math.max(0, threshold - readyCount)} 人`;
    q('#lobby-ready-status').textContent = status;
    q('#lobby-ready-caption').textContent = data.allHumansReady
      ? '全员真人已准备，AI 自动跟随准备'
      : data.humansCount === 1
        ? '单人试玩：你点击准备后，9 名 AI 自动补位并准备'
        : `真人 ${data.humansCount} / 10 · AI 补位 ${data.botsCount} · 半数（${threshold}/10）即开局`;
    // 准备按钮
    const btn = q('#lobby-ready-btn');
    const isReady = !!me?.ready;
    btn.classList.toggle('active', isReady);
    btn.disabled = this.readyBusy;
    const btnSig = `${isReady ? 1 : 0}:${this.readyBusy ? 1 : 0}`;
    if (btnSig !== this._readyBtnSig) {
      this._readyBtnSig = btnSig;
      btn.innerHTML = isReady
        ? `<span class="btn-check">${iconSvg('check')}</span><span>已准备 · 点击取消</span>`
        : `<span class="btn-check">${iconSvg('flag')}</span><span>准备开战</span>`;
    }
    btn.title = data.humansCount === 1 ? '点击后 3 秒倒计时开局' : '半数及以上准备即触发 3 秒倒计时';
    // 房主与节奏
    const isHost = data.hostId === this.playerId;
    q('#lobby-host-note').textContent = isHost ? '你是房主 · 可切换节奏 / 邀请好友' : '等待房主或半数玩家准备';
    q('#lobby-speed').classList.toggle('hidden', !isHost);
    q('#lobby-speed-nonhost').classList.toggle('hidden', isHost);
    q('#lobby-speed-label').textContent = data.speedLabel || '标准节奏';
    q('#lobby-speed-standard').classList.toggle('active', data.speed === 'standard');
    q('#lobby-speed-fast').classList.toggle('active', data.speed === 'fast');
    q('#lobby-speed-nonhost-label').textContent = `节奏：${data.speedLabel || '标准节奏'}`;
    q('#lobby-ai-count').textContent = `${data.botsCount ?? 0} 名 AI 已就位`;
    // 加入/离开按钮文案
    q('#lobby-leave').textContent = '退出房间';
    // 名单
    const sig = data.players.map((p) => `${p.id}:${p.name}:${p.avatarUrl || ''}:${p.ready}:${p.host}:${p.isBot}`).join('|') + `#${data.hostId}`;
    if (sig !== this.rosterSig) {
      this.rosterSig = sig;
      const box = q('#lobby-roster');
      box.innerHTML = data.players
        .map((p) => {
          const tags = [];
          if (p.id === data.hostId) tags.push('<span class="tag host">房主</span>');
          if (p.id === this.playerId) tags.push('<span class="tag me">你</span>');
          if (p.isBot) tags.push('<span class="tag ai">AI</span>');
          return `<div class="roster-row ${p.id === this.playerId ? 'is-me' : ''} ${p.ready ? 'is-ready' : ''}">
            <span class="roster-avatar" style="--c:${p.color}"><img src="${avatarSrc(p) || ''}" alt=""></span>
            <span class="roster-name">${escapeHtml(p.name)}</span>
            <span class="roster-tags">${tags.join('')}</span>
            <span class="roster-state">${p.ready ? '<span class="ready-dot">✓</span>已准备' : '等待中'}</span>
          </div>`;
        })
        .join('');
    }
  }

  onReadyClick() {
    if (this.readyBusy || !this.state) return;
    const me = this.state.players.find((p) => p.id === this.playerId);
    if (!me) return;
    this.readyBusy = true;
    sound.play('click');
    const next = !me.ready;
    this.net
      .emitAck('room:ready', { ready: next })
      .then(() => {
        this.readyBusy = false;
        if (next) sound.play('ready');
      })
      .catch((err) => {
        this.readyBusy = false;
        this.ctx.toast?.(err.message || '准备失败', 'error');
      });
  }

  setSpeed(speed) {
    if (!this.state || this.state.hostId !== this.playerId) return;
    sound.play('click');
    this.net.emitAck('room:speed', { speed }).catch((err) => this.ctx.toast?.(err.message || '切换失败', 'error'));
  }

  async copyInvite() {
    const url = `${location.origin}/?room=${this.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      this.ctx.toast?.(`邀请链接已复制：${url}`, 'success');
    } catch {
      window.prompt('复制邀请链接发给好友：', url);
    }
    sound.play('click');
  }

  async onLeaveClick() {
    sound.play('click');
    try {
      await this.net.emitAck('room:leave', {});
      this.ctx.onLeft?.();
    } catch (err) {
      this.ctx.toast?.(err.message || '退出失败', 'error');
    }
  }

  // ───────────────────────── 输入 ─────────────────────────

  overlayOpen() {
    return !!document.querySelector('#carousel:not(.hidden), #char-modal:not(.hidden), #join-modal:not(.hidden)');
  }

  onKeyDown(ev) {
    if (!this.active) return;
    if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
    const dir = KEY_MAP[ev.code];
    if (!dir) return;
    if (this.overlayOpen()) return;
    ev.preventDefault();
    this.keys.add(ev.code);
  }

  onKeyUp(ev) {
    if (!this.active) return;
    if (KEY_MAP[ev.code]) this.keys.delete(ev.code);
  }

  onBlur() {
    this.keys.clear();
  }

  _computeInput() {
    let dx = 0;
    let dy = 0;
    for (const k of this.keys) {
      const d = KEY_MAP[k];
      if (d) {
        dx += d[0];
        dy += d[1];
      }
    }
    if (this.overlayOpen() || !this.active) {
      dx = 0;
      dy = 0;
    }
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    return { dx, dy };
  }

  _sendInput() {
    const { dx, dy } = this._computeInput();
    if (Math.abs(dx - this.lastInput.dx) > 0.001 || Math.abs(dy - this.lastInput.dy) > 0.001) {
      this.lastInput = { dx, dy };
      this.net.emit('lobby:input', { dx, dy });
    }
  }

  toWorld(ev) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: clamp(((ev.clientX - r.left) / Math.max(1, r.width)) * WORLD.w, WORLD.left, WORLD.right),
      y: clamp(((ev.clientY - r.top) / Math.max(1, r.height)) * WORLD.h, WORLD.top, WORLD.bottom),
    };
  }

  onPointerMove(ev) {
    if (!this.active) return;
    const w = this.toWorld(ev);
    this.mouse.x = w.x;
    this.mouse.y = w.y;
    this.mouse.inside = true;
  }

  onPointerLeave() {
    this.mouse.inside = false;
  }

  onPointerDown(ev) {
    if (!this.active || ev.button !== 0 || !this.state) return;
    if (this.overlayOpen()) return;
    const w = this.toWorld(ev);
    const me = this.state.players.find((p) => p.id === this.playerId);
    if (!me) return;
    if (!me.carrying) {
      const now = performance.now();
      if (now - this.showEmptyHintAt > 2600) {
        this.showEmptyHintAt = now;
        this.ctx.toast?.('先走过地面道具自动拾取，再点击鼠标投掷', 'info');
      }
      return;
    }
    sound.play('click');
    this.net.emitAck('lobby:throw', { tx: w.x, ty: w.y }).catch(() => {});
  }

  // ───────────────────────── 渲染循环 ─────────────────────────

  loop(ts) {
    if (!this.active) return;
    const interval = 1000 / 60;
    if (ts - (this.lastFrame || 0) >= interval - 1) {
      const dt = Math.min(0.08, (ts - (this.lastFrame || ts)) / 1000);
      this.lastFrame = ts;
      this.t = ts / 1000;
      this._sendInput();
      this.updateCountdown();
      try {
        this.render(ts, dt);
      } catch (err) {
        console.error('lobby render error', err);
      }
    }
    this.raf = requestAnimationFrame(this._bound.loop);
  }

  updateCountdown() {
    const el = this._q('#lobby-countdown');
    if (!this.state || !this.state.countdownEndsAt) {
      el.classList.add('hidden');
      this.lastCountdownSec = null;
      return;
    }
    const remain = Math.max(0, this.state.countdownEndsAt - this.serverNow());
    const sec = Math.ceil(remain / 1000);
    if (sec <= 0) {
      el.classList.remove('hidden');
      this._q('#lobby-countdown-num').textContent = 'GO';
      this._q('#lobby-countdown-sub').textContent = '全员入场！';
      if (this.lastCountdownSec !== 0) {
        this.lastCountdownSec = 0;
        sound.play('go');
      }
      return;
    }
    el.classList.remove('hidden');
    this._q('#lobby-countdown-num').textContent = String(sec);
    this._q('#lobby-countdown-sub').textContent = '秒后自动开局 · 全员入场';
    if (sec !== this.lastCountdownSec) {
      this.lastCountdownSec = sec;
      sound.play('countdown');
    }
  }

  render(ts, dt) {
    const c = this.c2d;
    const W = 1920;
    const H = 1080;
    const now = this.serverNow();
    const time = ts / 1000;
    const data = this.state;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, W, H);
    if (!data) {
      this.drawBackdrop(c, time, true);
      drawText(c, '正在进入证券交易所休息室…', 960, 540, { size: 28, weight: 800, color: '#182B45', align: 'center' });
      c.restore();
      return;
    }
    this.drawBackdrop(c, time, false);

    // 准备区光圈：倒计时/准备中脉冲
    this.drawReadyZone(c, time, data);
    // 道具（地面）
    for (const pr of data.props || []) {
      this.drawProp(c, pr, time);
    }

    // 玩家（按 y 排序）
    const sorted = [...data.players].sort((a, b) => a.y - b.y);
    for (const p of sorted) {
      const target = { x: p.x, y: p.y };
      let rp = this.renderPos.get(p.id);
      if (!rp) {
        rp = { x: p.x, y: p.y };
        this.renderPos.set(p.id, rp);
      } else {
        const k = 1 - Math.pow(0.0005, dt);
        rp.x = lerp(rp.x, target.x, k);
        rp.y = lerp(rp.y, target.y, k);
      }
      p._rx = rp.x;
      p._ry = rp.y;
      this.drawPlayer(c, p, data, time, now);
    }
    // 投掷物
    for (const pr of data.projectiles || []) {
      this.drawProjectile(c, pr, now);
    }
    // 命中爆点
    this.drawBursts(c, time);
    // 表情气泡（在玩家之上）
    for (const p of sorted) {
      if (p.emote && p.emote.until > now) this.drawEmote(c, p, now);
    }
    // 准星 / 抛物线预览
    this.drawAim(c, data, time, now);

    // 角落提示
    if (data.countdownEndsAt) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 5);
      fillRound(c, 720, 104, 480, 44, 22, 'rgba(15,23,42,0.88)', withAlpha('#FBBF24', 0.5 + pulse * 0.35), 1.4);
      drawText(c, '全员准备达标 · 3 秒倒计时中', 960, 127, { size: 16, weight: 800, color: '#FBBF24', align: 'center' });
    }
    c.restore();
  }

  drawBackdrop(c, time, loading) {
    // 墙体背景
    const bg = c.createLinearGradient(0, 0, 0, 1080);
    bg.addColorStop(0, '#0D1B30');
    bg.addColorStop(0.18, '#12243C');
    bg.addColorStop(0.19, '#DCE9F3');
    bg.addColorStop(0.7, '#E8F1F7');
    bg.addColorStop(1, '#D3E2ED');
    c.fillStyle = bg;
    c.fillRect(0, 0, 1920, 1080);
    // 顶部墙面装饰
    c.save();
    c.fillStyle = '#0B1729';
    c.fillRect(0, 0, 1920, 126);
    const glow = c.createLinearGradient(0, 80, 0, 130);
    glow.addColorStop(0, 'rgba(251,191,36,0.0)');
    glow.addColorStop(1, 'rgba(251,191,36,0.12)');
    c.fillStyle = glow;
    c.fillRect(0, 80, 1920, 50);
    c.strokeStyle = 'rgba(251,191,36,0.35)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, 128);
    c.lineTo(1920, 128);
    c.stroke();
    c.restore();

    // 走廊/墙面几何装饰
    c.save();
    c.globalAlpha = 0.7;
    for (let i = 0; i < 9; i++) {
      c.fillStyle = i % 3 === 0 ? '#FBBF24' : i % 3 === 1 ? '#22D3EE' : '#8B5CF6';
      c.globalAlpha = 0.22;
      c.beginPath();
      c.roundRect(150 + i * 200, 100, 120, 8, 4);
      c.fill();
    }
    c.restore();
    // 地板
    const fx = 60;
    const fy = 130;
    const fw = 1800;
    const fh = 850;
    c.save();
    roundRect(c, fx, fy, fw, fh, 34);
    c.clip();
    const fg = c.createLinearGradient(fx, fy, fx + fw, fy + fh);
    fg.addColorStop(0, '#F9FCFE');
    fg.addColorStop(0.5, '#F1F7FB');
    fg.addColorStop(1, '#E3EEF6');
    c.fillStyle = fg;
    c.fillRect(fx, fy, fw, fh);
    // 网格
    const gx0 = 100;
    for (let gx = fx + 24; gx < fx + fw; gx += 64) {
      c.strokeStyle = 'rgba(65, 105, 140, 0.09)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(gx, fy);
      c.lineTo(gx, fy + fh);
      c.stroke();
    }
    for (let gy = fy + 24; gy < fy + fh; gy += 64) {
      c.strokeStyle = 'rgba(65, 105, 140, 0.09)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(fx, gy);
      c.lineTo(fx + fw, gy);
      c.stroke();
    }
    // 中心大圆装饰
    c.save();
    c.translate(960, 590);
    c.strokeStyle = 'rgba(35, 84, 120, 0.10)';
    c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, 430, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(35, 84, 120, 0.07)';
    c.setLineDash([5, 12]);
    c.beginPath(); c.arc(0, 0, 480, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    // 扇形刻度
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      c.beginPath();
      c.moveTo(Math.cos(a) * 458, Math.sin(a) * 458);
      c.lineTo(Math.cos(a) * (i % 6 === 0 ? 504 : 478), Math.sin(a) * (i % 6 === 0 ? 504 : 478));
      c.strokeStyle = 'rgba(35,84,120,0.12)';
      c.lineWidth = i % 6 === 0 ? 2.5 : 1.5;
      c.stroke();
    }
    c.restore();
    // 地板标线
    c.strokeStyle = 'rgba(35,84,120,0.13)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(140, 590); c.lineTo(400, 590);
    c.moveTo(1520, 590); c.lineTo(1780, 590);
    c.stroke();
    drawText(c, 'TRADING FLOOR  ·  A 区', 150, 580, { size: 11, weight: 800, color: 'rgba(35,84,120,0.42)', letterSpacing: 2, numeric: true });
    drawText(c, 'TRADING FLOOR  ·  B 区', 1768, 580, { size: 11, weight: 800, color: 'rgba(35,84,120,0.42)', letterSpacing: 2, align: 'right', numeric: true });
    // 地板四角装饰
    c.strokeStyle = 'rgba(251,191,36,0.35)';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(fx + 26, fy + 62); c.lineTo(fx + 26, fy + 26); c.lineTo(fx + 62, fy + 26);
    c.moveTo(fx + fw - 62, fy + 26); c.lineTo(fx + fw - 26, fy + 26); c.lineTo(fx + fw - 26, fy + 62);
    c.moveTo(fx + 26, fy + fh - 62); c.lineTo(fx + 26, fy + fh - 26); c.lineTo(fx + 62, fy + fh - 26);
    c.moveTo(fx + fw - 62, fy + fh - 26); c.lineTo(fx + fw - 26, fy + fh - 26); c.lineTo(fx + fw - 26, fy + fh - 62);
    c.stroke();
    c.restore();
    // 地板外边框
    fillRound(c, fx, fy, fw, fh, 34, null, 'rgba(35,84,120,0.22)', 2);
    // 投影
    c.save();
    const sh = c.createLinearGradient(0, 980, 0, 1040);
    sh.addColorStop(0, 'rgba(10,25,45,0.20)');
    sh.addColorStop(1, 'rgba(10,25,45,0)');
    c.fillStyle = sh;
    c.fillRect(60, 980, 1800, 70);
    c.restore();
  }

  drawReadyZone(c, time, data) {
    const cx = 960;
    const cy = 590;
    const active = !!data.countdownEndsAt;
    const anyReady = data.readyCount > 0;
    const pulse = 0.5 + 0.5 * Math.sin(time * (active ? 5 : 2.2));
    c.save();
    c.translate(cx, cy);
    // 中心光晕
    const rg = c.createRadialGradient(0, 0, 20, 0, 0, 190);
    rg.addColorStop(0, active ? `rgba(251,191,36,${0.22 + pulse * 0.1})` : 'rgba(251,191,36,0.10)');
    rg.addColorStop(1, 'rgba(251,191,36,0)');
    c.fillStyle = rg;
    c.beginPath();
    c.arc(0, 0, 190, 0, Math.PI * 2);
    c.fill();
    // 外圈
    c.strokeStyle = active ? `rgba(245,158,11,${0.65 + pulse * 0.3})` : 'rgba(35,84,120,0.26)';
    c.lineWidth = active ? 5 : 3;
    c.beginPath();
    c.arc(0, 0, 152, 0, Math.PI * 2);
    c.stroke();
    // 虚线旋转环
    c.save();
    c.rotate(time * 0.4);
    c.strokeStyle = active ? 'rgba(251,191,36,0.85)' : 'rgba(34,160,190,0.55)';
    c.lineWidth = 3;
    c.setLineDash([18, 16]);
    c.beginPath();
    c.arc(0, 0, 172, 0, Math.PI * 2);
    c.stroke();
    c.restore();
    // 内圈
    c.strokeStyle = 'rgba(35,84,120,0.18)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(0, 0, 128, 0, Math.PI * 2);
    c.stroke();
    // 四向箭头
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const px = Math.cos(a) * 200;
      const py = Math.sin(a) * 200;
      drawIcon(c, 'chevronDown', px, py, 16, active ? 'rgba(245,158,11,0.8)' : 'rgba(35,84,120,0.35)', {});
    }
    c.restore();
    // 文案
    drawText(c, '准 备 确 认 区', cx, cy - 22, { size: 28, weight: 900, color: active ? '#B45309' : '#1E3A5F', align: 'center', letterSpacing: 4 });
    drawText(c, active ? 'READY · 开局倒计时中' : 'READY ZONE · 站在这里，准备开战', cx, cy + 12, { size: 12, weight: 800, color: active ? '#B45309' : 'rgba(30,58,95,0.6)', align: 'center', letterSpacing: 2, numeric: true });
    const dots = data.readyCount || 0;
    for (let i = 0; i < 10; i++) {
      c.beginPath();
      c.arc(cx - 61 + i * 13.5, cy + 42, 3.6, 0, Math.PI * 2);
      c.fillStyle = i < dots ? (active ? '#F59E0B' : '#10B981') : 'rgba(35,84,120,0.18)';
      c.fill();
    }
    drawText(c, `已准备 ${dots} / 10`, cx, cy + 64, { size: 11, weight: 700, color: active ? '#B45309' : 'rgba(30,58,95,0.7)', align: 'center', numeric: true });
  }

  drawProp(c, pr, time) {
    const bob = Math.sin(time * 2.2 + pr.phase) * 4;
    const x = pr.x;
    const y = pr.y;
    const def = PROPS[pr.type] || PROPS.dabing;
    c.save();
    // 影子
    c.beginPath();
    c.ellipse(x, y + 26, 22, 8, 0, 0, Math.PI * 2);
    c.fillStyle = 'rgba(15,35,60,0.18)';
    c.fill();
    // 光晕
    c.beginPath();
    c.arc(x, y + bob, 32, 0, Math.PI * 2);
    const rg = c.createRadialGradient(x, y + bob, 4, x, y + bob, 36);
    rg.addColorStop(0, withAlpha(def.color, 0.32));
    rg.addColorStop(1, withAlpha(def.color, 0));
    c.fillStyle = rg;
    c.fill();
    // 圆底
    c.beginPath();
    c.arc(x, y + bob, 26, 0, Math.PI * 2);
    c.fillStyle = '#FFFFFF';
    c.fill();
    c.strokeStyle = withAlpha(def.color, 0.85);
    c.lineWidth = 2.5;
    c.stroke();
    drawIcon(c, def.icon, x, y + bob, 34, def.color, { accent: '#FFFFFF' });
    // 名称
    const tw = measureLabel(c, def.label, 10, 700) + 14;
    fillRound(c, x - tw / 2, y + 34, tw, 18, 9, 'rgba(15,28,48,0.82)');
    drawText(c, def.label, x, y + 43.5, { size: 10, weight: 700, color: '#F8FAFC', align: 'center' });
    c.restore();
  }

  drawPlayer(c, p, data, time, now) {
    const img = getImage(avatarSrc(p));
    const x = p._rx ?? p.x;
    const y = p._ry ?? p.y;
    const stunned = p.stunUntil > now;
    const isMe = p.id === this.playerId;
    const hovered = isMe && this.mouse.inside && Math.hypot(this.mouse.x - x, this.mouse.y - y) < 46;
    const remSquash = Math.max(0, (p.squashUntil || 0) - now);
    const squash = remSquash > 0 ? 1 + 0.22 * Math.sin((remSquash / 430) * Math.PI) : 1;
    const radius = 32;
    c.save();
    // 影子
    c.beginPath();
    c.ellipse(x, y + 34, 26, 9, 0, 0, Math.PI * 2);
    c.fillStyle = 'rgba(12,28,48,0.24)';
    c.fill();
    // 选中/自己光圈
    if (isMe) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 4);
      c.beginPath();
      c.arc(x, y - (stunned ? 2 : 0), radius + 8 + pulse * 3, 0, Math.PI * 2);
      c.strokeStyle = `rgba(245,158,11,${0.55 + pulse * 0.3})`;
      c.lineWidth = 3;
      c.stroke();
    } else if (hovered) {
      c.beginPath();
      c.arc(x, y, radius + 6, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(245,158,11,0.5)';
      c.lineWidth = 2;
      c.stroke();
    }
    // 眩晕 wobble
    const wobble = stunned ? Math.sin(time * 22) * 3 : 0;
    c.translate(x + wobble, y);
    c.scale(1 / Math.sqrt(squash), squash);
    // 头像
    c.beginPath();
    c.arc(0, 0, radius + 3, 0, Math.PI * 2);
    c.fillStyle = '#FFFFFF';
    c.fill();
    drawAvatar(c, img, 0, 0, radius, isMe ? '#F59E0B' : p.color, { ring: isMe ? 4 : 3.2, bg: '#E8F1F7' });
    // 携带道具
    if (p.carrying) {
      const def = PROPS[p.carrying] || PROPS.dabing;
      c.beginPath();
      c.arc(radius - 3, -radius + 3, 15, 0, Math.PI * 2);
      c.fillStyle = '#FFFFFF';
      c.fill();
      c.strokeStyle = withAlpha(def.color, 0.9);
      c.lineWidth = 2;
      c.stroke();
      drawIcon(c, def.icon, radius - 3, -radius + 3, 20, def.color);
    }
    // 房主皇冠
    if (p.host) {
      drawIcon(c, 'crown', -radius + 2, -radius - 5, 20, '#FBBF24');
    }
    // 准备标记
    if (p.ready) {
      c.beginPath();
      c.arc(radius - 4, radius - 4, 11, 0, Math.PI * 2);
      c.fillStyle = '#10B981';
      c.fill();
      c.strokeStyle = '#FFFFFF';
      c.lineWidth = 2;
      c.stroke();
      drawIcon(c, 'check', radius - 4, radius - 4, 12, '#FFFFFF');
    }
    c.restore();

    // 名字条
    const nameText = p.name + (isMe ? '（你）' : '');
    const tw = Math.min(150, measureLabel(c, nameText, 12, 800) + 24);
    fillRound(c, x - tw / 2, y + 40, tw, 24, 12, isMe ? 'rgba(245,158,11,0.96)' : 'rgba(15,28,48,0.88)', isMe ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.16)', 1);
    drawText(c, nameText, x, y + 52.5, { size: 12, weight: 800, color: isMe ? '#20140A' : '#F8FAFC', align: 'center', maxWidth: tw - 10 });
    if (p.host) {
      drawText(c, '房主', x + tw / 2 + 18, y + 52, { size: 9, weight: 700, color: '#8A6B3B', align: 'center' });
    }
    // 眩晕星星
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const a = time * 6 + (i * Math.PI * 2) / 3;
        const sx = x + Math.cos(a) * 26;
        const sy = y - 34 + Math.sin(a) * 9;
        drawIcon(c, i === 1 ? 'star' : 'spark', sx, sy, 15, i === 1 ? '#FBBF24' : '#FFE066');
      }
      fillRound(c, x - 27, y - 56, 54, 20, 10, 'rgba(15,28,48,0.75)');
      drawText(c, '眩晕中…', x, y - 45.5, { size: 9.5, weight: 700, color: '#FDE68A', align: 'center' });
    }
    // 命中得分（小星）
    if (p.score > 0) {
      drawIcon(c, 'star', x - radius - 13, y - 20, 13, '#F59E0B');
      drawText(c, String(p.score), x - radius - 13, y - 6, { size: 9, weight: 800, color: '#8A6B3B', align: 'center', numeric: true });
    }
  }

  drawEmote(c, p, now) {
    const x = p._rx ?? p.x;
    const y = p._ry ?? p.y;
    const remain = p.emote.until - now;
    const alpha = clamp(remain / 350, 0, 1);
    const pop = clamp((1500 - remain) / 160, 0, 1);
    const text = p.emote.text || '已老实';
    c.save();
    c.globalAlpha = alpha;
    const tw = Math.max(70, measureLabel(c, text, 13, 800) + 28);
    const h = 34;
    const bx = x - tw / 2;
    const by = y - 84 - (1 - easeOutCubic(pop)) * 10;
    // 气泡
    fillRound(c, bx, by, tw, h, 14, '#FFFFFF', 'rgba(15,28,48,0.35)', 2);
    // 小尾巴
    c.beginPath();
    c.moveTo(x - 7, by + h - 2);
    c.lineTo(x, by + h + 9);
    c.lineTo(x + 7, by + h - 2);
    c.closePath();
    c.fillStyle = '#FFFFFF';
    c.fill();
    c.strokeStyle = 'rgba(15,28,48,0.35)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x - 7, by + h);
    c.lineTo(x, by + h + 9);
    c.lineTo(x + 7, by + h);
    c.stroke();
    drawText(c, text, x, by + h / 2 + 0.5, { size: 13, weight: 800, color: '#182B45', align: 'center' });
    c.restore();
  }

  drawProjectile(c, pr, now) {
    const total = Math.max(1, pr.endAt - pr.startAt);
    const t = clamp((now - pr.startAt) / total, 0, 1);
    if (t <= 0 || t >= 1) return;
    const def = PROPS[pr.type] || PROPS.dabing;
    const drawAt = (tt, alpha, size) => {
      const x = lerp(pr.fromX, pr.toX, tt);
      const y = lerp(pr.fromY, pr.toY, tt);
      const arc = Math.sin(Math.PI * tt) * 80;
      c.save();
      c.globalAlpha = alpha;
      // 地面影子
      c.beginPath();
      c.ellipse(x, y, 14 + arc * 0.06, 5 + arc * 0.02, 0, 0, Math.PI * 2);
      c.fillStyle = 'rgba(15,35,60,0.14)';
      c.fill();
      // 拖尾
      c.beginPath();
      c.arc(x, y - arc, size, 0, Math.PI * 2);
      c.fillStyle = '#FFFFFF';
      c.fill();
      c.strokeStyle = withAlpha(def.color, 0.9);
      c.lineWidth = 2.5;
      c.stroke();
      drawIcon(c, def.icon, x, y - arc, size * 1.3, def.color);
      c.restore();
    };
    drawAt(Math.max(0, t - 0.13), 0.18, 17);
    drawAt(Math.max(0, t - 0.07), 0.32, 19);
    drawAt(t, 1, 21);
    // 目标落点提示
    c.save();
    c.globalAlpha = 0.5;
    c.beginPath();
    c.arc(pr.toX, pr.toY, 10 + Math.sin(now / 60) * 2, 0, Math.PI * 2);
    c.strokeStyle = withAlpha(def.color, 0.7);
    c.lineWidth = 2;
    c.stroke();
    c.restore();
  }

  drawBursts(c, time) {
    const now = performance.now();
    for (const b of this.bursts) {
      const t = (now - b.start) / 520;
      if (t < 0 || t > 1) continue;
      c.save();
      c.globalAlpha = 1 - t;
      c.beginPath();
      c.arc(b.x, b.y, 18 + t * 46, 0, Math.PI * 2);
      c.strokeStyle = '#F59E0B';
      c.lineWidth = 4 * (1 - t) + 1;
      c.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + t * 2;
        const r = 24 + t * 58;
        drawIcon(c, 'spark', b.x + Math.cos(a) * r, b.y + Math.sin(a) * r, 12 * (1 - t * 0.5), i % 2 ? '#FBBF24' : '#FB923C');
      }
      c.restore();
    }
    this.bursts = this.bursts.filter((b) => now - b.start < 540);
  }

  drawAim(c, data, time, now) {
    const me = data.players.find((p) => p.id === this.playerId);
    if (!me || !this.mouse.inside || this.overlayOpen()) return;
    const mx = this.mouse.x;
    const my = this.mouse.y;
    const x = me._rx ?? me.x;
    const y = me._ry ?? me.y;
    c.save();
    if (me.carrying) {
      const def = PROPS[me.carrying] || PROPS.dabing;
      // 抛物线预览
      c.setLineDash([6, 8]);
      c.strokeStyle = withAlpha(def.color, 0.85);
      c.lineWidth = 2.4;
      c.beginPath();
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const px = lerp(x, mx, t);
        const py = lerp(y - 20, my, t) - Math.sin(Math.PI * t) * 70;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.stroke();
      c.setLineDash([]);
      // 落点圈
      c.beginPath();
      c.arc(mx, my, 16 + Math.sin(time * 5) * 2.5, 0, Math.PI * 2);
      c.strokeStyle = withAlpha(def.color, 0.9);
      c.lineWidth = 2.4;
      c.stroke();
      c.beginPath();
      c.moveTo(mx - 22, my); c.lineTo(mx - 8, my);
      c.moveTo(mx + 8, my); c.lineTo(mx + 22, my);
      c.moveTo(mx, my - 22); c.lineTo(mx, my - 8);
      c.moveTo(mx, my + 8); c.lineTo(mx, my + 22);
      c.stroke();
      fillRound(c, mx - 26, my - 44, 52, 20, 10, 'rgba(15,28,48,0.86)');
      drawText(c, '点击投掷', mx, my - 33.5, { size: 9.5, weight: 700, color: '#FDE68A', align: 'center' });
    } else {
      // 淡准星
      c.strokeStyle = 'rgba(35,84,120,0.35)';
      c.lineWidth = 1.8;
      c.beginPath();
      c.arc(mx, my, 12, 0, Math.PI * 2);
      c.moveTo(mx - 18, my); c.lineTo(mx - 6, my);
      c.moveTo(mx + 6, my); c.lineTo(mx + 18, my);
      c.moveTo(mx, my - 18); c.lineTo(mx, my - 6);
      c.moveTo(mx, my + 6); c.lineTo(mx, my + 18);
      c.stroke();
    }
    c.restore();
  }
}

function measureLabel(c, text, size, weight) {
  c.save();
  c.font = `${weight} ${size}px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`;
  const w = c.measureText(String(text)).width;
  c.restore();
  return w;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function iconSvg(name) {
  if (name === 'check') return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>';
  if (name === 'flag') return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v18M6 4h11l-2 4 2 4H6"/></svg>';
  return '';
}

import { RULE_IMAGES } from './assets.js';
import { sound } from './audio.js';
import { currentTheme, cycleTheme, onThemeChange } from './theme.js';
import { fetchRoomSummary, uploadAvatar } from './net.js';

const RANDOM_NAMES = ['天台常客', '涨停敢死队', '理性梭哈人', '资本新贵', 'K线观察员', '退堂鼓艺术家', '盘口猎手', '价值投资鬼才', '满仓踏空人', '稳健小韭菜'];
const AUTO_MS = 4600;

export class TitleScreen {
  constructor(el, ctx) {
    this.ctx = ctx;
    this.root = el;
    this.canvas = el.querySelector('#title-canvas');
    this.c2d = this.canvas.getContext('2d');
    this.active = false;
    this.raf = null;
    this.t0 = performance.now();
    this.avatarDataUrl = null;
    this.avatarFileName = '';
    this.mode = 'create';
    this.joinCode = null;
    this.roomSummary = null;
    this.carousel = { open: false, index: 0, mode: 'intro', timer: null, done: null, elapsed: 0, lastTs: 0, running: false };
    this._bound = {
      loop: this.loop.bind(this),
      keydown: this.onKeyDown.bind(this),
    };
    this._bind();
    this._unsubTheme = onThemeChange(() => {
      this._syncLabels();
      this._syncSoundLabels();
    });
    this._syncLabels();
    this._syncSoundLabels();
    // 预加载轮播图
    RULE_IMAGES.forEach((src) => {
      const img = new Image();
      img.src = src;
    });
  }

  _bind() {
    const q = (s) => this.root.querySelector(s);
    q('#btn-start').addEventListener('click', () => {
      sound.play('click');
      this.openCharModal({ mode: this.pendingJoinCode ? 'join' : 'create', roomCode: this.pendingJoinCode || null });
    });
    q('#btn-rules').addEventListener('click', () => {
      sound.play('click');
      this.openCarousel('replay');
    });
    q('#btn-rules-2').addEventListener('click', () => {
      sound.play('click');
      this.openCarousel('replay');
    });
    q('#btn-theme').addEventListener('click', () => {
      sound.play('click');
      const t = cycleTheme();
      this.ctx.toast?.(`地图主题：${t.name}`, 'info');
    });
    q('#btn-sound').addEventListener('click', () => {
      const on = sound.toggle();
      this._syncSoundLabels();
      sound.play('click');
      this.ctx.onSoundChange?.(on);
    });
    q('#btn-join').addEventListener('click', () => {
      sound.play('click');
      this.openJoinModal();
    });
    q('#title-room-hint')?.addEventListener('click', () => this.openJoinModal());
    // 轮播
    q('#carousel-skip').addEventListener('click', () => { sound.play('click'); this.closeCarousel({ skipped: true }); });
    q('#carousel-prev').addEventListener('click', () => { sound.play('click'); this.goSlide(this.carousel.index - 1, true); });
    q('#carousel-next').addEventListener('click', () => { sound.play('click'); this.goSlide(this.carousel.index + 1, true); });
    q('#carousel-cta').addEventListener('click', () => {
      sound.play('click');
      if (this.carousel.mode === 'intro' && this.carousel.index >= 2) this.closeCarousel({ skipped: false });
      else if (this.carousel.mode === 'intro') this.goSlide(this.carousel.index + 1, true);
      else this.closeCarousel({ skipped: true });
    });
    q('#carousel-dots').addEventListener('click', (ev) => {
      const dot = ev.target.closest('[data-slide]');
      if (dot) { sound.play('click'); this.goSlide(Number(dot.dataset.slide), true); }
    });
    // 角色弹窗
    q('#char-close').addEventListener('click', () => { sound.play('click'); this.closeCharModal(); });
    q('#char-modal').addEventListener('pointerdown', (ev) => {
      if (ev.target === q('#char-modal')) this.closeCharModal();
    });
    q('#btn-random-name').addEventListener('click', () => {
      sound.play('click');
      const input = q('#name-input');
      input.value = this._randomName();
      this._updateIdentityPreview();
      input.focus();
      input.select();
      this._clearError();
    });
    q('#name-input').addEventListener('input', () => {
      if (q('#name-input').value.length > 12) q('#name-input').value = q('#name-input').value.slice(0, 12);
      this._clearError();
      this._updateIdentityPreview();
    });
    q('#name-input').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        this.submitChar();
      }
    });
    q('#speed-standard').addEventListener('click', () => { sound.play('click'); this.setSpeed('standard'); });
    q('#speed-fast').addEventListener('click', () => { sound.play('click'); this.setSpeed('fast'); });
    q('#char-submit').addEventListener('click', () => { sound.play('click'); this.submitChar(); });
    q('#char-solo').addEventListener('click', () => { sound.play('click'); this.submitChar(true); });
    this._bindAvatarUploader();
    // 加入房间弹窗
    q('#join-close').addEventListener('click', () => { sound.play('click'); this.closeJoinModal(); });
    q('#join-modal').addEventListener('pointerdown', (ev) => {
      if (ev.target === q('#join-modal')) this.closeJoinModal();
    });
    q('#join-confirm').addEventListener('click', () => { sound.play('click'); this.confirmJoin(); });
    q('#join-code-input').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); this.confirmJoin(); }
      if (ev.key === 'Escape') { ev.preventDefault(); this.closeJoinModal(); }
    });
    q('#join-code-input').addEventListener('input', () => {
      const inp = q('#join-code-input');
      inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      q('#join-error').textContent = '';
    });
    window.addEventListener('keydown', this._bound.keydown);
  }

  _syncLabels() {
    const theme = currentTheme();
    const btn = this.root.querySelector('#btn-theme');
    if (btn) btn.textContent = `地图主题 · ${theme?.name || '深海金环'}`;
    this._syncSoundLabels();
    this._syncTitleButton();
  }

  _syncSoundLabels() {
    const btn = this.root.querySelector('#btn-sound');
    if (btn) btn.textContent = `音效 · ${sound.enabled ? '开' : '关'}`;
  }

  _syncTitleButton() {
    const label = this.root.querySelector('#btn-start-label');
    const sub = this.root.querySelector('#btn-start-sub');
    const hint = this.root.querySelector('#title-room-hint');
    const code = this.pendingJoinCode;
    if (label) label.textContent = code ? `加入房间 · ${code}` : '开始游戏';
    if (sub) sub.textContent = code ? '用房间号与好友会合，AI 自动补位' : '创建房间 / 单人即可开局，AI 自动补位';
    if (hint) {
      hint.textContent = code ? `当前邀请房间：${code} · 点击更换房间号` : '有房间号？点此加入';
      hint.classList.toggle('hidden', !code);
    }
  }

  setActive(v) {
    this.active = !!v;
    if (v) {
      this.t0 = performance.now() - 6000;
      if (!this.raf) this.raf = requestAnimationFrame(this._bound.loop);
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }

  // ───────────────────────── 开场自助上传：头像 + 姓名 ─────────────────────────

  _bindAvatarUploader() {
    const q = (s) => this.root.querySelector(s);
    const file = q('#avatar-file');
    const openPicker = () => {
      if (this.busy) return;
      file?.click();
    };
    q('#avatar-preview-btn')?.addEventListener('click', () => { sound.play('click'); openPicker(); });
    q('#avatar-upload-btn')?.addEventListener('click', () => { sound.play('click'); openPicker(); });
    file?.addEventListener('change', () => {
      const f = file.files?.[0];
      if (f) this._handleAvatarFile(f);
      file.value = '';
    });
    q('#avatar-reset-btn')?.addEventListener('click', () => {
      sound.play('click');
      this.avatarDataUrl = null;
      this.avatarFileName = '';
      this._clearError();
      this._updateIdentityPreview();
    });
    const previewBtn = q('#avatar-preview-btn');
    if (previewBtn) {
      previewBtn.addEventListener('dragover', (ev) => { ev.preventDefault(); previewBtn.classList.add('is-dragover'); });
      previewBtn.addEventListener('dragleave', () => previewBtn.classList.remove('is-dragover'));
      previewBtn.addEventListener('drop', (ev) => {
        ev.preventDefault();
        previewBtn.classList.remove('is-dragover');
        const f = ev.dataTransfer?.files?.[0];
        if (f) this._handleAvatarFile(f);
      });
    }
  }

  _resetAvatarState() {
    this.avatarDataUrl = null;
    this.avatarFileName = '';
    const f = this.root.querySelector('#avatar-file');
    if (f) f.value = '';
    this.root.querySelector('#avatar-reset-btn')?.classList.add('hidden');
    this.root.querySelector('#avatar-preview-btn')?.classList.remove('is-dragover');
  }

  async _handleAvatarFile(file) {
    if (this.busy) return;
    this._clearError();
    try {
      if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        throw new Error('头像仅支持 PNG / JPG / WebP 图片');
      }
      if (file.size > 8 * 1024 * 1024) {
        throw new Error('图片文件过大，请选择 8MB 以内的图片');
      }
      this._setAvatarStatus('正在读取并裁切头像…');
      const dataUrl = await this._fileToSquareDataUrl(file);
      if (!dataUrl) throw new Error('图片处理失败，请换一张图片重试');
      this.avatarDataUrl = dataUrl;
      this.avatarFileName = String(file.name || '').slice(0, 80);
      this._updateIdentityPreview();
    } catch (err) {
      this.avatarDataUrl = null;
      this.avatarFileName = '';
      this._updateIdentityPreview();
      this._setError(err.message || '头像读取失败，请换一张图片');
    }
  }

  /** 读取本地图片，居中裁成 512×512 方形 WebP，统一圆形头像展示 */
  async _fileToSquareDataUrl(file) {
    let bitmap = null;
    try {
      if (window.createImageBitmap) bitmap = await createImageBitmap(file);
    } catch {
      bitmap = null;
    }
    if (!bitmap) {
      bitmap = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片无法解码，请换一张图片')); };
        img.src = url;
      });
    }
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext('2d');
    c.fillStyle = '#0B1428';
    c.fillRect(0, 0, size, size);
    const sw = bitmap.width || bitmap.naturalWidth || 0;
    const sh = bitmap.height || bitmap.naturalHeight || 0;
    if (!sw || !sh) throw new Error('图片尺寸无效，请换一张图片');
    const side = Math.min(sw, sh);
    c.drawImage(bitmap, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, size, size);
    bitmap.close?.();
    const dataUrl = canvas.toDataURL('image/webp', 0.9);
    if (!dataUrl || dataUrl.length < 100) throw new Error('图片处理失败，请换一张图片');
    return dataUrl;
  }

  /** 未上传本地图片时，用昵称首字生成专属头像（同样走 /api/avatars 上传接口） */
  _makeInitialsAvatar(name, size = 256) {
    const text = String(name || '').trim() || '玩家';
    const chars = [...text].filter((ch) => !/[\s\d_\-]/.test(ch));
    const glyph = (chars.length ? chars.slice(0, 2) : [...text].slice(0, 2)).join('') || '玩';
    const palettes = [
      ['#F59E0B', '#B45309'],
      ['#22D3EE', '#0E7490'],
      ['#A78BFA', '#6D28D9'],
      ['#FB7185', '#9F1239'],
      ['#34D399', '#047857'],
      ['#60A5FA', '#1D4ED8'],
    ];
    let hash = 0;
    for (const ch of text) hash = (Math.imul(hash, 31) + ch.codePointAt(0)) >>> 0;
    const [c1, c2] = palettes[hash % palettes.length];
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext('2d');
    const g = c.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
    // 柔和装饰圆 + 内环
    c.globalAlpha = 0.18;
    c.fillStyle = '#FFFFFF';
    c.beginPath(); c.arc(size * 0.82, size * 0.18, size * 0.34, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(size * 0.12, size * 0.9, size * 0.28, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = size * 0.012;
    c.beginPath(); c.arc(size / 2, size / 2, size * 0.43, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#FFFFFF';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `900 ${size * 0.38}px "Microsoft YaHei UI","PingFang SC",sans-serif`;
    c.shadowColor = 'rgba(0,0,0,0.28)';
    c.shadowBlur = size * 0.03;
    c.shadowOffsetY = size * 0.012;
    c.fillText(glyph, size / 2, size / 2 + size * 0.015);
    return canvas.toDataURL('image/png');
  }

  _setAvatarStatus(text) {
    const el = this.root.querySelector('#avatar-status');
    if (el) el.textContent = text;
  }

  _updateIdentityPreview() {
    const q = (s) => this.root.querySelector(s);
    const input = q('#name-input');
    const name = (input?.value || '').trim() || '未命名玩家';
    const img = q('#avatar-preview');
    const ph = q('#avatar-placeholder');
    const status = q('#avatar-status');
    const reset = q('#avatar-reset-btn');
    const previewBtn = q('#avatar-preview-btn');
    let src = this.avatarDataUrl;
    if (!src) {
      try {
        src = this._makeInitialsAvatar(name, 256);
      } catch {
        src = null;
      }
    }
    if (img && src) {
      if (img.getAttribute('src') !== src) img.src = src;
      img.hidden = false;
      ph?.classList.add('hidden');
      previewBtn?.classList.add('has-avatar');
    } else if (img) {
      img.hidden = true;
      ph?.classList.remove('hidden');
      previewBtn?.classList.remove('has-avatar');
    }
    reset?.classList.toggle('hidden', !this.avatarDataUrl);
    if (status) {
      status.textContent = this.avatarDataUrl
        ? `已选择本地头像${this.avatarFileName ? `（${this.avatarFileName}）` : ''} · 提交入场时自动上传`
        : `当前：昵称首字头像「${name}」· 提交入场时自动上传；点击左侧或“选择本地图片”可替换`;
    }
    const info = q('#char-selected');
    if (info) {
      const safe = name.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
      const kind = this.avatarDataUrl ? '本地自上传头像 · 待提交上传' : '昵称首字头像 · 自动生成';
      info.innerHTML = `身份：<strong>${safe}</strong> <span class="dot" style="background:${this.avatarDataUrl ? '#22D3EE' : '#FBBF24'}"></span> <em>${kind}</em>`;
    }
  }

  _randomName() {
    const base = RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
    const n = Math.floor(Math.random() * 90) + 10;
    return `${base}${n}`;
  }

  setSpeed(speed) {
    this.speed = speed === 'fast' ? 'fast' : 'standard';
    const std = this.root.querySelector('#speed-standard');
    const fast = this.root.querySelector('#speed-fast');
    std?.classList.toggle('active', this.speed === 'standard');
    fast?.classList.toggle('active', this.speed === 'fast');
  }

  _clearError() {
    const e = this.root.querySelector('#char-error');
    if (e) { e.textContent = ''; e.classList.remove('show'); }
  }

  _setError(msg) {
    const e = this.root.querySelector('#char-error');
    if (e) {
      e.textContent = msg || '';
      e.classList.toggle('show', !!msg);
    }
  }

  _setBusy(busy) {
    this.busy = !!busy;
    const q = (s) => this.root.querySelector(s);
    const submit = q('#char-submit');
    const solo = q('#char-solo');
    if (submit) submit.disabled = busy || this.submitBlocked;
    if (solo) solo.disabled = busy || this.submitBlocked;
    for (const sel of ['#avatar-upload-btn', '#avatar-reset-btn']) {
      const el = q(sel);
      if (el) el.disabled = busy;
    }
    const file = q('#avatar-file');
    if (file) file.disabled = busy;
    const preview = q('#avatar-preview-btn');
    if (preview) preview.classList.toggle('is-busy', !!busy);
  }

  // ───────────────────────── 开屏轮播 ─────────────────────────

  openCarousel(mode = 'intro', done = null) {
    const q = (s) => this.root.querySelector(s);
    const box = q('#carousel');
    if (!box) return;
    this.carousel.open = true;
    this.carousel.mode = mode;
    this.carousel.done = done;
    this.carousel.index = 0;
    this.carousel.elapsed = 0;
    this.carousel.lastTs = 0;
    this.carousel.running = true;
    box.classList.remove('hidden');
    box.classList.toggle('is-intro', mode === 'intro');
    q('#carousel-skip').textContent = mode === 'intro' ? '跳过轮播 →' : '关闭规则手册 ✕';
    this.goSlide(0, true);
    this._startCarouselClock();
  }

  _startCarouselClock() {
    if (this.carousel.timer) cancelAnimationFrame(this.carousel.timer);
    const tick = (ts) => {
      if (!this.carousel.open || !this.carousel.running) return;
      if (!this.carousel.lastTs) this.carousel.lastTs = ts;
      const dt = Math.min(80, ts - this.carousel.lastTs);
      this.carousel.lastTs = ts;
      this.carousel.elapsed += dt;
      const idx = this.carousel.index;
      const p = Math.min(1, this.carousel.elapsed / AUTO_MS);
      const pb = this.root.querySelector('#carousel-progress');
      if (pb) pb.style.width = `${p * 100}%`;
      if (idx < 2 && p >= 1) {
        this.goSlide(idx + 1, false);
      }
      if (idx >= 2) {
        const pb2 = this.root.querySelector('#carousel-progress');
        if (pb2) pb2.style.width = '100%';
      }
      this.carousel.timer = requestAnimationFrame(tick);
    };
    this.carousel.timer = requestAnimationFrame(tick);
  }

  goSlide(index, manual = false) {
    const q = (s) => this.root.querySelector(s);
    const n = RULE_IMAGES.length;
    const i = Math.max(0, Math.min(n - 1, index));
    this.carousel.index = i;
    this.carousel.elapsed = 0;
    this.carousel.lastTs = 0;
    const img = q('#carousel-img');
    if (img) {
      img.classList.remove('fade-in');
      void img.offsetWidth;
      img.src = RULE_IMAGES[i];
      img.classList.add('fade-in');
    }
    const dots = this.root.querySelectorAll('#carousel-dots [data-slide]');
    dots.forEach((d, di) => d.classList.toggle('active', di === i));
    const counter = q('#carousel-count');
    if (counter) counter.textContent = `${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}`;
    const labels = ['玩法总览 · 十轮三幕剧', '股市狂飙与黑天鹅崩盘', '掰帮 vs 合帮 · 暗群泄露'];
    const lb = q('#carousel-label');
    if (lb) lb.textContent = labels[i] || '';
    const cta = q('#carousel-cta');
    if (cta) cta.innerHTML = i >= n - 1 ? (this.carousel.mode === 'intro' ? '进入游戏 <span>→</span>' : '关闭规则手册') : '下一张 <span>→</span>';
    const prev = q('#carousel-prev');
    const next = q('#carousel-next');
    if (prev) prev.disabled = i === 0;
    if (next) next.disabled = i === n - 1;
    const progress = q('#carousel-progress');
    if (progress) progress.style.width = '0%';
    if (manual) sound.play('click');
  }

  closeCarousel({ skipped = true } = {}) {
    if (!this.carousel.open) return;
    const q = (s) => this.root.querySelector(s);
    const box = q('#carousel');
    const wasIntro = this.carousel.mode === 'intro';
    this.carousel.open = false;
    this.carousel.running = false;
    if (this.carousel.timer) cancelAnimationFrame(this.carousel.timer);
    this.carousel.timer = null;
    box.classList.add('hidden');
    const done = this.carousel.done;
    this.carousel.done = null;
    if (done && (!wasIntro || !skipped)) done();
  }

  // ───────────────────────── 入场登记：上传头像与姓名 ─────────────────────────

  async openCharModal({ mode = 'create', roomCode = null } = {}) {
    const q = (s) => this.root.querySelector(s);
    this.mode = mode;
    this.joinCode = roomCode ? String(roomCode).toUpperCase() : null;
    this.pendingJoinCode = mode === 'join' ? this.joinCode : null;
    this._syncTitleButton();
    this.roomSummary = null;
    this.submitBlocked = false;
    this._clearError();
    const modal = q('#char-modal');
    modal.classList.remove('hidden');
    const nameInput = q('#name-input');
    if (!nameInput.value.trim()) nameInput.value = this._randomName();
    this._resetAvatarState();
    this._setBusy(false);
    q('#char-title').textContent = mode === 'join' ? `加入房间 · ${this.joinCode}` : '入场登记';
    q('#char-subtitle').textContent = mode === 'join'
      ? '上传你的头像并填写姓名；加入后将自动替换一个 AI 席位，与好友同桌对局。'
      : '开场由你自己上传头像、填写姓名；真人不再从预设角色中选择。';
    q('#char-kicker').textContent = mode === 'join' ? 'JOIN THE TABLE · PROFILE' : 'ENTRY REGISTRATION · PROFILE';
    q('#char-submit').textContent = mode === 'join' ? `加入房间 #${this.joinCode}` : '进入等待大厅';
    const solo = q('#char-solo');
    solo.classList.toggle('hidden', mode === 'join');
    const speedRow = q('#speed-row');
    speedRow.classList.toggle('hidden', mode === 'join');
    const roomChip = q('#char-room-chip');
    roomChip.classList.toggle('hidden', mode !== 'join');
    if (mode === 'join') roomChip.textContent = `房间 #${this.joinCode}`;
    this._updateIdentityPreview();
    if (mode === 'join' && this.joinCode) {
      await this._loadJoinRoom(this.joinCode);
    }
    setTimeout(() => nameInput.focus(), 60);
  }

  async _loadJoinRoom(code) {
    const q = (s) => this.root.querySelector(s);
    this.roomSummary = null;
    this.submitBlocked = false;
    try {
      const summary = await fetchRoomSummary(code);
      this.roomSummary = summary;
      const roomChip = q('#char-room-chip');
      if (roomChip) roomChip.textContent = `房间 #${code} · 真人 ${summary.humansCount}/10 · AI ${summary.botsCount}`;
      if (!summary.canJoin) {
        this.submitBlocked = true;
        let why = '房间当前不可加入';
        if (summary.status !== 'lobby') why = summary.status === 'playing' ? '该房间对局已开始，暂时无法加入' : '该房间对局已结束，无法加入';
        else if (summary.countdownEndsAt) why = '该房间即将开局，无法加入';
        else if (summary.humansCount >= 10) why = '房间已满（10 名真人）';
        this._setError(why);
      } else {
        this._setError('');
      }
      this._setBusy(false);
    } catch (err) {
      this.submitBlocked = true;
      this._setError(err.message || '房间不存在');
      this._setBusy(false);
    }
  }

  closeCharModal() {
    const q = (s) => this.root.querySelector(s);
    q('#char-modal').classList.add('hidden');
    this._setBusy(false);
    if (this.carousel.open) this.closeCarousel({ skipped: true });
  }

  async submitChar(quickStart = false) {
    const q = (s) => this.root.querySelector(s);
    if (this.busy || this.submitBlocked) return;
    const nameRaw = q('#name-input').value || '';
    const name = nameRaw.trim().slice(0, 12);
    if (!name) {
      this._setError('请先输入你的姓名/昵称（最多 12 个字符）');
      q('#name-input').focus();
      return;
    }
    this._clearError();
    this._setBusy(true);
    try {
      // 先走统一头像上传接口：用户选择的本地图片，或按昵称自动生成的首字头像
      const dataUrl = this.avatarDataUrl || this._makeInitialsAvatar(name, 256);
      this._setAvatarStatus(this.avatarDataUrl ? '正在上传自定义头像…' : '正在生成并上传昵称首字头像…');
      const uploaded = await uploadAvatar(dataUrl, this.avatarFileName || 'initials-avatar.png');
      const avatarUrl = uploaded.avatarUrl;
      if (this.mode === 'join') {
        await this.ctx.onJoin?.({ code: this.joinCode, name, avatarUrl });
      } else {
        await this.ctx.onCreate?.({ name, avatarUrl, speed: this.speed || 'standard', quickStart: !!quickStart });
      }
      q('#char-modal').classList.add('hidden');
      this.avatarDataUrl = null;
      this.avatarFileName = '';
      this._setBusy(false);
    } catch (err) {
      this._setError(err.message || '进入房间失败，请重试');
      this._setBusy(false);
      if (!this.avatarDataUrl) this._updateIdentityPreview();
      if (this.mode === 'join' && this.joinCode && /已满|房间|开局|即将|不存在/.test(err.message || '')) {
        this._loadJoinRoom(this.joinCode);
      }
    }
  }

  // ───────────────────────── 加入房间弹窗 ─────────────────────────

  openJoinModal() {
    const q = (s) => this.root.querySelector(s);
    q('#join-modal').classList.remove('hidden');
    q('#join-error').textContent = '';
    const inp = q('#join-code-input');
    if (this.pendingJoinCode) inp.value = this.pendingJoinCode;
    setTimeout(() => inp.focus(), 60);
  }

  closeJoinModal() {
    this.root.querySelector('#join-modal').classList.add('hidden');
  }

  async confirmJoin() {
    const q = (s) => this.root.querySelector(s);
    const code = q('#join-code-input').value.trim().toUpperCase();
    if (code.length < 4) {
      q('#join-error').textContent = '请输入 4 位房间号';
      return;
    }
    q('#join-error').textContent = '正在查找房间…';
    try {
      const summary = await fetchRoomSummary(code);
      this.closeJoinModal();
      this.openCharModal({ mode: 'join', roomCode: code });
      if (!summary.canJoin) {
        // openCharModal 内部会再取一次并展示原因
      }
    } catch (err) {
      q('#join-error').textContent = err.message || '房间不存在，请核对房间号';
    }
  }

  // ───────────────────────── 标题背景动画 ─────────────────────────

  loop(ts) {
    if (!this.active) return;
    this.draw(ts);
    this.raf = requestAnimationFrame(this._bound.loop);
  }

  draw(ts) {
    const c = this.c2d;
    const W = 1920;
    const H = 1080;
    const t = (ts - this.t0) / 1000;
    c.save();
    // 背景
    const bg = c.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#060E1C');
    bg.addColorStop(0.48, '#0A1427');
    bg.addColorStop(1, '#0D1B33');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    // 网格
    c.strokeStyle = 'rgba(148,163,184,0.06)';
    c.lineWidth = 1;
    for (let x = 0; x <= W; x += 64) {
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
    }
    for (let y = 0; y <= H; y += 64) {
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
    }
    // 光晕
    let rg = c.createRadialGradient(1360, 500, 40, 1360, 500, 760);
    rg.addColorStop(0, 'rgba(251,191,36,0.15)');
    rg.addColorStop(0.45, 'rgba(245,158,11,0.06)');
    rg.addColorStop(1, 'rgba(10,20,39,0)');
    c.fillStyle = rg;
    c.fillRect(0, 0, W, H);
    rg = c.createRadialGradient(1680, 180, 20, 1680, 180, 520);
    rg.addColorStop(0, 'rgba(34,211,238,0.14)');
    rg.addColorStop(1, 'rgba(10,20,39,0)');
    c.fillStyle = rg;
    c.fillRect(0, 0, W, H);
    rg = c.createRadialGradient(80, 980, 20, 80, 980, 560);
    rg.addColorStop(0, 'rgba(139,92,246,0.13)');
    rg.addColorStop(1, 'rgba(10,20,39,0)');
    c.fillStyle = rg;
    c.fillRect(0, 0, W, H);

    // 右侧抽象几何：环形棋盘 + 跃升折线
    const cx = 1330;
    const cy = 512;
    c.save();
    c.translate(cx, cy);
    // 外层大环
    c.save();
    c.rotate(t * 0.035);
    c.strokeStyle = 'rgba(251,191,36,0.18)';
    c.lineWidth = 1.5;
    c.beginPath(); c.arc(0, 0, 390, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(148,163,184,0.14)';
    c.setLineDash([2, 10]);
    c.beginPath(); c.arc(0, 0, 410, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    c.restore();
    // 倾斜椭圆轨道
    c.save();
    c.rotate(-0.38 + Math.sin(t * 0.22) * 0.04);
    c.strokeStyle = 'rgba(34,211,238,0.28)';
    c.lineWidth = 2;
    c.beginPath(); c.ellipse(0, 0, 470, 190, 0, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(251,191,36,0.38)';
    c.lineWidth = 3;
    c.beginPath(); c.ellipse(0, 0, 440, 165, 0, -0.35 + Math.sin(t * 0.3) * 0.1, 1.25 + Math.sin(t * 0.3) * 0.1); c.stroke();
    c.strokeStyle = 'rgba(34,211,238,0.5)';
    c.lineWidth = 2;
    c.beginPath(); c.ellipse(0, 0, 440, 165, 0, Math.PI + 0.3, Math.PI * 2 - 0.5); c.stroke();
    c.restore();

    // 主圆环节点（抽象棋盘 28 格）
    c.save();
    c.rotate(t * 0.08);
    const n = 28;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const r = 326;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const major = i % 7 === 0;
      c.save();
      c.translate(x, y);
      c.rotate(a + Math.PI / 2);
      if (major) {
        c.fillStyle = '#0D1A30';
        c.strokeStyle = 'rgba(251,191,36,0.75)';
        c.lineWidth = 2;
        c.beginPath(); c.roundRect(-17, -17, 34, 34, 9); c.fill(); c.stroke();
        c.fillStyle = 'rgba(251,191,36,0.85)';
        c.beginPath(); c.arc(0, 0, 5, 0, Math.PI * 2); c.fill();
      } else {
        c.fillStyle = i % 2 ? 'rgba(34,211,238,0.16)' : 'rgba(251,191,36,0.14)';
        c.strokeStyle = i % 2 ? 'rgba(34,211,238,0.55)' : 'rgba(251,191,36,0.55)';
        c.lineWidth = 1.4;
        c.beginPath(); c.roundRect(-11, -11, 22, 22, 6); c.fill(); c.stroke();
      }
      c.restore();
    }
    // 中间环形
    c.strokeStyle = 'rgba(251,191,36,0.5)';
    c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, 260, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(34,211,238,0.25)';
    c.lineWidth = 1;
    c.beginPath(); c.arc(0, 0, 236, 0, Math.PI * 2); c.stroke();
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2 + t * 0.05;
      c.beginPath();
      c.moveTo(Math.cos(a) * 258, Math.sin(a) * 258);
      c.lineTo(Math.cos(a) * (i % 3 === 0 ? 240 : 248), Math.sin(a) * (i % 3 === 0 ? 240 : 248));
      c.strokeStyle = 'rgba(251,191,36,0.35)';
      c.lineWidth = 1.4;
      c.stroke();
    }
    c.restore();

    // 中央跃升折线与柱状
    c.save();
    c.rotate(-0.035);
    const pts = [];
    for (let i = 0; i < 14; i++) {
      const x = -270 + i * 40;
      const base = 76 - i * 11;
      const wave = Math.sin(i * 0.9 + t * 0.9) * 14;
      pts.push([x, base + wave]);
    }
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.strokeStyle = 'rgba(251,191,36,0.9)';
    c.lineWidth = 3.5;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.shadowColor = 'rgba(251,191,36,0.6)';
    c.shadowBlur = 18;
    c.stroke();
    c.shadowBlur = 0;
    for (let i = 0; i < 9; i++) {
      const x = -252 + i * 58 + Math.sin(t * 0.5 + i) * 3;
      const h = 18 + ((i * 37) % 48);
      const y = -20 - i * 6 + Math.sin(t * 0.8 + i) * 3;
      const up = i % 3 !== 1;
      c.fillStyle = up ? 'rgba(239,68,68,0.65)' : 'rgba(16,185,129,0.65)';
      c.beginPath();
      c.roundRect(x, y - h, 9, h, 3);
      c.fill();
      c.strokeStyle = up ? 'rgba(239,68,68,0.9)' : 'rgba(16,185,129,0.9)';
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(x + 4.5, y - h - 7);
      c.lineTo(x + 4.5, y + 7);
      c.stroke();
    }
    c.restore();

    // 几何菱形
    c.save();
    c.rotate(t * 0.12);
    c.strokeStyle = 'rgba(251,191,36,0.24)';
    c.lineWidth = 2;
    c.beginPath(); c.rect(-96, -96, 192, 192); c.stroke();
    c.strokeStyle = 'rgba(34,211,238,0.32)';
    c.beginPath(); c.rect(-60, -60, 120, 120); c.stroke();
    c.restore();
    c.fillStyle = 'rgba(251,191,36,0.9)';
    c.beginPath(); c.arc(0, 0, 6, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(34,211,238,0.8)';
    c.beginPath(); c.arc(0, 0, 14 + Math.sin(t * 2) * 3, 0, Math.PI * 2); c.strokeStyle = 'rgba(34,211,238,0.5)'; c.lineWidth = 1.5; c.stroke();
    c.restore();

    // 漂浮粒子
    for (let i = 0; i < 28; i++) {
      const seed = i * 97.3;
      const bx = 820 + ((seed * 13.7 + t * (8 + (i % 5) * 4)) % 1040);
      const by = 90 + ((seed * 7.1 + Math.sin(t * 0.5 + i) * 40 + t * (2 + (i % 3) * 2)) % 920);
      const r = 1 + (i % 3) * 0.8;
      c.beginPath();
      c.arc(bx, by, r, 0, Math.PI * 2);
      c.fillStyle = i % 3 === 0 ? 'rgba(251,191,36,0.55)' : 'rgba(103,232,249,0.4)';
      c.fill();
    }

    // 左侧暗角与底部暗角，让 DOM 文案更清晰
    let lg = c.createLinearGradient(0, 0, 980, 0);
    lg.addColorStop(0, 'rgba(4,9,18,0.82)');
    lg.addColorStop(0.62, 'rgba(5,11,22,0.5)');
    lg.addColorStop(1, 'rgba(5,11,22,0)');
    c.fillStyle = lg;
    c.fillRect(0, 0, 980, H);
    const vg = c.createRadialGradient(960, 540, 500, 960, 540, 1150);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);
    // 四角装饰线
    c.strokeStyle = 'rgba(251,191,36,0.35)';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(36, 92); c.lineTo(36, 36); c.lineTo(92, 36);
    c.moveTo(W - 92, 36); c.lineTo(W - 36, 36); c.lineTo(W - 36, 92);
    c.moveTo(36, H - 92); c.lineTo(36, H - 36); c.lineTo(92, H - 36);
    c.moveTo(W - 92, H - 36); c.lineTo(W - 36, H - 36); c.lineTo(W - 36, H - 92);
    c.stroke();
    c.restore();
  }

  onKeyDown(ev) {
    if (ev.key === 'Escape') {
      if (this.carousel.open) this.closeCarousel({ skipped: true });
      else if (!this.root.querySelector('#char-modal').classList.contains('hidden')) this.closeCharModal();
      else if (!this.root.querySelector('#join-modal').classList.contains('hidden')) this.closeJoinModal();
      return;
    }
    if (this.carousel.open) {
      if (ev.key === 'ArrowRight') { ev.preventDefault(); this.goSlide(this.carousel.index + 1, true); }
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); this.goSlide(this.carousel.index - 1, true); }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (this.carousel.index >= RULE_IMAGES.length - 1) {
          if (this.carousel.mode === 'intro') this.closeCarousel({ skipped: false });
          else this.closeCarousel({ skipped: true });
        } else this.goSlide(this.carousel.index + 1, true);
      }
    }
  }

  setPendingJoinCode(code) {
    this.pendingJoinCode = code ? String(code).toUpperCase() : null;
    this._syncTitleButton();
  }
}

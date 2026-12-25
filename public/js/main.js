import { RULE_IMAGES, preloadCoreImages } from './assets.js';
import { sound } from './audio.js';
import { loadThemes, currentTheme, onThemeChange } from './theme.js';
import { SocketClient, loadSession, saveSession, clearSession } from './net.js';
import { TitleScreen } from './title.js';
import { LobbyView } from './lobby.js';
import { GameView } from './game/game.js';

const INTRO_SEEN_KEY = 'cm_intro_seen_v1';

function q(sel) {
  return document.querySelector(sel);
}

function showScreen(id) {
  for (const sid of ['screen-title', 'screen-lobby', 'screen-game']) {
    const el = document.getElementById(sid);
    if (el) el.classList.toggle('hidden', sid !== id);
  }
}

class App {
  constructor() {
    this.view = 'boot';
    this.session = null;
    this.urlRoom = null;
    this.skipIntro = false;
    this.net = new SocketClient();
    this.title = null;
    this.lobby = null;
    this.game = null;
    this.toastTimer = null;
    this.toastSeq = 0;
    this._connecting = false;
    this._bootFreshDone = false;
    this._resuming = false;
    this._intentionalLeave = false;
    this._lastDisconnectToast = 0;
  }

  toast(message, tone = 'info', duration = 3200) {
    const root = q('#toast-root');
    if (!root || !message) return;
    const el = document.createElement('div');
    el.className = `toast ${tone}`;
    el.textContent = message;
    root.appendChild(el);
    while (root.children.length > 4) root.removeChild(root.firstChild);
    setTimeout(() => {
      el.classList.add('is-out');
      setTimeout(() => el.remove(), 280);
    }, duration);
  }

  setLoadingSub(text) {
    const el = q('#loading-sub');
    if (el) el.textContent = text;
  }

  hideLoading() {
    const el = q('#loading');
    if (!el || el.classList.contains('is-out')) return;
    el.classList.add('is-out');
    setTimeout(() => el.classList.add('hidden'), 380);
  }

  setRoomUrl(code) {
    const url = code ? `/?room=${encodeURIComponent(code)}` : '/';
    try {
      history.replaceState(null, '', url);
    } catch {
      /* ignore */
    }
  }

  async boot() {
    this.urlRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().trim() || null;
    this.skipIntro = new URLSearchParams(location.search).get('skipintro') === '1';
    const saved = loadSession();
    if (this.urlRoom && saved && saved.roomCode !== this.urlRoom) {
      clearSession();
      this.session = null;
    } else {
      this.session = saved;
    }

    this.setLoadingSub('正在加载角色与规则素材…');
    try {
      await Promise.all([loadThemes(), preloadCoreImages()]);
    } catch (err) {
      console.warn('preload issue', err);
    }
    this.setLoadingSub('正在连接牌桌服务器…');

    this.initViews();
    this.bindNet();

    this.net.connect({
      connect: ({ first }) => this.onSocketConnect({ first }),
      disconnect: (reason) => this.onSocketDisconnect(reason),
      connectError: () => this.onSocketConnectError(),
      lobbyState: (data) => this.onLobbyState(data),
      gameState: (data) => this.onGameState(data),
      gameEvents: (data) => this.onGameEvents(data),
      gameStarted: (data) => this.onGameStarted(data),
      actionError: (data) => this.onActionError(data),
      roomClosed: (data) => this.onRoomClosed(data),
      roomLeft: (data) => this.onRoomLeft(data),
    });

    // 连接兜底：若 4 秒内未连上，先展示标题页并提示
    setTimeout(() => {
      if (this.view === 'boot' && !this._bootFreshDone) {
        this._bootFreshDone = true;
        this.hideLoading();
        this.showTitle({ toastMsg: '尚未连接到服务器，请确认已在项目目录运行 npm start', toastTone: 'error' });
      }
    }, 4200);
  }

  initViews() {
    const titleRoot = q('#app');
    this.title = new TitleScreen(titleRoot, {
      toast: (msg, tone) => this.toast(msg, tone),
      onCreate: (payload) => this.createRoom(payload),
      onJoin: (payload) => this.joinRoom(payload),
      onSoundChange: (on) => {
        this.lobby?.syncSoundLabel();
      },
      onShowRules: () => this.openRulesReplay(),
    });
    this.title.setActive(false);
    this.title.setPendingJoinCode(this.urlRoom || null);

    this.lobby = new LobbyView({
      root: q('#screen-lobby'),
      canvas: q('#lobby-canvas'),
      net: this.net,
      ctx: {
        onLeft: () => this.returnToTitle({ fromRoom: true }),
        onShowRules: () => this.openRulesReplay(),
        toast: (msg, tone) => this.toast(msg, tone),
        onSoundChange: (on) => this.title?.syncSoundLabels?.(on),
      },
    });

    this.game = new GameView({
      canvas: q('#game-canvas'),
      frame: q('#game-frame'),
      chatWrap: q('#chat-input-wrap'),
      chatInput: q('#chat-input'),
      chatSend: q('#chat-send'),
      net: this.net,
      sound,
      toast: (msg, tone) => this.toast(msg, tone),
      onReturnTitle: () => this.returnToTitle({ fromFinished: true }),
      onShowRules: () => this.openRulesReplay(),
      onRematch: () => this.afterRematchAck(),
      onSoundChange: (on) => {
        this.title?.syncSoundLabels?.(on);
        this.lobby?.syncSoundLabel?.();
      },
    });

    onThemeChange(() => {
      this.title?._syncLabels?.();
      this.title?._syncSoundLabels?.();
      this.lobby?.syncThemeLabel?.();
    });
  }

  bindNet() {
    // 事件监听在 SocketClient.connect 时统一注册，这里保留扩展点
  }

  onSocketConnect({ first }) {
    this.setLoadingSub('连接成功，正在同步房间…');
    if (this.session) {
      this.tryResume({ silent: !first });
    } else if (first && !this._bootFreshDone) {
      this._bootFreshDone = true;
      this.bootFresh();
    } else {
      // 断线重连后无会话：如果当前在标题，无需处理
    }
  }

  onSocketConnectError() {
    if (this.view === 'boot' && !this._bootFreshDone) {
      this._bootFreshDone = true;
      this.setLoadingSub('无法连接服务器，请确认 npm start 已运行');
      this.hideLoading();
      this.showTitle({ toastMsg: '连接服务器失败；请确认已运行 npm start，页面会自动重试', toastTone: 'error' });
    }
  }

  onSocketDisconnect(reason) {
    if (this.view === 'game' || this.view === 'lobby') {
      const now = Date.now();
      if (now - this._lastDisconnectToast > 4000) {
        this._lastDisconnectToast = now;
        this.toast('连接断开，正在自动重连并恢复牌桌…', 'error', 3200);
      }
    }
  }

  async tryResume({ silent = false } = {}) {
    if (!this.session || this._resuming) return false;
    this._resuming = true;
    try {
      const res = await this.net.emitAck('session:resume', { code: this.session.roomCode, token: this.session.token }, 7000);
      if (!res.ok) throw new Error(res.error || '恢复会话失败');
      this.session = {
        ...this.session,
        roomCode: res.roomCode,
        playerId: res.playerId,
        token: res.token || this.session.token,
        name: res.name || this.session.name,
        charId: res.charId || this.session.charId,
        avatarUrl: res.avatarUrl || this.session.avatarUrl || null,
      };
      saveSession(this.session);
      this.setRoomUrl(res.roomCode);
      if (res.status === 'lobby') {
        this.switchToLobby(this.session.playerId, res.roomCode);
      } else {
        this.switchToGame(this.session.playerId, res.roomCode);
      }
      this.hideLoading();
      return true;
    } catch (err) {
      clearSession();
      this.session = null;
      if (!silent) {
        // 首次恢复失败 → 回到正常入口
      } else {
        this.toast('会话已失效，已返回标题页', 'error');
      }
      if (this.view === 'boot' || this.view === 'game' || this.view === 'lobby') {
        if (this.view !== 'boot') this.returnToTitle({ skipToast: true });
      }
      if (this.view === 'boot' && !this._bootFreshDone) {
        this._bootFreshDone = true;
        this.hideLoading();
        this.bootFresh();
      }
      return false;
    } finally {
      this._resuming = false;
    }
  }

  bootFresh() {
    this.hideLoading();
    const room = this.urlRoom;
    this.showTitle({ resuming: false });
    if (room) {
      this.title.setPendingJoinCode(room);
      this.title.openCharModal({ mode: 'join', roomCode: room });
      return;
    }
    if (this.skipIntro || sessionStorage.getItem(INTRO_SEEN_KEY)) {
      return;
    }
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      /* ignore */
    }
    this.title.openCarousel('intro', () => {
      this.title.openCharModal({ mode: 'create' });
    });
  }

  showTitle({ toastMsg = null, toastTone = 'info', resuming = false } = {}) {
    this.view = 'title';
    showScreen('screen-title');
    q('#carousel')?.classList.add('hidden');
    q('#char-modal')?.classList.add('hidden');
    q('#join-modal')?.classList.add('hidden');
    this.title.setActive(true);
    this.title._syncLabels();
    this.title._syncSoundLabels();
    if (toastMsg) this.toast(toastMsg, toastTone, 5200);
  }

  async createRoom({ name, avatarUrl = null, speed, quickStart }) {
    const res = await this.net.emitAck('room:create', { name, avatarUrl, speed }, 7000);
    if (!res.ok) throw new Error(res.error || '创建房间失败');
    this.session = {
      roomCode: res.roomCode,
      playerId: res.playerId,
      token: res.token,
      name,
      charId: res.charId || null,
      avatarUrl: res.avatarUrl || avatarUrl || null,
    };
    saveSession(this.session);
    this.setRoomUrl(res.roomCode);
    this.switchToLobby(res.playerId, res.roomCode);
    if (quickStart) {
      try {
        await this.net.emitAck('room:ready', { ready: true }, 5000);
        sound.play('ready');
      } catch (err) {
        this.toast(err.message || '快速准备失败，请手动准备', 'error');
      }
    }
  }

  async joinRoom({ code, name, avatarUrl = null }) {
    const res = await this.net.emitAck('room:join', { code, name, avatarUrl }, 7000);
    if (!res.ok) throw new Error(res.error || '加入房间失败');
    this.session = {
      roomCode: res.roomCode,
      playerId: res.playerId,
      token: res.token,
      name,
      charId: res.charId || null,
      avatarUrl: res.avatarUrl || avatarUrl || null,
    };
    saveSession(this.session);
    this.setRoomUrl(res.roomCode);
    this.switchToLobby(res.playerId, res.roomCode);
  }

  switchToLobby(playerId, roomCode) {
    if (this.view === 'lobby' && this.lobby.active && this.lobby.playerId === playerId) {
      return;
    }
    this.view = 'lobby';
    this.title.setActive(false);
    this.title.closeCharModal?.();
    this.title.closeJoinModal?.();
    if (this.game.running) this.game.leave();
    showScreen('screen-lobby');
    q('#carousel').classList.add('hidden');
    this.lobby.enter({ playerId, roomCode });
    this.lobby.syncThemeLabel();
    this.lobby.syncSoundLabel();
    if (this.session) {
      this.session.roomCode = roomCode;
      this.session.playerId = playerId;
      saveSession(this.session);
    }
    this.setRoomUrl(roomCode);
  }

  switchToGame(playerId, roomCode) {
    if (this.view === 'game' && this.game.running && this.game.playerId === playerId) {
      return;
    }
    this.view = 'game';
    this.title.setActive(false);
    this.title.closeCharModal?.();
    this.title.closeJoinModal?.();
    q('#carousel').classList.add('hidden');
    this.lobby.leave();
    showScreen('screen-game');
    this.game.enter({ playerId, roomCode });
    if (this.session) {
      this.session.roomCode = roomCode;
      this.session.playerId = playerId;
      saveSession(this.session);
    }
    this.setRoomUrl(roomCode);
  }

  returnToTitle({ fromFinished = false, fromRoom = false, skipToast = false } = {}) {
    if (this.view === 'title') {
      this.title.setPendingJoinCode(null);
      return;
    }
    this._intentionalLeave = true;
    if (this.game.running) this.game.leave();
    this.lobby.leave();
    clearSession();
    this.session = null;
    this.urlRoom = null;
    this.setRoomUrl(null);
    this.title.setPendingJoinCode(null);
    this.showTitle();
    if (!skipToast) {
      this.toast(fromFinished ? '已离开牌桌，回到标题页' : fromRoom ? '已离开房间' : '已返回标题页', 'info', 2200);
    }
    setTimeout(() => {
      this._intentionalLeave = false;
    }, 300);
  }

  afterRematchAck() {
    if (!this.session) return;
    if (this.view !== 'lobby') {
      this.switchToLobby(this.session.playerId, this.session.roomCode);
    }
  }

  openRulesReplay() {
    this.title.setActive(true);
    this.title.openCarousel('replay', () => {
      if (this.view !== 'title') this.title.setActive(false);
    });
    // 轮播关闭后标题仍保持隐藏（若当前在大厅/牌桌），无需额外处理
  }

  // ───────────────────────── Socket 事件 ─────────────────────────

  onLobbyState(data) {
    if (!data || data.status !== 'lobby') return;
    if (!this.session && data.code) {
      // 没有会话却收到大厅状态，忽略
      return;
    }
    if (this.session && data.code && this.session.roomCode !== data.code) return;
    if (this.view !== 'lobby') {
      if (!this.session) return;
      this.switchToLobby(this.session.playerId, this.session.roomCode || data.code);
    }
    this.lobby.setState(data);
    if (this.session) {
      this.session.roomCode = data.code;
      saveSession(this.session);
    }
  }

  onGameStarted(data) {
    if (!this.session) return;
    if (data?.roomCode) this.session.roomCode = data.roomCode;
    if (this.view !== 'game') {
      this.switchToGame(this.session.playerId, this.session.roomCode);
      this.hideLoading();
    }
  }

  onGameState(data) {
    if (!data) return;
    if (!this.session) {
      // 例如刷新后恢复尚未完成；尝试从数据恢复失败则忽略
      return;
    }
    if (this.view !== 'game') {
      this.switchToGame(this.session.playerId, data.roomCode || this.session.roomCode);
    }
    if (data.roomCode) this.session.roomCode = data.roomCode;
    if (data.you?.id) this.session.playerId = data.you.id;
    saveSession(this.session);
    this.setRoomUrl(this.session.roomCode);
    this.game.setState(data);
  }

  onGameEvents(data) {
    if (this.view !== 'game' || !this.game?.running) return;
    if (data?.events?.length) this.game.receiveEvents(data.events);
  }

  onActionError(data) {
    const msg = data?.message || '操作失败';
    if (this.view === 'game' && this.game?.running) {
      this.game.pushToast(msg, 'error');
    } else {
      this.toast(msg, 'error');
      sound.play('error');
    }
  }

  onRoomClosed(data) {
    if (!this.session || (data?.code && data.code !== this.session.roomCode)) return;
    clearSession();
    this.session = null;
    this._intentionalLeave = true;
    if (this.game.running) this.game.leave();
    this.lobby.leave();
    this.title.setPendingJoinCode(null);
    this.showTitle();
    this.toast(data?.reason === 'stale' ? '房间已超时关闭' : '房间已关闭，已返回标题页', 'info', 2600);
    setTimeout(() => { this._intentionalLeave = false; }, 300);
  }

  onRoomLeft(data) {
    if (!data) return;
    if (data.self) {
      if (this.view === 'lobby' || this.view === 'game') {
        this.returnToTitle({ fromRoom: true, skipToast: true });
      }
    }
    // 他人离开：大厅状态会随广播刷新，无需处理
  }
}

const app = new App();
window.__capitalMonopoly = app; // 便于自动化测试与调试
app.boot().catch((err) => {
  console.error('boot failed', err);
  const loading = document.getElementById('loading');
  if (loading) loading.classList.add('hidden');
  const sub = document.getElementById('loading-sub');
  if (sub) sub.textContent = `初始化失败：${err.message}`;
  app.toast(err.message || '初始化失败', 'error', 6000);
});

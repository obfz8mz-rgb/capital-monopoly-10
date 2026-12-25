const SESSION_KEY = 'cm_session_v1';

export function loadSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveSession(session) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* ignore */
  }
}

export function clearSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export class SocketClient {
  constructor() {
    this.socket = null;
    this.handlers = {};
    this.connected = false;
    this.everConnected = false;
  }

  connect(handlers = {}) {
    this.handlers = handlers;
    if (!window.io) throw new Error('Socket.IO 客户端脚本未加载');
    this.socket = window.io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 2600,
      timeout: 8000,
    });
    this.socket.on('connect', () => {
      this.connected = true;
      const first = !this.everConnected;
      this.everConnected = true;
      handlers.connect?.({ first });
    });
    this.socket.on('disconnect', (reason) => {
      this.connected = false;
      handlers.disconnect?.(reason);
    });
    this.socket.on('connect_error', (err) => handlers.connectError?.(err));
    this.socket.on('lobby:state', (data) => handlers.lobbyState?.(data));
    this.socket.on('game:state', (data) => handlers.gameState?.(data));
    this.socket.on('game:events', (data) => handlers.gameEvents?.(data));
    this.socket.on('game:started', (data) => handlers.gameStarted?.(data));
    this.socket.on('action:error', (data) => handlers.actionError?.(data));
    this.socket.on('room:closed', (data) => handlers.roomClosed?.(data));
    this.socket.on('room:left', (data) => handlers.roomLeft?.(data));
    return this;
  }

  emit(event, payload) {
    if (!this.socket) return;
    this.socket.emit(event, payload);
  }

  emitAck(event, payload = {}, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) return reject(new Error('尚未连接到服务器'));
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('请求超时，请重试'));
      }, timeoutMs);
      this.socket.emit(event, payload, (ack) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (ack && ack.ok === false) reject(new Error(ack.error || '操作失败'));
        else resolve(ack || { ok: true });
      });
    });
  }

  disconnect() {
    if (this.socket) {
      try {
        this.socket.disconnect();
      } catch {
        /* ignore */
      }
    }
  }
}

/** 从服务器读取房间摘要（用于加入房间前标记已被真人选走的角色） */
export async function fetchRoomSummary(code) {
  const c = String(code || '').toUpperCase().trim();
  if (!c) throw new Error('请输入房间号');
  const resp = await fetch(`/api/rooms/${encodeURIComponent(c)}`, { cache: 'no-store' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) throw new Error(data.error || '房间不存在');
  return data.room;
}

export async function fetchArchiveSummary(code) {
  const c = String(code || '').toUpperCase().trim();
  const resp = await fetch(`/api/rooms/${encodeURIComponent(c)}/archive`, { cache: 'no-store' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) throw new Error(data.error || '暂无归档');
  return data.archive;
}

/**
 * 开场自助上传头像：把客户端裁切/压缩后的图片 Data URL 发到 /api/avatars。
 * 返回 { ok, avatarUrl, id, mime, bytes }；该 avatarUrl 会写入 room:create / room:join 的玩家资料。
 */
export async function uploadAvatar(dataUrl, fileName = '') {
  if (!dataUrl || typeof dataUrl !== 'string') throw new Error('请先选择头像图片');
  let resp;
  try {
    resp = await fetch('/api/avatars', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, fileName }),
    });
  } catch {
    throw new Error('头像上传失败：无法连接服务器，请检查网络后重试');
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) throw new Error(data.error || `头像上传失败（HTTP ${resp.status}）`);
  if (!data.avatarUrl) throw new Error('头像上传返回格式异常，请重试');
  return data;
}

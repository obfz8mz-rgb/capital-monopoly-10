import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { Room } from './room.js';
import { llmConfigured, llmInfo } from './ai.js';
import { getLatestArchiveSummary, archiveFilePath, ARCHIVE_ROOT } from './archive.js';
import { getReplayManifest, buildReplayPov } from './replay.js';
import { AVATAR_LIMITS, ensureAvatarDir, saveAvatarDataUrl, resolveAvatarFile } from './avatar.js';
import { GAME } from './game/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'shared');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  let code = '';
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}

/** 预留统一玩家资料入口：兼容顶层 { name, avatarUrl } 与嵌套 profile: { name, avatarUrl } */
function profileFromPayload(payload = {}) {
  const profile = payload && typeof payload.profile === 'object' && payload.profile ? payload.profile : {};
  return {
    name: payload.name ?? profile.name,
    avatarUrl: payload.avatarUrl ?? profile.avatarUrl,
  };
}

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
    this.cleanupTimer = setInterval(() => this.cleanup(), 60_000);
    this.cleanupTimer.unref?.();
  }

  createRoom(socket, payload = {}) {
    let code = makeCode();
    let guard = 0;
    while (this.rooms.has(code) && guard++ < 100) code = makeCode();
    const speed = GAME.SPEED_OPTIONS.some((x) => x.id === payload.speed) ? payload.speed : 'standard';
    const room = new Room(this, { code, speed });
    this.rooms.set(code, room);
    try {
      const profile = profileFromPayload(payload);
      const player = room.addHuman({
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        socket,
        speed,
      });
      socket.data.roomCode = code;
      socket.data.playerId = player.id;
      room.startLobbyLoop();
      return { room, player };
    } catch (err) {
      this.rooms.delete(code);
      throw err;
    }
  }

  joinRoom(socket, payload = {}) {
    const code = String(payload.code || payload.roomCode || '').toUpperCase().trim();
    const room = this.rooms.get(code);
    if (!room) throw new Error('房间不存在，请检查房间号');
    const profile = profileFromPayload(payload);
    const player = room.addHuman({
      name: profile.name,
      avatarUrl: profile.avatarUrl,
      socket,
    });
    socket.data.roomCode = code;
    socket.data.playerId = player.id;
    return { room, player };
  }

  resume(socket, payload = {}) {
    const code = String(payload.code || '').toUpperCase().trim();
    const room = this.rooms.get(code);
    if (!room) throw new Error('房间已关闭，请重新创建');
    const player = room.resume({ token: payload.token, socket });
    socket.data.roomCode = code;
    socket.data.playerId = player.id;
    return { room, player };
  }

  deleteRoom(code, reason = 'removed') {
    const room = this.rooms.get(code);
    if (!room) return;
    room.destroy();
    this.rooms.delete(code);
    try {
      this.io.to(room.channel).emit('room:closed', { code, reason });
      this.io.in(room.channel).socketsLeave(room.channel);
    } catch {
      /* ignore */
    }
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const humans = room.players.filter((p) => p.isHuman);
      const online = humans.filter((p) => p.socketId);
      if (!humans.length) {
        this.deleteRoom(code, 'empty');
        continue;
      }
      if (now - room.lastHumanActivity > 2 * 60 * 60 * 1000) {
        this.deleteRoom(code, 'stale');
        continue;
      }
      if (room.status !== 'lobby' && online.length === 0 && now - room.lastHumanActivity > 10 * 60 * 1000) {
        this.deleteRoom(code, 'abandoned');
      }
    }
  }

  getSummary(code) {
    const room = this.rooms.get(String(code || '').toUpperCase());
    return room ? room.summary() : null;
  }
}

export function createGameServer(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '3mb' }));

  const archiveRoot = ARCHIVE_ROOT;
  fs.mkdirSync(archiveRoot, { recursive: true });
  ensureAvatarDir();

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'capital-monopoly-10',
      now: new Date().toISOString(),
      rooms: manager.rooms.size,
      llmConfigured: llmConfigured(),
      llm: llmInfo(),
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      primaryUrl: process.env.PUBLIC_URL || '',
      backupUrl: process.env.BACKUP_PUBLIC_URL || '',
      llmConfigured: llmConfigured(),
      llm: llmInfo(),
      features: {
        recording: false,
        failover: false,
        mapThemeSwitch: true,
        avatarUpload: true,
        customProfile: true,
        quantFunds: 30,
        shortSelling: true,
        netAssetRanking: true,
        tradingMs: 240000,
        replay: true,
      },
      // 玩家头像与姓名接口（预留统一结构）：开场由用户自助上传 / 填写
      profile: {
        avatarUpload: {
          method: 'POST',
          endpoint: '/api/avatars',
          readEndpoint: '/api/avatars/:file',
          contentType: 'application/json',
          requestShape: { dataUrl: 'data:image/(png|jpeg|webp);base64,...', fileName: '可选：原始文件名' },
          responseShape: { ok: true, avatarUrl: '/api/avatars/<id>.(png|jpg|webp)', mime: 'image/webp', bytes: 0 },
          maxFileBytes: AVATAR_LIMITS.maxFileBytes,
          maxRawBytes: AVATAR_LIMITS.maxRawBytes,
          mimeTypes: AVATAR_LIMITS.mimeTypes,
          outputSize: AVATAR_LIMITS.outputSize,
        },
        name: { maxLength: AVATAR_LIMITS.nameMaxLength, transport: 'room:create / room:join 的 name 或 profile.name' },
        avatarField: 'avatarUrl',
      },
      speedOptions: GAME.SPEED_OPTIONS,
      note: '双云高可用与 4K 录屏归档按当前优先级后置；已落盘高光打点与全量对局日志。',
    });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const summary = manager.getSummary(req.params.code);
    if (!summary) return res.status(404).json({ ok: false, error: '房间不存在' });
    res.json({ ok: true, room: summary });
  });

  // ── 头像上传 / 读取接口（开场用户自助上传，运行时文件落盘 data/uploads/avatars）──
  app.post('/api/avatars', (req, res) => {
    try {
      const info = saveAvatarDataUrl(req.body?.dataUrl);
      res.json({
        ok: true,
        id: info.id,
        avatarUrl: info.url,
        url: info.url,
        mime: info.mime,
        ext: info.ext,
        bytes: info.bytes,
        fileName: info.file,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '头像上传失败' });
    }
  });

  app.get('/api/avatars/:file', (req, res) => {
    const found = resolveAvatarFile(req.params.file);
    if (!found) return res.status(404).json({ ok: false, error: '头像不存在或已失效' });
    res.setHeader('Content-Type', found.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(found.path);
  });

  // 请求体过大 / JSON 解析失败统一返回 JSON，便于前端提示
  app.use((err, req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err instanceof SyntaxError)) {
      return res.status(err.status || 413).json({ ok: false, error: err.type === 'entity.too.large' ? '头像文件过大，请选择 2MB 以内的图片' : '请求数据格式有误' });
    }
    return next(err);
  });

  app.get('/api/rooms/:code/archive', (req, res) => {
    const summary = getLatestArchiveSummary(String(req.params.code || '').toUpperCase());
    if (!summary) return res.status(404).json({ ok: false, error: '暂无可下载的归档（对局结束后生成）' });
    res.json({ ok: true, archive: summary });
  });

  app.get('/api/rooms/:code/archive/:gameId/:file', (req, res) => {
    const { code, gameId, file } = req.params;
    const p = archiveFilePath(code, gameId, file);
    if (!p) return res.status(404).json({ ok: false, error: '归档文件不存在' });
    const names = {
      'highlights_markers.json': 'highlights_markers.json',
      'highlights_markers.csv': 'highlights_markers.csv',
      'full_game_data.jsonl': 'full_game_data.jsonl',
      'final_state.json': 'final_state.json',
      'archive.json': 'archive.json',
    };
    res.download(p, names[file] || file);
  });

  // POV 回放：manifest 只返回玩家列表；pov 接口按指定玩家重建每帧 view，并校验实时 hash
  app.get('/api/replay/:room/:game/manifest', (req, res) => {
    const manifest = getReplayManifest(req.params.room, req.params.game);
    if (!manifest) return res.status(404).json({ ok: false, error: '回放尚未生成（对局结束后归档）' });
    res.json({ ok: true, manifest });
  });
  app.get('/api/replay/:room/:game/pov/:playerId', (req, res) => {
    try {
      const data = buildReplayPov(req.params.room, req.params.game, req.params.playerId);
      if (!data) return res.status(404).json({ ok: false, error: '回放不存在' });
      if (data.error) return res.status(404).json({ ok: false, error: data.error });
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || err) });
    }
  });
  app.get('/replay', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'replay.html')));

  app.use('/shared', express.static(SHARED_DIR, { maxAge: '1h' }));
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h' }));
  app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) return next();
    if (path.extname(req.path)) return next();
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: true, credentials: true },
    pingInterval: 10_000,
    pingTimeout: 15_000,
    maxHttpBufferSize: 1e6,
  });

  const manager = new RoomManager(io);
  const sockets = new Map(); // socket.id -> socket data already on socket.data

  function replyError(socket, ack, err) {
    const message = err instanceof Error ? err.message : String(err || '操作失败');
    if (typeof ack === 'function') ack({ ok: false, error: message });
    socket.emit('action:error', { message, at: Date.now() });
  }

  function currentRoom(socket) {
    const code = socket.data?.roomCode;
    if (!code) throw new Error('你尚未加入房间');
    const room = manager.rooms.get(code);
    if (!room) throw new Error('房间已关闭');
    return room;
  }

  function currentPlayer(room, socket) {
    const pid = socket.data?.playerId;
    const p = room.players.find((x) => x.id === pid);
    if (!p) throw new Error('玩家会话已失效，请重新进入房间');
    return p;
  }

  io.on('connection', (socket) => {
    socket.on('room:create', (payload = {}, ack) => {
      try {
        if (socket.data?.roomCode) {
          const old = manager.rooms.get(socket.data.roomCode);
          if (old) {
            try {
              old.leave(socket.data.playerId);
            } catch {
              /* ignore */
            }
          }
        }
        const { room, player } = manager.createRoom(socket, payload);
        const res = {
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          token: player.token,
          host: true,
          status: 'lobby',
          speed: room.speed,
          name: player.name,
          charId: player.charId,
          avatarUrl: player.avatarUrl || null,
        };
        if (typeof ack === 'function') ack(res);
        room.broadcastLobby();
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('room:join', (payload = {}, ack) => {
      try {
        const { room, player } = manager.joinRoom(socket, payload);
        const res = {
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          token: player.token,
          host: room.hostId === player.id,
          status: 'lobby',
          speed: room.speed,
          name: player.name,
          charId: player.charId,
          avatarUrl: player.avatarUrl || null,
        };
        if (typeof ack === 'function') ack(res);
        room.broadcastLobby();
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('session:resume', (payload = {}, ack) => {
      try {
        const { room, player } = manager.resume(socket, payload);
        const res = {
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          token: player.token,
          host: room.hostId === player.id,
          status: room.status,
          speed: room.speed,
          name: player.name,
          charId: player.charId,
          avatarUrl: player.avatarUrl || null,
          gameId: room.game?.state.id || null,
          archive: room.archiveInfo || null,
        };
        if (typeof ack === 'function') ack(res);
        if (room.status === 'lobby') {
          room.broadcastLobby();
        } else {
          room.sendGameStateTo(player);
          // 让客户端尽快进入正确视图
          socket.emit('game:started', {
            roomCode: room.code,
            startedAt: room.gameStartedAt,
            speed: room.speed,
            speedScale: room.speedScale,
            resumed: true,
          });
        }
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('room:leave', (payload = {}, ack) => {
      try {
        const room = currentRoom(socket);
        const res = room.leave(socket.data.playerId);
        socket.data.roomCode = null;
        socket.data.playerId = null;
        if (typeof ack === 'function') ack({ ok: true, ...res });
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('room:ready', (payload = {}, ack) => {
      try {
        const room = currentRoom(socket);
        const res = room.setReady(socket.data.playerId, payload.ready !== false);
        if (typeof ack === 'function') ack({ ok: true, ...res });
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('room:speed', (payload = {}, ack) => {
      try {
        const room = currentRoom(socket);
        const res = room.setSpeed(socket.data.playerId, payload.speed);
        if (typeof ack === 'function') ack({ ok: true, ...res });
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('room:rematch', (payload = {}, ack) => {
      try {
        const room = currentRoom(socket);
        const res = room.rematch(socket.data.playerId);
        if (typeof ack === 'function') ack({ ok: true, ...res });
      } catch (err) {
        replyError(socket, ack, err);
      }
    });

    socket.on('lobby:input', (payload = {}) => {
      try {
        const room = currentRoom(socket);
        room.setInput(socket.data.playerId, payload.dx, payload.dy);
      } catch {
        /* ignore */
      }
    });

    socket.on('lobby:throw', (payload = {}, ack) => {
      try {
        const room = currentRoom(socket);
        if (room.status !== 'lobby') throw new Error('当前不在等待大厅');
        const ok = room.throwProp(socket.data.playerId, payload.tx, payload.ty);
        if (typeof ack === 'function') ack({ ok });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    // ── 对局动作 ──
    function gameAction(handler, { withAck = true } = {}) {
      return (payload = {}, ack) => {
        try {
          const room = currentRoom(socket);
          const res = handler(room, socket.data.playerId, payload);
          if (withAck && typeof ack === 'function') ack({ ok: true, ...(res && typeof res === 'object' ? res : { result: res }) });
        } catch (err) {
          replyError(socket, typeof ack === 'function' ? ack : null, err);
        }
      };
    }

    socket.on('game:sync', (payload = {}, ack) => {
      try {
        const room = currentRoom(socket);
        const player = currentPlayer(room, socket);
        if (room.game) room.sendGameStateTo(player);
        if (typeof ack === 'function') ack({ ok: true, status: room.status });
      } catch (err) {
        replyError(socket, typeof ack === 'function' ? ack : null, err);
      }
    });

    // 客户端 UI 遥测（回放用；不影响对局逻辑，失败静默）
    socket.on('client:ui', (payload = {}) => {
      try {
        const room = currentRoom(socket);
        const player = currentPlayer(room, socket);
        if (room && player) room.recordClientUi(player.id, payload || {});
      } catch { /* ignore */ }
    });

    socket.on(
      'game:roll',
      gameAction((room, playerId) => room.roll(playerId)),
    );
    socket.on(
      'game:decision',
      gameAction((room, playerId, payload) => room.resolveDecision(playerId, payload.decisionId, !!payload.accept)),
    );
    socket.on(
      'game:trade',
      gameAction((room, playerId, payload) => room.trade(playerId, payload)),
    );
    socket.on(
      'game:card',
      gameAction((room, playerId, payload) => room.useCard(playerId, payload)),
    );
    socket.on(
      'game:gang',
      gameAction((room, playerId, payload) => room.gangAction(playerId, payload.action, payload)),
    );
    socket.on(
      'game:chat',
      gameAction((room, playerId, payload) => room.chat(playerId, payload)),
    );
    socket.on(
      'game:group:create',
      gameAction((room, playerId, payload) => room.createGroup(playerId, payload)),
    );
    socket.on(
      'game:leak:resolve',
      gameAction((room, playerId, payload) => room.resolveLeak(playerId, payload.leakId, payload.action)),
    );

    socket.on('disconnect', () => {
      try {
        const code = socket.data?.roomCode;
        if (!code) return;
        const room = manager.rooms.get(code);
        if (room) room.handleDisconnect(socket.id);
      } catch (err) {
        console.error('[socket disconnect error]', err);
      }
    });
  });

  const port = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';

  return {
    app,
    httpServer,
    io,
    manager,
    listen() {
      return new Promise((resolve) => {
        httpServer.listen(port, host, () => {
          const addr = httpServer.address();
          resolve({ port: typeof addr === 'object' && addr ? addr.port : port, host });
        });
      });
    },
    async close() {
      clearInterval(manager.cleanupTimer);
      for (const code of [...manager.rooms.keys()]) manager.deleteRoom(code, 'server-close');
      await new Promise((resolve) => io.close(() => resolve()));
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

export async function startServer(options = {}) {
  const server = createGameServer(options);
  const addr = await server.listen();
  const shownHost = addr.host === '0.0.0.0' || addr.host === '::' ? '127.0.0.1' : addr.host;
  console.log(`\n  《资本大富翁：十人商战》已启动`);
  console.log(`  本地访问: http://${shownHost}:${addr.port}`);
  console.log(`  地图主题: 可在标题页 / 等待大厅 / 对局内切换（public/themes/）`);
  console.log(`  AI 帮主: ${llmConfigured() ? `已接入 DeepSeek API（${llmInfo().model}，3 秒超时熔断）` : '本地毒舌语料库（未配置 DEEPSEEK_API_KEY，自动兜底）'}`);
  console.log(`  录屏/双云: 按当前优先级后置（高光打点与全量日志已落盘 data/archive）\n`);
  return { ...server, ...addr };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  startServer().catch((err) => {
    console.error('启动失败:', err);
    process.exit(1);
  });
}

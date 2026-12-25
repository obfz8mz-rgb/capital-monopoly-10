import { randomBytes } from 'node:crypto';
import {
  GAME,
  CHARACTERS,
  CHARACTER_BY_ID,
  BOSS,
  BLACK_MARKET_BY_VARIANT,
} from './game/config.js';
import { GameEngine, GameError } from './game/engine.js';
import { hashSeed } from './game/rng.js';
import { planBotTrading } from './bot.js';
import { archiveGame } from './archive.js';
import { llmConfigured, generateLLMSpeech } from './ai.js';
import { sanitizeAvatarUrl } from './avatar.js';
import { createReplayRecorder, viewHash } from './replay.js';

const LOBBY_TICK_MS = 40;
const GAME_TICK_MS = 120;
const HUMAN_LEAVE_GRACE_MS = 12000;
const PROP_TYPES = ['dabing', 'banana', 'tomato', 'plane', 'megaphone'];
const EMOTES = ['已老实', '别砸了', '绷不住了', '我裂开了', '谁扔的？', '收盘再说', '已老实，勿cue', '谁的大饼', '开摆', '让我静静'];
const ARENA = { left: 110, right: 1810, top: 170, bottom: 972 };
const CENTER = { x: 960, y: 585 };

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function token() {
  return randomBytes(12).toString('hex');
}

function publicLobbyPlayer(p) {
  const l = p.lobby || {};
  return {
    id: p.id,
    name: p.name,
    charId: p.charId,
    avatarUrl: p.avatarUrl || CHARACTER_BY_ID[p.charId]?.image || null,
    color: p.color,
    isBot: p.isBot,
    isHuman: p.isHuman,
    ready: !!p.ready,
    host: p.id === p._roomHostId,
    x: Math.round(l.x || 0),
    y: Math.round(l.y || 0),
    angle: Math.round((l.angle || 0) * 1000) / 1000,
    carrying: l.carrying || null,
    stunUntil: l.stunUntil || 0,
    emote: l.emote || null,
    squashUntil: l.squashUntil || 0,
    hitSeq: l.hitSeq || 0,
    score: l.score || 0,
  };
}

export class Room {
  constructor(manager, { code, speed = 'standard' }) {
    this.manager = manager;
    this.io = manager.io;
    this.code = code;
    this.status = 'lobby';
    this.speed = speed;
    this.speedScale = GAME.SPEED_OPTIONS.find((x) => x.id === speed)?.scale || 1;
    this.hostId = null;
    this.createdAt = Date.now();
    this.players = [];
    this.props = [];
    this.projectiles = [];
    this.nextPropAt = 0;
    this.lobbyLastHit = null;
    this.propsSeq = 0;
    this.projSeq = 0;
    this.countdownEndsAt = null;
    this.botsReady = false;
    this.lobbyTimer = null;
    this.gameTimer = null;
    this.game = null;
    this.botTasks = [];
    this.phaseEndsAt = null;
    this.autoRollDone = false;
    this.gameStartedAt = null;
    this.finishedAt = null;
    this.lastHumanActivity = Date.now();
    this.archiveInfo = null;
    this.replayRecorder = null;
    this.replayInfo = null;
    this._replayHashes = {};
  }

  get channel() {
    return `room:${this.code}`;
  }

  humans() {
    return this.players.filter((p) => p.isHuman);
  }

  _startPos(index) {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / 10;
    return {
      x: Math.round(CENTER.x + Math.cos(angle) * 470),
      y: Math.round(CENTER.y + Math.sin(angle) * 255),
    };
  }

  _makeLobby(x, y) {
    return {
      x,
      y,
      inputX: 0,
      inputY: 0,
      moveX: 0,
      moveY: 0,
      angle: 0,
      carrying: null,
      stunUntil: 0,
      emote: null,
      squashUntil: 0,
      hitSeq: 0,
      score: 0,
      cooldownUntil: 0,
      waypoint: null,
      waypointUntil: 0,
      nextThinkAt: 0,
      nextThrowAt: 0,
      botTargetId: null,
    };
  }

  _uniqueName(base, excludeId = null) {
    const clean = String(base || '玩家').trim().slice(0, 12);
    const existing = new Set(this.players.filter((p) => p.id !== excludeId).map((p) => p.name));
    if (!existing.has(clean)) return clean;
    for (let i = 2; i < 20; i++) {
      if (!existing.has(`${clean}${i}`)) return `${clean}${i}`;
    }
    return `${clean}${Date.now() % 100}`;
  }

  _addPlayerBase({ id, name, charId, avatarUrl = null, isBot, token: tk = null, socketId = null, ready = false, host = false, x = null, y = null }) {
    const ch = CHARACTER_BY_ID[charId];
    const pos = x != null && y != null ? { x, y } : this._startPos(this.players.length);
    const p = {
      id,
      name,
      charId,
      // 头像统一暴露为 URL：真人 = 开场自助上传；AI = 内置预设角色图（供回退/聊天/终局统一读取）
      avatarUrl: avatarUrl || ch?.image || null,
      color: ch?.color || '#F59E0B',
      isBot,
      isHuman: !isBot,
      token: tk,
      socketId,
      ready,
      joinedAt: Date.now(),
      disconnectedAt: null,
      leaveTimer: null,
      lobby: this._makeLobby(pos.x, pos.y),
    };
    this.players.push(p);
    return p;
  }

  _fillBots() {
    for (const ch of CHARACTERS) {
      if (this.players.length >= 10) break;
      if (this.players.some((p) => p.charId === ch.id)) continue;
      const name = this._uniqueName(ch.botName || `${ch.shortRole}AI`);
      this._addPlayerBase({
        id: `bot:${ch.id}`,
        name,
        charId: ch.id,
        isBot: true,
        ready: this.botsReady,
      });
    }
  }

  _syncHostFlags() {
    for (const p of this.players) p._roomHostId = this.hostId;
  }

  addHuman({ name, avatarUrl = null, socket, speed = null }) {
    if (this.status !== 'lobby') throw new Error('对局已开始或已结束，无法加入');
    if (this.countdownEndsAt) throw new Error('本局即将开始，无法加入');
    if (this.players.filter((p) => p.isHuman).length >= 10) throw new Error('房间已满（10 人）');
    let safeAvatarUrl = null;
    try {
      safeAvatarUrl = sanitizeAvatarUrl(avatarUrl);
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : '头像地址无效，请重新上传头像');
    }
    if (speed && GAME.SPEED_OPTIONS.some((x) => x.id === speed)) {
      this.speed = speed;
      this.speedScale = GAME.SPEED_OPTIONS.find((x) => x.id === speed).scale;
    }
    // 开场不再让真人挑选预设角色：按 CHARACTERS 顺序自动取一个空席位（内部 charId 仅作为配色/默认 AI 模板）。
    // 若该席位当前由 AI 占位，则替换该 AI；真人可自由上传自己的头像与填写自己的姓名。
    const seatChar = CHARACTERS.find((c) => !this.players.some((p) => p.isHuman && p.charId === c.id));
    if (!seatChar) throw new Error('房间已满（10 人）');
    const charId = seatChar.id;
    const botSeat = this.players.find((p) => p.isBot && p.charId === charId);
    let x = null;
    let y = null;
    if (botSeat) {
      x = botSeat.lobby.x;
      y = botSeat.lobby.y;
      this.players = this.players.filter((p) => p.id !== botSeat.id);
    }
    const cleanName = this._uniqueName(name || '匿名玩家');
    const p = this._addPlayerBase({
      id: `p_${token().slice(0, 8)}`,
      name: cleanName,
      charId,
      avatarUrl: safeAvatarUrl,
      isBot: false,
      token: token(),
      socketId: socket?.id || null,
      host: this.hostId == null,
      x,
      y,
    });
    if (this.hostId == null) this.hostId = p.id;
    this._fillBots();
    this._syncHostFlags();
    this.recomputeReady();
    if (socket) this.attachSocket(p, socket);
    return p;
  }

  attachSocket(player, socket) {
    if (player.leaveTimer) {
      clearTimeout(player.leaveTimer);
      player.leaveTimer = null;
    }
    player.disconnectedAt = null;
    player.socketId = socket.id;
    socket.join(this.channel);
    this._syncHostFlags();
    this.lastHumanActivity = Date.now();
  }

  resume({ token: tk, socket }) {
    const player = this.players.find((p) => p.isHuman && p.token === tk);
    if (!player) throw new Error('房间或玩家会话已失效，请重新进入');
    this.attachSocket(player, socket);
    return player;
  }

  // ───────────────────────── 大厅状态 ─────────────────────────

  recomputeReady() {
    if (this.status !== 'lobby') return;
    const humans = this.humans();
    const humanReady = humans.filter((p) => p.ready).length;
    const allHumansReady = humans.length > 0 && humanReady === humans.length;
    const threshold = Math.ceil(10 / 2);
    const qualified = allHumansReady || humanReady >= threshold;
    if (qualified) {
      if (!this.countdownEndsAt) this.countdownEndsAt = Date.now() + GAME.PHASES.countdown;
      this.botsReady = true;
    } else {
      this.countdownEndsAt = null;
      this.botsReady = false;
    }
    for (const p of this.players) {
      if (p.isBot) p.ready = this.botsReady;
    }
  }

  readyInfo() {
    const humans = this.humans();
    const humanReady = humans.filter((p) => p.ready).length;
    const bots = this.players.filter((p) => p.isBot);
    const botReady = bots.filter((p) => p.ready).length;
    return {
      readyCount: humanReady + botReady,
      threshold: Math.ceil(10 / 2),
      humansCount: humans.length,
      humanReady,
      botsCount: bots.length,
      botsReady: botReady,
      allHumansReady: humans.length > 0 && humanReady === humans.length,
      countdownEndsAt: this.countdownEndsAt,
      botsReadyFlag: this.botsReady,
      qualified: humans.length > 0 && (humanReady === humans.length || humanReady >= Math.ceil(10 / 2)),
    };
  }

  lobbyView() {
    const info = this.readyInfo();
    const now = Date.now();
    if (this.countdownEndsAt && now >= this.countdownEndsAt) {
      // 即将切入对局，仍返回倒计时 0 状态，由 tick 触发 startGame
    }
    // 名单按内置席位顺序展示（真人替换对应席位的 AI，因此新加入的真人会自然排在前面）
    const orderedPlayers = CHARACTERS.map((ch) => this.players.find((p) => p.charId === ch.id)).filter(Boolean);
    for (const p of this.players) if (!orderedPlayers.includes(p)) orderedPlayers.push(p);
    return {
      code: this.code,
      status: 'lobby',
      hostId: this.hostId,
      players: orderedPlayers.map((p) => ({
        ...publicLobbyPlayer(p),
        host: p.id === this.hostId,
      })),
      props: this.props.map((pr) => ({ id: pr.id, type: pr.type, x: pr.x, y: pr.y, spawnedAt: pr.spawnedAt, phase: pr.phase })),
      projectiles: this.projectiles.map((pr) => ({
        id: pr.id,
        ownerId: pr.ownerId,
        type: pr.type,
        fromX: pr.fromX,
        fromY: pr.fromY,
        toX: pr.toX,
        toY: pr.toY,
        startAt: pr.startAt,
        endAt: pr.endAt,
      })),
      now,
      ...info,
      countdownEndsAt: this.countdownEndsAt,
      speed: this.speed,
      speedScale: this.speedScale,
      speedLabel: GAME.SPEED_OPTIONS.find((x) => x.id === this.speed)?.label || '标准节奏',
      lastHit: this.lobbyLastHit,
      boss: { name: BOSS.name, title: BOSS.title, image: BOSS.image, motto: BOSS.motto },
    };
  }

  broadcastLobby() {
    if (this.status !== 'lobby') return;
    this.io.to(this.channel).emit('lobby:state', this.lobbyView());
  }

  startLobbyLoop() {
    this.stopLobbyLoop();
    this.stopGameLoop();
    this.props = [];
    this.projectiles = [];
    this.lobbyLastHit = null;
    this.nextPropAt = Date.now() + 800;
    for (let i = 0; i < 4; i++) this._spawnProp();
    this.lobbyTimer = setInterval(() => {
      try {
        this.lobbyTick();
      } catch (err) {
        console.error(`[room ${this.code}] lobby tick error`, err);
      }
    }, LOBBY_TICK_MS);
  }

  stopLobbyLoop() {
    if (this.lobbyTimer) {
      clearInterval(this.lobbyTimer);
      this.lobbyTimer = null;
    }
  }

  startGameLoop() {
    this.stopGameLoop();
    this.gameTimer = setInterval(() => {
      try {
        this.gameTick();
      } catch (err) {
        console.error(`[room ${this.code}] game tick error`, err);
      }
    }, GAME_TICK_MS);
  }

  stopGameLoop() {
    if (this.gameTimer) {
      clearInterval(this.gameTimer);
      this.gameTimer = null;
    }
  }

  _spawnProp(type = null) {
    const t = type || PROP_TYPES[Math.floor(Math.random() * PROP_TYPES.length)];
    const prop = {
      id: `prop_${++this.propsSeq}`,
      type: t,
      x: Math.round(ARENA.left + 100 + Math.random() * (ARENA.right - ARENA.left - 200)),
      y: Math.round(ARENA.top + 80 + Math.random() * (ARENA.bottom - ARENA.top - 160)),
      spawnedAt: Date.now(),
      phase: Math.random() * Math.PI * 2,
    };
    this.props.push(prop);
    if (this.props.length > 12) this.props.shift();
    return prop;
  }

  _throwProp(player, tx, ty) {
    if (this.status !== 'lobby' || !player || !player.isHuman) return false;
    const l = player.lobby;
    const now = Date.now();
    if (!l.carrying || l.stunUntil > now || l.cooldownUntil > now) return false;
    const tox = clamp(Number(tx), ARENA.left, ARENA.right);
    const toy = clamp(Number(ty), ARENA.top, ARENA.bottom);
    if (!Number.isFinite(tox) || !Number.isFinite(toy)) return false;
    const dx = tox - l.x;
    const dy = toy - l.y;
    const dist = Math.hypot(dx, dy);
    const type = l.carrying;
    l.carrying = null;
    l.angle = Math.atan2(dy, dx);
    l.cooldownUntil = now + 350;
    const airtime = clamp(dist / 900, 0.26, 0.85) * 1000;
    this.projectiles.push({
      id: `proj_${++this.projSeq}`,
      ownerId: player.id,
      type,
      fromX: l.x,
      fromY: l.y,
      toX: tox,
      toY: toy,
      startAt: now,
      endAt: now + airtime,
    });
    return true;
  }

  _botThrow(bot, target) {
    const l = bot.lobby;
    const now = Date.now();
    if (!l.carrying || l.stunUntil > now) return;
    const spread = 26;
    const tx = target.lobby.x + (Math.random() * 2 - 1) * spread;
    const ty = target.lobby.y + (Math.random() * 2 - 1) * spread;
    const type = l.carrying;
    const dx = tx - l.x;
    const dy = ty - l.y;
    const dist = Math.hypot(dx, dy);
    l.carrying = null;
    l.angle = Math.atan2(dy, dx);
    l.nextThrowAt = now + 2000 + Math.random() * 2600;
    l.botTargetId = null;
    this.projectiles.push({
      id: `proj_${++this.projSeq}`,
      ownerId: bot.id,
      type,
      fromX: l.x,
      fromY: l.y,
      toX: clamp(tx, ARENA.left, ARENA.right),
      toY: clamp(ty, ARENA.top, ARENA.bottom),
      startAt: now,
      endAt: now + clamp(dist / 880, 0.26, 0.85) * 1000,
    });
  }

  _botThink(bot, now) {
    const l = bot.lobby;
    if (now < l.stunUntil) return;
    if (now < l.nextThinkAt) return;
    l.nextThinkAt = now + 550 + Math.random() * 750;
    if (l.carrying) {
      let target = l.botTargetId ? this.players.find((p) => p.id === l.botTargetId) : null;
      if (!target || target.id === bot.id) {
        const others = this.players.filter((p) => p.id !== bot.id);
        const humans = others.filter((p) => p.isHuman);
        target = humans.length && Math.random() < 0.5 ? humans[Math.floor(Math.random() * humans.length)] : others[Math.floor(Math.random() * others.length)];
        l.botTargetId = target?.id || null;
      }
      if (!target) return;
      const dx = target.lobby.x - l.x;
      const dy = target.lobby.y - l.y;
      const dist = Math.hypot(dx, dy);
      if (now >= l.nextThrowAt && dist < 760) {
        this._botThrow(bot, target);
        return;
      }
      l.moveX = dx;
      l.moveY = dy;
    } else {
      let nearest = null;
      let nd = 560;
      for (const pr of this.props) {
        const d = Math.hypot(pr.x - l.x, pr.y - l.y);
        if (d < nd) {
          nd = d;
          nearest = pr;
        }
      }
      if (nearest) {
        l.moveX = nearest.x - l.x;
        l.moveY = nearest.y - l.y;
      } else {
        if (!l.waypoint || Math.hypot(l.waypoint.x - l.x, l.waypoint.y - l.y) < 44 || now > l.waypointUntil) {
          l.waypoint = {
            x: ARENA.left + 140 + Math.random() * (ARENA.right - ARENA.left - 280),
            y: ARENA.top + 110 + Math.random() * (ARENA.bottom - ARENA.top - 220),
          };
          l.waypointUntil = now + 2400 + Math.random() * 2200;
        }
        l.moveX = l.waypoint.x - l.x;
        l.moveY = l.waypoint.y - l.y;
      }
    }
  }

  lobbyTick() {
    if (this.status !== 'lobby') return;
    const now = Date.now();
    if (this.countdownEndsAt && now >= this.countdownEndsAt) {
      this.startGame();
      return;
    }
    if (!this.humans().length) {
      this.manager.deleteRoom(this.code, 'empty');
      return;
    }
    if (now >= this.nextPropAt && this.props.length < 8) {
      this._spawnProp();
      this.nextPropAt = now + 1400 + Math.random() * 1000;
    }
    const dt = LOBBY_TICK_MS / 1000;
    for (const p of this.players) {
      const l = p.lobby;
      if (!l) continue;
      if (l.emote && l.emote.until < now) l.emote = null;
      if (l.stunUntil > now) continue;
      if (p.isBot) this._botThink(p, now);
      let dx = p.isBot ? l.moveX : l.inputX;
      let dy = p.isBot ? l.moveY : l.inputY;
      const len = Math.hypot(dx, dy);
      if (len > 0.01 && !(p.isBot && len < 6)) {
        const speed = p.isBot ? 175 : 285;
        const nx = dx / len;
        const ny = dy / len;
        l.x = clamp(l.x + nx * speed * dt, ARENA.left, ARENA.right);
        l.y = clamp(l.y + ny * speed * dt, ARENA.top, ARENA.bottom);
        l.angle = Math.atan2(ny, nx);
      }
      // 自动拾取身边道具
      if (!l.carrying) {
        let best = null;
        let bestD = 46;
        for (const pr of this.props) {
          const d = Math.hypot(pr.x - l.x, pr.y - l.y);
          if (d < bestD) {
            bestD = d;
            best = pr;
          }
        }
        if (best) {
          l.carrying = best.type;
          this.props = this.props.filter((pr) => pr.id !== best.id);
          l.botTargetId = null;
          if (p.isBot) l.nextThrowAt = now + 850 + Math.random() * 1200;
        }
      }
    }
    // 投掷物飞行到达结算
    const landed = this.projectiles.filter((pr) => now >= pr.endAt);
    if (landed.length) {
      this.projectiles = this.projectiles.filter((pr) => now < pr.endAt);
      for (const pr of landed) {
        let hit = null;
        let hitDist = 58;
        for (const p of this.players) {
          if (p.id === pr.ownerId) continue;
          const d = Math.hypot(p.lobby.x - pr.toX, p.lobby.y - pr.toY);
          if (d < hitDist) {
            hitDist = d;
            hit = p;
          }
        }
        if (!hit) continue;
        const owner = this.players.find((p) => p.id === pr.ownerId);
        const l = hit.lobby;
        const dx = pr.toX - pr.fromX;
        const dy = pr.toY - pr.fromY;
        const len = Math.hypot(dx, dy) || 1;
        l.stunUntil = now + 1200;
        l.squashUntil = now + 430;
        l.hitSeq = (l.hitSeq || 0) + 1;
        l.emote = { text: EMOTES[Math.floor(Math.random() * EMOTES.length)], until: now + 1500, seq: l.hitSeq };
        l.x = clamp(l.x + (dx / len) * 62, ARENA.left, ARENA.right);
        l.y = clamp(l.y + (dy / len) * 62, ARENA.top, ARENA.bottom);
        l.moveX = 0;
        l.moveY = 0;
        if (l.carrying) {
          this._spawnPropAt(l.carrying, l.x, l.y);
          l.carrying = null;
        }
        if (owner) owner.lobby.score = (owner.lobby.score || 0) + 1;
        this.lobbyLastHit = {
          id: `hit_${now}_${pr.id}`,
          attackerId: pr.ownerId,
          attackerName: owner?.name || '神秘人',
          targetId: hit.id,
          targetName: hit.name,
          type: pr.type,
          at: now,
          x: Math.round(pr.toX),
          y: Math.round(pr.toY),
          emote: l.emote.text,
        };
      }
    }
    this.broadcastLobby();
  }

  _spawnPropAt(type, x, y) {
    this.props.push({
      id: `prop_${++this.propsSeq}`,
      type,
      x: clamp(Math.round(x), ARENA.left + 20, ARENA.right - 20),
      y: clamp(Math.round(y), ARENA.top + 20, ARENA.bottom - 20),
      spawnedAt: Date.now(),
      phase: Math.random() * Math.PI * 2,
    });
    if (this.props.length > 12) this.props.shift();
  }

  setInput(playerId, dx, dy) {
    const p = this.players.find((x) => x.id === playerId && x.isHuman);
    if (!p || !p.lobby) return;
    p.lobby.inputX = clamp(Number(dx) || 0, -1, 1);
    p.lobby.inputY = clamp(Number(dy) || 0, -1, 1);
    this.lastHumanActivity = Date.now();
  }

  throwProp(playerId, tx, ty) {
    const p = this.players.find((x) => x.id === playerId && x.isHuman);
    if (!p) return false;
    this.lastHumanActivity = Date.now();
    return this._throwProp(p, tx, ty);
  }

  setReady(playerId, ready) {
    if (this.status !== 'lobby') throw new Error('当前不在等待大厅');
    const p = this.players.find((x) => x.id === playerId && x.isHuman);
    if (!p) throw new Error('玩家不存在');
    p.ready = !!ready;
    this.recomputeReady();
    this.lastHumanActivity = Date.now();
    this.broadcastLobby();
    return { ready: p.ready, ...this.readyInfo() };
  }

  setSpeed(playerId, speed) {
    if (this.status !== 'lobby') throw new Error('对局开始后不能修改节奏');
    if (playerId !== this.hostId) throw new Error('只有房主可以切换节奏');
    const opt = GAME.SPEED_OPTIONS.find((x) => x.id === speed);
    if (!opt) throw new Error('未知节奏');
    this.speed = opt.id;
    this.speedScale = opt.scale;
    this.broadcastLobby();
    return { speed: this.speed };
  }

  // ───────────────────────── 对局开始与阶段调度 ─────────────────────────

  startGame() {
    if (this.status !== 'lobby') return;
    this.stopLobbyLoop();
    this.status = 'playing';
    this.countdownEndsAt = null;
    this.startedAt = Date.now();
    this.props = [];
    this.projectiles = [];
    const players = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      charId: p.charId,
      avatarUrl: p.avatarUrl || CHARACTER_BY_ID[p.charId]?.image || null,
      isBot: p.isBot,
      color: p.color,
    }));
    const seed = hashSeed(`${this.code}:${this.startedAt}:${Date.now()}`);
    this.game = new GameEngine({
      players,
      seed,
      speed: this.speed,
      speedScale: this.speedScale,
      roomCode: this.code,
    });
    this.game.start();
    try {
      this.replayRecorder = createReplayRecorder(this);
    } catch (err) {
      console.error(`[room ${this.code}] replay recorder init failed`, err);
      this.replayRecorder = null;
    }
    this.gameStartedAt = Date.now();
    this.phaseEndsAt = Date.now() + Math.round(GAME.PHASES.opening * this.speedScale);
    this.game.state.phaseEndsAt = this.phaseEndsAt;
    this.autoRollDone = false;
    this.botTasks = [];
    this.io.to(this.channel).emit('game:started', {
      roomCode: this.code,
      startedAt: this.gameStartedAt,
      speed: this.speed,
      speedScale: this.speedScale,
      seed,
    });
    this.startGameLoop();
    this.flushGame();
    this._kickoffLLM(this.game.state.round);
    this._logRoom('game_start', { seed, speed: this.speed });
  }

  /** 开盘帮主台词：先用本地语料即时返回；若配置了 OpenAI 兼容接口，3 秒内异步替换为 LLM 台词，超时自动保留兜底。 */
  _kickoffLLM(round) {
    if (!llmConfigured() || !this.game) return;
    try {
      const ctx = this.game.bossContextForLLM();
      generateLLMSpeech(ctx)
        .then((text) => {
          if (!text || !this.game) return;
          if (this.game.state.status !== 'playing') return;
          if (this.game.state.round !== round) return;
          if (this.game.applyBossSpeech(text, 'llm', round)) {
            this.flushGame();
            this._logRoom('llm_speech_applied', { round });
          }
        })
        .catch(() => {});
    } catch {
      /* 兜底逻辑不受影响 */
    }
  }

  _logRoom(type, data = {}) {
    if (!this.game) return;
    this.game._log(`room_${type}`, data);
  }

  /** 交易期时长：用户模式一律固定 240s；仅自动化测试可用环境变量临时缩短（不进入前端选项） */
  _tradingMs() {
    const testMs = Number(process.env.CM_TEST_TRADING_MS);
    return Number.isFinite(testMs) && testMs >= 2000 ? Math.round(testMs) : GAME.PHASES.trading;
  }

  enterRolling(now = Date.now()) {
    const g = this.game.state;
    this.game.beginRolling();
    this.phaseEndsAt = now + Math.round(GAME.PHASES.rollingMax * this.speedScale);
    g.phaseEndsAt = this.phaseEndsAt;
    this.autoRollDone = false;
    const bots = this.players.filter((p) => p.isBot);
    const startAt = g.phaseStartedAt;
    const autoAt = g.autoRollAt;
    this.botTasks = bots.map((bot) => {
      const delay = Math.round((500 + this.game.rng.next() * 3900) * this.speedScale);
      return {
        at: Math.min(autoAt - 150, startAt + delay),
        label: `roll:${bot.name}`,
        run: () => {
          try {
            this.game.rollDice(bot.id);
          } catch {
            /* 已掷过 */
          }
        },
      };
    });
  }

  resolveRolling(now = Date.now()) {
    if (this.game.state.phase !== 'rolling') return;
    this.botTasks = [];
    this.game.resolveDice();
    const g = this.game.state;
    this.phaseEndsAt = now + this._tradingMs();
    g.phaseEndsAt = this.phaseEndsAt;
    this.autoRollDone = false;
    try {
      this.botTasks = planBotTrading(this.game);
    } catch (err) {
      console.error(`[room ${this.code}] planBotTrading failed`, err);
      this.botTasks = [];
    }
  }

  enterClosing(now = Date.now()) {
    this.botTasks = [];
    const g = this.game.state;
    this.game.computeClosing();
    this.phaseEndsAt = now + Math.round(GAME.PHASES.closing * this.speedScale);
    g.phaseEndsAt = this.phaseEndsAt;
  }

  finishClosing(now = Date.now()) {
    this.botTasks = [];
    const res = this.game.finishClosing();
    const g = this.game.state;
    if (res.finished) {
      this.status = 'finished';
      g.phaseEndsAt = null;
      this.phaseEndsAt = null;
      this.stopGameLoop();
      this.finishedAt = Date.now();
      this.onGameFinished();
    } else {
      this.phaseEndsAt = now + Math.round(GAME.PHASES.opening * this.speedScale);
      g.phaseEndsAt = this.phaseEndsAt;
      this.autoRollDone = false;
      this._kickoffLLM(g.round);
    }
  }

  onGameFinished() {
    // 先广播/记录终局帧（终局排名、终局高光与最终状态），再封存回放与归档
    try { this.flushGame(); } catch (err) { console.error(`[room ${this.code}] final flush failed`, err); }
    // 若房主已离线，把房主转给仍在线的真人玩家，保证可以重开
    if (this.hostId && !this.players.find((p) => p.id === this.hostId && p.isHuman && p.socketId)) {
      const nextHost = this.players.find((p) => p.isHuman && p.socketId) || this.players.find((p) => p.isHuman);
      if (nextHost) this.hostId = nextHost.id;
      this._syncHostFlags();
    }
    try {
      if (this.replayRecorder) {
        this.replayInfo = this.replayRecorder.finish();
        this.replayRecorder = null;
      }
    } catch (err) {
      console.error(`[room ${this.code}] replay finalize failed`, err);
    }
    try {
      this.archiveInfo = archiveGame(this);
    } catch (err) {
      console.error(`[room ${this.code}] archive failed`, err);
      this.archiveInfo = null;
    }
    this._logRoom('game_finished', { archive: this.archiveInfo?.dir || null });
  }

  gameTick() {
    if (this.status !== 'playing' || !this.game) return;
    const now = Date.now();
    let changed = false;
    if (this.botTasks.length) {
      const due = [];
      const rest = [];
      for (const task of this.botTasks) {
        if (task.at <= now) due.push(task);
        else rest.push(task);
      }
      this.botTasks = rest;
      for (const task of due) {
        try {
          task.run();
          changed = true;
        } catch (err) {
          // 计划可能因盘面变化失效
        }
      }
    }
    if (this.game.tick(now)) changed = true;
    const g = this.game.state;
    if (g.phase === 'opening') {
      if (now >= this.phaseEndsAt) {
        this.enterRolling(now);
        changed = true;
      }
    } else if (g.phase === 'rolling') {
      if (now >= g.autoRollAt && !this.autoRollDone) {
        this.game.autoRollMissing();
        this.autoRollDone = true;
        changed = true;
      }
      if (this.game.allRolled() || now >= this.phaseEndsAt) {
        if (!this.game.allRolled()) this.game.autoRollMissing();
        this.resolveRolling(now);
        changed = true;
      }
    } else if (g.phase === 'trading') {
      if (now >= this.phaseEndsAt) {
        this.enterClosing(now);
        changed = true;
      }
    } else if (g.phase === 'closing') {
      if (now >= this.phaseEndsAt) {
        this.finishClosing(now);
        changed = true;
      }
    }
    if (changed) this.flushGame();
  }

  flushGame() {
    if (!this.game) return;
    const events = this.game.takeEvents();
    this._replayHashes = {};
    this.broadcastGame();
    if (this.replayRecorder) {
      for (const p of this.game.state.players) {
        if (!this._replayHashes[p.id]) {
          try {
            const v = this.game.viewFor(p.id);
            if (v) this._replayHashes[p.id] = viewHash(v);
          } catch { /* ignore */ }
        }
      }
    }
    if (events.length) this.emitGameEvents(events);
    try {
      if (this.replayRecorder) {
        const state = JSON.parse(JSON.stringify(this.game.state));
        this.replayRecorder.record({ state, events, hashes: this._replayHashes });
      }
    } catch (err) {
      console.error(`[room ${this.code}] replay record failed`, err);
    }
  }

  recordClientUi(playerId, payload = {}) {
    if (this.replayRecorder) this.replayRecorder.recordUi(playerId, payload);
  }

  emitGameEvents(events) {
    for (const p of this.players.filter((x) => x.isHuman && x.socketId)) {
      const list = events.filter((e) => !e.to || e.to === p.id).map(({ to, ...rest }) => rest);
      if (list.length) this.io.to(p.socketId).emit('game:events', { events: list });
    }
  }

  broadcastGame() {
    if (!this.game) return;
    for (const p of this.players.filter((x) => x.isHuman && x.socketId)) {
      try {
        const view = this.game.viewFor(p.id);
        if (view) {
          view.you.isHost = p.id === this.hostId;
          view.hostId = this.hostId;
          this.io.to(p.socketId).emit('game:state', view);
          this._replayHashes[p.id] = viewHash(view);
        }
      } catch (err) {
        console.error(`[room ${this.code}] broadcastGame error for ${p.name}`, err);
      }
    }
  }

  sendGameStateTo(player) {
    if (!this.game || !player?.socketId) return;
    const view = this.game.viewFor(player.id);
    if (view) {
      view.you.isHost = player.id === this.hostId;
      view.hostId = this.hostId;
      this.io.to(player.socketId).emit('game:state', view);
    }
  }

  // ───────────────────────── 玩家动作（游戏内） ─────────────────────────

  _requirePlaying(playerId) {
    if (this.status !== 'playing' || !this.game) throw new Error('对局未开始或已结束');
    const p = this.players.find((x) => x.id === playerId && x.isHuman);
    if (!p) throw new Error('玩家不存在');
    return p;
  }

  roll(playerId) {
    this._requirePlaying(playerId);
    const res = this.game.rollDice(playerId);
    const now = Date.now();
    this.lastHumanActivity = now;
    if (res.allRolled) {
      this.resolveRolling(now);
      this.flushGame();
    } else {
      this.broadcastGame();
    }
    return res;
  }

  resolveDecision(playerId, decisionId, accept) {
    this._requirePlaying(playerId);
    const res = this.game.resolveDecision(playerId, decisionId, accept);
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  trade(playerId, payload) {
    this._requirePlaying(playerId);
    const res = this.game.trade(playerId, payload);
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  useCard(playerId, payload) {
    this._requirePlaying(playerId);
    const res = this.game.useCard(playerId, payload);
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  gangAction(playerId, action, payload = {}) {
    this._requirePlaying(playerId);
    let res;
    switch (action) {
      case 'createAlliance':
        res = this.game.createAlliance(playerId, payload.partnerId || null);
        break;
      case 'joinAlliance':
        res = this.game.joinAlliance(playerId);
        break;
      case 'leave':
        res = this.game.leaveGang(playerId);
        break;
      case 'create':
        res = this.game.createGang(playerId);
        break;
      case 'join':
        res = this.game.joinGang(playerId, payload.gangId);
        break;
      case 'invite':
        res = this.game.inviteToGang(playerId, payload.targetId);
        break;
      case 'donate':
        res = this.game.donateGang(playerId, payload.amount);
        break;
      case 'op':
        res = this.game.gangOp(playerId, payload);
        break;
      default:
        throw new Error('未知帮派操作');
    }
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  chat(playerId, payload = {}) {
    this._requirePlaying(playerId);
    let res;
    if (payload.scope === 'group') {
      res = this.game.chatGroup(playerId, payload.groupId, payload.text);
    } else {
      res = this.game.chatPublic(playerId, payload.text);
    }
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  createGroup(playerId, payload = {}) {
    this._requirePlaying(playerId);
    const res = this.game.createGroup(playerId, payload);
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  resolveLeak(playerId, leakId, action) {
    this._requirePlaying(playerId);
    const res = this.game.resolveLeak(playerId, leakId, action);
    this.lastHumanActivity = Date.now();
    this.flushGame();
    return res;
  }

  // ───────────────────────── 房间生命周期 ─────────────────────────

  removeHuman(playerId, { reason = 'leave', silent = false } = {}) {
    const p = this.players.find((x) => x.id === playerId && x.isHuman);
    if (!p) return;
    if (p.leaveTimer) clearTimeout(p.leaveTimer);
    if (p.socketId) {
      const s = this.io.sockets.sockets.get(p.socketId);
      if (s) s.leave(this.channel);
    }
    if (this.status === 'lobby') {
      const oldPos = { x: p.lobby?.x, y: p.lobby?.y };
      this.players = this.players.filter((x) => x.id !== p.id);
      if (this.hostId === p.id) {
        const next = this.players.find((x) => x.isHuman);
        this.hostId = next?.id || null;
      }
      if (!this.players.some((x) => x.isHuman)) {
        this.manager.deleteRoom(this.code, reason);
        return;
      }
      // 用 AI 占位补回该角色
      const ch = CHARACTER_BY_ID[p.charId];
      if (ch && !this.players.some((x) => x.charId === p.charId)) {
        this._addPlayerBase({
          id: `bot:${ch.id}`,
          name: this._uniqueName(ch.botName || ch.shortRole),
          charId: ch.id,
          isBot: true,
          ready: false,
          x: oldPos.x,
          y: oldPos.y,
        });
      }
      this._fillBots();
      this._syncHostFlags();
      this.recomputeReady();
      if (!silent) this.io.to(this.channel).emit('room:left', { playerId: p.id, name: p.name });
      this.broadcastLobby();
    } else {
      // 对局中/终局：保留玩家在房间与对局中（可重连）
      p.socketId = null;
      if (this.hostId === p.id) {
        const next = this.players.find((x) => x.isHuman && x.id !== p.id && x.socketId) || this.players.find((x) => x.isHuman && x.id !== p.id);
        if (next) this.hostId = next.id;
      }
      this._syncHostFlags();
      if (this.status === 'finished' && !this.players.some((x) => x.isHuman && x.socketId)) {
        // 所有人离开且终局结束，延迟清理
        setTimeout(() => {
          if (this.status === 'finished' && !this.players.some((x) => x.isHuman && x.socketId)) this.manager.deleteRoom(this.code, 'finished-empty');
        }, 30000);
      }
    }
  }

  leave(playerId) {
    if (this.status === 'playing') throw new Error('对局进行中，暂时不能退出；刷新页面可自动重连');
    const p = this.players.find((x) => x.id === playerId && x.isHuman);
    if (!p) return { ok: true };
    if (p.socketId) {
      const sock = this.io.sockets.sockets.get(p.socketId);
      if (sock) {
        sock.emit('room:left', { playerId: p.id, name: p.name, self: true });
        sock.leave(this.channel);
      }
    }
    this.removeHuman(playerId, { reason: 'left' });
    return { ok: true };
  }

  rematch(playerId) {
    if (this.status !== 'finished') throw new Error('只有终局结束后才能再来一局');
    if (playerId !== this.hostId) throw new Error('只有房主可以发起再来一局');
    const humans = this.players.filter((p) => p.isHuman).map((p) => ({ ...p }));
    if (!humans.length) throw new Error('房间内没有真人玩家');
    this.stopGameLoop();
    this.stopLobbyLoop();
    this.game = null;
    this.archiveInfo = null;
    this.status = 'lobby';
    this.countdownEndsAt = null;
    this.botsReady = false;
    this.props = [];
    this.projectiles = [];
    this.lobbyLastHit = null;
    this.botTasks = [];
    this.phaseEndsAt = null;
    this.finishedAt = null;
    this.gameStartedAt = null;
    this.players = [];
    for (const h of humans) {
      const old = h;
      const p = {
        id: h.id,
        name: h.name,
        charId: h.charId,
        avatarUrl: h.avatarUrl || CHARACTER_BY_ID[h.charId]?.image || null,
        color: CHARACTER_BY_ID[h.charId]?.color || h.color,
        isBot: false,
        isHuman: true,
        token: h.token,
        socketId: h.socketId || null,
        ready: false,
        joinedAt: h.joinedAt,
        disconnectedAt: null,
        leaveTimer: null,
        lobby: this._makeLobby(0, 0),
      };
      this.players.push(p);
    }
    this.hostId = humans.some((h) => h.id === playerId) ? playerId : humans[0].id;
    this.players.forEach((p, i) => {
      const pos = this._startPos(i);
      p.lobby = this._makeLobby(pos.x, pos.y);
    });
    this._fillBots();
    this._syncHostFlags();
    this.recomputeReady();
    for (const h of this.players.filter((x) => x.isHuman)) {
      if (h.socketId) {
        const sock = this.io.sockets.sockets.get(h.socketId);
        if (sock) sock.join(this.channel);
      }
    }
    this.startLobbyLoop();
    this.broadcastLobby();
    return { ok: true, roomCode: this.code };
  }

  handleDisconnect(socketId) {
    const p = this.players.find((x) => x.socketId === socketId);
    if (!p || !p.isHuman) return;
    p.socketId = null;
    p.disconnectedAt = Date.now();
    if (this.status === 'finished' && this.hostId === p.id) {
      const next = this.players.find((x) => x.isHuman && x.id !== p.id && x.socketId) || this.players.find((x) => x.isHuman && x.id !== p.id);
      if (next) this.hostId = next.id;
      this._syncHostFlags();
    }
    if (this.status === 'lobby') {
      if (p.leaveTimer) clearTimeout(p.leaveTimer);
      p.leaveTimer = setTimeout(() => {
        if (this.status === 'lobby' && !p.socketId) {
          this.removeHuman(p.id, { reason: 'disconnect-timeout', silent: true });
        }
      }, HUMAN_LEAVE_GRACE_MS);
    }
  }

  summary() {
    const humans = this.players.filter((p) => p.isHuman);
    const bots = this.players.filter((p) => p.isBot);
    return {
      code: this.code,
      status: this.status,
      speed: this.speed,
      speedLabel: GAME.SPEED_OPTIONS.find((x) => x.id === this.speed)?.label || '',
      hostId: this.hostId,
      createdAt: this.createdAt,
      humansCount: humans.length,
      botsCount: bots.length,
      humanChars: humans.map((h) => h.charId),
      humanNames: humans.map((h) => h.name),
      // 预留统一玩家资料接口：每个真人的姓名 + 自上传头像 URL
      humanProfiles: humans.map((h) => ({ name: h.name, avatarUrl: h.avatarUrl || CHARACTER_BY_ID[h.charId]?.image || null })),
      canJoin:
        this.status === 'lobby' &&
        !this.countdownEndsAt &&
        humans.length < 10,
      countdownEndsAt: this.countdownEndsAt,
      phase: this.game?.state.phase || null,
      round: this.game?.state.round || null,
      archive: this.archiveInfo,
    };
  }

  destroy() {
    this.stopLobbyLoop();
    this.stopGameLoop();
    for (const p of this.players) {
      if (p.leaveTimer) clearTimeout(p.leaveTimer);
    }
  }
}

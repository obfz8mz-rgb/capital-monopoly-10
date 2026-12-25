import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { ARCHIVE_ROOT } from './archive.js';
import { GameEngine } from './game/engine.js';

const safe = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '');

function viewHash(view) {
  if (!view) return null;
  const clone = JSON.parse(JSON.stringify(view));
  delete clone.hostId;
  delete clone.serverNow;
  if (clone.you) delete clone.you.isHost;
  return crypto.createHash('sha256').update(JSON.stringify(clone)).digest('hex');
}

/**
 * 全量 POV 回放记录器（事件 + 权威状态快照 + 每玩家视角 hash + 客户端 UI 遥测）。
 * 每个 flushGame 记录一帧：at / state（含隐藏信息与 30 家量化基金状态）/ 本帧事件 / 玩家 view hash。
 * 归档时压缩为 replay/frames.jsonl.gz；回放时从权威状态重建 viewFor(playerId)，不重跑 DeepSeek/量化。
 */
export function createReplayRecorder(room) {
  const st = room.game.state;
  const roomCode = safe(room.code);
  const gameId = `game_${st.seed}`;
  const dir = path.join(ARCHIVE_ROOT, `room_${roomCode}`, gameId, 'replay');
  fs.mkdirSync(dir, { recursive: true });
  const rawPath = path.join(dir, 'frames.jsonl');
  const fd = fs.openSync(rawPath, 'w');
  const uiByPlayer = {};
  let frames = 0;
  let finished = false;
  const startedAt = st.startedAt || Date.now();

  function record({ state, events = [], hashes = {} }) {
    if (finished) return;
    const ui = {};
    for (const p of state.players.filter((x) => x.isHuman)) if (uiByPlayer[p.id]) ui[p.id] = uiByPlayer[p.id];
    const frame = { at: Date.now(), rel: Date.now() - startedAt, state, events, hashes, ui };
    fs.writeSync(fd, `${JSON.stringify(frame)}\n`);
    frames += 1;
  }

  function recordUi(playerId, payload = {}) {
    if (finished || !playerId) return;
    const pick = {};
    for (const k of ['tab', 'selected', 'panelOpen', 'modal', 'theme', 'width', 'height', 'dpr', 'highlight']) {
      if (payload[k] !== undefined) pick[k] = payload[k];
    }
    uiByPlayer[playerId] = { ...(uiByPlayer[playerId] || {}), ...pick, at: Date.now() };
  }

  function finish() {
    if (finished) return null;
    finished = true;
    try { fs.closeSync(fd); } catch { /* ignore */ }
    const gzPath = path.join(dir, 'frames.jsonl.gz');
    if (fs.existsSync(rawPath)) {
      fs.writeFileSync(gzPath, zlib.gzipSync(fs.readFileSync(rawPath), { level: 6 }));
      fs.unlinkSync(rawPath);
    }
    const meta = {
      version: 2,
      roomCode,
      gameId,
      seed: st.seed,
      startedAt,
      endedAt: st.endedAt || Date.now(),
      players: st.players.map((p) => ({ id: p.id, name: p.name, charId: p.charId, avatarUrl: p.avatarUrl || null, isHuman: !!p.isHuman, isBot: !!p.isBot })),
      hostId: room.hostId || null,
      frames,
      files: { frames: 'frames.jsonl.gz' },
      note: '按玩家视角从每帧权威状态重建 viewFor；hash 与实时广播一致。客户端 UI 状态来自 client:ui 遥测。',
    };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8');
    return { dir, manifest: `${roomCode}/${gameId}`, frames, files: ['manifest.json', 'frames.jsonl.gz'] };
  }

  return { dir, gameId, record, recordUi, finish };
}

export function getReplayManifest(roomCode, gameId) {
  const dir = path.join(ARCHIVE_ROOT, `room_${safe(roomCode)}`, safe(gameId), 'replay');
  const mp = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mp)) return null;
  try { return JSON.parse(fs.readFileSync(mp, 'utf8')); } catch { return null; }
}

export function loadReplayFrames(roomCode, gameId) {
  const dir = path.join(ARCHIVE_ROOT, `room_${safe(roomCode)}`, safe(gameId), 'replay');
  const gp = path.join(dir, 'frames.jsonl.gz');
  if (!fs.existsSync(gp)) return [];
  const raw = zlib.gunzipSync(fs.readFileSync(gp)).toString('utf8');
  return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/**
 * 生成指定玩家的 POV 回放：每帧按该玩家可见性重建 view，并校验实时广播 hash。
 * 返回 { meta, frames:[{at, rel, view, events, ui}], hashChecks }。
 */
export function buildReplayPov(roomCode, gameId, playerId) {
  const manifest = getReplayManifest(roomCode, gameId);
  if (!manifest) return null;
  const player = manifest.players.find((p) => p.id === playerId) || null;
  if (!player) return { error: 'PLAYER_NOT_FOUND', manifest };
  const rawFrames = loadReplayFrames(roomCode, gameId);
  const frames = [];
  let checked = 0;
  let passed = 0;
  let firstMismatch = null;
  for (const f of rawFrames) {
    let engine;
    try { engine = GameEngine.fromSnapshot(JSON.parse(JSON.stringify(f.state))); } catch { continue; }
    const view = engine.viewFor(playerId);
    if (!view) continue;
    view.you.isHost = false;
    view.hostId = manifest.hostId || null;
    view.serverNow = f.at;
    const h = viewHash(view);
    if (f.hashes && f.hashes[playerId]) {
      checked += 1;
      if (f.hashes[playerId] === h) passed += 1;
      else if (!firstMismatch) firstMismatch = { at: f.at, expected: f.hashes[playerId], actual: h };
    }
    const events = (f.events || []).filter((e) => !e.to || e.to === playerId).map(({ to, ...rest }) => rest);
    frames.push({ at: f.at, rel: f.rel, view, events, ui: (f.ui && f.ui[playerId]) || null });
  }
  return {
    meta: { ...manifest, player },
    frames,
    hashChecks: { total: checked, passed, firstMismatch, ok: checked > 0 && checked === passed },
  };
}

export { viewHash };

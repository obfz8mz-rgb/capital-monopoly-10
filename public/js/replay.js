import { loadThemes } from './theme.js';
import { preloadCoreImages } from './assets.js';
import { GameView } from './game/game.js';

const $ = (s) => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const fakeNet = { emit() {}, on() {}, emitAck: async () => ({ ok: false, error: 'replay is read-only' }) };
const fakeSound = { play() {} };

let game = null;
let frames = [];
let meta = null;
let playerId = null;
let room = null;
let gameId = null;
let paused = false;
let speed = 1;
let playStart = 0;
let offset = 0;
let nextFrame = 0;
let raf = 0;
let rafId = 0;

function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

async function initGame() {
  await Promise.all([loadThemes(), preloadCoreImages()]);
  game = new GameView({
    canvas: $('#game-canvas'),
    frame: $('#game-frame'),
    chatWrap: $('#chat-input-wrap'),
    chatInput: $('#chat-input'),
    chatSend: $('#chat-send'),
    net: fakeNet,
    sound: fakeSound,
    toast: () => {},
    onReturnTitle: () => {},
    onShowRules: () => {},
    onRematch: () => {},
    onSoundChange: () => {},
  });
  // 回放模式：不启用操作热区/输入，不发任何 socket
  game._replayMode = true;
}

function applyUi(frame) {
  if (!game || !frame) return;
  const ui = frame.ui;
  if (ui) {
    if (ui.tab && ['stocks', 'gangs', 'chat', 'hand'].includes(ui.tab)) game.activeTab = ui.tab;
    if (ui.selected && game.companiesById.has(ui.selected)) game.stockSelectedId = ui.selected;
    if (ui.panelOpen !== undefined) game.panelOpen = !!ui.panelOpen;
  }
  if (!game.stockSelectedId) {
    const first = game.state?.companies?.find((c) => c.listed && !c.delisted) || game.state?.companies?.[0];
    if (first) game.stockSelectedId = first.id;
  }
}

function applyFrame(i, fast = false) {
  const f = frames[i];
  if (!f) return;
  try {
    game.setState(f.view);
    if (f.events?.length) game.receiveEvents(f.events);
    applyUi(f);
  } catch (err) {
    console.error('replay frame error', err);
  }
}

function renderTick() {
  if (!frames.length) return;
  if (!paused) {
    const elapsed = offset + (performance.now() - playStart) * speed;
    while (nextFrame < frames.length) {
      const f = frames[nextFrame];
      const rel = f.rel ?? Math.max(0, f.at - (meta?.startedAt || f.at));
      if (rel <= elapsed) {
        applyFrame(nextFrame);
        nextFrame += 1;
      } else break;
    }
    const cur = frames[Math.min(nextFrame, frames.length) - 1];
    const curRel = cur?.rel ?? 0;
    const total = frames[frames.length - 1]?.rel ?? 1;
    const shown = Math.min(total, elapsed);
    $('#replay-progress > div').style.width = `${Math.max(0, Math.min(100, (shown / Math.max(1, total)) * 100))}%`;
    $('#replay-time').textContent = `${fmtTime(shown)} / ${fmtTime(total)}`;
    if (nextFrame >= frames.length) {
      paused = true;
      $('#replay-toggle').textContent = '重播';
    }
  }
  raf = requestAnimationFrame(renderTick);
}

function togglePlay() {
  if (!frames.length) return;
  if (nextFrame >= frames.length) {
    // 重播
    nextFrame = 0;
    offset = 0;
    playStart = performance.now();
    paused = false;
    $('#replay-toggle').textContent = '暂停';
    return;
  }
  if (paused) {
    paused = false;
    playStart = performance.now();
    $('#replay-toggle').textContent = '暂停';
  } else {
    offset += (performance.now() - playStart) * speed;
    paused = true;
    $('#replay-toggle').textContent = '继续';
  }
}

async function loadPlayersForGame(r, g) {
  const resp = await fetch(`/api/replay/${encodeURIComponent(r)}/${encodeURIComponent(g)}/manifest`);
  if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || '回放不存在');
  const { manifest } = await resp.json();
  const sel = $('#replay-player');
  sel.innerHTML = '';
  for (const p of manifest.players) {
    const op = document.createElement('option');
    op.value = p.id;
    op.textContent = `${p.name}${p.isHuman ? '（真人）' : '（AI）'}`;
    sel.appendChild(op);
  }
  return manifest;
}

async function loadPov(r, g, pid) {
  room = r;
  gameId = g;
  playerId = pid;
  const resp = await fetch(`/api/replay/${encodeURIComponent(r)}/${encodeURIComponent(g)}/pov/${encodeURIComponent(pid)}`);
  const data = await resp.json();
  if (!resp.ok || !data.ok) throw new Error(data.error || '回放加载失败');
  frames = data.frames || [];
  if (!frames.length) throw new Error('该玩家没有可回放的帧');
  meta = data.meta;
  window.__replay = { meta, frames, hashChecks: data.hashChecks };
  $('#replay-error').textContent = '';
  $('#replay-overlay').classList.add('hidden');
  $('#replay-bar').classList.remove('hidden');
  const sel = $('#replay-player');
  sel.innerHTML = '';
  for (const p of meta.players) {
    const op = document.createElement('option');
    op.value = p.id;
    op.textContent = `${p.name}${p.isHuman ? '（真人）' : '（AI）'}`;
    sel.appendChild(op);
  }
  sel.value = pid;
  sel.onchange = () => loadPov(room, gameId, sel.value).catch(showErr);
  $('#replay-meta').textContent = `${meta.roomCode} · ${meta.gameId} · ${meta.player?.name || ''} · hash ${data.hashChecks?.passed ?? 0}/${data.hashChecks?.total ?? 0}`;
  // 启停回放
  if (raf) cancelAnimationFrame(raf);
  cancelAnimationFrame(rafId);
  if (game) game.leave();
  await initGame();
  game.enter({ playerId: pid, roomCode: room });
  game._replayMode = true;
  nextFrame = 0;
  offset = 0;
  paused = false;
  $('#replay-toggle').textContent = '暂停';
  playStart = performance.now();
  renderTick();
}

function showErr(err) {
  const el = $('#replay-error');
  if (el) el.textContent = String(err?.message || err);
  $('#replay-overlay').classList.remove('hidden');
  console.error(err);
}

async function boot() {
  $('#replay-load').onclick = async () => {
    try {
      const r = $('#replay-room').value.trim().toUpperCase();
      const g = $('#replay-game').value.trim();
      let pid = $('#replay-player-sel').value;
      if (!pid) {
        const m = await loadPlayersForGame(r, g);
        const first = m.players.find((p) => p.isHuman) || m.players[0];
        pid = first?.id;
      }
      await loadPov(r, g, pid);
    } catch (err) { showErr(err); }
  };
  $('#replay-toggle').onclick = togglePlay;
  $('#replay-speed').onchange = (e) => {
    const newSpeed = Number(e.target.value) || 1;
    if (!paused) offset += (performance.now() - playStart) * speed;
    speed = newSpeed;
    playStart = performance.now();
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target === document.body) { e.preventDefault(); togglePlay(); }
  });
  // 自动从 URL 加载
  const r = (qs.get('room') || '').toUpperCase();
  const g = qs.get('game') || '';
  const p = qs.get('player') || '';
  if (r && g) {
    try {
      $('#replay-room').value = r;
      $('#replay-game').value = g;
      let pid = p;
      if (!pid) {
        const m = await loadPlayersForGame(r, g);
        const first = m.players.find((x) => x.isHuman) || m.players[0];
        pid = first?.id;
      }
      await loadPov(r, g, pid);
    } catch (err) { showErr(err); }
  } else {
    // 给出手动入口：用户可直接输入 room/game
    $('#replay-load').onclick = async () => {
      try {
        const r2 = $('#replay-room').value.trim().toUpperCase();
        const g2 = $('#replay-game').value.trim();
        const m = await loadPlayersForGame(r2, g2);
        const sel = $('#replay-player-sel');
        sel.innerHTML = '';
        for (const pl of m.players) { const op = document.createElement('option'); op.value = pl.id; op.textContent = `${pl.name}${pl.isHuman ? '（真人）' : '（AI）'}`; sel.appendChild(op); }
      } catch (err) { showErr(err); }
    };
  }
}

boot().catch(showErr);
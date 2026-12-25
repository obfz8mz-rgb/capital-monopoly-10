import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKER_CATEGORY_LABELS } from './game/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE_ROOT = path.join(ROOT, 'data', 'archive');

function csvEscape(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * 轻量归档：高光打点 + 全量事件日志 + 终局快照。
 * 说明：4K 录屏分片、NVENC 合片与双云镜像按当前规划后置，本函数为其预留稳定的数据接口。
 */
export function archiveGame(room) {
  const game = room.game;
  if (!game) return null;
  const state = game.state;
  const seed = state.seed || Date.now();
  const gameId = `game_${seed}`;
  const dir = path.join(ARCHIVE_ROOT, `room_${room.code}`, gameId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = state.startedAt || room.gameStartedAt || Date.now();
  const endedAt = state.endedAt || Date.now();
  const log = game.getLog();
  const markers = game.getMarkers();

  const jsonlPath = path.join(dir, 'full_game_data.jsonl');
  const lines = log.map((entry) => JSON.stringify(entry));
  lines.push(
    JSON.stringify({
      t: endedAt - startedAt,
      at: endedAt,
      round: state.round,
      phase: 'finished',
      type: 'final_snapshot',
      final: state.final,
      roundHistory: state.rounds,
    }),
  );
  fs.writeFileSync(jsonlPath, `${lines.join('\n')}\n`, 'utf8');

  const markersJson = {
    roomCode: room.code,
    gameId,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    durationMs: endedAt - startedAt,
    categories: MARKER_CATEGORY_LABELS,
    markers,
    note: '4K 录屏分片与 MP4 合片接口后置；timecode 相对本局开局时间，可直接用于后续录屏时间轴对齐。',
  };
  fs.writeFileSync(path.join(dir, 'highlights_markers.json'), JSON.stringify(markersJson, null, 2), 'utf8');

  const header = ['类别', '标签', '回合', '开始时间', '结束时间', '时长(ms)', '详情'];
  const rows = markers.map((m) => [
    m.categoryLabel || MARKER_CATEGORY_LABELS[m.category] || m.category,
    m.label,
    m.round,
    m.start,
    m.end,
    m.durationMs,
    m.detail,
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');
  fs.writeFileSync(path.join(dir, 'highlights_markers.csv'), `\ufeff${csv}\r\n`, 'utf8');

  const snapshot = {
    roomCode: room.code,
    gameId,
    savedAt: new Date().toISOString(),
    status: state.status,
    startedAt,
    endedAt,
    speed: state.speed,
    speedScale: state.speedScale,
    round: state.round,
    final: state.final,
    rounds: state.rounds,
    players: state.players,
    companies: state.companies,
    gangs: state.gangs,
    groups: state.groups,
    leaks: state.leaks,
    boss: state.boss,
    market: state.market,
    funds: state.funds || [],
    swanLog: state.swanLog,
    ticker: state.ticker,
    publicFeed: state.publicFeed,
    markers,
  };
  fs.writeFileSync(path.join(dir, 'final_state.json'), JSON.stringify(snapshot, null, 2), 'utf8');

  const summary = {
    roomCode: room.code,
    gameId,
    dir: path.relative(ROOT, dir).replaceAll('\\', '/'),
    generatedAt: new Date().toISOString(),
    startedAt,
    endedAt,
    durationMs: endedAt - startedAt,
    champion: state.final?.championName || null,
    markers: {
      total: markers.length,
      byCategory: Object.fromEntries(Object.entries(MARKER_CATEGORY_LABELS).map(([key, label]) => [key, { label, count: markers.filter((m) => m.category === key).length }])),
    },
    files: {
      markersJson: 'highlights_markers.json',
      markersCsv: 'highlights_markers.csv',
      fullGameDataJsonl: 'full_game_data.jsonl',
      finalStateJson: 'final_state.json',
      replayManifest: room.replayInfo ? 'replay/manifest.json' : null,
      replayFrames: room.replayInfo ? 'replay/frames.jsonl.gz' : null,
    },
    replay: room.replayInfo || null,
    recordings: {
      status: 'deferred',
      note: '4K 30p 录屏与双云高可用按当前优先级后置；高光时间码与全量事件日志已按后续接入格式落盘。',
    },
  };
  fs.writeFileSync(path.join(dir, 'archive.json'), JSON.stringify(summary, null, 2), 'utf8');
  fs.writeFileSync(path.join(ARCHIVE_ROOT, `room_${room.code}`, 'latest.json'), JSON.stringify({ gameId, dir: summary.dir, generatedAt: summary.generatedAt }, null, 2), 'utf8');
  return summary;
}

export function getLatestArchiveSummary(roomCode) {
  const latestPath = path.join(ARCHIVE_ROOT, `room_${roomCode}`, 'latest.json');
  if (!fs.existsSync(latestPath)) return null;
  try {
    const latest = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
    const dir = path.join(ROOT, latest.dir);
    const archivePath = path.join(dir, 'archive.json');
    if (!fs.existsSync(archivePath)) return null;
    return JSON.parse(fs.readFileSync(archivePath, 'utf8'));
  } catch {
    return null;
  }
}

export function archiveFilePath(roomCode, gameId, file) {
  const allowed = new Set(['highlights_markers.json', 'highlights_markers.csv', 'full_game_data.jsonl', 'final_state.json', 'archive.json']);
  if (!allowed.has(file)) return null;
  const safeCode = String(roomCode).replace(/[^A-Za-z0-9_-]/g, '');
  const safeGame = String(gameId).replace(/[^A-Za-z0-9_-]/g, '');
  const p = path.join(ARCHIVE_ROOT, `room_${safeCode}`, safeGame, file);
  if (!p.startsWith(ARCHIVE_ROOT)) return null;
  return fs.existsSync(p) ? p : null;
}

export { ARCHIVE_ROOT, MARKER_CATEGORY_LABELS };

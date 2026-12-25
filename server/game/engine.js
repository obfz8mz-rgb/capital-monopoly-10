import {
  GAME,
  CHARACTER_BY_ID,
  BOARD_CELL_BY_POS,
  INITIAL_COMPANIES,
  IPO_POOL,
  CNPC,
  SECTORS,
  WIND_FALL,
  INTERNET_EVENTS,
  BLACK_MARKET,
  CARDS,
  BLACK_SWANS,
  BLACK_SWAN_BY_ID,
  BOSS,
  GROUP_NAMES,
  actForRound,
} from './config.js';
import { RNG, hashSeed } from './rng.js';
import { fallbackBossSpeech } from '../ai.js';
import { round2, safeText, formatMarkerTime } from './util.js';
import { closingMethods } from './closing.js';

/** 生成盘前历史 K 线（仅用于图表/走势展示，不参与真实股价结算） */
function preHistory(companyId, basePrice, count = 6) {
  const r = new RNG(hashSeed(`pre:${companyId}`));
  const bars = [];
  let price = basePrice * 0.84;
  for (let i = 0; i < count; i++) {
    const open = price;
    const drift = 0.028 + r.range(-0.025, 0.035);
    const close = Math.max(0.5, open * (1 + drift));
    const high = Math.max(open, close) * (1 + r.range(0, 0.022));
    const low = Math.min(open, close) * (1 - r.range(0, 0.022));
    bars.push({
      round: i - count,
      open: round2(open),
      high: round2(high),
      low: round2(low),
      close: round2(close),
      pre: true,
    });
    price = close;
  }
  const factor = (basePrice * 0.985) / (bars[bars.length - 1]?.close || basePrice);
  for (const b of bars) {
    b.open = round2(b.open * factor);
    b.high = round2(b.high * factor);
    b.low = round2(b.low * factor);
    b.close = round2(b.close * factor);
  }
  return bars;
}

export class GameError extends Error {
  constructor(message, code = 'GAME_ERROR') {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}

export const MARKER_CATEGORY_LABELS = {
  bubble: '泡沫引爆',
  cnpc: '中石油名场面',
  swan: '黑天鹅降临',
  leak: '暗群泄露',
  gang: '帮派剧变',
  comeback: '天台逆袭',
  final: '终局结算',
};

const OPENING_NEWS = [
  '大盘稳中向好（指方向向下）',
  '大的要来了，建议让子弹先飞一会儿',
  '这波是双赢，帮主赢两次',
  '草台班子经济学再次生效',
  '警惕合帮打金融牌，责任全在合帮',
];

export class GameEngine {
  constructor({ players, seed, speed = 'standard', speedScale = 1, roomCode = 'ROOM', clock = null }) {
    this.clock = clock;
    this.rng = new RNG(seed ?? hashSeed(`${roomCode}:${Date.now()}`));
    this.log = [];
    this.markers = [];
    this._pendingEvents = [];
    this._highlightClock = 0;
    this._botReplyQueue = [];
    this._currentDiceLandings = [];
    this._bossContext = null;
    this.state = this._initState({ players, speed, speedScale, roomCode, seed: this.rng.state });
    this.refreshRankings();
  }

  now() {
    return this.clock ? this.clock() : Date.now();
  }

  _uid(prefix = 'id') {
    this.state.seq += 1;
    return `${prefix}_${this.state.seq}`;
  }

  _initState({ players, speed, speedScale, roomCode, seed }) {
    const companies = INITIAL_COMPANIES.map((c) => {
      const history = preHistory(c.id, c.price, 6);
      return {
        id: c.id,
        name: c.name,
        short: c.short,
        sector: c.sector,
        price: c.price,
        issuePrice: c.issuePrice,
        shares: GAME.SHARES,
        boardPos: c.boardPos,
        listed: true,
        ipoRound: null,
        special: null,
        ownerId: null,
        delisted: false,
        roundStartPrice: c.price,
        kline: history,
        spark: history.map((k) => k.close),
        high: c.price,
        low: c.price,
      };
    });
    const baselineCap = companies.reduce((sum, c) => sum + c.price * c.shares, 0);
    const ipoQueue = this.rng.shuffle(IPO_POOL.map((p) => ({ ...p })));
    const cnpcRound = this.rng.pick([4, 6, 8]);
    const swanPool = this.rng.shuffle(BLACK_SWANS.map((e) => e.id));

    const state = {
      id: `game_${seed}`,
      seed,
      roomCode,
      speed,
      speedScale,
      status: 'playing',
      round: 1,
      phase: 'opening',
      startedAt: null,
      endedAt: null,
      phaseStartedAt: null,
      roundStartedAt: null,
      phaseEndsAt: null,
      autoRollAt: null,
      seq: 0,
      players: players.map((p, seat) => ({
        id: p.id,
        name: p.name,
        charId: p.charId,
        avatarUrl: p.avatarUrl || CHARACTER_BY_ID[p.charId]?.image || null,
        color: CHARACTER_BY_ID[p.charId]?.color || p.color || '#F59E0B',
        isBot: !!p.isBot,
        isHuman: !p.isBot,
        seat,
        cash: GAME.START_CASH,
        holdings: {},
        margin: {},
        cards: { short: 0, shield: 0, exempt: 0, snipe: 0 },
        shorts: [],
        snipeTargets: [],
        cell: 0,
        isInsider: false,
        insiderTask: null,
        leftBoss: false,
        lastTaskFailedRound: 0,
        windfallDoubleFrom: 0,
        windfallDoubleUntil: 0,
        bailoutUsed: false,
        bailoutCount: 0,
        gangId: null,
        roundNetBuy: {},
        rank: seat + 1,
        prevRank: seat + 1,
        lastRoll: null,
      })),
      companies,
      ipoQueue,
      swanPool,
      consumedSwanPositions: [],
      swanLog: [],
      gangs: [
        {
          id: 'boss',
          name: '掰帮',
          leaderId: 'boss',
          members: [],
          treasury: 60000,
          isBoss: true,
          isAlliance: false,
          color: '#F59E0B',
          createdAtRound: 0,
          createdAt: null,
        },
      ],
      boss: {
        name: BOSS.name,
        title: BOSS.title,
        gangName: '掰帮',
        speech: '',
        speechAt: 0,
        speechSource: 'fallback',
        speechRound: 0,
        targetStockId: null,
        taskMinShares: GAME.INSIDER_TASK_SHARES,
        roundInsiders: [],
        allyPickedId: null,
      },
      groups: [],
      decisions: [],
      leaks: [],
      notices: [],
      publicFeed: [],
      ticker: [],
      market: {
        baselineCap,
        index: 100,
        threshold: GAME.BUBBLE_THRESHOLD * 100,
        hotStreak: 0,
        bubbleTriggered: false,
        bubbleRound: null,
        deflationRound: null,
        rentDoubleUntilRound: 0,
        lockedSellIds: [],
        lockedRound: null,
        noSellRound: null,
        cnpcRound,
        cnpcListedRound: null,
        cnpcDropHighlighted: false,
      },
      roundLandings: {},
      roundNetBuy: {},
      lastDice: null,
      lastClosing: null,
      rounds: [],
      final: null,
    };
    return state;
  }

  // ───────────────────────── 基础工具 ─────────────────────────

  _log(type, data = {}) {
    const at = this.now();
    this.log.push({
      t: this.state.startedAt ? at - this.state.startedAt : 0,
      at,
      round: this.state.round,
      phase: this.state.phase,
      type,
      ...data,
    });
  }

  _feed({ kind = 'system', senderId = 'system', senderName = '系统', text, tone = 'info', secret = false, round = this.state.round }) {
    const item = {
      id: this._uid('feed'),
      kind,
      senderId,
      senderName,
      text: String(text),
      tone,
      at: this.now(),
      round,
      secret,
    };
    const feed = this.state.publicFeed;
    feed.push(item);
    if (feed.length > GAME.FEED_MAX) feed.splice(0, feed.length - GAME.FEED_MAX);
    return item;
  }

  _ticker(text, tone = 'info', icon = '') {
    const item = { id: this._uid('tk'), text: String(text), tone, icon, at: this.now(), round: this.state.round };
    const list = this.state.ticker;
    list.push(item);
    if (list.length > GAME.TICKER_MAX) list.splice(0, list.length - GAME.TICKER_MAX);
    return item;
  }

  _sys(text, { kind = 'system', tone = 'info', ticker = false, icon = '', senderId = 'system', senderName = '系统', secret = false } = {}) {
    const item = this._feed({ kind, senderId, senderName, text, tone, secret });
    if (ticker) this._ticker(text, tone, icon);
    return item;
  }

  _bossFeed(text) {
    return this._feed({ kind: 'boss', senderId: 'boss', senderName: '大肥鱼帮主', text, tone: 'amber' });
  }

  _notice(playerId, text, tone = 'info') {
    const item = { id: this._uid('nt'), playerId, text: String(text), tone, at: this.now(), round: this.state.round, phase: this.state.phase };
    const notices = this.state.notices;
    notices.push(item);
    if (notices.length > 140) notices.splice(0, notices.length - 140);
    return item;
  }

  _addMarker(category, label, { at = this.now(), durationMs = 2800, detail = '', round = this.state.round } = {}) {
    const startedAt = this.state.startedAt ?? at;
    const startMs = Math.max(0, at - startedAt);
    const endMs = startMs + durationMs;
    const marker = {
      id: this._uid('mk'),
      category,
      categoryLabel: MARKER_CATEGORY_LABELS[category] || category,
      label,
      round,
      startMs,
      endMs,
      start: formatMarkerTime(startMs),
      end: formatMarkerTime(endMs),
      durationMs,
      detail,
      at,
    };
    this.markers.push(marker);
    return marker;
  }

  _highlight(opts) {
    const now = this.now();
    const durationMs = opts.durationMs || 2800;
    const displayAt = Math.max(now, this._highlightClock || 0);
    this._highlightClock = displayAt + durationMs;
    const evt = {
      id: this._uid('hl'),
      kind: opts.kind || 'event',
      category: opts.category || null,
      tone: opts.tone || 'gold',
      icon: opts.icon || '',
      kicker: opts.kicker || '',
      title: opts.title || '',
      subtitle: opts.subtitle || '',
      lines: opts.lines || [],
      durationMs,
      at: displayAt,
    };
    if (opts.category) {
      this._addMarker(opts.category, opts.markerLabel || opts.title, {
        at: displayAt,
        durationMs,
        detail: opts.markerDetail || evt.lines.join(' / ') || evt.subtitle,
        round: this.state.round,
      });
    }
    const target = opts.to ? { ...evt, to: opts.to } : evt;
    this._pendingEvents.push(target);
    return evt;
  }

  takeEvents() {
    const evts = this._pendingEvents;
    this._pendingEvents = [];
    return evts;
  }

  getLog() {
    return this.log;
  }

  getMarkers() {
    return this.markers;
  }

  getMarkerSummary() {
    return {
      total: this.markers.length,
      byCategory: Object.fromEntries(
        Object.keys(MARKER_CATEGORY_LABELS).map((cat) => [cat, this.markers.filter((m) => m.category === cat).length]),
      ),
    };
  }

  _getPlayer(id) {
    return this.state.players.find((p) => p.id === id) || null;
  }

  _getStock(id) {
    return this.state.companies.find((c) => c.id === id) || null;
  }

  _findGang(id) {
    return this.state.gangs.find((g) => g.id === id) || null;
  }

  _bossGang() {
    return this._findGang('boss');
  }

  _findGroup(id) {
    return this.state.groups.find((g) => g.id === id) || null;
  }

  _playerName(id) {
    if (id === 'boss') return BOSS.name;
    return this._getPlayer(id)?.name || '未知玩家';
  }

  _names(ids) {
    return ids.map((id) => this._playerName(id));
  }

  _listedCompanies() {
    return this.state.companies.filter((c) => c.listed && !c.delisted);
  }

  _eventCompanies() {
    return this.state.companies.filter((c) => c.listed && !c.delisted && c.special !== 'cnpc');
  }

  // ───────────────────────── 市场与估值 ─────────────────────────

  _refreshMarket() {
    let cap = 0;
    for (const c of this.state.companies) {
      if (c.listed && !c.delisted) cap += c.price * c.shares;
    }
    this.state.market.index = round2((cap / this.state.market.baselineCap) * 100);
  }

  _rentMultiplier() {
    const m = this.state.market;
    let mult = 1;
    if (this.state.round <= m.rentDoubleUntilRound) mult *= 2;
    if (m.deflationRound === this.state.round) mult *= 0.5;
    return mult;
  }

  _applyPrice(company, multiplier) {
    if (!company || company.delisted) return company?.price || 0;
    const next = Math.max(1, round2(company.price * multiplier));
    company.price = next;
    company.high = Math.max(company.high ?? next, next);
    company.low = Math.min(company.low ?? next, next);
    return next;
  }

  _applyImpact(company, deltaShares) {
    if (!company || company.delisted || company.special === 'cnpc') return company?.price || 0;
    const rate = (deltaShares / 1000) * 0.012;
    if (!rate) return company.price;
    return this._applyPrice(company, 1 + rate);
  }

  computeGangEquity(player) {
    let equity = 0;
    for (const g of this.state.gangs) {
      // 掰帮是 AI 帮主的帮派，公账归帮主所有；帮内人只享受每轮 30% 的现金分成与免保护费。
      if (g.isBoss) continue;
      if (g.members.includes(player.id)) equity += g.treasury / Math.max(1, g.members.length);
    }
    return equity;
  }

  computeTotalAssets(player) {
    let stocks = 0;
    for (const [sid, h] of Object.entries(player.holdings)) {
      if (!h || !h.shares) continue;
      const c = this._getStock(sid);
      if (c && c.listed && !c.delisted) stocks += h.shares * c.price;
    }
    let marginValue = 0;
    let marginDebt = 0;
    for (const [sid, m] of Object.entries(player.margin)) {
      if (!m || !m.shares) continue;
      const c = this._getStock(sid);
      if (c && c.listed && !c.delisted) marginValue += m.shares * c.price;
      marginDebt += m.loan;
    }
    const gangEquity = this.computeGangEquity(player);
    const cash = player.cash;
    return {
      cash,
      stocks,
      marginValue,
      marginDebt,
      gangEquity,
      total: cash + stocks + marginValue - marginDebt + gangEquity,
    };
  }

  _rankDelta(player) {
    return (player.prevRank || player.rank) - player.rank;
  }

  refreshRankings() {
    this._refreshMarket();
    const rows = this.state.players.map((p) => ({ p, b: this.computeTotalAssets(p) }));
    rows.sort((a, b) => b.b.total - a.b.total || b.p.cash - a.p.cash || a.p.seat - b.p.seat);
    rows.forEach((row, i) => {
      row.p.rank = i + 1;
      row.p.assets = round2(row.b.total);
    });
    return rows;
  }

  _windfallDoubleActive(player, round) {
    return player.windfallDoubleFrom > 0 && round >= player.windfallDoubleFrom && round <= player.windfallDoubleUntil;
  }

  // ───────────────────────── 视图 ─────────────────────────

  _publicPlayer(p, total) {
    const gang = p.gangId ? this._findGang(p.gangId) : null;
    return {
      id: p.id,
      name: p.name,
      charId: p.charId,
      avatarUrl: p.avatarUrl || CHARACTER_BY_ID[p.charId]?.image || null,
      color: p.color,
      isBot: p.isBot,
      isHuman: p.isHuman,
      seat: p.seat,
      cell: p.cell,
      isInsider: p.isInsider,
      leftBoss: p.leftBoss,
      gangId: p.gangId,
      gangName: gang?.name || null,
      isAlliance: !!gang?.isAlliance,
      isBossInsider: p.isInsider,
      assets: round2(total),
      rank: p.rank,
      prevRank: p.prevRank || p.rank,
      rankDelta: this._rankDelta(p),
      bailoutUsed: p.bailoutUsed,
      lastTaskFailedRound: p.lastTaskFailedRound,
    };
  }

  _publicCompany(c) {
    const changePct = c.roundStartPrice > 0 ? ((c.price - c.roundStartPrice) / c.roundStartPrice) * 100 : 0;
    return {
      id: c.id,
      name: c.name,
      short: c.short,
      sector: c.sector,
      price: round2(c.price),
      issuePrice: c.issuePrice,
      shares: c.shares,
      listed: c.listed,
      ipoRound: c.ipoRound,
      special: c.special || null,
      ownerId: c.ownerId,
      delisted: !!c.delisted,
      roundStartPrice: round2(c.roundStartPrice),
      changePct: round2(changePct),
      kline: c.kline || [],
      boardPos: c.boardPos ?? null,
      landings: this.state.roundLandings?.[c.id] || 0,
    };
  }

  _publicGangs() {
    return this.state.gangs.map((g) => ({
      id: g.id,
      name: g.name,
      leaderId: g.leaderId,
      leaderName: this._playerName(g.leaderId),
      members: [...g.members],
      memberNames: this._names(g.members),
      treasury: round2(g.treasury),
      isBoss: !!g.isBoss,
      isAlliance: !!g.isAlliance,
      color: g.color,
      createdAtRound: g.createdAtRound || 0,
    }));
  }

  _bossView() {
    const g = this._bossGang();
    const target = this._getStock(this.state.boss.targetStockId);
    return {
      name: BOSS.name,
      title: BOSS.title,
      gangName: '掰帮',
      image: BOSS.image,
      treasury: round2(g?.treasury || 0),
      insiders: [...(g?.members || [])],
      insiderNames: this._names(g?.members || []),
      targetStockId: this.state.boss.targetStockId,
      targetStockName: target?.name || null,
      taskMinShares: this.state.boss.taskMinShares,
      speech: this.state.boss.speech,
      speechAt: this.state.boss.speechAt,
      speechSource: this.state.boss.speechSource,
      speechRound: this.state.boss.speechRound,
      allyPickedId: this.state.boss.allyPickedId,
      roundInsiders: [...this.state.boss.roundInsiders],
    };
  }

  _leakView(leak) {
    return {
      id: leak.id,
      groupId: leak.groupId,
      groupName: leak.groupName,
      speakerId: leak.speakerId,
      speakerName: leak.speakerName,
      recipientId: leak.recipientId,
      recipientName: this._playerName(leak.recipientId),
      text: leak.text,
      at: leak.at,
      round: leak.round,
      source: leak.source,
      resolved: leak.resolved,
    };
  }

  viewFor(playerId) {
    const s = this.state;
    const me = this._getPlayer(playerId);
    if (!me) return null;
    const rows = this.refreshRankings();
    const totals = new Map(rows.map((r) => [r.p.id, r.b]));
    const myTotal = totals.get(me.id) || this.computeTotalAssets(me);
    const gang = me.gangId ? this._findGang(me.gangId) : null;
    const holdings = Object.entries(me.holdings)
      .filter(([, h]) => h && h.shares > 0)
      .map(([stockId, h]) => {
        const c = this._getStock(stockId);
        const price = c?.price || 0;
        const value = c && !c.delisted ? round2(h.shares * price) : 0;
        return {
          stockId,
          name: c?.name || stockId,
          shares: h.shares,
          avgCost: h.shares ? round2(h.cost / h.shares) : 0,
          price: round2(price),
          value,
          pnl: round2(value - h.cost),
          cost: round2(h.cost),
        };
      });
    const margins = Object.entries(me.margin)
      .filter(([, m]) => m && m.shares > 0)
      .map(([stockId, m]) => {
        const c = this._getStock(stockId);
        const price = c && !c.delisted ? c.price : 0;
        return {
          stockId,
          name: c?.name || stockId,
          shares: m.shares,
          entry: round2(m.entry),
          loan: round2(m.loan),
          price: round2(price),
          value: round2(m.shares * price),
          equity: round2(m.shares * price - m.loan),
        };
      });
    let task = null;
    if (me.insiderTask) {
      const taskStock = this._getStock(me.insiderTask.stockId);
      const waived = !taskStock || !taskStock.listed || taskStock.delisted;
      const netBuy = me.roundNetBuy?.[me.insiderTask.stockId] || 0;
      task = {
        ...me.insiderTask,
        targetName: taskStock?.name || '目标公司',
        netBuy,
        minShares: me.insiderTask.minShares || GAME.INSIDER_TASK_SHARES,
        waived,
        compliant: waived || netBuy >= (me.insiderTask.minShares || GAME.INSIDER_TASK_SHARES),
      };
    }
    const myDecisions = s.decisions.filter((d) => d.playerId === me.id && d.status === 'pending').map((d) => ({ ...d }));
    const myLeaks = s.leaks.filter((l) => l.recipientId === me.id && !l.resolved).map((l) => this._leakView(l));
    const myNotices = s.notices.filter((n) => n.playerId === me.id).slice(-6);
    const myGroups = s.groups
      .filter((g) => g.members.includes(me.id))
      .map((g) => ({
        id: g.id,
        name: g.name,
        secret: g.secret,
        members: [...g.members],
        memberNames: this._names(g.members),
        createdBy: g.createdBy,
        createdByMe: g.createdBy === me.id,
        createdAtRound: g.createdAtRound,
        messages: g.messages.slice(-40),
        unread: 0,
      }));

    return {
      serverNow: this.now(),
      gameId: s.id,
      roomCode: s.roomCode,
      status: s.status,
      round: s.round,
      totalRounds: GAME.TOTAL_ROUNDS,
      phase: s.phase,
      speed: s.speed,
      speedScale: s.speedScale,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      phaseStartedAt: s.phaseStartedAt,
      phaseEndsAt: s.phaseEndsAt,
      autoRollAt: s.autoRollAt,
      players: s.players.map((p) => this._publicPlayer(p, totals.get(p.id)?.total || 0)),
      companies: s.companies.map((c) => this._publicCompany(c)),
      market: { ...s.market },
      consumedSwanPositions: [...s.consumedSwanPositions],
      boss: this._bossView(),
      gangs: this._publicGangs(),
      groups: myGroups,
      publicFeed: s.publicFeed.slice(-80),
      ticker: s.ticker.slice(-24),
      rolls: s.players
        .filter((p) => s.rolls && s.rolls[p.id] != null)
        .map((p) => ({ playerId: p.id, name: p.name, value: s.rolls[p.id] })),
      lastDice: s.lastDice,
      lastClosing: s.lastClosing,
      rounds: s.rounds,
      final: s.final,
      activeAct: actForRound(s.round),
      you: {
        id: me.id,
        name: me.name,
        charId: me.charId,
        avatarUrl: me.avatarUrl || CHARACTER_BY_ID[me.charId]?.image || null,
        color: me.color,
        cash: round2(me.cash),
        holdings,
        margins,
        cards: { ...me.cards },
        shorts: me.shorts.map((sh) => ({
          ...sh,
          name: this._getStock(sh.stockId)?.name,
          price: round2(this._getStock(sh.stockId)?.price || 0),
        })),
        snipeTargets: me.snipeTargets.map((t) => ({ ...t, targetName: this._playerName(t.targetId) })),
        isInsider: me.isInsider,
        insiderTask: task,
        leftBoss: me.leftBoss,
        bailoutUsed: me.bailoutUsed,
        bailoutCount: me.bailoutCount,
        windfallDoubleActive: this._windfallDoubleActive(me, s.round),
        windfallDoubleUntil: me.windfallDoubleUntil,
        gangId: me.gangId,
        gangName: gang?.name || null,
        isAlliance: !!gang?.isAlliance,
        gangRole: gang ? (gang.leaderId === me.id ? 'leader' : 'member') : null,
        isBossInsider: me.isInsider,
        totalAssets: round2(myTotal.total),
        rank: me.rank,
        prevRank: me.prevRank || me.rank,
        rankDelta: this._rankDelta(me),
        breakdown: {
          cash: round2(myTotal.cash),
          stocks: round2(myTotal.stocks),
          marginValue: round2(myTotal.marginValue),
          marginDebt: round2(myTotal.marginDebt),
          gangEquity: round2(myTotal.gangEquity),
          total: round2(myTotal.total),
        },
        decisions: myDecisions,
        leaks: myLeaks,
        notices: myNotices,
        roundNetBuy: { ...me.roundNetBuy },
        canTrade: s.status === 'playing' && s.phase === 'trading',
        canGang: s.status === 'playing' && (s.phase === 'opening' || s.phase === 'trading'),
        canChat: s.status === 'playing',
      },
    };
  }

  // ───────────────────────── 启动与开盘 ─────────────────────────

  start() {
    const s = this.state;
    const now = this.now();
    s.startedAt = now;
    s.roundStartedAt = now;
    this._log('game_start', {
      seed: s.seed,
      speed: s.speed,
      players: s.players.map((p) => ({ id: p.id, name: p.name, charId: p.charId, isBot: p.isBot })),
      cnpcRound: s.market.cnpcRound,
    });
    this.prepareOpening(1);
    return s;
  }

  prepareOpening(round) {
    const s = this.state;
    const now = this.now();
    s.round = round;
    s.phase = 'opening';
    s.phaseStartedAt = now;
    s.roundStartedAt = now;
    s.phaseEndsAt = null;
    s.autoRollAt = null;
    s.lastDice = null;
    s.lastClosing = null;
    s.decisions = [];
    s.roundLandings = {};
    s.market.lockedSellIds = [];
    s.market.lockedRound = null;
    s.market.noSellRound = null;
    for (const p of s.players) {
      p.roundNetBuy = {};
      p.insiderTask = null;
      p.isInsider = false;
      if (round > 1 && p.rank) p.prevRank = p.rank;
    }
    const bossGang = this._bossGang();
    if (bossGang) bossGang.members = [];
    for (const c of s.companies) {
      c.roundStartPrice = c.price;
      c.high = c.price;
      c.low = c.price;
    }

    const act = actForRound(round);
    this._sys(`第 ${String(round).padStart(2, '0')} 轮开盘 · ${act.name}`, { kind: 'system', tone: 'gold', ticker: true, icon: 'bell' });
    this._ticker(`【盘前速递】${this.rng.pick(OPENING_NEWS)}`, 'info', 'news');

    if (round === 3 && !this._findGang('alliance')) {
      this._sys('第 3 轮起开放全服唯一反抗帮派【合帮】：≥2 人联名各出资 ¥10,000 即可成立；第 5 轮前仅此一个合帮。', {
        kind: 'news',
        tone: 'cyan',
        ticker: true,
        icon: 'flag',
      });
    }

    if (round === 5) this._formRound5Gangs();

    if ([2, 4, 6, 8, 10].includes(round)) this._listIPO(round);

    this._selectInsiders(round);
    this._composeBossSpeech(round);

    this.refreshRankings();
    this._log('round_open', { round, actId: act.id });
    return s;
  }

  _listIPO(round) {
    const s = this.state;
    if (round === s.market.cnpcRound) {
      if (s.companies.some((c) => c.id === CNPC.id)) return null;
      const history = preHistory(CNPC.id, CNPC.issuePrice, 3);
      const company = {
        id: CNPC.id,
        name: CNPC.name,
        short: CNPC.short,
        sector: CNPC.sector,
        price: CNPC.firstDayPrice,
        issuePrice: CNPC.issuePrice,
        shares: CNPC.shares,
        boardPos: null,
        listed: true,
        ipoRound: round,
        special: 'cnpc',
        ownerId: null,
        delisted: false,
        roundStartPrice: CNPC.issuePrice,
        kline: history,
        spark: [...history.map((k) => k.close), CNPC.firstDayPrice],
        high: CNPC.firstDayPrice,
        low: CNPC.firstDayPrice,
      };
      s.companies.push(company);
      s.market.cnpcListedRound = round;
      this._sys(CNPC.buffettNews, { kind: 'news', tone: 'danger', ticker: true, icon: 'bell' });
      this._sys(CNPC.listNews, { kind: 'news', tone: 'gold', ticker: true, icon: 'ipo' });
      this._highlight({
        kind: 'cnpc-list',
        category: 'cnpc',
        tone: 'gold',
        icon: 'bell',
        kicker: '名场面 · 第 4/6/8 轮锁定触发',
        title: '中国石油 A 股上市',
        subtitle: '开盘 48.00 元 · +120% 诱多狂欢',
        lines: [
          '【巴菲特】已高位清仓【中国石油】全部筹码套现离场',
          '首日 48.00 元之巅；从下一轮起每轮固定阴跌 -20%～-30%',
          '全场唯一保留真实名称的公司与人物',
        ],
        durationMs: 3200,
        markerLabel: '中石油上市 · 巴菲特清仓',
        markerDetail: '巴菲特提前清仓离场；中国石油上市首日 48.00 元（+120% 诱多区间）',
      });
      this._bossFeed('巴菲特跑了，中石油上市了。这剧本帮主熟：首日 48 元，后面每轮固定阴跌 20%～30%，专治高位站岗。');
      this._log('ipo', { stockId: CNPC.id, name: CNPC.name, price: CNPC.firstDayPrice, issuePrice: CNPC.issuePrice, special: 'cnpc', round });
      return company;
    }

    const def = s.ipoQueue?.shift();
    if (!def) return null;
    const history = preHistory(def.id, def.price, 3);
    const company = {
      id: def.id,
      name: def.name,
      short: def.short,
      sector: def.sector,
      price: def.price,
      issuePrice: def.price,
      shares: GAME.SHARES,
      boardPos: null,
      listed: true,
      ipoRound: round,
      special: null,
      ownerId: null,
      delisted: false,
      roundStartPrice: def.price,
      kline: history,
      spark: history.map((k) => k.close),
      high: def.price,
      low: def.price,
    };
    s.companies.push(company);
    this._sys(`新股上市：${company.name}（${SECTORS[company.sector]?.label || ''}）发行价 ¥${def.price.toFixed(2)}，首日开放打新与炒作`, {
      kind: 'news',
      tone: 'gold',
      ticker: true,
      icon: 'ipo',
    });
    this._log('ipo', { stockId: company.id, name: company.name, issuePrice: def.price, round });
    return company;
  }

  _formRound5Gangs() {
    const s = this.state;
    if (s.round !== 5) return;
    const alliance = this._findGang('alliance');
    const pool = s.players.filter((p) => p.isBot && !p.gangId).sort((a, b) => b.cash - a.cash || a.seat - b.seat);
    let defectors = [];
    if (pool.length < 2 && alliance) {
      const botMembers = alliance.members.map((id) => this._getPlayer(id)).filter((p) => p && p.isBot);
      const picks = botMembers.slice(-2);
      if (picks.length >= 2) {
        for (const p of picks) this._removeFromNonBossGang(p, 'defect');
        defectors = picks;
      }
    }
    const created = [];
    const groups = [
      { name: '涨停敢死队', color: '#F97316', members: pool.slice(0, 2) },
      { name: '摸鱼互助会', color: '#0EA5E9', members: pool.slice(2, 4) },
    ];
    for (const def of groups) {
      const g = this._createBotGang(def.name, def.color, def.members);
      if (g) created.push(g);
    }
    if (defectors.length >= 2) {
      const g = this._createBotGang('反骨仔联盟', '#A855F7', defectors);
      if (g) {
        created.push(g);
        this._addMarker('gang', '反骨仔叛变 · 另立门户', {
          durationMs: 2600,
          detail: `${this._names(defectors.map((p) => p.id)).join('、')} 退出合帮，另立【反骨仔联盟】`,
        });
        this._log('gang_defect', { gangId: g.id, members: defectors.map((p) => p.id), from: 'alliance' });
      }
    }
    const lines = [`第 5 轮起解除帮派数量限制：可叛变退帮、自立门户、挖角，甚至一人一帮`, `当前帮派：${s.gangs.filter((g) => !g.isBoss).map((g) => g.name).join('、') || '尚未有玩家帮派'}`];
    if (defectors.length) lines.push(`合帮出现叛徒：${this._names(defectors.map((p) => p.id)).join('、')} 另立【反骨仔联盟】`);
    this._highlight({
      kind: 'gang-chaos',
      category: 'gang',
      tone: 'purple',
      icon: 'flag',
      kicker: '第三幕 · 诸侯混战',
      title: '帮派混战开启',
      subtitle: '一人一帮，也可以是你的选择',
      lines,
      durationMs: 2800,
      markerLabel: '第 5 轮 · 诸侯混战开启',
      markerDetail: `解除帮派数量限制；${s.gangs.filter((g) => !g.isBoss).map((g) => g.name).join('、') || '玩家可自由建帮'}`,
    });
    this._sys('第 5 轮起解除帮派数量限制：可叛变退帮、自立门户、挖角，甚至一人一帮。', { kind: 'news', tone: 'purple', ticker: true, icon: 'flag' });
    this._log('gang_chaos', { gangs: s.gangs.filter((g) => !g.isBoss).map((g) => ({ id: g.id, name: g.name, members: g.members })) });
  }

  _createBotGang(name, color, members) {
    const s = this.state;
    const eligible = members.filter((p) => p && p.isBot && p.cash >= 5000 && !p.gangId);
    if (!eligible.length) return null;
    const used = new Set(s.gangs.map((g) => g.name));
    let gangName = name;
    let idx = 2;
    while (used.has(gangName)) gangName = `${name}${idx++}`;
    for (const p of eligible) p.cash -= 5000;
    const gang = {
      id: this._uid('gang'),
      name: gangName,
      leaderId: eligible[0].id,
      members: eligible.map((p) => p.id),
      treasury: eligible.length * 5000,
      isBoss: false,
      isAlliance: false,
      color,
      createdAtRound: s.round,
      createdAt: this.now(),
    };
    s.gangs.push(gang);
    for (const p of eligible) p.gangId = gang.id;
    return gang;
  }

  _chooseBossTarget(insiders) {
    const cands = this._eventCompanies();
    if (!cands.length) return null;
    const weights = [];
    let total = 0;
    for (const c of cands) {
      let w = 1 + this.rng.next() * 0.8;
      for (const p of insiders) w += (p.holdings[c.id]?.shares || 0) / 300;
      total += w;
      weights.push({ c, w });
    }
    let roll = this.rng.next() * total;
    for (const item of weights) {
      roll -= item.w;
      if (roll <= 0) return item.c;
    }
    return cands[0];
  }

  _selectInsiders(round) {
    const s = this.state;
    const bossGang = this._bossGang();
    const eligible = s.players.filter(
      (p) => !p.leftBoss && !(p.lastTaskFailedRound > 0 && p.lastTaskFailedRound === round - 1),
    );
    const assetsOf = (p) => this.computeTotalAssets(p).total;
    const humans = eligible.filter((p) => p.isHuman).sort((a, b) => assetsOf(b) - assetsOf(a) || a.seat - b.seat);
    const bots = eligible.filter((p) => p.isBot).sort((a, b) => assetsOf(b) - assetsOf(a) || a.seat - b.seat);
    const count = Math.min(eligible.length, round <= 2 ? 3 : this.rng.chance(0.5) ? 3 : 2);
    const chosen = [];
    if (humans.length && count > 0) chosen.push(humans[0]);
    const alliance = this._findGang('alliance');
    if (alliance && round >= 3 && chosen.length < count && !chosen.some((p) => p.gangId === 'alliance')) {
      const allyCandidates = eligible.filter((p) => p.gangId === 'alliance' && !chosen.includes(p)).sort((a, b) => assetsOf(b) - assetsOf(a));
      if (allyCandidates.length) chosen.push(allyCandidates[0]);
    }
    const rest = eligible
      .filter((p) => !chosen.includes(p))
      .sort((a, b) => assetsOf(b) - assetsOf(a) || a.seat - b.seat);
    while (chosen.length < count && rest.length) chosen.push(rest.shift());
    chosen.sort((a, b) => assetsOf(b) - assetsOf(a) || a.seat - b.seat);

    const target = this._chooseBossTarget(chosen);
    s.boss.targetStockId = target?.id || null;
    s.boss.taskMinShares = GAME.INSIDER_TASK_SHARES;
    s.boss.roundInsiders = chosen.map((p) => p.id);
    s.boss.allyPickedId = chosen.find((p) => p.gangId === 'alliance')?.id || null;
    if (bossGang) bossGang.members = chosen.map((p) => p.id);
    for (const p of s.players) {
      p.isInsider = false;
      p.insiderTask = null;
    }
    for (const p of chosen) {
      p.isInsider = true;
      p.insiderTask = target
        ? { round, stockId: target.id, minShares: GAME.INSIDER_TASK_SHARES, grantedAt: this.now() }
        : null;
    }
    if (chosen.length) {
      this._sys(`【掰帮】本轮帮内人：${this._names(chosen.map((p) => p.id)).join('、')}（免 8% 保护费 · 享保护费分成）`, {
        kind: 'news',
        tone: 'amber',
        ticker: true,
        icon: 'boss',
      });
      if (target) {
        this._sys(`【护盘任务】本轮帮主护盘目标【${target.name}】：帮内人净买入 ≥ ${GAME.INSIDER_TASK_SHARES} 股；违抗者踢出掰帮。`, {
          kind: 'news',
          tone: 'amber',
          ticker: false,
        });
      }
      for (const p of chosen) {
        this._notice(
          p.id,
          target
            ? `你被帮主选为帮内人：本轮免 8% 保护费，并享保护费分成；护盘任务：净买入【${target.name}】≥ 100 股，未完成将被踢出掰帮。`
            : '你被帮主选为帮内人：本轮免 8% 保护费，并享保护费分成。',
          'insider',
        );
      }
    } else {
      this._sys('【掰帮】本轮无人可用，帮主决定亲自下场收保护费。', { kind: 'news', tone: 'amber' });
    }
    if (s.boss.allyPickedId) {
      const ap = this._getPlayer(s.boss.allyPickedId);
      if (ap) {
        this._addMarker('gang', `挖角内鬼 · ${ap.name} 潜伏合帮`, {
          durationMs: 2600,
          detail: `合帮成员【${ap.name}】被帮主纳入本轮帮内人，成为双面内鬼`,
        });
        this._sys(`【挖角】帮主向合帮的【${ap.name}】递出橄榄枝，【${ap.name}】笑而不语，成了本轮帮内人。`, {
          kind: 'news',
          tone: 'amber',
          ticker: true,
        });
        if (ap.isHuman) this._notice(ap.id, '你同时是合帮成员与掰帮帮内人：小心双面间谍身份，护盘任务失败会被踢出掰帮。', 'warning');
      }
    }
    this._log('insiders', {
      round,
      insiders: chosen.map((p) => p.id),
      target: target?.id || null,
      allyPickedId: s.boss.allyPickedId,
    });
    return chosen;
  }

  _composeBossSpeech(round) {
    const s = this.state;
    const insiders = this._names(s.boss.roundInsiders);
    const target = this._getStock(s.boss.targetStockId);
    const sorted = [...s.players].sort((a, b) => this.computeTotalAssets(b).total - this.computeTotalAssets(a).total || a.seat - b.seat);
    const top = sorted[0];
    const outsiderHuman = s.players
      .filter((p) => p.isHuman && !p.isInsider)
      .sort((a, b) => this.computeTotalAssets(b).total - this.computeTotalAssets(a).total || a.seat - b.seat)[0];
    const alliance = this._findGang('alliance');
    const hasAllianceHuman = !!alliance?.members.some((id) => this._getPlayer(id)?.isHuman);
    const context = {
      kind: 'opening',
      round,
      insiders,
      targetName: target?.name,
      topName: top?.name,
      humanOutsider: outsiderHuman?.name,
      allianceExists: !!alliance,
      hasAllianceHuman,
    };
    this._bossContext = context;
    const speech = fallbackBossSpeech({ ...context, rngPick: (arr) => this.rng.pick(arr) });
    s.boss.speech = speech;
    s.boss.speechAt = this.now();
    s.boss.speechSource = 'fallback';
    s.boss.speechRound = round;
    const item = this._bossFeed(speech);
    this._ticker(`【帮主宣言】${speech.length > 84 ? `${speech.slice(0, 84)}…` : speech}`, 'amber', 'boss');
    this._log('ai_speech', { round, source: 'fallback', text: speech, feedId: item.id });
    return speech;
  }

  bossContextForLLM() {
    const s = this.state;
    const target = this._getStock(s.boss.targetStockId);
    const sorted = [...s.players].sort((a, b) => this.computeTotalAssets(b).total - this.computeTotalAssets(a).total || a.seat - b.seat);
    const outsiderHuman = s.players.find((p) => p.isHuman && !p.isInsider);
    return {
      ...(this._bossContext || {}),
      round: s.round,
      insiders: this._names(s.boss.roundInsiders),
      targetName: target?.name,
      topName: sorted[0]?.name,
      humanOutsider: outsiderHuman?.name,
      allianceExists: !!this._findGang('alliance'),
    };
  }

  applyBossSpeech(text, source = 'llm', round = this.state.round) {
    const s = this.state;
    if (!text || typeof text !== 'string') return false;
    if (s.boss.speechRound !== round || s.round !== round) return false;
    if (s.phase !== 'opening' && s.phase !== 'rolling') return false;
    const clean = safeText(text, 240);
    if (!clean) return false;
    s.boss.speech = clean;
    s.boss.speechSource = source;
    s.boss.speechAt = this.now();
    const feed = [...s.publicFeed].reverse().find((f) => f.kind === 'boss' && f.round === round);
    if (feed) {
      feed.text = clean;
      feed.at = s.boss.speechAt;
    } else {
      this._bossFeed(clean);
    }
    this._ticker(`【帮主宣言】${clean.length > 84 ? `${clean.slice(0, 84)}…` : clean}`, 'amber', 'boss');
    this._log('ai_speech', { round, source, text: clean });
    return true;
  }

  // ───────────────────────── 掷骰与落格 ─────────────────────────

  beginRolling() {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (s.phase !== 'opening') throw new GameError('当前不在开盘阶段');
    const now = this.now();
    s.phase = 'rolling';
    s.phaseStartedAt = now;
    s.rolls = {};
    s.autoRollAt = now + Math.round(GAME.DICE_AUTO_MS * s.speedScale);
    for (const p of s.players) p.lastRoll = null;
    this._log('rolling_start', { round: s.round, autoRollAt: s.autoRollAt });
    this.refreshRankings();
    return s.autoRollAt;
  }

  allRolled() {
    const s = this.state;
    return s.players.every((p) => s.rolls && s.rolls[p.id] != null);
  }

  rollDice(playerId, forcedValue = null) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (s.phase !== 'rolling') throw new GameError('当前不是掷骰阶段');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    s.rolls = s.rolls || {};
    if (s.rolls[playerId] != null) throw new GameError('你已经掷过骰了，等待其他玩家');
    const value = forcedValue != null ? forcedValue : this.rng.int(1, 6);
    s.rolls[playerId] = value;
    p.lastRoll = value;
    this._log('dice_roll', { playerId, value, auto: forcedValue != null });
    return { playerId, value, allRolled: this.allRolled() };
  }

  autoRollMissing() {
    const s = this.state;
    const missing = s.players.filter((p) => s.rolls?.[p.id] == null);
    for (const p of missing) this.rollDice(p.id, this.rng.int(1, 6));
    return missing.length;
  }

  resolveDice() {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (s.phase !== 'rolling') throw new GameError('当前不是掷骰阶段');
    if (!this.allRolled()) this.autoRollMissing();
    const now = this.now();
    const rolls = { ...s.rolls };
    const moves = [];
    for (const p of s.players) {
      const steps = rolls[p.id];
      const from = p.cell;
      const to = (from + steps) % 28;
      p.cell = to;
      moves.push({ playerId: p.id, from, to, steps });
      this._log('move', { playerId: p.id, from, to, steps });
    }
    s.lastDice = {
      seq: this._uid('dice'),
      round: s.round,
      rolls: s.players.map((p) => ({ playerId: p.id, name: p.name, value: rolls[p.id] })),
      moves,
      landings: [],
      at: now,
    };
    this._currentDiceLandings = [];
    for (const p of s.players) this._land(p);
    s.lastDice.landings = this._currentDiceLandings;
    s.phase = 'trading';
    s.phaseStartedAt = now;
    s.autoRollAt = null;
    this._startMarketOps();
    this._log('rolling_resolved', { round: s.round, rolls, moves });
    this.refreshRankings();
    return { rolls: s.lastDice.rolls, moves, landings: s.lastDice.landings };
  }

  _recordLanding(player, title, text, tone = 'info') {
    const landing = { playerId: player.id, playerName: player.name, pos: player.cell, title, text, tone };
    this._currentDiceLandings.push(landing);
    return landing;
  }

  _land(player) {
    const s = this.state;
    const cell = BOARD_CELL_BY_POS[player.cell];
    if (!cell) return;
    const now = this.now();
    if (cell.kind === 'company') {
      const c = this._getStock(cell.companyId);
      if (!c || c.delisted) {
        this._recordLanding(player, '公司已退市', `【${c?.name || '该公司'}】已退市，无租可收`, 'muted');
        this._notice(player.id, `【${c?.name || '该公司'}】已退市，无租可收`, 'muted');
        return;
      }
      s.roundLandings[c.id] = (s.roundLandings[c.id] || 0) + 1;
      if (c.ownerId && c.ownerId !== player.id) {
        const owner = this._getPlayer(c.ownerId);
        const mult = this._rentMultiplier();
        const rent = Math.round(c.price * GAME.RENT_RATE * GAME.CONTROL_SHARES * mult);
        player.cash -= rent;
        if (owner) owner.cash += rent;
        const multNote = mult !== 1 ? `（过路费 ×${mult}）` : '';
        this._recordLanding(player, '业务合作费', `${player.name} 踩中【${c.name}】，向 ${owner?.name || '控股股东'} 支付 ¥${rent.toLocaleString()}${multNote}`, 'amber');
        this._notice(player.id, `踩中【${c.name}】：向 ${owner?.name || '控股股东'} 支付合作费 ¥${rent.toLocaleString()}${multNote}`, 'expense');
        if (owner) this._notice(owner.id, `收到【${c.name}】业务合作费 ¥${rent.toLocaleString()}（来自 ${player.name}）${multNote}`, 'income');
        this._sys(`【过路费】${player.name} 踩中【${c.name}】，向 ${owner?.name || '控股股东'} 支付 ¥${rent.toLocaleString()}${multNote}`, {
          kind: 'trade',
          tone: 'amber',
          ticker: rent >= 3000,
        });
        this._log('rent', { playerId: player.id, stockId: c.id, ownerId: c.ownerId, rent, multiplier: mult, cashAfter: player.cash });
        return;
      }
      if (!c.ownerId) {
        const cost = Math.round(c.price * GAME.CONTROL_SHARES);
        if (player.isHuman) {
          if (player.cash >= cost) {
            const d = this._addDecision({
              kind: 'acquire',
              playerId: player.id,
              stockId: c.id,
              companyName: c.name,
              cost,
              title: `控股【${c.name}】`,
              desc: `出资 ¥${cost.toLocaleString()} 成为控股股东：获得 1,000 股 + 控股权，其他玩家踩中时向你支付“当前股价 × 20% × 1,000 股”的业务合作费。`,
              card: null,
            });
            this._recordLanding(player, '控股机会', `无主公司【${c.name}】可出资 ¥${cost.toLocaleString()} 控股`, 'gold');
            this._notice(player.id, `【${c.name}】无主：可出资 ¥${cost.toLocaleString()} 成为控股股东`, 'opportunity');
            this._log('decision_offer', { playerId: player.id, kind: 'acquire', stockId: c.id, cost, decisionId: d.id });
          } else {
            this._recordLanding(player, '无主公司', `【${c.name}】无主，但现金不足 ¥${cost.toLocaleString()} 控股`, 'muted');
            this._notice(player.id, `现金不足，无法控股【${c.name}】（需 ¥${cost.toLocaleString()}）`, 'muted');
          }
        } else {
          const take = player.cash >= cost && player.cash - cost >= 12000 && this.rng.chance(0.72);
          if (take) {
            this._doAcquire(player, c, cost, { via: 'bot' });
            this._recordLanding(player, '控股成功', `${player.name} 出资 ¥${cost.toLocaleString()} 控股【${c.name}】`, 'gold');
          } else {
            this._recordLanding(player, '放弃控股', `${player.name} 路过无主【${c.name}】，未出手`, 'muted');
          }
        }
        return;
      }
      this._recordLanding(player, '自家公司', `${player.name} 回到自家【${c.name}】，免收合作费`, 'info');
      this._notice(player.id, `回到自家公司【${c.name}】，本回合免合作费`, 'info');
      return;
    }

    if (cell.kind === 'windfall') {
      const w = WIND_FALL[cell.variant];
      const doubled = this._windfallDoubleActive(player, s.round);
      const cashGain = w.cash * (doubled ? 2 : 1);
      player.cash += cashGain;
      const lines = [`现金 +¥${cashGain.toLocaleString()}${doubled ? '（风口翻倍生效）' : ''}`];
      if (w.sectorBoost) {
        let count = 0;
        for (const c of this._eventCompanies()) {
          if (c.sector === w.sectorBoost.sector) {
            this._applyPrice(c, 1 + w.sectorBoost.rate);
            count += 1;
          }
        }
        lines.push(`${SECTORS[w.sectorBoost.sector]?.label || ''}板块全部 +${Math.round(w.sectorBoost.rate * 100)}%（${count} 只）`);
      }
      if (w.windfallDoubleRounds) {
        player.windfallDoubleFrom = s.round + 1;
        player.windfallDoubleUntil = s.round + w.windfallDoubleRounds;
        lines.push(`接下来 ${w.windfallDoubleRounds} 轮风口收益翻倍`);
      }
      this._recordLanding(player, `风口 · ${w.name}`, lines.join('；'), 'gold');
      this._notice(player.id, `【${w.name}】${lines.join('；')}`, 'income');
      this._sys(`【风口】${player.name} 踩中【${w.name}】：${lines.join('；')}`, { kind: 'trade', tone: 'gold', ticker: true, icon: 'wind' });
      this._log('windfall', { playerId: player.id, variant: cell.variant, cashGain, doubled, stockBoosts: w.sectorBoost || null });
      return;
    }

    if (cell.kind === 'internet') {
      const ev = INTERNET_EVENTS[cell.variant];
      let cash = ev.cash;
      let line = ev.line;
      if (cell.variant === 'reversal') {
        const gain = this.rng.chance(0.5);
        cash = gain ? 8000 : -3000;
        line = gain ? '黑粉集体倒戈，热搜反转让资金抢筹' : '热搜剧情反转，品牌方连夜撤单';
      }
      player.cash += cash;
      const sign = cash >= 0 ? '+' : '-';
      const text = `${line} 现金 ${sign}¥${Math.abs(cash).toLocaleString()}`;
      this._recordLanding(player, `互联网梗 · ${ev.name}`, text, cash >= 0 ? 'info' : 'warning');
      this._notice(player.id, `【${ev.name}】${text}`, cash >= 0 ? 'income' : 'expense');
      this._sys(`【互联网梗】${player.name} 踩中【${ev.name}】：${text}`, { kind: 'news', tone: cash >= 0 ? 'cyan' : 'warning', ticker: false });
      this._log('internet_event', { playerId: player.id, variant: cell.variant, cash });
      return;
    }

    if (cell.kind === 'gang') {
      const offer = BLACK_MARKET[cell.variant];
      if (player.isHuman) {
        if (player.cash >= offer.cost) {
          const d = this._addDecision({
            kind: 'market',
            playerId: player.id,
            variant: cell.variant,
            stockId: null,
            cost: offer.cost,
            card: offer.card,
            companyName: offer.name,
            title: `黑市 · ${offer.name}`,
            desc: `${offer.desc} 花费 ¥${offer.cost.toLocaleString()}。`,
          });
          this._recordLanding(player, `黑市 · ${cell.name}`, `${offer.name} 售价 ¥${offer.cost.toLocaleString()}（可购买或放弃）`, 'purple');
          this._notice(player.id, `【${cell.name}】${offer.name}：¥${offer.cost.toLocaleString()}，是否出手？`, 'opportunity');
          this._log('decision_offer', { playerId: player.id, kind: 'market', variant: cell.variant, cost: offer.cost, decisionId: d.id });
        } else {
          this._recordLanding(player, '黑市', `现金不足 ¥${offer.cost.toLocaleString()}，买不起【${offer.name}】`, 'muted');
          this._notice(player.id, `现金不足，无法购买【${offer.name}】（需 ¥${offer.cost.toLocaleString()}）`, 'muted');
        }
      } else {
        const buy = player.cash >= offer.cost && player.cash - offer.cost >= 8000 && this.rng.chance(cell.variant === 'intel' ? 0.35 : 0.55);
        if (buy) {
          this._doBlackMarket(player, cell.variant, { via: 'bot' });
          this._recordLanding(player, `黑市 · ${cell.name}`, `${player.name} 从黑市购入【${offer.name}】`, 'purple');
        } else {
          this._recordLanding(player, `黑市 · ${cell.name}`, `${player.name} 逛了逛黑市，没出手`, 'muted');
        }
      }
      return;
    }

    if (cell.kind === 'swan') {
      const pos = player.cell;
      if (s.consumedSwanPositions.includes(pos)) {
        this._recordLanding(player, '黑天鹅遗迹', '此格的黑天鹅已被触发过，如今风平浪静', 'muted');
        this._notice(player.id, '黑天鹅遗迹：该格事件已触发过，本次无事发生', 'muted');
        this._log('swan_relic', { playerId: player.id, pos });
        return;
      }
      s.consumedSwanPositions.push(pos);
      if (player.cards.shield > 0) {
        player.cards.shield -= 1;
        const drawn = s.swanPool.shift();
        const evName = drawn ? BLACK_SWAN_BY_ID[drawn]?.name : '未触发事件';
        this._recordLanding(player, '黑天鹅 · 免死金牌', `${player.name} 使用【黑天鹅免死金牌】，硬生生挡下了本次黑天鹅`, 'shield');
        this._addMarker('swan', `黑天鹅被免死 · ${evName}`, {
          durationMs: 2400,
          detail: `${player.name} 踩中黑天鹅格，消耗黑天鹅免死金牌，抵消本次黑天鹅（${evName}）`,
        });
        this._sys(`【黑天鹅】${player.name} 踩中黑天鹅格，但【黑天鹅免死金牌】发动，异象被硬生生挡了回去！`, {
          kind: 'news',
          tone: 'cyan',
          ticker: true,
          icon: 'shield',
        });
        this._notice(player.id, '【黑天鹅免死金牌】生效：本次黑天鹅被完全抵消', 'shield');
        this._highlight({
          kind: 'swan-immune',
          tone: 'cyan',
          icon: 'shield',
          kicker: '黑天鹅 · 免死金牌',
          title: '免死金牌挡下黑天鹅',
          subtitle: `${player.name} 消耗 1 张免死金牌`,
          lines: [`被抵消的事件：${evName}`, '全场其他玩家不受本次事件影响'],
          durationMs: 2400,
        });
        this._log('black_swan_immune', { playerId: player.id, pos, eventId: drawn || null });
        return;
      }
      const evtId = s.swanPool.shift();
      if (!evtId) {
        this._recordLanding(player, '黑天鹅遗迹', '黑天鹅事件池已空，风平浪静', 'muted');
        return;
      }
      this._applyBlackSwan(evtId, player, pos);
      return;
    }
  }

  _applyBlackSwan(eventId, triggerPlayer, pos) {
    const s = this.state;
    const ev = BLACK_SWAN_BY_ID[eventId];
    if (!ev) return;
    const now = this.now();
    let lines = [];
    let detail = '';

    if (eventId === 'asia1997') {
      const gangs = s.gangs.filter((g) => g.treasury > 0);
      const contributions = gangs.map((g) => ({ g, amount: Math.min(15000, Math.floor(g.treasury)) }));
      const pool = contributions.reduce((sum, x) => sum + x.amount, 0);
      const success = pool >= 30000;
      for (const { g, amount } of contributions) {
        if (success) g.treasury += amount;
        else g.treasury -= amount;
      }
      const rate = success ? 0.85 : 0.65;
      let finCount = 0;
      let realtyCount = 0;
      for (const c of this._eventCompanies()) {
        if (c.sector === 'finance') {
          this._applyPrice(c, rate);
          finCount += 1;
        } else if (c.sector === 'realty') {
          this._applyPrice(c, 0.85);
          realtyCount += 1;
        }
      }
      lines = [
        `金融板块 ${finCount} 只 ${success ? '-15%' : '-35%'} · 地产板块 ${realtyCount} 只 -15%`,
        `各帮派公账自动联合护盘：合计 ¥${pool.toLocaleString()} / 阈值 ¥30,000 → ${success ? '护盘成功' : '护盘失败'}`,
        success ? '各帮派出资翻倍返还，金融板块跌幅收窄' : '各帮派公账出资全部没收，金融板块重挫',
      ];
      detail = `金融 ${success ? '-15%' : '-35%'}、地产 -15%；联合护盘${success ? '成功' : '失败'}（公账池 ¥${pool}）`;
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, success, pool, financeRate: rate });
    } else if (eventId === 'oil1973') {
      let upCount = 0;
      let downCount = 0;
      for (const c of this._eventCompanies()) {
        if (c.sector === 'consumer') {
          if (c.id === 'cons_ev') {
            this._applyPrice(c, 1.6);
            upCount += 1;
          } else {
            this._applyPrice(c, 0.7);
            downCount += 1;
          }
        }
      }
      s.market.rentDoubleUntilRound = Math.max(s.market.rentDoubleUntilRound, s.round + GAME.RENT_DOUBLE_ROUNDS);
      lines = [
        `【星辰电车】逆势 +60% · 消费板块其他 ${downCount} 只 -30%`,
        `能源与通胀飙升：全场过路合作费 ×2，持续 ${GAME.RENT_DOUBLE_ROUNDS} 轮（至第 ${s.market.rentDoubleUntilRound} 轮）`,
      ];
      detail = `星辰电车 +60%、消费 -30%；过路费 ×2 持续至第 ${s.market.rentDoubleUntilRound} 轮`;
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, rentDoubleUntilRound: s.market.rentDoubleUntilRound });
    } else if (eventId === 'crash2015') {
      const listed = this.rng.shuffle(this._eventCompanies());
      const count = Math.max(1, Math.ceil(listed.length * 0.7));
      const locked = listed.slice(0, count);
      for (const c of locked) this._applyPrice(c, 0.85);
      s.market.lockedSellIds = locked.map((c) => c.id);
      s.market.lockedRound = s.round;
      const rows = this.refreshRankings();
      const bottom = rows.slice(-3).map((r) => r.p);
      for (const p of bottom) p.cash += 8000;
      lines = [
        `${count}/${listed.length} 只股票随机锁死跌停：价格 -15%，当轮禁止卖出`,
        `触发时总资产后三名获“国家队救市补贴” ¥8,000：${bottom.map((p) => p.name).join('、')}`,
      ];
      for (const p of bottom) this._notice(p.id, '【国家队救市补贴】你触发时位列后三名，获得现金 ¥8,000', 'income');
      detail = `随机 ${count}/${listed.length} 只股票跌停 -15% 且当轮禁卖；后三名补贴 ¥8,000`;
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, locked: s.market.lockedSellIds, bottom: bottom.map((p) => p.id) });
    } else if (eventId === 'subprime2008') {
      let finCount = 0;
      for (const c of this._eventCompanies()) {
        if (c.sector === 'finance') {
          this._applyPrice(c, 0.55);
          finCount += 1;
        }
      }
      const finCandidates = this._eventCompanies().filter((c) => c.sector === 'finance');
      let buyer = null;
      let pkgStock = null;
      let cost = 0;
      if (finCandidates.length) {
        pkgStock = this.rng.pick(finCandidates);
        cost = Math.round(300 * pkgStock.price * 0.4);
        const cashSorted = [...s.players].sort((a, b) => b.cash - a.cash || a.seat - b.seat);
        for (const p of cashSorted) {
          if (p.cash >= cost && cost > 0) {
            buyer = p;
            break;
          }
        }
      }
      if (buyer && pkgStock) {
        buyer.cash -= cost;
        const h = buyer.holdings[pkgStock.id] || { shares: 0, cost: 0 };
        h.shares += 300;
        h.cost += cost;
        buyer.holdings[pkgStock.id] = h;
        this._notice(buyer.id, `【不良资产包】你以 4 折 ¥${cost.toLocaleString()} 抄底 300 股【${pkgStock.name}】（现价 ¥${pkgStock.price.toFixed(2)}）`, 'opportunity');
        this._sys(`【不良资产包】现金王 ${buyer.name} 以 4 折 ¥${cost.toLocaleString()} 抄底 300 股【${pkgStock.name}】`, { kind: 'trade', tone: 'gold', ticker: true });
        lines = [
          `金融板块 ${finCount} 只崩盘 -45%`,
          `不良资产包强制拍卖：${buyer.name} 以 4 折 ¥${cost.toLocaleString()} 抄底 300 股【${pkgStock.name}】`,
          '现金为王：满仓榜一受损，手握现金者抄底暴富',
        ];
        detail = `金融 -45%；${buyer.name} 以 ¥${cost} 抄底 300 股 ${pkgStock.name}`;
      } else {
        lines = [`金融板块 ${finCount} 只崩盘 -45%`, '全场现金不足，不良资产包流拍'];
        detail = '金融 -45%；不良资产包流拍';
      }
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, buyer: buyer?.id || null, stockId: pkgStock?.id || null, cost });
    } else if (eventId === 'dotcom2000') {
      const tech = this.rng.shuffle(this._eventCompanies().filter((c) => c.sector === 'tech'));
      const upCount = Math.ceil(tech.length / 2);
      const up = tech.slice(0, upCount);
      const down = tech.slice(upCount);
      for (const c of up) this._applyPrice(c, 2);
      for (const c of down) {
        c.price = 0;
        c.delisted = true;
        c.ownerId = null;
        c.high = Math.max(c.high ?? 0, 0);
        c.low = 0;
      }
      lines = [
        `科技板块随机一半翻倍，另一半“PPT 退市”归零`,
        up.length ? `翻倍：${up.map((c) => `${c.name}（¥${c.price.toFixed(2)}）`).join('、')}` : '无翻倍公司',
        down.length ? `退市归零：${down.map((c) => c.name).join('、')}` : '无退市公司',
      ];
      detail = `科技股 ${up.map((c) => c.name).join('、') || '无'} 翻倍；${down.map((c) => c.name).join('、') || '无'} 退市归零`;
      for (const c of down) {
        for (const p of s.players) {
          if (p.holdings[c.id]?.shares) this._notice(p.id, `【${c.name}】PPT 退市，你持有的 ${p.holdings[c.id].shares} 股市值归零`, 'danger');
        }
      }
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, doubled: up.map((c) => c.id), delisted: down.map((c) => c.id) });
    } else if (eventId === 'meme2021') {
      const cands = this._eventCompanies().filter((c) => c.price > 0);
      let target = null;
      for (const c of cands) {
        if (!target || c.price * c.shares < target.price * target.shares) target = c;
      }
      let shortLosses = [];
      if (target) {
        const old = target.price;
        target.price = round2(old * 2.5);
        target.high = Math.max(target.high ?? target.price, target.price);
        lines.push(`全场市值最低的垃圾股【${target.name}】单轮暴涨 +150%（¥${old.toFixed(2)} → ¥${target.price.toFixed(2)}）`);
        for (const p of s.players) {
          const hit = p.shorts.filter((sh) => sh.stockId === target.id);
          if (!hit.length) continue;
          p.shorts = p.shorts.filter((sh) => sh.stockId !== target.id);
          let pnlSum = 0;
          for (const sh of hit) {
            const pnl = (sh.entry - target.price) * sh.shares;
            pnlSum += pnl;
            p.cash += pnl;
            shortLosses.push({ playerId: p.id, pnl: round2(pnl) });
          }
          this._notice(p.id, `【散户逼空】你做空【${target.name}】爆仓，亏损 ¥${Math.abs(pnlSum).toLocaleString()}`, 'danger');
          this._log('short_squeeze', { playerId: p.id, stockId: target.id, pnl: pnlSum, count: hit.length });
        }
        lines.push(shortLosses.length ? `${shortLosses.length} 名空头爆仓，合计赔付 ¥${Math.abs(shortLosses.reduce((x, y) => x + y.pnl, 0)).toLocaleString()}` : '本轮无人做空该股，空头逃过一劫');
        detail = `${target.name} +150%；${shortLosses.length} 名空头爆仓`;
      } else {
        lines.push('全场没有可逼空的标的');
      }
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, stockId: target?.id || null, shortLosses });
    } else if (eventId === 'circuit2020') {
      s.market.noSellRound = s.round;
      const results = [];
      for (const p of s.players) {
        const red = this.rng.chance(0.5);
        const amount = red ? this.rng.int(2000, 8000) : -this.rng.int(3000, 6000);
        p.cash += amount;
        results.push({ playerId: p.id, amount });
        this._notice(p.id, `【史诗熔断】${red ? '抢到随机红包' : '被收仓储费'} ${amount >= 0 ? '+' : '-'}¥${Math.abs(amount).toLocaleString()}`, amount >= 0 ? 'income' : 'expense');
      }
      const reds = results.filter((r) => r.amount > 0);
      const fees = results.filter((r) => r.amount < 0);
      lines = [
        '全盘触发熔断机制：当轮禁止卖出任何股票',
        `${reds.length} 人抢到随机红包，${fees.length} 人被收仓储费`,
        `红包合计 ¥${reds.reduce((x, r) => x + r.amount, 0).toLocaleString()} · 仓储费合计 ¥${Math.abs(fees.reduce((x, r) => x + r.amount, 0)).toLocaleString()}`,
      ];
      detail = '全盘熔断禁卖；随机红包/仓储费已发放';
      this._log('black_swan', { eventId, triggerId: triggerPlayer.id, pos, results });
    }

    this._recordLanding(triggerPlayer, `黑天鹅 · ${ev.name}`, lines[0] || ev.summary, ev.tone === 'danger' ? 'danger' : 'warning');
    this._sys(`【黑天鹅】${triggerPlayer.name} 踩中黑天鹅格，触发【${ev.name}】！`, { kind: 'news', tone: ev.tone === 'danger' ? 'danger' : 'warning', ticker: true, icon: 'swan' });
    this._highlight({
      kind: 'swan',
      category: 'swan',
      tone: ev.tone === 'danger' ? 'danger' : 'warning',
      icon: ev.icon || 'swan',
      kicker: '历史黑天鹅 · 踩格触发',
      title: ev.name,
      subtitle: ev.summary,
      lines,
      durationMs: 3000,
      markerLabel: ev.name,
      markerDetail: detail,
    });
    const comment = fallbackBossSpeech({ kind: 'event', eventId, rngPick: (arr) => this.rng.pick(arr) });
    this._bossFeed(comment);
    this._log('black_swan_logged', { eventId, triggerId: triggerPlayer.id, pos, detail });
    s.swanLog.push({ eventId, round: s.round, triggerId: triggerPlayer.id, pos, at: now });
  }

  _startMarketOps() {
    const s = this.state;
    const bossGang = this._bossGang();
    const target = this._getStock(s.boss.targetStockId);
    if (bossGang && target && target.listed && !target.delisted && target.special !== 'cnpc' && bossGang.treasury >= 6000) {
      const amount = Math.min(GAME.GANG_OPS_AMOUNT, Math.floor(bossGang.treasury));
      const rate = (amount / GAME.GANG_OPS_AMOUNT) * 0.06;
      bossGang.treasury -= amount;
      this._applyPrice(target, 1 + rate);
      const text = `【掰帮公账】护盘【${target.name}】，投入 ¥${amount.toLocaleString()}，股价 +${(rate * 100).toFixed(0)}%`;
      this._sys(text, { kind: 'market', tone: 'amber', ticker: true, icon: 'pump' });
      this._bossFeed(`护盘目标【${target.name}】已经在拉了，帮内人跟上，别让帮主一个人抬轿子。`);
      this._log('gang_op', { gangId: 'boss', mode: 'pump', stockId: target.id, amount, rate, round: s.round });
    }

    const alliance = this._findGang('alliance');
    if (alliance && alliance.treasury >= 6000) {
      const leader = this._getPlayer(alliance.leaderId);
      if (leader && leader.isBot) {
        const opp = this._eventCompanies();
        let opStock = null;
        let mode = 'dump';
        if (target && target.listed && !target.delisted && target.special !== 'cnpc' && this.rng.chance(0.65)) {
          opStock = target;
          mode = 'dump';
        } else if (opp.length) {
          opStock = this.rng.pick(opp);
          mode = 'pump';
        }
        if (opStock) {
          const amount = Math.min(GAME.GANG_OPS_AMOUNT, Math.floor(alliance.treasury));
          const rate = (amount / GAME.GANG_OPS_AMOUNT) * 0.06;
          alliance.treasury -= amount;
          this._applyPrice(opStock, mode === 'pump' ? 1 + rate : 1 - rate);
          const text = `【合帮公账】${mode === 'pump' ? '拉盘' : '砸盘'}【${opStock.name}】，投入 ¥${amount.toLocaleString()}，股价 ${mode === 'pump' ? '+' : '-'}${(rate * 100).toFixed(0)}%`;
          this._sys(text, { kind: 'market', tone: 'cyan', ticker: true, icon: 'flag' });
          this._log('gang_op', { gangId: alliance.id, mode, stockId: opStock.id, amount, rate, round: s.round });
        }
      } else if (leader?.isHuman) {
        this._notice(leader.id, '合帮公账资金已就位：你可在【帮派】面板拉盘/砸盘（交易期操作）', 'cyan');
      }
    }

    for (const g of s.gangs.filter((x) => !x.isBoss && !x.isAlliance)) {
      const leader = this._getPlayer(g.leaderId);
      if (leader?.isBot && g.treasury >= 8000 && this.rng.chance(0.45)) {
        const cands = this._eventCompanies();
        if (!cands.length) continue;
        const stock = this.rng.pick(cands);
        const amount = Math.min(10000, Math.floor(g.treasury));
        const rate = (amount / GAME.GANG_OPS_AMOUNT) * 0.06;
        g.treasury -= amount;
        this._applyPrice(stock, 1 + rate);
        this._sys(`【${g.name}公账】拉盘【${stock.name}】，投入 ¥${amount.toLocaleString()}，股价 +${(rate * 100).toFixed(0)}%`, {
          kind: 'market',
          tone: 'purple',
          ticker: false,
          icon: 'pump',
        });
        this._log('gang_op', { gangId: g.id, mode: 'pump', stockId: stock.id, amount, rate, round: s.round });
      }
    }
    this._refreshMarket();
  }

  _noticeAll(text, tone = 'info') {
    for (const p of this.state.players) this._notice(p.id, text, tone);
  }

  // ───────────────────────── 落格决策 ─────────────────────────

  _addDecision(data) {
    const s = this.state;
    const decision = {
      id: this._uid('dec'),
      status: 'pending',
      createdAt: this.now(),
      expiresAt: this.now() + Math.round(Math.max(8000, 18000 * (s.speedScale || 1))),
      ...data,
    };
    s.decisions.push(decision);
    return decision;
  }

  _findDecision(id) {
    return this.state.decisions.find((d) => d.id === id) || null;
  }

  _expireDecision(decision, now = this.now()) {
    if (decision.status !== 'pending') return;
    decision.status = 'declined';
    decision.resolvedAt = now;
    const p = this._getPlayer(decision.playerId);
    if (p?.isHuman) {
      this._notice(p.id, decision.kind === 'acquire' ? `未在期限内决定，已放弃控股【${decision.companyName}】` : `未在期限内决定，已放弃黑市【${decision.companyName}】`, 'muted');
    }
    this._log('decision_result', { decisionId: decision.id, playerId: decision.playerId, kind: decision.kind, accepted: false, auto: true });
  }

  resolveDecision(playerId, decisionId, accept) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    const p = this._getPlayer(playerId);
    const d = this._findDecision(decisionId);
    if (!p || !d || d.playerId !== p.id) throw new GameError('决策不存在或无权操作');
    if (d.status !== 'pending') throw new GameError('该决策已经处理过了');
    if (d.kind === 'acquire') {
      const c = this._getStock(d.stockId);
      if (!c || c.delisted) throw new GameError('该公司已退市，无法控股');
      if (c.ownerId) {
        d.status = 'expired';
        d.resolvedAt = this.now();
        throw new GameError('该公司已被其他玩家控股');
      }
      const cost = Math.round(c.price * GAME.CONTROL_SHARES);
      if (accept) {
        if (p.cash < cost) throw new GameError('现金不足，无法控股');
        this._doAcquire(p, c, cost, { via: 'player' });
        d.status = 'accepted';
      } else {
        d.status = 'declined';
        this._notice(p.id, `你放弃了控股【${c.name}】`, 'muted');
      }
      d.resolvedAt = this.now();
      this._log('decision_result', { decisionId: d.id, playerId: p.id, kind: 'acquire', accepted: !!accept, stockId: c.id, cost });
      this.refreshRankings();
      return { accepted: !!accept, decision: d };
    }
    if (d.kind === 'market') {
      const offer = BLACK_MARKET[d.variant];
      if (!offer) throw new GameError('黑市商品不存在');
      if (accept) {
        if (p.cash < offer.cost) throw new GameError('现金不足，买不起');
        this._doBlackMarket(p, d.variant, { via: 'player' });
        d.status = 'accepted';
      } else {
        d.status = 'declined';
        this._notice(p.id, `你放弃了黑市【${offer.name}】`, 'muted');
      }
      d.resolvedAt = this.now();
      this._log('decision_result', { decisionId: d.id, playerId: p.id, kind: 'market', accepted: !!accept, variant: d.variant, cost: offer.cost });
      this.refreshRankings();
      return { accepted: !!accept, decision: d };
    }
    throw new GameError('未知决策类型');
  }

  _doAcquire(player, company, cost, opts = {}) {
    const s = this.state;
    player.cash -= cost;
    const h = player.holdings[company.id] || { shares: 0, cost: 0 };
    h.shares += GAME.CONTROL_SHARES;
    h.cost += cost;
    player.holdings[company.id] = h;
    company.ownerId = player.id;
    this._notice(player.id, `出资 ¥${cost.toLocaleString()} 控股【${company.name}】：获得 1,000 股 + 控股权`, 'deal');
    this._sys(`【控股】${player.name} 出资 ¥${cost.toLocaleString()} 成为【${company.name}】控股股东`, { kind: 'trade', tone: 'gold', ticker: true, icon: 'deal' });
    this._log('acquire', { playerId: player.id, stockId: company.id, cost, shares: GAME.CONTROL_SHARES, via: opts.via || 'player' });
    return true;
  }

  _doBlackMarket(player, variant, opts = {}) {
    const offer = BLACK_MARKET[variant];
    if (!offer) return false;
    if (player.cash < offer.cost) return false;
    player.cash -= offer.cost;
    if (offer.card) {
      player.cards[offer.card] = (player.cards[offer.card] || 0) + 1;
      this._notice(player.id, `黑市成交：获得【${offer.name}】×1`, 'card');
    } else {
      this._grantIntel(player);
    }
    this._sys(`【黑市】${player.name} 在 ${offer.name} 上花了 ¥${offer.cost.toLocaleString()}`, { kind: 'market', tone: 'purple', ticker: false, icon: 'blackmarket' });
    this._log('black_market', { playerId: player.id, variant, card: offer.card || null, cost: offer.cost, via: opts.via || 'player' });
    return true;
  }

  _grantIntel(player) {
    const s = this.state;
    const groups = s.groups.filter((g) => g.messages.length > 0 && !g.members.includes(player.id));
    const secretGroups = groups.filter((g) => g.secret);
    const pool = secretGroups.length ? secretGroups : groups;
    if (pool.length) {
      const g = this.rng.pick(pool);
      this._triggerLeak(g, { forcedRecipientId: player.id, source: 'intel' });
      return;
    }
    const target = this._getStock(s.boss.targetStockId);
    const insiders = this._names(s.boss.roundInsiders);
    const text = `本轮帮主护盘目标【${target?.name || '暂无'}】，帮内人：${insiders.join('、') || '无'}；保护费 8%。`;
    this._notice(player.id, `黑市情报：${text}`, 'intel');
    this._feed({ kind: 'system', senderId: 'system', senderName: '黑市情报', text: `${player.name} 打探到：${text}`, tone: 'purple' });
    this._log('intel', { playerId: player.id, text });
  }

  // ───────────────────────── 交易与策略卡 ─────────────────────────

  trade(playerId, payload = {}) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (s.phase !== 'trading') throw new GameError('当前不是集中交易阶段，暂不能交易');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    const { side, stockId } = payload;
    const c = this._getStock(stockId);
    const qty = Number(payload.qty);
    if (!c || !c.listed || c.delisted) throw new GameError('该公司不存在或已退市，无法交易');
    if (!['buy', 'sell', 'margin'].includes(side)) throw new GameError('未知交易方向');
    if (!Number.isInteger(qty) || qty <= 0 || qty % 100 !== 0) throw new GameError('交易数量必须为 100 股的整数倍');
    if (qty > 20000) throw new GameError('单笔交易数量过大');

    if (side === 'buy') {
      const tradePrice = c.price;
      const cost = round2(tradePrice * qty);
      if (p.cash < cost) throw new GameError(`现金不足：需要 ¥${cost.toLocaleString()}，当前现金 ¥${Math.floor(p.cash).toLocaleString()}`);
      p.cash -= cost;
      const h = p.holdings[c.id] || { shares: 0, cost: 0 };
      h.shares += qty;
      h.cost += cost;
      p.holdings[c.id] = h;
      this._applyImpact(c, qty);
      p.roundNetBuy[c.id] = (p.roundNetBuy[c.id] || 0) + qty;
      this._log('trade', { playerId: p.id, side: 'buy', stockId: c.id, qty, price: tradePrice, amount: cost, cashAfter: p.cash });
      this._ticker(`【交易动态】${p.name} 买入【${c.name}】${qty} 股，成交价 ¥${tradePrice.toFixed(2)}`, p.isHuman || qty >= 500 ? 'info' : 'muted');
      this._notice(p.id, `买入【${c.name}】${qty} 股，成交 ¥${cost.toLocaleString()}`, 'trade');
      this.refreshRankings();
      return { side, stockId: c.id, qty, price: round2(c.price), amount: cost };
    }

    if (side === 'sell') {
      if (s.market.noSellRound === s.round) throw new GameError('全盘熔断中：本轮禁止卖出股票');
      if (s.market.lockedRound === s.round && s.market.lockedSellIds.includes(c.id)) throw new GameError('该股处于跌停锁死状态：当轮禁止卖出');
      const h = p.holdings[c.id];
      if (!h || h.shares < qty) throw new GameError(`持仓不足：你只持有 ${h?.shares || 0} 股`);
      if (p.id === c.ownerId && h.shares - qty < GAME.CONTROL_SHARES) {
        throw new GameError('控股股东至少需保留 1,000 股（10%）以维持控股权');
      }
      const tradePrice = c.price;
      const proceeds = round2(tradePrice * qty);
      const avg = h.cost / h.shares;
      h.shares -= qty;
      h.cost = round2(Math.max(0, h.cost - avg * qty));
      if (h.shares <= 0) delete p.holdings[c.id];
      p.cash += proceeds;
      this._applyImpact(c, -qty);
      p.roundNetBuy[c.id] = (p.roundNetBuy[c.id] || 0) - qty;
      this._log('trade', { playerId: p.id, side: 'sell', stockId: c.id, qty, price: tradePrice, amount: proceeds, cashAfter: p.cash });
      this._ticker(`【交易动态】${p.name} 卖出【${c.name}】${qty} 股，成交价 ¥${tradePrice.toFixed(2)}`, p.isHuman || qty >= 500 ? 'info' : 'muted');
      this._notice(p.id, `卖出【${c.name}】${qty} 股，回款 ¥${proceeds.toLocaleString()}`, 'trade');
      this.refreshRankings();
      return { side, stockId: c.id, qty, price: round2(c.price), amount: proceeds };
    }

    if (side === 'margin') {
      const tradePrice = c.price;
      const positionValue = round2(tradePrice * qty);
      const ownCash = round2(positionValue / 2);
      const loan = round2(positionValue - ownCash);
      if (p.cash < ownCash) throw new GameError(`现金不足：2× 融资买入需自有资金 ¥${ownCash.toLocaleString()}`);
      p.cash -= ownCash;
      const m = p.margin[c.id] || { shares: 0, entry: 0, loan: 0 };
      const totalShares = m.shares + qty;
      m.entry = (m.entry * m.shares + tradePrice * qty) / totalShares;
      m.shares = totalShares;
      m.loan = round2(m.loan + loan);
      p.margin[c.id] = m;
      this._applyImpact(c, qty);
      p.roundNetBuy[c.id] = (p.roundNetBuy[c.id] || 0) + qty;
      this._log('trade', { playerId: p.id, side: 'margin', stockId: c.id, qty, price: tradePrice, ownCash, loan, cashAfter: p.cash });
      this._ticker(`【杠杆动态】${p.name} 2× 融资买入【${c.name}】${qty} 股，成交价 ¥${tradePrice.toFixed(2)}`, p.isHuman || qty >= 500 ? 'warning' : 'muted');
      this._notice(p.id, `2× 融资买入【${c.name}】${qty} 股：占用现金 ¥${ownCash.toLocaleString()}，融资 ¥${loan.toLocaleString()}；股价跌破 ¥${(m.entry * 0.8).toFixed(2)} 将强制平仓`, 'trade');
      this.refreshRankings();
      return { side, stockId: c.id, qty, price: round2(c.price), ownCash, loan };
    }
    throw new GameError('未知交易方向');
  }

  useCard(playerId, payload = {}) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (s.phase !== 'trading') throw new GameError('策略卡只能在集中交易阶段使用');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    const cardId = payload.card;
    if (cardId === 'shield' || cardId === 'exempt') throw new GameError('这张卡牌会在触发时自动生效，无需手动使用');
    if (!CARDS[cardId]) throw new GameError('未知卡牌');
    if ((p.cards[cardId] || 0) <= 0) throw new GameError(`你没有【${CARDS[cardId].name}】`);

    if (cardId === 'short') {
      const c = this._getStock(payload.stockId);
      if (!c || !c.listed || c.delisted) throw new GameError('请选择一家未退市的上市公司做空');
      const entry = c.price;
      p.cards.short -= 1;
      if (c.special !== 'cnpc') this._applyPrice(c, 0.94);
      const settleRound = s.round >= GAME.TOTAL_ROUNDS ? GAME.TOTAL_ROUNDS : s.round + 1;
      p.shorts.push({
        id: this._uid('short'),
        stockId: c.id,
        shares: 500,
        entry: round2(entry),
        openRound: s.round,
        settleRound,
        createdAt: this.now(),
      });
      this._notice(p.id, `做空【${c.name}】500 股 @ ¥${entry.toFixed(2)}${c.special === 'cnpc' ? '（中石油价格由阴跌诅咒主导，不受打压冲击）' : '，并立刻打压股价 -6%'}；第 ${settleRound} 轮收盘结算`, 'card');
      this._sys(`【匿名做空】有人对【${c.name}】下了 500 股空单${c.special === 'cnpc' ? '' : '，盘面瞬间跳水 6%'}，下一轮结算见分晓`, {
        kind: 'market',
        tone: 'warning',
        ticker: true,
        icon: 'short',
      });
      this._log('card_short', { playerId: p.id, stockId: c.id, entry, settleRound });
      this.refreshRankings();
      return { cardId: 'short', stockId: c.id, entry, settleRound };
    }

    if (cardId === 'snipe') {
      this.refreshRankings();
      const top = [...s.players].sort((a, b) => a.rank - b.rank || a.seat - b.seat)[0];
      if (!top) throw new GameError('当前没有可狙击的榜一');
      if (top.id === p.id) throw new GameError('你已经是当前资产榜第一，狙击自己毫无意义');
      p.cards.snipe -= 1;
      const resolveRound = Math.min(s.round + 1, GAME.TOTAL_ROUNDS);
      p.snipeTargets.push({
        id: this._uid('snipe'),
        targetId: top.id,
        targetName: top.name,
        resolveRound,
        createdAt: this.now(),
      });
      this._notice(p.id, `已锁定当前榜一【${top.name}】：第 ${resolveRound} 轮结算时，对方将支付其总资产 8% 给你`, 'card');
      if (top.isHuman) this._notice(top.id, '【精准做空】有人锁定了你这位榜一：下一轮结算时你将支付总资产 8% 给对手，小心守住王座！', 'danger');
      this._sys(`【精准做空榜一】有人对当前榜一【${top.name}】使用了精准做空券，第 ${resolveRound} 轮结算见分晓`, {
        kind: 'market',
        tone: 'warning',
        ticker: true,
        icon: 'snipe',
      });
      this._log('card_snipe', { playerId: p.id, targetId: top.id, resolveRound });
      this.refreshRankings();
      return { cardId: 'snipe', targetId: top.id, resolveRound };
    }
    throw new GameError('未知卡牌');
  }

  _grantCard(player, cardId, source = 'subsidy') {
    if (!CARDS[cardId]) return;
    player.cards[cardId] = (player.cards[cardId] || 0) + 1;
    this._notice(player.id, `获得【${CARDS[cardId].name}】×1（${source}）`, 'card');
    this._log('card_grant', { playerId: player.id, cardId, source });
  }

  // ───────────────────────── 明暗群聊与泄露 ─────────────────────────

  createGroup(playerId, payload = {}) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    const raw = Array.isArray(payload.memberIds) ? payload.memberIds : [];
    const others = [...new Set(raw)].filter((id) => id !== p.id && this._getPlayer(id));
    if (others.length < 1 || others.length > 9) throw new GameError('请选择 1–9 名其他玩家一起拉群');
    const members = [p.id, ...others];
    const secret = !!payload.secret;
    const sortedKey = [...members].sort().join(',');
    if (s.groups.some((g) => g.secret === secret && [...g.members].sort().join(',') === sortedKey)) {
      throw new GameError('你们已经有一个成员完全相同的群聊了');
    }
    if (s.groups.length >= 30) throw new GameError('本局群聊数量已达上限');
    const memberNames = this._names(others);
    const autoName = `${p.name}与${memberNames.length}人的${secret ? '暗群' : '明群'}`;
    const name = safeText(payload.name, 16) || autoName;
    const g = {
      id: this._uid('grp'),
      name,
      secret,
      members,
      createdBy: p.id,
      createdAt: this.now(),
      createdAtRound: s.round,
      messages: [],
      leakCount: 0,
      lastLeakRound: null,
    };
    s.groups.push(g);
    if (!secret) {
      this._sys(`【${p.name}】拉【${memberNames.join('、')}】建了一个群（明群）`, {
        kind: 'group',
        tone: 'cyan',
        ticker: true,
        icon: 'group',
      });
    } else {
      for (const id of others) {
        const member = this._getPlayer(id);
        if (member?.isHuman) {
          this._notice(member.id, `你被 ${p.name} 拉入暗群【${name}】：群内发言可能被随机泄露，慎言。`, 'group');
        }
      }
    }
    this._log('group_create', { groupId: g.id, name: g.name, secret, members, createdBy: p.id });
    return { group: { id: g.id, name: g.name, secret: g.secret, members: g.members, memberNames: this._names(g.members), messages: [] } };
  }

  _postGroupMessage(group, sender, text) {
    const s = this.state;
    const msg = {
      id: this._uid('msg'),
      senderId: sender.id,
      senderName: sender.name,
      text,
      at: this.now(),
      round: s.round,
      isBot: sender.isBot,
    };
    group.messages.push(msg);
    if (group.messages.length > GAME.GROUP_MSG_MAX) group.messages.splice(0, group.messages.length - GAME.GROUP_MSG_MAX);
    this._log('group_message', { groupId: group.id, groupName: group.name, secret: group.secret, senderId: sender.id, senderName: sender.name, text });
    let leak = null;
    if (group.messages.length % 5 === 0 && this.rng.chance(0.2)) {
      leak = this._triggerLeak(group, { source: '5msg' });
    }
    return { message: msg, leak };
  }

  chatGroup(playerId, groupId, text) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    const p = this._getPlayer(playerId);
    const g = this._findGroup(groupId);
    if (!p || !g) throw new GameError('群聊不存在');
    if (!g.members.includes(p.id)) throw new GameError('你不在这个群聊里');
    const clean = safeText(text, 200);
    if (!clean) throw new GameError('消息不能为空');
    const result = this._postGroupMessage(g, p, clean);
    if (p.isHuman && g.members.some((id) => this._getPlayer(id)?.isBot)) {
      this._scheduleBotGroupReply(g, 1600 + this.rng.int(0, 1400), 'reply');
    }
    return { message: result.message, leak: result.leak ? this._leakView(result.leak) : null };
  }

  chatPublic(playerId, text) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    const clean = safeText(text, 160);
    if (!clean) throw new GameError('消息不能为空');
    const item = this._feed({ kind: 'chat', senderId: p.id, senderName: p.name, text: clean, tone: 'chat' });
    this._log('public_chat', { playerId: p.id, text: clean });
    return { message: item };
  }

  _scheduleBotGroupReply(group, delay = 2200, reason = 'reply') {
    this._botReplyQueue.push({ at: this.now() + delay, groupId: group.id, reason });
    if (this._botReplyQueue.length > 80) this._botReplyQueue.shift();
  }

  _botGroupReply(group, reason = 'reply') {
    const bots = group.members.map((id) => this._getPlayer(id)).filter((p) => p && p.isBot);
    if (!bots.length) return false;
    const last = group.messages[group.messages.length - 1];
    let candidates = bots.filter((b) => b.id !== last?.senderId);
    if (!candidates.length) candidates = bots;
    const bot = this.rng.pick(candidates);
    let text;
    const lastText = last?.text || '';
    if (reason === 'reply') {
      if (/砸|做空|空|跌/.test(lastText)) text = '收到，我先挂单砸，别抢跑。';
      else if (/拉|护盘|买|冲/.test(lastText)) text = '行，一起拉，我负责抬轿子。';
      else if (/内鬼|泄密|泄露/.test(lastText)) text = '嘘——这种话别在群里说，隔墙有耳。';
      else if (/跑|卖|撤/.test(lastText)) text = '跑的时候记得叫我，别自己先溜。';
      else text = this.rng.pick(GROUP_LINES_FALLBACK);
    } else {
      text = this.rng.pick(GROUP_LINES_FALLBACK);
    }
    const { leak } = this._postGroupMessage(group, bot, text);
    return { botId: bot.id, text, leak: leak ? this._leakView(leak) : null };
  }

  _triggerLeak(group, opts = {}) {
    const s = this.state;
    if (!group || !group.messages.length) return null;
    const outside = s.players.filter((p) => !group.members.includes(p.id));
    if (!outside.length) return null;
    let recipient = opts.forcedRecipientId ? this._getPlayer(opts.forcedRecipientId) : this.rng.pick(outside);
    if (!recipient || group.members.includes(recipient.id)) return null;
    const msg = this.rng.pick(group.messages);
    const now = this.now();
    const leak = {
      id: this._uid('leak'),
      groupId: group.id,
      groupName: group.name,
      secret: true,
      messageId: msg.id,
      speakerId: msg.senderId,
      speakerName: msg.senderName,
      text: msg.text,
      recipientId: recipient.id,
      at: now,
      round: s.round,
      source: opts.source || 'random',
      resolved: null,
      resolvedAt: null,
      resolvedAction: null,
      auto: false,
    };
    s.leaks.push(leak);
    if (s.leaks.length > 80) s.leaks.shift();
    group.leakCount = (group.leakCount || 0) + 1;
    group.lastLeakRound = s.round;
    this._addMarker('leak', `暗群泄露 · ${group.name} → ${recipient.name}`, {
      durationMs: 2800,
      detail: `【${group.name}】群聊记录“${msg.senderName}：${msg.text}”被泄露给群外玩家 ${recipient.name}（来源：${leak.source}）`,
    });
    this._log('leak', {
      leakId: leak.id,
      groupId: group.id,
      groupName: group.name,
      speakerId: msg.senderId,
      speakerName: msg.senderName,
      text: msg.text,
      recipientId: recipient.id,
      source: leak.source,
    });
    if (recipient.isBot) {
      const action = this.rng.chance(0.55) ? 'expose' : 'blackmail';
      this._resolveLeak(leak, action, { auto: true, actorId: recipient.id });
    } else {
      this._notice(recipient.id, `【绝密泄露】${group.name} 的聊天记录落到了你手里：${msg.senderName} 说“${msg.text}”。可选择公开曝光或私下勒索。`, 'leak');
    }
    return leak;
  }

  _resolveLeak(leak, action, { auto = false, actorId = null } = {}) {
    if (!leak || leak.resolved) return leak;
    const s = this.state;
    const now = this.now();
    leak.resolved = action;
    leak.resolvedAt = now;
    leak.resolvedAction = action;
    leak.auto = !!auto;
    const speaker = this._getPlayer(leak.speakerId);
    const recipient = this._getPlayer(leak.recipientId);
    if (action === 'expose') {
      this._sys(`【绝密泄露】${leak.groupName} 群聊记录曝光：${leak.speakerName} 曾发言“${leak.text}”`, {
        kind: 'leak',
        tone: 'danger',
        ticker: true,
        icon: 'leak',
      });
      this._highlight({
        kind: 'leak-expose',
        tone: 'danger',
        icon: 'leak',
        kicker: '暗群泄露 · 公开曝光',
        title: '绝密聊天被摆上桌面',
        lines: [`来自【${leak.groupName}】的群聊记录`, `${leak.speakerName}：“${leak.text}”`, `曝光人：${recipient?.name || '匿名'}${auto ? '（AI 决定公开）' : ''}`],
        durationMs: 2600,
      });
      this._log('leak_resolved', { leakId: leak.id, action: 'expose', auto: !!auto, actorId: actorId || leak.recipientId });
    } else if (action === 'blackmail') {
      let amount = 0;
      if (speaker && recipient) {
        amount = Math.min(5000, Math.max(0, Math.floor(speaker.cash)));
        speaker.cash -= amount;
        recipient.cash += amount;
      }
      if (recipient?.isHuman) {
        this._notice(recipient.id, amount > 0 ? `私下勒索成功：收到封口费 ¥${amount.toLocaleString()}` : '对方账上没钱，封口费为 ¥0', amount > 0 ? 'income' : 'muted');
      }
      if (speaker?.isHuman) {
        this._notice(speaker.id, `【暗群泄露】你被 ${recipient?.name || '神秘人'} 私下勒索，支付封口费 ¥${amount.toLocaleString()}`, 'warning');
      }
      this._log('leak_resolved', { leakId: leak.id, action: 'blackmail', auto: !!auto, actorId: actorId || leak.recipientId, amount });
    } else {
      this._log('leak_resolved', { leakId: leak.id, action: 'keep', auto: !!auto, actorId: actorId || leak.recipientId });
    }
    this.refreshRankings();
    return leak;
  }

  resolveLeak(playerId, leakId, action) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (!['expose', 'blackmail', 'keep'].includes(action)) throw new GameError('未知处理方式');
    const leak = s.leaks.find((l) => l.id === leakId);
    if (!leak || leak.recipientId !== playerId) throw new GameError('泄露情报不存在或不属于你');
    if (leak.resolved) throw new GameError('这条情报已经处理过了');
    this._resolveLeak(leak, action, { auto: false, actorId: playerId });
    return { leak: this._leakView(leak) };
  }

  // ───────────────────────── 帮派系统 ─────────────────────────

  _assertGangPhase() {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (!['opening', 'trading'].includes(s.phase)) throw new GameError('当前阶段无法进行帮派操作（开盘/交易期开放）');
  }

  _removeFromNonBossGang(player, reason = 'leave') {
    const s = this.state;
    if (!player.gangId) return null;
    const g = this._findGang(player.gangId);
    player.gangId = null;
    if (!g || g.isBoss) return null;
    g.members = g.members.filter((id) => id !== player.id);
    if (g.leaderId === player.id) {
      if (g.members.length) {
        g.leaderId = g.members[0];
      } else {
        player.cash += g.treasury;
        s.gangs = s.gangs.filter((x) => x.id !== g.id);
        this._log('gang_disband', { gangId: g.id, reason, refundTo: player.id, refund: g.treasury });
        return g;
      }
    }
    return g;
  }

  _createAllianceGang(founders, treasury, { leaderId, source = 'players' } = {}) {
    const s = this.state;
    const gang = {
      id: 'alliance',
      name: '合帮',
      leaderId: leaderId || founders[0].id,
      members: founders.map((p) => p.id),
      treasury,
      isBoss: false,
      isAlliance: true,
      color: '#06B6D4',
      createdAtRound: s.round,
      createdAt: this.now(),
    };
    s.gangs.push(gang);
    for (const p of founders) p.gangId = 'alliance';
    const leader = this._getPlayer(gang.leaderId);
    const lines = [
      `${this._names(founders.map((p) => p.id)).join('、')} 联名出资成立【合帮】，公账 ¥${treasury.toLocaleString()} 已就位`,
      '双雄商战开幕：合帮可在交易期用公账拉盘/砸盘；第 5 轮起可退帮、自立门户、挖角',
    ];
    if (founders.some((p) => p.isInsider)) lines.push('注意：合帮中有成员同时是掰帮帮内人——内鬼潜伏，小心背刺');
    this._highlight({
      kind: 'alliance',
      category: 'gang',
      tone: 'cyan',
      icon: 'flag',
      kicker: '帮派剧变 · 第二幕',
      title: '合帮成立！',
      subtitle: '全服唯一反抗帮派 · 掰帮 vs 合帮',
      lines,
      durationMs: 3000,
      markerLabel: '合帮成立 · 双雄商战开幕',
      markerDetail: `${this._names(founders.map((p) => p.id)).join('、')} 联名出资成立合帮（公账 ¥${treasury}，来源：${source}）`,
    });
    this._sys(`【合帮成立】${this._names(founders.map((p) => p.id)).join('、')} 联名出资，成立全服唯一反抗帮派【合帮】！`, {
      kind: 'news',
      tone: 'cyan',
      ticker: true,
      icon: 'flag',
    });
    this._bossFeed('合帮成立了？警惕合帮打金融牌，帮主保留先手砸盘的权利。责任全在合帮。');
    this._log('alliance_created', {
      gangId: 'alliance',
      founders: founders.map((p) => p.id),
      leaderId: gang.leaderId,
      treasury,
      source,
    });
    return gang;
  }

  createAlliance(playerId, partnerId = null) {
    const s = this.state;
    this._assertGangPhase();
    if (s.round < GAME.ALLIANCE_MIN_ROUND) throw new GameError('第 3 轮起才可成立合帮');
    if (this._findGang('alliance')) throw new GameError('合帮已存在——全服仅此一个反抗帮派，你可以选择加入');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    if (p.gangId) throw new GameError('你已在一个帮派中，无法发起合帮');
    let partner = null;
    if (partnerId) {
      partner = this._getPlayer(partnerId);
      if (!partner || partner.id === p.id) throw new GameError('请选择一位其他玩家作为联名伙伴');
      if (!partner.isBot) throw new GameError('联名伙伴仅支持 AI 玩家；真人玩家可在合帮成立后出资加入');
      if (partner.gangId) throw new GameError('该 AI 玩家已在其他帮派中');
      if (partner.cash < GAME.ALLIANCE_CONTRIBUTION) throw new GameError('联名伙伴现金不足 ¥10,000');
    } else if (s.players.some((x) => x.isBot && !x.gangId && x.cash >= GAME.ALLIANCE_CONTRIBUTION)) {
      throw new GameError('请选择一位 AI 玩家作为联名伙伴，各出资 ¥10,000');
    }
    const need = partner ? GAME.ALLIANCE_CONTRIBUTION : GAME.ALLIANCE_CONTRIBUTION * 2;
    if (p.cash < need) throw new GameError(`现金不足：联名创立合帮需出资 ¥${need.toLocaleString()}`);
    p.cash -= GAME.ALLIANCE_CONTRIBUTION;
    if (partner) partner.cash -= GAME.ALLIANCE_CONTRIBUTION;
    else p.cash -= GAME.ALLIANCE_CONTRIBUTION;
    const founders = partner ? [p, partner] : [p];
    const gang = this._createAllianceGang(founders, GAME.ALLIANCE_CONTRIBUTION * 2, { leaderId: p.id, source: 'players' });
    this.refreshRankings();
    return { gang: this._publicGangs().find((g) => g.id === gang.id), leader: true };
  }

  joinAlliance(playerId) {
    const s = this.state;
    this._assertGangPhase();
    if (s.round < GAME.ALLIANCE_MIN_ROUND) throw new GameError('第 3 轮起才可加入合帮');
    const gang = this._findGang('alliance');
    if (!gang) throw new GameError('合帮尚未成立，请先联名创立');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    if (gang.members.includes(p.id)) throw new GameError('你已经是合帮成员');
    if (p.cash < GAME.ALLIANCE_CONTRIBUTION) throw new GameError(`现金不足：加入合帮需出资 ¥${GAME.ALLIANCE_CONTRIBUTION.toLocaleString()}`);
    let leftName = null;
    if (p.gangId) {
      const old = this._findGang(p.gangId);
      leftName = old?.name || null;
      this._removeFromNonBossGang(p, 'join_alliance');
    }
    if (p.isInsider) {
      // 允许双面内鬼；仅在提示中说明
      this._notice(p.id, '你以合帮新成员身份加入，同时仍是本轮掰帮帮内人——双面间谍，小心行事。', 'warning');
    }
    p.cash -= GAME.ALLIANCE_CONTRIBUTION;
    gang.members.push(p.id);
    gang.treasury += GAME.ALLIANCE_CONTRIBUTION;
    p.gangId = 'alliance';
    this._sys(`【合帮】${p.name} 出资 ¥${GAME.ALLIANCE_CONTRIBUTION.toLocaleString()} 加入合帮${leftName ? `（退出${leftName}）` : ''}`, {
      kind: 'news',
      tone: 'cyan',
      ticker: true,
      icon: 'flag',
    });
    this._notice(p.id, `已加入合帮，公账 +¥${GAME.ALLIANCE_CONTRIBUTION.toLocaleString()}；第 5 轮起可退帮/自立门户`, 'cyan');
    this._log('alliance_join', { playerId: p.id, leftGang: leftName, contribution: GAME.ALLIANCE_CONTRIBUTION });
    this.refreshRankings();
    return { ok: true, gangId: 'alliance' };
  }

  leaveGang(playerId) {
    const s = this.state;
    this._assertGangPhase();
    if (s.round < 5) throw new GameError('第 5 轮起才允许叛变退帮');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    const wasInsider = p.isInsider;
    let oldGangName = null;
    if (p.gangId) {
      oldGangName = this._findGang(p.gangId)?.name || '帮派';
      this._removeFromNonBossGang(p, 'leave');
    }
    if (wasInsider) {
      p.isInsider = false;
      p.insiderTask = null;
      p.leftBoss = true;
      const bossGang = this._bossGang();
      if (bossGang) bossGang.members = bossGang.members.filter((id) => id !== p.id);
    }
    if (!oldGangName && !wasInsider) throw new GameError('你当前不在任何帮派中');
    const label = wasInsider ? `叛变退帮 · ${p.name} 离开掰帮` : `退出帮派 · ${p.name} 离开${oldGangName}`;
    this._addMarker('gang', label, {
      durationMs: 2400,
      detail: wasInsider ? `${p.name} 第 ${s.round} 轮叛变退出掰帮${oldGangName ? `，并退出${oldGangName}` : ''}` : `${p.name} 退出${oldGangName}`,
    });
    this._sys(`【帮派剧变】${wasInsider ? `【${p.name}】叛变退帮，宣布与掰帮一刀两断` : `【${p.name}】退出${oldGangName}`}${wasInsider && oldGangName ? '，同时离开合帮/原帮派' : ''}`, {
      kind: 'news',
      tone: 'purple',
      ticker: true,
      icon: 'flag',
    });
    if (wasInsider) this._bossFeed(`【${p.name}】叛变退帮？很好，帮主的小本本上又多了一页。接下来 8% 保护费一分不能少。`);
    this._notice(p.id, `你已${wasInsider ? '叛变退出掰帮' : `退出${oldGangName}`}${wasInsider ? '，此后不再享有免保护费与分成，帮主也不会再选你当帮内人' : ''}`, 'warning');
    this._log('gang_leave', { playerId: p.id, wasInsider, oldGangName, round: s.round });
    this.refreshRankings();
    return { ok: true };
  }

  createGang(playerId) {
    const s = this.state;
    this._assertGangPhase();
    if (s.round < 5) throw new GameError('第 5 轮起才可自立门户');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    if (p.cash < GAME.GANG_CREATE_COST) throw new GameError(`现金不足：自立门户需 ¥${GAME.GANG_CREATE_COST.toLocaleString()}`);
    let oldGangName = null;
    if (p.gangId) {
      oldGangName = this._findGang(p.gangId)?.name || '原帮派';
      this._removeFromNonBossGang(p, 'create_own');
    }
    const wasInsider = p.isInsider;
    if (wasInsider) {
      p.isInsider = false;
      p.insiderTask = null;
      p.leftBoss = true;
      const bossGang = this._bossGang();
      if (bossGang) bossGang.members = bossGang.members.filter((id) => id !== p.id);
    }
    p.cash -= GAME.GANG_CREATE_COST;
    const used = new Set(s.gangs.map((g) => g.name));
    let name = `${p.name}的涨停帮`;
    let idx = 2;
    while (used.has(name)) name = `${p.name}的涨停帮${idx++}`;
    const palette = ['#F97316', '#0EA5E9', '#A855F7', '#14B8A6', '#EAB308', '#EC4899', '#22C55E'];
    const gang = {
      id: this._uid('gang'),
      name,
      leaderId: p.id,
      members: [p.id],
      treasury: GAME.GANG_CREATE_COST,
      isBoss: false,
      isAlliance: false,
      color: palette[s.gangs.length % palette.length],
      createdAtRound: s.round,
      createdAt: this.now(),
    };
    s.gangs.push(gang);
    p.gangId = gang.id;
    const lines = [`${p.name} 出资 ¥${GAME.GANG_CREATE_COST.toLocaleString()} 自立门户，创立【${name}】`, '一人一帮也能狙击；可邀请/挖角 AI 玩家入帮，也可用公账拉盘/砸盘'];
    if (wasInsider) lines.push('同时宣布叛变退出掰帮，此后不再享有免保护费与分成');
    if (oldGangName) lines.push(`已退出原帮派【${oldGangName}】`);
    this._highlight({
      kind: 'gang-create',
      category: 'gang',
      tone: 'purple',
      icon: 'flag',
      kicker: '第三幕 · 诸侯混战',
      title: '自立门户！',
      subtitle: `【${name}】正式开张`,
      lines,
      durationMs: 2600,
      markerLabel: `自立门户 · ${p.name} 创立【${name}】`,
      markerDetail: lines.join('；'),
    });
    this._sys(`【帮派剧变】${p.name} 自立门户，创立【${name}】${wasInsider ? '，并叛变退出掰帮' : ''}${oldGangName ? `（退出${oldGangName}）` : ''}`, {
      kind: 'news',
      tone: 'purple',
      ticker: true,
      icon: 'flag',
    });
    if (wasInsider) this._bossFeed(`【${p.name}】自立门户还顺手叛变？行，帮主记下了。8% 保护费照收。`);
    this._notice(p.id, `【${name}】已成立，公账 ¥${GAME.GANG_CREATE_COST.toLocaleString()}；可在帮派面板邀请 AI 玩家或操作公账`, 'cyan');
    this._log('gang_create', { gangId: gang.id, leaderId: p.id, oldGangName, wasInsider, cost: GAME.GANG_CREATE_COST });
    this.refreshRankings();
    return { gangId: gang.id, name };
  }

  joinGang(playerId, gangId) {
    const s = this.state;
    this._assertGangPhase();
    if (s.round < 5) throw new GameError('第 5 轮起才可自由加入玩家帮派');
    const p = this._getPlayer(playerId);
    const gang = this._findGang(gangId);
    if (!p) throw new GameError('玩家不存在');
    if (!gang || gang.isBoss) throw new GameError('该帮派不存在或不可加入');
    if (gang.isAlliance) throw new GameError('加入合帮请使用“出资加入”，需 ¥10,000');
    if (gang.members.includes(p.id)) throw new GameError('你已经在这个帮派里了');
    if (p.gangId) this._removeFromNonBossGang(p, 'join_other');
    gang.members.push(p.id);
    p.gangId = gang.id;
    this._sys(`【帮派】${p.name} 加入【${gang.name}】`, { kind: 'news', tone: 'purple', ticker: false });
    this._notice(p.id, `已加入【${gang.name}】，公账 ¥${gang.treasury.toLocaleString()}`, 'cyan');
    this._log('gang_join', { playerId: p.id, gangId: gang.id });
    this.refreshRankings();
    return { ok: true, gangId: gang.id };
  }

  inviteToGang(playerId, targetId) {
    const s = this.state;
    this._assertGangPhase();
    const actor = this._getPlayer(playerId);
    const target = this._getPlayer(targetId);
    if (!actor || !target) throw new GameError('玩家不存在');
    if (target.id === actor.id) throw new GameError('不能邀请自己');
    if (!target.isBot) throw new GameError('仅支持邀请/挖角 AI 玩家；真人玩家请让 TA 在帮派面板自行加入');
    const gang = actor.gangId ? this._findGang(actor.gangId) : null;
    if (!gang || gang.isBoss) throw new GameError('你需要先加入或创立一个帮派（合帮或玩家帮派）');
    if (gang.leaderId !== actor.id) throw new GameError('只有帮主可以邀请/挖角玩家');
    if (gang.isAlliance && s.round < 3) throw new GameError('合帮尚未到开放轮次');
    if (!gang.isAlliance && s.round < 5) throw new GameError('第 5 轮起才可挖角/自立门户');
    if (gang.members.includes(target.id)) throw new GameError('对方已经在你帮里了');
    let oldGangName = null;
    if (target.isInsider) {
      // 保留帮内人身份：双面间谍
    }
    if (target.gangId) {
      oldGangName = this._findGang(target.gangId)?.name || '原帮派';
      this._removeFromNonBossGang(target, 'poached');
    }
    gang.members.push(target.id);
    target.gangId = gang.id;
    this._addMarker('gang', `挖角成功 · ${actor.name} 挖来 ${target.name}`, {
      durationMs: 2400,
      detail: `${target.name} ${oldGangName ? `离开${oldGangName}，` : ''}加入【${gang.name}】（帮主：${actor.name}）${target.isInsider ? '，同时仍是掰帮帮内人（双面间谍）' : ''}`,
    });
    this._sys(`【挖角】${actor.name} 成功挖来 ${target.name}${oldGangName ? `（原属${oldGangName}）` : ''}，加入【${gang.name}】`, {
      kind: 'news',
      tone: 'purple',
      ticker: true,
      icon: 'flag',
    });
    if (oldGangName === '合帮') this._bossFeed(`合帮的人被挖了？帮主就爱看这种戏。`);
    this._notice(actor.id, `挖角成功：${target.name} 加入【${gang.name}】`, 'cyan');
    this._notice(target.id, `你被 ${actor.name} 挖到了【${gang.name}】${oldGangName ? `，离开${oldGangName}` : ''}`, 'cyan');
    this._log('gang_invite', { actorId: actor.id, targetId: target.id, gangId: gang.id, oldGangName });
    this.refreshRankings();
    return { ok: true };
  }

  donateGang(playerId, amount) {
    const s = this.state;
    this._assertGangPhase();
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    if (!['opening', 'trading'].includes(s.phase)) throw new GameError('当前阶段无法注资');
    const gang = p.gangId ? this._findGang(p.gangId) : null;
    if (!gang || gang.isBoss) throw new GameError('你不在可注资的帮派中');
    const amt = Number(amount);
    if (![5000, 10000, 20000].includes(amt)) throw new GameError('注资金额仅支持 ¥5,000 / ¥10,000 / ¥20,000');
    if (p.cash < amt) throw new GameError('现金不足');
    p.cash -= amt;
    gang.treasury += amt;
    this._notice(p.id, `向【${gang.name}】公账注资 ¥${amt.toLocaleString()}，当前公账 ¥${Math.round(gang.treasury).toLocaleString()}`, 'cyan');
    this._sys(`【${gang.name}】${p.name} 向公账注资 ¥${amt.toLocaleString()}`, { kind: 'trade', tone: 'cyan', ticker: false });
    this._log('gang_donate', { playerId: p.id, gangId: gang.id, amount: amt });
    this.refreshRankings();
    return { ok: true, treasury: round2(gang.treasury) };
  }

  gangOp(playerId, payload = {}) {
    const s = this.state;
    if (s.status !== 'playing') throw new GameError('对局已结束');
    if (s.phase !== 'trading') throw new GameError('帮派公账拉盘/砸盘只能在集中交易阶段进行');
    const p = this._getPlayer(playerId);
    if (!p) throw new GameError('玩家不存在');
    const gang = p.gangId ? this._findGang(p.gangId) : null;
    if (!gang || gang.isBoss) throw new GameError('你不在可操作的帮派中');
    if (gang.leaderId !== p.id) throw new GameError('只有帮主可以操作公账拉盘/砸盘');
    const { mode, stockId } = payload;
    if (!['pump', 'dump'].includes(mode)) throw new GameError('未知操作方式');
    const stock = this._getStock(stockId);
    if (!stock || !stock.listed || stock.delisted) throw new GameError('请选择一家未退市的上市公司');
    if (stock.special === 'cnpc') throw new GameError('中国石油价格由阴跌诅咒主导，公账资金无法操盘');
    const amt = Number(payload.amount);
    if (![5000, 10000, 20000].includes(amt)) throw new GameError('操作金额仅支持 ¥5,000 / ¥10,000 / ¥20,000');
    if (gang.treasury < amt) throw new GameError(`公账余额不足：当前 ¥${Math.floor(gang.treasury).toLocaleString()}`);
    const rate = (amt / GAME.GANG_OPS_AMOUNT) * 0.06;
    gang.treasury -= amt;
    this._applyPrice(stock, mode === 'pump' ? 1 + rate : 1 - rate);
    const text = `【${gang.name}公账】${mode === 'pump' ? '拉盘' : '砸盘'}【${stock.name}】，投入 ¥${amt.toLocaleString()}，股价 ${mode === 'pump' ? '+' : '-'}${(rate * 100).toFixed(0)}%`;
    this._sys(text, { kind: 'market', tone: gang.isAlliance ? 'cyan' : 'purple', ticker: true, icon: mode === 'pump' ? 'pump' : 'dump' });
    this._notice(p.id, `${text}；公账余额 ¥${Math.floor(gang.treasury).toLocaleString()}`, 'cyan');
    this._log('gang_op', { gangId: gang.id, playerId: p.id, mode, stockId: stock.id, amount: amt, rate: round2(rate), round: s.round });
    this.refreshRankings();
    return { ok: true, price: stock.price, treasury: round2(gang.treasury) };
  }

  // ───────────────────────── 定时任务 ─────────────────────────

  tick(now = this.now()) {
    let changed = false;
    // 超时未处理的落格决策，自动放弃
    for (const d of this.state.decisions) {
      if (d.status === 'pending' && d.expiresAt <= now) {
        this._expireDecision(d, now);
        changed = true;
      }
    }
    // 群聊中 AI 的自动回复
    const due = this._botReplyQueue.filter((q) => q.at <= now);
    if (due.length) {
      this._botReplyQueue = this._botReplyQueue.filter((q) => q.at > now);
      for (const q of due) {
        const g = this._findGroup(q.groupId);
        if (g) {
          const res = this._botGroupReply(g, q.reason);
          if (res) changed = true;
        }
      }
    }
    if (changed) this.refreshRankings();
    return changed;
  }
}

const GROUP_LINES_FALLBACK = [
  '别让帮主知道我们在群里说话。',
  '我怀疑群里有内鬼，但我不说是谁。',
  '这波消息先别外传，等收盘再看。',
  '说好的联合行动，谁先卖谁是内鬼。',
  '收盘前记得跑，天台的风有点大。',
  '别问，问就是稳中向好（指方向向下）。',
];

Object.assign(GameEngine.prototype, closingMethods);

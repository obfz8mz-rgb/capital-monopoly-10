// 场外量化基金策略库
// -----------------------------------------------------------------------------
// 本模块导出 30 个相互独立的「场外量化基金」交易策略，供引擎在量化 tick 中调用
// strategy.act(ctx)。所有策略只读取 ctx 提供的公开行情与自身持仓，不访问任何
// 未来数据；不依赖随机数或全局可变状态，因而是确定性的、可按基金/对局复现的。
//
// 跨 tick 的记忆（例如持仓成本、网格锚点、事件持有期）统一写入
// ctx.state.memory.__quantStrategies[strategyId]，按策略 id 隔离；若引擎未提供
// ctx.state，策略会退化为无状态行为（部分依赖事件识别的策略此时不交易）。
//
// 交易约定：
// - 所有委托数量均为 100 股的正整数倍；下单前读取 ctx.portfolio() 校验现金/持仓。
// - 单笔买入默认不超过策略给定预算、NAV 的一定比例、股票流动性的 2.5% 与 3000 股，
//   并预留现金缓冲，避免出现负现金。
// - 融券卖出按 NAV 总敞口与现金保证金缓冲设上限；回补前检查空头余额与现金。
// - 「融券做空」组四个策略只调用 ctx.short / ctx.cover，绝不主动做多。
// -----------------------------------------------------------------------------

const LOT = 100;

// ---------------------------------------------------------------------------
// 基础数值与序列工具
// ---------------------------------------------------------------------------

function num(v, fallback = 0) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function avg(arr) {
  if (!Array.isArray(arr) || !arr.length) return 0;
  let s = 0;
  for (const x of arr) s += x;
  return s / arr.length;
}

// 总体标准差（价格序列或收益率序列）
function std(arr) {
  if (!Array.isArray(arr) || arr.length < 2) return 0;
  const m = avg(arr);
  let s = 0;
  for (const x of arr) {
    const d = x - m;
    s += d * d;
  }
  return Math.sqrt(s / arr.length);
}

function lotFloor(qty) {
  const n = num(qty);
  return n < LOT ? 0 : Math.floor(n / LOT) * LOT;
}

function maxOf(arr) {
  let m = -Infinity;
  for (const x of arr) if (x > m) m = x;
  return m === -Infinity ? 0 : m;
}

function minOf(arr) {
  let m = Infinity;
  for (const x of arr) if (x < m) m = x;
  return m === Infinity ? 0 : m;
}

function cmpId(a, b) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  return x < y ? -1 : x > y ? 1 : 0;
}

// 取公开行情中的价格序列（最新价在最后）。history 通常约 30 个 tick，
// closes 可能更短；两者都只含公开历史，取较长者并确保末尾对齐当前价。
function seriesOf(stock) {
  if (!stock || typeof stock !== 'object') return [];
  const hist = Array.isArray(stock.history) ? stock.history : [];
  const cls = Array.isArray(stock.closes) ? stock.closes : [];
  const src = cls.length > hist.length ? cls : hist;
  const out = [];
  for (const x of src) {
    const v = num(x, NaN);
    if (Number.isFinite(v) && v > 0) out.push(v);
  }
  const price = num(stock.price, NaN);
  if (Number.isFinite(price) && price > 0) {
    if (!out.length || Math.abs(out[out.length - 1] - price) > price * 1e-6) out.push(price);
  }
  return out.length > 40 ? out.slice(-40) : out;
}

function smaTail(prices, n) {
  if (!Array.isArray(prices) || prices.length < n || n <= 0) return null;
  return avg(prices.slice(-n));
}

function momentumOf(stock) {
  const m = num(stock && stock.momentum, NaN);
  if (Number.isFinite(m)) return m;
  const p = seriesOf(stock);
  if (p.length < 2) return 0;
  return p[p.length - 1] / p[Math.max(0, p.length - 6)] - 1;
}

function ret1Of(stock) {
  const r = num(stock && stock.ret1, NaN);
  if (Number.isFinite(r)) return r;
  const p = seriesOf(stock);
  return p.length >= 2 ? p[p.length - 1] / p[p.length - 2] - 1 : 0;
}

function retRoundOf(stock) {
  const r = num(stock && stock.retRound, NaN);
  if (Number.isFinite(r)) return r;
  const price = num(stock && stock.price);
  const start = num(stock && stock.roundStartPrice);
  if (price > 0 && start > 0) return price / start - 1;
  return 0;
}

function realizedVol(prices, n = 12) {
  if (!Array.isArray(prices) || prices.length < 4) return null;
  const rets = [];
  const start = Math.max(1, prices.length - n);
  for (let i = start; i < prices.length; i++) {
    const r = prices[i] / prices[i - 1] - 1;
    if (Number.isFinite(r)) rets.push(r);
  }
  if (rets.length < 3) return null;
  return std(rets);
}

// 波动率（以小数表示的近期波动幅度）。优先采用行情自带字段，否则用历史收益估计。
function volOf(stock) {
  const v = num(stock && stock.volatility, NaN);
  if (Number.isFinite(v) && v > 0) return Math.max(v, 0.002);
  const rv = realizedVol(seriesOf(stock), 12);
  return Math.max(rv != null ? rv : 0.015, 0.002);
}

// 买卖盘力量对比，范围 [-1, 1]：>0 买盘占优，<0 卖盘占优。
function flowRatioOf(stock) {
  if (!stock) return 0;
  const b = num(stock.buyVolume);
  const s = num(stock.sellVolume);
  if (b + s > 0) return clamp((b - s) / (b + s), -1, 1);
  const nf = num(stock.netFlow);
  if (nf !== 0) {
    const liqShares = Math.max(1, num(stock.liquidity) / Math.max(0.01, num(stock.price, 1)));
    return clamp(nf / Math.max(Math.abs(nf), liqShares * 0.1), -1, 1);
  }
  return 0;
}

function totalVolumeOf(stock) {
  return Math.max(0, num(stock && stock.buyVolume) + num(stock && stock.sellVolume));
}

// Wilder RSI，period 默认 7：短周期对超买超卖更敏感，适合单轮约 240 tick 的节奏。
function rsiOf(prices, period = 7) {
  if (!Array.isArray(prices) || prices.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = prices[i] - prices[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < prices.length; i++) {
    const d = prices[i] - prices[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss <= 1e-12) return gain <= 1e-12 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

// 布林带 / 价格 z-score：返回中轨、标准差、上下轨与当前位置 z 值（价格偏离中轨多少个 σ）。
function bollOf(prices, n = 20) {
  if (!Array.isArray(prices) || prices.length < 6) return null;
  const tail = prices.slice(-n);
  const mid = avg(tail);
  const sd = std(tail);
  if (!(sd > 1e-9) || !(mid > 0)) return null;
  const last = tail[tail.length - 1];
  return {
    z: (last - mid) / sd,
    mid,
    sd,
    last,
    upper: mid + 2 * sd,
    lower: mid - 2 * sd,
  };
}

// 近端 VWAP 代理：用最近若干 tick 的均价近似成交量加权基准（行情只提供当前 tick 的量）。
function vwapProxy(prices, n = 10) {
  if (!Array.isArray(prices) || !prices.length) return 0;
  return avg(prices.slice(-Math.min(n, prices.length)));
}

// 加权平均成本更新：加仓时合并新旧持仓成本
function mergeCost(st, oldShares, fillPrice, addShares) {
  const total = Math.max(0, oldShares) + Math.max(0, addShares);
  if (total <= 0) return fillPrice;
  if (!st || !(num(st.entry) > 0)) return fillPrice;
  return (st.entry * Math.max(0, oldShares) + fillPrice * addShares) / total;
}

// ---------------------------------------------------------------------------
// 每基金状态：统一存放在 ctx.state.memory.__quantStrategies 下，按策略 id 隔离
// ---------------------------------------------------------------------------

function stateOf(ctx, id) {
  try {
    const s = ctx && ctx.state;
    if (!s || typeof s !== 'object') return null;
    if (!s.memory || typeof s.memory !== 'object') s.memory = {};
    const box = s.memory.__quantStrategies || (s.memory.__quantStrategies = {});
    if (!box[id] || typeof box[id] !== 'object') box[id] = {};
    return box[id];
  } catch {
    return null;
  }
}

function tickMem(mem) {
  if (!mem) return 0;
  mem.tick = num(mem.tick) + 1;
  return mem.tick;
}

// ---------------------------------------------------------------------------
// 行情/持仓读取与委托封装
// ---------------------------------------------------------------------------

function stocksOf(ctx) {
  let raw = [];
  try {
    raw = ctx.stocks();
  } catch {
    raw = [];
  }
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object' || s.id == null) continue;
    if (s.listed === false || s.delisted === true) continue;
    if (!(num(s.price) > 0)) continue;
    out.push(s);
  }
  return out;
}

function getBook(ctx) {
  let raw = null;
  try {
    raw = ctx.portfolio();
  } catch {
    raw = null;
  }
  const p = raw && typeof raw === 'object' ? raw : {};
  const holdings = p.holdings && typeof p.holdings === 'object' ? p.holdings : {};
  const shorts = p.shorts && typeof p.shorts === 'object' ? p.shorts : {};
  const cash = Math.max(0, num(p.cash));
  let nav = num(p.nav);
  if (!(nav > 0)) nav = cash;
  return { cash, nav, holdings, shorts, round: p.round };
}

// holdings/shorts 可能是“股数”或 { shares } 对象，这里做兼容读取
function sharesOf(book, bucket, id) {
  const src = bucket === 'shorts' ? book.shorts : book.holdings;
  const raw = src ? src[id] : 0;
  const n = raw && typeof raw === 'object' ? num(raw.shares) : num(raw);
  return Math.max(0, Math.floor(n));
}

function callTrade(fn) {
  try {
    const r = fn();
    return r && typeof r === 'object' ? r : null;
  } catch {
    return null;
  }
}

// 买入：budget 为计划名义金额（元）。返回 {ok:true, qty} 或 null。
function buyValue(ctx, stock, budget, opts = {}) {
  const book = getBook(ctx);
  const price = num(stock.price);
  if (!(price > 0) || book.nav <= 0) return null;
  const navFrac = opts.navFrac ?? 0.10;
  const liqFrac = opts.liqFrac ?? 0.025;
  const maxShares = opts.maxShares ?? 3000;
  let cap = Math.max(0, num(budget));
  cap = Math.min(cap, book.nav * navFrac);
  const liq = num(stock.liquidity);
  if (liq > 0) cap = Math.min(cap, liq * liqFrac);
  // 预留约 1.5% NAV 的现金缓冲（手续费/滑点），并留 1.5% 现金余量防止负现金
  const cashAvail = Math.max(0, book.cash - book.nav * 0.015);
  cap = Math.min(cap, cashAvail * 0.985);
  let qty = lotFloor(cap / price);
  qty = Math.min(qty, lotFloor(maxShares));
  if (qty < LOT) return null;
  const res = callTrade(() => ctx.buy(stock.id, qty));
  if (!res || !res.ok) return null;
  return { ...res, qty: num(res.qty) > 0 ? num(res.qty) : qty };
}

// 卖出：仅能卖出多头持仓。qty 为目标股数，会按实际持仓与整手向下取整。
function sellShares(ctx, stock, qty) {
  const book = getBook(ctx);
  const price = num(stock.price);
  if (!(price > 0)) return null;
  const held = sharesOf(book, 'holdings', stock.id);
  if (held < LOT) return null;
  const n = Math.min(lotFloor(qty), lotFloor(held));
  if (n < LOT) return null;
  const res = callTrade(() => ctx.sell(stock.id, n));
  if (!res || !res.ok) return null;
  return { ...res, qty: num(res.qty) > 0 ? num(res.qty) : n };
}

function sellAll(ctx, stock) {
  const held = sharesOf(getBook(ctx), 'holdings', stock.id);
  if (held < LOT) return null;
  return sellShares(ctx, stock, held);
}

// 当前融券总市值（按最新公开价估算），用于总敞口上限检查
function shortGrossOf(ctx, book) {
  let list = [];
  try {
    list = ctx.stocks() || [];
  } catch {
    list = [];
  }
  const pm = {};
  for (const s of list) if (s && s.id != null) pm[s.id] = num(s.price);
  let gross = 0;
  for (const sid of Object.keys(book.shorts)) {
    gross += sharesOf(book, 'shorts', sid) * (pm[sid] || 0);
  }
  return gross;
}

// 融券开空/加空：受单笔预算、NAV 比例、流动性、现金保证金缓冲与总敞口上限约束。
function shortValue(ctx, stock, budget, opts = {}) {
  const book = getBook(ctx);
  const price = num(stock.price);
  if (!(price > 0) || book.nav <= 0) return null;
  const navFrac = opts.navFrac ?? 0.08;
  const liqFrac = opts.liqFrac ?? 0.025;
  const maxGrossFrac = opts.maxGrossFrac ?? 0.30;
  const cashFrac = opts.cashFrac ?? 0.35;
  const maxShares = opts.maxShares ?? 3000;
  let cap = Math.max(0, num(budget));
  cap = Math.min(cap, book.nav * navFrac);
  const liq = num(stock.liquidity);
  if (liq > 0) cap = Math.min(cap, liq * liqFrac);
  // 现金缓冲：若引擎要求保证金/冻结现金，逐笔保守留足；不会透支现金
  const cashAvail = Math.max(0, book.cash - book.nav * 0.015);
  cap = Math.min(cap, cashAvail * cashFrac);
  const gross = shortGrossOf(ctx, book);
  cap = Math.min(cap, Math.max(0, book.nav * maxGrossFrac - gross));
  let qty = lotFloor(cap / price);
  qty = Math.min(qty, lotFloor(maxShares));
  if (qty < LOT) return null;
  const res = callTrade(() => ctx.short(stock.id, qty));
  if (!res || !res.ok) return null;
  return { ...res, qty: num(res.qty) > 0 ? num(res.qty) : qty };
}

// 回补：按空头余额与可用现金约束数量；返回实际回补股数。
function coverShares(ctx, stock, qty) {
  const book = getBook(ctx);
  const price = num(stock.price);
  if (!(price > 0)) return null;
  const heldShort = sharesOf(book, 'shorts', stock.id);
  if (heldShort < LOT) return null;
  const want = Math.min(lotFloor(qty), lotFloor(heldShort));
  // 回补是买入平仓，需要现金；保留 0.5% NAV 缓冲，现金不足时按可负担手数缩减
  const cashCap = lotFloor(Math.max(0, book.cash - book.nav * 0.005) / price);
  const n = Math.min(want, cashCap);
  if (n < LOT) return null;
  const res = callTrade(() => ctx.cover(stock.id, n));
  if (!res || !res.ok) return null;
  return { ...res, qty: num(res.qty) > 0 ? num(res.qty) : n };
}

function coverAll(ctx, stock) {
  const heldShort = sharesOf(getBook(ctx), 'shorts', stock.id);
  if (heldShort < LOT) return null;
  return coverShares(ctx, stock, heldShort);
}

// ===========================================================================
// 一、趋势动量（5）
// ===========================================================================

// 1. 均线趋势：5 tick 快线与 20 tick 慢线金叉/多头排列时建仓，死叉或跌破慢线离场。
//    经典双均线趋势跟踪，目标合计约 30% NAV（最多同时持有 2 只、每只目标 15%）。
function actTrendMa(ctx) {
  const stocks = stocksOf(ctx);
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'trend_ma');
  const tick = tickMem(mem);
  const actions = [];
  const book = getBook(ctx);

  // 离场：快线下穿慢线，或价格明显跌破 20 tick 慢线（趋势破坏）
  for (const s of stocks) {
    const held = sharesOf(book, 'holdings', s.id);
    if (held < LOT) continue;
    const p = seriesOf(s);
    if (p.length < 20) continue;
    const fast = smaTail(p, 5);
    const slow = smaTail(p, 20);
    if (fast == null || slow == null) continue;
    if (fast < slow * 0.996 || num(s.price) < slow * 0.975) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 入场：快线在慢线上方且继续上行、慢线走平或向上；按趋势强度排序选前 2
  const picks = [];
  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const p = seriesOf(s);
    if (p.length < 21) continue;
    const fast = smaTail(p, 5);
    const slow = smaTail(p, 20);
    const prevFast = avg(p.slice(-6, -1));
    const prevSlow = avg(p.slice(-21, -1));
    if (fast > slow * 1.004 && fast > prevFast && slow >= prevSlow * 0.999) {
      picks.push({ s, score: (fast / slow - 1) + 0.4 * momentumOf(s) });
    }
  }
  picks.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));

  let slots = 0;
  for (const { s } of picks) {
    if (slots >= 2) break;
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 3) continue;
    const b = getBook(ctx);
    const held = sharesOf(b, 'holdings', s.id);
    const heldVal = held * num(s.price);
    const target = b.nav * 0.15;
    if (heldVal >= target * 0.9) {
      slots++;
      continue;
    }
    const add = Math.min(target - heldVal, b.nav * 0.08);
    const r = buyValue(ctx, s, add, { navFrac: 0.08, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        const fill = num(r.price) > 0 ? num(r.price) : num(s.price);
        mem.pos[s.id] = { entry: mergeCost(mem.pos[s.id], held, fill, r.qty), tick };
      }
    }
    slots++;
  }
  return actions;
}

// 2. 通道突破：价格升破前 15 tick 最高价（唐奇安上轨）且买盘配合时追突破；
//    跌破前 8 tick 低点、移动止盈或硬止损时离场，单票目标 16% NAV。
function actChannelBreakout(ctx) {
  const stocks = stocksOf(ctx);
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'channel_breakout');
  const tick = tickMem(mem);
  const actions = [];
  const book = getBook(ctx);

  // 已有持仓管理
  for (const s of stocks) {
    const held = sharesOf(book, 'holdings', s.id);
    if (held < LOT) continue;
    const p = seriesOf(s);
    if (p.length < 10) continue;
    const price = num(s.price);
    const prev = p.slice(0, -1);
    const low8 = minOf(prev.slice(-8));
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    if (mem && mem.peak) mem.peak[s.id] = Math.max(num(mem.peak[s.id], price), price);
    const peak = mem && mem.peak ? num(mem.peak[s.id], price) : price;
    let exit = price < low8 * 0.998; // 跌破 8 tick 通道下沿
    let reason = exit ? 'channel' : '';
    if (!exit && st) {
      if (price <= st.entry * 0.955) {
        exit = true;
        reason = 'stop';
      }
      // 有浮盈后启用移动止盈：自峰值回撤超过 max(2.5%, 1.6×波动) 即落袋
      if (!exit && peak > st.entry * 1.025) {
        const trail = Math.max(st.entry * 1.015, peak * (1 - Math.max(0.025, 1.6 * volOf(s))));
        if (price < trail) {
          exit = true;
          reason = 'trail';
        }
      }
    }
    if (exit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          if (mem.peak) delete mem.peak[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
          if (reason) mem.lastExitReason = { id: s.id, reason, tick };
        }
      }
    }
  }

  // 突破入场：最新价创前 15 tick 新高（严格突破），资金流/动量不过分背离
  const picks = [];
  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const p = seriesOf(s);
    if (p.length < 13) continue;
    const price = num(s.price);
    const prev = p.slice(0, -1);
    const hi = maxOf(prev.slice(-15));
    const flow = flowRatioOf(s);
    const mom = momentumOf(s);
    const flowOk = flow > -0.08 || mom > 0.012;
    if (!(price > hi * 1.001 && flowOk)) continue;
    const b = getBook(ctx);
    const heldVal = sharesOf(b, 'holdings', s.id) * price;
    const target = b.nav * 0.16;
    if (heldVal >= target * 0.9) continue;
    picks.push({ s, strength: price / hi - 1 + 0.25 * Math.max(0, mom) });
  }
  picks.sort((a, b) => b.strength - a.strength || cmpId(a.s.id, b.s.id));

  let n = 0;
  for (const { s } of picks) {
    if (n >= 2) break;
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 3) continue;
    const b = getBook(ctx);
    const heldBefore = sharesOf(b, 'holdings', s.id);
    const heldVal = heldBefore * num(s.price);
    const target = b.nav * 0.16;
    if (heldVal >= target * 0.9) continue;
    const add = Math.min(target - heldVal, b.nav * 0.08);
    const r = buyValue(ctx, s, add, { navFrac: 0.08, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        mem.peak = mem.peak || {};
        const fill = num(r.price) > 0 ? num(r.price) : num(s.price);
        mem.pos[s.id] = { entry: mergeCost(mem.pos[s.id], heldBefore, fill, r.qty), tick };
        mem.peak[s.id] = Math.max(num(mem.peak[s.id], num(s.price)), num(s.price));
      }
      n++;
    }
  }
  return actions;
}

// 3. 横截面动量轮动：每 3 tick 比较全部股票的“近期动量 + 本轮涨幅 + 资金流”得分，
//    持有前 2 名（每只目标 15% NAV），跌出前 3 或得分转负即调出。
function actCrossSectionMomentum(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (stocks.length < 2) return [];
  const mem = stateOf(ctx, 'cross_section_momentum');
  const tick = tickMem(mem);
  const actions = [];

  // 横截面打分：短期动量为王，叠加本轮涨幅与资金流确认
  const scored = stocks.map((s) => {
    const mom = momentumOf(s);
    const rr = retRoundOf(s);
    const flow = flowRatioOf(s);
    return { s, mom, rr, flow, score: mom + 0.35 * rr + 0.004 * flow };
  });
  scored.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));

  // 调仓节奏：首次调用、每隔 3 tick 调仓一次，避免无谓换手
  const canRebalance = !mem || !mem.lastRebalance || tick - num(mem.lastRebalance, 0) >= 3;
  if (!canRebalance) return actions;
  if (mem) mem.lastRebalance = tick;

  const book = getBook(ctx);
  const keep = new Set(scored.slice(0, 3).filter((x) => x.score > 0.002).map((x) => x.s.id));
  // 卖出：不再处于动量前列（或动量转负）的持仓全部调出
  for (const s of stocks) {
    const held = sharesOf(book, 'holdings', s.id);
    if (held < LOT) continue;
    if (!keep.has(s.id)) {
      const r = sellAll(ctx, s);
      if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
    }
  }

  // 买入：动量得分为正的前 2 名，等权目标 15% NAV
  const top = scored.filter((x) => x.score > 0.008).slice(0, 2);
  for (const { s } of top) {
    const b = getBook(ctx);
    const heldVal = sharesOf(b, 'holdings', s.id) * num(s.price);
    const target = b.nav * 0.15;
    if (heldVal >= target * 0.9) continue;
    const add = Math.min(target - heldVal, b.nav * 0.075);
    const r = buyValue(ctx, s, add, { navFrac: 0.075, liqFrac: 0.025, maxShares: 3000 });
    if (r) actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
  }
  return actions;
}

// 4. 趋势加速：比较最近 3 tick 涨幅与前一个 3 tick 涨幅，二阶动量（加速度）转正且
//    价格站上 5 tick 均线时入场；加速度转负、跌破均线或触发跟踪止损时离场。
function actTrendAcceleration(ctx) {
  const stocks = stocksOf(ctx);
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'trend_acceleration');
  const tick = tickMem(mem);
  const actions = [];
  const book = getBook(ctx);

  // 持仓管理：加速度衰竭 / 跌破 5 tick 均线 / 峰值回撤止损
  for (const s of stocks) {
    const held = sharesOf(book, 'holdings', s.id);
    if (held < LOT) continue;
    const p = seriesOf(s);
    if (p.length < 8) continue;
    const n = p.length;
    const price = num(s.price);
    const ma5 = avg(p.slice(-5));
    const r3 = p[n - 1] / p[n - 4] - 1;
    const r3prev = p[n - 4] / p[n - 7] - 1;
    const accel = r3 - r3prev;
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    if (mem && mem.peak) mem.peak[s.id] = Math.max(num(mem.peak[s.id], price), price);
    const peak = mem && mem.peak ? num(mem.peak[s.id], price) : price;
    const trail = Math.max(st ? st.entry * 0.94 : 0, peak * 0.965);
    if (accel < -0.004 || price < ma5 * 0.985 || price < trail) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          if (mem.peak) delete mem.peak[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 入场：3 tick 动量明显加速，且价格在 5 tick 均线上方（趋势向上）
  const picks = [];
  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const p = seriesOf(s);
    if (p.length < 9) continue;
    const n = p.length;
    const price = num(s.price);
    const ma5 = avg(p.slice(-5));
    const r3 = p[n - 1] / p[n - 4] - 1;
    const r3prev = p[n - 4] / p[n - 7] - 1;
    const accel = r3 - r3prev;
    const vol = volOf(s);
    const need = clamp(0.3 * vol, 0.004, 0.012);
    if (!(price > ma5 && r3 > 0.004 && accel > need)) continue;
    const b = getBook(ctx);
    const heldVal = sharesOf(b, 'holdings', s.id) * price;
    const target = b.nav * 0.16;
    if (heldVal >= target * 0.9) continue;
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    // 已持仓时只在浮盈状态下顺势加仓，避免亏损摊平
    if (st && price <= st.entry * 1.005) continue;
    picks.push({ s, accel, target });
  }
  picks.sort((a, b) => b.accel - a.accel || cmpId(a.s.id, b.s.id));

  let n = 0;
  for (const { s } of picks) {
    if (n >= 2) break;
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const b = getBook(ctx);
    const heldBefore = sharesOf(b, 'holdings', s.id);
    const target = b.nav * 0.16;
    const room = target - heldBefore * num(s.price);
    if (room < b.nav * 0.02) continue;
    const add = Math.min(room, b.nav * 0.08);
    const r = buyValue(ctx, s, add, { navFrac: 0.08, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        mem.peak = mem.peak || {};
        const fill = num(r.price) > 0 ? num(r.price) : num(s.price);
        mem.pos[s.id] = { entry: mergeCost(mem.pos[s.id], heldBefore, fill, r.qty), tick };
        mem.peak[s.id] = Math.max(num(mem.peak[s.id], num(s.price)), num(s.price));
      }
      n++;
    }
  }
  return actions;
}

// 5. 龙头领涨接力：集中持有综合得分第一的“龙头”（短中期涨幅 + 资金流），
//    强势时加到目标 28% NAV；龙头掉出前二或动量衰竭则卖出，切换到新龙头。
function actLeaderRelay(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (stocks.length < 2) return [];
  const mem = stateOf(ctx, 'leader_relay');
  const tick = tickMem(mem);
  const actions = [];

  const ranked = stocks
    .map((s) => {
      const mom = momentumOf(s);
      const r1 = ret1Of(s);
      const rr = retRoundOf(s);
      const flow = flowRatioOf(s);
      return { s, mom, r1, rr, flow, score: mom * 1.2 + rr * 0.5 + r1 * 0.8 + 0.01 * flow };
    })
    .sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  const leader = ranked[0];
  const topIds = new Set(ranked.slice(0, 2).map((x) => x.s.id));
  // 龙头必须仍在上涨、创出强势得分，且最新 tick 未明显转弱
  const leaderStrong = leader.mom > 0.008 && leader.r1 > -0.012 && leader.score > 0.012;

  const book = getBook(ctx);
  const heldIds = stocks.filter((s) => sharesOf(book, 'holdings', s.id) >= LOT).map((s) => s.id);
  // 卖出：非龙头持仓掉出前二即“交棒”；龙头出现放量转弱/跌破 5 tick 均线 1.8% 则退出
  for (const sid of heldIds) {
    const s = stocks.find((x) => x.id === sid);
    const info = ranked.find((x) => x.s.id === sid);
    if (!s || !info) continue;
    let exit = false;
    if (sid === leader.s.id) {
      const p = seriesOf(s);
      const ma5 = p.length >= 5 ? avg(p.slice(-5)) : num(s.price);
      if (info.r1 < -0.02 || info.mom < -0.005 || num(s.price) < ma5 * 0.982) exit = true;
    } else if (!topIds.has(sid)) {
      exit = true;
    } else if (info.r1 < -0.015) {
      exit = true;
    }
    if (exit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 买入/加仓：只做当前龙头，强势时加到目标 28% NAV，单次不超过 10% NAV
  if (leaderStrong) {
    if (mem && mem.exitAt && tick - num(mem.exitAt[leader.s.id], -99) < 3) return actions;
    const b = getBook(ctx);
    const heldBefore = sharesOf(b, 'holdings', leader.s.id);
    const heldVal = heldBefore * num(leader.s.price);
    const target = b.nav * 0.28;
    if (heldVal < target * 0.9) {
      const add = Math.min(target - heldVal, b.nav * 0.10);
      const r = buyValue(ctx, leader.s, add, { navFrac: 0.10, liqFrac: 0.03, maxShares: 3000 });
      if (r) {
        actions.push({ side: 'buy', stockId: leader.s.id, qty: r.qty });
        if (mem) {
          mem.pos = mem.pos || {};
          const fill = num(r.price) > 0 ? num(r.price) : num(leader.s.price);
          mem.pos[leader.s.id] = { entry: mergeCost(mem.pos[leader.s.id], heldBefore, fill, r.qty), tick };
        }
      }
    }
  }
  return actions;
}

// ===========================================================================
// 二、均值回归与套利（5）
// ===========================================================================

// 6. 布林反转：价格跌出 20 tick 布林下轨（z ≤ -1.9）且跌势放缓时买入，回归中轨
//    上方（z ≥ 0.35）止盈；跌破 -3.6σ 或成本 -7% 止损。单票目标 18% NAV。
function actBollingerReversion(ctx) {
  const stocks = stocksOf(ctx);
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'bollinger_reversion');
  const tick = tickMem(mem);
  const actions = [];
  const book = getBook(ctx);

  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const p = seriesOf(s);
    const b = bollOf(p, 20);
    if (!b) continue;
    const price = num(s.price);
    const held = sharesOf(book, 'holdings', s.id);
    const st = mem && mem.pos ? mem.pos[s.id] : null;

    if (held >= LOT) {
      // 均值回归完成（回到中轨上方）或极端偏离继续扩大/止损 → 离场
      const stop = st ? st.entry * 0.93 : 0;
      if (b.z >= 0.35 || b.z <= -3.6 || price <= stop) {
        const r = sellAll(ctx, s);
        if (r) {
          actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
          if (mem) {
            if (mem.pos) delete mem.pos[s.id];
            mem.exitAt = mem.exitAt || {};
            mem.exitAt[s.id] = tick;
          }
        }
      }
      continue;
    }

    // 入场：显著低于下轨，但最新 tick 没有继续重挫、卖压未极端放大
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 3) continue;
    if (!(b.z <= -1.9 && ret1Of(s) > -0.012 && flowRatioOf(s) > -0.35)) continue;
    const target = getBook(ctx).nav * 0.18;
    const heldVal = 0;
    const add = Math.min(target - heldVal, getBook(ctx).nav * 0.09);
    const r = buyValue(ctx, s, add, { navFrac: 0.10, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        mem.pos[s.id] = { entry: num(r.price) > 0 ? num(r.price) : price, tick };
      }
    }
  }
  return actions;
}

// 7. RSI 超跌反弹：RSI(7) ≤ 28 且跌势收敛时抄底，RSI 回到 58 以上或达到
//    +7% 目标 / -6% 止损时离场。单票目标 16% NAV，与布林带信号互相独立。
function actRsiRebound(ctx) {
  const stocks = stocksOf(ctx);
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'rsi_rebound');
  const tick = tickMem(mem);
  const actions = [];
  const book = getBook(ctx);

  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const p = seriesOf(s);
    if (p.length < 8) continue;
    const rsi = rsiOf(p, 7);
    if (rsi == null) continue;
    const price = num(s.price);
    const r1 = ret1Of(s);
    const flow = flowRatioOf(s);
    const held = sharesOf(book, 'holdings', s.id);
    const st = mem && mem.pos ? mem.pos[s.id] : null;

    if (held >= LOT) {
      const stop = st ? st.entry * 0.94 : 0;
      const targetHit = st ? price >= st.entry * 1.07 : false;
      // RSI 修复至中性偏强、达到目标或破位止损
      if (rsi >= 58 || targetHit || price <= stop) {
        const r = sellAll(ctx, s);
        if (r) {
          actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
          if (mem) {
            if (mem.pos) delete mem.pos[s.id];
            mem.exitAt = mem.exitAt || {};
            mem.exitAt[s.id] = tick;
          }
        }
      }
      continue;
    }

    // 超卖区 + 最新 tick 未加速下杀 + 没有极端卖盘 → 分批买入
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 3) continue;
    if (!(rsi <= 28 && r1 > -0.015 && flow > -0.4)) continue;
    const b = getBook(ctx);
    const target = b.nav * 0.16;
    if (target * 0.9 <= 1) continue;
    const add = Math.min(target, b.nav * 0.08);
    const r = buyValue(ctx, s, add, { navFrac: 0.09, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        mem.pos[s.id] = { entry: num(r.price) > 0 ? num(r.price) : price, tick };
      }
    }
  }
  return actions;
}

// 8. 网格交易：以每轮开盘价（roundStartPrice）为锚，按“价格 / 锚价”的波动步长
//    划分网格；每下穿一格买入一份，每上穿一格卖出一份，最多持有 5 份。
//    网格步长与每份股数由波动率和 NAV 自适应；状态按基金保存在 ctx.state。
function actGridTrading(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'grid_trading');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  const actions = [];
  // 新一轮：以新开盘价为锚重建网格
  if (mem.round !== ctx.round || !mem.grids) {
    mem.round = ctx.round;
    mem.grids = {};
  }

  for (const s of stocks) {
    const price = num(s.price);
    if (!(price > 0)) continue;
    let g = mem.grids[s.id];
    if (!g) {
      const anchor = num(s.roundStartPrice) > 0 ? num(s.roundStartPrice) : price;
      const step = clamp(Math.max(0.012, 0.6 * volOf(s)), 0.012, 0.035);
      g = mem.grids[s.id] = { anchor, step, lastIndex: 0, unit: 0 };
    }
    // 每份约 4% NAV（上限 3 万元），并限制在 100~1000 股；每 10 tick 轻量重算
    if (!g.unit || tick % 10 === 0) {
      const b0 = getBook(ctx);
      const liqCap = num(s.liquidity) > 0 ? num(s.liquidity) * 0.01 : Number.POSITIVE_INFINITY;
      const notional = Math.min(b0.nav * 0.04, 30000, liqCap);
      g.unit = clamp(lotFloor(notional / price), LOT, 1000);
    }
    if (!(g.anchor > 0) || !(g.step > 0) || !(g.unit >= LOT)) continue;

    const rel = price / g.anchor - 1;
    const idx = Math.floor(rel / g.step);
    if (idx === g.lastIndex) continue;
    const book = getBook(ctx);
    const held = sharesOf(book, 'holdings', s.id);

    if (idx < g.lastIndex) {
      // 价格下穿新网格：买一份；最多 5 份，现金/流动性不足时保留原格位下次再试
      const maxUnits = 5;
      if (held + g.unit > maxUnits * g.unit) continue;
      const r = buyValue(ctx, s, g.unit * price, { navFrac: 0.045, liqFrac: 0.025, maxShares: 1000 });
      if (r) {
        actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
        g.lastIndex -= 1; // 每次只推进一格，跳空时逐 tick 补格，保证卖出格位高于最近买入格位
      }
    } else {
      // 价格上穿网格：卖一份。空仓时只更新格位（不做空）；已满仓踏空后恢复，卖出仍基于最近成交格位
      if (held < LOT) {
        g.lastIndex = idx;
        continue;
      }
      const qty = Math.min(g.unit, held);
      const r = sellShares(ctx, s, qty);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        g.lastIndex += 1;
      }
    }
  }
  return actions;
}

// 9. 配对统计套利：在同一板块内挑选流动性最好的股票对，对 log(价格A/价格B) 的
//    滚动价差做 z-score。|z| ≥ 1.35 时做空高估腿、做多低估腿（等名义金额、美元中性）；
//    |z| ≤ 0.35 均值回归、|z| ≥ 3.0 价差止损或持有满 24 tick 时双腿平仓。
function actPairsStatArb(ctx) {
  const stocks = stocksOf(ctx);
  const mem = stateOf(ctx, 'pairs_stat_arb');
  if (!mem || stocks.length < 2) return [];
  const tick = tickMem(mem);
  const actions = [];
  const byId = {};
  for (const s of stocks) byId[s.id] = s;

  // 计算 A/B 对数价差的 z 值；价差扩大（A 相对 B 更贵）时 z > 0
  function pairZ(a, b) {
    const pa = seriesOf(a);
    const pb = seriesOf(b);
    const n = Math.min(pa.length, pb.length, 24);
    if (n < 10) return null;
    const ta = pa.slice(-n);
    const tb = pb.slice(-n);
    const spreads = [];
    for (let i = 0; i < n; i++) {
      if (!(ta[i] > 0) || !(tb[i] > 0)) return null;
      spreads.push(Math.log(ta[i] / tb[i]));
    }
    const m = avg(spreads);
    const sd = std(spreads);
    if (!(sd > 1e-7)) return null;
    return (spreads[spreads.length - 1] - m) / sd;
  }

  const EXIT_Z = 0.35;
  const ENTRY_Z = 1.35;
  const STOP_Z = 3.0;
  const MAX_HOLD = 24;
  const a0 = mem.active;

  // --- 已有配对仓位：只做平仓/持有判断，不中途换腿 ---
  if (a0) {
    if (a0.orphan) {
      // 上次开空后多头腿未能成交：优先把裸露空头回补
      const shortS = byId[a0.shortId];
      if (shortS) {
        const r = coverAll(ctx, shortS);
        if (r) actions.push({ side: 'cover', stockId: shortS.id, qty: r.qty });
      }
      const b = getBook(ctx);
      if (sharesOf(b, 'holdings', a0.longId) < LOT && sharesOf(b, 'shorts', a0.shortId) < LOT) {
        mem.active = null;
        mem.cooldownUntil = tick + 2;
      }
      return actions;
    }
    const longS = byId[a0.longId];
    const shortS = byId[a0.shortId];
    const heldLong = sharesOf(getBook(ctx), 'holdings', a0.longId);
    const heldShort = sharesOf(getBook(ctx), 'shorts', a0.shortId);
    if (heldLong < LOT && heldShort < LOT) {
      mem.active = null;
      mem.cooldownUntil = tick + 2;
      return actions;
    }
    let exit = false;
    if (!longS || !shortS) exit = true;
    if (longS && longS.special === 'cnpc') exit = true;
    if (shortS && shortS.special === 'cnpc') exit = true;
    if (!exit) {
      const aS = byId[a0.aId];
      const bS = byId[a0.bId];
      const zNow = aS && bS ? pairZ(aS, bS) : null;
      if (zNow == null) exit = true;
      else if (Math.abs(zNow) <= EXIT_Z || Math.abs(zNow) >= STOP_Z) exit = true;
      else if (tick - num(a0.tick, tick) >= MAX_HOLD) exit = true;
    }
    if (exit) {
      // 先卖多头腿释放现金，再回补空头腿；某腿成交失败则下个 tick 继续平仓
      if (longS && heldLong >= LOT) {
        const r = sellAll(ctx, longS);
        if (r) actions.push({ side: 'sell', stockId: longS.id, qty: r.qty });
      }
      if (shortS && sharesOf(getBook(ctx), 'shorts', a0.shortId) >= LOT) {
        const r = coverAll(ctx, shortS);
        if (r) actions.push({ side: 'cover', stockId: shortS.id, qty: r.qty });
      }
      const b2 = getBook(ctx);
      if (sharesOf(b2, 'holdings', a0.longId) < LOT && sharesOf(b2, 'shorts', a0.shortId) < LOT) {
        mem.active = null;
        mem.cooldownUntil = tick + 2;
      }
    }
    return actions;
  }

  if (tick < num(mem.cooldownUntil, 0)) return actions;

  // --- 空仓：同板块内寻找 |z| 最大的配对 ---
  const eligible = stocks.filter((s) => s.special !== 'cnpc' && seriesOf(s).length >= 12);
  if (eligible.length < 2) return actions;
  const groups = new Map();
  for (const s of eligible) {
    const key = String(s.sector ?? 'na');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  let best = null;
  const consider = (a, b) => {
    const z = pairZ(a, b);
    if (z == null) return;
    if (!best || Math.abs(z) > Math.abs(best.z) + 1e-12) best = { a, b, z };
  };
  for (const key of Array.from(groups.keys()).sort()) {
    const arr = groups.get(key).slice().sort((x, y) => num(y.liquidity) - num(x.liquidity) || cmpId(x.id, y.id));
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) consider(arr[i], arr[j]);
    }
  }
  // 同板块没有有效配对时，退化为高流动性标的之间的统计套利
  if (!best) {
    const arr = eligible.slice().sort((x, y) => num(y.liquidity) - num(x.liquidity) || cmpId(x.id, y.id)).slice(0, 4);
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) consider(arr[i], arr[j]);
    }
  }
  if (!best || Math.abs(best.z) < ENTRY_Z) return actions;

  // 价差过高（z>0）：A 贵 B 便宜 → 空 A 多 B；价差过低（z<0）：多 A 空 B
  const shortLeg = best.z > 0 ? best.a : best.b;
  const longLeg = best.z > 0 ? best.b : best.a;
  const b0 = getBook(ctx);
  // 等名义金额且每腿不超过 3000 股：用低价腿限制名义金额，避免两腿股数失衡
  const legNotional = Math.min(b0.nav * 0.06, 3000 * Math.min(num(shortLeg.price), num(longLeg.price)));
  if (!(legNotional > 0)) return actions;
  // 先开空腿；空腿失败则本次不建立配对
  const rShort = shortValue(ctx, shortLeg, legNotional, {
    navFrac: 0.06, liqFrac: 0.025, maxGrossFrac: 0.22, cashFrac: 0.3, maxShares: 3000,
  });
  if (!rShort) return actions;
  actions.push({ side: 'short', stockId: shortLeg.id, qty: rShort.qty });
  const rLong = buyValue(ctx, longLeg, legNotional, { navFrac: 0.06, liqFrac: 0.025, maxShares: 3000 });
  if (!rLong) {
    // 对冲腿未成交：立刻回补空腿；若回补也失败，记录待清理的裸露空头
    const c = coverAll(ctx, shortLeg);
    if (c) actions.push({ side: 'cover', stockId: shortLeg.id, qty: c.qty });
    else mem.active = { aId: best.a.id, bId: best.b.id, longId: longLeg.id, shortId: shortLeg.id, entryZ: best.z, tick, orphan: true };
    return actions;
  }
  actions.push({ side: 'buy', stockId: longLeg.id, qty: rLong.qty });
  mem.active = { aId: best.a.id, bId: best.b.id, longId: longLeg.id, shortId: shortLeg.id, entryZ: best.z, tick };
  return actions;
}

// 10. 多股均值回归：按“近 3 tick 累计涨跌 + 本轮涨跌”给全市场排序，每 2 tick 买入
//     超跌最深的 3 只（单票目标 10% NAV），反弹（单 tick 涨 >1.2% 或 3 tick 转正）或
//     跌出后半区即卖出。与单票布林/RSI 不同，它是横截面选股组合。
function actMultiStockMeanReversion(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (stocks.length < 3) return [];
  const mem = stateOf(ctx, 'multi_stock_mean_reversion');
  const tick = tickMem(mem);
  const actions = [];

  // 短线超跌得分：近 3 tick 收益为主，叠加本轮涨跌
  const scored = stocks
    .map((s) => {
      const p = seriesOf(s);
      const r1 = ret1Of(s);
      const rr = retRoundOf(s);
      const shortRet = p.length >= 4 ? p[p.length - 1] / p[p.length - 4] - 1 : r1;
      const flow = flowRatioOf(s);
      return { s, r1, rr, shortRet, flow, score: shortRet + 0.25 * rr };
    })
    .sort((a, b) => a.score - b.score || cmpId(a.s.id, b.s.id));
  const ranks = new Map();
  scored.forEach((x, i) => ranks.set(x.s.id, i));
  const infoById = new Map();
  scored.forEach((x) => infoById.set(x.s.id, x));

  // 卖出：短线反弹兑现；或跌幅收窄、排名回到中后段；或破位止损
  const book = getBook(ctx);
  for (const s of stocks) {
    const held = sharesOf(book, 'holdings', s.id);
    if (held < LOT) continue;
    const info = infoById.get(s.id);
    if (!info) continue;
    const rank = ranks.get(s.id) ?? scored.length;
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    const price = num(s.price);
    const stop = st ? st.entry * 0.925 : 0;
    const bounced = info.r1 > 0.012 || info.shortRet > 0.004;
    const lost = rank >= Math.ceil(scored.length * 0.5) && info.score > -0.002;
    if (bounced || lost || price <= stop) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 调仓节奏：每 2 tick 评估一次，避免在下跌途中逐 tick 追补
  const canRebalance = !mem || tick === 1 || tick - num(mem.lastRebalance, 0) >= 2;
  if (!canRebalance) return actions;
  if (mem) mem.lastRebalance = tick;

  // 买入：超跌榜最靠前且得分足够负的前 3 名，等权目标 10% NAV
  const picks = scored.filter((x) => x.score < -0.012).slice(0, 3);
  let opened = 0;
  for (const { s } of picks) {
    if (opened >= 3) break;
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const b = getBook(ctx);
    const heldBefore = sharesOf(b, 'holdings', s.id);
    const heldVal = heldBefore * num(s.price);
    const target = b.nav * 0.10;
    if (heldVal >= target * 0.9) continue;
    if (heldBefore >= LOT) continue; // 已持有则等待反弹，不在下跌途中补仓
    const add = Math.min(target - heldVal, b.nav * 0.07);
    const r = buyValue(ctx, s, add, { navFrac: 0.07, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        mem.pos[s.id] = { entry: num(r.price) > 0 ? num(r.price) : num(s.price), tick };
      }
      opened++;
    }
  }
  return actions;
}

// ===========================================================================
// 三、价值与事件（4）
// ===========================================================================

// 11. 低估值价值：用“价格 / refPrice（参考价值）”衡量折价，价格低于参考价值 12%
//     以上且未继续破位时买入最便宜的两只（单票目标 18% NAV）；价格回归到参考价值
//     附近（折价 <2%）或基本面破位止损时卖出，长期持有、不频繁换手。
function actValueLowValuation(ctx) {
  const stocks = stocksOf(ctx);
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'value_low_valuation');
  const tick = tickMem(mem);
  const actions = [];
  const now = getBook(ctx);

  // 卖出：价格回归参考价值附近（安全边际消失）或较成本下跌 12%
  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const held = sharesOf(now, 'holdings', s.id);
    if (held < LOT) continue;
    const ref = num(s.refPrice);
    if (!(ref > 0)) continue;
    const price = num(s.price);
    const ratio = price / ref;
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    const stop = st ? st.entry * 0.88 : 0;
    if (ratio >= 0.98 || price <= stop) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 估值排序：折价越深越好，辅以资金流与低波动（质量）
  const scored = [];
  for (const s of stocks) {
    if (s.special === 'cnpc') continue;
    const price = num(s.price);
    const ref = num(s.refPrice);
    if (!(price > 0) || !(ref > 0)) continue;
    const ratio = price / ref;
    const score = (ref / price - 1) + 0.02 * flowRatioOf(s) - 0.3 * volOf(s);
    scored.push({ s, ratio, score });
  }
  scored.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  const picks = scored.filter((x) => x.ratio < 0.88 && ret1Of(x.s) > -0.025 && flowRatioOf(x.s) > -0.5).slice(0, 2);

  for (const { s } of picks) {
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 3) continue;
    const b = getBook(ctx);
    const heldBefore = sharesOf(b, 'holdings', s.id);
    const heldVal = heldBefore * num(s.price);
    const target = b.nav * 0.18;
    if (heldVal >= target * 0.9) continue;
    const add = Math.min(target - heldVal, b.nav * 0.09);
    const r = buyValue(ctx, s, add, { navFrac: 0.10, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        const fill = num(r.price) > 0 ? num(r.price) : num(s.price);
        mem.pos[s.id] = { entry: mergeCost(mem.pos[s.id], heldBefore, fill, r.qty), tick };
      }
    }
  }
  return actions;
}

// 12. 红利质量：以“低波动 + 充沛流动性 + 稳定净流入 + 价格站上 20 tick 均线且
//     未明显高于参考价值”作为红利质量代理因子，买入得分最高的两只（单票目标
//     16% NAV）并长期持有；波动骤升、跌破均线或持续净流出则减持退出。
function actDividendQuality(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'dividend_quality');
  const tick = tickMem(mem);
  const actions = [];
  const now = getBook(ctx);

  // 1) 持仓质量复核：恶化即退出
  for (const s of stocks) {
    const held = sharesOf(now, 'holdings', s.id);
    if (held < LOT) continue;
    const p = seriesOf(s);
    if (p.length < 10) continue;
    const price = num(s.price);
    const ma10 = avg(p.slice(-10));
    const ma20 = p.length >= 20 ? avg(p.slice(-20)) : ma10;
    const v = volOf(s);
    const flow = flowRatioOf(s);
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    const stop = st ? st.entry * 0.9 : 0;
    if (price < ma20 * 0.965 || v > 0.07 || flow < -0.45 || price <= stop) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 2) 质量红利打分
  const eligible = [];
  for (const s of stocks) {
    const p = seriesOf(s);
    if (p.length < 10) continue;
    const price = num(s.price);
    const ma10 = avg(p.slice(-10));
    const ma20 = p.length >= 20 ? avg(p.slice(-20)) : ma10;
    const v = volOf(s);
    const flow = flowRatioOf(s);
    const ref = num(s.refPrice);
    // 质量门槛：波动可控、资金未明显流出、价格守住中期均线、估值未严重透支
    if (v > 0.06 || flow < -0.2) continue;
    if (price < ma20 * 0.97) continue;
    if (ref > 0 && price > ref * 1.08) continue;
    eligible.push({ s, v, flow, liq: num(s.liquidity), price, ref });
  }
  if (!eligible.length) return actions;
  const maxLiq = Math.max(...eligible.map((x) => x.liq), 1);
  for (const e of eligible) {
    const discount = e.ref > 0 ? e.ref / e.price - 1 : 0;
    e.score =
      (0.045 - e.v) * 8 +
      Math.sqrt(Math.max(0, e.liq) / maxLiq) * 0.6 +
      e.flow * 0.8 +
      clamp(discount, -0.2, 0.2) * 1.2 +
      (e.s.sector === 'finance' ? 0.12 : 0);
  }
  eligible.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  const picks = eligible.filter((x) => x.score > 0.25).slice(0, 2);

  // 3) 逢低分批配置，单票目标 16% NAV（合计最多 32%）
  for (const { s } of picks) {
    if (mem && mem.exitAt && tick - num(mem.exitAt[s.id], -99) < 3) continue;
    const b = getBook(ctx);
    const heldBefore = sharesOf(b, 'holdings', s.id);
    const heldVal = heldBefore * num(s.price);
    const target = b.nav * 0.16;
    if (heldVal >= target * 0.9) continue;
    const add = Math.min(target - heldVal, b.nav * 0.08);
    const r = buyValue(ctx, s, add, { navFrac: 0.08, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        const fill = num(r.price) > 0 ? num(r.price) : num(s.price);
        mem.pos[s.id] = { entry: mergeCost(mem.pos[s.id], heldBefore, fill, r.qty), tick };
      }
    }
  }
  return actions;
}

// 13. IPO/业绩事件：首次调用登记存量公司；此后新出现的非 special 公司视为 IPO，
//     小仓位参与上市初期（持有最多 6 tick），跳过首日已暴涨 >40% 的标的。对已上市
//     公司，单 tick 涨幅达到“波动率放大 + 买盘确认”阈值视为业绩超预期，持有最多
//     5 tick，滞涨/转跌/止盈止损即离场。依赖 ctx.state 识别“新上市”与持有期。
function actEventIpoEarnings(ctx) {
  const all = stocksOf(ctx);
  const mem = stateOf(ctx, 'event_ipo_earnings');
  if (!mem) return [];
  const tick = tickMem(mem);
  if (!mem.known || typeof mem.known !== 'object') mem.known = {};
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];

  // 首次调用只登记存量公司，不把已上市股票误判为 IPO
  if (!mem.initialized) {
    mem.initialized = true;
    for (const s of all) mem.known[s.id] = true;
    return actions;
  }
  const byId = {};
  for (const s of all) byId[s.id] = s;
  const posCount = () => Object.keys(mem.pos).length;
  const MAX_POS = 3;

  // 1) 存量事件仓位：到期 / 事件动能衰竭 / 止损止盈
  for (const sid of Object.keys(mem.pos)) {
    const st = mem.pos[sid];
    const s = byId[sid];
    if (!s) {
      delete mem.pos[sid];
      continue;
    }
    const held = sharesOf(getBook(ctx), 'holdings', sid);
    if (held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const price = num(s.price);
    const r1 = ret1Of(s);
    const age = tick - num(st.tick, tick);
    let exit = false;
    if (st.kind === 'ipo') {
      // 上市初期动量：持有满 6 tick，或转跌 / 破发止损
      exit = age >= 6 || r1 <= -0.025 || price <= st.entry * 0.93;
    } else {
      // 业绩惊喜：持有满 5 tick，或利好兑现回落 / 破位止损 / 浮盈超过 9% 后回吐
      const gain = price / Math.max(0.01, st.entry) - 1;
      exit = age >= 5 || r1 <= -0.018 || price <= st.entry * 0.945 || (age >= 2 && gain >= 0.09);
    }
    if (exit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
      }
    }
  }

  // 2) 新上市（IPO）事件
  const newIds = [];
  for (const s of all) {
    if (mem.known[s.id]) continue;
    mem.known[s.id] = true;
    newIds.push(s);
  }
  for (const s of newIds) {
    if (s.special) continue; // 中国石油等特殊标的由事件驱动做空策略处理
    if (posCount() >= MAX_POS) break;
    if (mem.pos[s.id] || sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
    if (ret1Of(s) > 0.4) continue; // 首日已暴涨超过 40%，不追高
    const r = buyValue(ctx, s, getBook(ctx).nav * 0.08, { navFrac: 0.08, liqFrac: 0.03, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      mem.pos[s.id] = { kind: 'ipo', entry: num(r.price) > 0 ? num(r.price) : num(s.price), tick };
    }
  }

  // 3) “业绩超预期”脉冲：单 tick 涨幅异常且买盘确认（跳过次新股，避免与 IPO 逻辑重叠）
  if (posCount() < MAX_POS) {
    const cands = [];
    for (const s of all) {
      if (s.special) continue;
      if (mem.pos[s.id]) continue;
      if (sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
      if (tick - num(mem.exitAt[s.id], -99) < 3) continue;
      const p = seriesOf(s);
      if (p.length < 6) continue;
      const r1 = ret1Of(s);
      const v = volOf(s);
      const flow = flowRatioOf(s);
      const need = clamp(1.4 * v, 0.03, 0.06);
      const bVol = num(s.buyVolume);
      const sVol = num(s.sellVolume);
      const volumeOk = bVol + sVol === 0 || bVol >= sVol * 1.15;
      if (r1 >= need && r1 <= 0.12 && flow >= 0.1 && volumeOk) {
        cands.push({ s, score: r1 / Math.max(0.01, v) + flow });
      }
    }
    cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
    for (const c of cands) {
      if (posCount() >= MAX_POS) break;
      const b = getBook(ctx);
      const r = buyValue(ctx, c.s, b.nav * 0.10, { navFrac: 0.10, liqFrac: 0.03, maxShares: 3000 });
      if (r) {
        actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
        mem.pos[c.s.id] = { kind: 'earnings', entry: num(r.price) > 0 ? num(r.price) : num(c.s.price), tick };
      }
    }
  }
  return actions;
}

// 14. 超跌修复：寻找本轮跌幅 ≥ 9% 或自近端高点回撤 ≥ 12% 的深跌股，在出现
//     “最新 tick 收涨且强于前值或站上 3 tick 均线、资金流未继续恶化”的止跌信号时
//     介入（单票 10% NAV）；反弹 +6%、修复到本轮 -2% 以内且站上 10 tick 均线，
//     或再破位 -8% 时离场。
function actOversoldRecovery(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (stocks.length < 2) return [];
  const mem = stateOf(ctx, 'oversold_recovery');
  const tick = tickMem(mem);
  const actions = [];
  const now = getBook(ctx);

  // 1) 持仓管理：修复到位兑现，或继续破位止损
  for (const s of stocks) {
    const held = sharesOf(now, 'holdings', s.id);
    if (held < LOT) continue;
    const p = seriesOf(s);
    if (p.length < 4) continue;
    const price = num(s.price);
    const ma10 = p.length >= 10 ? avg(p.slice(-10)) : avg(p);
    const rr = retRoundOf(s);
    const r1 = ret1Of(s);
    const st = mem && mem.pos ? mem.pos[s.id] : null;
    const stop = st ? st.entry * 0.92 : 0;
    const recoveredToCost = st ? price >= st.entry * 1.06 : false;
    const repaired = rr >= -0.02 && price > ma10;
    const sharpBounce = st ? r1 > 0.045 && price > st.entry * 1.03 : r1 > 0.045;
    if (recoveredToCost || repaired || sharpBounce || (stop > 0 && price <= stop) || price < ma10 * 0.93) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        if (mem) {
          if (mem.pos) delete mem.pos[s.id];
          mem.exitAt = mem.exitAt || {};
          mem.exitAt[s.id] = tick;
        }
      }
    }
  }

  // 2) 扫描“深跌 + 止跌确认”的标的
  const cands = [];
  for (const s of stocks) {
    const p = seriesOf(s);
    if (p.length < 7) continue;
    const price = num(s.price);
    const peak = Math.max(maxOf(p.slice(-25)), num(s.roundStartPrice));
    if (!(peak > 0)) continue;
    const dd = price / peak - 1;
    const rr = retRoundOf(s);
    const deep = rr <= -0.09 || dd <= -0.12;
    if (!deep) continue;
    const r1 = ret1Of(s);
    const prevR1 = p[p.length - 2] / p[p.length - 3] - 1;
    const ma3 = avg(p.slice(-3));
    const flow = flowRatioOf(s);
    // 止跌确认：最新 tick 明显收涨，并强于前一 tick 或站上 3 tick 均线；卖压未极端放大
    const stabilized = r1 >= 0.004 && (r1 > prevR1 || price > ma3) && flow > -0.5;
    if (!stabilized) continue;
    cands.push({ s, score: -dd + 2 * r1 - 0.5 * volOf(s), dd, rr });
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));

  let opened = 0;
  for (const c of cands) {
    if (opened >= 2) break;
    if (mem && mem.pos && mem.pos[c.s.id]) continue;
    if (mem && mem.exitAt && tick - num(mem.exitAt[c.s.id], -99) < 4) continue;
    const b = getBook(ctx);
    if (sharesOf(b, 'holdings', c.s.id) >= LOT) continue;
    const add = Math.min(b.nav * 0.10, b.nav * 0.12);
    const r = buyValue(ctx, c.s, add, { navFrac: 0.10, liqFrac: 0.03, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
      if (mem) {
        mem.pos = mem.pos || {};
        mem.pos[c.s.id] = { entry: num(r.price) > 0 ? num(r.price) : num(c.s.price), tick };
      }
      opened++;
    }
  }
  return actions;
}

// ===========================================================================
// 四、做市与微观结构（4）
// ===========================================================================

// 15. 库存做市：选流动性最好的两只股票，以近 5 tick 均值为公允价、按波动率设定
//     半价差，并随库存高低偏移双边报价。价格触及买价且库存未满时小额吸纳一份，
//     触及卖价时卖出一份；库存目标为 1 份底仓、上限 3 份，低库存时补足底仓。
function actInventoryMarketMaking(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'inventory_market_making');
  tickMem(mem);
  const actions = [];
  if (getBook(ctx).nav <= 0) return actions;

  // 选流动性最好的 2 只作为做市标的
  const picks = stocks
    .map((s) => ({ s, liq: num(s.liquidity) }))
    .sort((a, b) => b.liq - a.liq || cmpId(a.s.id, b.s.id))
    .slice(0, 2);

  for (const { s } of picks) {
    const p = seriesOf(s);
    if (p.length < 5) continue;
    const price = num(s.price);
    const v = volOf(s);
    const fr = flowRatioOf(s);
    // 公允价：近 5 tick 均值，叠加少量盘口买卖压力修正
    const fair = avg(p.slice(-5)) * (1 + 0.004 * fr);
    const halfSpread = clamp(0.3 * v + 0.0015, 0.0025, 0.01);
    const b = getBook(ctx);
    const held = sharesOf(b, 'holdings', s.id);
    const liqCap = num(s.liquidity) > 0 ? num(s.liquidity) * 0.008 : Number.POSITIVE_INFINITY;
    const unit = clamp(lotFloor(Math.min(b.nav * 0.02, 30000, liqCap) / price), LOT, 800);
    if (unit < LOT) continue;
    const targetInv = unit; // 目标底仓 1 份
    const maxInv = unit * 3; // 库存上限 3 份
    const invRatio = clamp((held - targetInv) / unit, -1, 2);
    // 库存偏移：库存高于目标 → 报价整体下移（更愿意卖）；低于目标 → 上移（更愿意买）
    const skew = 1 - 0.003 * invRatio;
    const bid = fair * (1 - halfSpread) * skew;
    const ask = fair * (1 + halfSpread) * skew;

    if (held < targetInv && price <= fair * (1 + halfSpread * 0.6)) {
      // 低库存补底仓：价格不明显高于公允价时买足 1 份，作为做市初始库存
      const qty = lotFloor(Math.min(targetInv - held, unit));
      if (qty >= LOT) {
        const r = buyValue(ctx, s, qty * price, { navFrac: 0.03, liqFrac: 0.02, maxShares: 800 });
        if (r) actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      }
      continue;
    }
    if (price <= bid && held < maxInv) {
      // 价格触及买价：库存未满则吸纳一份
      const r = buyValue(ctx, s, unit * price, { navFrac: 0.03, liqFrac: 0.02, maxShares: 800 });
      if (r) actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
    } else if (price >= ask && held >= LOT) {
      // 价格触及卖价：卖出一份；若库存超上限则多卖，回到目标库存附近
      let qty = Math.min(unit, held);
      if (held > maxInv) qty = Math.min(held - targetInv, held);
      qty = lotFloor(qty);
      if (qty >= LOT) {
        const r = sellShares(ctx, s, qty);
        if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
      }
    }
  }
  return actions;
}

// 16. 盘口失衡：以当前 tick 买卖量失衡度 (买量-卖量)/(买量+卖量) 作为盘口信号，
//     失衡 ≥ 0.15 且价格未被拉爆时顺势短多（目标 12% NAV）；失衡反转、最新 tick
//     转跌、达到 +3.5% 止盈或持有满 5 tick 时离场。与第 18 个策略（滚动 VPIN）不同，
//     它只使用当前 tick 的盘口快照做短周期方向交易。
function actOrderbookImbalance(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'orderbook_imbalance');
  if (!mem) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const book = getBook(ctx);

  // 1) 持仓管理：盘口反转 / 动能转负 / 短持有期到期 / 止盈止损
  for (const sid of Object.keys(mem.pos)) {
    const s = stocks.find((x) => x.id === sid);
    const st = mem.pos[sid];
    const held = sharesOf(book, 'holdings', sid);
    if (!s || held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const price = num(s.price);
    const imb = flowRatioOf(s);
    const r1 = ret1Of(s);
    const age = tick - num(st.tick, tick);
    const stop = num(st.entry) * 0.96;
    const takeProfit = num(st.entry) > 0 && price >= num(st.entry) * 1.035;
    if (imb <= -0.05 || r1 <= -0.012 || age >= 5 || price <= stop || takeProfit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: sid, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
      }
    }
  }

  // 2) 入场候选：当前 tick 买盘显著占优，价格未过度拉升，且站在 3 tick 均线上方
  const cands = [];
  for (const s of stocks) {
    if (mem.pos[s.id]) continue;
    if (sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const b = num(s.buyVolume);
    const a = num(s.sellVolume);
    const imb = b + a > 0 ? (b - a) / (b + a) : flowRatioOf(s);
    const r1 = ret1Of(s);
    if (!(imb >= 0.15 && r1 > -0.004 && r1 < 0.035 && num(s.netFlow) >= 0)) continue;
    const p = seriesOf(s);
    const ma3 = p.length >= 3 ? avg(p.slice(-3)) : num(s.price);
    if (num(s.price) < ma3 * 0.998) continue;
    cands.push({ s, score: imb + r1 * 2 });
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (opened >= 2) break;
    const b = getBook(ctx);
    const add = Math.min(b.nav * 0.12, b.nav * 0.07);
    const r = buyValue(ctx, c.s, add, { navFrac: 0.07, liqFrac: 0.025, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = { entry: num(r.price) > 0 ? num(r.price) : num(c.s.price), tick };
      opened++;
    }
  }
  return actions;
}

// 17. VWAP/TWAP 执行：在一篮子高流动性标的（最多 2 只）上，以近 10 tick 均价作为
//     VWAP 基准，每 8 tick 重新设定 15% NAV 的目标持仓并均摊切片（TWAP）。低于基准
//     时放大切片 1.5 倍，高于基准时缩小到 0.6 倍；持仓超出目标 8% 以上时按切片减持。
//     它不追求方向，只负责低冲击地建立/调整篮子仓位。
function actVwapTwapExecution(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'vwap_twap_execution');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.plans || typeof mem.plans !== 'object') mem.plans = {};
  const actions = [];
  if (getBook(ctx).nav <= 0) return actions;

  // 一篮子高流动性标的（最多 2 只）；每只目标 15% NAV，合计约 30% NAV
  const basket = stocks
    .map((s) => ({ s, liq: num(s.liquidity) }))
    .sort((a, b) => b.liq - a.liq || cmpId(a.s.id, b.s.id))
    .slice(0, 2);

  for (const { s } of basket) {
    const p = seriesOf(s);
    if (p.length < 3) continue;
    const price = num(s.price);
    const b = getBook(ctx);
    // 计划：每 8 tick 重新计算目标股数与执行窗口（TWAP horizon）
    let plan = mem.plans[s.id];
    if (!plan || plan.round !== ctx.round || tick >= num(plan.nextRebalance, 0)) {
      const targetShares = lotFloor(Math.min(b.nav * 0.15, 500000) / price);
      plan = mem.plans[s.id] = {
        targetShares,
        startTick: tick,
        nextRebalance: tick + 8,
        round: ctx.round,
        horizon: 8,
      };
    }
    if (!(plan.targetShares >= LOT)) continue;
    const held = sharesOf(b, 'holdings', s.id);
    const ticksLeft = Math.max(1, num(plan.nextRebalance, tick + 8) - tick + 1);
    // 基准：近 10 tick 均价（VWAP 代理）；低于基准多买，高于基准少买
    const vwap = vwapProxy(p, 10);
    const rich = vwap > 0 && price > vwap * 1.004;
    const cheap = vwap > 0 && price < vwap * 0.996;

    if (held < plan.targetShares) {
      const need = plan.targetShares - held;
      const baseSlice = Math.ceil(need / ticksLeft / LOT) * LOT;
      const mult = cheap ? 1.5 : rich ? 0.6 : 1;
      let qty = clamp(lotFloor(baseSlice * mult), LOT, Math.max(LOT, lotFloor(need)));
      qty = Math.min(qty, lotFloor(need)); // 不超过目标持仓
      qty = Math.min(qty, lotFloor(Math.min(b.nav * 0.06, 500000) / price), 800);
      if (qty >= LOT) {
        const r = buyValue(ctx, s, qty * price, { navFrac: 0.06, liqFrac: 0.02, maxShares: 800 });
        if (r) actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
      }
    } else if (held > plan.targetShares + lotFloor(plan.targetShares * 0.08)) {
      // 持仓超出目标 8% 以上（价格上涨或新计划缩小目标）：按 TWAP 切片减持
      const excess = held - plan.targetShares;
      let slice = Math.max(LOT, Math.ceil(excess / ticksLeft / LOT) * LOT);
      if (rich) slice = lotFloor(slice * 1.5); // 高于基准时多卖
      const qty = Math.min(lotFloor(slice), lotFloor(excess), 800);
      if (qty >= LOT) {
        const r = sellShares(ctx, s, qty);
        if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
      }
    }
  }
  return actions;
}

// 18. 订单流毒性（VPIN）：记录每只股票最近 8 个 tick 的买卖量不平衡度，计算
//     VPIN 代理 = 平均 |买卖失衡| 与知情流方向 = 平均带符号失衡。当 VPIN ≥ 0.20
//     且知情流明显偏多（≥ +0.10）时跟随买入；毒性消退、知情流转负、或持有满
//     6 tick 时离场。它衡量的是持续性订单流毒性，不做单 tick 噪声交易。
function actOrderFlowToxicityVpin(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'order_flow_toxicity_vpin');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.buckets || typeof mem.buckets !== 'object') mem.buckets = {};
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const byId = {};
  for (const s of stocks) byId[s.id] = s;

  // 滚动成交量桶：每 tick 压入一个带符号失衡样本，最多保留 8 个
  for (const s of stocks) {
    const b = num(s.buyVolume);
    const a = num(s.sellVolume);
    let imb;
    if (b + a > 0) {
      imb = (b - a) / (b + a);
    } else {
      const nf = num(s.netFlow);
      const volProxy = Math.max(1, num(s.liquidity) / Math.max(0.01, num(s.price)));
      imb = clamp(nf / Math.max(Math.abs(nf), volProxy * 0.02), -1, 1);
    }
    const arr = mem.buckets[s.id] || (mem.buckets[s.id] = []);
    arr.push(imb);
    if (arr.length > 8) arr.shift();
  }
  const metrics = new Map();
  for (const s of stocks) {
    const arr = mem.buckets[s.id] || [];
    if (arr.length < 4) continue;
    const signed = avg(arr);
    const vpin = avg(arr.map((x) => Math.abs(x)));
    metrics.set(s.id, { signed, vpin });
  }

  // 1) 持仓管理：毒性消退、负向知情流、超时、止损或小幅止盈
  const book = getBook(ctx);
  for (const sid of Object.keys(mem.pos)) {
    const s = byId[sid];
    const st = mem.pos[sid];
    const held = sharesOf(book, 'holdings', sid);
    if (!s || held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const m = metrics.get(sid);
    const price = num(s.price);
    const age = tick - num(st.tick, tick);
    const entry = num(st.entry);
    let exit = false;
    if (!m) exit = true;
    else if (m.vpin < 0.08 || m.signed < -0.04) exit = true; // 毒性消退或知情流转为净卖出
    else if (m.vpin >= 0.18 && m.signed <= -0.08) exit = true; // 负向毒性冲击
    if (age >= 6) exit = true; // 短持有上限
    if (entry > 0 && price <= entry * 0.96) exit = true; // 止损
    if (entry > 0 && age >= 3 && price >= entry * 1.035) exit = true; // 跟随知情流获利了结
    if (exit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: sid, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
      }
    }
  }

  // 2) 入场：VPIN 高企且知情流方向一致向上，价格站上 3 tick 均线（避免接下跌飞刀）
  const cands = [];
  for (const s of stocks) {
    if (mem.pos[s.id] || sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const m = metrics.get(s.id);
    if (!m) continue;
    if (!(m.vpin >= 0.2 && m.signed >= 0.1)) continue;
    const r1 = ret1Of(s);
    const p = seriesOf(s);
    const ma3 = p.length >= 3 ? avg(p.slice(-3)) : num(s.price);
    if (!(r1 > 0 && num(s.price) >= ma3 * 0.997)) continue;
    cands.push({ s, score: m.vpin + m.signed + r1 * 3 });
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (opened >= 2) break;
    const b = getBook(ctx);
    const target = b.nav * 0.13;
    const add = Math.min(target, b.nav * 0.09);
    const r = buyValue(ctx, c.s, add, { navFrac: 0.09, liqFrac: 0.03, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = { entry: num(r.price) > 0 ? num(r.price) : num(c.s.price), tick };
      opened++;
    }
  }
  return actions;
}

// ===========================================================================
// 五、风险与配置（4）
// ===========================================================================

// 19. 波动率目标：在正动量且流动性最好的标的上，按“目标波动 / 已实现波动”反比
//     调整多头仓位。每 tick 目标波动 1.6%，基础风险预算 30% NAV，仓位比例限制在
//     3%~45%；无正动量标的或波动率骤升时自动降仓/清仓。
function actVolatilityTarget(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (!stocks.length) return [];
  const mem = stateOf(ctx, 'volatility_target');
  tickMem(mem);
  const actions = [];
  const b0 = getBook(ctx);
  if (b0.nav <= 0) return actions;

  // 估计每只股票的单 tick 已实现波动；历史不足时用行情波动率
  const elig = [];
  for (const s of stocks) {
    const p = seriesOf(s);
    if (p.length < 7) continue;
    let rv = realizedVol(p, 12);
    if (!(rv > 0)) rv = volOf(s);
    if (!(rv > 0)) continue;
    elig.push({ s, rv, mom: momentumOf(s), liq: num(s.liquidity) });
  }
  if (!elig.length) return actions;
  // 风险资产：正动量 + 高流动性；动量过高（>15%，已进入抛物线）时不追
  const trend = elig
    .filter((x) => x.mom > 0.002 && x.mom < 0.15)
    .sort((a, b) => b.liq - a.liq || cmpId(a.s.id, b.s.id));
  const asset = trend[0] || null;

  // 清掉非目标持仓；无合格风险资产时全部离场（现金即零风险）
  for (const s of stocks) {
    if (asset && s.id === asset.s.id) continue;
    const held = sharesOf(getBook(ctx), 'holdings', s.id);
    if (held < LOT) continue;
    const r = sellAll(ctx, s);
    if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
  }
  if (!asset) return actions;

  const { s, rv } = asset;
  const price = num(s.price);
  // 仓位比例 = 基础预算 × (目标波动 / 已实现波动)，限制在 3%~45% NAV
  const targetVol = 0.016;
  const baseFrac = 0.30;
  const frac = clamp(baseFrac * (targetVol / Math.max(rv, 0.004)), 0.03, 0.45);
  const b = getBook(ctx);
  const targetValue = b.nav * frac;
  const held = sharesOf(b, 'holdings', s.id);
  const heldVal = held * price;
  if (heldVal < targetValue * 0.9) {
    const add = Math.min(targetValue - heldVal, b.nav * 0.12);
    const r = buyValue(ctx, s, add, { navFrac: 0.12, liqFrac: 0.03, maxShares: 3000 });
    if (r) actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
  } else if (heldVal > targetValue * 1.1) {
    // 波动率上升或价格大涨导致超配：按超出目标的部分减持
    const excessValue = heldVal - targetValue;
    const qty = Math.min(lotFloor(excessValue / price), lotFloor(held));
    if (qty >= LOT) {
      const r = sellShares(ctx, s, qty);
      if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
    }
  }
  return actions;
}

// 20. 风险平价：每个板块选波动率最低的代表，最多 4 个板块；按 1/σ 分配权重使
//     各资产风险贡献相近，总风险预算 55% NAV。每 3 tick 再平衡，非调仓日只处理
//     严重偏离（>40%）。与波动率目标（单资产暴露缩放）不同，它是多资产配置。
function actRiskParity(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  if (stocks.length < 2) return [];
  const mem = stateOf(ctx, 'risk_parity');
  const tick = tickMem(mem);
  const actions = [];
  const b0 = getBook(ctx);
  if (b0.nav <= 0) return actions;

  // 估计已实现波动
  const volList = [];
  for (const s of stocks) {
    const p = seriesOf(s);
    if (p.length < 8) continue;
    const rv = realizedVol(p, 10);
    if (!(rv > 0)) continue;
    volList.push({ s, rv, liq: num(s.liquidity), sec: String(s.sector ?? s.id) });
  }
  if (volList.length < 2) return actions;

  // 板块内取低波代表（降低同板块共振）；板块不足 2 个时退化为按个股低波选取
  const bySector = new Map();
  for (const x of volList) {
    const prev = bySector.get(x.sec);
    if (!prev || x.rv < prev.rv - 1e-12 || (Math.abs(x.rv - prev.rv) <= 1e-12 && x.liq > prev.liq)) bySector.set(x.sec, x);
  }
  let assets;
  if (bySector.size >= 2) {
    assets = Array.from(bySector.values())
      .sort((a, b) => a.rv - b.rv || cmpId(a.s.id, b.s.id))
      .slice(0, 4);
  } else {
    assets = volList.slice().sort((a, b) => a.rv - b.rv || cmpId(a.s.id, b.s.id)).slice(0, 4);
  }
  if (assets.length < 2) return actions;

  // 风险平价权重：w_i ∝ 1/σ_i（等风险贡献近似）；总预算 55% NAV
  const inv = assets.map((a) => 1 / Math.max(a.rv, 0.004));
  const sumInv = inv.reduce((x, y) => x + y, 0);
  const budget = 0.55;
  assets.forEach((a, i) => {
    a.weight = inv[i] / sumInv;
    a.targetValue = b0.nav * budget * a.weight;
  });
  const assetIds = new Set(assets.map((a) => a.s.id));
  const rebalance = !mem || !mem.lastRebalance || tick - num(mem.lastRebalance, 0) >= 3;
  if (rebalance && mem) mem.lastRebalance = tick;

  // 卖出：非组合持仓清出；组合内超配减持
  for (const s of stocks) {
    const held = sharesOf(getBook(ctx), 'holdings', s.id);
    if (held < LOT) continue;
    const price = num(s.price);
    if (!assetIds.has(s.id)) {
      const r = sellAll(ctx, s);
      if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
      continue;
    }
    const a = assets.find((x) => x.s.id === s.id);
    const val = held * price;
    const over = val - a.targetValue;
    if (over > a.targetValue * 0.18 && (rebalance || over > a.targetValue * 0.4)) {
      const qty = Math.min(lotFloor(over / price), lotFloor(held));
      if (qty >= LOT) {
        const r = sellShares(ctx, s, qty);
        if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
      }
    }
  }

  // 买入：按相对缺口从大到小补足低配资产，单笔不超过 8% NAV
  const buys = [];
  for (const a of assets) {
    const b = getBook(ctx);
    const val = sharesOf(b, 'holdings', a.s.id) * num(a.s.price);
    const gap = a.targetValue - val;
    if (gap > Math.max(a.targetValue * 0.12, 100)) buys.push({ a, gap });
  }
  buys.sort(
    (x, y) =>
      y.gap / Math.max(1, y.a.targetValue) - x.gap / Math.max(1, x.a.targetValue) ||
      cmpId(x.a.s.id, y.a.s.id),
  );
  for (const { a } of buys) {
    const b = getBook(ctx);
    const val = sharesOf(b, 'holdings', a.s.id) * num(a.s.price);
    const room = a.targetValue - val;
    if (room < Math.max(a.targetValue * 0.12, 100)) continue;
    if (!rebalance && room < a.targetValue * 0.4) continue;
    if (room < b.nav * 0.012) continue;
    const r = buyValue(ctx, a.s, Math.min(room, b.nav * 0.08), { navFrac: 0.08, liqFrac: 0.025, maxShares: 3000 });
    if (r) actions.push({ side: 'buy', stockId: a.s.id, qty: r.qty });
  }
  return actions;
}

// 21. 止损 CTA：趋势突破（价格创 12 tick 新高 + 5/20 tick 均线多头排列）时入场，
//     用 ATR/波动率设定初始止损距离，使单笔最大亏损约为 NAV 的 0.8%；浮盈后抬升
//     移动止损，跌破止损或趋势反转即离场；一次只持有一个最强趋势标的。
function actStopLossCta(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'stop_loss_cta');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const byId = {};
  for (const s of stocks) byId[s.id] = s;

  // 1) 管理现有持仓：初始止损、移动止损、趋势反转
  for (const sid of Object.keys(mem.pos)) {
    const st = mem.pos[sid];
    const s = byId[sid];
    if (!s) {
      delete mem.pos[sid];
      continue;
    }
    const held = sharesOf(getBook(ctx), 'holdings', sid);
    if (held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const p = seriesOf(s);
    const price = num(s.price);
    if (!(num(st.entry) > 0)) {
      delete mem.pos[sid];
      continue;
    }
    st.peak = Math.max(num(st.peak, price), price);
    // 只有浮盈达到 1.5% 后才抬升移动止损，避免入场噪声立即扫损
    if (st.peak >= st.entry * 1.015) {
      const trailDist = Math.max(num(st.stopDist, 0), 1.2 * volOf(s) * st.entry);
      const candidate = st.peak - trailDist;
      if (candidate > num(st.stop, 0)) st.stop = candidate;
    }
    let exit = false;
    let reason = '';
    if (price <= num(st.stop, 0)) {
      exit = true;
      reason = 'stop';
    }
    if (!exit && p.length >= 20) {
      const fast = avg(p.slice(-5));
      const slow = avg(p.slice(-20));
      if (fast < slow && price < st.entry) {
        exit = true;
        reason = 'trend';
      }
    }
    if (!exit && p.length >= 6) {
      const ma5 = avg(p.slice(-5));
      if (price < ma5 * 0.975 && price < st.entry) {
        exit = true;
        reason = 'trend';
      }
    }
    if (exit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: sid, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
        mem.cooldownUntil = tick + 2;
        mem.lastExitReason = { id: sid, reason, tick };
      }
    }
  }

  // 2) 入场：空仓 + 冷却结束后，只做最强的 1 个趋势突破
  if (Object.keys(mem.pos).length > 0) return actions;
  if (tick < num(mem.cooldownUntil, 0)) return actions;
  const cands = [];
  for (const s of stocks) {
    if (tick - num(mem.exitAt[s.id], -99) < 4) continue;
    const p = seriesOf(s);
    if (p.length < 22) continue;
    const price = num(s.price);
    const prev = p.slice(0, -1);
    const hi = maxOf(prev.slice(-12));
    const fast = avg(p.slice(-5));
    const slow = avg(p.slice(-20));
    const slowPrev = avg(p.slice(-21, -1));
    if (!(price > hi * 1.001 && fast > slow * 1.002 && slow >= slowPrev * 0.999)) continue;
    // 止损距离：max(1.8% 价格, 1.5×ATR, 1.5×波动率×价格)，限制在 1.8%~6.5% 价格
    const seg = p.slice(-16);
    let atr = 0;
    for (let i = 1; i < seg.length; i++) atr += Math.abs(seg[i] - seg[i - 1]);
    atr /= Math.max(1, seg.length - 1);
    const stopDist = clamp(
      Math.max(0.018 * price, 1.5 * atr, 1.5 * volOf(s) * price),
      0.018 * price,
      0.065 * price,
    );
    cands.push({ s, price, stopDist, strength: price / hi - 1 + 0.25 * Math.max(0, momentumOf(s)) });
  }
  cands.sort((a, b) => b.strength - a.strength || cmpId(a.s.id, b.s.id));
  const c = cands[0];
  if (!c) return actions;
  const b = getBook(ctx);
  // 风险预算：单笔最大亏损目标 = NAV 0.8%；数量 = 风险预算 / 止损距离
  let qty = lotFloor((b.nav * 0.008) / c.stopDist);
  qty = Math.min(qty, lotFloor((b.nav * 0.12) / c.price), 3000);
  if (qty < LOT) return actions;
  const r = buyValue(ctx, c.s, qty * c.price, { navFrac: 0.12, liqFrac: 0.025, maxShares: 3000 });
  if (r) {
    actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
    const fill = num(r.price) > 0 ? num(r.price) : c.price;
    mem.pos[c.s.id] = {
      entry: fill,
      peak: fill,
      stop: fill - c.stopDist,
      stopDist: c.stopDist,
      tick,
    };
  }
  return actions;
}

// 22. 尾部低 Beta 对冲：用近 12 tick 收益估计每只股票相对等权市场的 Beta，常态
//     持有 Beta 最低的两只防御股（各 16% NAV）；当市场出现尾部压力（下跌广度
//     ≥55% 或等权市场平均跌幅 ≥1.2%）时，将防御多头降至各 8% NAV，并用 5% NAV
//     做空 Beta 最高的拥挤标的对冲。压力解除、对冲止盈/止损/到期时回补空头。
function actTailLowBetaHedge(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'tail_low_beta_hedge');
  if (!mem || stocks.length < 3) return [];
  const tick = tickMem(mem);
  if (!mem.hedge) mem.hedge = null;
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const b0 = getBook(ctx);
  if (b0.nav <= 0) return actions;

  // 1) 近端收益率序列、已实现波动与等权市场收益
  const R = 12;
  const rets = new Map();
  const rvMap = new Map();
  for (const s of stocks) {
    const p = seriesOf(s);
    const r = [];
    for (let i = Math.max(1, p.length - R); i < p.length; i++) {
      const v = p[i] / p[i - 1] - 1;
      if (Number.isFinite(v)) r.push(v);
    }
    rets.set(s.id, r);
    const rv = realizedVol(p, R);
    rvMap.set(s.id, rv != null && rv > 0 ? rv : volOf(s));
  }
  let L = 0;
  for (const r of rets.values()) L = Math.max(L, r.length);
  const mkt = []; // 旧→新
  for (let lag = L - 1; lag >= 0; lag--) {
    const vals = [];
    for (const s of stocks) {
      const r = rets.get(s.id);
      const idx = r.length - 1 - lag;
      if (idx >= 0) vals.push(r[idx]);
    }
    mkt.push(vals.length ? avg(vals) : 0);
  }
  const avgRv = avg(stocks.map((s) => rvMap.get(s.id)));

  // 2) Beta：cov(ri, rm)/var(rm)，取与该股票自身收益等长的最近窗口；样本不足用相对波动率代理
  const betas = new Map();
  for (const s of stocks) {
    const r = rets.get(s.id);
    const n = Math.min(r.length, mkt.length, R);
    let beta = null;
    if (n >= 5) {
      const rr = r.slice(-n);
      const mm = mkt.slice(-n);
      const rM = avg(rr);
      const mM = avg(mm);
      let cov = 0;
      let varM = 0;
      for (let i = 0; i < n; i++) {
        cov += (rr[i] - rM) * (mm[i] - mM);
        varM += (mm[i] - mM) * (mm[i] - mM);
      }
      if (varM > 1e-10) beta = clamp(cov / varM, -0.5, 3);
    }
    if (beta == null) beta = clamp(rvMap.get(s.id) / Math.max(avgRv, 1e-4), 0.3, 2.5);
    betas.set(s.id, beta);
  }

  // 3) 尾部压力度量：下跌广度 + 等权市场单 tick 平均收益
  let down = 0;
  let sumR = 0;
  for (const s of stocks) {
    const r = ret1Of(s);
    sumR += r;
    if (r < -0.005) down++;
  }
  const mktR = sumR / stocks.length;
  const breadth = down / stocks.length;
  const stress = breadth >= 0.55 || mktR <= -0.012;

  // 4) 对冲空头管理：压力解除 / 空头止盈（-6%）/ 逼空止损（+6%）/ 反弹 / 到期回补
  if (mem.hedge) {
    const hs = stocks.find((s) => s.id === mem.hedge.id);
    const heldShort = sharesOf(getBook(ctx), 'shorts', mem.hedge.id);
    if (!hs || heldShort < LOT) {
      mem.hedge = null;
    } else {
      const price = num(hs.price);
      const r1 = ret1Of(hs);
      const entry = num(mem.hedge.entry, price);
      const age = tick - num(mem.hedge.tick, tick);
      const shouldCover = !stress || price <= entry * 0.94 || price >= entry * 1.06 || r1 >= 0.02 || age >= 8;
      if (shouldCover) {
        const r = coverAll(ctx, hs);
        if (r) {
          actions.push({ side: 'cover', stockId: hs.id, qty: r.qty });
          mem.hedge = null;
          mem.exitAt[hs.id] = tick;
          mem.cooldownUntil = tick + 2;
        }
      }
    }
  }

  // 高 Beta 排序（用于选择对冲空头）
  const betaRanked = stocks
    .map((s) => ({ s, beta: betas.get(s.id) }))
    .sort((a, b) => b.beta - a.beta || cmpId(a.s.id, b.s.id));
  if (!mem.hedge && stress && tick >= num(mem.cooldownUntil, 0)) {
    // 做空 Beta 最高的标的（避开刚回补的冷却标的）；5% NAV、总融券敞口 ≤ 8% NAV
    const cand = betaRanked.find((x) => tick - num(mem.exitAt[x.s.id], -99) >= 4);
    if (cand) {
      const b = getBook(ctx);
      const r = shortValue(ctx, cand.s, b.nav * 0.05, {
        navFrac: 0.05, liqFrac: 0.025, maxGrossFrac: 0.08, cashFrac: 0.2, maxShares: 3000,
      });
      if (r) {
        actions.push({ side: 'short', stockId: cand.s.id, qty: r.qty });
        mem.hedge = { id: cand.s.id, entry: num(r.price) > 0 ? num(r.price) : num(cand.s.price), tick };
      }
    }
  }

  // 5) 防御性低 Beta 多头：Beta 最低的 2 只（收益样本 ≥4），常态各 16% NAV，压力期各 8%
  const longs = stocks
    .filter((s) => rets.get(s.id).length >= 4)
    .sort(
      (a, b) =>
        betas.get(a.id) - betas.get(b.id) ||
        rvMap.get(a.id) - rvMap.get(b.id) ||
        cmpId(a.id, b.id),
    )
    .slice(0, 2);
  const longIds = new Set(longs.map((s) => s.id));
  const longTargetFrac = stress ? 0.08 : 0.16;
  const rebalance = !mem.lastRebalance || tick - num(mem.lastRebalance, 0) >= 3 || mem.lastStress !== stress || tick === 1;
  if (rebalance) {
    mem.lastRebalance = tick;
    mem.lastStress = stress;
  }

  // 卖出：非防御组合持仓在调仓/压力期清出；防御持仓超配（目标 125% 以上）减持
  for (const s of stocks) {
    const held = sharesOf(getBook(ctx), 'holdings', s.id);
    if (held < LOT) continue;
    const price = num(s.price);
    const val = held * price;
    if (!longIds.has(s.id)) {
      if (rebalance || stress) {
        const r = sellAll(ctx, s);
        if (r) {
          actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
          mem.exitAt[s.id] = tick;
        }
      }
      continue;
    }
    const target = getBook(ctx).nav * longTargetFrac;
    if (val > target * 1.25) {
      const qty = lotFloor(Math.min(val - target, val) / price);
      if (qty >= LOT) {
        const r = sellShares(ctx, s, qty);
        if (r) actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
      }
    }
  }

  // 买入：防御标的低配补足（首次、调仓日或偏离超过 50% 时），单笔不超过 8% NAV
  for (const s of longs) {
    if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const b = getBook(ctx);
    const val = sharesOf(b, 'holdings', s.id) * num(s.price);
    const target = b.nav * longTargetFrac;
    const gap = target - val;
    if (gap < Math.max(target * 0.2, b.nav * 0.015)) continue;
    if (!rebalance && gap < target * 0.5) continue;
    const r = buyValue(ctx, s, Math.min(gap, b.nav * 0.08), { navFrac: 0.08, liqFrac: 0.025, maxShares: 3000 });
    if (r) actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
  }
  return actions;
}

// ===========================================================================
// 六、融券做空（4）——本组只调用 ctx.short / ctx.cover，不主动做多
// ===========================================================================

// 23. 基本面做空：做空“价格显著高于 refPrice（≥12% 溢价）且买盘不强/资金流出”的
//     虚高标的。空头最多 2 只、每只约 9% NAV、总敞口 ≤22% NAV；估值回归到参考
//     价值附近（溢价 ≤3%）、资金面转强、较入场上涨 7.5% 止损或持有满 30 tick 回补。
function actShortFundamentals(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'short_fundamentals');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const byId = {};
  for (const s of stocks) byId[s.id] = s;

  // 1) 回补管理
  const book = getBook(ctx);
  for (const sid of Object.keys(book.shorts)) {
    if (sharesOf(book, 'shorts', sid) < LOT) continue;
    const s = byId[sid];
    if (!s) continue;
    const price = num(s.price);
    const ref = num(s.refPrice);
    const ratio = ref > 0 ? price / ref : 1;
    const flow = flowRatioOf(s);
    const r1 = ret1Of(s);
    const st = mem.pos[sid] || null;
    const stop = st ? num(st.entry) * 1.075 : 0;
    const age = st ? tick - num(st.tick, tick) : 0;
    let cover = false;
    let reason = '';
    if (st && st.closing) {
      cover = true;
      reason = 'closing';
    } else if (ref > 0 && ratio <= 1.03) {
      cover = true;
      reason = 'value'; // 估值回归合理
    } else if (flow >= 0.3 && r1 > 0.015) {
      cover = true;
      reason = 'flow'; // 资金面转强
    } else if (stop > 0 && price >= stop) {
      cover = true;
      reason = 'stop';
    } else if (st && age >= 30) {
      cover = true;
      reason = 'time';
    }
    if (cover) {
      const r = coverAll(ctx, s);
      if (r) {
        actions.push({ side: 'cover', stockId: sid, qty: r.qty });
        if (sharesOf(getBook(ctx), 'shorts', sid) < LOT) {
          delete mem.pos[sid];
          mem.exitAt[sid] = tick;
          mem.lastCoverReason = { id: sid, reason, tick };
        } else if (st) {
          st.closing = true;
        }
      }
    }
  }

  // 2) 开空：最多 2 个空仓
  const bookNow = getBook(ctx);
  const openShorts = Object.keys(bookNow.shorts).filter((id) => sharesOf(bookNow, 'shorts', id) >= LOT);
  if (openShorts.length >= 2) return actions;
  const cands = [];
  for (const s of stocks) {
    if (openShorts.includes(s.id)) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 4) continue;
    const ref = num(s.refPrice);
    const price = num(s.price);
    if (!(ref > 0) || !(price > 0)) continue;
    const ratio = price / ref;
    const flow = flowRatioOf(s);
    const r1 = ret1Of(s);
    // 溢价 ≥ 12%，买盘不强或净流出，且最新 tick 未大涨（不接逼空）
    if (ratio >= 1.12 && flow <= 0.08 && r1 < 0.03) {
      cands.push({ s, ratio, flow, score: ratio - 1 + 0.08 * -flow });
    }
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (openShorts.length + opened >= 2) break;
    const b = getBook(ctx);
    const r = shortValue(ctx, c.s, b.nav * 0.09, {
      navFrac: 0.09, liqFrac: 0.025, maxGrossFrac: 0.22, cashFrac: 0.3, maxShares: 3000,
    });
    if (r) {
      actions.push({ side: 'short', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = {
        entry: num(r.price) > 0 ? num(r.price) : num(c.s.price),
        tick,
        ratio: c.ratio,
      };
      opened++;
    }
  }
  return actions;
}

// 24. 动量破位做空：价格跌破前 10 tick 最低价、5/10 tick 均线空头排列且动量为负时
//     顺势开空（每只 9% NAV、最多 2 只、总敞口 ≤24% NAV）。空头盈利后自最低点反弹
//     超过 max(1.5%, 1.0×波动) 止盈，或较入场上涨 6%、收复 5 tick 均线、持有满
//     25 tick 时回补。使用 10 tick 低点而非长周期低点，以适应温和震荡行情。
function actShortMomentumBreakdown(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'short_momentum_breakdown');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const byId = {};
  for (const s of stocks) byId[s.id] = s;

  // 1) 回补管理
  const book = getBook(ctx);
  for (const sid of Object.keys(book.shorts)) {
    if (sharesOf(book, 'shorts', sid) < LOT) continue;
    const s = byId[sid];
    if (!s) continue;
    const p = seriesOf(s);
    const price = num(s.price);
    const r1 = ret1Of(s);
    const st = mem.pos[sid] || null;
    const ma5 = p.length >= 5 ? avg(p.slice(-5)) : null;
    const ma10 = p.length >= 10 ? avg(p.slice(-10)) : null;
    let exit = false;
    if (st) {
      if (st.closing) exit = true;
      st.low = Math.min(num(st.low, price), price); // 持仓期最低价（空头盈利峰值）
      st.peak = Math.max(num(st.peak, price), price); // 持仓期反弹高点
      const low = Math.max(0.01, num(st.low, price));
      const reboundFromLow = price / low - 1;
      if (reboundFromLow >= Math.max(0.015, 1.0 * volOf(s))) exit = true; // 空头止盈
      if (price >= num(st.entry) * 1.06) exit = true; // 止损
      if (r1 > 0.02 && ma5 != null && price > ma5) exit = true; // 强势收复短均线
      if (tick - num(st.tick, tick) >= 25) exit = true; // 时间止损
    }
    // 无状态兜底：强势反弹并收复 5/10 tick 均线
    if (ma5 != null && ma10 != null && price > ma5 && price > ma10 && r1 > 0.012) exit = true;
    if (exit) {
      const r = coverAll(ctx, s);
      if (r) {
        actions.push({ side: 'cover', stockId: sid, qty: r.qty });
        if (sharesOf(getBook(ctx), 'shorts', sid) < LOT) {
          delete mem.pos[sid];
          mem.exitAt[sid] = tick;
        } else if (st) {
          st.closing = true;
        }
      }
    }
  }

  // 2) 开空：最多 2 个空仓
  const bookNow = getBook(ctx);
  const openShorts = Object.keys(bookNow.shorts).filter((id) => sharesOf(bookNow, 'shorts', id) >= LOT);
  if (openShorts.length >= 2) return actions;
  const cands = [];
  for (const s of stocks) {
    if (openShorts.includes(s.id)) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 4) continue;
    const p = seriesOf(s);
    if (p.length < 8) continue;
    const price = num(s.price);
    const prev = p.slice(0, -1);
    const lo = minOf(prev.slice(-10));
    const ma5 = avg(p.slice(-5));
    const ma10 = avg(p.slice(-10));
    const mom = momentumOf(s);
    const r1 = ret1Of(s);
    // 破位：跌破前 10 tick 最低 + 空头排列 + 动量向下 + 最新 tick 未明显反弹
    if (price < lo * 0.999 && ma5 < ma10 && mom < -0.002 && r1 < 0.004) {
      const flow = flowRatioOf(s);
      if (flow < 0.25) cands.push({ s, score: (lo - price) / lo + -mom + 0.02 * -flow });
    }
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (openShorts.length + opened >= 2) break;
    const b = getBook(ctx);
    const r = shortValue(ctx, c.s, b.nav * 0.09, {
      navFrac: 0.09, liqFrac: 0.025, maxGrossFrac: 0.24, cashFrac: 0.3, maxShares: 3000,
    });
    if (r) {
      actions.push({ side: 'short', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = {
        entry: num(r.price) > 0 ? num(r.price) : num(c.s.price),
        low: num(c.s.price),
        peak: num(c.s.price),
        tick,
      };
      opened++;
    }
  }
  return actions;
}

// 25. 拥挤反转做空：寻找短期暴涨（动量 ≥2% 或本轮 ≥8%）、处于布林上轨/RSI 超买
//     的高位股，在其出现首次转弱（收跌/卖盘反超/跌破 3 tick 均线）时开空（每只
//     8.5% NAV、最多 2 只、总敞口 ≤22% NAV）。空头在拥挤瓦解（加速下跌/跌破 5 tick
//     均线/达到 -3.5% 回撤目标）止盈，价格较入场再涨 6.5% 止损，或持有满 18 tick 回补。
function actShortCrowdingReversal(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'short_crowding_reversal');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];
  const byId = {};
  for (const s of stocks) byId[s.id] = s;

  // 1) 回补管理
  const book = getBook(ctx);
  for (const sid of Object.keys(book.shorts)) {
    if (sharesOf(book, 'shorts', sid) < LOT) continue;
    const s = byId[sid];
    if (!s) continue;
    const p = seriesOf(s);
    const price = num(s.price);
    const r1 = ret1Of(s);
    const ma5 = p.length >= 5 ? avg(p.slice(-5)) : null;
    const b = bollOf(p, 20);
    const st = mem.pos[sid] || null;
    let exit = false;
    if (st) {
      if (st.closing) exit = true;
      st.high = Math.max(num(st.high, price), price);
      if (price >= num(st.entry) * 1.065) exit = true; // 继续逼空，止损
      if (ma5 != null && price < ma5 && r1 <= -0.012) exit = true; // 跌破短均线且加速下行
      if (r1 <= -0.025) exit = true; // 拥挤瓦解，空头止盈
      if (num(st.high, price) > 0 && price <= num(st.high, price) * 0.965 && price < num(st.entry)) exit = true; // 自高点回撤
      if (tick - num(st.tick, tick) >= 18) exit = true;
    } else {
      if (r1 <= -0.02) exit = true;
      if (b && b.z < 0.5) exit = true;
    }
    if (exit) {
      const r = coverAll(ctx, s);
      if (r) {
        actions.push({ side: 'cover', stockId: sid, qty: r.qty });
        if (sharesOf(getBook(ctx), 'shorts', sid) < LOT) {
          delete mem.pos[sid];
          mem.exitAt[sid] = tick;
        } else if (st) {
          st.closing = true;
        }
      }
    }
  }

  // 2) 开空：最多 2 个空仓
  const bookNow = getBook(ctx);
  const openShorts = Object.keys(bookNow.shorts).filter((id) => sharesOf(bookNow, 'shorts', id) >= LOT);
  if (openShorts.length >= 2) return actions;
  const cands = [];
  for (const s of stocks) {
    if (openShorts.includes(s.id)) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 3) continue;
    const p = seriesOf(s);
    if (p.length < 9) continue;
    const price = num(s.price);
    const r1 = ret1Of(s);
    const rr = retRoundOf(s);
    const mom = momentumOf(s);
    const b = bollOf(p, 20);
    const rsi = rsiOf(p, 7);
    if (!b || rsi == null) continue;
    const flow = flowRatioOf(s);
    const ma3 = avg(p.slice(-3));
    // 拥挤：短期暴涨 / 本轮大涨 / 超买且远离上轨
    const crowded = mom >= 0.02 || rr >= 0.08 || (rsi >= 78 && b.z >= 1.6);
    // 转弱：最新 tick 收跌、卖盘反超、或跌破 3 tick 均线
    const reversal = r1 <= -0.003 || flow <= -0.12 || price < ma3;
    // 高位区：必须已显著超买（z ≥ 1.5 或 RSI ≥ 75），不在上涨中途摸顶
    const highZone = b.z >= 1.5 || rsi >= 75;
    if (crowded && reversal && highZone) {
      cands.push({ s, score: rr * 2 + mom + Math.max(0, b.z) * 0.02 + (r1 < 0 ? 0.02 : 0) });
    }
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (openShorts.length + opened >= 2) break;
    const b = getBook(ctx);
    const r = shortValue(ctx, c.s, b.nav * 0.085, {
      navFrac: 0.085, liqFrac: 0.025, maxGrossFrac: 0.22, cashFrac: 0.3, maxShares: 3000,
    });
    if (r) {
      actions.push({ side: 'short', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = {
        entry: num(r.price) > 0 ? num(r.price) : num(c.s.price),
        high: num(c.s.price),
        tick,
      };
      opened++;
    }
  }
  return actions;
}

// 26. 事件驱动做空：① 中国石油等 special='cnpc' 标的首次出现后，在弱势中建立
//     12% NAV 事件空头，跌至 -25% 止盈、反弹 +7% 止损、或特殊属性消失时回补，
//     回补冷却后可再次入场；② 突发利空闪崩（单 tick 跌 ≥4.5% 且主动卖盘显著）
//     时顺势开空 8% NAV，卖压衰竭/反弹/到期即回补；③ 次新首日破发小仓位做空。
//     始终最多 2 个非 special 空仓，总融券敞口 ≤30% NAV，只调用 short/cover。
function actShortEventDriven(ctx) {
  const all = stocksOf(ctx);
  const mem = stateOf(ctx, 'short_event_driven');
  if (!mem || !all.length) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  if (!mem.known || typeof mem.known !== 'object') mem.known = {};
  const actions = [];

  // 首次调用只登记存量公司（不把已上市公司当作新事件）
  if (!mem.initialized) {
    mem.initialized = true;
    for (const s of all) mem.known[s.id] = true;
    return actions;
  }
  const byId = {};
  for (const s of all) byId[s.id] = s;

  // 1) 管理存量事件空头
  const book = getBook(ctx);
  for (const sid of Object.keys(book.shorts)) {
    if (sharesOf(book, 'shorts', sid) < LOT) continue;
    const s = byId[sid];
    if (!s) continue;
    const st = mem.pos[sid] || null;
    const price = num(s.price);
    const r1 = ret1Of(s);
    const age = st ? tick - num(st.tick, tick) : 0;
    let exit = false;
    if (st) {
      if (st.closing) exit = true;
      if (st.kind === 'cnpc') {
        // 中国石油：持续重挫，达到 -25% 止盈、反弹 +7% 止损、或 special 属性消失
        if (price <= num(st.entry) * 0.75) exit = true;
        if (price >= num(st.entry) * 1.07 || r1 >= 0.03) exit = true;
        if (s.special !== 'cnpc') exit = true;
      } else {
        // 利空冲击 / 次新破发：卖压衰竭、反弹、快速止盈或短周期到期
        if (st.kind === 'shock') {
          if (age >= 4 || r1 >= 0.006 || flowRatioOf(s) >= 0.05 || price >= num(st.entry) * 1.055) exit = true;
          if (price <= num(st.entry) * 0.9 && age >= 1) exit = true;
        } else if (st.kind === 'ipo_fade') {
          if (age >= 3 || r1 >= 0.01 || price >= num(st.entry) * 1.05 || price <= num(st.entry) * 0.93) exit = true;
        }
      }
    } else {
      // 无状态兜底
      if (s.special === 'cnpc' || r1 >= 0.02) exit = true;
      if (age >= 4) exit = true;
    }
    if (exit) {
      const r = coverAll(ctx, s);
      if (r) {
        actions.push({ side: 'cover', stockId: sid, qty: r.qty });
        if (sharesOf(getBook(ctx), 'shorts', sid) < LOT) {
          delete mem.pos[sid];
          mem.exitAt[sid] = tick;
        } else if (st) {
          st.closing = true;
        }
      }
    }
  }

  const bookNow = getBook(ctx);
  const openIds = Object.keys(bookNow.shorts).filter((id) => sharesOf(bookNow, 'shorts', id) >= LOT);
  const nonSpecialOpen = openIds.filter((id) => byId[id] && byId[id].special !== 'cnpc');
  const hasCnpcShort = openIds.some((id) => byId[id] && byId[id].special === 'cnpc');

  // 2) 新上市登记：非 special 次新首日破发（跌幅 ≥2%）时小仓位做空
  const newIds = [];
  for (const s of all) {
    if (mem.known[s.id]) continue;
    mem.known[s.id] = true;
    newIds.push(s);
  }
  for (const s of newIds) {
    if (s.special === 'cnpc') continue; // 中国石油由下方“弱势事件空头”逻辑处理，不追首日强势
    if (openIds.includes(s.id) || nonSpecialOpen.length >= 2) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const p = seriesOf(s);
    if (p.length <= 3 && ret1Of(s) <= -0.02) {
      const b = getBook(ctx);
      const r = shortValue(ctx, s, b.nav * 0.06, {
        navFrac: 0.06, liqFrac: 0.03, maxGrossFrac: 0.30, cashFrac: 0.25, maxShares: 3000,
      });
      if (r) {
        actions.push({ side: 'short', stockId: s.id, qty: r.qty });
        mem.pos[s.id] = { kind: 'ipo_fade', entry: num(r.price) > 0 ? num(r.price) : num(s.price), tick };
        nonSpecialOpen.push(s.id);
        openIds.push(s.id);
      }
    }
  }

  // 3) special='cnpc' 事件空头：已上市且当前弱势（最新 tick 未明显上涨）时开空/再入场
  for (const s of all) {
    if (s.special !== 'cnpc' || hasCnpcShort) continue;
    if (openIds.includes(s.id)) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
    if (ret1Of(s) >= 0.02) continue;
    const b = getBook(ctx);
    const r = shortValue(ctx, s, b.nav * 0.12, {
      navFrac: 0.12, liqFrac: 0.03, maxGrossFrac: 0.30, cashFrac: 0.35, maxShares: 3000,
    });
    if (r) {
      actions.push({ side: 'short', stockId: s.id, qty: r.qty });
      mem.pos[s.id] = { kind: 'cnpc', entry: num(r.price) > 0 ? num(r.price) : num(s.price), tick };
      openIds.push(s.id);
      break;
    }
  }

  // 4) 突发利空闪崩：单 tick 跌幅 ≥4.5% 且主动卖盘占优 → 顺势追空 8% NAV
  //    已上市老股需要足够历史；次新股（历史 ≤3）跌幅 ≥2% 也算事件，由上面/下面统一处理
  if (nonSpecialOpen.length < 2) {
    const cands = [];
    for (const s of all) {
      if (s.special === 'cnpc') continue;
      if (openIds.includes(s.id)) continue;
      if (tick - num(mem.exitAt[s.id], -99) < 3) continue;
      const p = seriesOf(s);
      const r1 = ret1Of(s);
      const flow = flowRatioOf(s);
      if (p.length <= 3) {
        if (r1 <= -0.02 && r1 >= -0.1) cands.push({ s, score: -r1 + 0.05, kind: 'ipo_fade', pct: 0.06 });
        continue;
      }
      if (p.length < 6) continue;
      if (r1 <= -0.045 && r1 >= -0.11 && flow <= -0.2) {
        cands.push({ s, score: -r1 + -flow * 0.05, kind: 'shock', pct: 0.08 });
      }
    }
    cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
    for (const c of cands) {
      if (nonSpecialOpen.length >= 2) break;
      const b = getBook(ctx);
      const r = shortValue(ctx, c.s, b.nav * c.pct, {
        navFrac: c.pct, liqFrac: 0.03, maxGrossFrac: 0.30, cashFrac: 0.25, maxShares: 3000,
      });
      if (r) {
        actions.push({ side: 'short', stockId: c.s.id, qty: r.qty });
        mem.pos[c.s.id] = { kind: c.kind, entry: num(r.price) > 0 ? num(r.price) : num(c.s.price), tick };
        nonSpecialOpen.push(c.s.id);
        openIds.push(c.s.id);
      }
    }
  }
  return actions;
}

// ===========================================================================
// 七、情绪与博弈（4）
// ===========================================================================

// 27. 羊群追涨：捕捉“上涨 + 买盘占优 + 成交量不萎缩”的羊群效应，在情绪升温
//     初期追涨最强的 1~2 只（每只不超过 9% NAV）；阈值按温和行情校准（单 tick
//     涨 0.35% 级别即可入场），情绪退潮（转跌、买盘转负、量能萎缩）、自峰值
//     回撤、持有满 4 tick 或止损 -4.5% 即离场。
function actHerdChasing(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'herd_chasing');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.volHist || typeof mem.volHist !== 'object') mem.volHist = {};
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];

  // 记录成交量基准（每只股票最近 10 个 tick）
  for (const s of stocks) {
    const vol = totalVolumeOf(s);
    if (vol > 0) {
      const arr = mem.volHist[s.id] || (mem.volHist[s.id] = []);
      arr.push(vol);
      if (arr.length > 10) arr.shift();
    }
  }

  // 1) 持仓管理：情绪退潮 / 量能萎缩 / 峰值回撤 / 到期 / 止损
  for (const sid of Object.keys(mem.pos)) {
    const s = stocks.find((x) => x.id === sid);
    const st = mem.pos[sid];
    const held = sharesOf(getBook(ctx), 'holdings', sid);
    if (!s || held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const price = num(s.price);
    const r1 = ret1Of(s);
    const flow = flowRatioOf(s);
    st.peak = Math.max(num(st.peak, price), price);
    const age = tick - num(st.tick, tick);
    const vol = totalVolumeOf(s);
    const hist = mem.volHist[s.id] || [];
    const base = hist.length >= 5 ? avg(hist.slice(0, -1)) : 0;
    // 追涨资金退潮：最新 tick 转跌、买盘转负、或量能跌回基准 65% 以下
    const fading = r1 <= -0.006 || flow < -0.03 || (base > 0 && vol < base * 0.65);
    const trail = price < st.peak * (1 - Math.max(0.025, 0.8 * volOf(s)));
    if (fading || trail || age >= 4 || price <= num(st.entry) * 0.955) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: sid, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
      }
    }
  }

  // 2) 入场：羊群效应打分
  const cands = [];
  for (const s of stocks) {
    if (mem.pos[s.id] || sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
    const p = seriesOf(s);
    if (p.length < 4) continue;
    const r1 = ret1Of(s);
    const flow = flowRatioOf(s);
    const mom = momentumOf(s);
    const vol = totalVolumeOf(s);
    const hist = mem.volHist[s.id] || [];
    const base = hist.length >= 5 ? avg(hist.slice(0, -1)) : 0;
    const surge = base > 0 ? vol / base : 1;
    // 羊群：上涨 + 买盘占优 + 成交不萎缩；阈值贴合温和行情（0.35% 级别即可触发），涨幅过高（>9%）不追
    const herd =
      r1 >= Math.max(0.0035, 0.35 * volOf(s)) &&
      r1 <= 0.09 &&
      flow >= 0.08 &&
      mom > 0 &&
      (base === 0 || surge >= 0.95);
    if (herd) cands.push({ s, score: r1 * 10 + flow * 2 + Math.min(2, surge) });
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (opened >= 2) break;
    const b = getBook(ctx);
    const add = Math.min(b.nav * 0.12, b.nav * 0.09);
    const r = buyValue(ctx, c.s, add, { navFrac: 0.12, liqFrac: 0.03, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = {
        entry: num(r.price) > 0 ? num(r.price) : num(c.s.price),
        peak: num(c.s.price),
        tick,
      };
      opened++;
    }
  }
  return actions;
}

// 28. 恐慌抄底：用“下跌广度 ≥40% 且等权平均跌幅 ≥0.3%”或“平均跌幅 ≥0.9%”识别
//     全市场恐慌/普跌，在恐慌当日买入流动性最好的两只超跌股（各 12% NAV）；反弹 +3%、
//     企稳收涨、或持有满 5 tick 兑现，较成本再跌 4.5% 止损。只在恐慌日出手，平时空仓。
function actPanicBuying(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'panic_buying');
  if (!mem || stocks.length < 3) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];

  // 市场恐慌度量：本轮累计下跌深度 + 快速下跌广度 + 近期高点回撤广度（适配本引擎无随机游走的行情）
  let down = 0;
  let sumR = 0;
  let deep = 0;
  let sumRR = 0;
  let drawdownCount = 0;
  const stats = [];
  for (const s of stocks) {
    const r1 = ret1Of(s);
    const rr = retRoundOf(s);
    const p = seriesOf(s);
    const recent = p.slice(-12);
    const hi = recent.length ? Math.max(...recent) : num(s.price);
    const dd = hi > 0 ? num(s.price) / hi - 1 : 0;
    stats.push({ s, r1, rr, dd });
    sumR += r1;
    sumRR += rr;
    if (r1 < -0.004) down++;
    if (rr <= -0.015) deep++;
    if (dd <= -0.012 || r1 <= -0.006) drawdownCount++;
  }
  const mktRet = sumR / stocks.length;
  const breadth = down / stocks.length;
  const avgRR = sumRR / stocks.length;
  const deepBreadth = deep / stocks.length;
  const drawdownBreadth = drawdownCount / stocks.length;
  // 无随机游走行情下，用本轮累计回撤 / 深度下跌家数 / 高点回撤广度作为恐慌代理
  const panic = avgRR <= -0.008 || deepBreadth >= 0.18 || drawdownBreadth >= 0.35 || (breadth >= 0.3 && mktRet <= -0.001);
  const hadPositions = Object.keys(mem.pos).length > 0;

  // 1) 持仓管理：反弹兑现 / 企稳 / 到期 / 止损
  for (const sid of Object.keys(mem.pos)) {
    const s = stocks.find((x) => x.id === sid);
    const st = mem.pos[sid];
    const held = sharesOf(getBook(ctx), 'holdings', sid);
    if (!s || held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const price = num(s.price);
    const r1 = ret1Of(s);
    const age = tick - num(st.tick, tick);
    const rebound = price >= num(st.entry) * 1.03 || (age >= 2 && r1 >= 0.012) || age >= 5;
    const stop = price <= num(st.entry) * 0.955;
    if (rebound || stop) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: sid, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
      }
    }
  }

  // 2) 恐慌日抄底：只在本 tick 之前空仓时入场，选流动性最好的两只超跌股
  if (panic && !hadPositions) {
    const picks = stats
      .filter((x) => (x.rr <= -0.004 || x.r1 <= -0.002 || x.dd <= -0.012) && x.rr > -0.3 && num(x.s.liquidity) > 0)
      .sort((a, b) => a.rr - b.rr || num(b.s.liquidity) - num(a.s.liquidity) || cmpId(a.s.id, b.s.id))
      .slice(0, 2);
    for (const { s } of picks) {
      if (mem.pos[s.id]) continue;
      if (tick - num(mem.exitAt[s.id], -99) < 3) continue;
      const b = getBook(ctx);
      const r = buyValue(ctx, s, b.nav * 0.12, { navFrac: 0.12, liqFrac: 0.03, maxShares: 3000 });
      if (r) {
        actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
        mem.pos[s.id] = { entry: num(r.price) > 0 ? num(r.price) : num(s.price), tick };
      }
    }
    if (Object.keys(mem.pos).length) mem.lastPanicTick = tick;
  }
  return actions;
}

// 29. 新闻/传闻情绪：捕捉“消息面脉冲”——单 tick 涨幅明显强于日常波动、显著强于
//     前一 tick、成交不萎缩且买盘为正（温和行情下 0.8% 级别即可入场）；不追已连续
//     大涨者。传闻行情持有最多 3 tick，一旦放量滞涨、冲高回落、转跌或出现反向卖盘
//     立即离场，避免传闻被证伪。
function actNewsRumorSentiment(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'news_rumor_sentiment');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.volHist || typeof mem.volHist !== 'object') mem.volHist = {};
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  const actions = [];

  // 成交量基准
  for (const s of stocks) {
    const vol = totalVolumeOf(s);
    if (vol > 0) {
      const arr = mem.volHist[s.id] || (mem.volHist[s.id] = []);
      arr.push(vol);
      if (arr.length > 12) arr.shift();
    }
  }

  // 1) 传闻证实/证伪：转跌、买盘反转、放量冲高回落、量能萎缩或到期即离场
  for (const sid of Object.keys(mem.pos)) {
    const s = stocks.find((x) => x.id === sid);
    const st = mem.pos[sid];
    const held = sharesOf(getBook(ctx), 'holdings', sid);
    if (!s || held < LOT) {
      delete mem.pos[sid];
      continue;
    }
    const price = num(s.price);
    const r1 = ret1Of(s);
    const flow = flowRatioOf(s);
    st.peak = Math.max(num(st.peak, price), price);
    const age = tick - num(st.tick, tick);
    const vol = totalVolumeOf(s);
    const hist = mem.volHist[s.id] || [];
    const base = hist.length >= 6 ? avg(hist.slice(0, -1)) : 0;
    // 传闻被证伪/退潮：转跌、买盘大幅反转、或自高点回落
    const denial =
      r1 <= -0.006 ||
      flow <= -0.08 ||
      (st.peak > num(st.entry) * 1.02 && price <= st.peak * 0.975);
    const faded = age >= 3 || (base > 0 && vol < base * 0.6 && age >= 1);
    if (denial || faded || price <= num(st.entry) * 0.945 || age >= 5) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: sid, qty: r.qty });
        delete mem.pos[sid];
        mem.exitAt[sid] = tick;
      }
    }
  }

  // 2) 入场：突发消息脉冲
  const cands = [];
  for (const s of stocks) {
    if (mem.pos[s.id] || sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
    if (tick - num(mem.exitAt[s.id], -99) < 3) continue;
    const p = seriesOf(s);
    if (p.length < 4) continue;
    const r1 = ret1Of(s);
    const v = volOf(s);
    const flow = flowRatioOf(s);
    const prevR1 = p[p.length - 2] / p[p.length - 3] - 1;
    const volNow = totalVolumeOf(s);
    const hist = mem.volHist[s.id] || [];
    const base = hist.length >= 6 ? avg(hist.slice(0, -1)) : 0;
    const volSurge = base > 0 ? volNow / base : 0;
    // 消息/传闻脉冲：单 tick 小幅放量上冲，或 3 tick 累计形成脉冲；要求资金流转正、量能不缩
    const p3 = p.length >= 4 ? p[p.length - 1] / p[p.length - 4] - 1 : r1;
    const tickBurst = r1 >= Math.max(0.0025, 0.35 * v) && r1 > prevR1 + 0.0008;
    const rumorPulse = p3 >= 0.008 && r1 > 0 && p[p.length - 1] >= p[p.length - 2];
    const shock =
      (tickBurst || rumorPulse) &&
      r1 <= 0.095 &&
      flow >= 0.02 &&
      (base === 0 || volSurge >= 0.85) &&
      retRoundOf(s) <= 0.095;
    if (shock) {
      cands.push({
        s,
        score: r1 * 10 + flow * 2 + Math.min(1.5, volSurge) + (retRoundOf(s) < 0.1 ? 0.3 : 0),
      });
    }
  }
  cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
  let opened = 0;
  for (const c of cands) {
    if (opened >= 2) break;
    const b = getBook(ctx);
    const r = buyValue(ctx, c.s, b.nav * 0.10, { navFrac: 0.10, liqFrac: 0.03, maxShares: 3000 });
    if (r) {
      actions.push({ side: 'buy', stockId: c.s.id, qty: r.qty });
      mem.pos[c.s.id] = {
        entry: num(r.price) > 0 ? num(r.price) : num(c.s.price),
        peak: num(c.s.price),
        tick,
      };
      opened++;
    }
  }
  return actions;
}

// 30. 过热派发：① 在“情绪升温但未过热”（温和上涨、站上 10 tick 均线、RSI 48~74、
//     资金流为正）时吸筹，单票 8% NAV、最多 2 只；持仓进入过热区（本轮 ≥16% /
//     z ≥2 / RSI ≥78 / 天量）且出现滞涨、资金流出或冲高回落时派发离场，极端过热
//     （本轮 ≥24% 或 RSI ≥85）直接清仓。② 若空仓时出现“高位过热 + 放量转弱”
//     的派发破位，则用小仓位（7% NAV）做空，止盈 -8%、止损 +6%、买盘重新接管或
//     持有满 8 tick 时回补。
function actOverheatDistribution(ctx) {
  const stocks = stocksOf(ctx).filter((s) => s.special !== 'cnpc');
  const mem = stateOf(ctx, 'overheat_distribution');
  if (!mem || !stocks.length) return [];
  const tick = tickMem(mem);
  if (!mem.pos || typeof mem.pos !== 'object') mem.pos = {};
  if (!mem.shortPos || typeof mem.shortPos !== 'object') mem.shortPos = {};
  if (!mem.exitAt || typeof mem.exitAt !== 'object') mem.exitAt = {};
  if (!mem.volHist || typeof mem.volHist !== 'object') mem.volHist = {};
  const actions = [];

  // 成交量基准
  for (const s of stocks) {
    const vol = totalVolumeOf(s);
    if (vol > 0) {
      const arr = mem.volHist[s.id] || (mem.volHist[s.id] = []);
      arr.push(vol);
      if (arr.length > 10) arr.shift();
    }
  }

  // 逐股计算情绪/过热指标
  const info = new Map();
  for (const s of stocks) {
    const p = seriesOf(s);
    if (p.length < 8) continue;
    const b = bollOf(p, 20);
    const rsi = rsiOf(p, 7);
    if (!b || rsi == null) continue;
    const price = num(s.price);
    const volNow = totalVolumeOf(s);
    const hist = mem.volHist[s.id] || [];
    const base = hist.length >= 6 ? avg(hist.slice(0, -1)) : 0;
    const volSurge = base > 0 ? volNow / base : 1;
    const rr = retRoundOf(s);
    const r1 = ret1Of(s);
    const flow = flowRatioOf(s);
    const mom = momentumOf(s);
    // 过热：本轮暴涨 / 远离均线 / RSI 超买 / 天量拉升
    const overheat = rr >= 0.16 || b.z >= 2.0 || rsi >= 78 || (rr >= 0.10 && volSurge >= 1.8);
    const crack = r1 <= -0.004 || flow <= -0.12 || (rsi >= 78 && flow < 0.05);
    info.set(s.id, { s, p, price, b, rsi, rr, r1, flow, mom, volSurge, overheat, crack });
  }

  // 1) 派发：持仓过热且滞涨/资金流出/冲高回落，或极端过热时直接卖出
  for (const s of stocks) {
    const held = sharesOf(getBook(ctx), 'holdings', s.id);
    if (held < LOT) continue;
    const it = info.get(s.id);
    if (!it) continue;
    const st = mem.pos[s.id] || null;
    const ma10 = it.p.length >= 10 ? avg(it.p.slice(-10)) : avg(it.p);
    let exit = false;
    let why = '';
    if (it.overheat && it.crack) {
      exit = true;
      why = 'distribute';
    }
    if (it.rr >= 0.24 || it.rsi >= 85) {
      exit = true;
      why = 'blowoff';
    }
    if (it.price < ma10 * 0.965) {
      exit = true;
      why = 'trend';
    }
    if (st && it.price <= num(st.entry) * 0.91) {
      exit = true;
      why = 'stop';
    }
    if (exit) {
      const r = sellAll(ctx, s);
      if (r) {
        actions.push({ side: 'sell', stockId: s.id, qty: r.qty });
        delete mem.pos[s.id];
        mem.exitAt[s.id] = tick;
        mem.lastDistribute = { id: s.id, why, tick };
      }
    }
  }

  // 2) 做空持仓（过热派发破位）管理：止盈/止损/买盘重新接管/到期
  for (const sid of Object.keys(mem.shortPos)) {
    const s = stocks.find((x) => x.id === sid);
    const st = mem.shortPos[sid];
    if (!s || sharesOf(getBook(ctx), 'shorts', sid) < LOT) {
      delete mem.shortPos[sid];
      continue;
    }
    const it = info.get(sid);
    const price = num(s.price);
    const age = tick - num(st.tick, tick);
    let cover = false;
    let why = '';
    if (!it) {
      cover = true;
    } else {
      if (price <= num(st.entry) * 0.92) {
        cover = true;
        why = 'take';
      }
      if (price >= num(st.entry) * 1.06) {
        cover = true;
        why = 'stop';
      }
      if (it.r1 >= 0.01 || it.flow >= 0.15) {
        cover = true;
        why = 'bid';
      }
      if (age >= 8) {
        cover = true;
        why = 'time';
      }
    }
    if (cover) {
      const r = coverAll(ctx, s);
      if (r) {
        actions.push({ side: 'cover', stockId: sid, qty: r.qty });
        if (sharesOf(getBook(ctx), 'shorts', sid) < LOT) {
          delete mem.shortPos[sid];
          mem.exitAt[sid] = tick;
        }
      }
    }
  }

  // 3) 吸筹：情绪升温但尚未过热
  if (Object.keys(mem.pos).length < 2) {
    const picks = [];
    for (const s of stocks) {
      if (mem.pos[s.id] || mem.shortPos[s.id]) continue;
      if (sharesOf(getBook(ctx), 'holdings', s.id) >= LOT) continue;
      const it = info.get(s.id);
      if (!it || it.overheat) continue;
      const ma5 = avg(it.p.slice(-5));
      const ma10 = it.p.length >= 10 ? avg(it.p.slice(-10)) : ma5;
      const heating =
        it.mom > 0.006 &&
        it.r1 > -0.004 &&
        it.rr > 0 &&
        it.rr < 0.13 &&
        it.rsi >= 48 &&
        it.rsi <= 74 &&
        it.flow > 0.02 &&
        it.price >= ma10 * 1.002 &&
        it.price >= ma5;
      if (heating) picks.push({ s, score: it.rr * 2 + it.mom + it.flow * 0.1 + (it.rsi - 50) * 0.002 });
    }
    picks.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
    for (const { s } of picks) {
      if (Object.keys(mem.pos).length >= 2) break;
      if (tick - num(mem.exitAt[s.id], -99) < 2) continue;
      const b = getBook(ctx);
      const r = buyValue(ctx, s, Math.min(b.nav * 0.12, b.nav * 0.08), { navFrac: 0.12, liqFrac: 0.025, maxShares: 3000 });
      if (r) {
        actions.push({ side: 'buy', stockId: s.id, qty: r.qty });
        mem.pos[s.id] = { entry: num(r.price) > 0 ? num(r.price) : num(s.price), tick };
      }
    }
  }

  // 4) 过热后的派发破位做空：最多 1 个空仓；需“过热 + 至少 2 个转弱信号”
  if (Object.keys(mem.shortPos).length < 1) {
    const cands = [];
    for (const s of stocks) {
      if (mem.pos[s.id] || mem.shortPos[s.id]) continue;
      if (sharesOf(getBook(ctx), 'shorts', s.id) >= LOT) continue;
      if (tick - num(mem.exitAt[s.id], -99) < 4) continue;
      const it = info.get(s.id);
      if (!it) continue;
      const p3 = avg(it.p.slice(-3));
      const weakSignals = (it.r1 <= -0.008 ? 1 : 0) + (it.flow <= -0.12 ? 1 : 0) + (it.price < p3 ? 1 : 0);
      if (it.overheat && it.r1 < 0 && weakSignals >= 2) {
        cands.push({ s, score: it.rr + Math.max(0, it.b.z) * 0.03 + it.rsi * 0.002 });
      }
    }
    cands.sort((a, b) => b.score - a.score || cmpId(a.s.id, b.s.id));
    if (cands.length) {
      const c = cands[0];
      const b = getBook(ctx);
      const r = shortValue(ctx, c.s, b.nav * 0.07, {
        navFrac: 0.07, liqFrac: 0.02, maxGrossFrac: 0.12, cashFrac: 0.3, maxShares: 3000,
      });
      if (r) {
        actions.push({ side: 'short', stockId: c.s.id, qty: r.qty });
        mem.shortPos[c.s.id] = {
          entry: num(r.price) > 0 ? num(r.price) : num(c.s.price),
          tick,
        };
      }
    }
  }
  return actions;
}

// ===========================================================================
// 导出：7 大策略家族、30 个唯一策略（5/5/4/4/4/4/4）
// ===========================================================================

export const QUANT_FAMILIES = [
  '趋势动量',
  '均值回归与套利',
  '价值与事件',
  '做市与微观结构',
  '风险与配置',
  '融券做空',
  '情绪与博弈',
];

export const QUANT_STRATEGIES = [
  // ---- 趋势动量（5） ----
  {
    id: 'trend_ma',
    name: '均线趋势',
    family: QUANT_FAMILIES[0],
    desc: '5/20 tick 双均线趋势跟踪：多头排列且快线上行时分批建仓，死叉或跌破慢线离场；最多两只、单票目标 15% NAV。',
    act: actTrendMa,
  },
  {
    id: 'channel_breakout',
    name: '通道突破',
    family: QUANT_FAMILIES[0],
    desc: '唐奇安通道突破：升破前 15 tick 高点且量价配合时追多，跌破前 8 tick 低点、移动止盈或 -4.5% 止损离场；单票目标 16% NAV。',
    act: actChannelBreakout,
  },
  {
    id: 'cross_section_momentum',
    name: '横截面动量轮动',
    family: QUANT_FAMILIES[0],
    desc: '每 3 tick 按“近期动量 + 本轮涨幅 + 资金流”给全市场排序，持有动量前 2 名（各 15% NAV），跌出前 3 即调出。',
    act: actCrossSectionMomentum,
  },
  {
    id: 'trend_acceleration',
    name: '趋势加速',
    family: QUANT_FAMILIES[0],
    desc: '以 3 tick 动量的二阶变化（加速度）择时：加速转正且价格站上 5 tick 均线时入场，加速度转负或跌破均线/跟踪止损离场。',
    act: actTrendAcceleration,
  },
  {
    id: 'leader_relay',
    name: '龙头领涨接力',
    family: QUANT_FAMILIES[0],
    desc: '集中持有得分最高的领涨龙头（目标 28% NAV），强势时加仓；龙头掉出前二或动量衰竭即“交棒”切换，抓主升段、快进快出。',
    act: actLeaderRelay,
  },
  // ---- 均值回归与套利（5） ----
  {
    id: 'bollinger_reversion',
    name: '布林反转',
    family: QUANT_FAMILIES[1],
    desc: '价格跌出 20 tick 布林下轨（z≤-1.9）且跌势放缓时买入，回归中轨上方（z≥0.35）止盈；-3.6σ 或 -7% 止损，单票目标 18% NAV。',
    act: actBollingerReversion,
  },
  {
    id: 'rsi_rebound',
    name: 'RSI超跌反弹',
    family: QUANT_FAMILIES[1],
    desc: 'Wilder RSI(7)≤28 且跌势收敛时抄底，RSI 修复至 58 以上或 +7% 目标/-6% 止损离场；单票目标 16% NAV。',
    act: actRsiRebound,
  },
  {
    id: 'grid_trading',
    name: '网格交易',
    family: QUANT_FAMILIES[1],
    desc: '以每轮开盘价为锚按自适应步长划分网格，每下穿一格买一份、上穿一格卖一份（最多 5 份），在震荡中低吸高抛。',
    act: actGridTrading,
  },
  {
    id: 'pairs_stat_arb',
    name: '配对统计套利',
    family: QUANT_FAMILIES[1],
    desc: '同板块内选流动性最好的股票对，对 log 价差做滚动 z-score：|z|≥1.35 时做空高估腿、做多低估腿（等名义金额），回归或价差止损时双腿平仓。',
    act: actPairsStatArb,
  },
  {
    id: 'multi_stock_mean_reversion',
    name: '多股均值回归',
    family: QUANT_FAMILIES[1],
    desc: '每 2 tick 按近 3 tick 超跌程度给全市场排序，买入最超跌的 3 只（各 10% NAV）；反弹或跌出后半区即卖出，横截面捕捉过度反应。',
    act: actMultiStockMeanReversion,
  },
  // ---- 价值与事件（4） ----
  {
    id: 'value_low_valuation',
    name: '低估值价值',
    family: QUANT_FAMILIES[2],
    desc: '以 price/refPrice 衡量折价，低于参考价值 12% 以上时买入最便宜的两只（单票目标 18% NAV），回归参考价值附近或 -12% 止损时卖出，长期持有。',
    act: actValueLowValuation,
  },
  {
    id: 'dividend_quality',
    name: '红利质量',
    family: QUANT_FAMILIES[2],
    desc: '以“低波动 + 高流动性 + 稳定净流入 + 站上 20 tick 均线 + 未高估”作为红利质量代理，长期配置得分最高的两只（各 16% NAV），质量恶化则退出。',
    act: actDividendQuality,
  },
  {
    id: 'event_ipo_earnings',
    name: 'IPO/业绩事件',
    family: QUANT_FAMILIES[2],
    desc: '识别新上市标的做小仓位 IPO 动量（持有至多 6 tick，不追首日暴涨 >40% 者），并捕捉“单 tick 异常涨幅 + 买盘确认”的业绩超预期事件（持有至多 5 tick）。',
    act: actEventIpoEarnings,
  },
  {
    id: 'oversold_recovery',
    name: '超跌修复',
    family: QUANT_FAMILIES[2],
    desc: '寻找本轮跌幅 ≥9% 或自高点回撤 ≥12% 的深跌股，在出现止跌确认（收涨、强于前值或站上 3 tick 均线）时介入，修复到本轮 -2% 以内且站上 10 tick 均线或 +6% 止盈，破位 -8% 止损。',
    act: actOversoldRecovery,
  },
  // ---- 做市与微观结构（4） ----
  {
    id: 'inventory_market_making',
    name: '库存做市',
    family: QUANT_FAMILIES[3],
    desc: '在流动性最好的两只股票上以近 5 tick 均值为公允价、按波动率设双边价差，随库存高低偏移报价；低买高卖小额成交，维持 1 份底仓、库存上限 3 份。',
    act: actInventoryMarketMaking,
  },
  {
    id: 'orderbook_imbalance',
    name: '盘口失衡',
    family: QUANT_FAMILIES[3],
    desc: '用当前 tick 买卖量失衡度捕捉盘口买方压力：失衡 ≥0.15 且价格未过度拉升时短多，失衡反转、转跌、+3.5% 止盈或满 5 tick 离场。',
    act: actOrderbookImbalance,
  },
  {
    id: 'vwap_twap_execution',
    name: 'VWAP/TWAP执行',
    family: QUANT_FAMILIES[3],
    desc: '在两只流动性最好的标的上按 8 tick TWAP 窗口分批执行 15% NAV 目标持仓；低于近 10 tick VWAP 基准时放大切片 1.5 倍，高于基准时缩小至 0.6 倍，超配则按切片减持。',
    act: actVwapTwapExecution,
  },
  {
    id: 'order_flow_toxicity_vpin',
    name: '订单流毒性(VPIN)',
    family: QUANT_FAMILIES[3],
    desc: '用近 8 tick 成交量桶的买卖失衡计算 VPIN 代理与知情流方向：VPIN≥0.20 且知情流明显偏多时跟随买入，毒性消退、知情流转负或满 6 tick 离场。',
    act: actOrderFlowToxicityVpin,
  },
  // ---- 风险与配置（4） ----
  {
    id: 'volatility_target',
    name: '波动率目标',
    family: QUANT_FAMILIES[4],
    desc: '在正动量、高流动性标的上，按“每 tick 目标波动 1.6% / 已实现波动”反比调整仓位（3%~45% NAV），波动率上升自动降仓，无正动量则清仓。',
    act: actVolatilityTarget,
  },
  {
    id: 'risk_parity',
    name: '风险平价',
    family: QUANT_FAMILIES[4],
    desc: '每个板块选波动率最低的代表，最多 4 个板块；按 1/σ 分配权重使风险贡献相近、总预算 55% NAV，每 3 tick 再平衡。',
    act: actRiskParity,
  },
  {
    id: 'stop_loss_cta',
    name: '止损CTA',
    family: QUANT_FAMILIES[4],
    desc: '趋势突破（12 tick 新高 + 5/20 tick 多头排列）时入场，以 ATR/波动率设定止损距离、使单笔最大亏损约为 NAV 的 0.8%；浮盈后抬升移动止损，趋势反转即离场，一次只持一个最强标的。',
    act: actStopLossCta,
  },
  {
    id: 'tail_low_beta_hedge',
    name: '尾部低Beta对冲',
    family: QUANT_FAMILIES[4],
    desc: '用近 12 tick 收益估计 Beta，常态持有 Beta 最低的两只防御股（各 16% NAV）；市场出现尾部压力（下跌广度 ≥55% 或平均跌幅 ≥1.2%）时防御多头降至各 8%，并用 5% NAV 做空 Beta 最高的拥挤标的对冲。',
    act: actTailLowBetaHedge,
  },
  // ---- 融券做空（4，只 short/cover） ----
  {
    id: 'short_fundamentals',
    name: '基本面做空',
    family: QUANT_FAMILIES[5],
    desc: '做空价格较 refPrice 溢价 ≥12% 且买盘不强/资金流出的虚高标的，最多两只、每只约 9% NAV；估值回归、资金转强、+7.5% 止损或满 30 tick 回补。只做空/回补。',
    act: actShortFundamentals,
  },
  {
    id: 'short_momentum_breakdown',
    name: '动量破位做空',
    family: QUANT_FAMILIES[5],
    desc: '跌破前 10 tick 低点、均线空头排列且动量为负时顺势开空（每只 9% NAV、最多两只）；自低点反弹超 max(1.5%,1.0×波动)、+6% 止损、收复 5 tick 均线或满 25 tick 回补。只做空/回补。',
    act: actShortMomentumBreakdown,
  },
  {
    id: 'short_crowding_reversal',
    name: '拥挤反转做空',
    family: QUANT_FAMILIES[5],
    desc: '在短期暴涨、布林上轨/RSI 超买的高位股出现首次转弱时开空（每只 8.5% NAV、最多两只）；拥挤瓦解、跌破 5 tick 均线、自高点回撤、+6.5% 止损或满 18 tick 回补。只做空/回补。',
    act: actShortCrowdingReversal,
  },
  {
    id: 'short_event_driven',
    name: '事件驱动做空',
    family: QUANT_FAMILIES[5],
    desc: '中国石油等 special=cnpc 标的弱势时建立事件空头（12% NAV，-25% 止盈/+7% 止损，可再入场）；捕捉单 tick 闪崩 ≥4.5% 且卖盘放大的利空事件（8% NAV，卖压衰竭或满 4 tick 回补），并小仓位做空次新破发。只做空/回补。',
    act: actShortEventDriven,
  },
  // ---- 情绪与博弈（4） ----
  {
    id: 'herd_chasing',
    name: '羊群追涨',
    family: QUANT_FAMILIES[6],
    desc: '捕捉“上涨 + 买盘占优 + 成交不萎缩”的羊群效应（温和行情 0.35% 级别即可入场），追涨最强的 1~2 只（每只 ≤9% NAV）；情绪退潮、量能萎缩、峰值回撤或满 4 tick 快速离场。',
    act: actHerdChasing,
  },
  {
    id: 'panic_buying',
    name: '恐慌抄底',
    family: QUANT_FAMILIES[6],
    desc: '用本轮累计回撤、深度下跌家数占比与近 12 tick 高点回撤广度识别全市场恐慌/普跌，在恐慌时抄底跌幅最深、流动性最好的两只超跌股（各 12% NAV）；反弹 +3%、企稳、满 5 tick 或 -4.5% 止损离场。',
    act: actPanicBuying,
  },
  {
    id: 'news_rumor_sentiment',
    name: '新闻/传闻情绪',
    family: QUANT_FAMILIES[6],
    desc: '捕捉单 tick 小幅放量上冲（≥max(0.25%,0.35×波动) 且强于前一 tick）或 3 tick 累计传闻脉冲（≥0.8%），要求资金流转正、量能不缩；持有至多 3 tick，滞涨、冲高回落、转跌或卖盘反转立即离场。',
    act: actNewsRumorSentiment,
  },
  {
    id: 'overheat_distribution',
    name: '过热派发',
    family: QUANT_FAMILIES[6],
    desc: '情绪升温但未过热时吸筹（每只 8% NAV、最多两只），进入过热区且滞涨/资金流出/冲高回落时派发，极端过热直接清仓；高位放量转弱时另以小仓位（7% NAV）做空派发破位。',
    act: actOverheatDistribution,
  },
];

// 便捷索引：id -> 策略对象
export const strategyById = Object.fromEntries(QUANT_STRATEGIES.map((s) => [s.id, s]));

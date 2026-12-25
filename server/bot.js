import { GAME } from './game/config.js';
import { publicBotLine, groupBotLine } from './ai.js';

/**
 * AI 玩家的交易期行为规划。
 * 返回一组按时间触发的任务（闭包），由 Room 的 tick 执行。
 * 所有随机行为使用 engine.rng，保证同种子可复现。
 */
export function planBotTrading(engine) {
  const s = engine.state;
  const rng = engine.rng;
  const now = engine.now();
  const T = Math.max(4000, GAME.PHASES.trading);
  const atFrac = (f) => now + Math.round(T * Math.max(0.005, Math.min(0.92, f)));
  const tasks = [];
  const add = (at, label, fn) => tasks.push({ at, label, run: fn });

  const bots = s.players.filter((p) => p.isBot);
  const holdable = () => s.companies.filter((c) => c.listed && !c.delisted && c.price > 0);
  const nonCnpc = () => holdable().filter((c) => c.special !== 'cnpc');
  const pickStock = () => {
    const pool = nonCnpc();
    return pool.length ? rng.pick(pool) : rng.pick(holdable());
  };
  const safe = (fn) => () => {
    try {
      return fn();
    } catch {
      return null; // 计划可能因锁跌停、现金变化等失效，静默跳过
    }
  };

  // ── 1. AI 群聊：掰帮小灶 / 合帮夜谈 / 天台自救会 / 明群茶话会 ──
  const ensureGroup = ({ name, secret, desiredIds, topicStock, roundIndex = 0 }) => {
    const desired = desiredIds.filter(Boolean);
    if (desired.length < 2) return null;
    let group = s.groups.find((g) => g.name === name);
    if (group) {
      // 更新成员：合帮/掰帮小灶随当轮成员变化
      if (name === '掰帮小灶' || name === '合帮夜谈') group.members = [...desired];
    } else {
      const creator = desired.find((id) => engine._getPlayer(id)?.isBot);
      if (!creator) return null;
      try {
        const res = engine.createGroup(creator, {
          memberIds: desired.filter((id) => id !== creator),
          secret,
          name,
        });
        group = engine._findGroup(res.group.id);
      } catch {
        return null;
      }
    }
    return group;
  };

  const groupPlans = [];
  const insiders = s.boss.roundInsiders || [];
  if (insiders.length >= 2) {
    const g = ensureGroup({ name: '掰帮小灶', secret: true, desiredIds: insiders });
    if (g) groupPlans.push({ group: g, stock: engine._getStock(s.boss.targetStockId) || pickStock(), count: 2 + (rng.chance(0.5) ? 1 : 0) });
  }
  const alliance = engine._findGang('alliance');
  if (alliance && alliance.members.length >= 2) {
    const g = ensureGroup({ name: '合帮夜谈', secret: true, desiredIds: alliance.members });
    if (g) groupPlans.push({ group: g, stock: engine._getStock(s.boss.targetStockId) || pickStock(), count: 2 + (rng.chance(0.5) ? 1 : 0) });
  }
  if (s.round >= 3 && s.round < 10) {
    const freeBots = bots.filter((p) => !p.gangId && !p.isInsider);
    const candidates = (freeBots.length >= 3 ? freeBots : bots.filter((p) => !p.isInsider)).slice(0, 3);
    if (candidates.length >= 2) {
      const g = ensureGroup({ name: '天台自救会', secret: true, desiredIds: candidates.map((p) => p.id) });
      if (g) groupPlans.push({ group: g, stock: pickStock(), count: 2 + (rng.chance(0.35) ? 1 : 0) });
    }
  }
  if (s.round === 2 && !s.groups.some((g) => g.name === '摸鱼茶话会')) {
    const picks = rng.shuffle(bots).slice(0, 3);
    if (picks.length >= 2) {
      const g = ensureGroup({ name: '摸鱼茶话会', secret: false, desiredIds: picks.map((p) => p.id) });
      if (g) groupPlans.push({ group: g, stock: pickStock(), count: 3 });
    }
  }

  for (const gp of groupPlans) {
    const botMembers = gp.group.members.map((id) => engine._getPlayer(id)).filter((p) => p && p.isBot);
    if (!botMembers.length) continue;
    for (let i = 0; i < gp.count; i++) {
      const bot = rng.pick(botMembers);
      const stock = gp.stock;
      const frac = 0.06 + rng.next() * 0.74;
      let text = groupBotLine(rng, stock?.name || '这只票');
      if (gp.group.name === '合帮夜谈' && i === 0 && stock) text = `今晚合帮重点盯【${stock.name}】，能砸就砸，别让帮主一个人抬轿子。`;
      if (gp.group.name === '掰帮小灶' && i === 0 && stock) text = `帮主发话了，护盘【${stock.name}】净买入至少 100 股，谁掉链子谁出局。`;
      if (gp.group.name === '天台自救会' && i === 0 && stock) text = `兄弟们，天台自救会今晚只干一件事：把【${stock.name}】拉起来。`;
      add(atFrac(frac), `group:${gp.group.name}`, safe(() => engine.chatGroup(bot.id, gp.group.id, text)));
    }
  }

  // ── 2. 公共频道 AI 发言 ──
  const publicCount = 1 + (rng.chance(0.45) ? 1 : 0);
  for (let i = 0; i < publicCount; i++) {
    const bot = rng.pick(bots);
    add(atFrac(0.12 + rng.next() * 0.6), 'public', safe(() => engine.chatPublic(bot.id, publicBotLine(rng))));
  }

  // ── 3. 每个 AI 的交易与卡牌计划 ──
  for (const bot of bots) {
    const plannedTargetBuy = { done: false };
    const target = engine._getStock(s.boss.targetStockId);
    const validTarget = target && target.listed && !target.delisted && target.special !== 'cnpc';
    if (bot.isInsider && validTarget) {
      const inAlliance = bot.gangId === 'alliance';
      const complyChance = inAlliance ? 0.7 : 0.86;
      if (rng.chance(complyChance)) {
        const price = target.price;
        const budget = Math.max(0, bot.cash - 14000);
        let qty = rng.pick([200, 300, 500]);
        const affordable = Math.floor(budget / price / 100) * 100;
        qty = Math.min(qty, affordable, 500);
        if (qty >= GAME.INSIDER_TASK_SHARES) {
          add(atFrac(0.04 + rng.next() * 0.1), `task-buy:${bot.name}`, safe(() => engine.trade(bot.id, { side: 'buy', stockId: target.id, qty })));
          plannedTargetBuy.done = true;
        }
      }
    }

    const actionCount = 1 + (rng.chance(0.6) ? 1 : 0) + (rng.chance(0.28) ? 1 : 0);
    const usedSnipe = { done: false };
    const usedShort = { done: false };
    const usedMargin = { done: false };
    for (let i = 0; i < actionCount; i++) {
      const frac = 0.12 + rng.next() * 0.7;
      const roll = rng.next();
      const stocks = holdable();

      if (bot.cards.snipe > 0 && !usedSnipe.done && rng.chance(0.5)) {
        usedSnipe.done = true;
        add(atFrac(frac), `snipe:${bot.name}`, safe(() => engine.useCard(bot.id, { card: 'snipe' })));
        continue;
      }
      if (!usedShort.done && rng.chance(0.34)) {
        usedShort.done = true;
        const shortPool = nonCnpc().filter((c) => !(bot.isInsider && validTarget && c.id === target.id));
        if (shortPool.length) {
          const targetStock = rng.pick(shortPool);
          const qty = rng.pick([200, 300, 500, 1000]);
          add(atFrac(frac), `short:${bot.name}`, safe(() => engine.trade(bot.id, { side: 'short', stockId: targetStock.id, qty })));
          continue;
        }
      }
      if (bot.shorts?.length && rng.chance(0.28)) {
        const ids = [...new Set(bot.shorts.map((x) => x.stockId))];
        const sid = rng.pick(ids);
        add(atFrac(frac), `cover:${bot.name}`, safe(() => engine.trade(bot.id, { side: 'cover', stockId: sid })));
        continue;
      }
      if (i > 0 && bot.cash > 48000 && !usedMargin.done && rng.chance(0.2)) {
        const pick = pickStock();
        if (pick) {
          const qty = rng.pick([200, 300, 500]);
          const own = Math.round((pick.price * qty) / 2);
          if (bot.cash >= own + 14000) {
            usedMargin.done = true;
            add(atFrac(frac), `margin:${bot.name}`, safe(() => engine.trade(bot.id, { side: 'margin', stockId: pick.id, qty })));
            continue;
          }
        }
      }

      if (roll < 0.36 && Object.keys(bot.holdings).length) {
        const entries = Object.entries(bot.holdings).filter(([sid, h]) => {
          if (!h || h.shares < 100) return false;
          if (bot.isInsider && validTarget && sid === target.id) return false;
          const c = engine._getStock(sid);
          return c && c.listed && !c.delisted;
        });
        if (entries.length) {
          const [sid, h] = rng.pick(entries);
          const c = engine._getStock(sid);
          const sellable = h.shares - (c.ownerId === bot.id ? GAME.CONTROL_SHARES : 0);
          if (sellable >= 100) {
            const qty = Math.min(sellable, rng.pick([100, 500, 1000]));
            const rounded = Math.floor(qty / 100) * 100;
            if (rounded >= 100) {
              add(atFrac(frac), `sell:${bot.name}`, safe(() => engine.trade(bot.id, { side: 'sell', stockId: sid, qty: rounded })));
              continue;
            }
          }
        }
      }

      // 默认：买入（优先未持有、非中石油；偶尔追高新股）
      const targetStock = pickStock();
      if (!targetStock || !stocks.length) continue;
      const reserve = 16000;
      const affordable = Math.floor(Math.max(0, bot.cash - reserve) / targetStock.price / 100) * 100;
      if (affordable < 100) continue;
      const desired = rng.pick([100, 200, 500, 500, 1000]);
      let qty = Math.min(desired, affordable);
      qty = Math.floor(qty / 100) * 100;
      if (qty < 100) continue;
      add(atFrac(frac), `buy:${bot.name}`, safe(() => engine.trade(bot.id, { side: 'buy', stockId: targetStock.id, qty })));
    }
  }

  return tasks;
}

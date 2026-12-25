import {
  GAME,
  BLACK_SWAN_BY_ID,
  CARDS,
  SECTORS,
  BOSS,
  CNPC,
  CHARACTER_BY_ID,
} from './config.js';
import { round2 } from './util.js';
import { fallbackBossSpeech } from '../ai.js';

const CARD_SUBSIDY_POOL = ['snipe', 'exempt', 'shield'];

export const closingMethods = {
  // ───────────────────────── 收盘结算 ─────────────────────────

  computeClosing() {
    const s = this.state;
    if (s.status !== 'playing') throw new Error('对局已结束');
    if (s.phase !== 'trading') throw new Error('当前不是集中交易阶段');
    const now = this.now();
    s.phase = 'closing';
    s.phaseStartedAt = now;
    s.phaseEndsAt = null;
    this._log('closing_start', { round: s.round });
    const report = {
      round: s.round,
      at: now,
      fees: null,
      subsidies: [],
      bailouts: [],
      kicks: [],
      leaks: [],
      snipes: [],
      marginLiquidations: [],
      shortSettlements: [],
      bubble: false,
      allianceFormed: false,
      comeback: [],
      lines: [],
    };

    // 0. 收盘瞬间：未处理的落格决策自动放弃；此前遗留的泄露卡先按“保留”处理
    for (const d of s.decisions) {
      if (d.status === 'pending') this._expireDecision(d, now);
    }
    for (const leak of s.leaks.filter((l) => !l.resolved)) {
      this._resolveLeak(leak, 'keep', { auto: true, actorId: leak.recipientId });
    }

    // 1. 踩格业绩利好：公司本轮每被踩中一次，收盘 +2.5%（中石油除外）
    for (const c of s.companies) {
      if (!c.listed || c.delisted || c.special === 'cnpc') continue;
      const count = s.roundLandings[c.id] || 0;
      if (count > 0) {
        const mult = 1 + 0.025 * count;
        this._applyPrice(c, mult);
        this._log('landing_boost', { stockId: c.id, count, multiplier: mult, price: c.price });
      }
    }

    // 2. 中国石油：首日 48 元，次轮起每轮固定阴跌 -20% 至 -30%
    const cnpc = this._getStock(CNPC.id);
    if (cnpc && cnpc.listed && cnpc.ipoRound) {
      if (s.round === cnpc.ipoRound) {
        cnpc.price = CNPC.firstDayPrice;
        cnpc.high = Math.max(cnpc.high ?? cnpc.price, cnpc.price);
        cnpc.low = Math.min(cnpc.low ?? cnpc.price, cnpc.price);
        this._log('cnpc_first_day_close', { round: s.round, price: cnpc.price });
      } else if (s.round > cnpc.ipoRound) {
        const before = cnpc.price;
        const factor = this.rng.range(CNPC.curseRange[0], CNPC.curseRange[1]);
        cnpc.price = Math.max(1, round2(before * factor));
        const pct = ((cnpc.price - before) / before) * 100;
        cnpc.high = Math.max(cnpc.high ?? cnpc.price, before);
        cnpc.low = Math.min(cnpc.low ?? cnpc.price, cnpc.price);
        const text = `【中国石油】阴跌 ${pct.toFixed(1)}%，收报 ¥${cnpc.price.toFixed(2)}（${before.toFixed(2)} → ${cnpc.price.toFixed(2)}）`;
        this._ticker(text, 'danger', 'oil');
        this._feed({ kind: 'news', senderId: 'system', senderName: '财经快讯', text, tone: 'danger' });
        if (!s.market.cnpcDropHighlighted) {
          s.market.cnpcDropHighlighted = true;
          this._highlight({
            kind: 'cnpc-drop',
            category: 'cnpc',
            tone: 'danger',
            icon: 'oil',
            kicker: '中石油名场面 · 阴跌诅咒',
            title: '中石油阴跌开始',
            subtitle: `首日 48.00 元 → 本轮 ${pct.toFixed(1)}% 收报 ¥${cnpc.price.toFixed(2)}`,
            lines: [
              '巴菲特早已高位清仓离场',
              '从上市后的下一轮开始，无论散户如何接盘，每轮固定阴跌 -20%～-30%',
              '高位站岗的接盘侠们，天台的风有点大',
            ],
            durationMs: 3000,
            markerLabel: '中石油阴跌转折 · 首轮暴跌',
            markerDetail: `首日 48.00 元 → 第 ${s.round} 轮收报 ¥${cnpc.price.toFixed(2)}（${pct.toFixed(1)}%）`,
          });
          this._bossFeed('中石油开始阴跌了。首日 48 元冲进去的朋友，帮主已在天台给你们留好位置。');
        }
        this._log('cnpc_curse', { round: s.round, before, after: cnpc.price, pct: round2(pct) });
      }
    }

    // 3. 全盘过热与 1990 日本经济泡沫
    this._refreshMarket();
    const indexBefore = s.market.index;
    if (indexBefore >= s.market.threshold) s.market.hotStreak += 1;
    else s.market.hotStreak = 0;
    if (!s.market.bubbleTriggered && s.market.hotStreak >= GAME.BUBBLE_ROUNDS) {
      s.market.bubbleTriggered = true;
      s.market.bubbleRound = s.round;
      s.market.hotStreak = 0;
      s.market.deflationRound = s.round + 1;
      report.bubble = true;
      let realtyCount = 0;
      let financeCount = 0;
      for (const c of this._eventCompanies()) {
        if (c.sector === 'realty') {
          this._applyPrice(c, 1 - GAME.BUBBLE_DROP);
          realtyCount += 1;
        } else if (c.sector === 'finance') {
          this._applyPrice(c, 1 - GAME.BUBBLE_DROP);
          financeCount += 1;
        }
      }
      const forcedMargin = [];
      const forcedShorts = [];
      for (const p of s.players) {
        for (const [sid, m] of Object.entries(p.margin)) {
          const info = this._liquidateMargin(p, sid, 'bubble', report);
          if (info) forcedMargin.push(info);
        }
        for (const sh of [...p.shorts]) {
          const info = this._settleShort(p, sh, 'bubble', report);
          if (info) forcedShorts.push(info);
        }
      }
      this._highlight({
        kind: 'bubble',
        category: 'bubble',
        tone: 'danger',
        icon: 'bubble',
        kicker: '宏观机制 · 全盘过热',
        title: '1990 日本经济泡沫引爆',
        subtitle: '连续 2 轮高于基准线 +35%',
        lines: [
          `全盘过热指数连续 2 轮高于 135% → 地产（${realtyCount} 只）、金融（${financeCount} 只）直接暴跌 -70%`,
          `所有个人与帮派的杠杆仓位瞬间强平爆仓：融资强平 ${forcedMargin.length} 笔 / 做空强平 ${forcedShorts.length} 笔`,
          '全盘进入一轮“失去的十年”通缩期：下一轮业务合作费减半',
        ],
        durationMs: 3200,
        markerLabel: '1990 日本经济泡沫引爆',
        markerDetail: `指数 2 连高于 135%；地产/金融 -70%；强平融资 ${forcedMargin.length} 笔、做空 ${forcedShorts.length} 笔；下一轮合作费减半`,
      });
      this._sys('1990 日本经济泡沫引爆：地产、金融板块暴跌 -70%，杠杆仓位强平爆仓；下一轮进入“失去的十年”（合作费减半）。', {
        kind: 'news',
        tone: 'danger',
        ticker: true,
        icon: 'bubble',
      });
      this._bossFeed('泡沫破了！地产金融直接蒸发七成，杠杆仓位全部强平。失去的十年，从今天开始记账。');
      this._log('bubble', {
        round: s.round,
        indexBefore,
        forcedMargin: forcedMargin.length,
        forcedShorts: forcedShorts.length,
        deflationRound: s.market.deflationRound,
      });
      report.bubbleDetail = { indexBefore, realtyCount, financeCount, forcedMargin, forcedShorts };
    }

    // 4. 到期做空结算（2021 逼空与泡沫强平已在前面处理）
    for (const p of s.players) {
      const due = p.shorts.filter((sh) => sh.settleRound <= s.round);
      for (const sh of due) this._settleShort(p, sh, 'due', report);
    }

    // 5. 融资仓位：跌破入场价 20% 强制平仓；第 10 轮全部清算
    for (const p of s.players) {
      for (const [sid, m] of Object.entries(p.margin)) {
        const c = this._getStock(sid);
        if (!c) {
          delete p.margin[sid];
          continue;
        }
        const price = c.delisted ? 0 : c.price;
        const forced = s.round >= GAME.TOTAL_ROUNDS || price < m.entry * 0.8;
        if (forced) {
          const reason = s.round >= GAME.TOTAL_ROUNDS ? 'final' : 'margin_call';
          const info = this._liquidateMargin(p, sid, reason, report);
          if (info && reason === 'margin_call' && p.isHuman) {
            this._notice(p.id, `融资强平：${c.name} 跌破维持线（入场 ¥${m.entry.toFixed(2)}，现价 ¥${price.toFixed(2)}），净回笼/亏损 ¥${info.net.toLocaleString()}`, 'danger');
          }
        }
      }
    }

    // 6. 护盘任务考核：未净买入 ≥100 股者踢出掰帮
    const bossGang = this._bossGang();
    const target = this._getStock(s.boss.targetStockId);
    const taskTargetValid = !!(target && !target.delisted && target.listed);
    if (bossGang) {
      const members = [...bossGang.members];
      for (const id of members) {
        const p = this._getPlayer(id);
        if (!p) continue;
        const netBuy = taskTargetValid ? p.roundNetBuy?.[target.id] || 0 : GAME.INSIDER_TASK_SHARES;
        const compliant = netBuy >= GAME.INSIDER_TASK_SHARES;
        if (!compliant) {
          bossGang.members = bossGang.members.filter((x) => x !== id);
          p.isInsider = false;
          p.insiderTask = null;
          p.lastTaskFailedRound = s.round;
          report.kicks.push({ playerId: id, name: p.name, netBuy, targetId: target.id });
          this._notice(p.id, `护盘任务未完成：本轮净买入【${target.name}】${netBuy} 股（需 ≥100 股），你被踢出掰帮，且本轮需缴 8% 保护费`, 'danger');
          this._addMarker('gang', `违抗护盘任务 · ${p.name} 被踢出掰帮`, {
            durationMs: 2600,
            detail: `${p.name} 本轮净买入【${target.name}】${netBuy} 股（需 ≥100 股），被帮主踢出掰帮；下轮不再被选中`,
          });
          this._log('insider_kick', { playerId: id, round: s.round, targetId: target.id, netBuy });
        } else {
          if (p.isHuman) this._notice(p.id, `护盘任务完成：本轮净买入【${target?.name || '目标'}】${netBuy} 股，保住帮内人席位`, 'insider');
          this._log('insider_compliant', { playerId: id, round: s.round, targetId: target?.id || null, netBuy });
        }
      }
      if (report.kicks.length) {
        const names = report.kicks.map((k) => k.name).join('、');
        this._sys(`【掰帮家法】${names} 未完成护盘任务（净买入 ≥100 股），被踢出掰帮，本轮照收 8% 保护费！`, {
          kind: 'news',
          tone: 'danger',
          ticker: true,
          icon: 'boss',
        });
        this._bossFeed(`拒不护盘？掰帮不养闲人。${names} 已被踢出，保护费照收，下轮也别想进帮。`);
      }
    }

    // 7. 掰帮保护费：帮外人缴纳总资产 8%；30% 分给帮内人，70% 入公账
    const insiderIds = new Set(bossGang?.members || []);
    const outsiders = s.players.filter((p) => !insiderIds.has(p.id));
    const feeBase = new Map(outsiders.map((p) => [p.id, this.computeTotalAssets(p).total]));
    let totalFees = 0;
    let exemptCount = 0;
    const feePayments = [];
    for (const p of outsiders) {
      if (p.cards.exempt > 0) {
        p.cards.exempt -= 1;
        exemptCount += 1;
        feePayments.push({ playerId: p.id, name: p.name, amount: 0, exempt: true });
        this._notice(p.id, '【保护费豁免令】生效：本轮 8% 保护费已豁免，卡牌消耗', 'shield');
        this._log('protection_fee_exempt', { playerId: p.id, round: s.round });
        continue;
      }
      const fee = Math.max(0, Math.round((feeBase.get(p.id) || 0) * GAME.PROTECTION_RATE));
      if (fee > 0) {
        p.cash -= fee;
        totalFees += fee;
        feePayments.push({ playerId: p.id, name: p.name, amount: fee, exempt: false });
        this._notice(p.id, `【掰帮保护费】按总资产 8% 扣除 ¥${fee.toLocaleString()}（帮外人）`, 'expense');
        this._log('protection_fee', { playerId: p.id, round: s.round, fee, base: round2(feeBase.get(p.id) || 0), cashAfter: p.cash });
      } else {
        feePayments.push({ playerId: p.id, name: p.name, amount: 0, exempt: false });
      }
    }
    let insiderShare = 0;
    let perInsider = 0;
    if (bossGang) {
      insiderShare = Math.round(totalFees * GAME.FEE_SPLIT_TO_INSIDERS);
      const compliantInsiders = bossGang.members.map((id) => this._getPlayer(id)).filter(Boolean);
      if (compliantInsiders.length > 0 && insiderShare > 0) {
        perInsider = Math.floor(insiderShare / compliantInsiders.length);
        for (const p of compliantInsiders) {
          p.cash += perInsider;
          if (p.isHuman) this._notice(p.id, `【帮内人分成】本轮保护费分成到账 ¥${perInsider.toLocaleString()}`, 'income');
          this._log('insider_share', { playerId: p.id, round: s.round, amount: perInsider });
        }
        const remainder = insiderShare - perInsider * compliantInsiders.length;
        bossGang.treasury += totalFees - insiderShare + remainder;
      } else {
        bossGang.treasury += totalFees;
      }
    }
    report.fees = {
      total: totalFees,
      insiderShare,
      perInsider,
      bossKeep: bossGang ? bossGang.treasury : 0,
      exemptCount,
      payments: feePayments,
      insiders: [...insiderIds],
    };
    if (totalFees > 0) {
      const text = `【掰帮收租】本轮保护费合计 ¥${totalFees.toLocaleString()}：${feePayments.filter((x) => !x.exempt && x.amount > 0).length} 人缴费${exemptCount ? `、${exemptCount} 人豁免` : ''}；帮内人 ${insiderIds.size} 人分成 ¥${insiderShare.toLocaleString()}，公账入账 ¥${Math.max(0, totalFees - insiderShare).toLocaleString()}`;
      this._sys(text, { kind: 'news', tone: 'amber', ticker: true, icon: 'boss' });
      const taunt = fallbackBossSpeech({
        kind: 'taunt',
        humanOutsider: outsiders.find((p) => p.isHuman)?.name,
        rngPick: (arr) => this.rng.pick(arr),
      });
      this._bossFeed(taunt);
    } else if (outsiders.length) {
      this._sys('【掰帮收租】本轮帮外人全部豁免或资产为零，保护费颗粒无收。', { kind: 'news', tone: 'amber', ticker: false });
    }
    this._log('protection_fee_summary', { round: s.round, totalFees, exemptCount, insiderShare, perInsider, outsiders: outsiders.map((p) => p.id) });

    // 8. 精准做空榜一券结算
    for (const p of s.players) {
      const due = p.snipeTargets.filter((t) => t.resolveRound <= s.round);
      if (!due.length) continue;
      for (const t of due) {
        const targetP = this._getPlayer(t.targetId);
        if (!targetP || targetP.id === p.id) continue;
        const targetTotal = this.computeTotalAssets(targetP).total;
        const want = Math.max(0, Math.round(targetTotal * GAME.SNIPE_RATE));
        const available = Math.max(0, Math.floor(targetP.cash - 1));
        const transfer = Math.min(want, available);
        if (transfer > 0) {
          targetP.cash -= transfer;
          p.cash += transfer;
        }
        this._notice(p.id, `【精准做空榜一】${targetP.name} 支付 ${transfer > 0 ? `¥${transfer.toLocaleString()}` : '¥0（现金不足）'} 给你`, transfer > 0 ? 'income' : 'muted');
        if (targetP.isHuman) this._notice(targetP.id, `【精准做空榜一】你被锁定为榜一，向对手支付总资产 8%：¥${transfer.toLocaleString()}`, 'danger');
        this._sys(`【精准做空榜一】${p.name} 狙击 ${targetP.name} 生效：${targetP.name} 支付总资产 8%（¥${transfer.toLocaleString()}）`, {
          kind: 'trade',
          tone: 'warning',
          ticker: true,
          icon: 'snipe',
        });
        this._log('snipe_resolve', { playerId: p.id, targetId: targetP.id, targetTotal: round2(targetTotal), want, transfer, round: s.round });
        report.snipes.push({ playerId: p.id, targetId: targetP.id, want, transfer });
      }
      p.snipeTargets = p.snipeTargets.filter((t) => t.resolveRound > s.round);
    }

    // 9. 天台逆袭：现金归零或净资产为负，绝不淘汰
    for (const p of s.players) {
      const total = this.computeTotalAssets(p);
      if (p.cash <= 0 || total.total < 0) {
        const first = !p.bailoutUsed;
        const amount = first ? GAME.BAILOUT_CASH : GAME.BAILOUT_AGAIN_CASH;
        p.cash = amount;
        p.bailoutCount += 1;
        if (first) {
          p.bailoutUsed = true;
          p.windfallDoubleFrom = s.round + 1;
          p.windfallDoubleUntil = s.round + GAME.BAILOUT_WINDFALL_ROUNDS;
        }
        report.bailouts.push({ playerId: p.id, name: p.name, first, amount });
        this._notice(p.id, `【天台逆袭】${first ? '债务清零，获得天使轮启动资金' : '再次触发兜底救济'} ¥${amount.toLocaleString()}${first ? `，接下来 ${GAME.BAILOUT_WINDFALL_ROUNDS} 轮风口收益翻倍` : ''}`, 'gold');
        this._sys(`【天台逆袭】${p.name} ${first ? '现金归零/净资产为负，债务清零并获天使轮启动资金' : '再次触发兜底救济'} ¥${amount.toLocaleString()}，绝不淘汰、全员战至第 10 轮！`, {
          kind: 'news',
          tone: 'gold',
          ticker: true,
          icon: 'crown',
        });
        if (first) {
          this._highlight({
            kind: 'comeback',
            category: 'comeback',
            tone: 'gold',
            icon: 'crown',
            kicker: '防破防三层兜底 · 天台逆袭',
            title: '天台逆袭 · 破产重组',
            subtitle: `${p.name} 债务清零，获天使轮 ¥${amount.toLocaleString()}`,
            lines: [
              '现金归零或净资产为负？绝不淘汰、绝不劝退',
              `接下来 ${GAME.BAILOUT_WINDFALL_ROUNDS} 轮踩中风口格收益翻倍`,
              '天台的风很大，但资本的故事还没结束',
            ],
            durationMs: 3000,
            markerLabel: `天台逆袭 · ${p.name} 破产重组`,
            markerDetail: `${p.name} 第 ${s.round} 轮现金归零/净资产为负，债务清零，获天使轮 ¥${amount}，下 2 轮风口翻倍`,
          });
          this._bossFeed(`${p.name} 都破产了？没事，帮主给你发了张复活卡。天台逆袭嘛，下一轮保护费别忘了。`);
        }
        this._log('bailout', { playerId: p.id, round: s.round, first, amount });
      }
    }

    // 10. 逆风补贴：每轮总资产第 8–10 名
    let rows = this.refreshRankings();
    if (rows.length >= 3) {
      const r8 = rows[rows.length - 3].p;
      const r9 = rows[rows.length - 2].p;
      const r10 = rows[rows.length - 1].p;
      r8.cash += GAME.SUBSIDY_8TH;
      report.subsidies.push({ playerId: r8.id, name: r8.name, rank: 8, kind: 'cash', amount: GAME.SUBSIDY_8TH });
      this._notice(r8.id, `【逆风补贴】第 8 名现金低保 +¥${GAME.SUBSIDY_8TH.toLocaleString()}`, 'income');

      const cardId = this.rng.pick(CARD_SUBSIDY_POOL);
      this._grantCard(r9, cardId, '逆风补贴');
      report.subsidies.push({ playerId: r9.id, name: r9.name, rank: 9, kind: 'card', cardId });

      r10.cash += GAME.SUBSIDY_10TH;
      report.subsidies.push({ playerId: r10.id, name: r10.name, rank: 10, kind: 'cash', amount: GAME.SUBSIDY_10TH });
      this._notice(r10.id, `【逆风补贴】第 10 名现金低保 +¥${GAME.SUBSIDY_10TH.toLocaleString()}`, 'income');

      const lines = [
        `第 8 名 ${r8.name}：现金 +¥${GAME.SUBSIDY_8TH.toLocaleString()}`,
        `第 9 名 ${r9.name}：获得【${CARDS[cardId].name}】×1`,
        `第 10 名 ${r10.name}：现金 +¥${GAME.SUBSIDY_10TH.toLocaleString()}`,
      ];
      this._highlight({
        kind: 'subsidy',
        category: 'comeback',
        tone: 'gold',
        icon: 'shield',
        kicker: '防破防兜底 · 逆风补贴',
        title: '逆风补贴到账',
        subtitle: '每一轮后三名，都有翻盘的筹码',
        lines,
        durationMs: 2400,
        markerLabel: `逆风补贴 · 第 ${s.round} 轮后三名`,
        markerDetail: lines.join('；'),
      });
      this._sys(`【逆风补贴】第 8 名 ${r8.name} +¥${GAME.SUBSIDY_8TH.toLocaleString()}；第 9 名 ${r9.name} 获【${CARDS[cardId].name}】；第 10 名 ${r10.name} +¥${GAME.SUBSIDY_10TH.toLocaleString()}`, {
        kind: 'news',
        tone: 'gold',
        ticker: true,
        icon: 'shield',
      });
      this._log('subsidies', { round: s.round, r8: r8.id, r9: r9.id, cardId, r10: r10.id });
    }

    // 11. 第 3 轮收盘：若无人成立合帮，AI 玩家自动联名成立（保证第二幕双雄商战）
    if (s.round === 3 && !this._findGang('alliance')) {
      const founders = s.players
        .filter((p) => p.isBot && !p.gangId && p.cash >= GAME.ALLIANCE_CONTRIBUTION)
        .sort((a, b) => this.computeTotalAssets(b).total - this.computeTotalAssets(a).total || a.seat - b.seat)
        .slice(0, 2);
      if (founders.length >= 2) {
        for (const p of founders) p.cash -= GAME.ALLIANCE_CONTRIBUTION;
        const gang = this._createAllianceGang(founders, GAME.ALLIANCE_CONTRIBUTION * 2, { leaderId: founders[0].id, source: 'auto' });
        report.allianceFormed = true;
        report.alliance = { founderIds: founders.map((p) => p.id), leaderId: gang.leaderId };
        this._log('alliance_auto_formed', { founders: founders.map((p) => p.id), leaderId: gang.leaderId });
      }
    }

    // 12. 绝地翻盘标记：本轮从后三名冲进前三
    rows = this.refreshRankings();
    for (const row of rows) {
      const prev = row.p.prevRank || row.p.rank;
      if (prev >= 8 && row.p.rank <= 3) {
        report.comeback.push({ playerId: row.p.id, name: row.p.name, from: prev, to: row.p.rank });
        this._addMarker('comeback', `绝地翻盘 · ${row.p.name} 从第 ${prev} 名冲进前三`, {
          durationMs: 2600,
          detail: `${row.p.name} 从本轮开盘第 ${prev} 名逆袭至第 ${row.p.rank} 名`,
        });
        this._log('comeback', { playerId: row.p.id, from: prev, to: row.p.rank, round: s.round });
      }
    }

    // 13. 写入 K 线、更新收盘价与历史
    for (const c of s.companies) {
      if (!c.listed) continue;
      const close = c.delisted ? 0 : c.price;
      const open = round2(c.roundStartPrice || c.issuePrice || close);
      const high = c.delisted ? Math.max(open, 0) : Math.max(open, close, c.high ?? close);
      const low = c.delisted ? 0 : Math.min(open, close, c.low ?? close);
      c.kline.push({ round: s.round, open, high: round2(high), low: round2(low), close: round2(close) });
      if (c.kline.length > 20) c.kline.splice(0, c.kline.length - 20);
      c.spark.push(round2(close));
      if (c.spark.length > 30) c.spark.splice(0, c.spark.length - 30);
      c.price = round2(close);
    }

    // 14. 收盘泄露判定：有发言的群每轮 20% 触发内鬼截屏/信号泄露
    const closingLeaks = [];
    for (const g of s.groups) {
      if (!g.messages.length) continue;
      if (!g.messages.some((m) => m.round === s.round)) continue;
      if (g.lastLeakRound === s.round) continue;
      if (this.rng.chance(0.2)) {
        const leak = this._triggerLeak(g, { source: 'closing' });
        if (leak) closingLeaks.push(leak);
      }
    }
    report.leaks = closingLeaks.map((l) => this._leakView(l));

    // 15. 刷新估值与收盘报告
    const finalRows = this.refreshRankings();
    const topGainer = [...s.companies].filter((c) => c.listed && !c.delisted && c.roundStartPrice > 0)
      .map((c) => ({ c, pct: ((c.price - c.roundStartPrice) / c.roundStartPrice) * 100 }))
      .sort((a, b) => b.pct - a.pct)[0];
    const totalFee = report.fees?.total || 0;
    const subsidyText = report.subsidies.map((x) => `${x.name}${x.kind === 'cash' ? ` +¥${x.amount.toLocaleString()}` : ` 获【${CARDS[x.cardId].name}】`}`).join('；');
    const lines = [
      `全盘过热指数 ${s.market.index.toFixed(1)}% · 过热连击 ${s.market.hotStreak}/2${s.market.bubbleTriggered ? ' · 泡沫已引爆' : ''}`,
      totalFee > 0 ? `掰帮保护费：收取 ¥${totalFee.toLocaleString()}，帮内人分成 ¥${(report.fees.insiderShare || 0).toLocaleString()}` : '掰帮保护费：本轮无缴费',
      `逆风补贴：${subsidyText || '无'}`,
      report.bailouts.length ? `天台逆袭：${report.bailouts.map((b) => b.name).join('、')} 获兜底救济` : '天台逆袭：本轮无人触发',
      report.bubble ? '【高光】1990 日本经济泡沫引爆：地产/金融 -70%，杠杆强平' : topGainer ? `本轮领涨：${topGainer.c.name} +${topGainer.pct.toFixed(1)}%` : '本轮领涨：无',
    ];
    if (report.kicks.length) lines.push(`掰帮家法：${report.kicks.map((k) => k.name).join('、')} 未完成护盘任务，被踢出掰帮`);
    if (report.allianceFormed) lines.push('第 3 轮收盘：AI 玩家联名成立【合帮】，第二幕双雄商战开幕');
    if (report.leaks.length) lines.push(`暗群泄露：本轮 ${report.leaks.length} 条聊天记录被截获转发`);
    s.lastClosing = {
      round: s.round,
      at: now,
      index: round2(s.market.index),
      threshold: s.market.threshold,
      hotStreak: s.market.hotStreak,
      bubble: report.bubble,
      lines,
      subsidies: report.subsidies,
      bailouts: report.bailouts,
      kicks: report.kicks,
      fees: report.fees ? { total: report.fees.total, insiderShare: report.fees.insiderShare, exemptCount: report.fees.exemptCount } : null,
      leaks: closingLeaks.length,
      allianceFormed: report.allianceFormed,
      comeback: report.comeback,
      topGainer: topGainer ? { id: topGainer.c.id, name: topGainer.c.name, pct: round2(topGainer.pct) } : null,
      topPlayer: finalRows[0] ? { id: finalRows[0].p.id, name: finalRows[0].p.name, assets: round2(finalRows[0].b.total) } : null,
    };
    s.rounds.push({
      round: s.round,
      index: round2(s.market.index),
      hotStreak: s.market.hotStreak,
      bubble: report.bubble,
      topPlayerId: finalRows[0]?.p.id || null,
      at: now,
    });
    this._log('closing_computed', {
      round: s.round,
      index: round2(s.market.index),
      bubble: report.bubble,
      fees: report.fees ? { total: report.fees.total, insiderShare: report.fees.insiderShare } : null,
      subsidies: report.subsidies.map((x) => ({ playerId: x.playerId, kind: x.kind, amount: x.amount, cardId: x.cardId })),
      bailouts: report.bailouts,
      kicks: report.kicks,
      leaks: report.leaks.map((l) => l.id),
    });
    this.refreshRankings();
    return report;
  },

  _liquidateMargin(player, stockId, reason, report = null) {
    const m = player.margin[stockId];
    if (!m) return null;
    const c = this._getStock(stockId);
    const price = c && !c.delisted ? c.price : 0;
    const proceeds = round2(m.shares * price);
    const net = round2(proceeds - m.loan);
    player.cash += net;
    delete player.margin[stockId];
    this._notice(
      player.id,
      `【融资强平】${c?.name || stockId} ${m.shares} 股以 ¥${price.toFixed(2)} 平仓，偿还融资 ¥${m.loan.toLocaleString()}，净${net >= 0 ? '回笼' : '亏损'} ¥${Math.abs(net).toLocaleString()}（${reason === 'bubble' ? '泡沫引爆强平' : reason === 'final' ? '终局清算' : '跌破维持线'}）`,
      net >= 0 ? 'warning' : 'danger',
    );
    this._log('margin_liquidated', { playerId: player.id, stockId, shares: m.shares, entry: m.entry, loan: m.loan, exit: price, net, reason, round: this.state.round });
    if (report) report.marginLiquidations.push({ playerId: player.id, stockId, shares: m.shares, exit: price, net, reason });
    return { playerId: player.id, stockId, net, reason };
  },

  _settleShort(player, short, reason, report = null) {
    const c = this._getStock(short.stockId);
    const exit = c && !c.delisted ? c.price : 0;
    const pnl = round2((short.entry - exit) * short.shares);
    player.cash += pnl;
    player.shorts = player.shorts.filter((sh) => sh.id !== short.id);
    this._notice(
      player.id,
      `【做空结算】${c?.name || short.stockId} 空单 ${short.shares} 股：开仓 ¥${short.entry.toFixed(2)} → 平仓 ¥${exit.toFixed(2)}，${pnl >= 0 ? '盈利' : '亏损'} ¥${Math.abs(pnl).toLocaleString()}（${reason === 'bubble' ? '泡沫引爆强平' : reason === 'squeeze' ? '散户逼空爆仓' : '到期结算'}）`,
      pnl >= 0 ? 'income' : 'danger',
    );
    this._log('short_settled', { playerId: player.id, stockId: short.stockId, shares: short.shares, entry: short.entry, exit, pnl, reason, round: this.state.round });
    if (report) report.shortSettlements.push({ playerId: player.id, stockId: short.stockId, pnl, reason });
    return { playerId: player.id, stockId: short.stockId, pnl, reason };
  },

  finishClosing() {
    const s = this.state;
    if (s.status !== 'playing') throw new Error('对局已结束');
    if (s.phase !== 'closing') throw new Error('当前不在收盘阶段');
    const now = this.now();
    // 收盘阶段尚未处理的泄露卡，按“保留”收尾
    for (const leak of s.leaks.filter((l) => !l.resolved)) {
      this._resolveLeak(leak, 'keep', { auto: true, actorId: leak.recipientId });
    }
    // 安全兜底：清理任何残留的融资/做空仓位
    for (const p of s.players) {
      for (const sid of Object.keys(p.margin)) this._liquidateMargin(p, sid, 'final');
      for (const sh of [...p.shorts]) this._settleShort(p, sh, 'due');
    }
    if (s.round >= GAME.TOTAL_ROUNDS) {
      const rows = this.refreshRankings();
      s.status = 'finished';
      s.phase = 'finished';
      s.endedAt = now;
      s.phaseEndsAt = null;
      const champion = rows[0];
      this._highlight({
        kind: 'final',
        category: 'final',
        tone: 'gold',
        icon: 'crown',
        kicker: '终局结算 · 第 10 轮收盘',
        title: '资本之王诞生',
        subtitle: `${champion.p.name} 以 ¥${Math.round(champion.b.total).toLocaleString()} 总资产登顶`,
        lines: rows.slice(0, 3).map((r, i) => `${['冠军', '亚军', '季军'][i]}：${r.p.name} · ¥${Math.round(r.b.total).toLocaleString()}`),
        durationMs: 3400,
        markerLabel: '终局结算 · 资产榜揭晓',
        markerDetail: `冠军：${champion.p.name}（¥${Math.round(champion.b.total).toLocaleString()}）；亚军：${rows[1]?.p.name || '—'}；季军：${rows[2]?.p.name || '—'}`,
      });
      this._sys(`【终局结算】第 10 轮收盘！资本之王：${champion.p.name}（总资产 ¥${Math.round(champion.b.total).toLocaleString()}）`, {
        kind: 'news',
        tone: 'gold',
        ticker: true,
        icon: 'crown',
      });
      this._bossFeed(fallbackBossSpeech({ kind: 'ending', rngPick: (arr) => this.rng.pick(arr) }));
      s.final = {
        finishedAt: now,
        championId: champion.p.id,
        championName: champion.p.name,
        rankings: rows.map((r, i) => ({
          rank: i + 1,
          prevRank: r.p.prevRank || r.p.rank,
          rankDelta: (r.p.prevRank || r.p.rank) - (i + 1),
          id: r.p.id,
          name: r.p.name,
          charId: r.p.charId,
          avatarUrl: r.p.avatarUrl || CHARACTER_BY_ID[r.p.charId]?.image || null,
          color: r.p.color,
          isHuman: r.p.isHuman,
          isBot: r.p.isBot,
          assets: round2(r.b.total),
          breakdown: {
            cash: round2(r.b.cash),
            stocks: round2(r.b.stocks),
            marginValue: round2(r.b.marginValue),
            marginDebt: round2(r.b.marginDebt),
            gangEquity: round2(r.b.gangEquity),
          },
          gangName: r.p.gangId ? this._findGang(r.p.gangId)?.name || null : null,
          isInsider: r.p.isInsider,
          bailoutUsed: r.p.bailoutUsed,
        })),
        markers: this.getMarkerSummary(),
        rounds: s.rounds,
      };
      this._log('game_end', {
        championId: champion.p.id,
        rankings: rows.map((r, i) => ({ rank: i + 1, playerId: r.p.id, name: r.p.name, assets: round2(r.b.total) })),
        markers: this.getMarkerSummary(),
      });
      return { finished: true };
    }
    this.prepareOpening(s.round + 1);
    return { finished: false };
  },
};

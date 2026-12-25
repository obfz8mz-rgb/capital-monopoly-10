import { BOSS, BOT_GROUP_LINES, BOT_PUBLIC_LINES } from './game/config.js';

/**
 * AI 帮主（dsflash1214）接入层。
 * - 兼容 OpenAI Chat Completions 格式；
 * - 通过 .env 配置 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL；
 * - 3 秒超时熔断，无配置或失败时立即回退本地“键政句式梗”毒舌语料库，绝不阻塞回合。
 */

export function llmConfigured() {
  return Boolean(process.env.LLM_BASE_URL && process.env.LLM_API_KEY);
}

function endpoint() {
  const base = String(process.env.LLM_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (base.endsWith('/chat/completions')) return base;
  return `${base}/chat/completions`;
}

const FALLBACK_OPENINGS = [
  '开盘即战场。保护费记账，帮内人吃肉，帮外人喝汤——这波是双赢，帮主赢两次。',
  '大盘怎么走，帮主不打包票；各位的仓位，帮主已经替你们记在小本本上了。',
  '警惕有人打金融牌！搬起石头砸自己的脚的人，最后都会来求帮主给个内幕。',
  '这波我在大气层，你在天台层。想上桌？先看看自己的保护费交齐没有。',
  '行情从不按剧本走，帮主只负责收尸和记账。',
  '草台班子经济学再次生效。今天不割韭菜，只做韭菜的搬运工。',
  '强烈谴责恶意做空行为，并保留进一步加收保护费的权利。',
  '盘面很健康，非常健康。至于谁的健康，那得看你在帮里还是在帮外。',
];

const FALLBACK_TAUNTS = [
  '保护费已到账，谢谢老板为掰帮添砖加瓦。',
  '建议少打听、多交费，别逼帮主亲自下场。',
  '钱不是万能的，但没有保护费是万万不能的。',
  '放心，帮主只收 8%，剩下的 92% 你还能继续交。',
  '别哭，天台的风很大，帮主给你点了根蜡烛。',
  '你这不是亏损，你是在为市场提供流动性。',
  '责任全在合帮——如果合帮还没成立，那责任全在你。',
  '别灰心，帮主相信你还能再交一次。',
];

const FALLBACK_EVENT_LINES = {
  asia1997: '金融风暴来了，护盘还是躺平？帮主已经在算哪边赚得多了。',
  oil1973: '油价一涨，过路费翻倍——这才叫真正的“通胀传导”。',
  crash2015: '千股跌停，流动性枯竭；先别急着跳，风大。',
  subprime2008: '现金为王，满仓为亡。谁兜里有钱，谁就能捡带血的筹码。',
  dotcom2000: 'PPT 也能退市，这就是互联网泡沫的含金量。',
  meme2021: '散户逼空？做空的帮派，今天集体去天台排队。',
  circuit2020: '全盘熔断，禁止卖出；红包和仓储费，总有一款适合你。',
  bubble1990: '泡沫破了，地产金融直接蒸发七成；杠杆仓位全部强平，各自保重。',
  cnpc: '巴菲特跑了，散户冲了，中石油上市了。这剧本帮主熟。',
};

const FALLBACK_GANG_LINES = {
  alliance: '合帮成立了？警惕合帮打金融牌，帮主保留先手砸盘的权利。',
  chaos: '诸侯混战开始，搬起石头砸自己的脚的人越来越多了。',
  betrayal: '叛徒的下场，就是帮主亲自给你写进小本本。',
  kick: '拒不护盘？掰帮不养闲人，踢了。',
};

const FALLBACK_ENDINGS = [
  '终局收盘。资产榜不会说谎，天台和领奖台只隔一个仓位。',
  '十轮结束，有人封神，有人封仓。感谢各位为市场贡献的每一滴流动性。',
  '资本永不眠，但今天的盘该收了。下一局，帮主还在大气层等你。',
];

function joinNames(names) {
  return names.filter(Boolean).join('、') || '暂无';
}

export function fallbackBossSpeech(ctx = {}) {
  const { kind = 'opening', round = 1, insiders = [], targetName, topName, humanOutsider, allianceExists, hasAllianceHuman, rngPick, eventId } = ctx;
  if (kind === 'event') {
    return FALLBACK_EVENT_LINES[eventId] || '市场异动已经发生，帮主正在翻小本本。';
  }
  if (kind === 'gang') {
    return FALLBACK_GANG_LINES[eventId] || '帮派那点事，帮主都记在小本本上。';
  }
  if (kind === 'ending') {
    return rngPick ? rngPick(FALLBACK_ENDINGS) : FALLBACK_ENDINGS[0];
  }
  if (kind === 'taunt') {
    const line = rngPick ? rngPick(FALLBACK_TAUNTS) : FALLBACK_TAUNTS[0];
    return humanOutsider ? `【${humanOutsider}】${line}` : line;
  }

  const lines = [];
  const opening = rngPick ? rngPick(FALLBACK_OPENINGS) : FALLBACK_OPENINGS[0];
  lines.push(`第 ${String(round).padStart(2, '0')} 轮开盘。${opening}`);
  if (insiders.length) {
    lines.push(`本轮帮内人：${joinNames(insiders)}。护盘目标【${targetName || '待定'}】，净买入不少于 100 股；护盘有功，分账吃肉，违抗帮规，踢出掰帮。`);
  }
  if (allianceExists) {
    lines.push(hasAllianceHuman ? '合帮的朋友也听好了：帮主不介意把你们一起写进小本本。' : '合帮已成立，警惕合帮打金融牌，责任全在合帮。');
  } else if (round >= 3) {
    lines.push('第三轮了，合帮的椅子还空着。想反抗帮主？先把联名出资的银子备好。');
  }
  if (humanOutsider && !insiders.includes(humanOutsider)) {
    lines.push(`【${humanOutsider}】本轮不在帮内，8% 保护费请自觉，别逼帮主亲自催账。`);
  }
  if (topName) {
    lines.push(`当前资产榜领跑的是【${topName}】，已列入帮主重点观察名单。`);
  }
  return lines.join(' ');
}

/**
 * 调用 OpenAI 兼容接口生成帮主台词；3 秒超时。失败返回 null。
 */
export async function generateLLMSpeech(ctx = {}) {
  if (!llmConfigured()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const prompt = [
      '你正在主持一场名为《资本大富翁：十人商战》的网页派对游戏，扮演 AI 经济黑帮“掰帮”的帮主“大肥鱼帮主 dsflash1214”。',
      '风格：贱萌、嚣张、毒舌、幽默，全部限定在游戏里的股票、泡沫、帮派、保护费语境；可以化用“这波是双赢，帮主赢两次”“搬起石头砸自己的脚”“草台班子经济学”等网络梗，但不要涉及现实政治人物、现实敏感事件、歧视与低俗内容。',
      '【严禁剧透】绝对不要预告、暗示或透露下一轮及未来的任何黑天鹅/宏观事件、股票涨跌方向、目标价位、触发条件、持续时间、后续规则或玩家下一步行动；不要使用“下一轮会…”“即将…”“大的要来了”“稳中向好（指方向向下）”“建议买/卖/做多/做空”等表述，也不要猜测未发生的事。只点评已经发生的事实、当前可见的盘面与帮派关系；不确定时就用毒舌打岔。',
      '只输出帮主的一句或两句中文台词，不要输出引号、markdown、解释或旁白。120 字以内。',
      `当前局面：第 ${ctx.round || 1} 轮；本轮帮内人：${joinNames(ctx.insiders || [])}；护盘目标：${ctx.targetName || '待定'}；当前榜一：${ctx.topName || '未知'}；合帮是否成立：${ctx.allianceExists ? '是' : '否'}；玩家【${ctx.humanOutsider || '无'}】是帮外缴费人。`,
      ctx.eventId ? `刚刚已发生的大事件：${ctx.eventId}（仅可点评已经发生的影响，不得预测后续）。` : '',
      '请用帮主口吻即兴发挥一句开场/点评。',
    ].filter(Boolean).join('\n');
    const resp = await fetch(endpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || 'dsflash1214',
        messages: [
          { role: 'system', content: '你是游戏 NPC“大肥鱼帮主 dsflash1214”，只输出游戏内中文台词。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.9,
        max_tokens: 160,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text || typeof text !== 'string') return null;
    const clean = text.replace(/^["“]|["”]$/g, '').trim().slice(0, 220);
    return clean || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function publicBotLine(rng) {
  return rng.pick(BOT_PUBLIC_LINES);
}

export function groupBotLine(rng, stockName = '这只票') {
  return rng.pick(BOT_GROUP_LINES).replaceAll('{stock}', stockName);
}

export { BOSS };

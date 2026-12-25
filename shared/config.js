/**
 * 《资本大富翁：十人商战》核心配置
 * 所有数值、棋盘格、公司、角色、黑天鹅、卡牌均在此维护，便于后续平衡与美术主题替换。
 */

export const GAME = {
  TOTAL_ROUNDS: 10,
  START_CASH: 300000,
  SHARES: 1000000,
  CONTROL_SHARES: 1000,
  RENT_RATE: 0.2,
  PROTECTION_RATE: 0.08,
  INSIDER_TASK_SHARES: 100,
  FEE_SPLIT_TO_INSIDERS: 0.3,
  INSIDER_COUNT: 3,
  ALLIANCE_MIN_ROUND: 3,
  ALLIANCE_CONTRIBUTION: 10000,
  GANG_CREATE_COST: 5000,
  GANG_OPS_AMOUNT: 10000,
  BAILOUT_CASH: 30000,
  BAILOUT_AGAIN_CASH: 12000,
  BAILOUT_WINDFALL_ROUNDS: 2,
  SNIPE_RATE: 0.08,
  PROTECTION_THRESHOLD_SHARES: 10000000, // 仅用于说明，无实际用途
  BUBBLE_THRESHOLD: 1.35,
  BUBBLE_ROUNDS: 2,
  BUBBLE_DROP: 0.7,
  RENT_DOUBLE_ROUNDS: 2,
  SUBSIDY_8TH: 6000,
  SUBSIDY_10TH: 10000,
  TICKER_MAX: 24,
  FEED_MAX: 90,
  GROUP_MSG_MAX: 60,
  DICE_AUTO_MS: 8000,
  DICE_MAX_MS: 15000,
  TRADE_QTY_STEPS: [100, 500, 1000],
  PHASES: {
    opening: 10000,
    rollingMax: 15000,
    autoRollAt: 8000,
    trading: 240000,
    closing: 9000,
    countdown: 3000,
  },
  SPEED_OPTIONS: [
    { id: 'standard', label: '标准节奏', detail: '每轮交易 4 分钟 · 整局约 45–50 分钟', scale: 1 },
    { id: 'fast', label: '快速转场', detail: '仅压缩开盘/掷骰/收盘，交易仍为 4 分钟', scale: 0.35 },
  ],
};

/** v2 市场：隐藏量化基金、做市流动性、融券与冲击模型 */
export const MARKET_V2 = {
  QUANT_FUND_COUNT: 30,
  QUANT_CAPITAL_BANDS: [
    { count: 10, min: 200000, max: 400000 },
    { count: 10, min: 400000, max: 700000 },
    { count: 10, min: 700000, max: 1000000 },
  ],
  QUANT_TICK_MS: 1000,
  QUANT_TICK_BUDGET_RATIO: 0.06,
  QUANT_MAX_ORDERS_PER_TICK: 3,
  /** 每只股票开盘双边基础盘口挂单额下限（元） */
  BASE_BOOK_VALUE: 300000,
  /** 单笔冲击：订单名义金额 / 基础流动性 × IMPACT_K，封顶 MAX_IMPACT */
  IMPACT_K: 0.03,
  MAX_IMPACT: 0.08,
  /** 单笔玩家市价单数量上限（股）；v2 下可交易数量大幅提高，默认按 100 股步进 */
  MAX_ORDER_SHARES: 200000,
  QUANT_SNAPSHOT_KEEP: 120,
};

/** 正式融券（证券借贷）参数 */
export const SHORT_CONFIG = {
  INITIAL_MARGIN_RATIO: 0.5,
  MAINTENANCE_RATIO: 1.3,
  BORROW_FEE_RATE_PER_ROUND: 0.003,
  /** 每股可借券上限：总股本的 30% */
  LENDABLE_RATIO: 0.3,
};

export const CHARACTERS = [
  {
    id: 'm1',
    key: 'char_m1',
    gender: '男',
    role: '卷王科技程序员',
    shortRole: '卷王程序员',
    botName: '阿卷',
    color: '#2563EB',
    image: '/assets/characters/char_m1.webp',
    desc: '蓝色卫衣、黑框眼镜、微翘呆毛，手握冰美式，机敏有干劲。',
    anchor: '冰美式 · 代码',
  },
  {
    id: 'm2',
    key: 'char_m2',
    gender: '男',
    role: '华尔街金融精英',
    shortRole: '华尔街精英',
    botName: '老钱',
    color: '#9F1239',
    image: '/assets/characters/char_m2.webp',
    desc: '酒红西装马甲配领带、油亮背头、金丝眼镜与金色计算器，自信歪嘴笑。',
    anchor: '金算盘 · 马甲',
  },
  {
    id: 'm3',
    key: 'char_m3',
    gender: '男',
    role: '松弛感包租公',
    shortRole: '松弛包租公',
    botName: '陈房东',
    color: '#059669',
    image: '/assets/characters/char_m3.webp',
    desc: '复古花衬衫、圆黑墨镜、粗金链与一大串夸张钥匙，满脸喜感。',
    anchor: '钥匙串 · 花衬衫',
  },
  {
    id: 'm4',
    key: 'char_m4',
    gender: '男',
    role: '佛系摸鱼打工人',
    shortRole: '摸鱼打工人',
    botName: '阿咸',
    color: '#D97706',
    image: '/assets/characters/char_m4.webp',
    desc: '黄色连帽衫、挂脖耳机、微醺死鱼眼，怀抱蠢萌咸鱼抱枕，自带“已老实”气质。',
    anchor: '咸鱼抱枕 · 耳机',
  },
  {
    id: 'm5',
    key: 'char_m5',
    gender: '男',
    role: '狂热散户冲浪少年',
    shortRole: '冲浪散户',
    botName: '小冲',
    color: '#EA580C',
    image: '/assets/characters/char_m5.webp',
    desc: '橙色冲锋衣、反戴棒球帽、热血表情，高举涨停 K 线手机，随时准备梭哈。',
    anchor: '涨停手机 · 梭哈',
  },
  {
    id: 'm6',
    key: 'char_m6',
    gender: '男',
    role: '宏观懂王保温杯大爷',
    shortRole: '懂王大爷',
    botName: '王大爷',
    color: '#475569',
    image: '/assets/characters/char_m6.webp',
    desc: '藏青立领马甲、白眉小胡子，手捧不锈钢保温杯，一脸“我在大气层”的高深微笑。',
    anchor: '保温杯 · 大气层',
  },
  {
    id: 'f1',
    key: 'char_f1',
    gender: '女',
    role: '霸道资本女总裁',
    shortRole: '霸道女总裁',
    botName: '苏总',
    color: '#7C3AED',
    image: '/assets/characters/char_f1.webp',
    desc: '剪裁利落的紫色西装、干练短发，手持平板与钢笔，冷静强大气场。',
    anchor: '平板 · 钢笔',
  },
  {
    id: 'f2',
    key: 'char_f2',
    gender: '女',
    role: '量化极客双马尾少女',
    shortRole: '量化双马尾',
    botName: '小极',
    color: '#0D9488',
    image: '/assets/characters/char_f2.webp',
    desc: '深色双马尾配发卡、额头架赛博护目镜、宽松卫衣，俏皮比耶。',
    anchor: '护目镜 · 比耶',
  },
  {
    id: 'f3',
    key: 'char_f3',
    gender: '女',
    role: '消费股时尚买手',
    shortRole: '时尚买手',
    botName: 'Luna',
    color: '#EC4899',
    image: '/assets/characters/char_f3.webp',
    desc: '珊瑚色贝雷帽配风衣、大波浪卷发、头顶墨镜，手提几何风精品购物袋。',
    anchor: '贝雷帽 · 购物袋',
  },
  {
    id: 'f4',
    key: 'char_f4',
    gender: '女',
    role: '玄学炒股占卜妹',
    shortRole: '玄学占卜妹',
    botName: '小玄',
    color: '#4F46E5',
    image: '/assets/characters/char_f4.webp',
    desc: '星月纹靛蓝披肩与耳环，手捧悬浮红绿 K 线的发光水晶球，神秘又俏皮。',
    anchor: '水晶球 · 星月',
  },
];

export const CHARACTER_BY_ID = Object.fromEntries(CHARACTERS.map((c) => [c.id, c]));
export const BOT_CHARACTER_IDS = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'f1', 'f2', 'f3', 'f4'];

export const BOSS = {
  id: 'boss',
  name: 'dsflash1214',
  title: '大肥鱼帮主',
  gangName: '掰帮',
  color: '#F59E0B',
  image: '/assets/characters/boss.webp',
  desc: '圆滚滚、富态又自带江湖霸气的大肥鱼。墨镜、金链、歪戴礼帽，双鳍夹着金算盘与钞票扇，贱萌又嚣张。',
  motto: '这波我在大气层，你在天台层。',
};

export const SECTORS = {
  tech: { id: 'tech', label: '科技', fullLabel: '科技板块', color: '#3B82F6', soft: '#EAF2FF', ink: '#1D4ED8', mark: '科' },
  realty: { id: 'realty', label: '地产', fullLabel: '地产板块', color: '#F97316', soft: '#FFF0E2', ink: '#C2410C', mark: '地' },
  finance: { id: 'finance', label: '金融', fullLabel: '金融板块', color: '#8B5CF6', soft: '#F2EDFF', ink: '#6D28D9', mark: '金' },
  consumer: { id: 'consumer', label: '消费', fullLabel: '消费板块', color: '#EC4899', soft: '#FFEBF4', ink: '#BE185D', mark: '消' },
  energy: { id: 'energy', label: '能源', fullLabel: '能源特别板块', color: '#F59E0B', soft: '#FFF7DF', ink: '#B45309', mark: '能' },
};

/** 环形 28 格：8×8 外圈，从左上角上方起点顺时针排布（坐标为 8×8 网格的 x,y） */
export const RING_COORDS = (() => {
  const coords = [];
  for (let x = 0; x <= 7; x++) coords.push({ x, y: 7 }); // 0-7 底边
  for (let y = 6; y >= 0; y--) coords.push({ x: 7, y }); // 8-14 右边
  for (let x = 6; x >= 0; x--) coords.push({ x, y: 0 }); // 15-21 顶边
  for (let y = 1; y <= 6; y++) coords.push({ x: 0, y }); // 22-27 左边
  return coords;
})();

export const CELL_KIND = {
  COMPANY: 'company',
  SWAN: 'swan',
  WINDFALL: 'windfall',
  INTERNET: 'internet',
  GANG: 'gang',
};

/**
 * 28 格定义：
 * 12 公司格 + 4 黑天鹅 + 4 高收益风口 + 4 互联网事件 + 4 帮派/黑市 = 28
 */
export const BOARD_CELLS = [
  { pos: 0, kind: 'windfall', variant: 'subsidy', name: '政策补贴', sub: '风口格', desc: '现金 +¥20,000。' },
  { pos: 1, kind: 'company', companyId: 'tech_penguin' },
  { pos: 2, kind: 'windfall', variant: 'subsidy', name: '政策补贴', sub: '风口格', desc: '现金 +¥20,000。' },
  { pos: 3, kind: 'swan', index: 0, name: '未知异动', desc: '踩中触发随机市场异动（每格整局仅触发一次）。' },
  { pos: 4, kind: 'company', companyId: 'tech_leader' },
  { pos: 5, kind: 'internet', variant: 'lao', name: '已老实', sub: '互联网梗', desc: '现金 -¥2,000，并收获一句“已老实”。' },
  { pos: 6, kind: 'company', companyId: 'tech_cloud' },
  { pos: 7, kind: 'windfall', variant: 'unicorn', name: '独角兽分红', sub: '风口格', desc: '现金 +¥8,000，科技板块全部 +8%。' },
  { pos: 8, kind: 'company', companyId: 'realty_pie' },
  { pos: 9, kind: 'windfall', variant: 'unicorn', name: '独角兽分红', sub: '风口格', desc: '现金 +¥8,000，科技板块全部 +8%。' },
  { pos: 10, kind: 'swan', index: 1, name: '未知异动', desc: '踩中触发随机市场异动（每格整局仅触发一次）。' },
  { pos: 11, kind: 'company', companyId: 'realty_home' },
  { pos: 12, kind: 'internet', variant: 'live', name: '直播带货', sub: '互联网梗', desc: '现金 +¥6,000，直播间家人们冲了一波。' },
  { pos: 13, kind: 'company', companyId: 'realty_wanda' },
  { pos: 14, kind: 'gang', variant: 'exempt', name: '黑市·豁免', sub: '保护费豁免令', desc: '花 ¥5,000 购买【保护费豁免令】，下次保护费自动豁免。' },
  { pos: 15, kind: 'company', companyId: 'fin_leek' },
  { pos: 16, kind: 'windfall', variant: 'hot', name: '热搜爆单', sub: '风口格', desc: '现金 +¥5,000，消费板块全部 +15%。' },
  { pos: 17, kind: 'swan', index: 2, name: '未知异动', desc: '踩中触发随机市场异动（每格整局仅触发一次）。' },
  { pos: 18, kind: 'company', companyId: 'fin_modu' },
  { pos: 19, kind: 'internet', variant: 'layoff', name: '大厂优化', sub: '互联网梗', desc: '现金 -¥4,000，N+1 到账前先交一笔“成长费”。' },
  { pos: 20, kind: 'company', companyId: 'fin_datong' },
  { pos: 21, kind: 'gang', variant: 'intel', name: '黑市·情报', sub: '黑市情报', desc: '花 ¥4,000 购买一条黑市情报，可能截获某个群的聊天记录。' },
  { pos: 22, kind: 'company', companyId: 'cons_pdd' },
  { pos: 23, kind: 'windfall', variant: 'angel', name: '天使轮翻倍', sub: '风口格', desc: '现金 +¥10,000，且接下来 2 轮风口收益翻倍。' },
  { pos: 24, kind: 'swan', index: 3, name: '未知异动', desc: '踩中触发随机市场异动（每格整局仅触发一次）。' },
  { pos: 25, kind: 'company', companyId: 'cons_coffee' },
  { pos: 26, kind: 'internet', variant: 'reversal', name: '热搜反转', sub: '互联网梗', desc: '随机事件：50% 现金 +¥8,000，50% 现金 -¥3,000。' },
  { pos: 27, kind: 'company', companyId: 'cons_ev' },
];

export const INITIAL_COMPANIES = [
  { id: 'tech_penguin', name: '企鹅互娱', short: '企鹅互娱', sector: 'tech', price: 22.0, issuePrice: 22.0, boardPos: 1 },
  { id: 'tech_leader', name: '遥遥领先科技', short: '遥遥领先', sector: 'tech', price: 18.0, issuePrice: 18.0, boardPos: 4 },
  { id: 'tech_cloud', name: '福报云算', short: '福报云算', sector: 'tech', price: 16.0, issuePrice: 16.0, boardPos: 6 },
  { id: 'realty_pie', name: '大饼地产', short: '大饼地产', sector: 'realty', price: 12.0, issuePrice: 12.0, boardPos: 8 },
  { id: 'realty_home', name: '碧水家园', short: '碧水家园', sector: 'realty', price: 9.0, issuePrice: 9.0, boardPos: 11 },
  { id: 'realty_wanda', name: '万达乐城', short: '万达乐城', sector: 'realty', price: 14.0, issuePrice: 14.0, boardPos: 13 },
  { id: 'fin_leek', name: '韭菜金服', short: '韭菜金服', sector: 'finance', price: 10.0, issuePrice: 10.0, boardPos: 15 },
  { id: 'fin_modu', name: '魔都证券', short: '魔都证券', sector: 'finance', price: 13.0, issuePrice: 13.0, boardPos: 18 },
  { id: 'fin_datong', name: '大通钱庄', short: '大通钱庄', sector: 'finance', price: 8.0, issuePrice: 8.0, boardPos: 20 },
  { id: 'cons_pdd', name: '拼夕夕百货', short: '拼夕夕', sector: 'consumer', price: 15.0, issuePrice: 15.0, boardPos: 22 },
  { id: 'cons_coffee', name: '熬夜咖啡', short: '熬夜咖啡', sector: 'consumer', price: 11.0, issuePrice: 11.0, boardPos: 25 },
  { id: 'cons_ev', name: '星辰电车', short: '星辰电车', sector: 'consumer', price: 20.0, issuePrice: 20.0, boardPos: 27 },
];

export const IPO_POOL = [
  { id: 'ipo_bubble_tea', name: '量子奶茶', short: '量子奶茶', sector: 'consumer', price: 18.0 },
  { id: 'ipo_cyber_pancake', name: '赛博烧饼', short: '赛博烧饼', sector: 'consumer', price: 16.0 },
  { id: 'ipo_slack_office', name: '摸鱼办公', short: '摸鱼办公', sector: 'tech', price: 20.0 },
  { id: 'ipo_star_estate', name: '星际地产', short: '星际地产', sector: 'realty', price: 14.0 },
  { id: 'ipo_wooden_fish', name: '电子木鱼', short: '电子木鱼', sector: 'tech', price: 22.0 },
];

export const CNPC = {
  id: 'cnpc',
  name: '中国石油',
  short: '中国石油',
  sector: 'energy',
  issuePrice: 21.8,
  firstDayPrice: 48.0,
  shares: 10000,
  sectorTag: '能源特别板块',
  buffettNews: '【巴菲特】已高位清仓【中国石油】全部筹码套现离场',
  listNews: '【中国石油】A 股今日上市，开盘报 48.00 元（较发行价 +120%），首日交易开放',
  curseRange: [0.7, 0.8],
};

export const WIND_FALL = {
  subsidy: { name: '政策补贴', cash: 20000 },
  unicorn: { name: '独角兽分红', cash: 8000, sectorBoost: { sector: 'tech', rate: 0.08 } },
  hot: { name: '热搜爆单', cash: 5000, sectorBoost: { sector: 'consumer', rate: 0.15 } },
  angel: { name: '天使轮翻倍', cash: 10000, windfallDoubleRounds: 2 },
};

export const INTERNET_EVENTS = {
  lao: { name: '已老实', cash: -2000, line: '已老实，求放过。' },
  live: { name: '直播带货', cash: 6000, line: '家人们，三二一，上链接！' },
  layoff: { name: '大厂优化', cash: -4000, line: '毕业快乐，N+1 正在走流程。' },
  reversal: { name: '热搜反转', line: '热搜挂了一整天，剧情反转了两次。' },
};

export const BLACK_MARKET = {
  exempt: { card: 'exempt', name: '保护费豁免令', cost: 5000, desc: '下一次被收掰帮保护费时自动豁免。' },
  intel: { card: null, name: '黑市情报', cost: 4000, desc: '随机截获一条群聊记录；若无群聊则打探本轮帮主护盘目标。' },
};

export const CARDS = {
  exempt: {
    id: 'exempt',
    name: '保护费豁免令',
    icon: 'exempt',
    desc: '下一次被收取掰帮 8% 保护费时自动豁免，并消耗此牌。',
    shortDesc: '自动豁免下一次保护费',
  },
  snipe: {
    id: 'snipe',
    name: '精准做空榜一券',
    icon: 'snipe',
    desc: '立即锁定当前榜一：下一轮结算时，对方支付其总资产 8% 的现金给你（第 10 轮立即结算）。',
    shortDesc: '锁定榜一 · 下一轮收取其 8% 资产',
  },
};

export const BLACK_SWANS = [
  {
    id: 'asia1997',
    name: '1997 亚洲金融风暴',
    short: '亚洲金融风暴',
    icon: 'storm',
    tag: '历史异动',
    tone: 'danger',
    summary: '金融 -35% · 地产 -15% · 帮派联合护盘',
    detail: '外资定向狙击，金融板块暴跌 -35%、地产板块 -15%。各帮派自动动用公账参与联合护盘：总护盘 ≥ ¥30,000 则成功，金融板块仅 -15%，各帮派出资翻倍返还；失败则公账出资没收。',
  },
  {
    id: 'oil1973',
    name: '1973 石油危机',
    short: '石油危机',
    icon: 'oil',
    tag: '历史异动',
    tone: 'warning',
    summary: '星辰电车 +60% · 消费 -30% · 过路费×2',
    detail: '能源与通胀飙升：消费板块暴跌 -30%，仅【星辰电车】逆势暴涨 +60%；全场公司过路合作费翻倍。',
  },
  {
    id: 'crash2015',
    name: '2015 中国千股跌停',
    short: '千股跌停',
    icon: 'crash',
    tag: '历史异动',
    tone: 'danger',
    summary: '70% 股票跌停 -15% · 当轮禁卖 · 后三名补贴 ¥8,000',
    detail: '流动性瞬间枯竭：全场随机 70% 的股票直接锁死跌停板，价格 -15% 且当轮禁止卖出。触发时总资产后三名获得“国家队救市补贴” ¥8,000。',
  },
  {
    id: 'subprime2008',
    name: '2008 次贷危机',
    short: '次贷危机',
    icon: 'house',
    tag: '历史异动',
    tone: 'danger',
    summary: '金融 -45% · 现金王抄底不良资产包',
    detail: '金融板块崩盘 -45%。系统强制低价拍卖“不良资产包”：现金最多的玩家以 4 折价格获得 300 股某金融公司股票，现金为王，满仓者受损。',
  },
  {
    id: 'dotcom2000',
    name: '2000 互联网泡沫',
    short: '互联网泡沫',
    icon: 'bubble',
    tag: '历史异动',
    tone: 'warning',
    summary: '科技股随机一半翻倍 · 一半退市归零',
    detail: '科技板块随机一半公司市值翻倍，另一半直接“PPT 退市”股价归零。极致心跳赌运，瞬间决定生死。',
  },
  {
    id: 'meme2021',
    name: '2021 散户逼空',
    short: '散户逼空',
    icon: 'rocket',
    tag: '历史异动',
    tone: 'warning',
    summary: '最低市值垃圾股 +150% · 空头爆仓',
    detail: '全场市值最低的垃圾股单轮暴涨 +150%，所有做空该股的空头仓位直接爆仓结算赔付。穷人买垃圾股反杀大庄家。',
  },
  {
    id: 'circuit2020',
    name: '2020 史诗熔断',
    short: '史诗熔断',
    icon: 'circuit',
    tag: '历史异动',
    tone: 'warning',
    summary: '全盘熔断禁卖 · 随机红包/仓储费',
    detail: '全场触发熔断：当轮禁止卖出股票；每位玩家随机获得 ¥2,000–¥8,000 红包，或缴纳 ¥3,000–¥6,000 仓储费。',
  },
];

export const BLACK_SWAN_BY_ID = Object.fromEntries(BLACK_SWANS.map((e) => [e.id, e]));

export const PHASE_META = {
  opening: { label: '开盘与播报', short: '开盘播报', desc: '播报本轮 IPO 新股、盘面快讯与帮主宣言', icon: 'bell' },
  rolling: { label: '全员同步掷骰', short: '同步掷骰', desc: '10 人同时掷骰，棋子同步跳跃', icon: 'dice' },
  trading: { label: '集中股市与暗战', short: '集中交易', desc: '自由买卖股票、帮派公账攻防、明暗拉群密谋', icon: 'chart' },
  closing: { label: '收盘与电子记账', short: '收盘结算', desc: '结算股价、保护费、逆风补贴与暗群泄露', icon: 'ledger' },
  finished: { label: '终局结算', short: '终局', desc: '第 10 轮收盘，资产榜揭晓', icon: 'crown' },
};

export const ACTS = [
  { id: 1, name: '第一幕 · 黑帮垄断', range: [1, 2], desc: '掰帮一家独大，AI 帮主挑选帮内人、收取 8% 保护费' },
  { id: 2, name: '第二幕 · 双雄商战', range: [3, 4], desc: '合帮成立，掰帮 vs 合帮在股市正面拉盘/砸盘，内鬼潜伏' },
  { id: 3, name: '第三幕 · 诸侯混战', range: [5, 10], desc: '解除帮派数量限制，叛变、自立门户、挖角与一人一帮' },
];

export function actForRound(round) {
  return ACTS.find((a) => round >= a.range[0] && round <= a.range[1]) || ACTS[ACTS.length - 1];
}

export const BOT_GROUP_LINES = [
  '今晚先把【{stock}】砸下来，明天再捡回来。',
  '别让帮主知道我们在群里说话。',
  '我负责挂单护盘，你们别抢跑。',
  '这波消息先别外传，等收盘再看。',
  '【{stock}】的盘口有点薄，一起拉一下？',
  '说好的联合行动，谁先卖谁是内鬼。',
  '别问，问就是帮主说得都对。',
  '我怀疑群里有内鬼，但我不说是谁。',
  '保护费又要交了，不如我们联手做掉这个盘。',
  '群里说话，群外装傻。',
  '别在群里发截图，小心被截胡。',
  '咱们这算不算操纵市场？算，但这是游戏。',
];

export const BOT_PUBLIC_LINES = [
  '这波是双赢，帮主赢两次。',
  '大盘怎么走，全看各位的仓位表演。',
  '强烈谴责恶意做空，并保留进一步加仓的权利。',
  '搬起石头砸自己的脚，说的就是我。',
  '下车容易上车难，家人们谁懂啊。',
  '今天不为赚钱，只为给市场增加流动性。',
  '我在大气层，你们在天台层。',
  '已老实，求放过。',
  '草台班子经济学再次生效。',
  '只要我不卖，就不算亏。',
];

export const GROUP_NAMES = {
  secret: ['夜谈', '小灶', '同盟', '暗号', '地下室', '加密频道'],
  open: ['茶话会', '股友局', '饭局', '摸鱼群'],
};

export const BLACK_MARKET_BY_VARIANT = BLACK_MARKET;

export const BOARD_CELL_BY_POS = Object.fromEntries(BOARD_CELLS.map((c) => [c.pos, c]));
export const COMPANY_BY_ID = Object.fromEntries(INITIAL_COMPANIES.map((c) => [c.id, c]));

export function phaseDuration(phase, speedScale = 1) {
  const base = GAME.PHASES[phase] || 0;
  return Math.round(base * speedScale);
}

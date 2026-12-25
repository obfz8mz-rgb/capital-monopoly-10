# 地图美术主题替换指南

《资本大富翁：十人商战》的主棋盘（背景、棋盘框、28 格底板与配色、板块标签、棋子描边、特殊格图标）由**主题配置 + 素材图片**驱动，不写死在渲染代码里。替换地图美术不需要改游戏规则，也不需要动服务端：新增一个主题 JSON、替换几张图，刷新页面即可切换。

默认内置两套主题，可在标题页、等待大厅、对局内「设置」或 `T` 键切换，也支持 URL 参数：

- `深海金环`（默认）：深海军蓝 × 暖金几何
- `极光霓虹`：极光青紫 × 霓虹夜色
- 直接访问：`http://127.0.0.1:3000/?theme=aurora&skipintro=1`

> 当前只替换“美术表现”，不改棋盘 28 格、公司、板块与事件规则；如需改变棋盘布局/格子数量，需要同时调整 `shared/config.js` 与 `public/js/game/geometry.js`（进阶用法，见文末）。

---

## 1. 目录与加载方式

```text
public/
├─ themes/
│  ├─ manifest.json          # 主题清单：id、名称、配置文件、切换按钮色卡
│  ├─ board-deepsea.json     # 默认主题配置
│  ├─ board-aurora.json      # 替换主题配置
│  └─ README.md              # 本文件
├─ assets/map/
│  ├─ deepsea-backdrop.svg   # 默认主题全屏背景（1920×1080 画布逻辑坐标）
│  ├─ deepsea-board.svg      # 默认主题棋盘框（800×800，绘于 480,112）
│  ├─ aurora-backdrop.svg
│  └─ aurora-board.svg
└─ js/game/
   ├─ board.js               # 主题驱动的棋盘渲染器（背景、棋盘、28 格、图标、标签）
   ├─ geometry.js            # 逻辑画布 1920×1080 与棋盘区域 (480,112) 800×800 等布局常量
   └─ draw.js                # 字体、圆角、K 线、图标绘制工具
```

`public/js/theme.js` 启动时读取 `/themes/manifest.json`，再加载清单中每个 `file` 指向的 JSON 并缓存。当前选择顺序：`URL ?theme=` → `localStorage` 上次选择 → `manifest.default`。游戏内切换即时重绘并重新加载该主题引用的图片；无需重启服务。

---

## 2. 主题 JSON 字段

以 `board-deepsea.json` 为例：

```jsonc
{
  "id": "deepsea",
  "name": "深海金环",
  "subtitle": "默认主题 · 深海军蓝 × 暖金几何",
  "palette": {
    "bgTop": "#07101F", "bgBottom": "#0C172B",
    "panel": "rgba(10,18,34,0.90)", "panelSoft": "rgba(13,24,44,0.76)",
    "panelBorder": "rgba(148,163,184,0.24)", "panelLine": "rgba(148,163,184,0.14)",
    "text": "#F8FAFC", "muted": "#A7B4C8", "dim": "#6F7F97",
    "gold": "#FBBF24", "goldDeep": "#F59E0B", "goldSoft": "rgba(251,191,36,0.14)",
    "cyan": "#22D3EE", "cyanSoft": "rgba(34,211,238,0.12)",
    "purple": "#A78BFA", "purpleSoft": "rgba(167,139,250,0.14)",
    "danger": "#F43F5E", "dangerSoft": "rgba(244,63,94,0.14)",
    "up": "#EF4444",          // 涨：A 股红
    "down": "#10B981",        // 跌：翡翠绿
    "tagBg": "rgba(15,23,42,0.78)", "tagText": "#F8FAFC", "buttonText": "#0B1428"
  },
  "board": {
    "origin": { "x": 480, "y": 112 },   // 棋盘左上角（逻辑坐标，1920×1080 画布）
    "cellSize": 100,
    "tile": {                           // 格子底板样式
      "bg": "#F7F4EA", "bgAlt": "#FFFDF8", "text": "#1B2436", "muted": "#64748B",
      "border": "rgba(15,23,42,0.10)", "shadow": "rgba(2,6,23,0.38)",
      "radius": 15, "inset": 4, "topBand": 7
    },
    "token": { "radius": 10.5, "ring": "#FFFFFF", "shadow": "rgba(0,0,0,0.45)" },
    "labels": true,                     // 是否显示 4 个板块标签
    "sector": {                         // 四大板块 + 能源（中国石油）配色
      "tech":    { "color": "#3B82F6", "soft": "#E9F1FF", "ink": "#1D4ED8" },
      "realty":  { "color": "#F97316", "soft": "#FFF1E5", "ink": "#C2410C" },
      "finance": { "color": "#8B5CF6", "soft": "#F3EEFF", "ink": "#6D28D9" },
      "consumer":{ "color": "#EC4899", "soft": "#FFECF5", "ink": "#BE185D" },
      "energy":  { "color": "#F59E0B", "soft": "#FFF7DF", "ink": "#B45309" }
    },
    "special": {                        // 特殊格底色 / 文字 / 强调色
      "swan":     { "bg": "#6F1D27", "bgAlt": "#4A131B", "ink": "#FEE2E2", "accent": "#F87171", "sub": "#FCA5A5" },
      "swanRelic":{ "bg": "#3A2730", "bgAlt": "#2D1F26", "ink": "#CBD5E1", "accent": "#94A3B8" },
      "windfall": { "bg": "#FFF3CE", "bgAlt": "#FFE8A8", "ink": "#6B3B00", "accent": "#D98A00" },
      "internet": { "bg": "#E3F7FF", "bgAlt": "#CFF1FF", "ink": "#0E5A72", "accent": "#0891B2" },
      "gang":     { "bg": "#2A1E4D", "bgAlt": "#1F163B", "ink": "#EDE9FE", "accent": "#A78BFA" },
      "delisted": { "bg": "#D7DCE3", "bgAlt": "#C3CAD4", "ink": "#6B7280", "accent": "#9CA3AF" }
    },
    "boardFrame": { "stroke": "rgba(251,191,36,0.58)", "glow": "rgba(251,191,36,0.18)" },
    "particles": "gold",
    "assets": {
      "backdrop": "/assets/map/deepsea-backdrop.svg",  // 可选：全屏背景图
      "board":    "/assets/map/deepsea-board.svg",     // 可选：棋盘框底图
      "tileTexture": null,                             // 可选：叠加在格子底板上的纹理图（16% 透明度）
      "icons": {}                                      // 可选：覆盖特殊格/公司格矢量图标
    }
  }
}
```

### 哪些地方一定需要改

只换配色：改 `palette` 和 `board.sector / board.special / board.tile` 即可。
换整张地图美术：替换 `board.assets.backdrop`、`board.assets.board`，再微调上述颜色；这两个图片按逻辑坐标绘制：

- `backdrop`：铺满 1920×1080；建议自带底色、几何线条、光晕，但**不要画 28 格和 UI 面板**，那些由代码绘制。
- `board`：绘于 `board.origin`（默认 480,112），尺寸 800×800；建议只画棋盘外框、角落装饰、中央环纹；28 格和中央大屏会覆盖其上。
- 图片支持 SVG / PNG / WebP / JPG，路径写相对站点根目录的 `/assets/...`。不需要重启，刷新页面即可。

### 可选：替换格子图标图片

`board.assets.icons` 里的键会覆盖对应格子的矢量图标（原始矢量图标在 `public/js/game/icons.js`，颜色随主题强调色变化）。可用键：

- `swan`：黑天鹅格
- `windfall_subsidy` / `windfall_unicorn` / `windfall_hot` / `windfall_angel`：四种风口格
- `internet_lao` / `internet_live` / `internet_layoff` / `internet_reversal`：四种互联网梗格
- `gang_short` / `gang_shield` / `gang_exempt` / `gang_intel`：四种黑市/帮派格
- `company`：所有公司格（默认使用矢量/文字，不建议整格替图以免价格和控股标记被盖住）

示例：

```json
"assets": {
  "backdrop": "/assets/map/my-backdrop.webp",
  "board": "/assets/map/my-board.webp",
  "tileTexture": "/assets/map/my-paper-texture.png",
  "icons": {
    "swan": "/assets/map/icons/my-swan.svg",
    "gang_short": "/assets/map/icons/my-short.svg"
  }
}
```

### 可选：调整格子几何

`board.tile.radius`（圆角）、`tile.inset`（格内缩进）、`tile.topBand`（顶部色带高度）、`token.radius`（棋子半径）可以直接改，渲染器会按新值绘制。`board.origin` 与 `cellSize` 默认 480,112 / 100，与 `geometry.js` 的棋盘点位/棋盘点击热区联动；如改动这两项，请同时改 `public/js/game/geometry.js` 里的 `BOARD` 常量，保持 `cellSize` 与 `RING_COORDS` 步长一致。

---

## 3. 新增一套主题（3 步）

1. **复制配置**：`cp public/themes/board-deepsea.json public/themes/board-my-theme.json`，修改 `id`、`name`、`subtitle`、配色和素材路径。
2. **准备美术图**：把后台图、棋盘框、可选纹理/图标放到 `public/assets/map/my-theme/`，并在 JSON 里用 `/assets/map/my-theme/...` 引用。
3. **登记清单**：在 `public/themes/manifest.json` 的 `themes` 数组追加：
   ```json
   { "id": "my-theme", "name": "我的主题", "subtitle": "自定义 · 说明", "file": "/themes/board-my-theme.json", "swatch": ["#081226", "#FFB020", "#33E0FF"] }
   ```
   刷新页面，在标题页顶部「地图主题」、大厅「主题」、对局内「设置 → 地图主题」或按 `T` 切换；也可以直接访问 `?theme=my-theme`。

> 主题切换只影响主棋盘渲染（含 K 线红绿语义色）；标题页、开屏轮播、等待大厅和入场登记（上传头像/姓名）是独立视觉，不随地图主题变化，避免录屏时标题/大厅风格被误改。

---

## 4. AI 角色与开屏素材（非地图）

自「开场自助上传头像」版本起，**真人玩家不再使用内置角色图**：每名真人开场自行上传头像（或使用按昵称生成的首字头像），由 `/api/avatars` 接口保存，页面通过玩家的 `avatarUrl` 读取。接口与字段说明见项目根目录 `README.md` 的「开场头像与姓名：自助上传与预留接口」。

仓库内置的静态图片继续用于 **AI 陪玩、帮主、规则图与回退**：

- `public/assets/characters/char_m1..m6.webp`、`char_f1..f4.webp`：10 个 AI 陪玩的内置角色图（也是无自定义头像时的回退图）
- `public/assets/characters/boss.webp`：AI 帮主「大肥鱼帮主 dsflash1214」
- `public/assets/rules/rule-1..3.webp`：开屏轮播 / 规则手册 1、2、3

如需替换 AI 角色或开屏图，直接用同名 WebP 覆盖上述文件（推荐 720×720 角色、1920×1080 规则图）并刷新页面即可；AI 头像、AI 帮主卡片与开屏轮播会自动读取新文件。真人自上传头像无需改动这些文件。

> 原始高清 AI 生成源图（更大、体积约 50MB）已另行归档，不随精简版仓库分发；仓库只保留运行所需的压缩后 WebP 与主题 SVG。

---

## 5. 画布与 4K 约定

- 主棋盘画布逻辑坐标固定为 **1920×1080**，backing store 为 **3840×2160（2×）**，按 30fps 渲染。
- 背景图、棋盘图按 1920×1080 设计即可；如需为 4K 提供更精细的位图，按 2× 尺寸出图（3840×2160 / 1600×1600），渲染时会等比缩放。
- 录屏角标由代码固定在左上角，逻辑边距 24px（4K 下 48px）、字号 18px（4K 下 36px），格式 `第 04 回合  |  视角：张三`，不受地图主题影响。
- 地图主题的图片素材在首次进入对局/切换主题时预加载；避免使用超大 PNG（建议 SVG 或压缩后的 WebP，单张 < 400KB），以免切换等待。

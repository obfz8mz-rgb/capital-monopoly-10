/** 通用 Canvas 2D 绘图工具（主棋盘、弹层、图标共用） */
export const FONT_CN = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Source Han Sans SC", sans-serif';
export const FONT_NUM = '"Bahnschrift", "DIN Alternate", "Segoe UI", "Microsoft YaHei UI", sans-serif';

export function font(size, weight = 600, numeric = false) {
  return `${weight} ${size}px ${numeric ? FONT_NUM : FONT_CN}`;
}

export function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = typeof r === 'number' ? r : Math.min(w, h) / 2;
  const rad = Math.min(rr, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function fillRound(ctx, x, y, w, h, r, fill, stroke = null, lw = 1) {
  roundRect(ctx, x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

export function drawText(ctx, text, x, y, opts = {}) {
  const {
    size = 16,
    weight = 600,
    color = '#F8FAFC',
    align = 'left',
    baseline = 'middle',
    numeric = false,
    maxWidth = null,
    alpha = 1,
    shadow = null,
    letterSpacing = 0,
  } = opts;
  ctx.save();
  ctx.font = font(size, weight, numeric);
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.globalAlpha *= alpha;
  let str = String(text ?? '');
  if (maxWidth != null && letterSpacing === 0) {
    if (ctx.measureText(str).width > maxWidth) {
      while (str.length > 1 && ctx.measureText(`${str}…`).width > maxWidth) str = str.slice(0, -1);
      str += '…';
    }
  }
  if (shadow) {
    ctx.shadowColor = shadow.color || 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = shadow.blur ?? 8;
    ctx.shadowOffsetY = shadow.y ?? 2;
  }
  ctx.fillStyle = color;
  if (letterSpacing && ctx.letterSpacing !== undefined) {
    ctx.letterSpacing = `${letterSpacing}px`;
  }
  ctx.fillText(str, x, y);
  ctx.restore();
  return ctx.measureText(str).width;
}

export function measureText(ctx, text, size = 16, weight = 600, numeric = false) {
  ctx.save();
  ctx.font = font(size, weight, numeric);
  const w = ctx.measureText(String(text ?? '')).width;
  ctx.restore();
  return w;
}

/** 中英混排换行：按字符折行，支持 \n，maxLines 超出加省略号 */
export function wrapText(ctx, text, maxWidth, fontStr, maxLines = 99) {
  ctx.save();
  ctx.font = fontStr;
  const raw = String(text ?? '');
  const paragraphs = raw.split('\n');
  const lines = [];
  for (const para of paragraphs) {
    if (para === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const ch of para) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
  }
  ctx.restore();
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    cut[cut.length - 1] = `${cut[cut.length - 1].slice(0, Math.max(0, cut[cut.length - 1].length - 1))}…`;
    return cut;
  }
  return lines;
}

export function drawWrapped(ctx, text, x, y, maxWidth, opts = {}) {
  const { size = 14, weight = 500, color = '#F8FAFC', lineHeight = size * 1.55, maxLines = 4, align = 'left', numeric = false } = opts;
  const lines = wrapText(ctx, text, maxWidth, font(size, weight, numeric), maxLines);
  lines.forEach((ln, i) => {
    drawText(ctx, ln, x, y + i * lineHeight, { size, weight, color, align, numeric });
  });
  return lines.length * lineHeight;
}

export function formatMoney(n, opts = {}) {
  const { sign = false, compact = false } = opts;
  const num = Math.round(Number(n) || 0);
  if (compact && Math.abs(num) >= 10000) {
    const wan = num / 10000;
    return `${sign && num > 0 ? '+' : num < 0 ? '-' : ''}¥${wan >= 100 ? wan.toFixed(0) : wan.toFixed(1)}万`;
  }
  const abs = Math.abs(num).toLocaleString('en-US');
  if (num < 0) return `-¥${abs}`;
  return `${sign && num > 0 ? '+' : ''}¥${abs}`;
}

export function formatPct(n, digits = 2) {
  const v = Number(n) || 0;
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export function formatSignedInt(n) {
  const v = Math.round(Number(n) || 0);
  return `${v > 0 ? '+' : ''}${v.toLocaleString('en-US')}`;
}

export function withAlpha(hex, alpha) {
  if (!hex) return `rgba(148,163,184,${alpha})`;
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) {
    // 尽量保留原色
    const m = hex.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const parts = m[1].split(',').map((s) => s.trim());
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function drawPill(ctx, x, y, w, h, text, opts = {}) {
  const {
    bg = 'rgba(15,23,42,0.8)',
    color = '#F8FAFC',
    border = null,
    size = 12,
    weight = 600,
    radius = h / 2,
    icon = null,
    iconColor = null,
    numeric = false,
    align = 'center',
    padX = 10,
  } = opts;
  fillRound(ctx, x, y, w, h, radius, bg, border, 1);
  let tx = x + w / 2;
  let contentW = measureText(ctx, text, size, weight, numeric);
  let iconW = icon ? size + 5 : 0;
  if (align === 'left') {
    ctx.save();
    ctx.font = font(size, weight, numeric);
    const tw = ctx.measureText(String(text)).width;
    ctx.restore();
    contentW = tw;
    if (icon) {
      // 图标 + 文本左对齐
      ctx.save();
      const ig = opts.iconDraw;
      if (ig) ig(x + padX + size / 2, y + h / 2, size);
      ctx.restore();
      drawText(ctx, text, x + padX + iconW, y + h / 2, { size, weight, color, numeric });
    } else {
      drawText(ctx, text, x + padX, y + h / 2, { size, weight, color, numeric });
    }
    return;
  }
  if (icon) {
    const startX = x + (w - contentW - iconW) / 2 + size / 2;
    if (opts.iconDraw) opts.iconDraw(startX, y + h / 2, size);
    tx = x + (w - contentW - iconW) / 2 + iconW + contentW / 2;
  }
  drawText(ctx, text, tx, y + h / 2, { size, weight, color, numeric });
}

export function drawHLine(ctx, x, y, w, color, lw = 1) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();
  ctx.restore();
}

/** 带点阵的骰子（用于掷骰按钮 / 点数显示） */
export function drawDie(ctx, cx, cy, size, value, opts = {}) {
  const { color = '#F8FAFC', pips = '#0B1428', rot = 0, face = 'rgba(255,255,255,0.16)', stroke = null, radius = size * 0.2 } = opts;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  fillRound(ctx, -size / 2, -size / 2, size, size, radius, face, stroke || color, Math.max(1.5, size * 0.055));
  const off = size * 0.235;
  const pipR = size * 0.075;
  const layouts = {
    1: [[0, 0]],
    2: [[-off, -off], [off, off]],
    3: [[-off, -off], [0, 0], [off, off]],
    4: [[-off, -off], [off, -off], [-off, off], [off, off]],
    5: [[-off, -off], [off, -off], [0, 0], [-off, off], [off, off]],
    6: [[-off, -off * 1.18], [off, -off * 1.18], [-off, 0], [off, 0], [-off, off * 1.18], [off, off * 1.18]],
  };
  for (const [px, py] of layouts[value] || layouts[1]) {
    ctx.beginPath();
    ctx.arc(px, py, pipR, 0, Math.PI * 2);
    ctx.fillStyle = pips;
    ctx.fill();
  }
  ctx.restore();
}

/** 迷你走势线 / 折线图 */
export function drawSparkline(ctx, values, x, y, w, h, color, opts = {}) {
  if (!values || values.length < 2) return;
  const { fill = null, lw = 1.6 } = opts;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [x + (i / (values.length - 1)) * w, y + h - ((v - min) / span) * h]);
  ctx.save();
  if (fill) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], y + h);
    pts.forEach(([px, py]) => ctx.lineTo(px, py));
    ctx.lineTo(pts[pts.length - 1][0], y + h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

/** 极简 K 线图：kline 为 {open, high, low, close, round}[]，附带当前未收盘价格 */
export function drawKline(ctx, kline, live, x, y, w, h, theme, currentRound) {
  const lines = kline || [];
  const data = lines.map((k) => ({ ...k }));
  if (live && live.price != null && (!data.length || data[data.length - 1].round !== currentRound)) {
    data.push({
      round: currentRound,
      open: live.roundStartPrice ?? live.price,
      high: Math.max(live.price, live.roundStartPrice ?? live.price),
      low: Math.min(live.price, live.roundStartPrice ?? live.price),
      close: live.price,
      live: true,
    });
  }
  // 网格
  ctx.save();
  ctx.strokeStyle = withAlpha(theme.palette.muted, 0.12);
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const gy = y + (h / 3) * i;
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }
  if (!data.length) {
    drawText(ctx, '等待首根 K 线…', x + w / 2, y + h / 2, { size: 12, color: theme.palette.dim, align: 'center' });
    ctx.restore();
    return;
  }
  const allVals = data.flatMap((d) => [d.high, d.low]).filter((v) => Number.isFinite(v));
  let min = Math.min(...allVals);
  let max = Math.max(...allVals);
  if (max - min < 0.5) {
    max += 1;
    min -= 1;
  }
  const pad = (max - min) * 0.12;
  min -= pad;
  max += pad;
  const yOf = (v) => y + h - ((v - min) / (max - min)) * h;
  const slot = w / Math.max(data.length, 1);
  const cw = Math.min(15, Math.max(5, slot * 0.54));
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const cx = x + slot * i + slot / 2;
    const up = d.close >= d.open;
    const col = up ? theme.palette.up : theme.palette.down;
    const yOpen = yOf(d.open);
    const yClose = yOf(d.close);
    const yHigh = yOf(d.high);
    const yLow = yOf(d.low);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx, yHigh);
    ctx.lineTo(cx, yLow);
    ctx.stroke();
    const top = Math.min(yOpen, yClose);
    const bodyH = Math.max(2, Math.abs(yClose - yOpen));
    ctx.fillStyle = up ? withAlpha(col, d.live ? 0.55 : 0.9) : col;
    ctx.fillRect(cx - cw / 2, top, cw, bodyH);
    if (d.live) {
      ctx.strokeStyle = withAlpha(theme.palette.text, 0.65);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx - cw / 2 - 4, yClose);
      ctx.lineTo(x + w, yClose);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (i === data.length - 1 || i === 0 || data.length > 8) {
      // 仅标首尾轮次，避免拥挤
    }
  }
  // 标注首尾轮次
  const firstLabel = data[0].pre ? '盘前' : data[0].round ? `R${data[0].round}` : '';
  const lastLabel = data[data.length - 1].live ? 'NOW' : `R${data[data.length - 1].round}`;
  drawText(ctx, firstLabel, x + 2, y + h + 9, { size: 9.5, color: theme.palette.dim, weight: 500, numeric: true });
  drawText(ctx, lastLabel, x + w - 2, y + h + 9, { size: 9.5, color: theme.palette.gold, weight: 700, align: 'right', numeric: true });
  ctx.restore();
}

/** 极坐标圆弧进度条 */
export function drawArc(ctx, cx, cy, r, thickness, frac, color, trackColor, opts = {}) {
  const { start = -Math.PI / 2, end = Math.PI * 1.5, cap = true } = opts;
  ctx.save();
  ctx.lineCap = cap ? 'round' : 'butt';
  ctx.strokeStyle = trackColor;
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.arc(cx, cy, r, start, end);
  ctx.stroke();
  const f = Math.max(0, Math.min(1, frac));
  if (f > 0.001) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + (end - start) * f);
    ctx.stroke();
  }
  ctx.restore();
}

/** 政策/卡牌颜色按语义 */
export function toneColor(theme, tone) {
  switch (tone) {
    case 'gold':
      return theme.palette.gold;
    case 'amber':
      return '#F59E0B';
    case 'danger':
      return theme.palette.danger;
    case 'warning':
      return '#F59E0B';
    case 'cyan':
      return theme.palette.cyan;
    case 'purple':
      return theme.palette.purple;
    case 'income':
      return theme.palette.down;
    case 'expense':
      return theme.palette.up;
    case 'shield':
      return '#38BDF8';
    case 'leak':
    case 'card':
      return theme.palette.gold;
    case 'muted':
      return theme.palette.muted;
    default:
      return theme.palette.cyan;
  }
}

export function toneBg(theme, tone) {
  switch (tone) {
    case 'gold':
      return theme.palette.goldSoft;
    case 'amber':
    case 'warning':
      return 'rgba(245, 158, 11, 0.14)';
    case 'danger':
      return theme.palette.dangerSoft;
    case 'cyan':
      return theme.palette.cyanSoft;
    case 'purple':
      return theme.palette.purpleSoft;
    case 'income':
      return 'rgba(16, 185, 129, 0.14)';
    case 'expense':
      return 'rgba(239, 68, 68, 0.14)';
    case 'shield':
      return 'rgba(56, 189, 248, 0.14)';
    case 'leak':
      return 'rgba(244, 63, 94, 0.16)';
    default:
      return 'rgba(148, 163, 184, 0.12)';
  }
}

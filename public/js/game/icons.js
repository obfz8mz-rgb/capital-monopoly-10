/**
 * 扁平矢量图标库：棋盘格、道具、卡牌与 UI 共用。
 * 每个图标在 [-0.5, 0.5] 坐标系内绘制，由 cx, cy, size 定位缩放。
 * 地图主题可通过 theme.board.assets.icons 覆盖特定格子的图标图片，见 themes/README.md。
 */
export function drawIcon(ctx, name, cx, cy, size, color = '#F8FAFC', opts = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const c = color;
  const accent = opts.accent || '#FBBF24';
  const s = opts.stroke || 0.075;

  const stroke = (w = s, col = c) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.stroke();
  };
  const fill = (col = c) => {
    ctx.fillStyle = col;
    ctx.fill();
  };
  const circle = (x, y, r) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.closePath();
  };
  const poly = (pts, close = true) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (close) ctx.closePath();
  };
  const line = (x1, y1, x2, y2) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  };

  switch (name) {
    // ── 大厅投掷物 ──
    case 'dabing': {
      circle(0, 0.02, 0.39);
      fill('#F5C451');
      stroke(0.06, '#B7791F');
      circle(0, 0.02, 0.29);
      ctx.strokeStyle = 'rgba(183,121,31,0.55)';
      ctx.lineWidth = 0.035;
      ctx.stroke();
      ctx.fillStyle = '#7C4A0A';
      ctx.font = '900 0.19px "Bahnschrift", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PPT', 0, 0.04);
      ctx.beginPath();
      ctx.ellipse(-0.12, -0.17, 0.1, 0.045, -0.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fill();
      break;
    }
    case 'banana': {
      ctx.beginPath();
      ctx.moveTo(-0.38, 0.02);
      ctx.quadraticCurveTo(-0.26, -0.34, 0.2, -0.32);
      ctx.quadraticCurveTo(0.42, -0.3, 0.43, -0.12);
      ctx.quadraticCurveTo(0.26, -0.18, 0.06, -0.14);
      ctx.quadraticCurveTo(-0.14, -0.08, -0.26, 0.16);
      ctx.quadraticCurveTo(-0.32, 0.12, -0.38, 0.02);
      ctx.closePath();
      fill('#FFE066');
      stroke(0.06, '#B8860B');
      ctx.beginPath();
      ctx.moveTo(0.39, -0.15);
      ctx.lineTo(0.46, -0.23);
      stroke(0.07, '#8B5A2B');
      ctx.beginPath();
      ctx.moveTo(-0.35, 0.04);
      ctx.lineTo(-0.43, 0.16);
      stroke(0.07, '#8B5A2B');
      break;
    }
    case 'tomato': {
      circle(0, 0.06, 0.34);
      fill('#EF4444');
      stroke(0.055, '#991B1B');
      poly([
        [-0.02, -0.27],
        [-0.18, -0.38],
        [-0.12, -0.24],
        [-0.28, -0.24],
        [-0.12, -0.16],
        [0, -0.29],
        [0.12, -0.16],
        [0.28, -0.24],
        [0.12, -0.24],
        [0.18, -0.38],
      ]);
      fill('#22C55E');
      ctx.beginPath();
      ctx.ellipse(-0.13, -0.02, 0.09, 0.055, -0.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fill();
      break;
    }
    case 'plane': {
      poly([
        [0.46, -0.34],
        [-0.44, -0.06],
        [-0.1, 0.06],
        [-0.02, 0.38],
        [0.1, 0.08],
        [0.46, -0.34],
      ]);
      fill('#E0F2FE');
      stroke(0.055, '#0284C7');
      line(0.46, -0.34, -0.1, 0.06);
      stroke(0.04, '#0284C7');
      line(-0.1, 0.06, 0.1, 0.08);
      stroke(0.04, '#0284C7');
      break;
    }
    case 'megaphone': {
      poly([
        [-0.1, -0.14],
        [0.4, -0.34],
        [0.4, 0.34],
        [-0.1, 0.14],
      ]);
      fill('#FB923C');
      stroke(0.06, '#9A3412');
      ctx.beginPath();
      ctx.roundRect(-0.32, -0.13, 0.24, 0.26, 0.05);
      fill('#FDBA74');
      stroke(0.055, '#9A3412');
      ctx.beginPath();
      ctx.roundRect(-0.24, 0.16, 0.14, 0.22, 0.05);
      fill('#FDBA74');
      stroke(0.055, '#9A3412');
      [-0.22, 0.0, 0.22].forEach((r, i) => {
        ctx.beginPath();
        ctx.arc(0.44, 0, 0.15 + i * 0.1, -0.6, 0.6);
        ctx.strokeStyle = '#FDE68A';
        ctx.lineWidth = 0.055;
        ctx.stroke();
      });
      break;
    }

    // ── 卡牌 / 黑市 / 事件 ──
    case 'short': {
      poly([
        [-0.3, -0.36],
        [0.3, -0.36],
        [0.3, -0.08],
        [0.5, -0.08],
        [0, 0.46],
        [-0.5, -0.08],
        [-0.3, -0.08],
      ]);
      fill(c);
      stroke(0.055, 'rgba(0,0,0,0.35)');
      break;
    }
    case 'shield': {
      ctx.beginPath();
      ctx.moveTo(0, -0.44);
      ctx.lineTo(0.36, -0.3);
      ctx.lineTo(0.34, 0.1);
      ctx.quadraticCurveTo(0.28, 0.36, 0, 0.46);
      ctx.quadraticCurveTo(-0.28, 0.36, -0.34, 0.1);
      ctx.lineTo(-0.36, -0.3);
      ctx.closePath();
      fill('rgba(255,255,255,0.10)');
      stroke(0.065, c);
      ctx.beginPath();
      ctx.moveTo(-0.15, 0.02);
      ctx.lineTo(-0.02, 0.16);
      ctx.lineTo(0.19, -0.12);
      stroke(0.075, c);
      break;
    }
    case 'exempt': {
      ctx.beginPath();
      ctx.roundRect(-0.42, -0.3, 0.84, 0.6, 0.1);
      fill('rgba(255,255,255,0.10)');
      stroke(0.06, c);
      ctx.setLineDash([0.05, 0.05]);
      line(0.22, -0.3, 0.22, 0.3);
      stroke(0.045, c);
      ctx.setLineDash([]);
      ctx.fillStyle = c;
      ctx.font = '900 0.34px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('免', -0.1, 0.01);
      break;
    }
    case 'snipe': {
      circle(0, 0, 0.34);
      stroke(0.06, c);
      circle(0, 0, 0.18);
      stroke(0.055, c);
      circle(0, 0, 0.055);
      fill(c);
      line(0, -0.46, 0, -0.24);
      stroke(0.065, c);
      line(0, 0.46, 0, 0.24);
      stroke(0.065, c);
      line(-0.46, 0, -0.24, 0);
      stroke(0.065, c);
      line(0.46, 0, 0.24, 0);
      stroke(0.065, c);
      break;
    }
    case 'intel':
    case 'eye': {
      ctx.beginPath();
      ctx.moveTo(-0.46, 0);
      ctx.quadraticCurveTo(0, -0.42, 0.46, 0);
      ctx.quadraticCurveTo(0, 0.42, -0.46, 0);
      ctx.closePath();
      fill('rgba(255,255,255,0.08)');
      stroke(0.06, c);
      circle(0, 0, 0.16);
      fill(c);
      circle(0.05, -0.05, 0.05);
      fill('#FFFFFF');
      break;
    }
    case 'blackmarket': {
      ctx.beginPath();
      ctx.moveTo(-0.3, 0.04);
      ctx.lineTo(0.3, 0.04);
      ctx.lineTo(0.35, 0.38);
      ctx.lineTo(-0.35, 0.38);
      ctx.closePath();
      fill('rgba(255,255,255,0.12)');
      stroke(0.06, c);
      ctx.beginPath();
      ctx.arc(0, 0.04, 0.18, Math.PI, 0);
      stroke(0.06, c);
      ctx.fillStyle = c;
      ctx.font = '900 0.2px "Bahnschrift", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('¥', 0, 0.24);
      break;
    }
    case 'dice': {
      ctx.beginPath();
      ctx.roundRect(-0.38, -0.38, 0.76, 0.76, 0.13);
      fill('rgba(255,255,255,0.10)');
      stroke(0.07, c);
      const val = opts.value || 5;
      const pips = {
        1: [[0, 0]],
        2: [[-0.18, -0.18], [0.18, 0.18]],
        3: [[-0.18, -0.18], [0, 0], [0.18, 0.18]],
        4: [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]],
        5: [[-0.18, -0.18], [0.18, -0.18], [0, 0], [-0.18, 0.18], [0.18, 0.18]],
        6: [[-0.18, -0.2], [0.18, -0.2], [-0.18, 0], [0.18, 0], [-0.18, 0.2], [0.18, 0.2]],
      }[val] || [[0, 0]];
      pips.forEach(([x, y]) => {
        circle(x, y, 0.065);
        fill(c);
      });
      break;
    }
    case 'bell': {
      ctx.beginPath();
      ctx.moveTo(-0.36, 0.26);
      ctx.quadraticCurveTo(-0.28, 0.1, -0.26, -0.08);
      ctx.quadraticCurveTo(-0.24, -0.38, 0, -0.4);
      ctx.quadraticCurveTo(0.24, -0.38, 0.26, -0.08);
      ctx.quadraticCurveTo(0.28, 0.1, 0.36, 0.26);
      ctx.closePath();
      fill('rgba(255,255,255,0.1)');
      stroke(0.065, c);
      circle(0, 0.33, 0.09);
      fill(c);
      line(0, -0.4, 0, -0.47);
      stroke(0.06, c);
      break;
    }
    case 'flag': {
      line(-0.28, 0.42, -0.28, -0.42);
      stroke(0.075, c);
      ctx.beginPath();
      ctx.moveTo(-0.28, -0.38);
      ctx.quadraticCurveTo(0.02, -0.48, 0.34, -0.32);
      ctx.quadraticCurveTo(0.12, -0.22, 0.34, -0.06);
      ctx.quadraticCurveTo(0.02, -0.16, -0.28, -0.06);
      ctx.closePath();
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      break;
    }
    case 'chart': {
      line(-0.42, 0.38, 0.42, 0.38);
      stroke(0.055, 'rgba(148,163,184,0.55)');
      [[-0.32, 0.12, -0.02, -0.18], [-0.08, 0.08, 0.2, -0.32], [0.16, 0.2, 0.4, -0.08]].forEach(([x, y1, w, y2]) => {
        line(x, y1, x + w, y2);
        stroke(0.09, c);
      });
      break;
    }
    case 'ledger': {
      ctx.beginPath();
      ctx.roundRect(-0.34, -0.4, 0.68, 0.8, 0.08);
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      [-0.2, -0.04, 0.12, 0.28].forEach((y) => {
        line(-0.2, y, 0.2, y);
        stroke(0.055, 'rgba(148,163,184,0.75)');
      });
      ctx.beginPath();
      ctx.roundRect(-0.42, -0.4, 0.16, 0.8, 0.07);
      fill(c);
      break;
    }
    case 'crown': {
      poly([
        [-0.44, 0.26],
        [-0.38, -0.24],
        [-0.18, 0.02],
        [0, -0.38],
        [0.18, 0.02],
        [0.38, -0.24],
        [0.44, 0.26],
      ]);
      fill(c);
      stroke(0.055, 'rgba(0,0,0,0.3)');
      ctx.beginPath();
      ctx.roundRect(-0.44, 0.28, 0.88, 0.14, 0.04);
      fill(c);
      circle(-0.38, -0.26, 0.065);
      fill(c);
      circle(0.38, -0.26, 0.065);
      fill(c);
      circle(0, -0.4, 0.07);
      fill(c);
      break;
    }
    case 'rocket': {
      ctx.beginPath();
      ctx.moveTo(0, -0.46);
      ctx.quadraticCurveTo(0.3, -0.24, 0.24, 0.12);
      ctx.lineTo(-0.24, 0.12);
      ctx.quadraticCurveTo(-0.3, -0.24, 0, -0.46);
      ctx.closePath();
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      circle(0, -0.16, 0.09);
      fill(c);
      poly([[-0.24, 0.04], [-0.44, 0.3], [-0.18, 0.24]]);
      fill(c);
      poly([[0.24, 0.04], [0.44, 0.3], [0.18, 0.24]]);
      fill(c);
      poly([[-0.1, 0.16], [0, 0.44], [0.1, 0.16]]);
      fill(accent);
      break;
    }
    case 'swan': {
      ctx.beginPath();
      ctx.moveTo(-0.42, 0.34);
      ctx.quadraticCurveTo(-0.28, 0.06, -0.06, 0.08);
      ctx.quadraticCurveTo(0.14, 0.08, 0.22, -0.06);
      ctx.quadraticCurveTo(0.26, -0.32, 0.04, -0.36);
      ctx.quadraticCurveTo(-0.14, -0.38, -0.2, -0.22);
      ctx.quadraticCurveTo(-0.1, -0.26, -0.02, -0.22);
      ctx.quadraticCurveTo(0.08, -0.16, 0.02, -0.02);
      ctx.quadraticCurveTo(-0.08, 0.12, -0.24, 0.14);
      ctx.quadraticCurveTo(-0.34, 0.16, -0.38, 0.26);
      ctx.closePath();
      fill(c);
      ctx.beginPath();
      ctx.moveTo(-0.2, -0.23);
      ctx.lineTo(-0.34, -0.18);
      ctx.lineTo(-0.22, -0.14);
      ctx.closePath();
      fill(accent);
      poly([[0.12, -0.08], [0.42, -0.18], [0.26, 0.02]]);
      fill('rgba(255,255,255,0.14)');
      stroke(0.04, c);
      ctx.beginPath();
      ctx.moveTo(-0.38, 0.34);
      ctx.quadraticCurveTo(0, 0.46, 0.38, 0.34);
      stroke(0.05, c);
      break;
    }
    case 'storm': {
      ctx.beginPath();
      ctx.arc(-0.2, -0.1, 0.2, Math.PI * 0.6, Math.PI * 1.8);
      ctx.arc(0.08, -0.18, 0.24, Math.PI * 1.1, Math.PI * 2.1);
      ctx.arc(0.26, -0.04, 0.16, Math.PI * 1.5, Math.PI * 0.9);
      ctx.closePath();
      fill('rgba(255,255,255,0.14)');
      stroke(0.055, c);
      poly([[0.08, 0.02], [-0.12, 0.26], [0.02, 0.26], [-0.06, 0.48], [0.2, 0.18], [0.06, 0.18]]);
      fill(accent);
      break;
    }
    case 'oil': {
      ctx.beginPath();
      ctx.moveTo(0, -0.45);
      ctx.quadraticCurveTo(0.34, 0.02, 0.3, 0.22);
      ctx.arc(0, 0.22, 0.3, 0, Math.PI);
      ctx.quadraticCurveTo(-0.34, 0.02, 0, -0.45);
      ctx.closePath();
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      ctx.beginPath();
      ctx.ellipse(-0.1, 0.2, 0.06, 0.12, 0.3, 0, Math.PI * 2);
      fill('rgba(255,255,255,0.35)');
      break;
    }
    case 'crash': {
      [[-0.32, -0.08, 0.15], [-0.06, 0.1, 0.12], [0.18, 0.24, 0.1]].forEach(([x, y, h]) => {
        ctx.beginPath();
        ctx.roundRect(x, y - h, 0.14, h, 0.03);
        fill(c);
      });
      line(-0.38, -0.26, 0.28, 0.28);
      stroke(0.07, accent);
      poly([[0.34, 0.12], [0.34, 0.36], [0.1, 0.36]]);
      stroke(0.07, accent);
      break;
    }
    case 'house': {
      poly([[-0.42, -0.02], [0, -0.42], [0.42, -0.02]]);
      fill(c);
      ctx.beginPath();
      ctx.roundRect(-0.32, -0.04, 0.64, 0.42, 0.04);
      fill('rgba(255,255,255,0.14)');
      stroke(0.06, c);
      [[-0.18, 0.06], [0.02, 0.06], [-0.18, 0.22], [0.02, 0.22]].forEach(([x, y]) => {
        ctx.beginPath();
        ctx.roundRect(x, y, 0.12, 0.11, 0.02);
        fill(c);
      });
      break;
    }
    case 'bubble': {
      [[-0.18, 0.06, 0.25], [0.18, -0.16, 0.18], [0.16, 0.24, 0.12]].forEach(([x, y, r], i) => {
        circle(x, y, r);
        fill(i === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.06)');
        stroke(0.055, c);
        ctx.beginPath();
        ctx.arc(x - r * 0.28, y - r * 0.3, r * 0.25, Math.PI, Math.PI * 1.6);
        stroke(0.035, 'rgba(255,255,255,0.65)');
      });
      break;
    }
    case 'circuit': {
      poly([[0.08, -0.44], [-0.26, 0.04], [-0.04, 0.04], [-0.12, 0.44], [0.28, -0.08], [0.04, -0.08]]);
      fill(c);
      stroke(0.05, 'rgba(0,0,0,0.3)');
      circle(0, 0, 0.46);
      stroke(0.04, 'rgba(148,163,184,0.35)');
      break;
    }
    case 'pump': {
      poly([[0, -0.44], [0.36, -0.04], [0.14, -0.04], [0.14, 0.38], [-0.14, 0.38], [-0.14, -0.04], [-0.36, -0.04]]);
      fill(c);
      break;
    }
    case 'dump': {
      poly([[0, 0.44], [0.36, 0.04], [0.14, 0.04], [0.14, -0.38], [-0.14, -0.38], [-0.14, 0.04], [-0.36, 0.04]]);
      fill(c);
      break;
    }
    case 'wind':
    case 'star': {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.17 : 0.42;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      poly(pts);
      fill(c);
      break;
    }
    case 'spark': {
      const pts = [];
      for (let i = 0; i < 8; i++) {
        const r = i % 2 ? 0.16 : 0.44;
        const a = -Math.PI / 2 + (i * Math.PI) / 4;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      poly(pts);
      fill(c);
      break;
    }
    case 'group': {
      ctx.beginPath();
      ctx.roundRect(-0.42, -0.36, 0.56, 0.4, 0.1);
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      poly([[-0.26, 0.04], [-0.26, 0.26], [-0.06, 0.04]]);
      fill('rgba(255,255,255,0.1)');
      stroke(0.055, c);
      ctx.beginPath();
      ctx.roundRect(-0.06, 0.02, 0.48, 0.34, 0.09);
      fill(c);
      break;
    }
    case 'leak': {
      ctx.beginPath();
      ctx.roundRect(-0.42, -0.28, 0.84, 0.58, 0.06);
      fill('rgba(255,255,255,0.12)');
      stroke(0.06, c);
      ctx.beginPath();
      ctx.moveTo(-0.4, -0.24);
      ctx.lineTo(0, 0.06);
      ctx.lineTo(0.4, -0.24);
      stroke(0.055, c);
      poly([[0.02, 0.06], [-0.08, 0.34], [0.06, 0.38], [0.16, 0.14], [0.34, 0.32]]);
      fill(accent);
      stroke(0.04, 'rgba(0,0,0,0.35)');
      break;
    }
    case 'news': {
      ctx.beginPath();
      ctx.roundRect(-0.34, -0.4, 0.68, 0.8, 0.08);
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      ctx.beginPath();
      ctx.roundRect(-0.22, -0.26, 0.44, 0.2, 0.03);
      fill(c);
      [-0.0, 0.14, 0.28].forEach((y) => {
        line(-0.22, y, 0.22, y);
        stroke(0.055, c);
      });
      break;
    }
    case 'deal': {
      ctx.beginPath();
      ctx.roundRect(-0.44, -0.28, 0.88, 0.56, 0.1);
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      poly([[0, -0.16], [0.07, 0], [0.24, 0], [0.1, 0.11], [0.16, 0.28], [0, 0.18], [-0.16, 0.28], [-0.1, 0.11], [-0.24, 0], [-0.07, 0]]);
      fill(c);
      break;
    }
    case 'card': {
      ctx.save();
      ctx.rotate(-0.12);
      ctx.beginPath();
      ctx.roundRect(-0.3, -0.42, 0.52, 0.72, 0.08);
      fill('rgba(255,255,255,0.1)');
      stroke(0.055, c);
      ctx.restore();
      ctx.save();
      ctx.rotate(0.12);
      ctx.beginPath();
      ctx.roundRect(-0.22, -0.34, 0.52, 0.72, 0.08);
      fill('rgba(255,255,255,0.14)');
      stroke(0.06, c);
      circle(0.04, 0.02, 0.1);
      fill(c);
      ctx.restore();
      break;
    }
    case 'money': {
      circle(0, 0, 0.42);
      fill('rgba(255,255,255,0.1)');
      stroke(0.06, c);
      circle(0, 0, 0.3);
      stroke(0.045, c);
      ctx.fillStyle = c;
      ctx.font = '900 0.32px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('¥', 0, 0.02);
      break;
    }
    case 'gear': {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        line(Math.cos(a) * 0.28, Math.sin(a) * 0.28, Math.cos(a) * 0.44, Math.sin(a) * 0.44);
        stroke(0.11, c);
      }
      circle(0, 0, 0.28);
      fill('rgba(255,255,255,0.12)');
      stroke(0.07, c);
      circle(0, 0, 0.11);
      fill(c);
      break;
    }
    case 'close': {
      line(-0.32, -0.32, 0.32, 0.32);
      stroke(0.1, c);
      line(0.32, -0.32, -0.32, 0.32);
      stroke(0.1, c);
      break;
    }
    case 'check': {
      ctx.beginPath();
      ctx.moveTo(-0.34, 0.02);
      ctx.lineTo(-0.1, 0.28);
      ctx.lineTo(0.36, -0.28);
      stroke(0.11, c);
      break;
    }
    case 'plus': {
      line(-0.32, 0, 0.32, 0);
      stroke(0.1, c);
      line(0, -0.32, 0, 0.32);
      stroke(0.1, c);
      break;
    }
    case 'minus': {
      line(-0.32, 0, 0.32, 0);
      stroke(0.1, c);
      break;
    }
    case 'chevronLeft': {
      poly([[0.16, -0.32], [-0.16, 0], [0.16, 0.32]], false);
      stroke(0.1, c);
      break;
    }
    case 'chevronRight': {
      poly([[-0.16, -0.32], [0.16, 0], [-0.16, 0.32]], false);
      stroke(0.1, c);
      break;
    }
    case 'chevronDown': {
      poly([[-0.32, -0.14], [0, 0.16], [0.32, -0.14]], false);
      stroke(0.1, c);
      break;
    }
    case 'lock': {
      ctx.beginPath();
      ctx.roundRect(-0.32, -0.08, 0.64, 0.48, 0.09);
      fill(c);
      ctx.beginPath();
      ctx.arc(0, -0.08, 0.22, Math.PI, 0);
      stroke(0.08, c);
      circle(0, 0.15, 0.07);
      fill('rgba(0,0,0,0.4)');
      break;
    }
    case 'sound': {
      poly([[-0.4, -0.14], [-0.22, -0.14], [0.02, -0.36], [0.02, 0.36], [-0.22, 0.14], [-0.4, 0.14]]);
      fill(c);
      ctx.beginPath();
      ctx.arc(0.02, 0, 0.24, -0.65, 0.65);
      stroke(0.07, c);
      ctx.beginPath();
      ctx.arc(0.02, 0, 0.4, -0.6, 0.6);
      stroke(0.06, c);
      break;
    }
    case 'mute': {
      poly([[-0.4, -0.14], [-0.22, -0.14], [0.02, -0.36], [0.02, 0.36], [-0.22, 0.14], [-0.4, 0.14]]);
      fill(c);
      line(0.2, -0.18, 0.44, 0.18);
      stroke(0.075, c);
      line(0.44, -0.18, 0.2, 0.18);
      stroke(0.075, c);
      break;
    }
    case 'home': {
      poly([[-0.42, 0.02], [0, -0.42], [0.42, 0.02]]);
      stroke(0.07, c);
      ctx.beginPath();
      ctx.roundRect(-0.3, 0.0, 0.6, 0.38, 0.04);
      stroke(0.065, c);
      ctx.beginPath();
      ctx.roundRect(-0.09, 0.16, 0.18, 0.22, 0.03);
      fill(c);
      break;
    }
    case 'user': {
      circle(0, -0.18, 0.17);
      fill('rgba(255,255,255,0.12)');
      stroke(0.06, c);
      ctx.beginPath();
      ctx.moveTo(-0.34, 0.38);
      ctx.quadraticCurveTo(-0.34, 0.06, 0, 0.06);
      ctx.quadraticCurveTo(0.34, 0.06, 0.34, 0.38);
      stroke(0.065, c);
      break;
    }
    case 'trophy': {
      ctx.beginPath();
      ctx.moveTo(-0.26, -0.36);
      ctx.lineTo(0.26, -0.36);
      ctx.quadraticCurveTo(0.26, 0.02, 0, 0.08);
      ctx.quadraticCurveTo(-0.26, 0.02, -0.26, -0.36);
      ctx.closePath();
      fill(c);
      ctx.beginPath();
      ctx.arc(-0.26, -0.2, 0.14, Math.PI * 0.5, Math.PI * 1.5);
      stroke(0.06, c);
      ctx.beginPath();
      ctx.arc(0.26, -0.2, 0.14, -Math.PI * 0.5, Math.PI * 0.5);
      stroke(0.06, c);
      line(0, 0.08, 0, 0.26);
      stroke(0.07, c);
      ctx.beginPath();
      ctx.roundRect(-0.22, 0.26, 0.44, 0.12, 0.04);
      fill(c);
      break;
    }
    case 'pin': {
      ctx.beginPath();
      ctx.moveTo(0, 0.46);
      ctx.bezierCurveTo(-0.32, 0.1, -0.34, -0.36, 0, -0.36);
      ctx.bezierCurveTo(0.34, -0.36, 0.32, 0.1, 0, 0.46);
      ctx.closePath();
      fill('rgba(255,255,255,0.12)');
      stroke(0.065, c);
      circle(0, -0.12, 0.1);
      fill(c);
      break;
    }
    case 'swap': {
      poly([[-0.36, -0.12], [0.2, -0.36], [0.2, -0.18], [0.44, -0.18], [0.44, -0.04], [0.2, -0.04], [0.2, 0.06]]);
      fill(c);
      poly([[0.36, 0.12], [-0.2, 0.36], [-0.2, 0.18], [-0.44, 0.18], [-0.44, 0.04], [-0.2, 0.04], [-0.2, -0.06]]);
      fill(c);
      break;
    }
    default: {
      circle(0, 0, 0.36);
      stroke(0.07, c);
      break;
    }
  }
  ctx.restore();
}
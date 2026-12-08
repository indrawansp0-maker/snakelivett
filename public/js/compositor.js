// Master 720x1280 (9:16) Cyberpunk Neon 2D Broadcast Compositor
// Renders Host Video, Mechanical Arrow HUD, Stats, Smooth 60fps Snake Board,
// Dynamic Custom Gift Trigger Card, Live Chat Feed, and Gift Combo Banners
// onto a single high-performance canvas ready for OBS or direct FFmpeg RTMP capture.

import { GRID } from './snake-engine.js';

export const THEMES = {
  violet: {
    name: 'Violet Pulse',
    bgTop: '#0b061d',
    bgBot: '#150830',
    boardBg: '#0c1324',
    gridLine: 'rgba(138, 92, 246, 0.14)',
    borderOuter: '#a855f7',
    borderInner: '#00f5d4',
    snakeGlow: 'rgba(168, 85, 247, 0.65)',
    snakeOuter: '#7c3aed',
    snakeMain: '#a855f7',
    snakeCore: '#e9d5ff',
    eyeColor: '#fde047',
    accent: '#00f5d4',
    accent2: '#f43f5e'
  },
  emerald: {
    name: 'Emerald Matrix',
    bgTop: '#031510',
    bgBot: '#06241b',
    boardBg: '#061a14',
    gridLine: 'rgba(16, 185, 129, 0.14)',
    borderOuter: '#10b981',
    borderInner: '#34d399',
    snakeGlow: 'rgba(16, 185, 129, 0.65)',
    snakeOuter: '#059669',
    snakeMain: '#10b981',
    snakeCore: '#a7f3d0',
    eyeColor: '#fef08a',
    accent: '#34d399',
    accent2: '#f59e0b'
  },
  crimson: {
    name: 'Crimson Overdrive',
    bgTop: '#19050b',
    bgBot: '#290714',
    boardBg: '#170812',
    gridLine: 'rgba(244, 63, 94, 0.14)',
    borderOuter: '#f43f5e',
    borderInner: '#fb923c',
    snakeGlow: 'rgba(244, 63, 94, 0.65)',
    snakeOuter: '#be123c',
    snakeMain: '#f43f5e',
    snakeCore: '#fecdd3',
    eyeColor: '#fef08a',
    accent: '#fb923c',
    accent2: '#38bdf8'
  },
  ocean: {
    name: 'Ocean Synth',
    bgTop: '#040d1f',
    bgBot: '#071b38',
    boardBg: '#07152a',
    gridLine: 'rgba(56, 189, 248, 0.14)',
    borderOuter: '#0ea5e9',
    borderInner: '#22d3ee',
    snakeGlow: 'rgba(14, 165, 233, 0.65)',
    snakeOuter: '#0284c7',
    snakeMain: '#38bdf8',
    snakeCore: '#e0f2fe',
    eyeColor: '#fde047',
    accent: '#22d3ee',
    accent2: '#f472b6'
  }
};

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class BroadcastCompositor {
  constructor(canvas, engine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.engine = engine;
    this.width = 720;
    this.height = 1280;
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    this.themeKey = 'violet';
    this.hostVideo = null;
    this.hostLabel = 'LIVE';
    this.hostFit = 'cover';
    this.hostMirror = false;
    this.hostZoom = 1;

    this.triggers = [];
    this.triggerFlashMap = new Map(); // triggerId -> timestamp
    this.imageCache = new Map(); // url -> HTMLImageElement

    this.chatFeed = []; // { user, text, color, isGift, ts }
    this.comboBanner = null; // { user, giftName, icon, detail, color, life }
    this.viewerCount = 0;
    this.tiktokConnected = false;

    this.smoothAngle = 0;
    this.bgStars = Array.from({ length: 42 }, () => ({
      x: Math.random() * 720,
      y: Math.random() * 1280,
      r: 0.8 + Math.random() * 1.8,
      s: 6 + Math.random() * 14,
      a: 0.15 + Math.random() * 0.45
    }));
  }

  setTriggers(triggers) {
    this.triggers = triggers || [];
    for (const trg of this.triggers) {
      if (trg.icon && /^https?:\/\//i.test(trg.icon) && !this.imageCache.has(trg.icon)) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = trg.icon;
        this.imageCache.set(trg.icon, img);
      }
    }
  }

  flashTrigger(triggerId) {
    this.triggerFlashMap.set(triggerId, performance.now());
  }

  pushChat(user, text, options = {}) {
    this.chatFeed.push({
      user: String(user || 'Viewer').slice(0, 18),
      text: String(text || '').slice(0, 48),
      color: options.color || '#38bdf8',
      isGift: Boolean(options.isGift),
      ts: performance.now()
    });
    if (this.chatFeed.length > 7) {
      this.chatFeed.shift();
    }
  }

  showComboBanner(user, giftName, icon, detail, color = '#00f5d4') {
    this.comboBanner = {
      user: String(user || 'Viewer').slice(0, 20),
      giftName: String(giftName || 'Gift').slice(0, 22),
      icon: icon || '🎁',
      detail: detail || '',
      color,
      life: 1
    };
  }

  getActionShortText(trg) {
    const amt = trg.amount || 1;
    switch (trg.action) {
      case 'bombs': return `${amt} 💣`;
      case 'apples': return `${amt} 🍎`;
      case 'mystery': return `? 🎁`;
      case 'clear_bombs': return `CLR 💣`;
      case 'speed_boost': return `⚡ 8s`;
      case 'slow_mo': return `❄️ 8s`;
      default: return `${amt}`;
    }
  }

  render(now, dtMs) {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const theme = THEMES[this.themeKey] || THEMES.violet;

    // Update combo banner decay
    if (this.comboBanner) {
      this.comboBanner.life -= (dtMs / 1000) * 0.38;
      if (this.comboBanner.life <= 0) this.comboBanner = null;
    }

    // 1. Background gradient + subtle animated cyber particles
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, theme.bgTop);
    bgGrad.addColorStop(0.55, theme.bgBot);
    bgGrad.addColorStop(1, '#070412');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle radial top glow
    const topGlow = ctx.createRadialGradient(W * 0.5, 420, 40, W * 0.5, 560, 460);
    topGlow.addColorStop(0, theme.snakeGlow.replace('0.65', '0.18'));
    topGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, W, H);

    // Moving cyber dust
    ctx.save();
    for (const st of this.bgStars) {
      st.y -= (st.s * dtMs) / 1000;
      if (st.y < -10) {
        st.y = H + 10;
        st.x = Math.random() * W;
      }
      ctx.fillStyle = `rgba(255,255,255,${st.a * 0.45})`;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Top HUD Section (y: 92 to 274 — leaves safe top space for TikTok native header)
    this.drawHostCamBox(ctx, theme, 26, 98, 286, 174, now);
    this.drawControlAndStatsHud(ctx, theme, 330, 98, 364, 174, now);

    // 3. Center 16x16 Cyberpunk Neon Open Snake Board (668x668 square at x=26, y=296)
    const boardSize = 668;
    const boardX = (W - boardSize) / 2;
    const boardY = 296;

    ctx.save();
    if (this.engine.shakeTime > 0) {
      const mag = this.engine.shakeIntensity * (this.engine.shakeTime / 250);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }
    this.drawSnakeBoard(ctx, theme, boardX, boardY, boardSize, now, dtMs);
    ctx.restore();

    // 4. Bottom Overlay Area (y: 984 to 1230)
    // Left: Live TikTok Chat Feed (x=26, w=396)
    this.drawChatFeed(ctx, theme, 26, 986, 404, 244);
    // Right: Custom Gift Trigger Card (x=444, w=250)
    this.drawGiftTriggerCard(ctx, theme, 444, 986, 250, 244, now);

    // 5. Floating Gift Combo Banner (over top of board when gift hits)
    if (this.comboBanner) {
      this.drawComboBanner(ctx, theme, this.comboBanner);
    }
  }

  drawHostCamBox(ctx, theme, x, y, w, h, now) {
    ctx.save();
    // Outer neon glow frame
    ctx.shadowColor = theme.borderInner;
    ctx.shadowBlur = 16;
    roundRectPath(ctx, x, y, w, h, 16);
    ctx.fillStyle = '#090b16';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = theme.borderInner;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Clip interior for video
    ctx.save();
    roundRectPath(ctx, x + 2, y + 2, w - 4, h - 4, 14);
    ctx.clip();

    const vid = this.hostVideo;
    if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      const boxW = w - 4;
      const boxH = h - 4;
      const scaleBase = this.hostFit === 'contain'
        ? Math.min(boxW / vw, boxH / vh)
        : Math.max(boxW / vw, boxH / vh);
      const scale = scaleBase * (this.hostZoom || 1);
      const drawW = vw * scale;
      const drawH = vh * scale;
      const cx = x + w / 2;
      const cy = y + h / 2;

      ctx.save();
      ctx.translate(cx, cy);
      if (this.hostMirror) ctx.scale(-1, 1);
      ctx.drawImage(vid, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    } else {
      // Sleek dark studio standby frame (no AI/bot text)
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, '#11162c');
      grad.addColorStop(1, '#1a1033');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);

      // Subtle scanlines
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      for (let sy = y; sy < y + h; sy += 6) {
        ctx.fillRect(x, sy, w, 2);
      }

      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.font = '600 14px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('HOST CAM', x + w / 2, y + h / 2 - 4);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.font = '500 11px Inter, system-ui, sans-serif';
      ctx.fillText('Upload Video Host di Panel', x + w / 2, y + h / 2 + 16);
    }

    // Top-left LIVE pill badge
    const badgeText = (this.hostLabel || 'LIVE').trim().slice(0, 14);
    if (badgeText) {
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(badgeText).width;
      const pw = tw + 30;
      roundRectPath(ctx, x + 10, y + 10, pw, 24, 12);
      ctx.fillStyle = 'rgba(8, 10, 22, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const pulse = 0.55 + 0.45 * Math.sin(now * 0.006);
      ctx.fillStyle = `rgba(255, 46, 99, ${pulse})`;
      ctx.beginPath();
      ctx.arc(x + 22, y + 22, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, x + 32, y + 22.5);
    }

    ctx.restore();
    ctx.restore();
  }

  drawControlAndStatsHud(ctx, theme, x, y, w, h, now) {
    ctx.save();
    // Glass panel container
    roundRectPath(ctx, x, y, w, h, 16);
    ctx.fillStyle = 'rgba(13, 18, 38, 0.78)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.stroke();

    // Mechanical Arrow Keys (matches reference top-right layout)
    const dirName = this.engine.dir ? this.engine.dir.name : 'RIGHT';
    const keySize = 44;
    const gap = 8;
    const centerX = x + w / 2;
    const topKeyY = y + 14;

    const keys = [
      { id: 'UP', sym: '↑', kx: centerX - keySize / 2, ky: topKeyY },
      { id: 'LEFT', sym: '←', kx: centerX - keySize * 1.5 - gap, ky: topKeyY + keySize + gap },
      { id: 'DOWN', sym: '↓', kx: centerX - keySize / 2, ky: topKeyY + keySize + gap },
      { id: 'RIGHT', sym: '→', kx: centerX + keySize * 0.5 + gap, ky: topKeyY + keySize + gap }
    ];

    for (const k of keys) {
      const active = dirName === k.id;
      ctx.save();
      roundRectPath(ctx, k.kx, k.ky, keySize, keySize, 10);
      if (active) {
        ctx.shadowColor = theme.accent;
        ctx.shadowBlur = 16;
        ctx.fillStyle = theme.accent;
        ctx.fill();
        ctx.fillStyle = '#07111f';
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      }
      ctx.shadowBlur = 0;
      ctx.font = '800 22px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(k.sym, k.kx + keySize / 2, k.ky + keySize / 2 + 1);
      ctx.restore();
    }

    // Stats Pill Bar below keys
    const pillY = y + h - 46;
    const pillW = w - 28;
    const pillX = x + 14;
    roundRectPath(ctx, pillX, pillY, pillW, 34, 17);
    ctx.fillStyle = 'rgba(5, 8, 18, 0.85)';
    ctx.fill();
    ctx.strokeStyle = theme.borderOuter;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.font = '800 16px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const statLabel = `🏆  W ${this.engine.wins}  •  L ${this.engine.losses}`;
    ctx.fillStyle = '#fef08a';
    ctx.fillText(statLabel, x + w / 2, pillY + 17.5);

    // Optional live viewer badge in top-right corner of HUD when connected
    if (this.tiktokConnected && this.viewerCount > 0) {
      const vText = `👁 ${this.viewerCount}`;
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillStyle = theme.accent;
      ctx.textAlign = 'right';
      ctx.fillText(vText, x + w - 14, y + 22);
    }

    // Queue indicator if massive gift wave is raining
    const queued = this.engine.pendingBombs + this.engine.pendingApples;
    if (queued > 0) {
      const pulse = 0.7 + 0.3 * Math.sin(now * 0.012);
      ctx.fillStyle = `rgba(255, 209, 102, ${pulse})`;
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`⚡ WAVE: ${queued}`, x + 14, y + 22);
    }

    ctx.restore();
  }

  drawSnakeBoard(ctx, theme, bx, by, size, now, dtMs) {
    const cell = size / GRID;
    ctx.save();

    // Outer neon border glow
    ctx.shadowColor = theme.borderOuter;
    ctx.shadowBlur = 24;
    roundRectPath(ctx, bx - 4, by - 4, size + 8, size + 8, 22);
    ctx.fillStyle = theme.boardBg;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = theme.borderOuter;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Inner clip area
    ctx.save();
    roundRectPath(ctx, bx, by, size, size, 18);
    ctx.clip();

    // Subtle diagonal cyber sheen on board
    const sheen = ctx.createLinearGradient(bx, by, bx + size, by + size);
    sheen.addColorStop(0, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(0.5, 'rgba(0,0,0,0)');
    sheen.addColorStop(1, 'rgba(0,245,212,0.04)');
    ctx.fillStyle = theme.boardBg;
    ctx.fillRect(bx, by, size, size);
    ctx.fillStyle = sheen;
    ctx.fillRect(bx, by, size, size);

    // Subtle checkerboard + neon grid lines
    for (let gy = 0; gy < GRID; gy++) {
      for (let gx = 0; gx < GRID; gx++) {
        if ((gx + gy) % 2 === 1) {
          ctx.fillStyle = 'rgba(255,255,255,0.018)';
          ctx.fillRect(bx + gx * cell, by + gy * cell, cell, cell);
        }
      }
    }
    ctx.strokeStyle = theme.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < GRID; i++) {
      const pos = i * cell;
      ctx.moveTo(bx + pos, by);
      ctx.lineTo(bx + pos, by + size);
      ctx.moveTo(bx, by + pos);
      ctx.lineTo(bx + size, by + pos);
    }
    ctx.stroke();

    // Draw Apples
    const pulse = 1 + 0.07 * Math.sin(now * 0.008);
    for (const ak of this.engine.apples) {
      const gx = ak % GRID;
      const gy = (ak - gx) / GRID;
      const cx = bx + (gx + 0.5) * cell;
      const cy = by + (gy + 0.5) * cell;
      this.drawApple(ctx, cx, cy, cell * 0.38 * pulse);
    }

    // Draw Bombs
    for (const bk of this.engine.bombs) {
      const gx = bk % GRID;
      const gy = (bk - gx) / GRID;
      const cx = bx + (gx + 0.5) * cell;
      const cy = by + (gy + 0.5) * cell;
      this.drawBomb(ctx, cx, cy, cell * 0.37, now + bk * 97);
    }

    // Draw Dissolving Ghost Tails (from bomb shrinkage)
    for (const gt of this.engine.ghostTails) {
      if (gt.points.length < 2) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, gt.life * 0.85);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      gt.points.forEach((p, idx) => {
        const px = bx + (p.x + 0.5) * cell;
        const py = by + (p.y + 0.5) * cell;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = '#ff4d6d';
      ctx.shadowColor = '#ff4d6d';
      ctx.shadowBlur = 16;
      ctx.lineWidth = cell * 0.68 * gt.life;
      ctx.stroke();
      ctx.restore();
    }

    // Draw Smooth 60fps Glitch-Free Continuous Polyline Snake
    const poly = this.engine.getInterpolatedPolyline();
    if (poly.length >= 2) {
      const pts = poly.map((p) => ({ x: bx + p.x * cell, y: by + p.y * cell }));
      const bodyW = cell * 0.78;

      const traceSnake = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Layer 1: Outer Neon Glow + Border
      traceSnake();
      ctx.shadowColor = theme.snakeGlow;
      ctx.shadowBlur = 20;
      ctx.strokeStyle = theme.snakeOuter;
      ctx.lineWidth = bodyW + 4;
      ctx.stroke();

      // Layer 2: Main Vibrant Body
      ctx.shadowBlur = 0;
      traceSnake();
      ctx.strokeStyle = theme.snakeMain;
      ctx.lineWidth = bodyW - 2;
      ctx.stroke();

      // Layer 3: Inner Cyber Spine Highlight
      traceSnake();
      ctx.strokeStyle = theme.snakeCore;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = bodyW * 0.28;
      ctx.stroke();
      ctx.restore();

      // Draw Sleek Animated Head Cap & Glowing Eyes
      const headPt = pts[0];
      const targetAngle = Math.atan2(this.engine.dir.dy, this.engine.dir.dx);
      let diff = targetAngle - this.smoothAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.smoothAngle += diff * Math.min(1, (dtMs / 1000) * 22);

      ctx.save();
      ctx.translate(headPt.x, headPt.y);
      ctx.rotate(this.smoothAngle);

      // Dark visor hood (homage to sleek contrast head)
      ctx.fillStyle = '#090914';
      ctx.shadowColor = theme.borderInner;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(1, 0, bodyW * 0.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = theme.borderInner;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Glowing cyber eyes
      ctx.fillStyle = theme.eyeColor;
      ctx.shadowColor = theme.eyeColor;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.ellipse(5, -6.5, 4.5, 3.2, 0.15, 0, Math.PI * 2);
      ctx.ellipse(5, 6.5, 4.5, 3.2, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Shockwaves
    for (const sw of this.engine.shockwaves) {
      ctx.save();
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = Math.max(0, sw.life);
      ctx.lineWidth = 3.5 * sw.life;
      ctx.beginPath();
      ctx.arc(bx + sw.gx * cell, by + sw.gy * cell, sw.radius * cell, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Particles
    for (const p of this.engine.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(bx + p.gx * cell, by + p.gy * cell, p.size * p.life, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating Combat / Gift Text
    for (const ft of this.engine.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, ft.life * 1.3));
      ctx.font = `900 ${ft.size}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(5, 8, 18, 0.9)';
      const fx = Math.max(bx + 90, Math.min(bx + size - 90, bx + ft.gx * cell));
      const fy = Math.max(by + 30, Math.min(by + size - 30, by + ft.gy * cell));
      ctx.strokeText(ft.text, fx, fy);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, fx, fy);
      ctx.restore();
    }

    // Win/Loss Flash Overlay
    if (this.engine.flashAlpha > 0 && this.engine.flashColor) {
      ctx.fillStyle = this.engine.flashColor;
      ctx.globalAlpha = this.engine.flashAlpha;
      ctx.fillRect(bx, by, size, size);
    }

    ctx.restore(); // end clip
    ctx.restore();
  }

  drawApple(ctx, cx, cy, r) {
    ctx.save();
    ctx.shadowColor = 'rgba(255, 59, 92, 0.75)';
    ctx.shadowBlur = 12;
    const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.15, cx, cy, r);
    grad.addColorStop(0, '#ff8fa3');
    grad.addColorStop(0.45, '#ff1e56');
    grad.addColorStop(1, '#9d0208');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy + 1, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Glossy highlight
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.32, cy - r * 0.25, r * 0.24, r * 0.14, -0.6, 0, Math.PI * 2);
    ctx.fill();

    // Neon green leaf
    ctx.fillStyle = '#00f5d4';
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.25, cy - r * 0.85, r * 0.32, r * 0.16, -0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBomb(ctx, cx, cy, r, t) {
    ctx.save();
    const glow = 0.55 + 0.45 * Math.sin(t * 0.014);
    ctx.shadowColor = `rgba(255, 77, 109, ${glow})`;
    ctx.shadowBlur = 14;

    const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    grad.addColorStop(0, '#52526b');
    grad.addColorStop(0.5, '#1e1e2e');
    grad.addColorStop(1, '#090910');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy + 2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = `rgba(255, 77, 109, ${0.4 + glow * 0.5})`;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Fuse stem
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.2, cy - r * 0.72);
    ctx.quadraticCurveTo(cx + r * 0.65, cy - r * 1.15, cx + r * 0.82, cy - r * 0.85);
    ctx.stroke();

    // Live animated spark
    const sx = cx + r * 0.82;
    const sy = cy - r * 0.85;
    const sr = 3.2 + 2.2 * Math.abs(Math.sin(t * 0.025));
    ctx.fillStyle = '#fde047';
    ctx.shadowColor = '#fb923c';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawChatFeed(ctx, theme, x, y, w, h) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, 16);
    ctx.fillStyle = 'rgba(10, 14, 30, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Header bar
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.tiktokConnected ? 'LIVE CHAT' : 'LIVE FEED', x + 14, y + 18);

    ctx.save();
    roundRectPath(ctx, x + 8, y + 30, w - 16, h - 38, 10);
    ctx.clip();

    if (this.chatFeed.length === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = '500 13px Inter, system-ui, sans-serif';
      ctx.fillText('Menunggu interaksi penonton...', x + 14, y + 54);
    } else {
      const rowH = 30;
      const startY = y + h - 18 - (this.chatFeed.length - 1) * rowH;
      this.chatFeed.forEach((item, idx) => {
        const ry = startY + idx * rowH;
        if (item.isGift) {
          roundRectPath(ctx, x + 10, ry - 12, w - 20, 24, 8);
          ctx.fillStyle = 'rgba(255, 183, 3, 0.16)';
          ctx.fill();
        }
        ctx.font = '700 13px Inter, system-ui, sans-serif';
        ctx.fillStyle = item.color;
        ctx.fillText(item.user, x + 16, ry);
        const uw = ctx.measureText(item.user).width;

        ctx.font = '500 13px Inter, system-ui, sans-serif';
        ctx.fillStyle = item.isGift ? '#fef08a' : 'rgba(255,255,255,0.9)';
        ctx.fillText(` ${item.text}`, x + 16 + uw + 4, ry);
      });
    }

    ctx.restore();
    ctx.restore();
  }

  drawGiftTriggerCard(ctx, theme, x, y, w, h, now) {
    ctx.save();
    ctx.shadowColor = theme.borderOuter;
    ctx.shadowBlur = 14;
    roundRectPath(ctx, x, y, w, h, 16);
    ctx.fillStyle = 'rgba(13, 14, 34, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = theme.borderOuter;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Header
    ctx.fillStyle = theme.accent;
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GIFT TRIGGER', x + w / 2, y + 20);

    const visible = this.triggers.filter((t) => t.showOnOverlay !== false).slice(0, 7);
    const listTop = y + 36;
    const availH = h - 44;
    const rowH = visible.length > 0 ? Math.min(33, availH / visible.length) : 32;

    visible.forEach((trg, idx) => {
      const ry = listTop + idx * rowH;
      const flashAt = this.triggerFlashMap.get(trg.id) || 0;
      const flashAge = now - flashAt;
      const isFlashing = flashAge < 650;

      if (isFlashing) {
        roundRectPath(ctx, x + 8, ry, w - 16, rowH - 4, 8);
        ctx.fillStyle = trg.color || theme.accent;
        ctx.globalAlpha = 0.28 * (1 - flashAge / 650);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Row divider
      if (idx > 0) {
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 12, ry);
        ctx.lineTo(x + w - 12, ry);
        ctx.stroke();
      }

      const midY = ry + rowH / 2 - 1;

      // Icon (Image URL or Emoji with safe fallback)
      const isUrlIcon = Boolean(trg.icon && /^https?:\/\//i.test(trg.icon));
      const img = isUrlIcon ? this.imageCache.get(trg.icon) : null;
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, x + 14, midY - 10, 20, 20);
      } else {
        ctx.font = '18px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(isUrlIcon ? '🎁' : (trg.icon || '🎁'), x + 14, midY + 1);
      }

      // Label
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(String(trg.label || trg.match).slice(0, 11), x + 42, midY);

      // Action Badge
      ctx.font = '800 14px Inter, system-ui, sans-serif';
      ctx.fillStyle = trg.color || theme.accent;
      ctx.textAlign = 'right';
      ctx.fillText(`: ${this.getActionShortText(trg)}`, x + w - 14, midY);
    });

    ctx.restore();
  }

  drawComboBanner(ctx, theme, banner) {
    const alpha = Math.min(1, banner.life * 2.2);
    const scale = 0.92 + 0.08 * Math.min(1, (1 - banner.life) * 8 + 0.5);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(this.width / 2, 344);
    ctx.scale(scale, scale);

    const bw = 440;
    const bh = 66;
    ctx.shadowColor = banner.color;
    ctx.shadowBlur = 24;
    roundRectPath(ctx, -bw / 2, -bh / 2, bw, bh, 33);
    ctx.fillStyle = 'rgba(10, 12, 28, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = banner.color;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 15px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${banner.user} mengirim ${banner.giftName}!`, 0, -11, bw - 36);

    ctx.font = '900 19px Inter, system-ui, sans-serif';
    ctx.fillStyle = banner.color;
    ctx.fillText(`${banner.icon} ${banner.detail}`, 0, 13, bw - 36);
    ctx.restore();
  }
}

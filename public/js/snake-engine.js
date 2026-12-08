// CyberSnake 2D Core Engine
// - Open 16x16 grid (no maze walls)
// - Glitch-free 60fps corner interpolation (locked grid corners + smooth head/tail)
// - Multi-tier survival pathfinder: never hits wall/self unless zero legal moves;
//   eats bombs tactically when cornered (-N length penalty with dissolving ghost tail)

export const GRID = 16;
const DIRS = [
  { name: 'UP', dx: 0, dy: -1 },
  { name: 'DOWN', dx: 0, dy: 1 },
  { name: 'LEFT', dx: -1, dy: 0 },
  { name: 'RIGHT', dx: 1, dy: 0 }
];

function keyOf(x, y) {
  return y * GRID + x;
}

export class SnakeEngine {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.baseSpeedMs = 95;
    this.bombPenalty = 3;
    this.wins = 0;
    this.losses = 0;

    this.speedModifier = 1; // <1 faster, >1 slower
    this.speedModUntil = 0;

    this.body = [];
    this.prevBody = [];
    this.dir = DIRS[3]; // RIGHT
    this.prevDir = DIRS[3];
    this.grewLastTick = false;
    this.shrankLastTick = false;

    this.apples = new Set();
    this.bombs = new Set();
    this.pendingApples = 0;
    this.pendingBombs = 0;
    this.waveAccumulator = 0;

    this.particles = [];
    this.shockwaves = [];
    this.floatingTexts = [];
    this.ghostTails = [];

    this.accumulator = 0;
    this.tickProgress = 0;
    this.respawnTimer = 0;
    this.flashColor = null;
    this.flashAlpha = 0;
    this.shakeTime = 0;
    this.shakeIntensity = 0;

    this.resetBoard(true);
  }

  getEffectiveTickMs() {
    if (performance.now() > this.speedModUntil) {
      this.speedModifier = 1;
    }
    return Math.max(42, Math.min(220, this.baseSpeedMs * this.speedModifier));
  }

  resetBoard(keepPending = false) {
    const cx = 6;
    const cy = 8;
    this.body = [
      { x: cx, y: cy },
      { x: cx - 1, y: cy },
      { x: cx - 2, y: cy },
      { x: cx - 3, y: cy },
      { x: cx - 4, y: cy }
    ];
    this.prevBody = this.body.map((s) => ({ ...s }));
    this.dir = DIRS[3];
    this.prevDir = DIRS[3];
    this.grewLastTick = false;
    this.shrankLastTick = false;
    this.apples.clear();
    this.bombs.clear();
    if (!keepPending) {
      this.pendingApples = 0;
      this.pendingBombs = 0;
    }
    this.accumulator = 0;
    this.tickProgress = 0;
    this.spawnItems('apple', 4);
  }

  getEmptyCells(avoidNearHead = false) {
    const occupied = new Set();
    for (const s of this.body) occupied.add(keyOf(s.x, s.y));
    for (const a of this.apples) occupied.add(a);
    for (const b of this.bombs) occupied.add(b);

    const head = this.body[0];
    const cells = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const k = keyOf(x, y);
        if (occupied.has(k)) continue;
        if (avoidNearHead && head && Math.abs(x - head.x) + Math.abs(y - head.y) <= 1) continue;
        cells.push({ x, y, k });
      }
    }
    return cells;
  }

  spawnItems(type, count) {
    const cells = this.getEmptyCells(type === 'bomb');
    let spawned = 0;
    while (spawned < count && cells.length > 0) {
      const idx = Math.floor(Math.random() * cells.length);
      const cell = cells.splice(idx, 1)[0];
      if (type === 'apple') {
        this.apples.add(cell.k);
      } else {
        this.bombs.add(cell.k);
      }
      spawned++;
    }
    return spawned;
  }

  applyGiftAction(trigger, multiplier = 1) {
    const totalAmt = Math.max(1, Math.round((Number(trigger.amount) || 1) * multiplier));
    const action = trigger.action;

    if (action === 'bombs') {
      const immediate = Math.min(10, totalAmt);
      const placed = this.spawnItems('bomb', immediate);
      if (totalAmt > placed) {
        this.pendingBombs = Math.min(800, this.pendingBombs + (totalAmt - placed));
      }
      this.addFloatingText(`+${totalAmt} 💣`, GRID / 2, GRID / 2 - 1, '#ff4d6d', 28);
      this.triggerShake(180, 5);
    } else if (action === 'apples') {
      const immediate = Math.min(12, totalAmt);
      const placed = this.spawnItems('apple', immediate);
      if (totalAmt > placed) {
        this.pendingApples = Math.min(1000, this.pendingApples + (totalAmt - placed));
      }
      this.addFloatingText(`+${totalAmt} 🍎`, GRID / 2, GRID / 2 - 1, '#00f5d4', 28);
    } else if (action === 'clear_bombs') {
      const cleared = this.bombs.size;
      for (const bk of this.bombs) {
        this.emitParticles(bk % GRID, Math.floor(bk / GRID), '#00f5d4', 5);
      }
      this.bombs.clear();
      this.pendingBombs = 0;
      this.addFloatingText(cleared > 0 ? `CLEAR ${cleared} 💣` : 'BOARD CLEAR!', GRID / 2, GRID / 2, '#00f5d4', 26);
    } else if (action === 'speed_boost') {
      this.speedModifier = 0.6;
      this.speedModUntil = performance.now() + 8000;
      this.addFloatingText('⚡ TURBO 8s', GRID / 2, GRID / 2, '#ffd166', 28);
    } else if (action === 'slow_mo') {
      this.speedModifier = 1.65;
      this.speedModUntil = performance.now() + 8000;
      this.addFloatingText('❄️ SLOW-MO 8s', GRID / 2, GRID / 2, '#4cc9f0', 28);
    } else if (action === 'mystery') {
      const rolls = ['apples_burst', 'bombs_burst', 'clear_bombs', 'turbo', 'slow'];
      const pick = rolls[Math.floor(Math.random() * rolls.length)];
      if (pick === 'apples_burst') {
        const qty = 20 * multiplier;
        this.pendingApples = Math.min(1000, this.pendingApples + qty);
        this.addFloatingText(`🎁 MYSTERY: +${qty} 🍎`, GRID / 2, GRID / 2, '#ffd166', 25);
      } else if (pick === 'bombs_burst') {
        const qty = 15 * multiplier;
        this.pendingBombs = Math.min(800, this.pendingBombs + qty);
        this.addFloatingText(`🎁 MYSTERY: +${qty} 💣`, GRID / 2, GRID / 2, '#ff4d6d', 25);
      } else if (pick === 'clear_bombs') {
        this.bombs.clear();
        this.pendingBombs = 0;
        this.addFloatingText('🎁 MYSTERY: CLEAR BOM!', GRID / 2, GRID / 2, '#00f5d4', 24);
      } else if (pick === 'turbo') {
        this.speedModifier = 0.6;
        this.speedModUntil = performance.now() + 7000;
        this.addFloatingText('🎁 MYSTERY: TURBO!', GRID / 2, GRID / 2, '#ffd166', 25);
      } else {
        this.speedModifier = 1.6;
        this.speedModUntil = performance.now() + 7000;
        this.addFloatingText('🎁 MYSTERY: SLOW-MO!', GRID / 2, GRID / 2, '#4cc9f0', 25);
      }
    }
  }

  emitParticles(gx, gy, color, count = 12) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 4.2;
      this.particles.push({
        gx: gx + 0.5,
        gy: gy + 0.5,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.5 + Math.random() * 4,
        color,
        life: 1
      });
    }
  }

  addShockwave(gx, gy, color) {
    this.shockwaves.push({ gx: gx + 0.5, gy: gy + 0.5, radius: 0.25, maxRadius: 2.8, color, life: 1 });
  }

  addFloatingText(text, gx, gy, color, size = 22) {
    this.floatingTexts.push({ text, gx: gx + 0.5, gy: gy + 0.5, color, size, life: 1 });
  }

  triggerShake(ms, intensity) {
    this.shakeTime = Math.max(this.shakeTime, ms);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  // ======================================================
  // STRICT MULTI-TIER SURVIVAL PATHFINDER
  // ======================================================
  evaluateMove(dir) {
    const head = this.body[0];
    const nx = head.x + dir.dx;
    const ny = head.y + dir.dy;
    if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) return null;

    const nk = keyOf(nx, ny);
    const isApple = this.apples.has(nk);
    const isBomb = this.bombs.has(nk);

    // Exact collision check with body segments that remain occupied next tick
    const checkLen = isApple ? this.body.length : this.body.length - 1;
    for (let i = 0; i < checkLen; i++) {
      if (this.body[i].x === nx && this.body[i].y === ny) return null;
    }

    // Build simulated body after taking this step
    let simBody;
    if (isApple) {
      simBody = [{ x: nx, y: ny }, ...this.body];
    } else if (isBomb) {
      const targetLen = Math.max(1, this.body.length - this.bombPenalty);
      simBody = [{ x: nx, y: ny }, ...this.body.slice(0, targetLen - 1)];
    } else {
      simBody = [{ x: nx, y: ny }, ...this.body.slice(0, this.body.length - 1)];
    }

    const simBlockedNoBombs = new Uint8Array(GRID * GRID);
    const simBlockedOnlyBody = new Uint8Array(GRID * GRID);
    // Tail cell is reachable because it will vacate on subsequent steps
    for (let i = 0; i < simBody.length - 1; i++) {
      const idx = keyOf(simBody[i].x, simBody[i].y);
      simBlockedNoBombs[idx] = 1;
      simBlockedOnlyBody[idx] = 1;
    }
    for (const bk of this.bombs) {
      if (bk !== nk) simBlockedNoBombs[bk] = 1;
    }

    const tail = simBody[simBody.length - 1];
    const tailKey = keyOf(tail.x, tail.y);

    // Flood-fill avoiding bombs
    const ffSafe = this.floodFill(nx, ny, simBlockedNoBombs, tailKey);
    // Flood-fill ignoring bombs (emergency corridor check)
    const ffAll = this.floodFill(nx, ny, simBlockedOnlyBody, tailKey);

    // Count adjacent walls/body for tight coil packing (Hamiltonian-like neatness)
    let neighborsOccupied = 0;
    for (const d of DIRS) {
      const ax = nx + d.dx;
      const ay = ny + d.dy;
      if (ax < 0 || ax >= GRID || ay < 0 || ay >= GRID) {
        neighborsOccupied++;
      } else if (simBlockedOnlyBody[keyOf(ax, ay)]) {
        neighborsOccupied++;
      }
    }

    return {
      dir,
      nx,
      ny,
      nk,
      isApple,
      isBomb,
      simLen: simBody.length,
      freeSafe: ffSafe.count,
      canReachTailSafe: ffSafe.reachedTarget,
      freeAll: ffAll.count,
      canReachTailAll: ffAll.reachedTarget,
      neighborsOccupied
    };
  }

  floodFill(startX, startY, blocked, targetKey) {
    const visited = new Uint8Array(GRID * GRID);
    const queue = new Int16Array(GRID * GRID);
    let head = 0;
    let tail = 0;
    const startKey = keyOf(startX, startY);
    visited[startKey] = 1;
    queue[tail++] = startKey;

    let count = 0;
    let reachedTarget = false;

    while (head < tail) {
      const curr = queue[head++];
      const cx = curr % GRID;
      const cy = (curr - cx) / GRID;

      for (let i = 0; i < 4; i++) {
        const d = DIRS[i];
        const nx = cx + d.dx;
        const ny = cy + d.dy;
        if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
        const nk = ny * GRID + nx;
        if (nk === targetKey) reachedTarget = true;
        if (visited[nk] || blocked[nk]) continue;
        visited[nk] = 1;
        count++;
        queue[tail++] = nk;
      }
    }
    return { count, reachedTarget };
  }

  bfsFirstStepToNearestApple() {
    if (this.apples.size === 0) return null;
    const blocked = new Uint8Array(GRID * GRID);
    for (let i = 0; i < this.body.length - 1; i++) {
      blocked[keyOf(this.body[i].x, this.body[i].y)] = 1;
    }
    for (const bk of this.bombs) {
      blocked[bk] = 1;
    }

    const head = this.body[0];
    const startKey = keyOf(head.x, head.y);
    const visited = new Uint8Array(GRID * GRID);
    const firstDir = new Int8Array(GRID * GRID).fill(-1);
    const queue = new Int16Array(GRID * GRID);
    let qh = 0;
    let qt = 0;
    visited[startKey] = 1;

    for (let i = 0; i < 4; i++) {
      const d = DIRS[i];
      const nx = head.x + d.dx;
      const ny = head.y + d.dy;
      if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
      const nk = keyOf(nx, ny);
      if (blocked[nk]) continue;
      if (this.apples.has(nk)) return DIRS[i];
      visited[nk] = 1;
      firstDir[nk] = i;
      queue[qt++] = nk;
    }

    while (qh < qt) {
      const curr = queue[qh++];
      const cx = curr % GRID;
      const cy = (curr - cx) / GRID;
      const fDir = firstDir[curr];

      for (let i = 0; i < 4; i++) {
        const d = DIRS[i];
        const nx = cx + d.dx;
        const ny = cy + d.dy;
        if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
        const nk = ny * GRID + nx;
        if (visited[nk] || blocked[nk]) continue;
        if (this.apples.has(nk)) return DIRS[fDir];
        visited[nk] = 1;
        firstDir[nk] = fDir;
        queue[qt++] = nk;
      }
    }
    return null;
  }

  chooseNextDirection() {
    const candidates = [];
    for (const d of DIRS) {
      const ev = this.evaluateMove(d);
      if (ev) candidates.push(ev);
    }

    // Tier 5: Literally zero valid moves (100% boxed in by walls/self)
    if (candidates.length === 0) {
      return this.dir;
    }

    const safeMoves = candidates.filter((c) => !c.isBomb);
    const bombMoves = candidates.filter((c) => c.isBomb);
    const totalFreeEstimate = Math.max(1, GRID * GRID - this.body.length - this.bombs.size);
    const safeThreshold = Math.min(Math.max(this.body.length, 8), Math.floor(totalFreeEstimate * 0.55));

    // Tier 1: Safe shortest path to nearest apple if post-move stays survivable
    if (safeMoves.length > 0 && this.apples.size > 0) {
      const appleDir = this.bfsFirstStepToNearestApple();
      if (appleDir) {
        const chosen = safeMoves.find((c) => c.dir.name === appleDir.name);
        if (chosen && (chosen.canReachTailSafe || chosen.freeSafe >= safeThreshold)) {
          return chosen.dir;
        }
      }
    }

    // Tier 2: Safe non-dead-end survival move (tight coiling + max open space)
    const healthySafe = safeMoves.filter((c) => c.canReachTailSafe || c.freeSafe >= safeThreshold);
    if (healthySafe.length > 0) {
      let nearestApple = null;
      const head = this.body[0];
      let bestDist = 999;
      for (const ak of this.apples) {
        const ax = ak % GRID;
        const ay = (ak - ax) / GRID;
        const dist = Math.abs(ax - head.x) + Math.abs(ay - head.y);
        if (dist < bestDist) {
          bestDist = dist;
          nearestApple = { x: ax, y: ay };
        }
      }

      healthySafe.sort((a, b) => {
        const tailScoreA = a.canReachTailSafe ? 1 : 0;
        const tailScoreB = b.canReachTailSafe ? 1 : 0;
        if (tailScoreA !== tailScoreB) return tailScoreB - tailScoreA;
        if (Math.abs(a.freeSafe - b.freeSafe) > 4) return b.freeSafe - a.freeSafe;
        // Prefer wall/body hugging to keep board neatly packed
        const packDiff = b.neighborsOccupied - a.neighborsOccupied;
        if (packDiff !== 0) return packDiff;
        if (nearestApple) {
          const da = Math.abs(a.nx - nearestApple.x) + Math.abs(a.ny - nearestApple.y);
          const db = Math.abs(b.nx - nearestApple.x) + Math.abs(b.ny - nearestApple.y);
          return da - db;
        }
        return 0;
      });
      return healthySafe[0].dir;
    }

    // Tier 3: Cornered / Kepepet — evaluate tactical bomb breakthrough!
    // Triggered if no safe moves exist OR every safe move leads to a small dead-end pocket
    const bestTrappedSafe = safeMoves.length
      ? [...safeMoves].sort((a, b) => b.freeSafe - a.freeSafe)[0]
      : null;

    if (bombMoves.length > 0) {
      const sortedBombs = [...bombMoves].sort((a, b) => {
        const aliveA = a.simLen >= 3 ? 1 : 0;
        const aliveB = b.simLen >= 3 ? 1 : 0;
        if (aliveA !== aliveB) return aliveB - aliveA;
        const tailA = a.canReachTailSafe ? 1 : 0;
        const tailB = b.canReachTailSafe ? 1 : 0;
        if (tailA !== tailB) return tailB - tailA;
        if (b.freeSafe !== a.freeSafe) return b.freeSafe - a.freeSafe;
        return b.freeAll - a.freeAll;
      });
      const bestBomb = sortedBombs[0];

      // Eat bomb if no safe move exists OR if bomb opens dramatically more survival space
      if (!bestTrappedSafe) {
        return bestBomb.dir;
      }
      const trappedIsTiny = !bestTrappedSafe.canReachTailSafe && bestTrappedSafe.freeSafe < Math.min(this.body.length, 10);
      const bombOpensEscape = bestBomb.simLen >= 3 && (bestBomb.canReachTailSafe || bestBomb.freeSafe > bestTrappedSafe.freeSafe + 4);
      if (trappedIsTiny && bombOpensEscape) {
        return bestBomb.dir;
      }
    }

    // Tier 4: Best remaining safe move (buy time hoping tail clears)
    if (bestTrappedSafe) {
      return bestTrappedSafe.dir;
    }

    return candidates[0].dir;
  }

  stepTick() {
    if (this.respawnTimer > 0) return;

    this.prevBody = this.body.map((s) => ({ ...s }));
    this.prevDir = this.dir;
    this.grewLastTick = false;
    this.shrankLastTick = false;

    this.dir = this.chooseNextDirection();
    const head = this.body[0];
    const nx = head.x + this.dir.dx;
    const ny = head.y + this.dir.dy;
    const nk = keyOf(nx, ny);

    // Check wall collision
    if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) {
      this.triggerLoss('WALL COLLISION');
      return;
    }

    const isApple = this.apples.has(nk);
    const isBomb = this.bombs.has(nk);

    // Check self collision
    const checkLen = isApple ? this.body.length : this.body.length - 1;
    for (let i = 0; i < checkLen; i++) {
      if (this.body[i].x === nx && this.body[i].y === ny) {
        this.triggerLoss('BOXED IN');
        return;
      }
    }

    // Advance head
    this.body.unshift({ x: nx, y: ny });

    if (isApple) {
      this.apples.delete(nk);
      this.grewLastTick = true;
      this.emitParticles(nx, ny, '#00f5d4', 10);
      if (this.callbacks.onApple) this.callbacks.onApple();

      if (this.apples.size === 0 && this.pendingApples === 0) {
        this.spawnItems('apple', 3);
      }

      // Check full board victory
      if (this.body.length >= GRID * GRID - 1) {
        this.triggerWin();
        return;
      }
    } else if (isBomb) {
      this.bombs.delete(nk);
      this.body.pop(); // normal move tail pop
      const toRemove = Math.min(this.bombPenalty, Math.max(0, this.body.length - 1));
      const removedSegs = [];
      for (let i = 0; i < toRemove; i++) {
        if (this.body.length > 0) {
          removedSegs.push(this.body.pop());
        }
      }
      this.shrankLastTick = true;

      if (removedSegs.length > 0) {
        this.ghostTails.push({
          points: [this.body[this.body.length - 1] || { x: nx, y: ny }, ...removedSegs.reverse()],
          life: 1
        });
      }

      this.emitParticles(nx, ny, '#ff4d6d', 20);
      this.emitParticles(nx, ny, '#ffb703', 12);
      this.addShockwave(nx, ny, '#ff4d6d');
      this.addFloatingText(`-${this.bombPenalty}`, nx, ny - 0.3, '#ff4d6d', 24);
      this.triggerShake(200, 6);
      if (this.callbacks.onBomb) this.callbacks.onBomb();

      if (this.body.length < 3) {
        this.triggerLoss('BOMB ELIMINATED');
        return;
      }
    } else {
      this.body.pop();
    }

    if (this.apples.size === 0 && this.pendingApples === 0) {
      this.spawnItems('apple', 2);
    }
  }

  triggerWin() {
    this.wins += 1;
    this.flashColor = '#00f5d4';
    this.flashAlpha = 0.45;
    this.addFloatingText('PERFECT CLEAR! 🏆', GRID / 2, GRID / 2, '#00f5d4', 32);
    this.respawnTimer = 1400;
    if (this.callbacks.onStatsChange) this.callbacks.onStatsChange(this.wins, this.losses, 'win');
  }

  triggerLoss(reason) {
    this.losses += 1;
    this.flashColor = '#ff2e63';
    this.flashAlpha = 0.48;
    this.triggerShake(320, 9);
    const head = this.body[0] || { x: GRID / 2, y: GRID / 2 };
    this.emitParticles(head.x, head.y, '#ff2e63', 28);
    this.addFloatingText(reason || 'DEFEATED', GRID / 2, GRID / 2, '#ff4d6d', 30);
    this.respawnTimer = 1100;
    if (this.callbacks.onStatsChange) this.callbacks.onStatsChange(this.wins, this.losses, 'lose');
  }

  update(dtMs) {
    // Process queued gift waves smoothly so 150-500 item gifts rain dramatically
    this.waveAccumulator += dtMs;
    if (this.waveAccumulator >= 140) {
      this.waveAccumulator = 0;
      if (this.pendingBombs > 0) {
        const batch = Math.min(3, this.pendingBombs);
        const placed = this.spawnItems('bomb', batch);
        this.pendingBombs = Math.max(0, this.pendingBombs - placed);
      }
      if (this.pendingApples > 0) {
        const batch = Math.min(4, this.pendingApples);
        const placed = this.spawnItems('apple', batch);
        this.pendingApples = Math.max(0, this.pendingApples - placed);
      }
    }

    // Update respawn pause
    if (this.respawnTimer > 0) {
      this.respawnTimer -= dtMs;
      if (this.respawnTimer <= 0) {
        this.resetBoard(true);
      }
    } else {
      const tickMs = this.getEffectiveTickMs();
      this.accumulator += dtMs;
      // Avoid spiral of death if tab was backgrounded
      if (this.accumulator > tickMs * 3) {
        this.accumulator = tickMs;
      }
      while (this.accumulator >= tickMs) {
        this.accumulator -= tickMs;
        this.stepTick();
        if (this.respawnTimer > 0) break;
      }
      this.tickProgress = Math.max(0, Math.min(1, this.accumulator / tickMs));
    }

    // Visual effects decay
    const dtSec = dtMs / 1000;
    if (this.flashAlpha > 0) this.flashAlpha = Math.max(0, this.flashAlpha - dtSec * 1.4);
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dtMs);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.gx += p.vx * dtSec;
      p.gy += p.vy * dtSec;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life -= dtSec * 2.2;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dtSec * 9);
      sw.life -= dtSec * 2.4;
      if (sw.life <= 0) this.shockwaves.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.gy -= dtSec * 1.6;
      ft.life -= dtSec * 1.1;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }

    for (let i = this.ghostTails.length - 1; i >= 0; i--) {
      this.ghostTails[i].life -= dtSec * 2.4;
      if (this.ghostTails[i].life <= 0) this.ghostTails.splice(i, 1);
    }
  }

  /**
   * Returns mathematically glitch-free 60fps interpolated polyline points in grid coordinates.
   * Corner joints remain locked on exact cell centers while head & tail slide smoothly.
   */
  getInterpolatedPolyline() {
    const n = this.body.length;
    if (n === 0) return [];
    if (this.prevBody.length === 0 || this.respawnTimer > 0) {
      return this.body.map((s) => ({ x: s.x + 0.5, y: s.y + 0.5 }));
    }

    const t = this.tickProgress;
    const headNow = this.body[0];
    const headPrev = this.prevBody[0];
    const pts = [];

    // Smoothly advancing head
    pts.push({
      x: headPrev.x + (headNow.x - headPrev.x) * t + 0.5,
      y: headPrev.y + (headNow.y - headPrev.y) * t + 0.5
    });

    if (this.grewLastTick) {
      // Tail stays anchored at prevBody[last]; all previous joints remain pinned
      for (let i = 0; i < this.prevBody.length; i++) {
        pts.push({ x: this.prevBody[i].x + 0.5, y: this.prevBody[i].y + 0.5 });
      }
    } else if (this.shrankLastTick) {
      // Surviving joints stay locked on body[1..n-1] while removed segments dissolve via ghostTails
      for (let i = 1; i < n; i++) {
        pts.push({ x: this.body[i].x + 0.5, y: this.body[i].y + 0.5 });
      }
    } else {
      // Normal move: keep inner joints prevBody[0 .. prevLen-2], smoothly pull tail from prevBody[last] to body[last]
      const keepCount = Math.min(n - 1, this.prevBody.length - 1);
      for (let i = 0; i < keepCount; i++) {
        pts.push({ x: this.prevBody[i].x + 0.5, y: this.prevBody[i].y + 0.5 });
      }
      const oldTail = this.prevBody[this.prevBody.length - 1];
      const newTail = this.body[n - 1];
      pts.push({
        x: oldTail.x + (newTail.x - oldTail.x) * t + 0.5,
        y: oldTail.y + (newTail.y - oldTail.y) * t + 0.5
      });
    }

    return pts;
  }
}

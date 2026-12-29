(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // G1277 — Kinetic Heliostat (Step 02: 960×540 Logical Canvas Layout)
  // Original single-screen 2D logic game with HTML5 Canvas & Vanilla JS.
  // Single requestAnimationFrame loop driving simulation, ray optics & visuals.
  // ---------------------------------------------------------------------------

  const LOGICAL_W = 960;
  const LOGICAL_H = 540;
  const ARENA_CX = 480;
  const ARENA_CY = 276;
  const ARENA_RADIUS = 172;
  const SUN_ORBIT_R = 222;
  const GRID_SPACING = 46;
  const MIRROR_HALF_LEN = 24;
  const COLLECTOR_RADIUS = 21;
  const MAX_PINS = 2;
  const ACTIONS_PER_GRAVITY = 5;
  const ANGLE_STEP = Math.PI / 12; // 15° crisp increments
  const MAX_BOUNCES = 6;
  const STALL_LOCK_DURATION = 2.4;
  const DAY_DURATION = 96;

  // Cardinal directions ordered clockwise: South (Down), West (Left), North (Up), East (Right)
  const GRAVITY_DIRS = [
    { name: 'S', arrow: '↓', gx: 0, gy: 1, angle: Math.PI / 2 },
    { name: 'W', arrow: '←', gx: -1, gy: 0, angle: Math.PI },
    { name: 'N', arrow: '↑', gx: 0, gy: -1, angle: -Math.PI / 2 },
    { name: 'E', arrow: '→', gx: 1, gy: 0, angle: 0 },
  ];

  // Octagonal 21-node brass heliostat carriage lattice
  const LATTICE_NODES = [];
  const NODE_SET = new Set();
  for (let gy = -2; gy <= 2; gy++) {
    for (let gx = -2; gx <= 2; gx++) {
      if (Math.abs(gx) === 2 && Math.abs(gy) === 2) continue;
      LATTICE_NODES.push({ gx, gy });
      NODE_SET.add(`${gx},${gy}`);
    }
  }

  function hasNode(gx, gy) {
    return NODE_SET.has(`${gx},${gy}`);
  }

  function nodeToWorld(gx, gy) {
    return { x: gx * GRID_SPACING, y: gy * GRID_SPACING };
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function normalizeAngle(a) {
    let r = a % (Math.PI * 2);
    if (r < 0) r += Math.PI * 2;
    return r;
  }

  function angleDiff(a, b) {
    let d = normalizeAngle(b - a);
    if (d > Math.PI) d -= Math.PI * 2;
    return d;
  }

  function degLabel(rad) {
    let deg = Math.round((rad * 180) / Math.PI) % 360;
    if (deg < 0) deg += 360;
    return `${deg}°`;
  }

  function phaseName(p) {
    if (p < 0.2) return 'DAWN';
    if (p < 0.42) return 'MORNING';
    if (p < 0.62) return 'NOON';
    if (p < 0.84) return 'GOLDEN';
    return 'DUSK';
  }

  // ---------------------------------------------------------------------------
  // Optional Procedural Web Audio (zero external assets, safely guarded)
  // ---------------------------------------------------------------------------
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
    }

    unlock() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
      } catch (_err) {
        this.ctx = null;
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    playTick(pitch = 520, gainVal = 0.045) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(pitch, now);
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.52, now + 0.055);
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    }

    playPin(locked) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(locked ? 310 : 480, now);
      osc.frequency.exponentialRampToValueAtTime(locked ? 620 : 280, now + 0.09);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    playCrank() {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.18);
      gain.gain.setValueAtTime(0.035, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    }

    playGravityShift() {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(64, now + 0.36);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.44);
    }

    playStall() {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.linearRampToValueAtTime(86, now + 0.28);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    }

    playChime(freq = 660) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.34);
    }
  }

  // ---------------------------------------------------------------------------
  // Wind Curve (deterministic forecast with gusts and stalling gust lulls)
  // ---------------------------------------------------------------------------
  function sampleWind(timeSec) {
    const w1 = Math.sin(timeSec * 0.42 + 0.8);
    const w2 = Math.sin(timeSec * 1.07 + 2.1) * 0.55;
    const w3 = Math.cos(timeSec * 0.23) * 0.35;
    let raw = (w1 + w2 + w3 + 1.45) / 2.9;

    const lullCycle = (timeSec + 5.0) % 16.5;
    if (lullCycle > 11.2 && lullCycle < 15.6) {
      const p = (lullCycle - 11.2) / 4.4;
      const dip = Math.sin(p * Math.PI);
      raw *= 1 - dip * 0.88;
    }
    return clamp(raw, 0.03, 1.0);
  }

  function windState(windVal) {
    if (windVal < 0.25) return 'lull';
    if (windVal > 0.72) return 'gust';
    return 'steady';
  }

  // ---------------------------------------------------------------------------
  // DOM References
  // ---------------------------------------------------------------------------
  const stage = document.getElementById('canvas-stage');
  const canvasFrame = document.getElementById('canvas-frame');
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');

  const ui = {
    dayPhase: document.getElementById('day-phase-label'),
    dayBar: document.getElementById('day-bar'),
    stabilityLabel: document.getElementById('stability-label'),
    stabilityBar: document.getElementById('stability-bar'),
    momentumLabel: document.getElementById('momentum-label'),
    momentumBar: document.getElementById('momentum-bar'),
    scoreValue: document.getElementById('score-value'),
    chainBadge: document.getElementById('chain-badge'),
    gravityDir: document.getElementById('gravity-dir'),
    pips: Array.from(document.querySelectorAll('#action-pips .pip')),
    toast: document.getElementById('toast-banner'),
    muteBtn: document.getElementById('mute-btn'),
    resetHudBtn: document.getElementById('reset-hud-btn'),
    startOverlay: document.getElementById('start-overlay'),
    startBtn: document.getElementById('start-btn'),
    endOverlay: document.getElementById('end-overlay'),
    endKicker: document.getElementById('end-kicker'),
    endTitle: document.getElementById('end-title'),
    endSubtitle: document.getElementById('end-subtitle'),
    restartBtn: document.getElementById('restart-btn'),
    resScore: document.getElementById('res-score'),
    resDay: document.getElementById('res-day'),
    resShifts: document.getElementById('res-shifts'),
    resChain: document.getElementById('res-chain'),
    resStalls: document.getElementById('res-stalls'),
    resUptime: document.getElementById('res-uptime'),
    mirrorTabs: Array.from(document.querySelectorAll('.tab-btn[data-mirror]')),
    selectedInfo: document.getElementById('selected-info'),
    rotCCW: document.getElementById('btn-rot-ccw'),
    rotCW: document.getElementById('btn-rot-cw'),
    moveLeft: document.getElementById('btn-move-left'),
    moveUp: document.getElementById('btn-move-up'),
    moveDown: document.getElementById('btn-move-down'),
    moveRight: document.getElementById('btn-move-right'),
    pinBtn: document.getElementById('btn-pin'),
    crankBtn: document.getElementById('btn-crank'),
    pointerReadout: document.getElementById('pointer-readout'),
  };

  const sound = new SoundEngine();

  // ---------------------------------------------------------------------------
  // Game State
  // ---------------------------------------------------------------------------
  const state = {
    mode: 'title',
    elapsed: 0,
    idleTime: 0,
    dayProgress: 0,
    score: 0,
    stability: 100,
    momentum: 72,
    flywheelAngle: 0,
    flywheelVel: 1.5,
    wind: 0.62,
    windKind: 'steady',
    stallTimer: 0,
    stallsCount: 0,
    gravityIdx: 0,
    gravityDisplayAngle: Math.PI / 2,
    actionCount: 0,
    gravityShifts: 0,
    maxChain: 1,
    currentChain: 0,
    litSeconds: 0,
    totalCollectorSeconds: 0,
    selectedMirror: 0,
    pinOrder: [],
    screenShake: 0,
    shiftFlash: 0,
    toastTimer: 0,
    mirrors: [],
    collectors: [],
    rays: [],
    previewRays: [],
    windParticles: [],
    dustMotes: [],
    sparks: [],
    draggingMirror: null,
    dragChanged: false,
    pointer: { active: false, lx: 0, ly: 0, inBounds: false },
    layout: { dpr: 1, cssW: LOGICAL_W, cssH: LOGICAL_H, scale: 1 },
  };

  function createInitialMirrors() {
    return [
      { id: 0, label: 'M1', gx: -1, gy: -1, x: -GRID_SPACING, y: -GRID_SPACING, angle: Math.PI / 4, targetAngle: Math.PI / 4, pinned: false, gearCoupled: 1, hitFlash: 0, bounceGlow: 0, recoil: 0 },
      { id: 1, label: 'M2', gx: 1, gy: -1, x: GRID_SPACING, y: -GRID_SPACING, angle: Math.PI * 0.75, targetAngle: Math.PI * 0.75, pinned: false, gearCoupled: -1, hitFlash: 0, bounceGlow: 0, recoil: 0 },
      { id: 2, label: 'M3', gx: 0, gy: 0, x: 0, y: 0, angle: (Math.PI * 5) / 12, targetAngle: (Math.PI * 5) / 12, pinned: false, gearCoupled: 1, hitFlash: 0, bounceGlow: 0, recoil: 0 },
      { id: 3, label: 'M4', gx: 1, gy: 1, x: GRID_SPACING, y: GRID_SPACING, angle: (Math.PI * 5) / 6, targetAngle: (Math.PI * 5) / 6, pinned: false, gearCoupled: -1, hitFlash: 0, bounceGlow: 0, recoil: 0 },
    ];
  }

  function createInitialCollectors() {
    return [
      {
        id: 0,
        label: 'A',
        baseAngle: Math.PI * 0.72,
        swingAmp: 0.46,
        freq: 0.26,
        phase: 0.2,
        angle: Math.PI * 0.72,
        x: 0,
        y: 0,
        charge: 65,
        lit: false,
        wasLit: false,
        unlockAt: 0,
        active: true,
        color: '#2d9d92',
        glow: 0,
      },
      {
        id: 1,
        label: 'B',
        baseAngle: Math.PI * 0.22,
        swingAmp: 0.48,
        freq: 0.22,
        phase: 2.3,
        angle: Math.PI * 0.22,
        x: 0,
        y: 0,
        charge: 65,
        lit: false,
        wasLit: false,
        unlockAt: 0,
        active: true,
        color: '#3a78b5',
        glow: 0,
      },
      {
        id: 2,
        label: 'C',
        baseAngle: Math.PI * 0.5,
        swingAmp: 0.52,
        freq: 0.31,
        phase: 1.1,
        angle: Math.PI * 0.5,
        x: 0,
        y: 0,
        charge: 55,
        lit: false,
        wasLit: false,
        unlockAt: 0.42,
        active: false,
        color: '#c26b36',
        glow: 0,
      },
    ];
  }

  function initAmbientParticles() {
    state.windParticles = [];
    for (let i = 0; i < 34; i++) {
      state.windParticles.push({
        x: Math.random(),
        y: Math.random(),
        len: 22 + Math.random() * 44,
        speed: 0.55 + Math.random() * 0.9,
        alpha: 0.14 + Math.random() * 0.26,
      });
    }
    state.dustMotes = [];
    for (let i = 0; i < 24; i++) {
      state.dustMotes.push({
        x: (Math.random() - 0.5) * ARENA_RADIUS * 1.9,
        y: (Math.random() - 0.5) * ARENA_RADIUS * 1.9,
        r: 1.1 + Math.random() * 1.8,
        speed: 14 + Math.random() * 20,
        drift: Math.random() * Math.PI * 2,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 960×540 Logical Canvas Fit & Bounding-Rectangle Pointer Mapping
  // ---------------------------------------------------------------------------
  function fitCanvasToWindow() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const padX = 28;
    const padY = 20;
    const availW = Math.max(240, (stage.clientWidth || window.innerWidth) - padX);
    const availH = Math.max(135, (stage.clientHeight || window.innerHeight - 140) - padY);
    const scale = Math.min(availW / LOGICAL_W, availH / LOGICAL_H);
    const cssW = Math.floor(LOGICAL_W * scale);
    const cssH = Math.floor(LOGICAL_H * scale);

    canvasFrame.style.width = `${cssW}px`;
    canvasFrame.style.height = `${cssH}px`;

    canvas.width = Math.round(LOGICAL_W * dpr);
    canvas.height = Math.round(LOGICAL_H * dpr);

    state.layout = { dpr, cssW, cssH, scale };
    canvas.dataset.logical = `${LOGICAL_W}x${LOGICAL_H}`;
    canvas.dataset.display = `${cssW}x${cssH}`;
  }

  function clientToLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const safeW = rect.width || 1;
    const safeH = rect.height || 1;
    const x = ((clientX - rect.left) / safeW) * LOGICAL_W;
    const y = ((clientY - rect.top) / safeH) * LOGICAL_H;
    const inBounds = x >= -0.01 && x <= LOGICAL_W + 0.01 && y >= -0.01 && y <= LOGICAL_H + 0.01;
    return { x, y, inBounds, rect };
  }

  function logicalToArena(lx, ly) {
    return { x: lx - ARENA_CX, y: ly - ARENA_CY };
  }

  // Expose read-only layout helper for corner & coordinate inspection
  window.__G1277_LAYOUT__ = {
    logicalWidth: LOGICAL_W,
    logicalHeight: LOGICAL_H,
    clientToLogical,
    getRect: () => canvas.getBoundingClientRect(),
    getCorners: () => {
      const r = canvas.getBoundingClientRect();
      return {
        topLeft: clientToLogical(r.left, r.top),
        topRight: clientToLogical(r.right, r.top),
        bottomRight: clientToLogical(r.right, r.bottom),
        bottomLeft: clientToLogical(r.left, r.bottom),
      };
    },
  };

  function resetRun(toMode = 'playing') {
    state.mode = toMode;
    state.elapsed = 0;
    state.dayProgress = 0;
    state.score = 0;
    state.stability = 100;
    state.momentum = 72;
    state.flywheelAngle = 0;
    state.flywheelVel = 2.0;
    state.wind = sampleWind(0);
    state.windKind = windState(state.wind);
    state.stallTimer = 0;
    state.stallsCount = 0;
    state.gravityIdx = 0;
    state.gravityDisplayAngle = GRAVITY_DIRS[0].angle;
    state.actionCount = 0;
    state.gravityShifts = 0;
    state.maxChain = 1;
    state.currentChain = 0;
    state.litSeconds = 0;
    state.totalCollectorSeconds = 0;
    state.selectedMirror = 0;
    state.pinOrder = [];
    state.screenShake = 0;
    state.shiftFlash = 0;
    state.sparks = [];
    state.mirrors = createInitialMirrors();
    state.collectors = createInitialCollectors();
    updateCollectors(0);
    computeOptics();
    syncHUD(true);

    if (toMode === 'playing') {
      ui.startOverlay.classList.add('hidden');
      ui.endOverlay.classList.add('hidden');
      showToast('DAWN — KEEP COLLECTORS ILLUMINATED', 'good', 2.4);
    } else if (toMode === 'title') {
      ui.startOverlay.classList.remove('hidden');
      ui.endOverlay.classList.add('hidden');
    }
  }

  function showToast(text, tone = '', duration = 1.9) {
    state.toastTimer = duration;
    ui.toast.textContent = text;
    ui.toast.className = `toast-banner visible${tone ? ' ' + tone : ''}`;
  }

  function spawnSparks(x, y, color, count = 8, speed = 72) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.75);
      state.sparks.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.38 + Math.random() * 0.3,
        maxLife: 0.68,
        r: 1.5 + Math.random() * 1.9,
        color,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Ray Optics Engine
  // ---------------------------------------------------------------------------
  function getSunAngle() {
    const p = state.mode === 'title' ? 0.32 + Math.sin(state.idleTime * 0.22) * 0.16 : state.dayProgress;
    return lerp(-Math.PI * 0.84, -Math.PI * 0.16, p);
  }

  function intersectRaySegment(ox, oy, dx, dy, x1, y1, x2, y2) {
    const sx = x2 - x1;
    const sy = y2 - y1;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-6) return null;
    const qpx = x1 - ox;
    const qpy = y1 - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * dy - qpy * dx) / denom;
    if (t > 1.5 && u >= 0 && u <= 1) {
      return { t, u, x: ox + dx * t, y: oy + dy * t };
    }
    return null;
  }

  function intersectRayCircle(ox, oy, dx, dy, cx, cy, r) {
    const fx = ox - cx;
    const fy = oy - cy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    const disc = b * b - 4 * c;
    if (disc < 0) return null;
    const s = Math.sqrt(disc);
    const t1 = (-b - s) * 0.5;
    if (t1 > 1.5) return { t: t1, x: ox + dx * t1, y: oy + dy * t1 };
    const t2 = (-b + s) * 0.5;
    if (t2 > 1.5) return { t: t2, x: ox + dx * t2, y: oy + dy * t2 };
    return null;
  }

  function traceRay(ox, oy, dx, dy, mirrors, collectors, isPreview = false) {
    const segments = [];
    let curX = ox;
    let curY = oy;
    let curDx = dx;
    let curDy = dy;
    let lastMirrorId = -1;
    let bounces = 0;
    const hitCollectors = [];

    for (let step = 0; step <= MAX_BOUNCES; step++) {
      let best = null;
      let bestKind = null;
      let bestObj = null;

      for (let i = 0; i < mirrors.length; i++) {
        const m = mirrors[i];
        if (m.id === lastMirrorId) continue;
        const cosA = Math.cos(m.angle);
        const sinA = Math.sin(m.angle);
        const x1 = m.x - cosA * MIRROR_HALF_LEN;
        const y1 = m.y - sinA * MIRROR_HALF_LEN;
        const x2 = m.x + cosA * MIRROR_HALF_LEN;
        const y2 = m.y + sinA * MIRROR_HALF_LEN;
        const hit = intersectRaySegment(curX, curY, curDx, curDy, x1, y1, x2, y2);
        if (hit && (!best || hit.t < best.t)) {
          best = hit;
          bestKind = 'mirror';
          bestObj = m;
        }
      }

      for (let i = 0; i < collectors.length; i++) {
        const c = collectors[i];
        if (!c.active) continue;
        const hit = intersectRayCircle(curX, curY, curDx, curDy, c.x, c.y, COLLECTOR_RADIUS);
        if (hit && (!best || hit.t < best.t)) {
          best = hit;
          bestKind = 'collector';
          bestObj = c;
        }
      }

      const wallHit = intersectRayCircle(curX, curY, curDx, curDy, 0, 0, 248);
      if (wallHit && (!best || wallHit.t < best.t)) {
        best = wallHit;
        bestKind = 'wall';
        bestObj = null;
      }

      if (!best) break;

      segments.push({
        x1: curX,
        y1: curY,
        x2: best.x,
        y2: best.y,
        bounces,
        hitCollector: bestKind === 'collector',
        isPreview,
      });

      if (bestKind === 'collector') {
        if (!isPreview) {
          bestObj.lit = true;
          hitCollectors.push({ collector: bestObj, bounces });
        }
        break;
      }

      if (bestKind === 'mirror') {
        bounces++;
        if (!isPreview) {
          bestObj.hitFlash = Math.min(1, bestObj.hitFlash + 0.35);
          bestObj.bounceGlow = 1;
        }
        let nx = -Math.sin(bestObj.angle);
        let ny = Math.cos(bestObj.angle);
        if (curDx * nx + curDy * ny > 0) {
          nx = -nx;
          ny = -ny;
        }
        const dDotN = curDx * nx + curDy * ny;
        curDx = curDx - 2 * dDotN * nx;
        curDy = curDy - 2 * dDotN * ny;
        const len = Math.hypot(curDx, curDy) || 1;
        curDx /= len;
        curDy /= len;
        curX = best.x + nx * 1.2;
        curY = best.y + ny * 1.2;
        lastMirrorId = bestObj.id;
      } else {
        break;
      }
    }

    return { segments, hitCollectors };
  }

  function computeOptics() {
    for (let i = 0; i < state.collectors.length; i++) {
      state.collectors[i].lit = false;
    }
    for (let i = 0; i < state.mirrors.length; i++) {
      state.mirrors[i].bounceGlow = Math.max(0, state.mirrors[i].bounceGlow - 0.08);
    }

    const sunAngle = getSunAngle();
    const dx = -Math.cos(sunAngle);
    const dy = -Math.sin(sunAngle);
    const px = -dy;
    const py = dx;

    const offsets = [-GRID_SPACING, 0, GRID_SPACING];
    const allSegs = [];
    let bestChain = 0;

    for (let i = 0; i < offsets.length; i++) {
      const off = offsets[i];
      const ox = Math.cos(sunAngle) * SUN_ORBIT_R + px * off;
      const oy = Math.sin(sunAngle) * SUN_ORBIT_R + py * off;
      const res = traceRay(ox, oy, dx, dy, state.mirrors, state.collectors, false);
      for (let j = 0; j < res.segments.length; j++) {
        allSegs.push(res.segments[j]);
      }
      for (let j = 0; j < res.hitCollectors.length; j++) {
        if (res.hitCollectors[j].bounces > bestChain) {
          bestChain = res.hitCollectors[j].bounces;
        }
      }
    }

    state.rays = allSegs;
    state.currentChain = bestChain;
    if (bestChain > state.maxChain) state.maxChain = bestChain;

    state.previewRays = [];
    const sel = state.mirrors[state.selectedMirror];
    if (sel) {
      let nx = -Math.sin(sel.angle);
      let ny = Math.cos(sel.angle);
      if (nx * dx + ny * dy > 0) {
        nx = -nx;
        ny = -ny;
      }
      const pRes = traceRay(sel.x + nx * 3, sel.y + ny * 3, nx, ny, state.mirrors, state.collectors, true);
      state.previewRays = pRes.segments.slice(0, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Gravity Shifts & Player Actions
  // ---------------------------------------------------------------------------
  function mirrorAt(gx, gy, ignoreId = -1) {
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      if (m.id !== ignoreId && m.gx === gx && m.gy === gy) return m;
    }
    return null;
  }

  function applyGravityShift() {
    state.gravityIdx = (state.gravityIdx + 1) % 4;
    state.gravityShifts += 1;
    state.shiftFlash = 1;
    state.screenShake = 6;

    const dir = GRAVITY_DIRS[state.gravityIdx];
    sound.playGravityShift();

    const ordered = [...state.mirrors].sort((a, b) => {
      const projA = a.gx * dir.gx + a.gy * dir.gy;
      const projB = b.gx * dir.gx + b.gy * dir.gy;
      return projB - projA;
    });

    let movedCount = 0;
    const prevLit = state.collectors.filter((c) => c.active && c.lit).length;

    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      if (m.pinned) continue;
      const nx = m.gx + dir.gx;
      const ny = m.gy + dir.gy;
      if (hasNode(nx, ny) && !mirrorAt(nx, ny, m.id)) {
        m.gx = nx;
        m.gy = ny;
        m.recoil = 1;
        movedCount++;
        const pos = nodeToWorld(nx, ny);
        spawnSparks(pos.x, pos.y, '#ecc56d', 6, 52);
      }
    }

    const savedPos = state.mirrors.map((m) => ({ x: m.x, y: m.y }));
    for (let i = 0; i < state.mirrors.length; i++) {
      const pos = nodeToWorld(state.mirrors[i].gx, state.mirrors[i].gy);
      state.mirrors[i].x = pos.x;
      state.mirrors[i].y = pos.y;
    }
    computeOptics();
    const afterLit = state.collectors.filter((c) => c.active && c.lit).length;
    for (let i = 0; i < state.mirrors.length; i++) {
      state.mirrors[i].x = savedPos[i].x;
      state.mirrors[i].y = savedPos[i].y;
    }

    if (movedCount > 0 && afterLit >= prevLit && afterLit > 0) {
      state.score += 35;
    }

    showToast(
      `GRAVITY SHIFT → ${dir.arrow} ${dir.name}${movedCount ? ` (${movedCount} SLID)` : ' (ALL LOCKED)'}`,
      'alert',
      2.1
    );
  }

  function registerAction(momentumCostSteady, momentumCostLull, momentumGainGust) {
    if (state.mode !== 'playing') return;

    if (state.windKind === 'lull') {
      state.momentum = clamp(state.momentum - momentumCostLull, 0, 100);
    } else if (state.windKind === 'gust') {
      state.momentum = clamp(state.momentum + momentumGainGust, 0, 100);
      state.score += 10;
    } else {
      state.momentum = clamp(state.momentum - momentumCostSteady, 0, 100);
    }

    if (state.momentum <= 0.5 && state.stallTimer <= 0) {
      triggerStall();
    }

    state.actionCount += 1;
    if (state.actionCount >= ACTIONS_PER_GRAVITY) {
      state.actionCount = 0;
      applyGravityShift();
    }
    syncHUD(true);
  }

  function triggerStall() {
    state.stallTimer = STALL_LOCK_DURATION;
    state.stallsCount += 1;
    state.screenShake = 5;
    sound.playStall();
    showToast('GUST LULL STALL — HIT CRANK [C] OR WAIT FOR WIND', 'alert', 2.4);
  }

  function rotateSelected(deltaSteps) {
    if (state.mode !== 'playing') return;
    const m = state.mirrors[state.selectedMirror];
    if (!m) return;

    const factor = state.stallTimer > 0 ? 0.5 : 1;
    const delta = ANGLE_STEP * deltaSteps * factor;
    m.targetAngle = normalizeAngle(m.targetAngle + delta);
    m.recoil = 0.6;
    state.flywheelVel += deltaSteps * 0.9;

    const partnerIdx = (m.id + 1) % state.mirrors.length;
    const partner = state.mirrors[partnerIdx];
    if (partner && !partner.pinned && state.stallTimer <= 0 && Math.abs(deltaSteps) === 1) {
      partner.targetAngle = normalizeAngle(partner.targetAngle + delta * 0.25 * m.gearCoupled);
    }

    sound.playTick(deltaSteps > 0 ? 540 : 480);
    spawnSparks(m.x, m.y, '#f7d88b', 4, 38);
    registerAction(2.0, 5.8, 4.2);
  }

  function setSelectedAngle(rad, skipAction = false) {
    if (state.mode !== 'playing') return false;
    const m = state.mirrors[state.selectedMirror];
    if (!m) return false;
    const snapped = Math.round(rad / ANGLE_STEP) * ANGLE_STEP;
    if (Math.abs(angleDiff(m.targetAngle, snapped)) < 0.05) return false;
    m.targetAngle = normalizeAngle(snapped);
    m.recoil = 0.4;
    sound.playTick(510, 0.032);
    if (!skipAction) registerAction(1.8, 5.2, 3.6);
    return true;
  }

  function slideSelected(dx, dy) {
    if (state.mode !== 'playing') return;
    if (state.stallTimer > 0) {
      showToast('STALLED — HIT CRANK [C] TO FREE RAILS', 'alert', 1.4);
      sound.playStall();
      return;
    }
    const m = state.mirrors[state.selectedMirror];
    if (!m) return;
    if (m.pinned) {
      showToast(`${m.label} IS PINNED — UNPIN [SPACE] FIRST`, '', 1.4);
      return;
    }
    const nx = m.gx + dx;
    const ny = m.gy + dy;
    if (!hasNode(nx, ny)) {
      showToast('RAIL STOP REACHED', '', 1.0);
      sound.playTick(240, 0.03);
      return;
    }
    if (mirrorAt(nx, ny, m.id)) {
      showToast('CARRIAGE BLOCKED BY MOUNT', '', 1.1);
      sound.playTick(220, 0.03);
      return;
    }
    m.gx = nx;
    m.gy = ny;
    m.recoil = 0.9;
    state.flywheelVel += 2.2;
    sound.playTick(390, 0.055);
    const pos = nodeToWorld(nx, ny);
    spawnSparks(pos.x, pos.y, '#7ee3d7', 6, 48);
    registerAction(3.4, 8.8, 5.0);
  }

  function togglePinSelected() {
    if (state.mode !== 'playing') return;
    const m = state.mirrors[state.selectedMirror];
    if (!m) return;

    if (m.pinned) {
      m.pinned = false;
      state.pinOrder = state.pinOrder.filter((id) => id !== m.id);
      sound.playPin(false);
      showToast(`${m.label} UNPINNED`, '', 1.1);
    } else {
      if (state.pinOrder.length >= MAX_PINS) {
        const oldestId = state.pinOrder.shift();
        const oldest = state.mirrors[oldestId];
        if (oldest) oldest.pinned = false;
      }
      m.pinned = true;
      state.pinOrder.push(m.id);
      sound.playPin(true);
      spawnSparks(m.x, m.y, '#57c4b7', 8, 48);
      showToast(`${m.label} CLAMPED (${state.pinOrder.length}/${MAX_PINS})`, 'good', 1.2);
    }
    registerAction(1.5, 3.0, 2.5);
  }

  function crankMomentum() {
    if (state.mode !== 'playing') return;
    const boost = state.windKind === 'gust' ? 32 : state.windKind === 'lull' ? 20 : 26;
    state.momentum = clamp(state.momentum + boost, 0, 100);
    state.stallTimer = 0;
    state.flywheelVel += 6.5;
    state.screenShake = Math.max(state.screenShake, 2.5);
    sound.playCrank();
    spawnSparks(0, 0, '#6ec3db', 12, 80);
    showToast(`FLYWHEEL CRANKED +${Math.round(boost)}%`, 'good', 1.3);

    state.actionCount += 1;
    if (state.actionCount >= ACTIONS_PER_GRAVITY) {
      state.actionCount = 0;
      applyGravityShift();
    }
    syncHUD(true);
  }

  function selectMirror(idx) {
    if (idx < 0 || idx >= state.mirrors.length) return;
    state.selectedMirror = idx;
    sound.playTick(610, 0.025);
    syncHUD(true);
  }

  // ---------------------------------------------------------------------------
  // Simulation Update
  // ---------------------------------------------------------------------------
  function updateCollectors(dt) {
    const t = state.mode === 'title' ? state.idleTime : state.elapsed;
    let activeCount = 0;
    let litCount = 0;

    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      if (!c.active && state.dayProgress >= c.unlockAt && state.mode === 'playing') {
        c.active = true;
        c.charge = 72;
        sound.playChime(740);
        showToast(`COLLECTOR ${c.label} ONLINE`, 'good', 2.2);
      }
      if (!c.active) continue;

      activeCount++;
      c.angle = c.baseAngle + Math.sin(t * c.freq + c.phase) * c.swingAmp;
      c.x = Math.cos(c.angle) * ARENA_RADIUS;
      c.y = Math.sin(c.angle) * ARENA_RADIUS;

      if (state.mode === 'playing') {
        state.totalCollectorSeconds += dt;
        if (c.lit) {
          litCount++;
          state.litSeconds += dt;
          if (!c.wasLit) {
            sound.playChime(587 + i * 110);
            spawnSparks(c.x, c.y, '#ffe285', 8, 56);
          }
          const chainMult = Math.max(1, state.currentChain);
          c.charge = clamp(c.charge + dt * 26, 0, 100);
          state.score += dt * 16 * chainMult;
          c.glow = Math.min(1, c.glow + dt * 5);
        } else {
          const drainRate = state.stallTimer > 0 ? 18 : 11.5;
          c.charge = clamp(c.charge - dt * drainRate, 0, 100);
          c.glow = Math.max(0, c.glow - dt * 3);
        }
        c.wasLit = c.lit;
      } else {
        c.glow = c.lit ? Math.min(1, c.glow + dt * 4) : Math.max(0, c.glow - dt * 2);
      }
    }

    if (state.mode === 'playing' && activeCount > 0) {
      const litRatio = litCount / activeCount;
      if (litRatio >= 1) {
        state.stability = clamp(state.stability + dt * 7.5, 0, 100);
        state.score += dt * 14;
      } else if (litRatio >= 0.5) {
        state.stability = clamp(state.stability + dt * 1.4, 0, 100);
      } else if (litRatio > 0) {
        state.stability = clamp(state.stability - dt * (state.stallTimer > 0 ? 7.5 : 4.2), 0, 100);
      } else {
        state.stability = clamp(state.stability - dt * (state.stallTimer > 0 ? 13 : 8.5), 0, 100);
      }
    }
  }

  function updateSimulation(dt) {
    state.idleTime += dt;

    const targetGrav = GRAVITY_DIRS[state.gravityIdx].angle;
    state.gravityDisplayAngle += angleDiff(state.gravityDisplayAngle, targetGrav) * Math.min(1, dt * 8.5);

    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      const targetPos = nodeToWorld(m.gx, m.gy);
      m.x = lerp(m.x, targetPos.x, Math.min(1, dt * 11));
      m.y = lerp(m.y, targetPos.y, Math.min(1, dt * 11));
      m.angle = normalizeAngle(m.angle + angleDiff(m.angle, m.targetAngle) * Math.min(1, dt * 14));
      m.hitFlash = Math.max(0, m.hitFlash - dt * 2.4);
      m.recoil = Math.max(0, m.recoil - dt * 3.8);
    }

    const sampleT = state.mode === 'title' ? state.idleTime * 0.7 : state.elapsed;
    state.wind = sampleWind(sampleT);
    state.windKind = windState(state.wind);

    if (state.mode === 'playing') {
      state.elapsed += dt;
      state.dayProgress = clamp(state.elapsed / DAY_DURATION, 0, 1);

      if (state.stallTimer > 0) {
        state.stallTimer = Math.max(0, state.stallTimer - dt);
        if (state.windKind === 'gust') {
          state.stallTimer = Math.max(0, state.stallTimer - dt * 1.8);
        }
      }

      const windDelta =
        state.windKind === 'gust' ? 11.5 : state.windKind === 'lull' ? -9.2 : 1.4;
      state.momentum = clamp(state.momentum + windDelta * dt, 0, 100);

      if (state.momentum <= 0.1 && state.stallTimer <= 0) {
        triggerStall();
      }

      if (state.stability <= 0) {
        finishRun('lost');
      } else if (state.dayProgress >= 1) {
        finishRun('won');
      }
    } else if (state.mode === 'title') {
      state.mirrors[0].targetAngle = normalizeAngle(Math.PI / 4 + Math.sin(state.idleTime * 0.35) * 0.1);
      state.mirrors[2].targetAngle = normalizeAngle((Math.PI * 5) / 12 + Math.cos(state.idleTime * 0.28) * 0.1);
      state.momentum = 65 + Math.sin(state.idleTime * 0.6) * 18;
    }

    const targetVel = state.stallTimer > 0 ? 0.15 : 0.45 + (state.momentum / 100) * 2.8 + state.wind * 1.6;
    state.flywheelVel = lerp(state.flywheelVel, targetVel, Math.min(1, dt * 3));
    state.flywheelAngle += state.flywheelVel * dt;

    updateCollectors(dt);
    computeOptics();

    const windSpeedFactor = 0.08 + state.wind * 0.42;
    for (let i = 0; i < state.windParticles.length; i++) {
      const p = state.windParticles[i];
      p.x += p.speed * windSpeedFactor * dt;
      p.y += Math.sin(state.idleTime * 0.7 + i) * 0.008 * dt;
      if (p.x > 1.1) {
        p.x = -0.1;
        p.y = Math.random();
      }
    }

    const gDir = GRAVITY_DIRS[state.gravityIdx];
    for (let i = 0; i < state.dustMotes.length; i++) {
      const d = state.dustMotes[i];
      d.x += (gDir.gx * d.speed + Math.sin(state.idleTime + d.drift) * 5) * dt;
      d.y += (gDir.gy * d.speed + Math.cos(state.idleTime + d.drift) * 5) * dt;
      if (Math.hypot(d.x, d.y) > ARENA_RADIUS * 1.05) {
        d.x = -d.x * 0.85;
        d.y = -d.y * 0.85;
      }
    }

    for (let i = state.sparks.length - 1; i >= 0; i--) {
      const s = state.sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.94;
      s.vy *= 0.94;
      s.life -= dt;
      if (s.life <= 0) state.sparks.splice(i, 1);
    }

    state.screenShake = Math.max(0, state.screenShake - dt * 18);
    state.shiftFlash = Math.max(0, state.shiftFlash - dt * 2.2);

    if (state.toastTimer > 0) {
      state.toastTimer -= dt;
      if (state.toastTimer <= 0) ui.toast.classList.remove('visible');
    }
  }

  function finishRun(outcome) {
    state.mode = outcome;
    const isWin = outcome === 'won';
    if (isWin) {
      state.score += Math.round(state.stability * 8 + state.momentum * 3);
      sound.playChime(784);
    } else {
      sound.playStall();
    }

    ui.endKicker.textContent = isWin ? 'DUSK REACHED · SUCCESS' : 'ECLIPSE FAILURE · ARRAY DARK';
    ui.endTitle.textContent = isWin ? 'Day Complete' : 'Array Darkened';
    ui.endSubtitle.textContent = isWin
      ? 'Your kinetic heliostat kept the moving solar collectors illuminated across every gravity shift and gust lull.'
      : 'The solar collectors lost illumination before dusk. Ride wind gusts and clamp key mirrors with Space.';

    const uptime =
      state.totalCollectorSeconds > 0
        ? Math.round((state.litSeconds / state.totalCollectorSeconds) * 100)
        : 0;

    ui.resScore.textContent = Math.floor(state.score).toLocaleString();
    ui.resDay.textContent = `${Math.round(state.dayProgress * 100)}%`;
    ui.resShifts.textContent = String(state.gravityShifts);
    ui.resChain.textContent = `x${Math.max(1, state.maxChain)}`;
    ui.resStalls.textContent = String(state.stallsCount);
    ui.resUptime.textContent = `${uptime}%`;

    ui.endOverlay.classList.remove('hidden');
    syncHUD(true);
  }

  // ---------------------------------------------------------------------------
  // HUD Sync
  // ---------------------------------------------------------------------------
  let hudAccum = 0;

  function syncHUD(force) {
    if (!force && hudAccum < 0.08) return;
    hudAccum = 0;

    const pct = Math.round(state.dayProgress * 100);
    ui.dayPhase.textContent = `${phaseName(state.dayProgress)} ${pct}%`;
    ui.dayBar.style.width = `${pct}%`;

    const stab = Math.round(state.stability);
    ui.stabilityLabel.textContent = `${stab}%`;
    ui.stabilityBar.style.width = `${stab}%`;
    ui.stabilityBar.classList.toggle('low', stab < 35);

    const mom = Math.round(state.momentum);
    ui.momentumLabel.textContent = state.stallTimer > 0 ? 'STALL!' : `${mom}%`;
    ui.momentumBar.style.width = `${mom}%`;
    ui.momentumBar.classList.toggle('stalled', state.stallTimer > 0 || state.windKind === 'lull');

    ui.scoreValue.textContent = Math.floor(state.score).toLocaleString();
    if (state.currentChain >= 2) {
      ui.chainBadge.textContent = `x${state.currentChain}`;
      ui.chainBadge.classList.remove('hidden');
    } else {
      ui.chainBadge.classList.add('hidden');
    }

    const g = GRAVITY_DIRS[state.gravityIdx];
    ui.gravityDir.textContent = `${g.arrow} ${g.name}`;

    for (let i = 0; i < ui.pips.length; i++) {
      const pip = ui.pips[i];
      const filled = i < state.actionCount;
      pip.classList.toggle('filled', filled);
      pip.classList.toggle('imminent', filled && state.actionCount === ACTIONS_PER_GRAVITY - 1);
    }

    for (let i = 0; i < ui.mirrorTabs.length; i++) {
      const tab = ui.mirrorTabs[i];
      const m = state.mirrors[i];
      tab.classList.toggle('active', i === state.selectedMirror);
      tab.classList.toggle('pinned', Boolean(m && m.pinned));
    }

    const sel = state.mirrors[state.selectedMirror];
    if (sel) {
      ui.selectedInfo.textContent = degLabel(sel.targetAngle);
      ui.pinBtn.classList.toggle('active', sel.pinned);
      const span = ui.pinBtn.querySelector('span');
      if (span) span.textContent = sel.pinned ? 'PINNED' : 'PIN';
    }

    if (state.pointer.active) {
      const px = Math.round(state.pointer.lx);
      const py = Math.round(state.pointer.ly);
      ui.pointerReadout.textContent = `960×540 · PTR ${px},${py}`;
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering in Exact Logical 960×540 Space
  // ---------------------------------------------------------------------------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function lerpColor(c1, t) {
    const r = Math.round(clamp(c1[0], 0, 255));
    const g = Math.round(clamp(c1[1], 0, 255));
    const b = Math.round(clamp(c1[2], 0, 255));
    return `rgb(${r},${g},${b})`;
  }

  function drawSkyBackdrop() {
    const p = state.mode === 'title' ? 0.3 : state.dayProgress;
    let topRgb, botRgb;
    if (p < 0.35) {
      const t = p / 0.35;
      topRgb = [lerp(222, 206, t), lerp(203, 224, t), lerp(181, 226, t)];
      botRgb = [lerp(245, 245, t), lerp(224, 241, t), lerp(194, 225, t)];
    } else if (p < 0.72) {
      const t = (p - 0.35) / 0.37;
      topRgb = [lerp(206, 217, t), lerp(224, 214, t), lerp(226, 198, t)];
      botRgb = [lerp(245, 247, t), lerp(241, 228, t), lerp(225, 198, t)];
    } else {
      const t = (p - 0.72) / 0.28;
      topRgb = [lerp(217, 146, t), lerp(214, 152, t), lerp(198, 170, t)];
      botRgb = [lerp(247, 232, t), lerp(228, 192, t), lerp(198, 166, t)];
    }

    const grad = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
    grad.addColorStop(0, lerpColor(topRgb, 0));
    grad.addColorStop(1, lerpColor(botRgb, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Drafting grid aligned cleanly to 960×540 logical space (40px cells)
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 40; x < LOGICAL_W; x += 40) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, LOGICAL_H);
    }
    for (let y = 40; y < LOGICAL_H; y += 40) {
      ctx.moveTo(0, y);
      ctx.lineTo(LOGICAL_W, y);
    }
    ctx.stroke();

    // Ambient wind ribbon streamlines across the logical field
    const isLull = state.windKind === 'lull';
    const isGust = state.windKind === 'gust';
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < state.windParticles.length; i++) {
      const wp = state.windParticles[i];
      const wx = wp.x * LOGICAL_W;
      const wy = wp.y * LOGICAL_H;
      const wl = wp.len * (0.45 + state.wind * 1.15);
      const a = wp.alpha * (isLull ? 0.35 : isGust ? 1.2 : 0.75);
      ctx.strokeStyle = isGust
        ? `rgba(46, 152, 162, ${a})`
        : isLull
          ? `rgba(130, 114, 92, ${a * 0.7})`
          : `rgba(104, 140, 148, ${a})`;
      ctx.lineWidth = isGust ? 2.0 : 1.2;
      ctx.beginPath();
      ctx.moveTo(wx - wl, wy);
      ctx.quadraticCurveTo(wx - wl * 0.45, wy + Math.sin(state.idleTime * 2 + i) * 4, wx, wy);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCornerCalibrationMarks() {
    // Architectural corner reticles proving exact (0,0)-(960,540) framing
    ctx.save();
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.72)';
    ctx.lineWidth = 1.6;
    const arm = 12;

    const corners = [
      { x: 3, y: 3, dx: 1, dy: 1, label: '0,0', align: 'left', tx: 8, ty: 15 },
      { x: LOGICAL_W - 3, y: 3, dx: -1, dy: 1, label: '960,0', align: 'right', tx: LOGICAL_W - 8, ty: 15 },
      { x: LOGICAL_W - 3, y: LOGICAL_H - 3, dx: -1, dy: -1, label: '960,540', align: 'right', tx: LOGICAL_W - 8, ty: LOGICAL_H - 8 },
      { x: 3, y: LOGICAL_H - 3, dx: 1, dy: -1, label: '0,540', align: 'left', tx: 8, ty: LOGICAL_H - 8 },
    ];

    ctx.font = '700 8px Consolas, monospace';
    ctx.fillStyle = 'rgba(92, 68, 32, 0.72)';
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      ctx.beginPath();
      ctx.moveTo(c.x, c.y + c.dy * arm);
      ctx.lineTo(c.x, c.y);
      ctx.lineTo(c.x + c.dx * arm, c.y);
      ctx.stroke();
      ctx.textAlign = c.align;
      ctx.fillText(c.label, c.tx, c.ty);
    }
    ctx.restore();
  }

  function drawSidePlaques() {
    ctx.save();
    // ---------- LEFT COLUMN (x = 22..204) ----------
    drawPlaque(22, 24, 182, 152, 'OPTICS & DAYLIGHT');
    const sunDeg = Math.round(((-getSunAngle()) * 180) / Math.PI);
    ctx.font = '700 10px Consolas, monospace';
    ctx.fillStyle = '#4e5a61';
    ctx.textAlign = 'left';
    ctx.fillText(`PHASE`, 34, 62);
    ctx.fillText(`SUN ELEV`, 34, 82);
    ctx.fillText(`CHAIN BONUS`, 34, 102);
    ctx.fillText(`COLLECTORS`, 34, 122);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e2529';
    ctx.fillText(`${phaseName(state.dayProgress)}`, 192, 62);
    ctx.fillText(`${sunDeg}°`, 192, 82);
    ctx.fillStyle = state.currentChain >= 2 ? '#b87d1a' : '#1e2529';
    ctx.fillText(`x${Math.max(1, state.currentChain)}`, 192, 102);

    // Collector A/B/C status badges
    let cxDot = 48;
    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      const bx = cxDot + i * 50;
      const by = 148;
      ctx.beginPath();
      ctx.arc(bx, by, 12, 0, Math.PI * 2);
      ctx.fillStyle = !c.active ? 'rgba(30,37,41,0.12)' : c.lit ? '#f6c94f' : '#293237';
      ctx.fill();
      ctx.strokeStyle = !c.active ? 'rgba(122,87,34,0.28)' : c.lit ? '#b87d1a' : '#57c4b7';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 10px Consolas, monospace';
      ctx.fillStyle = !c.active ? '#7a756a' : c.lit ? '#1c2428' : '#e6dfd0';
      ctx.fillText(c.label, bx, by + 0.5);
    }
    ctx.textBaseline = 'alphabetic';

    // Mount status plaque
    drawPlaque(22, 192, 182, 178, 'MIRROR MOUNTS');
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      const ry = 232 + i * 33;
      const isSel = i === state.selectedMirror;
      roundRect(32, ry - 13, 162, 26, 6);
      ctx.fillStyle = isSel ? 'rgba(46, 141, 132, 0.16)' : 'rgba(255, 252, 245, 0.65)';
      ctx.fill();
      ctx.strokeStyle = isSel ? '#2e8d84' : 'rgba(122, 87, 34, 0.2)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = isSel ? '#1c6d66' : '#1e2529';
      ctx.fillText(`${m.label}`, 40, ry + 3);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#4e5a61';
      ctx.fillText(`${degLabel(m.targetAngle)}`, 96, ry + 3);

      ctx.textAlign = 'right';
      ctx.fillStyle = m.pinned ? '#1f7a72' : m.bounceGlow > 0.15 ? '#c47c18' : '#6c7478';
      ctx.fillText(m.pinned ? 'PINNED' : m.bounceGlow > 0.15 ? 'LIT' : `${m.gx},${m.gy}`, 186, ry + 3);
    }

    // Playfield bounds & pointer calibration plaque
    drawPlaque(22, 386, 182, 128, 'CANVAS BOUNDS');
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#4e5a61';
    ctx.fillText('LOGICAL', 34, 424);
    ctx.fillText('DISPLAY', 34, 444);
    ctx.fillText('POINTER', 34, 464);
    ctx.fillText('ARENA CTR', 34, 484);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e2529';
    ctx.fillText(`${LOGICAL_W}×${LOGICAL_H}`, 192, 424);
    ctx.fillText(`${state.layout.cssW}×${state.layout.cssH}`, 192, 444);
    ctx.fillStyle = state.pointer.active ? '#1c6d66' : '#6c7478';
    ctx.fillText(
      state.pointer.active ? `${Math.round(state.pointer.lx)},${Math.round(state.pointer.ly)}` : '—',
      192,
      464
    );
    ctx.fillStyle = '#1e2529';
    ctx.fillText(`${ARENA_CX},${ARENA_CY}`, 192, 484);

    // ---------- RIGHT COLUMN (x = 756..938) ----------
    drawPlaque(756, 24, 182, 182, 'WIND FORECAST · 14s');
    const fx = 768;
    const fy = 60;
    const fw = 158;
    const fh = 86;
    ctx.fillStyle = 'rgba(255, 252, 245, 0.78)';
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.25)';
    ctx.lineWidth = 1;
    roundRect(fx, fy, fw, fh, 6);
    ctx.fill();
    ctx.stroke();

    // Lull danger band
    const lullY = fy + fh * (1 - 0.25);
    ctx.fillStyle = 'rgba(198, 75, 58, 0.16)';
    ctx.fillRect(fx + 1, lullY, fw - 2, fy + fh - lullY - 1);

    // Gust band line
    const gustY = fy + fh * (1 - 0.72);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(38, 148, 164, 0.45)';
    ctx.beginPath();
    ctx.moveTo(fx + 1, gustY);
    ctx.lineTo(fx + fw - 1, gustY);
    ctx.stroke();
    ctx.setLineDash([]);

    const horizon = 14;
    const baseT = state.mode === 'title' ? state.idleTime * 0.7 : state.elapsed;
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const f = i / 48;
      const val = sampleWind(baseT + f * horizon);
      const sx = fx + f * fw;
      const sy = fy + fh * (1 - val);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = state.windKind === 'lull' ? '#c64b3a' : state.windKind === 'gust' ? '#2694a4' : '#3d798c';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Now cursor
    ctx.fillStyle = '#c4923e';
    ctx.fillRect(fx, fy, 3, fh);

    // Status pill under chart
    const wTag =
      state.stallTimer > 0
        ? 'STALLED! CRANK [C]'
        : state.windKind === 'lull'
          ? 'GUST LULL — COAST'
          : state.windKind === 'gust'
            ? 'GUST SURGE (+MOM)'
            : 'STEADY BREEZE';
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle =
      state.stallTimer > 0 || state.windKind === 'lull'
        ? '#b83b2d'
        : state.windKind === 'gust'
          ? '#1a7d8a'
          : '#3d5863';
    ctx.fillText(wTag, 847, 170);
    ctx.fillStyle = '#4e5a61';
    ctx.fillText(`FLYWHEEL ${Math.round(state.momentum)}%`, 847, 188);

    // Gravity Cycle Dial plaque
    drawPlaque(756, 222, 182, 170, 'GRAVITY CYCLE (90° CW)');
    const gcx = 847;
    const gcy = 302;
    ctx.beginPath();
    ctx.arc(gcx, gcy, 44, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.35)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    for (let i = 0; i < 4; i++) {
      const gd = GRAVITY_DIRS[i];
      const dx = gcx + gd.gx * 34;
      const dy = gcy + gd.gy * 34;
      const active = i === state.gravityIdx;
      const next = i === (state.gravityIdx + 1) % 4;
      ctx.beginPath();
      ctx.arc(dx, dy, active ? 11 : 9, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#c64b3a' : next ? 'rgba(196, 146, 62, 0.35)' : '#efe5cf';
      ctx.fill();
      ctx.strokeStyle = active ? '#8c2c1f' : '#8a6b35';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.font = '700 9.5px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = active ? '#fff8eb' : '#3a2e1d';
      ctx.fillText(gd.name, dx, dy + 0.5);
    }
    ctx.textBaseline = 'alphabetic';

    // Needle inside mini dial
    ctx.save();
    ctx.translate(gcx, gcy);
    ctx.rotate(state.gravityDisplayAngle);
    ctx.beginPath();
    ctx.moveTo(19, 0);
    ctx.lineTo(-7, -5);
    ctx.lineTo(-7, 5);
    ctx.closePath();
    ctx.fillStyle = state.actionCount === ACTIONS_PER_GRAVITY - 1 ? '#c64b3a' : '#242e33';
    ctx.fill();
    ctx.restore();

    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = state.actionCount === ACTIONS_PER_GRAVITY - 1 ? '#b83b2d' : '#4e5a61';
    ctx.fillText(
      `ACTIONS: ${state.actionCount}/${ACTIONS_PER_GRAVITY}  NEXT → ${GRAVITY_DIRS[(state.gravityIdx + 1) % 4].name}`,
      847,
      374
    );

    // Clamp & Mechanism Plaque
    drawPlaque(756, 408, 182, 106, 'MECHANISM STATUS');
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#4e5a61';
    ctx.fillText('GRAV CLAMPS', 768, 446);
    ctx.fillText('SHIFTS', 768, 466);
    ctx.fillText('LULL STALLS', 768, 486);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1f7a72';
    ctx.fillText(`${state.pinOrder.length}/${MAX_PINS}`, 926, 446);
    ctx.fillStyle = '#1e2529';
    ctx.fillText(`${state.gravityShifts}`, 926, 466);
    ctx.fillStyle = state.stallsCount > 0 ? '#b83b2d' : '#1e2529';
    ctx.fillText(`${state.stallsCount}`, 926, 486);

    ctx.restore();
  }

  function drawPlaque(x, y, w, h, title) {
    ctx.fillStyle = 'rgba(250, 244, 231, 0.82)';
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.36)';
    ctx.lineWidth = 1.2;
    roundRect(x, y, w, h, 9);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(122, 87, 34, 0.1)';
    roundRect(x + 1, y + 1, w - 2, 22, 8);
    ctx.fill();

    ctx.font = '700 9px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6c4d1e';
    ctx.fillText(title, x + 11, y + 15);
  }

  function drawHeliostatBase() {
    ctx.save();
    ctx.beginPath();
    ctx.arc(3, 7, ARENA_RADIUS + 18, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(28, 30, 26, 0.15)';
    ctx.fill();

    const ringGrad = ctx.createRadialGradient(-42, -55, 25, 0, 0, ARENA_RADIUS + 20);
    ringGrad.addColorStop(0, '#fbf6ea');
    ringGrad.addColorStop(0.76, '#efe5cf');
    ringGrad.addColorStop(1, '#dfd1b1');
    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS + 16, 0, Math.PI * 2);
    ctx.fillStyle = ringGrad;
    ctx.fill();

    if (state.shiftFlash > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, ARENA_RADIUS + 16, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(198, 75, 58, ${state.shiftFlash * 0.65})`;
      ctx.lineWidth = 5 + state.shiftFlash * 5;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.56)';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(236, 197, 109, 0.68)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const major = i % 4 === 0;
      const r1 = ARENA_RADIUS + (major ? 7 : 10);
      const r2 = ARENA_RADIUS + 15;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.strokeStyle = major ? 'rgba(122, 87, 34, 0.62)' : 'rgba(122, 87, 34, 0.25)';
      ctx.lineWidth = major ? 1.6 : 1;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, 130, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(42, 52, 56, 0.04)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.35)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Gravity plumb-bob compass arrow
    const ga = state.gravityDisplayAngle;
    const gx = Math.cos(ga) * (ARENA_RADIUS + 26);
    const gy = Math.sin(ga) * (ARENA_RADIUS + 26);
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(ga);
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-7, -5.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-7, 5.5);
    ctx.closePath();
    ctx.fillStyle = state.actionCount === ACTIONS_PER_GRAVITY - 1 ? '#c64b3a' : '#7a5722';
    ctx.fill();
    ctx.strokeStyle = '#fbf4e2';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();

    // Wind flywheel
    ctx.save();
    ctx.rotate(state.flywheelAngle);
    const rFly = 34;
    ctx.beginPath();
    ctx.arc(0, 0, rFly, 0, Math.PI * 2);
    ctx.strokeStyle = state.stallTimer > 0 ? 'rgba(198, 75, 58, 0.5)' : 'rgba(46, 141, 132, 0.35)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(
        Math.cos(a + 0.35) * rFly * 0.6,
        Math.sin(a + 0.35) * rFly * 0.6,
        Math.cos(a) * rFly,
        Math.sin(a) * rFly
      );
      ctx.strokeStyle = state.stallTimer > 0 ? 'rgba(198, 75, 58, 0.42)' : 'rgba(60, 123, 150, 0.36)';
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, 41, -Math.PI / 2, -Math.PI / 2 + (state.momentum / 100) * Math.PI * 2);
    ctx.strokeStyle = state.stallTimer > 0 ? '#c64b3a' : state.windKind === 'gust' ? '#269db0' : '#3c7b96';
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Brass coupling lines
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.25)';
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();
    }
    ctx.restore();

    // Lattice tracks
    ctx.strokeStyle = 'rgba(92, 68, 32, 0.28)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < LATTICE_NODES.length; i++) {
      const n = LATTICE_NODES[i];
      const p1 = nodeToWorld(n.gx, n.gy);
      if (hasNode(n.gx + 1, n.gy)) {
        const p2 = nodeToWorld(n.gx + 1, n.gy);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
      if (hasNode(n.gx, n.gy + 1)) {
        const p2 = nodeToWorld(n.gx, n.gy + 1);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }

    // Lattice sockets (highlight valid slide targets)
    const sel = state.mode === 'playing' ? state.mirrors[state.selectedMirror] : null;
    for (let i = 0; i < LATTICE_NODES.length; i++) {
      const n = LATTICE_NODES[i];
      const p = nodeToWorld(n.gx, n.gy);
      const isSlideTarget =
        sel &&
        !sel.pinned &&
        Math.abs(n.gx - sel.gx) + Math.abs(n.gy - sel.gy) === 1 &&
        !mirrorAt(n.gx, n.gy, sel.id);
      ctx.beginPath();
      ctx.arc(p.x, p.y, isSlideTarget ? 5.6 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = isSlideTarget ? 'rgba(46, 141, 132, 0.3)' : '#e7dac0';
      ctx.fill();
      ctx.strokeStyle = isSlideTarget ? 'rgba(46, 141, 132, 0.88)' : 'rgba(122, 87, 34, 0.45)';
      ctx.lineWidth = isSlideTarget ? 1.6 : 1.1;
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(166, 128, 62, 0.35)';
    for (let i = 0; i < state.dustMotes.length; i++) {
      const d = state.dustMotes[i];
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawSunAndOrbit() {
    const sunAngle = getSunAngle();
    const sx = Math.cos(sunAngle) * SUN_ORBIT_R;
    const sy = Math.sin(sunAngle) * SUN_ORBIT_R;

    ctx.save();
    ctx.setLineDash([5, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, SUN_ORBIT_R, -Math.PI * 0.84, -Math.PI * 0.16);
    ctx.strokeStyle = 'rgba(196, 146, 62, 0.38)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);

    const halo = ctx.createRadialGradient(sx, sy, 3, sx, sy, 34);
    halo.addColorStop(0, 'rgba(255, 241, 178, 0.98)');
    halo.addColorStop(0.35, 'rgba(245, 185, 58, 0.65)');
    halo.addColorStop(1, 'rgba(245, 185, 58, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(sx, sy, 34, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(sx, sy, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3be';
    ctx.fill();
    ctx.strokeStyle = '#df9a2c';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  }

  function drawRays() {
    ctx.save();
    ctx.lineCap = 'round';

    if (state.mode === 'playing') {
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(46, 141, 132, 0.44)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < state.previewRays.length; i++) {
        const s = state.previewRays[i];
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    for (let i = 0; i < state.rays.length; i++) {
      const s = state.rays[i];
      const bounced = s.bounces > 0;
      const hitGlow = s.hitCollector ? 1 : 0;

      ctx.strokeStyle = bounced
        ? hitGlow
          ? 'rgba(255, 224, 102, 0.54)'
          : 'rgba(247, 198, 72, 0.36)'
        : 'rgba(245, 196, 86, 0.22)';
      ctx.lineWidth = bounced ? (hitGlow ? 11 : 8) : 5.5;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();

      ctx.strokeStyle = bounced
        ? hitGlow
          ? 'rgba(255, 250, 210, 0.96)'
          : 'rgba(255, 232, 145, 0.9)'
        : 'rgba(248, 215, 128, 0.65)';
      ctx.lineWidth = bounced ? (hitGlow ? 3.2 : 2.5) : 1.8;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCollectors() {
    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      if (!c.active) continue;

      ctx.save();
      ctx.translate(c.x, c.y);

      if (c.glow > 0.02) {
        const pulse = 1 + Math.sin(state.idleTime * 6 + i) * 0.08;
        const rHalo = COLLECTOR_RADIUS * (1.42 + c.glow * 0.38) * pulse;
        const grad = ctx.createRadialGradient(0, 0, COLLECTOR_RADIUS * 0.35, 0, 0, rHalo);
        grad.addColorStop(0, `rgba(255, 230, 128, ${c.glow * 0.72})`);
        grad.addColorStop(1, 'rgba(255, 224, 102, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, rHalo, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(1.5, 3, COLLECTOR_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 24, 24, 0.22)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, COLLECTOR_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = c.lit ? '#29393c' : '#242b2f';
      ctx.fill();
      ctx.strokeStyle = c.lit ? '#ffe285' : '#9c7739';
      ctx.lineWidth = c.lit ? 2.8 : 2;
      ctx.stroke();

      const dishGrad = ctx.createRadialGradient(-4, -4, 1.5, 0, 0, COLLECTOR_RADIUS - 6);
      if (c.lit) {
        dishGrad.addColorStop(0, '#fffce0');
        dishGrad.addColorStop(0.55, '#ffd466');
        dishGrad.addColorStop(1, c.color);
      } else {
        dishGrad.addColorStop(0, '#4c5b63');
        dishGrad.addColorStop(1, '#1c2428');
      }
      ctx.beginPath();
      ctx.arc(0, 0, COLLECTOR_RADIUS - 6, 0, Math.PI * 2);
      ctx.fillStyle = dishGrad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, COLLECTOR_RADIUS - 2.8, -Math.PI / 2, -Math.PI / 2 + (c.charge / 100) * Math.PI * 2);
      ctx.strokeStyle = c.charge < 30 ? '#e46c49' : c.lit ? '#fff6bd' : '#57c4b7';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = c.lit ? '#1c2428' : '#e6dfd0';
      ctx.fillText(c.label, 0, 0.5);

      ctx.restore();
    }
  }

  function drawMirrors() {
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      const selected = i === state.selectedMirror && state.mode === 'playing';
      const bounceBoost = m.bounceGlow;

      ctx.save();
      ctx.translate(m.x, m.y);

      if (selected) {
        ctx.beginPath();
        ctx.arc(0, 0, MIRROR_HALF_LEN + 6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(46, 141, 132, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (m.pinned) {
        ctx.save();
        ctx.strokeStyle = '#2e8d84';
        ctx.fillStyle = 'rgba(46, 141, 132, 0.16)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        for (let k = 0; k < 4; k++) {
          const ka = (k * Math.PI) / 2 + Math.PI / 4;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ka) * 11, Math.sin(ka) * 11);
          ctx.lineTo(Math.cos(ka) * 18, Math.sin(ka) * 18);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.rotate(m.angle);

      ctx.fillStyle = 'rgba(22, 26, 26, 0.25)';
      roundRect(-MIRROR_HALF_LEN + 1.5, -3 + 2.5, MIRROR_HALF_LEN * 2, 9, 3.5);
      ctx.fill();

      ctx.fillStyle = selected ? '#233136' : '#3a2e1d';
      roundRect(-MIRROR_HALF_LEN, -4.5, MIRROR_HALF_LEN * 2, 9, 3.5);
      ctx.fill();
      ctx.strokeStyle = m.pinned ? '#57c4b7' : selected ? '#ecc56d' : '#a87d35';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const mirGrad = ctx.createLinearGradient(-MIRROR_HALF_LEN, -3, MIRROR_HALF_LEN, 3);
      if (bounceBoost > 0.1 || m.hitFlash > 0.1) {
        mirGrad.addColorStop(0, '#ffe89c');
        mirGrad.addColorStop(0.5, '#ffffff');
        mirGrad.addColorStop(1, '#ffd260');
      } else {
        mirGrad.addColorStop(0, '#c8d6dc');
        mirGrad.addColorStop(0.5, '#f4f8fa');
        mirGrad.addColorStop(1, '#b5c8d1');
      }
      ctx.fillStyle = mirGrad;
      roundRect(-MIRROR_HALF_LEN + 2.5, -2.6, MIRROR_HALF_LEN * 2 - 5, 5.2, 2);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fillStyle = m.pinned ? '#2e8d84' : '#242e33';
      ctx.fill();
      ctx.strokeStyle = selected ? '#ffe082' : '#c4923e';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.font = '700 8.5px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = selected ? '#1c6d66' : '#4a3d29';
      ctx.fillText(m.label, 0, 18);

      ctx.restore();
    }
  }

  function drawSparks() {
    for (let i = 0; i < state.sparks.length; i++) {
      const s = state.sparks[i];
      const alpha = clamp(s.life / s.maxLife, 0, 1);
      ctx.fillStyle = s.color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * alpha, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    const dpr = state.layout.dpr || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawSkyBackdrop();
    drawSidePlaques();

    const sx = state.screenShake > 0 ? (Math.random() - 0.5) * state.screenShake : 0;
    const sy = state.screenShake > 0 ? (Math.random() - 0.5) * state.screenShake : 0;

    ctx.save();
    ctx.translate(ARENA_CX + sx, ARENA_CY + sy);
    drawSunAndOrbit();
    drawHeliostatBase();
    drawRays();
    drawCollectors();
    drawMirrors();
    drawSparks();
    ctx.restore();

    drawCornerCalibrationMarks();
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Event Handlers (Mapped Strictly Through Bounding Rectangle)
  // ---------------------------------------------------------------------------
  function handlePointerDown(ev) {
    sound.unlock();
    const mapped = clientToLogical(ev.clientX, ev.clientY);
    state.pointer.active = true;
    state.pointer.lx = clamp(mapped.x, 0, LOGICAL_W);
    state.pointer.ly = clamp(mapped.y, 0, LOGICAL_H);
    state.pointer.inBounds = mapped.inBounds;
    ui.pointerReadout.textContent = `960×540 · PTR ${Math.round(state.pointer.lx)},${Math.round(state.pointer.ly)}`;

    if (state.mode !== 'playing') return;
    const wp = logicalToArena(mapped.x, mapped.y);

    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      if (Math.hypot(wp.x - m.x, wp.y - m.y) <= MIRROR_HALF_LEN + 9) {
        selectMirror(i);
        state.draggingMirror = i;
        state.dragChanged = false;
        return;
      }
    }

    const sel = state.mirrors[state.selectedMirror];
    if (sel && !sel.pinned) {
      for (let i = 0; i < LATTICE_NODES.length; i++) {
        const n = LATTICE_NODES[i];
        if (Math.abs(n.gx - sel.gx) + Math.abs(n.gy - sel.gy) !== 1) continue;
        const np = nodeToWorld(n.gx, n.gy);
        if (Math.hypot(wp.x - np.x, wp.y - np.y) <= 18) {
          slideSelected(n.gx - sel.gx, n.gy - sel.gy);
          return;
        }
      }
    }
  }

  function handlePointerMove(ev) {
    const mapped = clientToLogical(ev.clientX, ev.clientY);
    state.pointer.active = mapped.inBounds;
    state.pointer.lx = clamp(mapped.x, 0, LOGICAL_W);
    state.pointer.ly = clamp(mapped.y, 0, LOGICAL_H);
    state.pointer.inBounds = mapped.inBounds;
    if (mapped.inBounds) {
      ui.pointerReadout.textContent = `960×540 · PTR ${Math.round(state.pointer.lx)},${Math.round(state.pointer.ly)}`;
    }

    if (state.draggingMirror === null || state.mode !== 'playing') return;
    const m = state.mirrors[state.draggingMirror];
    if (!m) return;
    const wp = logicalToArena(mapped.x, mapped.y);
    if (Math.hypot(wp.x - m.x, wp.y - m.y) > 18) {
      if (setSelectedAngle(Math.atan2(wp.y - m.y, wp.x - m.x), true)) {
        state.dragChanged = true;
      }
    }
  }

  function handlePointerUp() {
    if (state.draggingMirror !== null && state.dragChanged) {
      registerAction(2.0, 5.5, 4.0);
    }
    state.draggingMirror = null;
    state.dragChanged = false;
  }

  function handleKeyDown(ev) {
    const key = ev.key.toLowerCase();
    if (key === 'm') {
      const muted = sound.toggleMute();
      ui.muteBtn.classList.toggle('muted', muted);
      return;
    }
    if (key === 'r' && state.mode !== 'title') {
      sound.unlock();
      resetRun('playing');
      return;
    }
    if (state.mode === 'title' && (key === 'enter' || key === ' ')) {
      ev.preventDefault();
      sound.unlock();
      resetRun('playing');
      return;
    }
    if (state.mode !== 'playing') return;

    if (key === '1' || key === '2' || key === '3' || key === '4') {
      selectMirror(Number(key) - 1);
    } else if (key === 'tab') {
      ev.preventDefault();
      selectMirror((state.selectedMirror + 1) % state.mirrors.length);
    } else if (key === 'a' || key === 'q' || key === 'arrowleft') {
      ev.preventDefault();
      rotateSelected(-1);
    } else if (key === 'd' || key === 'e' || key === 'arrowright') {
      ev.preventDefault();
      rotateSelected(1);
    } else if (key === 'w' || key === 'arrowup') {
      ev.preventDefault();
      slideSelected(0, -1);
    } else if (key === 's' || key === 'arrowdown') {
      ev.preventDefault();
      slideSelected(0, 1);
    } else if (key === ' ' || key === 'f') {
      ev.preventDefault();
      togglePinSelected();
    } else if (key === 'c') {
      ev.preventDefault();
      crankMomentum();
    }
  }

  ui.startBtn.addEventListener('click', () => {
    sound.unlock();
    sound.playChime(659);
    resetRun('playing');
  });
  ui.restartBtn.addEventListener('click', () => {
    sound.unlock();
    sound.playChime(587);
    resetRun('playing');
  });
  ui.resetHudBtn.addEventListener('click', () => {
    sound.unlock();
    resetRun('playing');
  });
  ui.muteBtn.addEventListener('click', () => {
    sound.unlock();
    const muted = sound.toggleMute();
    ui.muteBtn.classList.toggle('muted', muted);
  });

  for (let i = 0; i < ui.mirrorTabs.length; i++) {
    const tab = ui.mirrorTabs[i];
    tab.addEventListener('click', () => {
      sound.unlock();
      selectMirror(Number(tab.dataset.mirror));
    });
  }

  ui.rotCCW.addEventListener('click', () => { sound.unlock(); rotateSelected(-1); });
  ui.rotCW.addEventListener('click', () => { sound.unlock(); rotateSelected(1); });
  ui.moveLeft.addEventListener('click', () => { sound.unlock(); slideSelected(-1, 0); });
  ui.moveUp.addEventListener('click', () => { sound.unlock(); slideSelected(0, -1); });
  ui.moveDown.addEventListener('click', () => { sound.unlock(); slideSelected(0, 1); });
  ui.moveRight.addEventListener('click', () => { sound.unlock(); slideSelected(1, 0); });
  ui.pinBtn.addEventListener('click', () => { sound.unlock(); togglePinSelected(); });
  ui.crankBtn.addEventListener('click', () => { sound.unlock(); crankMomentum(); });

  canvas.addEventListener('pointerdown', handlePointerDown);
  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('resize', fitCanvasToWindow);

  // ---------------------------------------------------------------------------
  // Single requestAnimationFrame Loop
  // ---------------------------------------------------------------------------
  let lastTimestamp = 0;

  function loop(timestamp) {
    if (!lastTimestamp) lastTimestamp = timestamp;
    const rawDt = (timestamp - lastTimestamp) / 1000;
    lastTimestamp = timestamp;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    hudAccum += dt;
    updateSimulation(dt);
    syncHUD(false);
    render();

    window.requestAnimationFrame(loop);
  }

  initAmbientParticles();
  fitCanvasToWindow();
  resetRun('title');
  window.requestAnimationFrame(loop);
})();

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

  // Mechanical pylon obstacles dividing the upper and lower rail lanes
  const OBSTACLE_NODES = Object.freeze([
    Object.freeze({ gx: 0, gy: -2, label: 'P1' }),
    Object.freeze({ gx: 0, gy: 2, label: 'P2' }),
  ]);

  function isObstacleNode(gx, gy) {
    for (let i = 0; i < OBSTACLE_NODES.length; i++) {
      if (OBSTACLE_NODES[i].gx === gx && OBSTACLE_NODES[i].gy === gy) return true;
    }
    return false;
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
    pauseBtn: document.getElementById('pause-btn'),
    resetHudBtn: document.getElementById('reset-hud-btn'),
    startOverlay: document.getElementById('start-overlay'),
    startBtn: document.getElementById('start-btn'),
    openInstructionsBtn: document.getElementById('open-instructions-btn'),
    instructionsOverlay: document.getElementById('instructions-overlay'),
    closeInstructionsBtn: document.getElementById('close-instructions-btn'),
    pauseOverlay: document.getElementById('pause-overlay'),
    resumeBtn: document.getElementById('resume-btn'),
    pauseRestartBtn: document.getElementById('pause-restart-btn'),
    pauseMenuBtn: document.getElementById('pause-menu-btn'),
    endOverlay: document.getElementById('end-overlay'),
    endMenuBtn: document.getElementById('end-menu-btn'),
    levelBtns: Array.from(document.querySelectorAll('.level-btn[data-level]')),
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
    btnAim: document.getElementById('btn-aim'),
    moveLeft: document.getElementById('btn-move-left'),
    moveUp: document.getElementById('btn-move-up'),
    moveDown: document.getElementById('btn-move-down'),
    moveRight: document.getElementById('btn-move-right'),
    pinBtn: document.getElementById('btn-pin'),
    crankBtn: document.getElementById('btn-crank'),
    pointerReadout: document.getElementById('pointer-readout'),
    instructionsCopy: document.getElementById('instructions-copy'),
  };

  const sound = new SoundEngine();

  // ---------------------------------------------------------------------------
  // Game State
  // ---------------------------------------------------------------------------
  const state = {
    mode: 'title', // 'title' | 'playing' | 'paused' | 'won' | 'lost'
    selectedLevel: 1,
    elapsed: 0,
    idleTime: 0,
    dayProgress: 0,
    score: 0,
    stability: 100,
    momentum: 72,
    flywheelAngle: 0,
    flywheelVel: 1.5,
    crankDrivePhase: 0,
    crankCooldown: 0,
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
    sockets: [],
    crankHub: null,
    gravityDial: null,
    rays: [],
    previewRays: [],
    windParticles: [],
    dustMotes: [],
    sparks: [],
    draggingMirror: null,
    dragChanged: false,
    pointer: { active: false, lx: 0, ly: 0, inBounds: false },
    layout: { dpr: 1, cssW: LOGICAL_W, cssH: LOGICAL_H, scale: 1 },
    tutorial: {
      active: true,
      interactedM1: false,
      hintVisible: true,
      hazardsActive: false,
      litHold: 0,
      completedAt: null,
    },
  };

  // Canonical immutable opening blueprint used to guarantee exact reset reproduction.
  const OPENING_ARRANGEMENT = Object.freeze({
    mirrors: Object.freeze([
      Object.freeze({ id: 0, label: 'M1', gx: -1, gy: -1, angle: Math.PI / 6, pinned: false, gearCoupled: 1 }),
      Object.freeze({ id: 1, label: 'M2', gx: 1, gy: -1, angle: Math.PI * 0.75, pinned: false, gearCoupled: -1 }),
      Object.freeze({ id: 2, label: 'M3', gx: 0, gy: 0, angle: (Math.PI * 11) / 12, pinned: false, gearCoupled: 1 }),
      Object.freeze({ id: 3, label: 'M4', gx: 1, gy: 1, angle: (Math.PI * 5) / 6, pinned: false, gearCoupled: -1 }),
    ]),
    collectors: Object.freeze([
      Object.freeze({ id: 0, label: 'A', baseAngle: Math.PI * 0.68, swingAmp: 0.14, freq: 0.28, phase: 0.0, charge: 75, unlockAt: 0, active: true, color: '#20b2a4' }),
      Object.freeze({ id: 1, label: 'B', baseAngle: Math.PI * 0.22, swingAmp: 0.42, freq: 0.22, phase: 2.3, charge: 72, unlockAt: 0, active: true, color: '#3482cc' }),
      Object.freeze({ id: 2, label: 'C', baseAngle: Math.PI * 0.5, swingAmp: 0.48, freq: 0.31, phase: 1.1, charge: 55, unlockAt: 0.42, active: false, color: '#d46c31' }),
    ]),
    crankHub: Object.freeze({ x: 0, y: 0, radius: 34, hitRadius: 38, flywheelAngle: 0, flywheelVel: 2.0, momentum: 76 }),
    gravityDial: Object.freeze({ x: 847, y: 302, radius: 44, gravityIdx: 0, gravityDisplayAngle: Math.PI / 2, actionCount: 0 }),
    selectedMirror: 0,
    stability: 100,
    score: 0,
    dayProgress: 0,
    wind: 0.58,
  });

  function cloneVal(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function createInitialMirrors() {
    return OPENING_ARRANGEMENT.mirrors.map((bp) => {
      const pos = nodeToWorld(bp.gx, bp.gy);
      const resetValue = Object.freeze({
        gx: bp.gx,
        gy: bp.gy,
        x: pos.x,
        y: pos.y,
        angle: bp.angle,
        pinned: bp.pinned,
        state: bp.id === OPENING_ARRANGEMENT.selectedMirror ? 'selected' : 'idle',
      });
      return {
        id: bp.id,
        label: bp.label,
        gx: bp.gx,
        gy: bp.gy,
        x: pos.x,
        y: pos.y,
        position: { gx: bp.gx, gy: bp.gy, x: pos.x, y: pos.y },
        shape: { kind: 'mirror-bar', halfLen: MIRROR_HALF_LEN, thickness: 9, hitRadius: MIRROR_HALF_LEN + 9 },
        state: resetValue.state,
        resetValue,
        angle: bp.angle,
        targetAngle: bp.angle,
        pinned: bp.pinned,
        gearCoupled: bp.gearCoupled,
        hitFlash: 0,
        bounceGlow: 0,
        recoil: 0,
        deliveringLight: false,
      };
    });
  }

  function createInitialCollectors() {
    return OPENING_ARRANGEMENT.collectors.map((bp) => {
      const x = Math.cos(bp.baseAngle) * ARENA_RADIUS;
      const y = Math.sin(bp.baseAngle) * ARENA_RADIUS;
      const initState = bp.id === 0 ? 'selected' : 'idle';
      const resetValue = Object.freeze({
        baseAngle: bp.baseAngle,
        swingAmp: bp.swingAmp,
        phase: bp.phase,
        angle: bp.baseAngle,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        charge: bp.charge,
        active: bp.active,
        state: initState,
      });
      return {
        id: bp.id,
        label: bp.label,
        baseAngle: bp.baseAngle,
        swingAmp: bp.swingAmp,
        freq: bp.freq,
        phase: bp.phase,
        angle: bp.baseAngle,
        x,
        y,
        position: { angle: bp.baseAngle, radius: ARENA_RADIUS, x, y },
        shape: { kind: 'collector-disc', radius: COLLECTOR_RADIUS },
        state: initState,
        resetValue,
        charge: bp.charge,
        lit: false,
        wasLit: false,
        unlockAt: bp.unlockAt,
        active: bp.active,
        color: bp.color,
        glow: 0,
      };
    });
  }

  function createInitialCrankHub() {
    const bp = OPENING_ARRANGEMENT.crankHub;
    const resetValue = Object.freeze({
      x: bp.x,
      y: bp.y,
      flywheelAngle: bp.flywheelAngle,
      flywheelVel: bp.flywheelVel,
      momentum: bp.momentum,
      state: 'idle',
    });
    return {
      id: 'CRANK_HUB',
      label: 'CRANK',
      position: { x: bp.x, y: bp.y },
      shape: { kind: 'crank-wheel', radius: bp.radius, hitRadius: bp.hitRadius },
      state: 'idle',
      pulseFlash: 0,
      hovered: false,
      resetValue,
    };
  }

  function createInitialGravityDial() {
    const bp = OPENING_ARRANGEMENT.gravityDial;
    const resetValue = Object.freeze({
      x: bp.x,
      y: bp.y,
      gravityIdx: bp.gravityIdx,
      gravityDisplayAngle: bp.gravityDisplayAngle,
      actionCount: bp.actionCount,
      pinOrder: Object.freeze([]),
      state: 'idle',
    });
    return {
      id: 'GRAV_CLAMP',
      label: 'GRAVITY',
      position: { x: bp.x, y: bp.y },
      shape: { kind: 'pawl-dial', radius: bp.radius },
      state: 'idle',
      hovered: false,
      resetValue,
    };
  }

  function createInitialSockets() {
    return LATTICE_NODES.map((n) => {
      const pos = nodeToWorld(n.gx, n.gy);
      const occupant = OPENING_ARRANGEMENT.mirrors.find((m) => m.gx === n.gx && m.gy === n.gy);
      const resetValue = Object.freeze({
        gx: n.gx,
        gy: n.gy,
        x: pos.x,
        y: pos.y,
        occupiedBy: occupant ? occupant.label : null,
        state: 'idle',
      });
      return {
        id: `SOCKET_${n.gx}_${n.gy}`,
        gx: n.gx,
        gy: n.gy,
        position: { gx: n.gx, gy: n.gy, x: pos.x, y: pos.y },
        shape: { kind: 'socket-node', radius: 4.5, hitRadius: 18 },
        state: 'idle',
        resetValue,
      };
    });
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

  // Unified input binding registry mapping keyboard and pointer equivalents to the exact same actions.
  const INPUT_BINDINGS = Object.freeze([
    Object.freeze({ action: 'SELECT_MIRROR', keys: '1–4 / Tab', pointer: 'Click Mount / Tab' }),
    Object.freeze({ action: 'AIM_CCW', keys: 'A / Q / ←', pointer: 'Click ↺' }),
    Object.freeze({ action: 'AIM_CW', keys: 'D / E / →', pointer: 'Click ↻' }),
    Object.freeze({ action: 'AIM_AUTO', keys: 'T', pointer: 'Click AIM / Collector A–C' }),
    Object.freeze({ action: 'SLIDE_N', keys: 'W / ↑', pointer: 'Click ↑ / North Node' }),
    Object.freeze({ action: 'SLIDE_S', keys: 'S / ↓', pointer: 'Click ↓ / South Node' }),
    Object.freeze({ action: 'SLIDE_W', keys: 'J', pointer: 'Click ← / West Node' }),
    Object.freeze({ action: 'SLIDE_E', keys: 'L', pointer: 'Click → / East Node' }),
    Object.freeze({ action: 'TOGGLE_PIN', keys: 'Space / F', pointer: 'Click PIN / Gravity Dial' }),
    Object.freeze({ action: 'CRANK_PULSE', keys: 'C', pointer: 'Click CRANK / Flywheel' }),
  ]);

  const heldInputs = {
    keys: new Set(),
    pointerDown: false,
    activePointerId: null,
    lastAction: null,
    lastInputSource: null,
  };

  function getHeldButtonForKey(key) {
    if (key === 'a' || key === 'q' || key === 'arrowleft') return ui.rotCCW;
    if (key === 'd' || key === 'e' || key === 'arrowright') return ui.rotCW;
    if (key === 't') return ui.btnAim;
    if (key === 'w' || key === 'arrowup') return ui.moveUp;
    if (key === 's' || key === 'arrowdown') return ui.moveDown;
    if (key === 'j') return ui.moveLeft;
    if (key === 'l') return ui.moveRight;
    if (key === ' ' || key === 'f') return ui.pinBtn;
    if (key === 'c') return ui.crankBtn;
    if (key === '1' || key === '2' || key === '3' || key === '4') return ui.mirrorTabs[Number(key) - 1] || null;
    return null;
  }

  function clearAllHeldClasses() {
    const btns = [
      ui.rotCCW,
      ui.rotCW,
      ui.btnAim,
      ui.moveLeft,
      ui.moveUp,
      ui.moveDown,
      ui.moveRight,
      ui.pinBtn,
      ui.crankBtn,
      ...ui.mirrorTabs,
    ];
    for (let i = 0; i < btns.length; i++) {
      if (btns[i] && btns[i].classList) btns[i].classList.remove('is-held');
    }
  }

  function clearHeldInputs() {
    heldInputs.keys.clear();
    heldInputs.pointerDown = false;
    heldInputs.activePointerId = null;
    state.draggingMirror = null;
    state.dragChanged = false;
    if (state.crankHub) state.crankHub.hovered = false;
    if (state.gravityDial) state.gravityDial.hovered = false;
    clearAllHeldClasses();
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
    getState: () => ({
      mode: state.mode,
      tutorialActive: state.tutorial.active,
      hintVisible: state.tutorial.hintVisible,
      hazardsActive: state.tutorial.hazardsActive,
      interactedM1: state.tutorial.interactedM1,
      gravityIdx: state.gravityIdx,
      gravityShifts: state.gravityShifts,
      actionCount: state.actionCount,
      windKind: state.windKind,
      stability: Math.round(state.stability),
      momentum: Math.round(state.momentum),
      litCollectors: state.collectors.filter((c) => c.active && c.lit).map((c) => c.label),
      activeCollectors: state.collectors.filter((c) => c.active).map((c) => c.label),
    }),
    getObjects: () => ({
      mirrors: state.mirrors.map((m) => ({
        id: m.label,
        position: cloneVal(m.position),
        shape: cloneVal(m.shape),
        state: m.state,
        angle: Number(m.targetAngle.toFixed(6)),
        pinned: m.pinned,
        resetValue: cloneVal(m.resetValue),
      })),
      collectors: state.collectors.map((c) => ({
        id: c.label,
        position: cloneVal(c.position),
        shape: cloneVal(c.shape),
        state: c.state,
        active: c.active,
        charge: Math.round(c.charge),
        resetValue: cloneVal(c.resetValue),
      })),
      crankHub: state.crankHub
        ? {
            id: state.crankHub.id,
            position: cloneVal(state.crankHub.position),
            shape: cloneVal(state.crankHub.shape),
            state: state.crankHub.state,
            momentum: Math.round(state.momentum),
            flywheelAngle: Number(state.flywheelAngle.toFixed(4)),
            resetValue: cloneVal(state.crankHub.resetValue),
          }
        : null,
      gravityDial: state.gravityDial
        ? {
            id: state.gravityDial.id,
            position: cloneVal(state.gravityDial.position),
            shape: cloneVal(state.gravityDial.shape),
            state: state.gravityDial.state,
            gravityIdx: state.gravityIdx,
            actionCount: state.actionCount,
            pinOrder: [...state.pinOrder],
            resetValue: cloneVal(state.gravityDial.resetValue),
          }
        : null,
      sockets: state.sockets.map((s) => ({
        id: s.id,
        position: cloneVal(s.position),
        shape: cloneVal(s.shape),
        state: s.state,
        resetValue: cloneVal(s.resetValue),
      })),
    }),
    getInputState: () => ({
      heldKeys: Array.from(heldInputs.keys),
      pointerDown: heldInputs.pointerDown,
      draggingMirror: state.draggingMirror,
      lastAction: heldInputs.lastAction,
      lastInputSource: heldInputs.lastInputSource,
      bindings: cloneVal(INPUT_BINDINGS),
    }),
  };

  function syncObjectStates() {
    // Update Mirror Mounts (position, state: 'idle' | 'selected' | 'completed')
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      m.position.gx = m.gx;
      m.position.gy = m.gy;
      m.position.x = m.x;
      m.position.y = m.y;
      if (m.deliveringLight) {
        m.state = 'completed';
      } else if (i === state.selectedMirror && state.mode === 'playing') {
        m.state = 'selected';
      } else {
        m.state = 'idle';
      }
    }

    // Update Moving Collectors (position, state: 'idle' | 'selected' | 'completed')
    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      c.position.angle = c.angle;
      c.position.x = Number(c.x.toFixed(2));
      c.position.y = Number(c.y.toFixed(2));
      if (!c.active) {
        c.state = 'idle';
      } else if (c.lit || c.charge >= 90) {
        c.state = 'completed';
      } else if (state.tutorial.active && c.id === 0) {
        c.state = 'selected';
      } else {
        c.state = 'idle';
      }
    }

    // Update Momentum Crank Flywheel
    if (state.crankHub) {
      if (state.crankHub.hovered || state.crankHub.pulseFlash > 0.1) {
        state.crankHub.state = 'selected';
      } else if (state.momentum >= 80 && state.stallTimer <= 0) {
        state.crankHub.state = 'completed';
      } else {
        state.crankHub.state = 'idle';
      }
    }

    // Update Gravity Lock / Brake Dial
    if (state.gravityDial) {
      if (state.pinOrder.length >= MAX_PINS) {
        state.gravityDial.state = 'completed';
      } else if (state.gravityDial.hovered || state.pinOrder.length > 0) {
        state.gravityDial.state = 'selected';
      } else {
        state.gravityDial.state = 'idle';
      }
    }

    // Update 21 Lattice Track Sockets
    const sel = state.mode === 'playing' ? state.mirrors[state.selectedMirror] : null;
    for (let i = 0; i < state.sockets.length; i++) {
      const s = state.sockets[i];
      const occ = mirrorAt(s.gx, s.gy);
      if (occ && occ.state === 'completed') {
        s.state = 'completed';
      } else if (
        sel &&
        !sel.pinned &&
        Math.abs(s.gx - sel.gx) + Math.abs(s.gy - sel.gy) === 1 &&
        !occ
      ) {
        s.state = 'selected';
      } else {
        s.state = 'idle';
      }
    }
  }

  function resetRun(toMode = 'playing') {
    state.mode = toMode;
    state.elapsed = 0;
    state.dayProgress = OPENING_ARRANGEMENT.dayProgress;
    state.score = OPENING_ARRANGEMENT.score;
    state.stability = OPENING_ARRANGEMENT.stability;
    state.momentum = OPENING_ARRANGEMENT.crankHub.momentum;
    state.flywheelAngle = OPENING_ARRANGEMENT.crankHub.flywheelAngle;
    state.flywheelVel = OPENING_ARRANGEMENT.crankHub.flywheelVel;
    state.crankDrivePhase = 0;
    state.crankCooldown = 0;
    state.wind = OPENING_ARRANGEMENT.wind;
    state.windKind = 'steady';
    state.stallTimer = 0;
    state.stallsCount = 0;
    state.gravityIdx = OPENING_ARRANGEMENT.gravityDial.gravityIdx;
    state.gravityDisplayAngle = OPENING_ARRANGEMENT.gravityDial.gravityDisplayAngle;
    state.actionCount = OPENING_ARRANGEMENT.gravityDial.actionCount;
    state.gravityShifts = 0;
    state.maxChain = 1;
    state.currentChain = 0;
    state.litSeconds = 0;
    state.totalCollectorSeconds = 0;
    state.selectedMirror = OPENING_ARRANGEMENT.selectedMirror;
    state.pinOrder = [];
    state.screenShake = 0;
    state.shiftFlash = 0;
    state.sparks = [];
    const skipTutorial = toMode === 'playing' && state.selectedLevel === 2;
    state.tutorial = {
      active: !skipTutorial,
      interactedM1: skipTutorial,
      hintVisible: !skipTutorial,
      hazardsActive: skipTutorial,
      litHold: 0,
      completedAt: skipTutorial ? 0 : null,
    };
    state.mirrors = createInitialMirrors();
    state.collectors = createInitialCollectors();
    if (skipTutorial) state.collectors[0].swingAmp = 0.42;
    state.sockets = createInitialSockets();
    state.crankHub = createInitialCrankHub();
    state.gravityDial = createInitialGravityDial();
    updateCollectors(0);
    computeOptics();
    syncObjectStates();
    syncHUD(true);

    if (ui.pauseOverlay) ui.pauseOverlay.classList.add('hidden');
    if (ui.instructionsOverlay) ui.instructionsOverlay.classList.add('hidden');

    if (toMode === 'playing') {
      ui.startOverlay.classList.add('hidden');
      ui.endOverlay.classList.add('hidden');
      if (ui.instructionsCopy) {
        ui.instructionsCopy.innerHTML =
          '<strong>BINDINGS:</strong> <kbd>1–4</kbd>/Click mount · <kbd>A</kbd>/<kbd>D</kbd> or ↺/↻ aim ±15° · <kbd>T</kbd>/Click A–C bisect aim · <kbd>W/S/J/L</kbd>/Node slide · <kbd>Space</kbd>/Dial pin · <kbd>C</kbd>/Wheel crank';
      }
      showToast(
        skipTutorial ? 'LEVEL 2 — FULL SOLAR CYCLE LIVE' : 'TUTORIAL — PRESS [T] OR ROTATE M1 [D] TO LIGHT A',
        'good',
        2.6
      );
    } else if (toMode === 'title') {
      ui.startOverlay.classList.remove('hidden');
      ui.endOverlay.classList.add('hidden');
    }
  }

  function completeTutorial() {
    if (!state.tutorial.active) return;
    state.tutorial.active = false;
    state.tutorial.hintVisible = false;
    state.tutorial.hazardsActive = true;
    state.tutorial.completedAt = state.elapsed;
    state.score += 120;
    state.collectors[0].swingAmp = 0.42; // Collectors widen orbit for full day challenge
    sound.playChime(784);
    const m1 = state.mirrors[0];
    if (m1) spawnSparks(m1.x, m1.y, '#ffe978', 16, 90);
    const ca = state.collectors[0];
    if (ca && ca.active) spawnSparks(ca.x, ca.y, '#57e3d4', 16, 90);
    if (ui.instructionsCopy) {
      ui.instructionsCopy.innerHTML =
        '<strong>LIVE:</strong> <kbd>A</kbd>/<kbd>D</kbd> or ↺/↻ ±15° · <kbd>T</kbd>/Click A–C bisect aim · <kbd>W/S/J/L</kbd>/Node slide · <kbd>Space</kbd>/Dial pin · <kbd>C</kbd>/Wheel crank · Gravity 90° CW every 5th action';
    }
    showToast('ALIGNED! HAZARDS LIVE — GRAVITY SHIFTS & GUST LULLS ACTIVE', 'good', 3.0);
    syncHUD(true);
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
    if (state.mode === 'title' || state.tutorial.active) {
      return -Math.PI * 0.75;
    }
    return lerp(-Math.PI * 0.75, -Math.PI * 0.16, state.dayProgress);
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
    const chainMirrors = [];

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
          for (let cm = 0; cm < chainMirrors.length; cm++) {
            chainMirrors[cm].deliveringLight = true;
          }
        }
        break;
      }

      if (bestKind === 'mirror') {
        bounces++;
        if (!isPreview) {
          bestObj.hitFlash = Math.min(1, bestObj.hitFlash + 0.35);
          bestObj.bounceGlow = 1;
          chainMirrors.push(bestObj);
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
      state.mirrors[i].deliveringLight = false;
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

  function collectorCollisionAt(wx, wy) {
    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      if (!c.active) continue;
      if (Math.hypot(wx - c.x, wy - c.y) < MIRROR_HALF_LEN + COLLECTOR_RADIUS - 4) {
        return c;
      }
    }
    return null;
  }

  function canOccupyNode(gx, gy, ignoreId = -1) {
    if (!hasNode(gx, gy)) return { ok: false, reason: 'RAIL STOP REACHED' };
    if (isObstacleNode(gx, gy)) return { ok: false, reason: 'BLOCKED BY MECHANICAL PYLON' };
    if (mirrorAt(gx, gy, ignoreId)) return { ok: false, reason: 'CARRIAGE BLOCKED BY MOUNT' };
    const pos = nodeToWorld(gx, gy);
    if (collectorCollisionAt(pos.x, pos.y)) {
      return { ok: false, reason: 'BLOCKED BY MOVING COLLECTOR' };
    }
    return { ok: true, reason: '' };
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
      if (canOccupyNode(nx, ny, m.id).ok) {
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

    // Keep later hazards (gust lull stalls & 90° gravity shifts) inactive during controlled tutorial
    if (!state.tutorial.hazardsActive) {
      state.momentum = clamp(state.momentum, 72, 100);
      syncHUD(true);
      return;
    }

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

    if (m.id === 0) state.tutorial.interactedM1 = true;

    const factor = state.stallTimer > 0 ? 0.5 : 1;
    const delta = ANGLE_STEP * deltaSteps * factor;
    m.targetAngle = normalizeAngle(m.targetAngle + delta);
    m.recoil = 0.6;
    state.flywheelVel += deltaSteps * 0.9;

    // Coupling stays gentle/disabled on M2-M4 while learning first alignment
    if (state.tutorial.hazardsActive) {
      const partnerIdx = (m.id + 1) % state.mirrors.length;
      const partner = state.mirrors[partnerIdx];
      if (partner && !partner.pinned && state.stallTimer <= 0 && Math.abs(deltaSteps) === 1) {
        partner.targetAngle = normalizeAngle(partner.targetAngle + delta * 0.25 * m.gearCoupled);
      }
    }

    sound.playTick(deltaSteps > 0 ? 540 : 480);
    spawnSparks(m.x, m.y, '#ffe88a', 5, 42);
    computeOptics();
    syncObjectStates();
    registerAction(2.0, 5.8, 4.2);
  }

  function setSelectedAngle(rad, skipAction = false) {
    if (state.mode !== 'playing') return false;
    const m = state.mirrors[state.selectedMirror];
    if (!m) return false;
    const snapped = Math.round(rad / ANGLE_STEP) * ANGLE_STEP;
    if (Math.abs(angleDiff(m.targetAngle, snapped)) < 0.05) return false;
    if (m.id === 0) state.tutorial.interactedM1 = true;
    m.targetAngle = normalizeAngle(snapped);
    m.recoil = 0.4;
    sound.playTick(510, 0.032);
    computeOptics();
    syncObjectStates();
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
    const check = canOccupyNode(nx, ny, m.id);
    if (!check.ok) {
      showToast(check.reason, '', 1.1);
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
    if (state.crankCooldown > 0) {
      showToast('CRANK RATCHET RECOVERING', '', 0.9);
      return;
    }
    state.crankCooldown = 0.35;
    const boost = state.windKind === 'gust' ? 32 : state.windKind === 'lull' ? 20 : 26;
    state.momentum = clamp(state.momentum + boost, 0, 100);
    state.stallTimer = 0;
    state.flywheelVel = Math.min(state.flywheelVel + 4.5, 9.5);
    if (state.crankHub) state.crankHub.pulseFlash = 1;
    state.screenShake = Math.max(state.screenShake, 2.5);
    sound.playCrank();
    spawnSparks(0, 0, '#6ec3db', 12, 80);
    showToast(`FLYWHEEL CRANKED +${Math.round(boost)}%`, 'good', 1.3);

    if (state.tutorial.hazardsActive) {
      state.actionCount += 1;
      if (state.actionCount >= ACTIONS_PER_GRAVITY) {
        state.actionCount = 0;
        applyGravityShift();
      }
    }
    syncHUD(true);
  }

  function selectMirror(idx) {
    if (idx < 0 || idx >= state.mirrors.length) return;
    state.selectedMirror = idx;
    sound.playTick(610, 0.025);
    syncObjectStates();
    syncHUD(true);
  }

  function pickTargetCollector(collectorId = null) {
    if (collectorId !== null && collectorId !== undefined) {
      const explicit = state.collectors.find((c) => c.id === collectorId && c.active);
      if (explicit) return explicit;
    }
    if (state.tutorial.active && state.collectors[0] && state.collectors[0].active) {
      return state.collectors[0];
    }
    const sel = state.mirrors[state.selectedMirror];
    const active = state.collectors.filter((c) => c.active);
    if (!active.length) return null;
    const unlit = active.filter((c) => !c.lit);
    const pool = unlit.length ? unlit : active;
    if (!sel) return pool[0];
    let best = pool[0];
    let bestD = Infinity;
    for (let i = 0; i < pool.length; i++) {
      const d = Math.hypot(pool[i].x - sel.x, pool[i].y - sel.y);
      if (d < bestD) {
        bestD = d;
        best = pool[i];
      }
    }
    return best;
  }

  function computeBisectorMirrorAngle(mirror, collector) {
    const sunAngle = getSunAngle();
    // Incoming light direction from Sun toward mirror
    const dInX = -Math.cos(sunAngle);
    const dInY = -Math.sin(sunAngle);
    // Desired outgoing reflected direction from mirror to travelling collector
    const ox = collector.x - mirror.x;
    const oy = collector.y - mirror.y;
    const oLen = Math.hypot(ox, oy) || 1;
    const dOutX = ox / oLen;
    const dOutY = oy / oLen;
    // Mirror normal bisects -dIn and dOut => n = normalize(dOut - dIn)
    const nx = dOutX - dInX;
    const ny = dOutY - dInY;
    const nLen = Math.hypot(nx, ny);
    if (nLen < 1e-4) return mirror.targetAngle;
    // Mirror tangent is perpendicular to normal: (-ny, nx)
    return normalizeAngle(Math.atan2(nx, -ny));
  }

  function aimMirrorBetweenSunAndCollector(collectorId = null) {
    if (state.mode !== 'playing') return;
    const m = state.mirrors[state.selectedMirror];
    const target = pickTargetCollector(collectorId);
    if (!m || !target) return;

    if (m.id === 0) state.tutorial.interactedM1 = true;

    const exactAngle = computeBisectorMirrorAngle(m, target);
    m.targetAngle = exactAngle;
    m.recoil = 0.7;
    state.flywheelVel += 1.4;
    sound.playChime(698);
    spawnSparks(m.x, m.y, '#ffe978', 8, 56);
    showToast(`AIM ${m.label} → ${target.label} (${degLabel(exactAngle)})`, 'good', 1.3);
    registerAction(2.2, 6.0, 4.5);
  }

  // Single unified dispatcher ensuring 1 keyboard press === 1 equivalent pointer action.
  function dispatchAction(actionId, payload = {}, source = 'keyboard') {
    heldInputs.lastAction = actionId;
    heldInputs.lastInputSource = source;

    switch (actionId) {
      case 'SELECT_MIRROR':
        selectMirror(payload.index);
        break;
      case 'AIM_CCW':
        rotateSelected(-1);
        break;
      case 'AIM_CW':
        rotateSelected(1);
        break;
      case 'AIM_AUTO':
        aimMirrorBetweenSunAndCollector(
          payload.collectorId !== undefined ? payload.collectorId : null
        );
        break;
      case 'SLIDE_N':
        slideSelected(0, -1);
        break;
      case 'SLIDE_S':
        slideSelected(0, 1);
        break;
      case 'SLIDE_W':
        slideSelected(-1, 0);
        break;
      case 'SLIDE_E':
        slideSelected(1, 0);
        break;
      case 'TOGGLE_PIN':
        togglePinSelected();
        break;
      case 'CRANK_PULSE':
        crankMomentum();
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Simulation Update
  // ---------------------------------------------------------------------------
  function updateCollectors(dt) {
    const t = state.mode === 'title' ? state.idleTime : state.crankDrivePhase;
    let activeCount = 0;
    let litCount = 0;

    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      if (!c.active && state.tutorial.hazardsActive && state.dayProgress >= c.unlockAt && state.mode === 'playing') {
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
        if (state.tutorial.hazardsActive) {
          state.totalCollectorSeconds += dt;
        }
        if (c.lit) {
          litCount++;
          if (state.tutorial.hazardsActive) state.litSeconds += dt;
          if (!c.wasLit) {
            sound.playChime(587 + i * 110);
            spawnSparks(c.x, c.y, '#ffe285', 8, 56);
          }
          const chainMult = Math.max(1, state.currentChain);
          c.charge = clamp(c.charge + dt * 26, 0, 100);
          state.score += dt * 16 * chainMult;
          c.glow = Math.min(1, c.glow + dt * 5);
        } else {
          const drainRate = !state.tutorial.hazardsActive ? 2.5 : state.stallTimer > 0 ? 18 : 11.5;
          c.charge = clamp(c.charge - dt * drainRate, state.tutorial.hazardsActive ? 0 : 50, 100);
          c.glow = Math.max(0, c.glow - dt * 3);
        }
        c.wasLit = c.lit;
      } else {
        c.glow = c.lit ? Math.min(1, c.glow + dt * 4) : Math.max(0, c.glow - dt * 2);
      }
    }

    if (state.mode === 'playing' && activeCount > 0) {
      if (!state.tutorial.hazardsActive) {
        // Tutorial room protects stability cleanly while learning first alignment
        state.stability = clamp(state.stability + (litCount > 0 ? dt * 6 : -dt * 1.2), 82, 100);
        // Check first-interaction success: player adjusted M1 AND illuminated any collector
        if (state.tutorial.interactedM1 && litCount > 0) {
          state.tutorial.litHold += dt;
          if (state.tutorial.litHold >= 0.18) {
            completeTutorial();
          }
        } else {
          state.tutorial.litHold = Math.max(0, state.tutorial.litHold - dt * 0.5);
        }
      } else {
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

    // Wind stays calm & steady during title and controlled tutorial room
    if (state.mode === 'playing' && state.tutorial.hazardsActive) {
      const hazardTime = Math.max(0, state.elapsed - (state.tutorial.completedAt || 0));
      state.wind = sampleWind(hazardTime);
      state.windKind = windState(state.wind);
    } else {
      state.wind = 0.56 + Math.sin(state.idleTime * 0.5) * 0.08;
      state.windKind = 'steady';
    }

    if (state.mode === 'playing') {
      state.elapsed += dt;
      state.crankCooldown = Math.max(0, state.crankCooldown - dt);
      if (state.tutorial.hazardsActive) {
        const activeDayTime = Math.max(0, state.elapsed - (state.tutorial.completedAt || 0));
        state.dayProgress = clamp(activeDayTime / DAY_DURATION, 0, 1);

        if (state.stallTimer > 0) {
          state.stallTimer = Math.max(0, state.stallTimer - dt);
          if (state.windKind === 'gust') {
            state.stallTimer = Math.max(0, state.stallTimer - dt * 1.8);
          }
        }

        // Mechanical friction / momentum loss + wind drive
        const frictionLoss = -2.4;
        const windDelta =
          (state.windKind === 'gust' ? 11.5 : state.windKind === 'lull' ? -9.2 : 1.4) + frictionLoss;
        state.momentum = clamp(state.momentum + windDelta * dt, 0, 100);

        if (state.momentum <= 0.1 && state.stallTimer <= 0) {
          triggerStall();
        }

        if (state.stability <= 0) {
          finishRun('lost');
        } else if (state.dayProgress >= 1) {
          finishRun('won');
        }
      } else {
        // Controlled tutorial room: gentle steady momentum, no stalling gust lulls
        state.momentum = lerp(state.momentum, 78, Math.min(1, dt * 1.5));
      }
    } else if (state.mode === 'title') {
      state.mirrors[0].targetAngle = normalizeAngle(Math.PI / 6 + Math.sin(state.idleTime * 0.55) * 0.2);
      state.momentum = 68 + Math.sin(state.idleTime * 0.6) * 12;
    }

    const targetVel = state.stallTimer > 0 || state.momentum <= 0.5 ? 0.0 : 0.45 + (state.momentum / 100) * 2.8 + state.wind * 1.6;
    state.flywheelVel = lerp(state.flywheelVel, targetVel, Math.min(1, dt * 3));
    state.flywheelAngle += state.flywheelVel * dt;
    if (state.momentum > 0.5 && state.stallTimer <= 0) {
      state.crankDrivePhase += state.flywheelVel * dt * 0.45;
    }

    if (state.crankHub) {
      state.crankHub.pulseFlash = Math.max(0, state.crankHub.pulseFlash - dt * 2.8);
    }
    updateCollectors(dt);
    computeOptics();
    syncObjectStates();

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
    ui.gravityDir.textContent = state.tutorial.hazardsActive ? `${g.arrow} ${g.name}` : 'LOCKED';

    for (let i = 0; i < ui.pips.length; i++) {
      const pip = ui.pips[i];
      const filled = state.tutorial.hazardsActive && i < state.actionCount;
      pip.classList.toggle('filled', filled);
      pip.classList.toggle(
        'imminent',
        filled && state.tutorial.hazardsActive && state.actionCount === ACTIONS_PER_GRAVITY - 1
      );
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
    // Original 2D Desert Observatory & Kinetic Wind-Sculpture Courtyard Scene.
    // Deliberately kept muted / low-contrast so playable mirrors, rays & collectors pop.
    const p = state.mode === 'title' ? 0.24 : state.tutorial.active ? 0.2 : state.dayProgress;
    let topRgb, midRgb, botRgb;
    if (p < 0.35) {
      const t = p / 0.35;
      topRgb = [lerp(184, 174, t), lerp(196, 202, t), lerp(206, 214, t)];
      midRgb = [lerp(222, 224, t), lerp(212, 218, t), lerp(196, 206, t)];
      botRgb = [lerp(236, 232, t), lerp(218, 220, t), lerp(194, 198, t)];
    } else if (p < 0.72) {
      const t = (p - 0.35) / 0.37;
      topRgb = [lerp(174, 198, t), lerp(202, 196, t), lerp(214, 186, t)];
      midRgb = [lerp(224, 228, t), lerp(218, 208, t), lerp(206, 184, t)];
      botRgb = [lerp(232, 234, t), lerp(220, 212, t), lerp(198, 186, t)];
    } else {
      const t = (p - 0.72) / 0.28;
      topRgb = [lerp(198, 118, t), lerp(196, 128, t), lerp(186, 152, t)];
      midRgb = [lerp(228, 176, t), lerp(208, 158, t), lerp(184, 156, t)];
      botRgb = [lerp(234, 206, t), lerp(212, 172, t), lerp(186, 148, t)];
    }

    const skyGrad = ctx.createLinearGradient(0, 0, 0, 340);
    skyGrad.addColorStop(0, lerpColor(topRgb, 0));
    skyGrad.addColorStop(0.58, lerpColor(midRgb, 0));
    skyGrad.addColorStop(1, lerpColor(botRgb, 0));
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, LOGICAL_W, 345);

    // Subtle soft atmospheric sun-haze bands drifting gently across the sky
    ctx.save();
    const hazeShift = (state.idleTime * 5) % LOGICAL_W;
    ctx.fillStyle = 'rgba(255, 248, 230, 0.2)';
    for (let i = 0; i < 3; i++) {
      const hx = ((hazeShift + i * 320) % (LOGICAL_W + 260)) - 130;
      const hy = 72 + i * 44;
      ctx.beginPath();
      ctx.ellipse(hx, hy, 120 + i * 25, 16, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Distant celestial drafting meridian etched faintly into sky
    ctx.save();
    ctx.strokeStyle = 'rgba(116, 98, 72, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(ARENA_CX, ARENA_CY, 286, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ARENA_CX, ARENA_CY, 355, Math.PI * 1.05, Math.PI * 1.95);
    ctx.stroke();
    ctx.restore();

    // Far desert mesa silhouettes (low contrast atmospheric layer)
    ctx.fillStyle = 'rgba(164, 146, 122, 0.34)';
    ctx.beginPath();
    ctx.moveTo(0, 318);
    ctx.lineTo(0, 248);
    ctx.lineTo(74, 246);
    ctx.lineTo(118, 274);
    ctx.lineTo(205, 274);
    ctx.lineTo(246, 236);
    ctx.lineTo(318, 236);
    ctx.lineTo(366, 282);
    ctx.lineTo(618, 282);
    ctx.lineTo(662, 232);
    ctx.lineTo(742, 232);
    ctx.lineTo(790, 268);
    ctx.lineTo(872, 250);
    ctx.lineTo(960, 252);
    ctx.lineTo(960, 318);
    ctx.closePath();
    ctx.fill();

    // Closer warm sandstone terrace ridge
    ctx.fillStyle = 'rgba(148, 128, 102, 0.38)';
    ctx.beginPath();
    ctx.moveTo(0, 342);
    ctx.lineTo(0, 290);
    ctx.quadraticCurveTo(140, 272, 250, 304);
    ctx.lineTo(710, 304);
    ctx.quadraticCurveTo(828, 270, 960, 294);
    ctx.lineTo(960, 342);
    ctx.closePath();
    ctx.fill();

    // Flanking midground distant kinetic wind-sculpture towers (muted silhouettes)
    const drawDistantTower = (tx, ty, towerH, spinDir) => {
      ctx.save();
      ctx.translate(tx, ty);
      ctx.strokeStyle = 'rgba(110, 94, 72, 0.34)';
      ctx.fillStyle = 'rgba(130, 114, 92, 0.22)';
      ctx.lineWidth = 2;
      // Arched masonry pier
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(-9, -towerH);
      ctx.lineTo(9, -towerH);
      ctx.lineTo(14, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Gently turning ambient pinwheel sails (muted so they don't distract from the main flywheel)
      ctx.translate(0, -towerH - 2);
      ctx.rotate(state.flywheelAngle * 0.25 * spinDir);
      ctx.strokeStyle = 'rgba(110, 94, 72, 0.28)';
      ctx.lineWidth = 1.6;
      for (let k = 0; k < 5; k++) {
        const ka = (k / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ka) * 28, Math.sin(ka) * 28);
        ctx.stroke();
        ctx.fillStyle = 'rgba(244, 236, 218, 0.26)';
        ctx.beginPath();
        ctx.ellipse(
          Math.cos(ka + 0.14) * 20,
          Math.sin(ka + 0.14) * 20,
          9,
          3.4,
          ka,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    };
    drawDistantTower(236, 312, 74, 1);
    drawDistantTower(724, 312, 74, -1);

    // Warm travertine courtyard ground floor (y = 326..540)
    const floorGrad = ctx.createLinearGradient(0, 326, 0, LOGICAL_H);
    floorGrad.addColorStop(0, '#cfc2aa');
    floorGrad.addColorStop(0.55, '#c2b399');
    floorGrad.addColorStop(1, '#ab9b80');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, 326, LOGICAL_W, LOGICAL_H - 326);

    // Parapet stone curb separating sky/mesas from courtyard
    ctx.fillStyle = 'rgba(122, 104, 78, 0.45)';
    ctx.fillRect(0, 322, LOGICAL_W, 7);
    ctx.fillStyle = 'rgba(255, 248, 232, 0.24)';
    ctx.fillRect(0, 322, LOGICAL_W, 1.5);

    // Subtle concentric travertine paving joints radiating from the heliostat pit
    ctx.save();
    ctx.strokeStyle = 'rgba(92, 76, 54, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(ARENA_CX, 398, 290, 96, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(ARENA_CX, 412, 410, 148, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Mechanical gantry platforms & riveted iron-brass piers anchoring the heliostat sculpture
    const drawPlatform = (px, py, pw, ph) => {
      ctx.fillStyle = 'rgba(42, 48, 52, 0.28)';
      ctx.fillRect(px + 3, py + 4, pw, ph);
      ctx.fillStyle = '#3a4246';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#c4923e';
      ctx.fillRect(px, py, pw, 3);
      ctx.strokeStyle = 'rgba(24, 28, 30, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(px, py, pw, ph);
      // Rivets along platform deck
      ctx.fillStyle = '#e5c174';
      for (let rx = px + 8; rx < px + pw - 4; rx += 14) {
        ctx.beginPath();
        ctx.arc(rx, py + 7, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      // Cross-bracing struts
      ctx.strokeStyle = 'rgba(22, 26, 28, 0.45)';
      ctx.beginPath();
      ctx.moveTo(px + 4, py + ph);
      ctx.lineTo(px + pw - 4, py + 10);
      ctx.moveTo(px + pw - 4, py + ph);
      ctx.lineTo(px + 4, py + 10);
      ctx.stroke();
    };
    drawPlatform(214, 344, 68, 26);
    drawPlatform(678, 344, 68, 26);
    ctx.restore();

    // Soft ambient wind ribbon streamlines (subtle in background)
    const isLull = state.windKind === 'lull';
    const isGust = state.windKind === 'gust';
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < state.windParticles.length; i++) {
      const wp = state.windParticles[i];
      const wx = wp.x * LOGICAL_W;
      const wy = wp.y * LOGICAL_H;
      const wl = wp.len * (0.45 + state.wind * 1.05);
      const a = wp.alpha * (isLull ? 0.28 : isGust ? 1.15 : 0.62);
      ctx.strokeStyle = isGust
        ? `rgba(38, 152, 168, ${a})`
        : isLull
          ? `rgba(120, 104, 84, ${a * 0.65})`
          : `rgba(104, 134, 142, ${a})`;
      ctx.lineWidth = isGust ? 1.9 : 1.1;
      ctx.beginPath();
      ctx.moveTo(wx - wl, wy);
      ctx.quadraticCurveTo(wx - wl * 0.45, wy + Math.sin(state.idleTime * 2 + i) * 3.5, wx, wy);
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

    // Playfield bounds & state legend plaque
    drawPlaque(22, 386, 182, 128, 'BOUNDS & STATE KEY');
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#4e5a61';
    ctx.fillText('LOGICAL', 34, 422);
    ctx.fillText('DISPLAY', 34, 440);
    ctx.fillText('POINTER', 34, 458);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e2529';
    ctx.fillText(`${LOGICAL_W}×${LOGICAL_H}`, 192, 422);
    ctx.fillText(`${state.layout.cssW}×${state.layout.cssH}`, 192, 440);
    ctx.fillStyle = state.pointer.active ? '#1c6d66' : '#6c7478';
    ctx.fillText(
      state.pointer.active ? `${Math.round(state.pointer.lx)},${Math.round(state.pointer.ly)}` : '—',
      192,
      458
    );

    // Visual key showing distinct idle / selected / completed object states
    ctx.strokeStyle = 'rgba(122, 94, 54, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(32, 470);
    ctx.lineTo(194, 470);
    ctx.stroke();

    const keyItems = [
      { x: 42, fill: '#6c7478', stroke: '#3a3022', text: 'IDLE' },
      { x: 96, fill: '#19c2b2', stroke: '#0f6e66', text: 'SEL' },
      { x: 148, fill: '#f5be3b', stroke: '#8f5d0a', text: 'DONE' },
    ];
    ctx.font = '700 8px Consolas, monospace';
    ctx.textAlign = 'left';
    for (let k = 0; k < keyItems.length; k++) {
      const it = keyItems[k];
      ctx.beginPath();
      ctx.arc(it.x, 491, 5, 0, Math.PI * 2);
      ctx.fillStyle = it.fill;
      ctx.fill();
      ctx.strokeStyle = it.stroke;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#2d3538';
      ctx.fillText(it.text, it.x + 8, 494);
    }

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
    const baseT = Math.max(0, state.elapsed - (state.tutorial.completedAt || 0));
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const f = i / 48;
      const val = state.tutorial.hazardsActive
        ? sampleWind(baseT + f * horizon)
        : 0.56 + Math.sin(state.idleTime * 0.6 + f * 3.2) * 0.06;
      const sx = fx + f * fw;
      const sy = fy + fh * (1 - val);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = !state.tutorial.hazardsActive
      ? '#2e8d84'
      : state.windKind === 'lull'
        ? '#c64b3a'
        : state.windKind === 'gust'
          ? '#2694a4'
          : '#3d798c';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Now cursor
    ctx.fillStyle = '#c4923e';
    ctx.fillRect(fx, fy, 3, fh);

    // Status pill under chart
    const wTag = !state.tutorial.hazardsActive
      ? 'LULLS INACTIVE · TUTORIAL'
      : state.stallTimer > 0
        ? 'STALLED! CRANK [C]'
        : state.windKind === 'lull'
          ? 'GUST LULL — COAST'
          : state.windKind === 'gust'
            ? 'GUST SURGE (+MOM)'
            : 'STEADY BREEZE';
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = !state.tutorial.hazardsActive
      ? '#1f7a72'
      : state.stallTimer > 0 || state.windKind === 'lull'
        ? '#b83b2d'
        : state.windKind === 'gust'
          ? '#1a7d8a'
          : '#3d5863';
    ctx.fillText(wTag, 847, 170);
    ctx.fillStyle = '#4e5a61';
    ctx.fillText(`FLYWHEEL ${Math.round(state.momentum)}%`, 847, 188);

    // Gravity Cycle Dial plaque (clickable GRAV_CLAMP object with idle / selected / completed states)
    drawPlaque(756, 222, 182, 170, 'GRAVITY CYCLE (90° CW)');
    const gcx = 847;
    const gcy = 302;
    const dialState = state.gravityDial ? state.gravityDial.state : 'idle';
    if (dialState === 'selected') {
      ctx.beginPath();
      ctx.arc(gcx, gcy, 50, 0, Math.PI * 2);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(25, 194, 178, 0.88)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (dialState === 'completed') {
      ctx.beginPath();
      ctx.arc(gcx, gcy, 50, 0, Math.PI * 2);
      ctx.strokeStyle = '#d49522';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(gcx, gcy, 44, 0, Math.PI * 2);
    ctx.fillStyle =
      dialState === 'completed'
        ? 'rgba(245, 190, 59, 0.14)'
        : dialState === 'selected'
          ? 'rgba(25, 194, 178, 0.12)'
          : 'transparent';
    ctx.fill();
    ctx.strokeStyle =
      dialState === 'completed'
        ? '#b87612'
        : dialState === 'selected'
          ? '#1a8b80'
          : 'rgba(122, 87, 34, 0.35)';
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
    ctx.fillStyle = !state.tutorial.hazardsActive
      ? '#1f7a72'
      : state.actionCount === ACTIONS_PER_GRAVITY - 1
        ? '#b83b2d'
        : '#4e5a61';
    ctx.fillText(
      state.tutorial.hazardsActive
        ? `ACTIONS: ${state.actionCount}/${ACTIONS_PER_GRAVITY}  NEXT → ${GRAVITY_DIRS[(state.gravityIdx + 1) % 4].name}`
        : 'INACTIVE · TUTORIAL ROOM',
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
    // Low-contrast muted parchment cards keeping visual focus locked on the central sculpture
    ctx.fillStyle = 'rgba(240, 233, 218, 0.78)';
    ctx.strokeStyle = 'rgba(122, 94, 54, 0.28)';
    ctx.lineWidth = 1.1;
    roundRect(x, y, w, h, 9);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(122, 94, 54, 0.08)';
    roundRect(x + 1, y + 1, w - 2, 22, 8);
    ctx.fill();

    ctx.font = '700 9px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#624b29';
    ctx.fillText(title, x + 11, y + 15);
  }

  function drawHeliostatBase() {
    ctx.save();
    // Deep recessed courtyard masonry curb shadow (figure-ground contrast separation)
    ctx.beginPath();
    ctx.arc(4, 10, ARENA_RADIUS + 24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(18, 22, 24, 0.34)';
    ctx.fill();

    // Dark obsidian-slate contrast ring framing usable objects inside
    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS + 21, 0, Math.PI * 2);
    ctx.fillStyle = '#1f282c';
    ctx.fill();
    ctx.strokeStyle = '#c4923e';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Bright playable turntable stage contrasting strongly against the muted desert background
    const ringGrad = ctx.createRadialGradient(-40, -52, 22, 0, 0, ARENA_RADIUS + 14);
    ringGrad.addColorStop(0, '#fcf8ee');
    ringGrad.addColorStop(0.75, '#efe5d0');
    ringGrad.addColorStop(1, '#d8c9a8');
    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS + 13, 0, Math.PI * 2);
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

    // Wind flywheel (interactive CRANK_HUB with distinct idle / selected / completed states)
    const hubState = state.crankHub ? state.crankHub.state : 'idle';
    if (hubState === 'completed') {
      ctx.beginPath();
      ctx.arc(0, 0, 44, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 190, 59, 0.12)';
      ctx.fill();
      ctx.strokeStyle = '#d49522';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else if (hubState === 'selected') {
      ctx.beginPath();
      ctx.arc(0, 0, 44, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(25, 194, 178, 0.14)';
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#19c2b2';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.save();
    ctx.rotate(state.flywheelAngle);
    const rFly = 34;
    ctx.beginPath();
    ctx.arc(0, 0, rFly, 0, Math.PI * 2);
    ctx.strokeStyle =
      state.stallTimer > 0
        ? 'rgba(198, 75, 58, 0.7)'
        : hubState === 'completed'
          ? 'rgba(212, 149, 34, 0.75)'
          : hubState === 'selected'
            ? '#19c2b2'
            : 'rgba(46, 141, 132, 0.42)';
    ctx.lineWidth = hubState === 'idle' ? 2.4 : 3.2;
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
      ctx.strokeStyle =
        state.stallTimer > 0
          ? 'rgba(198, 75, 58, 0.52)'
          : hubState === 'completed'
            ? 'rgba(212, 149, 34, 0.55)'
            : hubState === 'selected'
              ? 'rgba(25, 194, 178, 0.78)'
              : 'rgba(60, 123, 150, 0.4)';
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }
    ctx.restore();

    // Central clickable hub jewel + reciprocating crank-arm pin
    const crankPinX = Math.cos(state.flywheelAngle) * 18;
    const crankPinY = Math.sin(state.flywheelAngle) * 18;
    ctx.strokeStyle = '#c4923e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(crankPinX, crankPinY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(crankPinX, crankPinY, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = '#f5be3b';
    ctx.fill();
    ctx.strokeStyle = '#151f24';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fillStyle =
      hubState === 'completed' ? '#f5be3b' : hubState === 'selected' ? '#19c2b2' : '#2a363c';
    ctx.fill();
    ctx.strokeStyle = hubState === 'idle' ? '#9c7739' : '#151f24';
    ctx.lineWidth = 1.6;
    ctx.stroke();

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

    // Split mechanical lane dividers
    ctx.save();
    ctx.strokeStyle = 'rgba(122, 87, 34, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(-GRID_SPACING * 2.1, -GRID_SPACING * 0.5);
    ctx.lineTo(GRID_SPACING * 2.1, -GRID_SPACING * 0.5);
    ctx.moveTo(-GRID_SPACING * 2.1, GRID_SPACING * 0.5);
    ctx.lineTo(GRID_SPACING * 2.1, GRID_SPACING * 0.5);
    ctx.stroke();
    ctx.restore();

    // Mechanical pylon obstacles with rotating mini-gears
    for (let i = 0; i < OBSTACLE_NODES.length; i++) {
      const ob = OBSTACLE_NODES[i];
      const op = nodeToWorld(ob.gx, ob.gy);
      ctx.save();
      ctx.translate(op.x, op.y);
      ctx.rotate(state.flywheelAngle * (i === 0 ? 0.8 : -0.8));
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#2c353a';
      ctx.fill();
      ctx.strokeStyle = '#c4923e';
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let t = 0; t < 6; t++) {
        const ta = (t / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ta) * 5, Math.sin(ta) * 5);
        ctx.lineTo(Math.cos(ta) * 12, Math.sin(ta) * 12);
        ctx.strokeStyle = '#e5c174';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Lattice sockets with distinct idle / selected / completed states
    for (let i = 0; i < state.sockets.length; i++) {
      const s = state.sockets[i];
      const p = s.position;
      if (s.state === 'completed') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 190, 59, 0.34)';
        ctx.fill();
        ctx.strokeStyle = '#c48314';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else if (s.state === 'selected') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6.4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(25, 194, 178, 0.28)';
        ctx.fill();
        ctx.strokeStyle = '#0f8c80';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        // Tiny '+' slide affordance crosshair
        ctx.beginPath();
        ctx.moveTo(p.x - 3, p.y);
        ctx.lineTo(p.x + 3, p.y);
        ctx.moveTo(p.x, p.y - 3);
        ctx.lineTo(p.x, p.y + 3);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = '#e7dac0';
        ctx.fill();
        ctx.strokeStyle = 'rgba(122, 87, 34, 0.45)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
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
      const isCompleted = c.state === 'completed';
      const isSelected = c.state === 'selected';

      ctx.save();
      ctx.translate(c.x, c.y);

      if (isCompleted) {
        const pulse = 1 + Math.sin(state.idleTime * 6 + i) * 0.08;
        const rHalo = COLLECTOR_RADIUS * (1.45 + c.glow * 0.35) * pulse;
        const grad = ctx.createRadialGradient(0, 0, COLLECTOR_RADIUS * 0.35, 0, 0, rHalo);
        grad.addColorStop(0, 'rgba(255, 224, 102, 0.78)');
        grad.addColorStop(1, 'rgba(255, 210, 72, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, rHalo, 0, Math.PI * 2);
        ctx.fill();
      } else if (isSelected) {
        const pulse = 0.5 + 0.5 * Math.sin(state.idleTime * 5 + i);
        ctx.beginPath();
        ctx.arc(0, 0, COLLECTOR_RADIUS + 6 + pulse * 3, 0, Math.PI * 2);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = `rgba(25, 194, 178, ${0.65 + pulse * 0.3})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      ctx.arc(1.5, 3, COLLECTOR_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(14, 18, 20, 0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, COLLECTOR_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = isCompleted ? '#222b26' : isSelected ? '#173033' : '#262e33';
      ctx.fill();
      ctx.strokeStyle = isCompleted ? '#ffd659' : isSelected ? '#3be0cf' : '#8c6e3b';
      ctx.lineWidth = isCompleted ? 3.2 : isSelected ? 2.6 : 2;
      ctx.stroke();

      const dishGrad = ctx.createRadialGradient(-4, -4, 1.5, 0, 0, COLLECTOR_RADIUS - 6);
      if (isCompleted) {
        dishGrad.addColorStop(0, '#fffce0');
        dishGrad.addColorStop(0.55, '#ffd452');
        dishGrad.addColorStop(1, c.color);
      } else if (isSelected) {
        dishGrad.addColorStop(0, '#9bf5ea');
        dishGrad.addColorStop(0.5, '#2b9e93');
        dishGrad.addColorStop(1, '#1a4246');
      } else {
        dishGrad.addColorStop(0, '#4c5b63');
        dishGrad.addColorStop(1, '#1b2226');
      }
      ctx.beginPath();
      ctx.arc(0, 0, COLLECTOR_RADIUS - 6, 0, Math.PI * 2);
      ctx.fillStyle = dishGrad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, COLLECTOR_RADIUS - 2.8, -Math.PI / 2, -Math.PI / 2 + (c.charge / 100) * Math.PI * 2);
      ctx.strokeStyle = c.charge < 30 ? '#e46c49' : isCompleted ? '#fff6bd' : isSelected ? '#57f0e0' : '#57a8a0';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.font = '700 10.5px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isCompleted || isSelected ? '#141d20' : '#e6dfd0';
      ctx.fillText(c.label, 0, 0.5);

      // Real-time tracking indicator: direction-of-motion chevron along the outer rail
      const velDir = Math.cos(state.crankDrivePhase * c.freq + c.phase) >= 0 ? 1 : -1;
      const tanAngle = c.angle + (Math.PI / 2) * velDir;
      const tx = Math.cos(tanAngle) * (COLLECTOR_RADIUS + 6);
      const ty = Math.sin(tanAngle) * (COLLECTOR_RADIUS + 6);
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(tanAngle);
      ctx.beginPath();
      ctx.moveTo(5, 0);
      ctx.lineTo(-3, -3.5);
      ctx.lineTo(-3, 3.5);
      ctx.closePath();
      ctx.fillStyle = isCompleted ? '#ffd659' : '#57e3d4';
      ctx.fill();
      ctx.restore();

      // Completed checkmark badge on top-right rim
      if (isCompleted) {
        ctx.beginPath();
        ctx.arc(15, -15, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#f5be3b';
        ctx.fill();
        ctx.strokeStyle = '#1b2226';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.font = '700 8.5px Consolas, monospace';
        ctx.fillStyle = '#141d20';
        ctx.fillText('✓', 15, -14.5);
      }

      ctx.restore();
    }
  }

  function drawMirrors() {
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      const isCompleted = m.state === 'completed';
      const isSelected = m.state === 'selected';

      ctx.save();
      ctx.translate(m.x, m.y);

      // Distinct outer state aura
      if (isCompleted) {
        const gHalo = ctx.createRadialGradient(0, 0, 6, 0, 0, MIRROR_HALF_LEN + 11);
        gHalo.addColorStop(0, 'rgba(255, 224, 102, 0.45)');
        gHalo.addColorStop(1, 'rgba(255, 210, 72, 0)');
        ctx.fillStyle = gHalo;
        ctx.beginPath();
        ctx.arc(0, 0, MIRROR_HALF_LEN + 11, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, MIRROR_HALF_LEN + 5, 0, Math.PI * 2);
        ctx.strokeStyle = '#d49522';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (isSelected) {
        ctx.beginPath();
        ctx.arc(0, 0, MIRROR_HALF_LEN + 6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(25, 194, 178, 0.92)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (m.pinned) {
        ctx.save();
        ctx.strokeStyle = '#1d968a';
        ctx.fillStyle = 'rgba(25, 194, 178, 0.16)';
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

      ctx.fillStyle = 'rgba(14, 18, 20, 0.3)';
      roundRect(-MIRROR_HALF_LEN + 1.5, -3 + 2.5, MIRROR_HALF_LEN * 2, 9, 3.5);
      ctx.fill();

      ctx.fillStyle = isCompleted ? '#3d2c0b' : isSelected ? '#152c30' : '#3a2e1d';
      roundRect(-MIRROR_HALF_LEN, -4.5, MIRROR_HALF_LEN * 2, 9, 3.5);
      ctx.fill();
      ctx.strokeStyle = isCompleted
        ? '#ffd659'
        : m.pinned
          ? '#57e3d4'
          : isSelected
            ? '#3be0cf'
            : '#9e7c44';
      ctx.lineWidth = isCompleted || isSelected ? 1.8 : 1.3;
      ctx.stroke();

      const mirGrad = ctx.createLinearGradient(-MIRROR_HALF_LEN, -3, MIRROR_HALF_LEN, 3);
      if (isCompleted || m.bounceGlow > 0.1 || m.hitFlash > 0.1) {
        mirGrad.addColorStop(0, '#ffe89c');
        mirGrad.addColorStop(0.5, '#ffffff');
        mirGrad.addColorStop(1, '#ffd258');
      } else if (isSelected) {
        mirGrad.addColorStop(0, '#baf2ec');
        mirGrad.addColorStop(0.5, '#f5fffe');
        mirGrad.addColorStop(1, '#a3e4dd');
      } else {
        mirGrad.addColorStop(0, '#c0cfd6');
        mirGrad.addColorStop(0.5, '#edf3f5');
        mirGrad.addColorStop(1, '#aec2cc');
      }
      ctx.fillStyle = mirGrad;
      roundRect(-MIRROR_HALF_LEN + 2.5, -2.6, MIRROR_HALF_LEN * 2 - 5, 5.2, 2);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fillStyle = isCompleted ? '#f5be3b' : m.pinned ? '#1f8c81' : isSelected ? '#19c2b2' : '#242e33';
      ctx.fill();
      ctx.strokeStyle = isCompleted ? '#4a3204' : isSelected ? '#0e3c3f' : '#c4923e';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Label pill reflecting state (+ live adjustable angle indicator on selected mirror)
      ctx.font = '700 8.5px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = isCompleted ? '#9c6306' : isSelected ? '#0e756b' : '#4a3d29';
      ctx.fillText(isCompleted ? `${m.label} ✓` : m.label, 0, 18);

      if (isSelected) {
        // Adjustable angle arc & live degree indicator
        ctx.beginPath();
        ctx.arc(0, 0, MIRROR_HALF_LEN + 10, 0, m.angle);
        ctx.strokeStyle = 'rgba(25, 194, 178, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.font = '700 8px Consolas, monospace';
        ctx.fillStyle = '#0e756b';
        ctx.fillText(degLabel(m.targetAngle), 0, -MIRROR_HALF_LEN - 10);
      }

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

  function drawTutorialHint() {
    if (state.mode !== 'playing' || !state.tutorial.hintVisible) return;
    const m1 = state.mirrors[0];
    const ca = state.collectors[0];
    if (!m1) return;

    const pulse = 0.5 + 0.5 * Math.sin(state.idleTime * 5.2);
    ctx.save();

    // Pulsing high-contrast ring marking the first interaction target (M1)
    ctx.beginPath();
    ctx.arc(m1.x, m1.y, MIRROR_HALF_LEN + 9 + pulse * 5, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(25, 194, 178, ${0.55 + pulse * 0.4})`;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Soft dashed target guide pointing toward Collector A
    if (ca && ca.active) {
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = 'rgba(25, 194, 178, 0.52)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(m1.x, m1.y);
      ctx.lineTo(ca.x, ca.y);
      ctx.stroke();
      ctx.restore();
    }

    // Short floating hint pill positioned cleanly above-left of M1 (removed permanently on success)
    const label = 'ROTATE M1 [D] OR DRAG';
    const px = m1.x - 10;
    const py = m1.y - 46;
    const bw = 148;
    const bh = 22;

    ctx.fillStyle = 'rgba(21, 31, 36, 0.94)';
    ctx.strokeStyle = '#57e3d4';
    ctx.lineWidth = 1.6;
    roundRect(px - bw / 2, py - bh / 2, bw, bh, 999);
    ctx.fill();
    ctx.stroke();

    // Little pointer stem toward M1
    ctx.beginPath();
    ctx.moveTo(px + 6, py + bh / 2);
    ctx.lineTo(px + 10, py + bh / 2 + 7);
    ctx.lineTo(px + 14, py + bh / 2);
    ctx.closePath();
    ctx.fillStyle = '#151f24';
    ctx.fill();

    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff9eb';
    ctx.fillText(label, px, py + 0.5);

    ctx.restore();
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
    drawTutorialHint();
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
    heldInputs.pointerDown = true;
    heldInputs.activePointerId = ev.pointerId !== undefined ? ev.pointerId : 0;

    const mapped = clientToLogical(ev.clientX, ev.clientY);
    state.pointer.active = true;
    state.pointer.lx = clamp(mapped.x, 0, LOGICAL_W);
    state.pointer.ly = clamp(mapped.y, 0, LOGICAL_H);
    state.pointer.inBounds = mapped.inBounds;
    ui.pointerReadout.textContent = `960×540 · PTR ${Math.round(state.pointer.lx)},${Math.round(state.pointer.ly)}`;

    if (state.mode !== 'playing') return;
    const wp = logicalToArena(mapped.x, mapped.y);

    // 1. Direct click on Gravity Lock Pawl Dial -> unified TOGGLE_PIN action
    if (
      state.gravityDial &&
      Math.hypot(mapped.x - state.gravityDial.position.x, mapped.y - state.gravityDial.position.y) <=
        state.gravityDial.shape.radius + 6
    ) {
      dispatchAction('TOGGLE_PIN', {}, 'pointer');
      return;
    }

    // 2. Direct click on Travelling Collector (A/B/C) -> unified AIM_AUTO bisect action
    for (let i = 0; i < state.collectors.length; i++) {
      const c = state.collectors[i];
      if (!c.active) continue;
      if (Math.hypot(wp.x - c.x, wp.y - c.y) <= c.shape.radius + 6) {
        dispatchAction('AIM_AUTO', { collectorId: c.id }, 'pointer');
        return;
      }
    }

    // 3. Direct click on Mirror Mount (M1-M4) -> unified SELECT_MIRROR action + drag aim
    for (let i = 0; i < state.mirrors.length; i++) {
      const m = state.mirrors[i];
      if (Math.hypot(wp.x - m.x, wp.y - m.y) <= m.shape.hitRadius) {
        dispatchAction('SELECT_MIRROR', { index: i }, 'pointer');
        state.draggingMirror = i;
        state.dragChanged = false;
        return;
      }
    }

    // 4. Direct click on central Momentum Crank Flywheel -> unified CRANK_PULSE action
    if (
      state.crankHub &&
      Math.hypot(wp.x - state.crankHub.position.x, wp.y - state.crankHub.position.y) <=
        state.crankHub.shape.hitRadius
    ) {
      dispatchAction('CRANK_PULSE', {}, 'pointer');
      return;
    }

    // 5. Direct click on adjacent empty Lattice Socket -> unified SLIDE action
    const sel = state.mirrors[state.selectedMirror];
    if (sel && !sel.pinned) {
      for (let i = 0; i < LATTICE_NODES.length; i++) {
        const n = LATTICE_NODES[i];
        const dx = n.gx - sel.gx;
        const dy = n.gy - sel.gy;
        if (Math.abs(dx) + Math.abs(dy) !== 1) continue;
        const np = nodeToWorld(n.gx, n.gy);
        if (Math.hypot(wp.x - np.x, wp.y - np.y) <= 18) {
          const slideAction = dy === -1 ? 'SLIDE_N' : dy === 1 ? 'SLIDE_S' : dx === -1 ? 'SLIDE_W' : 'SLIDE_E';
          dispatchAction(slideAction, {}, 'pointer');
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

    // Track hover selection state on direct canvas flywheel & gravity dial
    const wpHover = logicalToArena(mapped.x, mapped.y);
    if (state.crankHub) {
      state.crankHub.hovered =
        mapped.inBounds &&
        Math.hypot(wpHover.x - state.crankHub.position.x, wpHover.y - state.crankHub.position.y) <=
          state.crankHub.shape.hitRadius;
    }
    if (state.gravityDial) {
      state.gravityDial.hovered =
        mapped.inBounds &&
        Math.hypot(mapped.x - state.gravityDial.position.x, mapped.y - state.gravityDial.position.y) <=
          state.gravityDial.shape.radius + 6;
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
    heldInputs.pointerDown = false;
    heldInputs.activePointerId = null;
    if (state.draggingMirror !== null && state.dragChanged) {
      heldInputs.lastAction = 'DRAG_AIM';
      heldInputs.lastInputSource = 'pointer';
      registerAction(2.0, 5.5, 4.0);
    }
    state.draggingMirror = null;
    state.dragChanged = false;
  }

  function handleKeyDown(ev) {
    // Ignore OS key-repeat so 1 key press === 1 equivalent pointer action
    if (ev.repeat) return;

    const key = ev.key.toLowerCase();
    heldInputs.keys.add(key);
    const heldBtn = getHeldButtonForKey(key);
    if (heldBtn && heldBtn.classList) heldBtn.classList.add('is-held');

    if (key === 'm') {
      const muted = sound.toggleMute();
      ui.muteBtn.classList.toggle('muted', muted);
      return;
    }
    if (key === 'p' || key === 'escape') {
      if (state.mode === 'playing') {
        pauseGame();
        return;
      }
      if (state.mode === 'paused') {
        resumeGame();
        return;
      }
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
      dispatchAction('SELECT_MIRROR', { index: Number(key) - 1 }, 'keyboard');
    } else if (key === 'tab') {
      ev.preventDefault();
      dispatchAction('SELECT_MIRROR', { index: (state.selectedMirror + 1) % state.mirrors.length }, 'keyboard');
    } else if (key === 'a' || key === 'q' || key === 'arrowleft') {
      ev.preventDefault();
      dispatchAction('AIM_CCW', {}, 'keyboard');
    } else if (key === 'd' || key === 'e' || key === 'arrowright') {
      ev.preventDefault();
      dispatchAction('AIM_CW', {}, 'keyboard');
    } else if (key === 't') {
      ev.preventDefault();
      dispatchAction('AIM_AUTO', {}, 'keyboard');
    } else if (key === 'w' || key === 'arrowup') {
      ev.preventDefault();
      dispatchAction('SLIDE_N', {}, 'keyboard');
    } else if (key === 's' || key === 'arrowdown') {
      ev.preventDefault();
      dispatchAction('SLIDE_S', {}, 'keyboard');
    } else if (key === 'j') {
      ev.preventDefault();
      dispatchAction('SLIDE_W', {}, 'keyboard');
    } else if (key === 'l') {
      ev.preventDefault();
      dispatchAction('SLIDE_E', {}, 'keyboard');
    } else if (key === ' ' || key === 'f') {
      ev.preventDefault();
      dispatchAction('TOGGLE_PIN', {}, 'keyboard');
    } else if (key === 'c') {
      ev.preventDefault();
      dispatchAction('CRANK_PULSE', {}, 'keyboard');
    }
  }

  function handleKeyUp(ev) {
    const key = ev.key.toLowerCase();
    heldInputs.keys.delete(key);
    const heldBtn = getHeldButtonForKey(key);
    if (heldBtn && heldBtn.classList) heldBtn.classList.remove('is-held');
  }

  function pauseGame() {
    if (state.mode !== 'playing') return;
    state.mode = 'paused';
    clearHeldInputs();
    if (ui.pauseOverlay) ui.pauseOverlay.classList.remove('hidden');
  }

  function resumeGame() {
    if (state.mode !== 'paused') return;
    state.mode = 'playing';
    if (ui.pauseOverlay) ui.pauseOverlay.classList.add('hidden');
  }

  ui.startBtn.addEventListener('click', () => {
    sound.unlock();
    sound.playChime(659);
    resetRun('playing');
  });
  if (ui.openInstructionsBtn) {
    ui.openInstructionsBtn.addEventListener('click', () => {
      ui.startOverlay.classList.add('hidden');
      if (ui.instructionsOverlay) ui.instructionsOverlay.classList.remove('hidden');
    });
  }
  if (ui.closeInstructionsBtn) {
    ui.closeInstructionsBtn.addEventListener('click', () => {
      if (ui.instructionsOverlay) ui.instructionsOverlay.classList.add('hidden');
      ui.startOverlay.classList.remove('hidden');
    });
  }
  if (ui.pauseBtn) ui.pauseBtn.addEventListener('click', () => {
    if (state.mode === 'playing') pauseGame();
    else if (state.mode === 'paused') resumeGame();
  });
  if (ui.resumeBtn) ui.resumeBtn.addEventListener('click', resumeGame);
  if (ui.pauseRestartBtn) ui.pauseRestartBtn.addEventListener('click', () => { sound.unlock(); resetRun('playing'); });
  if (ui.pauseMenuBtn) ui.pauseMenuBtn.addEventListener('click', () => { resetRun('title'); });
  if (ui.endMenuBtn) ui.endMenuBtn.addEventListener('click', () => { resetRun('title'); });
  for (let i = 0; i < ui.levelBtns.length; i++) {
    const btn = ui.levelBtns[i];
    btn.addEventListener('click', () => {
      state.selectedLevel = Number(btn.dataset.level) || 1;
      for (let j = 0; j < ui.levelBtns.length; j++) {
        ui.levelBtns[j].classList.toggle('active', ui.levelBtns[j] === btn);
      }
    });
  }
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
      dispatchAction('SELECT_MIRROR', { index: Number(tab.dataset.mirror) }, 'pointer');
    });
  }

  ui.rotCCW.addEventListener('click', () => { sound.unlock(); dispatchAction('AIM_CCW', {}, 'pointer'); });
  ui.rotCW.addEventListener('click', () => { sound.unlock(); dispatchAction('AIM_CW', {}, 'pointer'); });
  ui.btnAim.addEventListener('click', () => { sound.unlock(); dispatchAction('AIM_AUTO', {}, 'pointer'); });
  ui.moveLeft.addEventListener('click', () => { sound.unlock(); dispatchAction('SLIDE_W', {}, 'pointer'); });
  ui.moveUp.addEventListener('click', () => { sound.unlock(); dispatchAction('SLIDE_N', {}, 'pointer'); });
  ui.moveDown.addEventListener('click', () => { sound.unlock(); dispatchAction('SLIDE_S', {}, 'pointer'); });
  ui.moveRight.addEventListener('click', () => { sound.unlock(); dispatchAction('SLIDE_E', {}, 'pointer'); });
  ui.pinBtn.addEventListener('click', () => { sound.unlock(); dispatchAction('TOGGLE_PIN', {}, 'pointer'); });
  ui.crankBtn.addEventListener('click', () => { sound.unlock(); dispatchAction('CRANK_PULSE', {}, 'pointer'); });

  canvas.addEventListener('pointerdown', handlePointerDown);
  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', clearHeldInputs);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', clearHeldInputs);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearHeldInputs();
  });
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

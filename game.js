(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  const stage = document.getElementById("gameStage");
  const mapCanvas = document.getElementById("mapCanvas");
  const mapCtx = mapCanvas.getContext("2d");
  mapCtx.imageSmoothingEnabled = false;
  let W = canvas.width;
  let H = canvas.height;
  const SIZE = 19;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const $ = (id) => document.getElementById(id);
  const wallTexture = new window.Image();
  wallTexture.src = "assets/ashen-plaster.jpg";
  const ui = {
    title: $("titleScreen"), pause: $("pauseScreen"), ending: $("endingScreen"),
    start: $("startButton"), resume: $("resumeButton"), restart: $("restartButton"), again: $("againButton"),
    mainMenu: $("mainMenuButton"), endingMenu: $("endingMenuButton"), pauseToggle: $("pauseToggle"),
    sealCount: $("sealCount"), keyStatus: $("keyStatus"), battery: $("batteryLevel"), batteryFill: $("batteryFill"),
    timer: $("gameTimer"), mapToggle: $("mapToggle"), mapPanel: $("mapPanel"), mapClose: $("mapClose"),
    screenShake: $("screenShake"), scare: $("scareOverlay"), scareFace: $("scareFace"),
    endingSymbol: $("endingSymbol"), endingTime: $("endingTime"),
  };

  const game = {
    phase: "title",
    map: [],
    decorDoors: new Map(),
    player: { x: 1.5, y: 1.5, dirX: 1, dirY: 0, stamina: 1 },
    exit: { x: SIZE - 2, y: SIZE - 2 },
    exitOpen: false,
    items: [],
    enemies: [],
    seals: 0,
    hasKey: false,
    flashlight: true,
    battery: 1,
    elapsed: 0,
    noise: { x: 1.5, y: 1.5, intensity: 0, radius: 0, until: 0 },
    fear: 0,
    bob: 0,
    stepTimer: 0,
    heartbeatTimer: 0,
    creakTimer: 0,
    hudTimer: 0,
    depth: new Float32Array(W),
    mapVisible: false,
    lastFrame: 0,
    menuTime: 0,
    menuYaw: 0,
    difficulty: 1,
  };

  const held = new Set();
  const pointer = { active: false, id: null, x: 0, y: 0, touch: false };
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || false;

  class HorrorAudio {
    constructor() {
      this.context = null;
      this.master = null;
      this.droneGain = null;
      this.noiseBuffer = null;
      this.ambientNodes = [];
      this.buffers = new Map();
      this.loading = new Map();
    }

    start() {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      try {
        if (!this.context) {
          this.context = new AudioContext();
          const c = this.context;
          this.master = c.createGain();
          this.master.gain.value = 0.42;
          this.master.connect(c.destination);

          const low = c.createOscillator();
          const lowGain = c.createGain();
          low.type = "sine";
          low.frequency.value = 42;
          lowGain.gain.value = 0.12;
          low.connect(lowGain);
          lowGain.connect(this.master);
          low.start();

          const high = c.createOscillator();
          const highGain = c.createGain();
          high.type = "triangle";
          high.frequency.value = 55.4;
          highGain.gain.value = 0.045;
          high.connect(highGain);
          highGain.connect(this.master);
          high.start();

          const wobble = c.createOscillator();
          const wobbleGain = c.createGain();
          wobble.frequency.value = 0.11;
          wobbleGain.gain.value = 4.5;
          wobble.connect(wobbleGain);
          wobbleGain.connect(high.frequency);
          wobble.start();

          const filter = c.createBiquadFilter();
          filter.type = "lowpass";
          filter.frequency.value = 520;
          const noise = c.createBufferSource();
          this.noiseBuffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
          const samples = this.noiseBuffer.getChannelData(0);
          for (let i = 0; i < samples.length; i += 1) samples[i] = (Math.random() * 2 - 1) * 0.34;
          noise.buffer = this.noiseBuffer;
          noise.loop = true;
          const noiseGain = c.createGain();
          noiseGain.gain.value = 0.027;
          noise.connect(filter);
          filter.connect(noiseGain);
          noiseGain.connect(this.master);
          noise.start();
          this.droneGain = lowGain;
          this.ambientNodes = [lowGain, highGain, noiseGain];
        }
        this.context.resume?.();
        this.master.gain.setTargetAtTime(0.42, this.context.currentTime, 0.08);
        this.loadAssets();
      } catch (_error) {
        this.context = null;
      }
    }

    loadAssets() {
      this.loadBuffer("scream", "assets/audio/jump-scream.ogg");
      this.loadBuffer("woodCreak", "assets/audio/haunted-wood-creak.ogg");
      this.loadBuffer("creature", "assets/audio/distant-creature.ogg");
    }

    loadBuffer(name, path) {
      if (!this.context || this.buffers.has(name) || this.loading.has(name) || typeof window.fetch !== "function") return;
      const context = this.context;
      const request = window.fetch(path)
        .then((response) => {
          if (!response.ok) throw new Error(`Audio asset unavailable: ${name}`);
          return response.arrayBuffer();
        })
        .then((data) => context.decodeAudioData(data.slice(0)))
        .then((buffer) => { if (this.context === context) this.buffers.set(name, buffer); })
        .catch(() => {})
        .finally(() => this.loading.delete(name));
      this.loading.set(name, request);
    }

    playBuffer(name, volume = 0.3, rate = 1) {
      const buffer = this.buffers.get(name);
      if (!buffer || !this.context || !this.master) return;
      try {
        const source = this.context.createBufferSource();
        const gain = this.context.createGain();
        source.buffer = buffer;
        source.playbackRate.value = rate;
        gain.gain.value = volume;
        source.connect(gain);
        gain.connect(this.master);
        source.start();
      } catch (_error) { /* Synthesized audio remains as a fallback. */ }
    }

    setFear(value) {
      if (!this.context || !this.droneGain) return;
      this.droneGain.gain.setTargetAtTime(0.12 + value * 0.11, this.context.currentTime, 0.3);
    }

    tone(frequency, duration, type = "sine", volume = 0.08, endFrequency = frequency, delay = 0) {
      if (!this.context || !this.master) return;
      const c = this.context;
      const start = c.currentTime + delay;
      const oscillator = c.createOscillator();
      const gain = c.createGain();
      const filter = c.createBiquadFilter();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), start + Math.max(0.04, duration));
      filter.type = "lowpass";
      filter.frequency.value = Math.min(4000, Math.max(180, frequency * 9));
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.03);
    }

    noiseBurst(duration = 0.3, volume = 0.09, low = 120, high = 1600, delay = 0) {
      if (!this.context || !this.master || !this.noiseBuffer) return;
      const c = this.context;
      const start = c.currentTime + delay;
      const source = c.createBufferSource();
      const filter = c.createBiquadFilter();
      const gain = c.createGain();
      source.buffer = this.noiseBuffer;
      filter.type = "bandpass";
      filter.frequency.value = (low + high) * 0.5;
      filter.Q.value = 0.65;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      source.start(start);
      source.stop(start + duration + 0.035);
    }

    footstep(running = false) {
      this.noiseBurst(0.12, running ? 0.12 : 0.065, 60, 360);
      this.tone(running ? 58 : 72, 0.13, "sine", running ? 0.09 : 0.055, 38);
    }

    heartbeat(fear = 0.5) {
      const volume = 0.035 + fear * 0.06;
      this.tone(68, 0.13, "sine", volume, 48);
      this.tone(61, 0.15, "sine", volume * 0.8, 43, 0.19);
    }

    pickup(type) {
      if (type === "seal") {
        this.tone(670, 0.24, "triangle", 0.055, 490);
        this.tone(940, 0.19, "sine", 0.035, 720, 0.07);
      } else {
        this.tone(280, 0.34, "triangle", 0.075, 680);
        this.tone(820, 0.42, "sine", 0.055, 450, 0.08);
      }
    }

    creak() {
      const base = 160 + Math.random() * 100;
      this.playBuffer("woodCreak", 0.3, 0.82 + Math.random() * 0.18);
      this.tone(base, 0.9 + Math.random() * 0.6, "sawtooth", 0.035, 48 + Math.random() * 30);
      this.noiseBurst(0.45, 0.035, 90, 500, 0.12);
    }

    whisper() {
      this.noiseBurst(0.7, 0.035, 750, 2400);
      this.tone(850, 0.38, "sine", 0.015, 1030, 0.08);
    }

    creature() {
      this.playBuffer("creature", 0.34, 0.86 + Math.random() * 0.22);
    }

    sting() {
      this.playBuffer("scream", 0.48, 0.9 + Math.random() * 0.14);
      this.noiseBurst(0.72, 0.24, 90, 2800);
      this.tone(94, 0.75, "sawtooth", 0.2, 30);
      this.tone(132, 0.58, "triangle", 0.14, 43, 0.035);
      this.tone(410, 0.34, "sine", 0.07, 175, 0.11);
    }

    door() {
      this.tone(135, 1.2, "sawtooth", 0.12, 31);
      this.tone(420, 0.82, "triangle", 0.07, 85, 0.12);
      this.noiseBurst(1.1, 0.11, 70, 600, 0.1);
    }
  }

  const audio = new HorrorAudio();

  function seededRandom(seed) {
    let value = seed >>> 0;
    return () => {
      value += 0x6d2b79f5;
      let t = value;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildMaze() {
    const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill("#"));
    const random = seededRandom((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    const start = { x: 1, y: 1 };
    const stack = [start];
    grid[start.y][start.x] = ".";
    while (stack.length) {
      const current = stack[stack.length - 1];
      const options = DIRS.map(([dx, dy]) => ({ x: current.x + dx * 2, y: current.y + dy * 2, dx, dy }))
        .filter((next) => next.x > 0 && next.y > 0 && next.x < SIZE - 1 && next.y < SIZE - 1 && grid[next.y][next.x] === "#");
      if (!options.length) { stack.pop(); continue; }
      const next = options[Math.floor(random() * options.length)];
      grid[current.y + next.dy][current.x + next.dx] = ".";
      grid[next.y][next.x] = ".";
      stack.push({ x: next.x, y: next.y });
    }

    // A few broken walls create loops, so the hunters can circle instead of following one corridor forever.
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const x = 1 + Math.floor(random() * (SIZE - 2));
      const y = 1 + Math.floor(random() * (SIZE - 2));
      if (grid[y][x] !== "#") continue;
      const horizontal = grid[y][x - 1] === "." && grid[y][x + 1] === ".";
      const vertical = grid[y - 1][x] === "." && grid[y + 1][x] === ".";
      if ((horizontal || vertical) && random() < 0.22) grid[y][x] = ".";
    }
    // Give the first room a little breathing space; the rest stays maze-tight.
    grid[1][2] = ".";
    grid[2][1] = ".";
    grid[2][2] = ".";

    const distances = distanceMap(grid, start.x, start.y);
    let farthest = { x: SIZE - 2, y: SIZE - 2, distance: -1 };
    const floors = [];
    for (let y = 1; y < SIZE - 1; y += 1) {
      for (let x = 1; x < SIZE - 1; x += 1) {
        if (grid[y][x] !== ".") continue;
        const d = distances[y][x];
        floors.push({ x, y, distance: d });
        if (d > farthest.distance) farthest = { x, y, distance: d };
      }
    }
    grid[farthest.y][farthest.x] = "D";
    game.map = grid;
    game.decorDoors = new Map();
    const doorCandidates = [];
    for (let y = 1; y < SIZE - 1; y += 1) {
      for (let x = 1; x < SIZE - 1; x += 1) {
        if (grid[y][x] !== "#") continue;
        const beside = DIRS.map(([dx, dy]) => ({ x: x + dx, y: y + dy }))
          .filter((cell) => grid[cell.y][cell.x] === ".");
        if (beside.length < 1 || beside.length > 2) continue;
        const routeDepth = Math.min(...beside.map((cell) => distances[cell.y][cell.x]));
        if (routeDepth < 2 || routeDepth > farthest.distance - 2) continue;
        doorCandidates.push({ x, y, routeDepth });
      }
    }
    doorCandidates.sort((a, b) => a.routeDepth - b.routeDepth);
    const earlyDoor = doorCandidates.findIndex((door) => door.routeDepth >= 2);
    if (earlyDoor >= 0) {
      const [door] = doorCandidates.splice(earlyDoor, 1);
      game.decorDoors.set(`${door.x},${door.y}`, random() < 0.55 ? "boarded" : "old");
    }
    for (let attempt = 0; attempt < 160 && game.decorDoors.size < 6 && doorCandidates.length; attempt += 1) {
      const index = Math.floor(random() * doorCandidates.length);
      const [door] = doorCandidates.splice(index, 1);
      const crowded = [...game.decorDoors.keys()].some((key) => {
        const [doorX, doorY] = key.split(",").map(Number);
        return Math.hypot(door.x - doorX, door.y - doorY) < 2.4;
      });
      if (!crowded) game.decorDoors.set(`${door.x},${door.y}`, random() < 0.58 ? "boarded" : "old");
    }
    game.exit = { x: farthest.x, y: farthest.y };
    game.exitOpen = false;
    game.player = { x: 1.5, y: 1.5, dirX: 1, dirY: 0, stamina: 1 };
    game.seals = 0;
    game.hasKey = false;
    game.flashlight = true;
    game.battery = 1;
    game.noise = { x: 1.5, y: 1.5, intensity: 0, radius: 0, until: 0 };
    game.fear = 0;
    game.bob = 0;
    game.stepTimer = 0;
    game.heartbeatTimer = 0;
    game.creakTimer = 6 + random() * 5;

    const occupied = [{ x: 1.5, y: 1.5 }, { x: farthest.x + 0.5, y: farthest.y + 0.5 }];
    function chooseCell(ratio, minDistance = 7, minSpacing = 3.1) {
      const target = farthest.distance * ratio;
      const candidates = floors.filter((cell) => cell.distance >= minDistance && cell.distance < farthest.distance - 2 && !occupied.some((p) => Math.hypot(p.x - (cell.x + 0.5), p.y - (cell.y + 0.5)) < minSpacing));
      candidates.sort((a, b) => Math.abs(a.distance - target) - Math.abs(b.distance - target) + (random() - 0.5) * 3.5);
      const cell = candidates[0] || floors.find((p) => p.distance >= minDistance && !occupied.some((q) => q.x === p.x + 0.5 && q.y === p.y + 0.5)) || floors[1];
      if (!cell) return { x: 3.5, y: 1.5 };
      const point = { x: cell.x + 0.5, y: cell.y + 0.5 };
      occupied.push(point);
      return point;
    }

    game.items = [
      { id: "seal-a", type: "seal", ...chooseCell(0.25, 7, 3) },
      { id: "seal-b", type: "seal", ...chooseCell(0.46, 10, 3) },
      { id: "seal-c", type: "seal", ...chooseCell(0.67, 14, 3) },
      { id: "iron-key", type: "key", ...chooseCell(0.82, 16, 2.6) },
    ];

    game.enemies = [
      makeEnemy("matron", "The Matron", chooseCell(0.61, 12, 2.6), 1.34),
      makeEnemy("warden", "The Warden", chooseCell(0.77, 15, 2.4), 1.08),
    ];
  }

  function makeEnemy(kind, name, point, speed) {
    return {
      kind, name, x: point.x, y: point.y, speed, mode: "patrol", path: [], pathIndex: 0,
      targetCell: null, patrolTarget: null, lastKnown: { x: point.x, y: point.y },
      lastSeen: -99, repathAt: 0, scareAt: -99, sway: Math.random() * Math.PI * 2,
    };
  }

  function distanceMap(grid, startX, startY) {
    const distances = Array.from({ length: SIZE }, () => Array(SIZE).fill(-1));
    const queue = [{ x: startX, y: startY }];
    distances[startY][startX] = 0;
    for (let index = 0; index < queue.length; index += 1) {
      const cell = queue[index];
      for (const [dx, dy] of DIRS) {
        const x = cell.x + dx;
        const y = cell.y + dy;
        if (x <= 0 || y <= 0 || x >= SIZE - 1 || y >= SIZE - 1 || grid[y][x] !== "." || distances[y][x] !== -1) continue;
        distances[y][x] = distances[cell.y][cell.x] + 1;
        queue.push({ x, y });
      }
    }
    return distances;
  }

  function inBounds(x, y) { return x >= 0 && y >= 0 && x < SIZE && y < SIZE; }

  function isSolid(x, y) {
    const cellX = Math.floor(x);
    const cellY = Math.floor(y);
    if (!inBounds(cellX, cellY)) return true;
    const tile = game.map[cellY]?.[cellX];
    return tile === "#" || (tile === "D" && !game.exitOpen);
  }

  function canOccupy(x, y, radius = 0.18) {
    return !isSolid(x - radius, y - radius) && !isSolid(x + radius, y - radius)
      && !isSolid(x - radius, y + radius) && !isSolid(x + radius, y + radius);
  }

  function moveActor(actor, dx, dy, radius = 0.18) {
    if (canOccupy(actor.x + dx, actor.y, radius)) actor.x += dx;
    if (canOccupy(actor.x, actor.y + dy, radius)) actor.y += dy;
  }

  function findPath(fromX, fromY, toX, toY) {
    let sx = Math.floor(fromX); let sy = Math.floor(fromY);
    let tx = Math.floor(toX); let ty = Math.floor(toY);
    if (!inBounds(sx, sy) || !inBounds(tx, ty)) return [];
    if (isSolid(tx + 0.5, ty + 0.5)) {
      const near = DIRS.map(([dx, dy]) => ({ x: tx + dx, y: ty + dy })).find((p) => inBounds(p.x, p.y) && !isSolid(p.x + 0.5, p.y + 0.5));
      if (near) { tx = near.x; ty = near.y; }
    }
    const startId = `${sx},${sy}`;
    const targetId = `${tx},${ty}`;
    const queue = [{ x: sx, y: sy }];
    const cameFrom = new Map([[startId, null]]);
    for (let index = 0; index < queue.length; index += 1) {
      const cell = queue[index];
      if (cell.x === tx && cell.y === ty) break;
      for (const [dx, dy] of DIRS) {
        const x = cell.x + dx; const y = cell.y + dy;
        const id = `${x},${y}`;
        if (!inBounds(x, y) || cameFrom.has(id) || isSolid(x + 0.5, y + 0.5)) continue;
        cameFrom.set(id, `${cell.x},${cell.y}`);
        queue.push({ x, y });
      }
    }
    if (!cameFrom.has(targetId)) return [];
    const path = [];
    let cursor = targetId;
    while (cursor) {
      const [x, y] = cursor.split(",").map(Number);
      path.push({ x, y });
      cursor = cameFrom.get(cursor);
    }
    return path.reverse();
  }

  function lineOfSight(ax, ay, bx, by) {
    const dx = bx - ax; const dy = by - ay;
    const distance = Math.hypot(dx, dy);
    const steps = Math.max(2, Math.ceil(distance * 8));
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      if (isSolid(ax + dx * t, ay + dy * t)) return false;
    }
    return true;
  }

  function rotatePlayer(angle) {
    const cos = Math.cos(angle); const sin = Math.sin(angle);
    const oldX = game.player.dirX;
    game.player.dirX = game.player.dirX * cos - game.player.dirY * sin;
    game.player.dirY = oldX * sin + game.player.dirY * cos;
  }

  function emitNoise(x, y, intensity) {
    if (intensity >= game.noise.intensity || game.elapsed > game.noise.until) {
      game.noise = { x, y, intensity, radius: 2.7 + intensity * 9.5, until: game.elapsed + 1.15 };
    }
  }

  function nearestEnemy() {
    let closest = null;
    for (const enemy of game.enemies) {
      const distance = Math.hypot(enemy.x - game.player.x, enemy.y - game.player.y);
      if (!closest || distance < closest.distance) closest = { enemy, distance };
    }
    return closest;
  }

  function choosePatrolTarget(enemy) {
    const candidates = [];
    for (let y = 1; y < SIZE - 1; y += 1) {
      for (let x = 1; x < SIZE - 1; x += 1) {
        if (game.map[y][x] !== ".") continue;
        const distanceFromEnemy = Math.hypot(enemy.x - (x + 0.5), enemy.y - (y + 0.5));
        const distanceFromPlayer = Math.hypot(game.player.x - (x + 0.5), game.player.y - (y + 0.5));
        if (distanceFromEnemy > 4 && distanceFromPlayer > 4) candidates.push({ x: x + 0.5, y: y + 0.5 });
      }
    }
    enemy.patrolTarget = candidates.length ? candidates[Math.floor(Math.random() * candidates.length)] : { x: 1.5, y: 1.5 };
    enemy.targetCell = null;
    enemy.path = [];
    enemy.mode = "patrol";
  }

  function updateEnemy(enemy, dt) {
    const dx = game.player.x - enemy.x;
    const dy = game.player.y - enemy.y;
    const distance = Math.hypot(dx, dy);
    const previousMode = enemy.mode;
    const canSeePlayer = distance < (enemy.kind === "matron" ? 10 : 8.5) && lineOfSight(enemy.x, enemy.y, game.player.x, game.player.y);
    const noiseIsClose = game.noise.intensity > 0.18 && game.elapsed < game.noise.until && Math.hypot(game.noise.x - enemy.x, game.noise.y - enemy.y) < game.noise.radius;

    if (canSeePlayer) {
      enemy.mode = "hunt";
      enemy.lastKnown = { x: game.player.x, y: game.player.y };
      enemy.lastSeen = game.elapsed;
    } else if (noiseIsClose) {
      enemy.mode = "investigate";
      enemy.lastKnown = { x: game.noise.x, y: game.noise.y };
    } else if (enemy.mode === "hunt" && game.elapsed - enemy.lastSeen > 4.3) {
      enemy.mode = "search";
      enemy.searchUntil = game.elapsed + 3.5;
      enemy.targetCell = null;
    } else if (enemy.mode === "investigate" && Math.hypot(enemy.x - enemy.lastKnown.x, enemy.y - enemy.lastKnown.y) < 0.75) {
      enemy.mode = "search";
      enemy.searchUntil = game.elapsed + 2.4;
    } else if (enemy.mode === "search" && game.elapsed > (enemy.searchUntil || 0)) {
      choosePatrolTarget(enemy);
    }

    if (enemy.mode === "hunt" && previousMode !== "hunt" && game.elapsed - (enemy.voiceAt ?? -99) > 9) {
      enemy.voiceAt = game.elapsed;
      audio.creature();
    }

    let target;
    if (enemy.mode === "hunt") target = { x: game.player.x, y: game.player.y };
    else if (enemy.mode === "investigate" || enemy.mode === "search") target = enemy.lastKnown;
    else {
      if (!enemy.patrolTarget || Math.hypot(enemy.x - enemy.patrolTarget.x, enemy.y - enemy.patrolTarget.y) < 0.45) choosePatrolTarget(enemy);
      target = enemy.patrolTarget;
    }

    if (game.elapsed >= enemy.repathAt || !enemy.path.length) {
      enemy.path = findPath(enemy.x, enemy.y, target.x, target.y);
      enemy.pathIndex = enemy.path.length > 1 ? 1 : 0;
      enemy.repathAt = game.elapsed + (enemy.mode === "hunt" ? 0.42 : 0.86);
    }
    let waypoint = target;
    if (enemy.path.length > enemy.pathIndex) {
      const cell = enemy.path[enemy.pathIndex];
      waypoint = { x: cell.x + 0.5, y: cell.y + 0.5 };
      if (Math.hypot(enemy.x - waypoint.x, enemy.y - waypoint.y) < 0.17 && enemy.pathIndex < enemy.path.length - 1) {
        enemy.pathIndex += 1;
        const next = enemy.path[enemy.pathIndex];
        waypoint = { x: next.x + 0.5, y: next.y + 0.5 };
      }
    }
    const vx = waypoint.x - enemy.x; const vy = waypoint.y - enemy.y;
    const walkDistance = Math.hypot(vx, vy);
    if (walkDistance > 0.04) {
      const speed = enemy.speed * (enemy.mode === "hunt" ? 1.13 : enemy.mode === "investigate" ? 0.88 : 0.68) * game.difficulty;
      const step = Math.min(walkDistance, speed * dt);
      moveActor(enemy, vx / walkDistance * step, vy / walkDistance * step, 0.2);
    }

    if (distance < 2.45 && canSeePlayer && game.elapsed - enemy.scareAt > 13) {
      enemy.scareAt = game.elapsed;
      triggerJumpScare(enemy);
    }
    if (distance < 0.53) endGame(false);
  }

  function triggerJumpScare(enemy) {
    if (game.phase !== "playing") return;
    if (!reducedMotion) {
      ui.scareFace.dataset.kind = enemy.kind;
      ui.scare.classList.remove("is-active");
      void ui.scare.offsetWidth;
      ui.scare.classList.add("is-active");
      ui.screenShake.classList.add("is-shaking");
      stage.classList.add("is-jumpscaring");
      window.setTimeout(() => {
        ui.scare.classList.remove("is-active");
        ui.screenShake.classList.remove("is-shaking");
        stage.classList.remove("is-jumpscaring");
      }, 1320);
    } else {
    }
    audio.sting();
    emitNoise(game.player.x, game.player.y, 1);
  }

  function updatePlayer(dt) {
    const movingForward = held.has("forward") || held.has("ArrowUp");
    const movingBack = held.has("backward") || held.has("ArrowDown");
    const strafingLeft = held.has("left");
    const strafingRight = held.has("right");
    const turningLeft = held.has("turn-left") || held.has("ArrowLeft");
    const turningRight = held.has("turn-right") || held.has("ArrowRight");
    if (turningLeft) rotatePlayer(-2.05 * dt);
    if (turningRight) rotatePlayer(2.05 * dt);

    const forward = (movingForward ? 1 : 0) - (movingBack ? 1 : 0);
    const strafe = (strafingRight ? 1 : 0) - (strafingLeft ? 1 : 0);
    const moving = forward !== 0 || strafe !== 0;
    const sprinting = held.has("sprint") || held.has("Shift");
    const speed = sprinting ? 3.55 : 2.35;
    if (moving) {
      const length = Math.hypot(forward, strafe) || 1;
      const f = forward / length; const s = strafe / length;
      const moveX = (game.player.dirX * f - game.player.dirY * s) * speed * dt;
      const moveY = (game.player.dirY * f + game.player.dirX * s) * speed * dt;
      moveActor(game.player, moveX, moveY, 0.19);
      game.bob += dt * (sprinting ? 13 : 8);
      game.stepTimer += dt;
      const interval = sprinting ? 0.28 : 0.48;
      if (game.stepTimer >= interval) {
        game.stepTimer = 0;
        audio.footstep(sprinting);
        emitNoise(game.player.x, game.player.y, sprinting ? 0.95 : 0.32);
      }
      if (sprinting) emitNoise(game.player.x, game.player.y, 0.82);
    } else {
      game.stepTimer = 0;
      game.bob *= Math.max(0, 1 - dt * 4);
    }

    if (game.flashlight && game.battery > 0) {
      game.battery = Math.max(0, game.battery - dt * 0.0095);
      if (game.battery <= 0) {
        game.flashlight = false;
        audio.creak();
      }
    } else {
      game.battery = Math.min(1, game.battery + dt * 0.0024);
    }

    if (game.noise.intensity > 0 && game.elapsed > game.noise.until) {
      game.noise.intensity = Math.max(0, game.noise.intensity - dt * 0.9);
      game.noise.radius = 2.7 + game.noise.intensity * 9.5;
    }
    for (const enemy of game.enemies) updateEnemy(enemy, dt);

    const exitX = game.exit.x + 0.5; const exitY = game.exit.y + 0.5;
    if (game.exitOpen && Math.hypot(game.player.x - exitX, game.player.y - exitY) < 0.58) endGame(true);

    const near = nearestEnemy();
    game.fear = near ? clamp((7.5 - near.distance) / 7.5, 0, 1) : 0;
    game.heartbeatTimer += dt;
    const heartbeatInterval = 1.25 - game.fear * 0.72;
    if (game.fear > 0.15 && game.heartbeatTimer > heartbeatInterval) {
      game.heartbeatTimer = 0;
      audio.heartbeat(game.fear);
    }
    audio.setFear(game.fear);
    game.creakTimer -= dt;
    if (game.creakTimer <= 0) {
      if (game.fear < 0.68 || Math.random() < 0.42) audio.creak();
      else audio.whisper();
      game.creakTimer = 5.5 + Math.random() * 8.5;
    }
  }

  function activeItemNearPlayer() {
    let closest = null;
    for (const item of game.items) {
      if (item.taken) continue;
      const distance = Math.hypot(item.x - game.player.x, item.y - game.player.y);
      if (distance < 1.2 && lineOfSight(game.player.x, game.player.y, item.x, item.y) && (!closest || distance < closest.distance)) closest = { item, distance };
    }
    return closest;
  }

  function interact() {
    if (game.phase !== "playing") return;
    const nearby = activeItemNearPlayer();
    if (nearby) {
      const item = nearby.item;
      item.taken = true;
      if (item.type === "seal") {
        game.seals += 1;
        audio.pickup("seal");
      } else {
        game.hasKey = true;
        audio.pickup("key");
      }
      emitNoise(game.player.x, game.player.y, 0.44);
      updateHud(true);
      return;
    }

    const exitDistance = Math.hypot(game.player.x - (game.exit.x + 0.5), game.player.y - (game.exit.y + 0.5));
    if (exitDistance < 1.4) {
      if (!game.exitOpen && game.seals >= 3 && game.hasKey) {
        game.exitOpen = true;
        game.map[game.exit.y][game.exit.x] = ".";
        audio.door();
        emitNoise(game.player.x, game.player.y, 1);
      } else if (game.exitOpen) {
        if (exitDistance < 1.15) endGame(true);
      }
      updateHud(true);
      return;
    }
  }

  function toggleFlashlight() {
    if (game.phase !== "playing") return;
    if (!game.flashlight && game.battery < 0.025) {
      return;
    }
    game.flashlight = !game.flashlight;
    if (game.flashlight) emitNoise(game.player.x, game.player.y, 0.12);
    updateHud(true);
  }

  function toggleMap(force) {
    const visible = typeof force === "boolean" ? force : !game.mapVisible;
    game.mapVisible = visible;
    ui.mapPanel.classList.toggle("is-hidden", !visible);
    if (visible) drawMap();
  }

  function updateHud(force = false) {
    if (!force && game.hudTimer < 0.08) return;
    game.hudTimer = 0;
    ui.sealCount.textContent = `${game.seals} / 3`;
    ui.sealCount.setAttribute("aria-label", `${game.seals} of 3 seals`);
    ui.keyStatus.classList.toggle("is-found", game.hasKey);
    ui.keyStatus.setAttribute("aria-label", `Iron key ${game.hasKey ? "found" : "missing"}`);
    const batteryPercent = Math.round(game.battery * 100);
    ui.battery.textContent = `${batteryPercent}%`;
    ui.battery.setAttribute("aria-label", `Torch battery ${batteryPercent} percent`);
    ui.batteryFill.style.width = `${batteryPercent}%`;
    ui.batteryFill.style.background = game.battery < 0.2 ? "#a64236" : "#b2a16f";
    const elapsed = Math.floor(game.elapsed);
    const time = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
    ui.timer.textContent = time;
    ui.timer.setAttribute("aria-label", `Elapsed time ${time}`);
  }

  function requestGameFullscreen() {
    if (document.fullscreenElement === stage || typeof stage.requestFullscreen !== "function") return;
    try {
      const result = stage.requestFullscreen();
      if (result && typeof result.then === "function") result.then(resizeCanvas).catch(() => {});
    } catch (_error) { /* CSS still presents the game as a full-viewport screen. */ }
  }

  function endGame(won) {
    if (game.phase !== "playing") return;
    game.phase = won ? "won" : "caught";
    stage.classList.remove("is-playing");
    ui.ending.classList.remove("is-hidden", "is-win");
    ui.ending.classList.toggle("is-win", won);
    ui.ending.setAttribute("aria-label", won ? "Escaped" : "Caught");
    ui.endingSymbol.textContent = won ? "✓" : "×";
    if (won) audio.pickup("key");
    else audio.sting();
    const elapsed = Math.floor(game.elapsed);
    const time = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
    ui.endingTime.textContent = time;
    ui.endingTime.setAttribute("aria-label", `Elapsed time ${time}`);
    document.exitPointerLock?.();
    held.clear();
  }

  function pauseGame() {
    if (game.phase === "playing") {
      game.phase = "paused";
      stage.classList.remove("is-playing");
      ui.pause.classList.remove("is-hidden");
      document.exitPointerLock?.();
      held.clear();
    }
  }

  function resumeGame() {
    if (game.phase !== "paused") return;
    game.phase = "playing";
    ui.pause.classList.add("is-hidden");
    stage.classList.add("is-playing");
    requestGameFullscreen();
    resizeCanvas();
    canvas.focus?.();
  }

  function startGame() {
    buildMaze();
    game.phase = "playing";
    game.elapsed = 0;
    game.hudTimer = 0;
    game.mapVisible = false;
    document.body.classList.add("game-active");
    ui.mapPanel.classList.add("is-hidden");
    ui.title.classList.add("is-hidden");
    ui.pause.classList.add("is-hidden");
    ui.ending.classList.add("is-hidden");
    ui.ending.classList.remove("is-win");
    ui.scare.classList.remove("is-active");
    stage.classList.add("is-playing");
    stage.classList.remove("is-jumpscaring");
    held.clear();
    resizeCanvas();
    audio.start();
    updateHud(true);
    requestGameFullscreen();
    window.requestAnimationFrame(resizeCanvas);
    canvas.focus?.();
  }

  function returnToMainMenu() {
    game.phase = "title";
    game.mapVisible = false;
    document.body.classList.remove("game-active");
    ui.title.classList.remove("is-hidden");
    ui.mapPanel.classList.add("is-hidden");
    ui.pause.classList.add("is-hidden");
    ui.ending.classList.add("is-hidden");
    ui.ending.classList.remove("is-win");
    stage.classList.remove("is-playing", "is-jumpscaring");
    held.clear();
    pointer.active = false;
    document.exitPointerLock?.();
    try {
      const result = document.exitFullscreen?.();
      result?.catch?.(() => {});
    } catch (_error) { /* The menu remains available if fullscreen is unsupported. */ }
    resetTitleScene();
  }

  function getCameraTransform(object) {
    const dirX = game.player.dirX; const dirY = game.player.dirY;
    const planeX = -dirY * 0.66; const planeY = dirX * 0.66;
    const dx = object.x - game.player.x; const dy = object.y - game.player.y;
    const determinant = planeX * dirY - dirX * planeY;
    const inverse = 1 / determinant;
    return {
      x: inverse * (dirY * dx - dirX * dy),
      z: inverse * (-planeY * dx + planeX * dy),
    };
  }

  function castRay(rayDirX, rayDirY) {
    let mapX = Math.floor(game.player.x);
    let mapY = Math.floor(game.player.y);
    const deltaX = Math.abs(1 / (rayDirX || 0.000001));
    const deltaY = Math.abs(1 / (rayDirY || 0.000001));
    const stepX = rayDirX < 0 ? -1 : 1;
    const stepY = rayDirY < 0 ? -1 : 1;
    let sideDistX = (rayDirX < 0 ? game.player.x - mapX : mapX + 1 - game.player.x) * deltaX;
    let sideDistY = (rayDirY < 0 ? game.player.y - mapY : mapY + 1 - game.player.y) * deltaY;
    let side = 0;
    let tile = "#";
    for (let count = 0; count < 48; count += 1) {
      if (sideDistX < sideDistY) {
        sideDistX += deltaX;
        mapX += stepX;
        side = 0;
      } else {
        sideDistY += deltaY;
        mapY += stepY;
        side = 1;
      }
      if (!inBounds(mapX, mapY)) break;
      tile = game.map[mapY][mapX];
      if (tile === "#" || (tile === "D" && !game.exitOpen)) break;
    }
    let distance = side === 0 ? sideDistX - deltaX : sideDistY - deltaY;
    distance = Math.max(0.04, distance);
    let wallX = side === 0 ? game.player.y + distance * rayDirY : game.player.x + distance * rayDirX;
    wallX -= Math.floor(wallX);
    if ((side === 0 && rayDirX > 0) || (side === 1 && rayDirY < 0)) wallX = 1 - wallX;
    return { distance, side, tile, wallX, mapX, mapY };
  }

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

  function lightingFor(distance, facing, time, side = 0) {
    const flicker = game.battery < 0.18 && game.flashlight ? (Math.sin(time * 46) > 0.55 ? 0.42 : 1) : 1;
    const torch = game.flashlight ? Math.pow(Math.max(0, facing), 7) * Math.max(0, 1 - distance / 9.4) * 0.92 * flicker : 0;
    const ambient = 0.105 + 0.012 * (Math.sin(time * 0.7) + 1);
    return clamp((ambient + torch) * (side ? 0.69 : 1), 0.035, 1);
  }

  function rgb(r, g, b) { return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`; }

  function wallColor(hit, light, x, time) {
    if (hit.tile === "D") {
      const grain = Math.sin(hit.wallX * 94 + hit.mapY * 2.1) * 8;
      return rgb((95 + grain) * light, (42 + grain * 0.36) * light, (34 + grain * 0.3) * light);
    }
    const grain = Math.sin(hit.wallX * 68 + hit.mapX * 3.4 + hit.mapY * 6.7) * 11 + Math.sin(x * 0.91 + time) * 2;
    const mortar = Math.abs(hit.wallX - 0.24) < 0.013 || Math.abs(hit.wallX - 0.72) < 0.012 ? 0.62 : 1;
    const damp = (0.86 + grain / 90) * mortar;
    return rgb(103 * light * damp, 94 * light * damp, 79 * light * damp);
  }

  function floorHash(x, y) {
    let value = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return (value ^ (value >>> 16)) >>> 0;
  }

  function drawFloor(horizon, time) {
    const dirX = game.player.dirX; const dirY = game.player.dirY;
    const planeX = -dirY * 0.66; const planeY = dirX * 0.66;
    const ray0X = dirX - planeX; const ray0Y = dirY - planeY;
    const ray1X = dirX + planeX; const ray1Y = dirY + planeY;
    for (let y = Math.max(1, Math.floor(horizon) + 1); y < H; y += 2) {
      const rowDistance = (0.52 * H) / (y - horizon);
      const stepX = rowDistance * (ray1X - ray0X) / W;
      const stepY = rowDistance * (ray1Y - ray0Y) / W;
      let worldX = game.player.x + rowDistance * ray0X;
      let worldY = game.player.y + rowDistance * ray0Y;
      for (let x = 0; x < W; x += 2) {
        const tileX = Math.floor(worldX); const tileY = Math.floor(worldY);
        const localX = worldX - tileX; const localY = worldY - tileY;
        const brightTile = (tileX + tileY) % 2 === 0;
        const tileSeed = floorHash(tileX + 971, tileY - 181);
        const gritSeed = floorHash(Math.floor(worldX * 8), Math.floor(worldY * 8));
        const grit = ((gritSeed & 15) - 7) * 1.25;
        const grout = Math.min(localX, 1 - localX, localY, 1 - localY) < 0.028;
        const crackShift = ((tileSeed >>> 8) & 255) / 255;
        const crackSlope = (((tileSeed >>> 16) & 255) / 255 - 0.5) * 0.55;
        const crack = (tileSeed & 3) === 0 && localX > 0.12 && localX < 0.88
          && Math.abs(localY - (0.2 + crackShift * 0.6 + (localX - 0.5) * crackSlope)) < 0.018;
        const dx = worldX - game.player.x; const dy = worldY - game.player.y;
        const distance = Math.hypot(dx, dy);
        const facing = distance ? (dx * dirX + dy * dirY) / distance : 1;
        const light = 0.26 + lightingFor(distance, facing, time) * 0.74;
        let value = (brightTile ? 150 : 54) + grit;
        if (grout) value = brightTile ? 22 : 15;
        else if (crack) value *= 0.42;
        else if ((gritSeed & 63) === 0) value *= 0.68;
        else if ((gritSeed & 31) === 1) value += 13;
        ctx.fillStyle = rgb(value * light, value * 0.95 * light, value * 0.77 * light);
        ctx.fillRect(x, y, 2, 2);
        worldX += stepX * 2;
        worldY += stepY * 2;
      }
    }
  }

  function drawWainscotColumn(hit, x, horizon, lineHeight, end, light) {
    if (hit.tile !== "#" || lineHeight < 10) return;
    const panelTop = Math.floor(horizon + lineHeight * 0.17);
    if (panelTop >= end) return;
    const shade = clamp(0.2 + light * 0.25, 0.2, 0.48);
    ctx.fillStyle = `rgba(57,29,21,${shade})`;
    ctx.fillRect(x, panelTop, 1, end - panelTop + 1);
    const panelEdge = Math.abs(hit.wallX * 4 - Math.round(hit.wallX * 4)) < 0.035;
    if (panelEdge) {
      ctx.fillStyle = `rgba(9,8,7,${0.28 + light * 0.12})`;
      ctx.fillRect(x, panelTop, 1, end - panelTop + 1);
    }
    ctx.fillStyle = `rgba(163,111,65,${0.08 + light * 0.14})`;
    ctx.fillRect(x, panelTop, 1, Math.max(1, Math.floor(lineHeight * 0.018)));
  }

  function drawRoomDoorColumn(hit, x, horizon, lineHeight, start, end, light) {
    const kind = game.decorDoors.get(`${hit.mapX},${hit.mapY}`);
    if (!kind || lineHeight < 13) return;
    const u = hit.wallX;
    if (u < 0.1 || u > 0.9) return;
    const top = Math.floor(start + lineHeight * 0.06);
    const bottom = Math.min(end, Math.floor(horizon + lineHeight * 0.49));
    const height = Math.max(1, bottom - top);
    const frame = u < 0.22 || u > 0.78;
    const doorLight = clamp(light * 0.8 + 0.16, 0.1, 0.9);
    let wood;
    if (frame) wood = [27, 16, 14];
    else if (kind === "boarded") {
      const stripe = Math.floor(u * 17) % 3;
      wood = stripe === 0 ? [69, 37, 26] : stripe === 1 ? [88, 47, 31] : [55, 30, 24];
    } else {
      const stripe = Math.floor(u * 15) % 3;
      wood = stripe === 0 ? [74, 41, 29] : stripe === 1 ? [103, 57, 36] : [62, 34, 26];
    }
    ctx.fillStyle = rgb(wood[0] * doorLight, wood[1] * doorLight, wood[2] * doorLight);
    ctx.fillRect(x, top, 1, height);

    if (kind === "boarded" && u > 0.22 && u < 0.78) {
      for (const band of [0.28, 0.55, 0.8]) {
        const boardY = Math.floor(top + height * band);
        ctx.fillStyle = `rgba(15,9,8,${0.55 * doorLight})`;
        ctx.fillRect(x, boardY, 1, Math.max(1, Math.floor(height * 0.045)));
        ctx.fillStyle = `rgba(150,93,55,${0.22 * doorLight})`;
        ctx.fillRect(x, boardY + 1, 1, Math.max(1, Math.floor(height * 0.018)));
      }
    } else if (kind === "old" && u > 0.68 && u < 0.73) {
      ctx.fillStyle = rgb(194 * doorLight, 147 * doorLight, 66 * doorLight);
      ctx.fillRect(x, top + Math.floor(height * 0.55), 1, Math.max(2, Math.floor(height * 0.035)));
    }
  }

  function drawWalls(horizon, time) {
    const dirX = game.player.dirX; const dirY = game.player.dirY;
    const planeX = -dirY * 0.66; const planeY = dirX * 0.66;
    for (let x = 0; x < W; x += 1) {
      const cameraX = 2 * x / W - 1;
      const rayX = dirX + planeX * cameraX;
      const rayY = dirY + planeY * cameraX;
      const hit = castRay(rayX, rayY);
      const distance = hit.distance;
      game.depth[x] = distance;
      const lineHeight = Math.min(H * 3, Math.floor(H / distance));
      const start = Math.floor(horizon - lineHeight / 2);
      const end = Math.floor(horizon + lineHeight / 2);
      const facing = rayX * dirX + rayY * dirY;
      const light = lightingFor(distance, facing, time, hit.side);
      if (hit.tile !== "D" && wallTexture.complete && wallTexture.naturalWidth > 0) {
        const textureX = clamp(Math.floor(hit.wallX * wallTexture.naturalWidth), 0, wallTexture.naturalWidth - 1);
        ctx.drawImage(wallTexture, textureX, 0, 1, wallTexture.naturalHeight, x, start, 1, lineHeight);
        const textureLight = clamp(light * 0.53, 0.012, 0.53);
        ctx.fillStyle = `rgba(0,0,0,${1 - textureLight})`;
        ctx.fillRect(x, start, 1, end - start + 1);
        ctx.fillStyle = "rgba(27,35,22,.18)";
        ctx.fillRect(x, start, 1, end - start + 1);
      } else {
        ctx.fillStyle = wallColor(hit, light, x, time);
        ctx.fillRect(x, start, 1, end - start + 1);
      }
      drawWainscotColumn(hit, x, horizon, lineHeight, end, light);
      if (hit.tile === "#") drawRoomDoorColumn(hit, x, horizon, lineHeight, start, end, light);
      if (hit.tile === "D") {
        const mark = hit.wallX > 0.43 && hit.wallX < 0.57;
        if (mark && end - start > 35) {
          ctx.fillStyle = rgb(142 * light, 95 * light, 50 * light);
          ctx.fillRect(x, start + lineHeight * 0.3, 1, Math.max(1, lineHeight * 0.018));
          ctx.fillRect(x, start + lineHeight * 0.66, 1, Math.max(1, lineHeight * 0.018));
        }
      }
      if (Math.abs(hit.wallX - 0.24) < 0.015 && end - start > 55) {
        ctx.fillStyle = `rgba(8,8,7,${clamp(0.34 * (1 - distance / 14), 0.02, 0.2)})`;
        ctx.fillRect(x, start + lineHeight * 0.5, 1, Math.max(1, lineHeight * 0.012));
      }
    }
  }

  function drawMatron() {
    // Block-painted apparition: a hollow-eyed keeper wrapped in a ragged funeral veil.
    ctx.fillStyle = "rgba(0,0,0,.72)";
    ctx.beginPath(); ctx.ellipse(50, 152, 41, 7, 0, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "#101111";
    ctx.fillRect(26, 42, 48, 69);
    ctx.fillRect(20, 57, 60, 63);
    ctx.fillRect(15, 70, 16, 43);
    ctx.fillRect(72, 66, 15, 48);
    ctx.fillRect(19, 109, 62, 22);
    ctx.fillRect(22, 128, 14, 16);
    ctx.fillRect(43, 126, 14, 23);
    ctx.fillRect(65, 128, 14, 16);

    ctx.fillStyle = "#342b27";
    ctx.fillRect(33, 63, 34, 48);
    ctx.fillRect(28, 78, 44, 27);
    ctx.fillStyle = "#55463b";
    ctx.fillRect(39, 73, 22, 38);
    ctx.fillRect(35, 88, 30, 18);
    ctx.fillStyle = "#201b1a";
    ctx.fillRect(23, 89, 7, 30);
    ctx.fillRect(71, 86, 7, 33);

    ctx.fillStyle = "#080909";
    ctx.fillRect(17, 17, 66, 39);
    ctx.fillRect(23, 8, 54, 20);
    ctx.fillRect(31, 2, 39, 13);
    ctx.fillRect(12, 29, 15, 54);
    ctx.fillRect(74, 27, 15, 58);
    ctx.fillRect(20, 50, 11, 34);
    ctx.fillRect(70, 47, 11, 39);

    ctx.fillStyle = "#756d5c";
    ctx.fillRect(29, 26, 42, 34);
    ctx.fillRect(25, 34, 50, 22);
    ctx.fillStyle = "#b7ab8b";
    ctx.fillRect(35, 29, 30, 25);
    ctx.fillRect(40, 24, 20, 7);
    ctx.fillRect(32, 35, 5, 17);
    ctx.fillRect(64, 34, 5, 18);
    ctx.fillStyle = "#494236";
    ctx.fillRect(29, 51, 8, 9);
    ctx.fillRect(64, 48, 8, 12);

    ctx.fillStyle = "#050506";
    ctx.fillRect(33, 37, 15, 11);
    ctx.fillRect(54, 37, 15, 11);
    ctx.save();
    ctx.shadowColor = "#c51813"; ctx.shadowBlur = 10;
    ctx.fillStyle = "#b82018";
    ctx.fillRect(38, 40, 7, 6);
    ctx.fillRect(57, 40, 8, 6);
    ctx.restore();
    ctx.fillStyle = "#ffe1a0";
    ctx.fillRect(40, 41, 3, 3);
    ctx.fillRect(59, 41, 3, 3);

    ctx.fillStyle = "#080606";
    ctx.fillRect(40, 52, 20, 17);
    ctx.fillRect(45, 68, 11, 5);
    ctx.fillStyle = "#e4d6b5";
    ctx.fillRect(41, 52, 6, 4);
    ctx.fillRect(53, 52, 6, 4);
    ctx.fillRect(45, 64, 5, 3);
    ctx.fillRect(52, 64, 5, 3);
    ctx.fillStyle = "#3b2a25";
    ctx.fillRect(49, 26, 4, 7);
    ctx.fillRect(46, 31, 3, 7);
    ctx.fillRect(53, 45, 3, 8);

    ctx.fillStyle = "rgba(161,157,133,.58)";
    ctx.fillRect(8, 119, 10, 7);
    ctx.fillRect(5, 128, 7, 6);
    ctx.fillRect(82, 116, 9, 8);
    ctx.fillRect(89, 126, 6, 6);
    ctx.fillRect(32, 142, 7, 5);
    ctx.fillRect(60, 145, 9, 4);
  }

  function drawWarden() {
    // The Warden is a taller, faceless shadow with a broken mask and a dead lantern.
    ctx.fillStyle = "rgba(0,0,0,.76)";
    ctx.beginPath(); ctx.ellipse(50, 152, 44, 8, 0, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "#0b0d0e";
    ctx.fillRect(26, 45, 48, 76);
    ctx.fillRect(18, 58, 64, 65);
    ctx.fillRect(13, 68, 20, 52);
    ctx.fillRect(68, 65, 20, 57);
    ctx.fillRect(21, 114, 18, 27);
    ctx.fillRect(42, 117, 17, 33);
    ctx.fillRect(63, 112, 18, 29);
    ctx.fillStyle = "#252827";
    ctx.fillRect(34, 68, 31, 47);
    ctx.fillRect(29, 80, 42, 26);
    ctx.fillRect(37, 91, 28, 15);
    ctx.fillStyle = "#171919";
    ctx.fillRect(17, 81, 9, 34);
    ctx.fillRect(75, 77, 9, 40);

    ctx.fillStyle = "#050707";
    ctx.fillRect(16, 17, 68, 40);
    ctx.fillRect(23, 8, 55, 19);
    ctx.fillRect(32, 1, 39, 13);
    ctx.fillRect(11, 29, 15, 61);
    ctx.fillRect(76, 27, 15, 63);
    ctx.fillStyle = "#635e50";
    ctx.fillRect(30, 25, 40, 40);
    ctx.fillRect(26, 35, 48, 21);
    ctx.fillStyle = "#aaa185";
    ctx.fillRect(36, 28, 29, 31);
    ctx.fillRect(31, 35, 6, 19);
    ctx.fillRect(64, 33, 6, 20);
    ctx.fillStyle = "#4a463d";
    ctx.fillRect(45, 26, 5, 14);
    ctx.fillRect(47, 39, 4, 14);
    ctx.fillRect(52, 49, 5, 10);

    ctx.fillStyle = "#030405";
    ctx.fillRect(33, 38, 16, 10);
    ctx.fillRect(54, 37, 15, 11);
    ctx.save();
    ctx.shadowColor = "#e31a0f"; ctx.shadowBlur = 12;
    ctx.fillStyle = "#e12a18";
    ctx.fillRect(38, 40, 8, 6);
    ctx.fillRect(58, 39, 8, 7);
    ctx.restore();
    ctx.fillStyle = "#fff0be";
    ctx.fillRect(40, 41, 3, 3);
    ctx.fillRect(60, 40, 3, 3);

    ctx.fillStyle = "#020303";
    ctx.fillRect(38, 53, 27, 20);
    ctx.fillRect(43, 70, 17, 7);
    ctx.fillStyle = "#ddd3b4";
    ctx.fillRect(39, 54, 5, 5);
    ctx.fillRect(48, 54, 5, 4);
    ctx.fillRect(57, 54, 6, 5);
    ctx.fillRect(44, 70, 5, 4);
    ctx.fillRect(54, 70, 5, 4);
    ctx.fillStyle = "#38332c";
    ctx.fillRect(28, 61, 8, 7);
    ctx.fillRect(66, 57, 8, 9);

    ctx.fillStyle = "rgba(113,124,119,.48)";
    ctx.fillRect(5, 110, 11, 7);
    ctx.fillRect(1, 119, 8, 6);
    ctx.fillRect(82, 108, 10, 8);
    ctx.fillRect(90, 119, 7, 6);
    ctx.fillRect(26, 142, 8, 6);
    ctx.fillRect(69, 141, 10, 7);

    ctx.fillStyle = "#171513";
    ctx.fillRect(79, 83, 8, 30);
    ctx.save();
    ctx.shadowColor = "rgba(255,177,54,.9)"; ctx.shadowBlur = 15;
    ctx.fillStyle = "#d79b39";
    ctx.fillRect(81, 78, 12, 16);
    ctx.fillRect(84, 74, 6, 5);
    ctx.fillStyle = "#fff0a1";
    ctx.fillRect(84, 81, 6, 9);
    ctx.restore();
  }

  function drawEnemy(enemy, screenX, centerY, drawW, drawH, transformY, horizon) {
    const left = Math.floor(screenX - drawW / 2);
    const right = Math.ceil(screenX + drawW / 2);
    ctx.save();
    ctx.beginPath();
    for (let x = Math.max(0, left); x < Math.min(W, right); x += 1) {
      if (game.depth[x] > transformY - 0.04) ctx.rect(x, 0, 1, H);
    }
    ctx.clip();
    const sway = Math.sin(game.elapsed * (enemy.mode === "hunt" ? 12 : 3.4) + enemy.sway) * (enemy.mode === "hunt" ? 3.2 : 1.8);
    const float = Math.sin(game.elapsed * 2.4 + enemy.sway) * (enemy.mode === "hunt" ? 3 : 5);
    ctx.translate(screenX + sway, centerY + float);
    ctx.scale(drawW / 100, drawH / 160);
    if (enemy.kind === "matron") drawMatron(); else drawWarden();
    if (enemy.mode === "hunt") {
      ctx.fillStyle = "rgba(130,17,11,.18)";
      ctx.fillRect(-50, -80, 100, 160);
    }
    ctx.restore();
    if (enemy.mode === "hunt" && game.fear > 0.45) {
      const pulse = 0.18 + (Math.sin(game.elapsed * 8) + 1) * 0.1;
      ctx.fillStyle = `rgba(158,28,20,${pulse})`;
      ctx.beginPath(); ctx.arc(screenX - drawW * 0.1, centerY - drawH * 0.22, Math.max(1.2, drawW * 0.025), 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawItem(item, screenX, centerY, size, transformY) {
    const left = Math.floor(screenX - size);
    const right = Math.ceil(screenX + size);
    ctx.save();
    ctx.beginPath();
    for (let x = Math.max(0, left); x < Math.min(W, right); x += 1) {
      if (game.depth[x] > transformY - 0.03) ctx.rect(x, 0, 1, H);
    }
    ctx.clip();
    const glow = item.type === "seal" ? "rgba(171,44,31,.8)" : "rgba(221,173,83,.84)";
    ctx.shadowColor = glow;
    ctx.shadowBlur = Math.max(5, size * 1.25);
    if (item.type === "seal") {
      ctx.translate(screenX, centerY);
      ctx.rotate(Math.sin(game.elapsed * 1.8 + item.x) * 0.12);
      ctx.fillStyle = "#a54031";
      ctx.beginPath(); ctx.moveTo(0, -size * 0.72); ctx.lineTo(size * 0.54, 0); ctx.lineTo(0, size * 0.72); ctx.lineTo(-size * 0.54, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#e0bd79"; ctx.lineWidth = Math.max(1, size * 0.08); ctx.stroke();
      ctx.fillStyle = "#e3c478"; ctx.beginPath(); ctx.arc(0, 0, size * 0.14, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = "#d2ae63"; ctx.lineWidth = Math.max(2, size * 0.12); ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(screenX - size * 0.05, centerY - size * 0.34, size * 0.24, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(screenX - size * 0.05, centerY - size * 0.1); ctx.lineTo(screenX + size * 0.36, centerY + size * 0.5); ctx.lineTo(screenX + size * 0.08, centerY + size * 0.5); ctx.moveTo(screenX + size * 0.21, centerY + size * 0.28); ctx.lineTo(screenX + size * 0.47, centerY + size * 0.28); ctx.stroke();
    }
    ctx.restore();
  }

  function drawSprites(horizon) {
    const sprites = [];
    for (const item of game.items) if (!item.taken) sprites.push({ type: "item", object: item, x: item.x, y: item.y });
    for (const enemy of game.enemies) sprites.push({ type: "enemy", object: enemy, x: enemy.x, y: enemy.y });
    sprites.sort((a, b) => Math.hypot(b.x - game.player.x, b.y - game.player.y) - Math.hypot(a.x - game.player.x, a.y - game.player.y));
    for (const sprite of sprites) {
      const transformed = getCameraTransform(sprite);
      if (transformed.z <= 0.12 || transformed.z > 20) continue;
      const screenX = Math.floor((W / 2) * (1 + transformed.x / transformed.z));
      const projection = H / transformed.z;
      if (sprite.type === "enemy") {
        const drawH = projection * 1.85;
        const drawW = drawH * 0.68;
        const centerY = horizon + projection * (0.5 - 0.925);
        drawEnemy(sprite.object, screenX, centerY, drawW, drawH, transformed.z, horizon);
      } else {
        const size = Math.max(3, projection * 0.17);
        const centerY = horizon + projection * (0.5 - 0.2);
        drawItem(sprite.object, screenX, centerY, size, transformed.z);
      }
    }
  }

  function renderWorld(timestamp) {
    const time = timestamp / 1000;
    const movementBob = game.phase === "playing" ? Math.sin(game.bob) * (held.size ? 2.3 : 0) : Math.sin(time * 0.55) * 0.5;
    const horizon = H * 0.49 + movementBob;
    const ceiling = ctx.createLinearGradient(0, 0, 0, horizon);
    ceiling.addColorStop(0, "#030504");
    ceiling.addColorStop(0.72, "#11120f");
    ceiling.addColorStop(1, "#29241d");
    ctx.fillStyle = ceiling;
    ctx.fillRect(0, 0, W, horizon);
    const floor = ctx.createLinearGradient(0, horizon, 0, H);
    floor.addColorStop(0, "#171511");
    floor.addColorStop(1, "#030403");
    ctx.fillStyle = floor;
    ctx.fillRect(0, horizon, W, H - horizon);
    drawFloor(horizon, time);
    drawWalls(horizon, time);
    drawSprites(horizon);
    const pulse = game.phase === "playing" ? game.fear * 0.09 : 0.025;
    const shade = ctx.createRadialGradient(W / 2, horizon, 10, W / 2, horizon, W * 0.76);
    shade.addColorStop(0, "rgba(0,0,0,0)");
    shade.addColorStop(0.56, `rgba(0,0,0,${pulse})`);
    shade.addColorStop(1, "rgba(0,0,0,.38)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  }

  function drawMap() {
    if (!game.mapVisible || !game.map.length) return;
    const size = Math.min(mapCanvas.width, mapCanvas.height);
    const cell = size / SIZE;
    mapCtx.clearRect(0, 0, size, size);
    mapCtx.fillStyle = "#0b0c0a";
    mapCtx.fillRect(0, 0, size, size);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const tile = game.map[y][x];
        mapCtx.fillStyle = tile === "#" ? "#4b463d" : tile === "D" ? "#8b392d" : "#1c1b16";
        mapCtx.fillRect(x * cell, y * cell, cell - 1, cell - 1);
      }
    }
    for (const item of game.items) {
      if (item.taken) continue;
      mapCtx.fillStyle = item.type === "seal" ? "#c44a3a" : "#d0ad63";
      mapCtx.beginPath(); mapCtx.arc(item.x * cell, item.y * cell, cell * 0.24, 0, Math.PI * 2); mapCtx.fill();
    }
    for (const enemy of game.enemies) {
      mapCtx.fillStyle = enemy.mode === "hunt" ? "#ff3f2e" : "#a92d23";
      mapCtx.beginPath(); mapCtx.arc(enemy.x * cell, enemy.y * cell, cell * 0.26, 0, Math.PI * 2); mapCtx.fill();
    }
    const px = game.player.x * cell; const py = game.player.y * cell;
    mapCtx.save(); mapCtx.translate(px, py); mapCtx.rotate(Math.atan2(game.player.dirY, game.player.dirX));
    mapCtx.fillStyle = "#efe2bd"; mapCtx.beginPath(); mapCtx.moveTo(cell * 0.42, 0); mapCtx.lineTo(-cell * 0.3, -cell * 0.24); mapCtx.lineTo(-cell * 0.2, 0); mapCtx.lineTo(-cell * 0.3, cell * 0.24); mapCtx.closePath(); mapCtx.fill(); mapCtx.restore();
  }

  function prepareMenuPreview() {
    game.menuTime = 0;
    game.menuYaw = 0;
    const route = findPath(game.player.x, game.player.y, game.exit.x + 0.5, game.exit.y + 0.5);
    const occupied = new Set(game.items.map((item) => `${Math.floor(item.x)},${Math.floor(item.y)}`));
    occupied.add(`${Math.floor(game.player.x)},${Math.floor(game.player.y)}`);

    for (let index = 0; index < game.enemies.length; index += 1) {
      const enemy = game.enemies[index];
      const preferred = Math.min(index === 0 ? 4 : 10, route.length - 2);
      let spawn = null;
      for (let step = preferred; step < Math.min(route.length - 1, preferred + 5); step += 1) {
        const cell = route[step];
        const id = `${cell.x},${cell.y}`;
        if (!occupied.has(id)) { spawn = cell; occupied.add(id); break; }
      }
      if (!spawn) continue;
      enemy.x = spawn.x + 0.5;
      enemy.y = spawn.y + 0.5;
      enemy.mode = index === 0 ? "hunt" : "patrol";
      enemy.menuStopDistance = index === 0 ? 2.05 : 3.2;
      enemy.menuSpeed = index === 0 ? 0.32 : 0.22;
      enemy.menuPath = findPath(enemy.x, enemy.y, game.player.x, game.player.y);
      enemy.menuPathIndex = 1;
      enemy.menuRepathAt = 0;
    }
  }

  function updateMenuPreview(dt) {
    game.menuTime += dt;
    game.elapsed += dt;

    const sway = reducedMotion
      ? Math.sin(game.menuTime * 0.12) * 0.06
      : Math.sin(game.menuTime * 0.22) * 0.55 + Math.sin(game.menuTime * 0.57) * 0.08;
    const turn = (sway - game.menuYaw) * Math.min(1, dt * (reducedMotion ? 0.22 : 0.72));
    rotatePlayer(turn);
    game.menuYaw += turn;

    for (const enemy of game.enemies) {
      const distance = Math.hypot(enemy.x - game.player.x, enemy.y - game.player.y);
      if (distance <= (enemy.menuStopDistance || 2.8)) continue;
      if (game.menuTime >= enemy.menuRepathAt || !enemy.menuPath?.length) {
        enemy.menuPath = findPath(enemy.x, enemy.y, game.player.x, game.player.y);
        enemy.menuPathIndex = enemy.menuPath.length > 1 ? 1 : 0;
        enemy.menuRepathAt = game.menuTime + 1.6;
      }
      const cell = enemy.menuPath[enemy.menuPathIndex];
      if (!cell) continue;
      const targetX = cell.x + 0.5;
      const targetY = cell.y + 0.5;
      const dx = targetX - enemy.x;
      const dy = targetY - enemy.y;
      const distanceToWaypoint = Math.hypot(dx, dy);
      if (distanceToWaypoint < 0.18) {
        enemy.menuPathIndex += 1;
        continue;
      }
      const previewSpeed = enemy.menuSpeed * (reducedMotion ? 0.35 : 1);
      const step = Math.min(distanceToWaypoint, previewSpeed * dt);
      moveActor(enemy, dx / distanceToWaypoint * step, dy / distanceToWaypoint * step, 0.2);
    }
  }

  function update(dt) {
    if (game.phase === "title") {
      updateMenuPreview(dt);
      return;
    }
    if (game.phase !== "playing") return;
    game.elapsed += dt;
    updatePlayer(dt);
    game.hudTimer += dt;
    updateHud();
    if (game.mapVisible) drawMap();
  }

  function frame(timestamp) {
    const dt = game.lastFrame ? Math.min(0.045, (timestamp - game.lastFrame) / 1000) : 0.016;
    game.lastFrame = timestamp;
    update(dt);
    renderWorld(timestamp);
    window.requestAnimationFrame(frame);
  }

  function startPointerLock() {
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    try {
      const result = canvas.requestPointerLock?.();
      result?.catch?.(() => {});
    } catch (_error) { /* Mouse drag fallback is supported. */ }
  }

  function actionForKey(key) {
    const normalized = key.toLowerCase();
    if (normalized === "w" || key === "ArrowUp") return "forward";
    if (normalized === "s" || key === "ArrowDown") return "backward";
    if (normalized === "a") return "left";
    if (normalized === "d") return "right";
    if (key === "ArrowLeft") return "turn-left";
    if (key === "ArrowRight") return "turn-right";
    if (key === "Shift") return "sprint";
    return null;
  }

  window.addEventListener("keydown", (event) => {
    const key = event.key || "";
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) event.preventDefault();
    if (key === "Escape") {
      if (game.phase === "playing") pauseGame();
      else if (game.phase === "paused") resumeGame();
      return;
    }
    const lower = key.toLowerCase();
    if (!event.repeat && lower === "e") { interact(); return; }
    if (!event.repeat && lower === "f") { toggleFlashlight(); return; }
    if (!event.repeat && lower === "m") { toggleMap(); return; }
    const action = actionForKey(key);
    if (action && game.phase === "playing") held.add(action);
  });

  window.addEventListener("keyup", (event) => {
    const action = actionForKey(event.key);
    if (action) held.delete(action);
  });

  canvas.addEventListener("pointerdown", (event) => {
    if (game.phase !== "playing") return;
    if (event.pointerType === "touch") {
      event.preventDefault();
      pointer.active = true;
      pointer.touch = true;
      pointer.id = event.pointerId;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      canvas.setPointerCapture?.(event.pointerId);
    } else if (event.pointerType === "mouse" && !document.pointerLockElement) {
      pointer.active = true;
      pointer.touch = false;
      pointer.id = event.pointerId;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      startPointerLock();
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    if (game.phase !== "playing") return;
    if (document.pointerLockElement === canvas) {
      rotatePlayer(event.movementX * 0.0025);
      return;
    }
    if (!pointer.active || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    pointer.x = event.clientX; pointer.y = event.clientY;
    rotatePlayer(dx * (pointer.touch ? 0.006 : 0.004));
  });

  function releasePointer(event) {
    if (pointer.id === event.pointerId) { pointer.active = false; pointer.id = null; }
  }
  canvas.addEventListener("pointerup", releasePointer);
  canvas.addEventListener("pointercancel", releasePointer);
  canvas.addEventListener("pointerleave", (event) => { if (!pointer.touch) releasePointer(event); });

  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement !== canvas) pointer.active = false;
  });

  for (const button of document.querySelectorAll("[data-key]")) {
    const action = button.dataset.key;
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture?.(event.pointerId);
      held.add(action);
    });
    const release = (event) => { event.preventDefault(); held.delete(action); };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  }

  for (const button of document.querySelectorAll("[data-action]")) {
    const action = button.dataset.action;
    if (action === "run") {
      button.addEventListener("pointerdown", (event) => { event.preventDefault(); held.add("sprint"); });
      const release = (event) => { event.preventDefault(); held.delete("sprint"); };
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", release);
      button.addEventListener("lostpointercapture", release);
    } else {
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        if (action === "interact") interact();
        if (action === "torch") toggleFlashlight();
      });
    }
  }

  ui.start.addEventListener("click", startGame);
  ui.resume.addEventListener("click", resumeGame);
  ui.restart.addEventListener("click", startGame);
  ui.again.addEventListener("click", startGame);
  ui.mainMenu.addEventListener("click", returnToMainMenu);
  ui.endingMenu.addEventListener("click", returnToMainMenu);
  ui.pauseToggle.addEventListener("click", pauseGame);
  ui.mapToggle.addEventListener("click", () => toggleMap());
  ui.mapClose.addEventListener("click", () => toggleMap(false));
  document.addEventListener("visibilitychange", () => { if (document.hidden && game.phase === "playing") pauseGame(); });
  document.addEventListener("fullscreenchange", () => {
    resizeCanvas();
    if (!document.fullscreenElement && game.phase === "playing") pauseGame();
  });

  function resizeCanvas() {
    const bounds = stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scale = Math.min(1, 420 / bounds.width, 280 / bounds.height);
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingEnabled = false;
      W = width;
      H = height;
      game.depth = new Float32Array(W);
    }
  }

  window.addEventListener("resize", resizeCanvas);

  function resetTitleScene() {
    buildMaze();
    game.phase = "title";
    game.elapsed = 0;
    game.flashlight = true;
    game.battery = 1;
    prepareMenuPreview();
  }

  resizeCanvas();
  resetTitleScene();
  window.requestAnimationFrame(frame);
})();

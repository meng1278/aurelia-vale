// Aurelia Vale — The Seven Starshards.
// A complete open-world pilgrimage in one valley: explore on foot or
// horseback, talk to the vale's people, gather seven fallen Starshards
// from seven landmarks, and wake the Sunspire. Original code, art and
// music; no libraries, no network, no assets.
import { WORLD, LANDMARKS, NPC_DEFS, buildWorld, biomeAt, waterAt, roadDist, landmark } from './world.js';
import { makeRng, clamp, dist } from './noise.js';
import { draw, layoutButtons, sunElev } from './render.js';
import { SoundBank } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 20261224;
const shot = params.get('shot');
const sound = new SoundBank();

let W = 1280, H = 720, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
}
window.addEventListener('resize', resize);
resize();

const SAVE_KEY = 'aurelia-vale-save-v2';
const LEGACY_SAVE_KEY = 'aurelia-vale-save-v1';
const BACKUP_KEY = 'aurelia-vale-save-backup';

function freshState() {
  const world = buildWorld(seed);
  const rng = makeRng(seed ^ 0x9e3779b9);
  const animals = [];
  for (let i = 0; i < 16; i++) {
    let x, y, tries = 0;
    do { x = 300 + rng() * (WORLD.w - 600); y = 300 + rng() * (WORLD.h - 600); tries++; }
    while (waterAt(x, y) && tries < 40);
    animals.push({
      kind: i < 9 ? 'deer' : 'rabbit', x, y, homeX: x, homeY: y,
      face: rng() < 0.5 ? -1 : 1, moving: false, seed: rng(), wanderT: rng() * 4, tx: x, ty: y,
    });
  }
  const wisps = [];
  const wispHomes = [[3080, 2060], [1380, 1500], [1760, 2280], [600, 420]];
  for (const [hx, hy] of wispHomes) {
    for (let i = 0; i < 3; i++) {
      wisps.push({
        x: hx + (rng() - 0.5) * 340, y: hy + (rng() - 0.5) * 260, homeX: hx, homeY: hy,
        hp: 2, maxHp: 2, seed: rng(), flash: 0, hurtT: 0, vx: 0, vy: 0,
      });
    }
  }
  const birds = Array.from({ length: 9 }, () => ({
    x: rng() * WORLD.w, y: rng() * WORLD.h, vx: 26 + rng() * 30, vy: (rng() - 0.5) * 14, seed: rng(),
  }));
  return {
    seed, world, rng,
    screen: 'title',
    time: 0, dayT: 0.34, weather: 'clear', weatherT: 55,
    player: {
      x: 820, y: 2110, vx: 0, vy: 0, face: 1, angle: -Math.PI / 2, moving: false,
      hp: 5, maxHp: 5, stamina: 1, swingT: 0, swingCd: 0, invulnT: 0, swim: false, mounted: false,
    },
    horse: { x: 940, y: 2170, face: -1, moving: false, gallop: false },
    npcs: NPC_DEFS.map((d, i) => ({ ...d, homeX: d.x, homeY: d.y, face: i % 2 ? -1 : 1, moving: false, seed: rng(), wanderT: rng() * 5, tx: d.x, ty: d.y })),
    animals, wisps, birds,
    particles: [], floaters: [],
    cam: { x: 820, y: 2060, zoom: 1 },
    keys: new Set(), mouse: { x: W / 2, y: H / 2 },
    questStage: 0, shards: 0, shardIds: new Set(), coins: 0, petals: 0, braziersLit: 0,
    questTitle: '', questText: '', objective: null, placeName: 'Port Lumen',
    prompt: null, promptAction: null, promptPos: null, dialogue: null,
    confirmNew: false, confirmUntil: 0, started: false, flash: 0,
    hintStage: 0, autosaveT: 0, prevScreen: 'title',
    toast: '', toastT: 0, discovered: new Set(['lumen']),
    stats: { time: 0, wisps: 0, distance: 0 },
    hasSave: false, won: false, stepT: 0, gallopT: 0, splashT: 0,
  };
}

let state = freshState();

// One memory per shard, readable in any collection order.
const MEMORIES = {
  grove: 'A pink petal. Someone tucked it behind Pip’s ear. ✦',
  falls: 'A voice above the falls. “Count to seven. I’ll be home.” ✦',
  frost: 'Three sparks in the snow. A small hand in a woollen glove. ✦',
  farm: 'Two cups on the sill. One warm, one waiting. ✦',
  observ: 'A logbook entry. “Last watch before I take my boy fishing.” ✦',
  arch: 'Pip’s laugh echoes through the ribs. Someone laughs back. ✦',
  ruins: 'A keeper held the tower door until the last child was safe. ✦',
};

// ---------------------------------------------------------------- quest
function nearestShard() {
  let best = null, bestD = 1e18;
  for (const p of state.world.pickups) {
    if (p.kind !== 'shard' || p.taken) continue;
    const d = dist(state.player.x, state.player.y, p.x, p.y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}
function updateQuest() {
  if (state.questStage === 0) {
    state.questTitle = '✦ The Missing Name';
    state.questText = 'WASD to move. Press E to speak with Elder Mira.';
    const mira = state.npcs[0];
    state.objective = { x: mira.x, y: mira.y, name: 'Elder Mira' };
  } else if (state.questStage === 1) {
    state.questTitle = `✦ Starshards ${state.shards} / 7`;
    state.questText = state.shards === 0
      ? 'Cross the footbridge to Moonpetal Grove. Walk into the gold shard.'
      : 'Gather the fallen shards at the seven landmarks. M opens the map.';
    const s = nearestShard();
    if (s) {
      const l = landmark(s.id);
      state.objective = { x: s.x, y: s.y, name: l.name };
    }
  } else if (state.questStage === 2) {
    state.questTitle = '✦ The Seventh Memory';
    state.questText = 'Her name was Elia. Carry the shards to the Sunspire altar (E).';
    const t = landmark('sunspire');
    state.objective = { x: t.x + 86, y: t.y + 52, name: 'Sunspire Altar' };
  } else {
    state.questTitle = '✦ Dawn over Aurelia';
    state.questText = 'Pip remembers Elia. Visit him in Port Lumen.';
    state.objective = null;
  }
}
function toast(str) {
  state.toast = str; state.toastT = 3.2;
  statusEl.textContent = str;
}
function floater(x, y, str, color = '#fff6e0', size = 17) {
  state.floaters.push({ x, y, str, color, size, life: 1.5 });
}
function burst(x, y, color, n = 16, speed = 130, r = 3.4) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.85);
    state.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 46,
      life: 0.55 + Math.random() * 0.55, maxLife: 1.1, r: r * (0.6 + Math.random() * 0.8),
      color, gravity: 190,
    });
  }
}

// ---------------------------------------------------------------- save
// v2 saves are versioned and validated field by field; a v1 save (no
// version field, counts stored beside ids) migrates with defaults, and
// counts are always re-derived from ids/flags so they cannot desync.
const SHARD_IDS = new Set(LANDMARKS.filter((l) => l.shard).map((l) => l.id));
const num = (v, dflt, lo, hi) => (Number.isFinite(v) ? clamp(v, lo, hi) : dflt);
function save() {
  if (shot || !state.started) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      version: 2, seed,
      x: state.player.x, y: state.player.y, hp: state.player.hp,
      hx: state.horse.x, hy: state.horse.y,
      questStage: state.questStage, shardIds: [...state.shardIds],
      coins: state.coins, petals: state.petals,
      litBraziers: state.world.braziers.map((b) => b.lit),
      taken: state.world.pickups.map((p) => p.taken),
      dayT: state.dayT, stats: state.stats, won: state.won,
      discovered: [...state.discovered],
    }));
  } catch { /* private mode: play on without saving */ }
}
function readSaveRaw() {
  try {
    return localStorage.getItem(SAVE_KEY) || localStorage.getItem(LEGACY_SAVE_KEY);
  } catch { return null; }
}
function loadSave() {
  try {
    const raw = readSaveRaw();
    if (!raw) return false;
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return false;
    if (s.version !== undefined && s.version !== 2) return false;
    if (s.version === 2 && s.seed !== undefined && s.seed !== seed) return false;
    state.player.x = num(s.x, 820, 90, WORLD.w - 90);
    state.player.y = num(s.y, 2110, 90, WORLD.h - 90);
    state.player.hp = Math.round(num(s.hp, 5, 1, state.player.maxHp));
    state.horse.x = num(s.hx, 940, 90, WORLD.w - 90);
    state.horse.y = num(s.hy, 2170, 90, WORLD.h - 90);
    state.shardIds = new Set((Array.isArray(s.shardIds) ? s.shardIds : []).filter((id) => SHARD_IDS.has(id)));
    state.shards = state.shardIds.size;
    state.won = state.shards === 7 && !!s.won;
    state.questStage = state.won ? 3 : state.shards === 7 ? 2
      : (state.shards > 0 || num(s.questStage, 0, 0, 3) >= 1) ? 1 : 0;
    state.coins = Math.max(0, Math.floor(num(s.coins, 0, 0, 1e9)));
    state.petals = Math.min(12, Math.max(0, Math.floor(num(s.petals, 0, 0, 1e9))));
    (Array.isArray(s.litBraziers) ? s.litBraziers : []).forEach((lit, i) => {
      if (state.world.braziers[i]) state.world.braziers[i].lit = !!lit;
    });
    state.braziersLit = state.world.braziers.filter((b) => b.lit).length;
    (Array.isArray(s.taken) ? s.taken : []).forEach((taken, i) => {
      if (state.world.pickups[i]) state.world.pickups[i].taken = !!taken;
    });
    // Shard pickups follow shardIds, never the taken array.
    for (const pk of state.world.pickups) {
      if (pk.kind === 'shard') pk.taken = state.shardIds.has(pk.id);
    }
    state.dayT = num(s.dayT, 0.34, 0, 0.999);
    if (s.stats && typeof s.stats === 'object') {
      state.stats = {
        time: num(s.stats.time, 0, 0, 1e9),
        wisps: Math.max(0, Math.floor(num(s.stats.wisps, 0, 0, 1e9))),
        distance: num(s.stats.distance, 0, 0, 1e12),
      };
    }
    if (Array.isArray(s.discovered)) {
      state.discovered = new Set(s.discovered.filter((id) => LANDMARKS.some((l) => l.id === id)));
      state.discovered.add('lumen');
    }
    state.cam.x = state.player.x; state.cam.y = state.player.y;
    return true;
  } catch { return false; }
}
state.hasSave = !shot && !!readSaveRaw();

// ---------------------------------------------------------------- input
const MOVE_KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  state.keys.add(e.code);
  sound.unlock();
  if (state.screen === 'title') {
    if (e.code === 'Enter' || e.code === 'Space') startGame(state.hasSave);
    return;
  }
  if (e.code === 'KeyM' || e.code === 'Tab') {
    if (state.screen === 'map') state.screen = state.started ? 'play' : 'title';
    else if (state.screen === 'play') { state.prevScreen = 'play'; state.screen = 'map'; }
    sound.uiClick(); return;
  }
  if (e.code === 'KeyH') {
    if (state.screen === 'help') state.screen = state.prevScreen;
    else { state.prevScreen = state.screen; state.screen = 'help'; }
    sound.uiClick(); return;
  }
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (state.screen === 'play') { state.prevScreen = 'play'; state.screen = 'pause'; }
    else if (state.screen === 'pause' || state.screen === 'map' || state.screen === 'help') {
      state.screen = state.screen === 'pause' ? 'play' : state.prevScreen;
    }
    sound.uiClick(); return;
  }
  if (e.code === 'KeyN') { toast(sound.toggleMute() ? 'Music off' : 'Music on'); return; }
  if (state.screen !== 'play') return;
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyF' || e.code === 'Space') swing();
});
window.addEventListener('keyup', (e) => state.keys.delete(e.code));
// Losing focus must not leave keys stuck or the world running unattended.
function suspend() {
  state.keys.clear();
  if (shot || !state.started) return;
  if (state.screen === 'play') { state.prevScreen = 'play'; state.screen = 'pause'; }
  save();
}
window.addEventListener('blur', suspend);
window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
canvas.addEventListener('mousemove', (e) => { state.mouse.x = e.clientX; state.mouse.y = e.clientY; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  state.cam.zoom = clamp(state.cam.zoom * (e.deltaY < 0 ? 1.09 : 0.92), 0.68, 1.45);
}, { passive: false });
canvas.addEventListener('mousedown', (e) => {
  sound.unlock();
  state.mouse.x = e.clientX; state.mouse.y = e.clientY;
  for (const b of layoutButtons(W, H, state)) {
    if (e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h) {
      pressButton(b.id);
      return;
    }
  }
  if (state.screen !== 'play') return;
  if (state.dialogue) { advanceDialogue(); return; }
  swing(true);
});

function pressButton(id) {
  sound.unlock(); sound.uiClick();
  if (id === 'play') startGame(state.hasSave);
  else if (id === 'new') {
    // P0: never erase a save on one click. First click arms the button
    // for 4 seconds; the confirmed erase keeps a backup copy first.
    if (state.hasSave && !(state.confirmNew && performance.now() < state.confirmUntil)) {
      state.confirmNew = true;
      state.confirmUntil = performance.now() + 4000;
      toast('Click again to erase the save (a backup is kept)');
      return;
    }
    try {
      const old = readSaveRaw();
      if (old) localStorage.setItem(BACKUP_KEY, old);
      localStorage.removeItem(SAVE_KEY);
      localStorage.removeItem(LEGACY_SAVE_KEY);
    } catch { /* ignore */ }
    state = freshState();
    state.started = true;
    state.screen = 'play';
    state.dayT = 0.34;
    updateQuest();
    toast('A new pilgrimage begins');
    save();
  } else if (id === 'help') { state.prevScreen = state.screen; state.screen = 'help'; }
  else if (id === 'close') state.screen = state.prevScreen;
  else if (id === 'roam') state.screen = 'play';
}
function startGame(continueSave) {
  if (continueSave) loadSave();
  state.started = true;
  state.screen = 'play';
  updateQuest();
  toast(continueSave ? 'Welcome back to Aurelia Vale' : 'Speak with Elder Mira ✦');
  save();
}

// ---------------------------------------------------------------- actions
const AFTER_LINES = {
  mira: ['Elia. I wrote it in the village book. This time, in ink.'],
  pip: ['Mum’s name is Elia. Want to see the knot she taught me?'],
  bram: ['I’ve stamped ELIA into the bell. No storm can take that away.'],
  sella: ['Pip and I are going fishing at sunrise. We’ll keep her promise.'],
  lyra: ['I found her last entry. Look, she drew Pip between the stars.'],
  orin: ['Say her name into the falls. Listen for the echo.'],
};
function linesFor(npc) {
  if (state.won && AFTER_LINES[npc.id]) return AFTER_LINES[npc.id];
  if (npc.id === 'mira' && state.shards >= 7) return ['I remember her name. Elia. Take it to the altar before it slips away.'];
  if (npc.id === 'pip' && state.shards >= 4) return ['I remember her hands now. Will you stay until I remember her name?'];
  if (npc.id === 'mira' && state.shards > 0) return [`Every shard holds a little of her. You’ve brought back ${state.shards} of seven.`];
  return npc.lines;
}
function advanceDialogue() {
  const d = state.dialogue;
  if (!d) return;
  sound.talk();
  if (d.idx + 1 < d.lines.length) { d.idx++; return; }
  const npc = d.npc;
  state.dialogue = null;
  if (npc.id === 'mira' && state.questStage === 0) {
    state.questStage = 1;
    toast('Quest: gather the 7 Starshards ✦');
    sound.shard();
    updateQuest(); save();
  }
}
function interact() {
  if (state.dialogue) { advanceDialogue(); return; }
  const action = state.promptAction;
  if (!action) return;
  const p = state.player;
  if (action.type === 'npc') {
    action.npc.face = p.x >= action.npc.x ? 1 : -1;
    state.dialogue = { npc: action.npc, idx: 0, lines: linesFor(action.npc) };
    sound.talk();
  } else if (action.type === 'horse') {
    if (p.mounted) {
      p.mounted = false;
      p.x = state.horse.x + 44; p.y = state.horse.y + 16;
      toast('You dismount. Ember waits here ♞');
    } else {
      p.mounted = true;
      toast('Riding Ember — Shift to gallop ♞');
    }
    sound.mount();
  } else if (action.type === 'brazier') {
    if (action.brazier.lit) return; // double-press cannot double-count
    action.brazier.lit = true;
    state.braziersLit = state.world.braziers.filter((b) => b.lit).length;
    burst(action.brazier.x, action.brazier.y - 30, 'rgba(255,170,70,A)', 26, 150, 4);
    sound.ignite();
    toast(state.braziersLit >= 5 ? 'All five braziers burn! The road is lit ♨' : `Brazier lit (${state.braziersLit}/5)`);
    if (state.braziersLit >= 5 && p.hp < p.maxHp) { p.hp = p.maxHp; floater(p.x, p.y - 70, 'Fully mended ♥', '#ff9aa4', 19); }
    save();
  } else if (action.type === 'altar') {
    if (state.won) { toast('Dawn over Aurelia. Elia is remembered. ✦'); }
    else if (state.questStage === 2 && state.shardIds.size === 7) {
      state.questStage = 3; state.won = true;
      state.screen = 'win';
      sound.fanfare();
      for (let i = 0; i < 5; i++) {
        burst(p.x + (Math.random() - 0.5) * 260, p.y - 120 - Math.random() * 160,
          ['rgba(255,233,163,A)', 'rgba(242,167,195,A)', 'rgba(160,220,255,A)'][i % 3], 34, 220, 4);
      }
      state.dayT = 0.3; // dawn
      updateQuest(); save();
    } else if (state.questStage < 2) {
      toast(`The altar sleeps. Starshards: ${state.shards}/7`);
      sound.talk();
    }
  }
}
function swing(fromMouse = false) {
  const p = state.player;
  if (p.swingCd > 0 || p.swim || state.dialogue) return;
  p.swingT = 0.28; p.swingCd = 0.42;
  sound.swing();
  const reach = p.mounted ? 104 : 88;
  // Aim: mouse clicks swing toward the cursor; F/Space face the nearest wisp.
  let aim = p.angle;
  if (fromMouse) {
    // Aim from the player's on-screen position, not the camera centre,
    // so a lagging camera never flips the swing direction.
    const sx = (p.x - state.cam.x) * state.cam.zoom + W / 2;
    const sy = (p.y - 20 - state.cam.y) * state.cam.zoom + H / 2;
    aim = Math.atan2(state.mouse.y - sy, state.mouse.x - sx);
  } else {
    const near = state.wisps.filter((w) => w.hp > 0 && dist(p.x, p.y, w.x, w.y) < reach)
      .sort((a, b) => dist(p.x, p.y, a.x, a.y) - dist(p.x, p.y, b.x, b.y))[0];
    if (near) aim = Math.atan2(near.y - p.y, near.x - p.x);
  }
  // Forgiving aim: snap to the nearest wisp already in the swing arc.
  const snap = state.wisps.filter((w) => w.hp > 0 && dist(p.x, p.y, w.x, w.y) < reach
    && Math.cos(Math.atan2(w.y - p.y, w.x - p.x) - aim) >= 0)
    .sort((a, b) => dist(p.x, p.y, a.x, a.y) - dist(p.x, p.y, b.x, b.y))[0];
  if (snap) aim = Math.atan2(snap.y - p.y, snap.x - p.x);
  p.angle = aim;
  if (Math.cos(aim) !== 0) p.face = Math.cos(aim) > 0 ? 1 : -1;
  for (const w of state.wisps) {
    if (w.hp <= 0) continue;
    const d = dist(p.x, p.y - 20, w.x, w.y - 20);
    const facing = d < 14 || Math.cos(Math.atan2(w.y - p.y, w.x - p.x) - aim) >= Math.cos(Math.PI / 3);
    if (d < reach && facing) {
      w.hp--; w.flash = 0.24; w.hurtT = 0.5;
      const a = Math.atan2(w.y - p.y, w.x - p.x);
      w.vx += Math.cos(a) * 320; w.vy += Math.sin(a) * 320;
      burst(w.x, w.y - 26, 'rgba(190,150,255,A)', 14, 170, 3.6);
      sound.hit();
      if (w.hp <= 0) {
        state.stats.wisps++;
        burst(w.x, w.y - 26, 'rgba(230,212,255,A)', 34, 240, 4.2);
        floater(w.x, w.y - 66, 'Wisp scattered ✦', '#d8c9ff', 18);
        state.coins += 3;
        floater(w.x, w.y - 42, '+3 coins', '#f2c94c', 15);
        // Wisps reform at their haunt after a while.
        w.respawnT = 45; w.x = -9999; w.y = -9999;
        save();
      }
    }
  }
}

// ---------------------------------------------------------------- update
function collide(x, y, r) {
  for (const c of state.world.colliders) {
    const d = dist(x, y, c.x, c.y);
    if (d < r + c.r && d > 0.01) {
      x = c.x + ((x - c.x) / d) * (r + c.r);
      y = c.y + ((y - c.y) / d) * (r + c.r);
    }
  }
  return [clamp(x, 90, WORLD.w - 90), clamp(y, 90, WORLD.h - 90)];
}

function update(dt) {
  const p = state.player;
  // Menus freeze the world: no time, weather or enemy drift behind them.
  if (state.screen === 'pause' || state.screen === 'map' || state.screen === 'help') return;
  if (state.flash > 0) state.flash -= dt;
  if (state.dialogue) {
    if (state.toastT > 0) state.toastT -= dt;
    return;
  }
  state.time += dt;
  if (state.toastT > 0) state.toastT -= dt;
  // Day cycle: a full turn every five minutes.
  if (state.screen !== 'title' || shot) state.dayT = (state.dayT + dt / 300) % 1;
  // Weather turns every minute or so.
  state.weatherT -= dt;
  if (state.weatherT <= 0) {
    state.weatherT = 48 + state.rng() * 46;
    const roll = state.rng();
    state.weather = roll < 0.58 ? 'clear' : roll < 0.84 ? 'cloud' : 'rain';
    if (state.screen === 'play') toast(state.weather === 'rain' ? 'Rain sweeps the vale ☂' : state.weather === 'cloud' ? 'Clouds gather ☁' : 'The sky clears ☀');
  }
  sound.ambience(dt, state.dayT, state.weather === 'rain');

  // Ambient life keeps moving behind menus.
  for (const bird of state.birds) {
    bird.x += bird.vx * dt; bird.y += bird.vy * dt + Math.sin(state.time * 0.8 + bird.seed * 8) * 6 * dt;
    if (bird.x > WORLD.w + 80) { bird.x = -80; bird.y = state.rng() * WORLD.h; }
  }
  for (const a of state.animals) {
    a.wanderT -= dt;
    const fleeD = dist(a.x, a.y, p.x, p.y);
    if (fleeD < 130 && state.screen === 'play') {
      const ang = Math.atan2(a.y - p.y, a.x - p.x);
      a.tx = a.x + Math.cos(ang) * 240; a.ty = a.y + Math.sin(ang) * 240; a.wanderT = 1.6;
    } else if (a.wanderT <= 0) {
      a.wanderT = 2.4 + state.rng() * 4;
      a.tx = a.homeX + (state.rng() - 0.5) * 460;
      a.ty = a.homeY + (state.rng() - 0.5) * 360;
    }
    const d = dist(a.x, a.y, a.tx, a.ty);
    a.moving = d > 14 && !waterAt(a.tx, a.ty);
    if (a.moving) {
      const speed = fleeD < 130 ? 168 : a.kind === 'deer' ? 62 : 92;
      a.x += ((a.tx - a.x) / d) * speed * dt;
      a.y += ((a.ty - a.y) / d) * speed * dt;
      a.face = a.tx >= a.x ? 1 : -1;
    }
  }
  for (const n of state.npcs) {
    n.wanderT -= dt;
    if (state.dialogue && state.dialogue.npc === n) { n.moving = false; continue; }
    if (n.wanderT <= 0) {
      n.wanderT = 3 + state.rng() * 5;
      n.tx = n.homeX + (state.rng() - 0.5) * 150;
      n.ty = n.homeY + (state.rng() - 0.5) * 110;
    }
    const d = dist(n.x, n.y, n.tx, n.ty);
    n.moving = d > 10;
    if (n.moving) {
      n.x += ((n.tx - n.x) / d) * 44 * dt;
      n.y += ((n.ty - n.y) / d) * 44 * dt;
      n.face = n.tx >= n.x ? 1 : -1;
    }
  }
  // Wisps drift, hunt at close range, and sting.
  const night = sunElev(state.dayT) < -0.12;
  for (const w of state.wisps) {
    if (w.hp <= 0) {
      w.respawnT -= dt;
      if (w.respawnT <= 0) { w.hp = w.maxHp; w.x = w.homeX; w.y = w.homeY; }
      continue;
    }
    if (w.flash > 0) w.flash -= dt;
    if (w.hurtT > 0) w.hurtT -= dt;
    const d = dist(w.x, w.y, p.x, p.y);
    const aggro = state.screen === 'play' && d < (night ? 340 : 250);
    if (aggro && state.hintStage < 2) {
      state.hintStage = 2;
      toast('Shadow wisp! Click or press F to swing — two hits scatter it');
    }
    let tx = w.homeX + Math.sin(state.time * 0.5 + w.seed * 9) * 130;
    let ty = w.homeY + Math.cos(state.time * 0.42 + w.seed * 7) * 96;
    if (aggro) { tx = p.x; ty = p.y - 6; }
    const speed = aggro ? 118 : 42;
    const dd = Math.max(1, dist(w.x, w.y, tx, ty));
    w.vx += ((tx - w.x) / dd * speed - w.vx) * Math.min(1, dt * 2.4);
    w.vy += ((ty - w.y) / dd * speed - w.vy) * Math.min(1, dt * 2.4);
    w.x += w.vx * dt; w.y += w.vy * dt;
    if (aggro && d < 44 && p.invulnT <= 0) {
      p.hp--; p.invulnT = 1.1;
      sound.hurt();
      burst(p.x, p.y - 34, 'rgba(255,120,120,A)', 16, 170, 3.6);
      floater(p.x, p.y - 78, '−1 ♥', '#ff9aa4', 19);
      if (p.hp <= 0) {
        p.hp = p.maxHp; p.x = 820; p.y = 2110; p.mounted = false;
        state.coins = Math.max(0, state.coins - 5);
        toast('You wake in Port Lumen. The vale is kind. (−5 coins)');
        save();
      }
    }
  }
  // Particles and floaters.
  for (const pt of state.particles) {
    pt.life -= dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    pt.vy += (pt.gravity || 0) * dt;
    pt.vx *= 0.985;
  }
  state.particles = state.particles.filter((pt) => pt.life > 0);
  for (const f of state.floaters) { f.life -= dt * 0.72; f.y -= 34 * dt; }
  state.floaters = state.floaters.filter((f) => f.life > 0);

  if (state.screen === 'title') {
    // Slow cinematic pan over Port Lumen behind the title.
    const t = state.time * 0.045;
    state.cam.x = 900 + Math.sin(t) * 210;
    state.cam.y = 1980 + Math.cos(t * 0.8) * 130;
    state.cam.zoom = 0.92;
    return;
  }
  if (state.screen !== 'play') return;
  state.stats.time += dt;
  state.autosaveT += dt;
  if (state.autosaveT > 10) { state.autosaveT = 0; save(); }
  if (state.questStage === 1 && state.shards === 0 && state.hintStage < 1 && state.stats.time > 20) {
    state.hintStage = 1;
    toast('Press M for the map — the gold star marks your quest');
  }

  // ---- movement
  let mx = 0, my = 0;
  if (!state.dialogue) {
    for (const code of state.keys) {
      const v = MOVE_KEYS[code];
      if (v) { mx += v[0]; my += v[1]; }
    }
  }
  const len = Math.hypot(mx, my);
  p.moving = len > 0;
  const sprintKey = state.keys.has('ShiftLeft') || state.keys.has('ShiftRight');
  const water = waterAt(p.x, p.y);
  p.swim = !!water && !p.mounted;
  let speed = p.mounted ? (sprintKey && p.stamina > 0.02 ? 472 : 318) : p.swim ? 104 : sprintKey && p.stamina > 0.02 ? 292 : 196;
  if (!p.mounted && !p.swim && roadDist(p.x, p.y) < 34) speed *= 1.14;
  if (p.moving) {
    mx /= len; my /= len;
    p.angle = Math.atan2(my, mx);
    if (mx !== 0) p.face = mx > 0 ? 1 : -1;
    let nx = p.x + mx * speed * dt;
    let ny = p.y + my * speed * dt;
    if (p.mounted && waterAt(nx, ny)) {
      // Ember refuses deep water; slide along the shore instead.
      if (!waterAt(nx, p.y)) ny = p.y;
      else if (!waterAt(p.x, ny)) nx = p.x;
      else { nx = p.x; ny = p.y; }
    }
    [nx, ny] = collide(nx, ny, p.mounted ? 30 : 15);
    state.stats.distance += dist(p.x, p.y, nx, ny);
    p.x = nx; p.y = ny;
    if (sprintKey && !p.swim) p.stamina = Math.max(0, p.stamina - dt * (p.mounted ? 0.16 : 0.3));
    // Footstep dust, gallop dust, swim ripples.
    state.stepT -= dt;
    if (state.stepT <= 0) {
      state.stepT = p.mounted ? 0.13 : 0.24;
      if (p.swim) {
        state.particles.push({ x: p.x, y: p.y + 8, vx: 0, vy: 6, life: 0.8, maxLife: 0.8, r: 7, color: 'rgba(255,255,255,A)', alpha: 0.5, grow: true });
        state.splashT -= 0.24;
        if (state.splashT <= 0) { sound.splash(); state.splashT = 0.9; }
      } else {
        state.particles.push({
          x: p.x - mx * 14, y: p.y + 6, vx: -mx * 26, vy: -12 - Math.random() * 16,
          life: 0.55, maxLife: 0.55, r: p.mounted ? 6 : 3.6, color: 'rgba(226,210,180,A)', alpha: 0.55, grow: true,
        });
      }
    }
    if (p.mounted) {
      state.gallopT -= dt;
      if (state.gallopT <= 0) { sound.gallop(); state.gallopT = sprintKey ? 0.24 : 0.34; }
    }
  } else {
    p.stamina = Math.min(1, p.stamina + dt * 0.34);
  }
  if (!sprintKey) p.stamina = Math.min(1, p.stamina + dt * 0.16);
  if (p.swingT > 0) p.swingT -= dt;
  if (p.swingCd > 0) p.swingCd -= dt;
  if (p.invulnT > 0) p.invulnT -= dt;

  // Horse follows the rider, or grazes where left.
  const horse = state.horse;
  if (p.mounted) {
    horse.x = p.x; horse.y = p.y + 4;
    horse.face = p.face; horse.moving = p.moving;
    horse.gallop = sprintKey && p.moving;
  } else {
    horse.moving = false; horse.gallop = false;
    if (Math.random() < dt * 0.14) horse.face *= -1;
  }

  // ---- pickups
  for (const pk of state.world.pickups) {
    if (pk.taken) continue;
    const d = dist(p.x, p.y, pk.x, pk.y);
    if (d > (pk.kind === 'shard' ? 58 : 42)) continue;
    pk.taken = true;
    if (pk.kind === 'coin') {
      state.coins++; sound.coin();
      floater(pk.x, pk.y - 34, '+1', '#f2c94c', 15);
      burst(pk.x, pk.y - 12, 'rgba(242,201,76,A)', 8, 110, 2.8);
    } else if (pk.kind === 'petal') {
      if (state.petals >= 12) { pk.taken = false; continue; }
      state.petals++; sound.pickup();
      floater(pk.x, pk.y - 38, `Moonpetal ${state.petals}/12 ✿`, '#f2a7c3', 16);
      burst(pk.x, pk.y - 14, 'rgba(242,167,195,A)', 14, 130, 3.2);
      if (state.petals === 12) toast('Twelve moonpetals! Bram’s daughter will be thrilled ✿');
    } else if (pk.kind === 'apple') {
      if (p.hp < p.maxHp) { p.hp++; floater(pk.x, pk.y - 38, '+1 ♥', '#ff9aa4', 17); }
      else { state.coins += 2; floater(pk.x, pk.y - 38, '+2 coins', '#f2c94c', 15); }
      sound.pickup();
      burst(pk.x, pk.y - 12, 'rgba(214,69,65,A)', 10, 120, 3);
    } else if (pk.kind === 'shard') {
      if (state.shardIds.has(pk.id)) continue;
      state.shardIds.add(pk.id);
      state.shards = state.shardIds.size;
      sound.shard();
      const l = landmark(pk.id);
      // 72 gold motes (#FFD76A) + a soft flash: the world answers back.
      burst(pk.x, pk.y - 30, 'rgba(255,215,106,A)', 72, 280, 4.4);
      state.flash = 0.7;
      floater(pk.x, pk.y - 84, `Starshard ${state.shards}/7 ✦`, '#FFD76A', 22);
      toast(MEMORIES[pk.id] || `Starshard of ${l.name} gathered (${state.shards}/7) ✦`);
      if (state.questStage === 0) state.questStage = 1;
      if (state.shards >= 7) state.questStage = 2;
      updateQuest();
    }
    save();
  }

  // ---- nearest interactable -> prompt
  state.prompt = null; state.promptAction = null; state.promptPos = null;
  if (!state.dialogue) {
    const candidates = [];
    for (const n of state.npcs) candidates.push({ d: dist(p.x, p.y, n.x, n.y), label: `Talk to ${n.name}`, action: { type: 'npc', npc: n }, range: 86 });
    candidates.push({
      d: dist(p.x, p.y, horse.x, horse.y),
      label: p.mounted ? 'Dismount Ember' : 'Ride Ember the horse',
      action: { type: 'horse' }, range: p.mounted ? 9999 : 96,
    });
    for (const b of state.world.braziers) {
      if (!b.lit) candidates.push({ d: dist(p.x, p.y, b.x, b.y), label: 'Light the road brazier', action: { type: 'brazier', brazier: b }, range: 82 });
    }
    const tower = landmark('sunspire');
    candidates.push({ d: dist(p.x, p.y, tower.x + 86, tower.y + 52), label: state.questStage === 2 ? 'Place the seven Starshards' : 'Sunspire altar', action: { type: 'altar' }, range: 96 });
    candidates.sort((a, b) => a.d - b.d);
    const best = candidates.find((c) => c.d < c.range);
    if (best) {
      state.prompt = best.label; state.promptAction = best.action;
      const a = best.action;
      state.promptPos = a.type === 'npc' ? { x: a.npc.x, y: a.npc.y }
        : a.type === 'horse' ? { x: horse.x, y: horse.y }
        : a.type === 'brazier' ? { x: a.brazier.x, y: a.brazier.y }
        : { x: tower.x + 86, y: tower.y + 52 };
    }
  }

  // ---- place discovery
  let place = null, placeD = 1e18;
  for (const l of LANDMARKS) {
    const d = dist(p.x, p.y, l.x, l.y);
    if (d < placeD) { placeD = d; place = l; }
  }
  if (place && placeD < 330) {
    state.placeName = place.name;
    if (!state.discovered.has(place.id)) {
      state.discovered.add(place.id);
      toast(`Discovered: ${place.name} ${place.icon}`);
      sound.pickup();
    }
  } else {
    const b = biomeAt(p.x, p.y);
    state.placeName = {
      meadow: 'Aurelia Meadows', woods: 'Whisperwood', forest: 'The Deepwood', snow: 'Frostpeak Slopes',
      desert: 'Ember Dunes', rock: 'The Rim Mountains', road: 'The Pilgrim Road',
      lake: 'Lake Lumen', river: 'Crystal River', sea: 'The Shimmering Sea',
    }[b] || 'Aurelia Vale';
  }

  // ---- camera: smooth follow with a little mouse look-ahead
  const lookX = (state.mouse.x / W - 0.5) * 90;
  const lookY = (state.mouse.y / H - 0.5) * 64;
  const tx = clamp(p.x + lookX, W / 2 / state.cam.zoom - 60, WORLD.w - W / 2 / state.cam.zoom + 60);
  const ty = clamp(p.y + lookY, H / 2 / state.cam.zoom - 60, WORLD.h - H / 2 / state.cam.zoom + 60);
  state.cam.x += (tx - state.cam.x) * Math.min(1, dt * 4.6);
  state.cam.y += (ty - state.cam.y) * Math.min(1, dt * 4.6);
  updateQuest();
}

// ---------------------------------------------------------------- shots
// Staged screenshot scenes (?shot=cover|village|map|combat): the real game,
// posed with real progress so screenshots are honest renders. Cover is the
// gallop toward the Sunspire (the shipped cover centre-crops this frame
// and lays the title over it); village is Port Lumen mid-dialogue; combat
// is a wisp fight in the Ember Ruins at dusk.
function stageShot(name) {
  const p = state.player;
  state.hasSave = false;
  state.started = true;
  state.weather = 'clear';
  const progress = (stage, shards, ids, coins, petals, braziers) => {
    state.questStage = stage; state.shards = shards; state.shardIds = new Set(ids);
    for (const pk of state.world.pickups) if (pk.kind === 'shard') pk.taken = state.shardIds.has(pk.id);
    state.coins = coins; state.petals = petals; state.braziersLit = braziers;
    state.world.braziers.forEach((b, i) => { b.lit = i < braziers; });
  };
  if (name === 'cover') {
    state.screen = 'play';
    progress(2, 6, ['grove', 'falls', 'frost', 'farm', 'observ', 'arch'], 47, 9, 4);
    state.placeName = 'Sunspire Tower';
  } else if (name === 'village') {
    state.screen = 'play';
    progress(0, 0, [], 6, 1, 0);
    state.placeName = 'Port Lumen';
  } else if (name === 'combat') {
    state.screen = 'play';
    progress(1, 5, ['grove', 'falls', 'frost', 'farm', 'observ'], 41, 9, 4);
    const shardPk = state.world.pickups.find((pk) => pk.kind === 'shard' && pk.id === 'ruins');
    shardPk.x = 3112; shardPk.y = 2136;
    state.placeName = 'Ember Ruins';
  } else if (name === 'map') {
    state.screen = 'map';
    progress(1, 4, ['grove', 'falls', 'frost', 'farm'], 31, 7, 3);
    p.x = 2050; p.y = 1450; p.angle = 0.6;
    state.horse.x = 2050; state.horse.y = 1450;
    state.cam.x = p.x; state.cam.y = p.y;
  }
  updateQuest();
  // Settle ambient life for a few simulated seconds so the frame is alive,
  // then pin every actor: screenshot mode never updates again, so the
  // composed frame is exact.
  for (let i = 0; i < 90; i++) {
    const keepScreen = state.screen;
    state.screen = 'title';
    update(1 / 30);
    state.screen = keepScreen;
  }
  state.particles = []; state.floaters = [];
  state.toast = ''; state.toastT = 0;
  state.prompt = null; state.promptAction = null; state.dialogue = null;
  for (const a of state.animals) { a.x = -600; a.y = -600; a.moving = false; }
  for (const w of state.wisps) { w.x = -900; w.y = -900; w.hp = 2; w.flash = 0; }
  for (const n of state.npcs) { n.x = n.homeX; n.y = n.homeY; n.moving = false; }
  for (const b of state.birds) { b.x = -800; b.y = -800; }
  const dust = (x, y, n) => {
    for (let i = 0; i < n; i++) state.particles.push({
      x: x - i * 16, y: y + ((i * 29) % 14) - 4, vx: -60, vy: -14,
      life: 0.5 - i * 0.045, maxLife: 0.55, r: 5 + i * 1.3,
      color: 'rgba(226,210,180,A)', alpha: 0.5, grow: true,
    });
  };
  if (name === 'cover') {
    state.dayT = 0.69; state.time = 31.27;
    p.x = 1752; p.y = 1346; p.face = 1; p.angle = -0.42;
    p.mounted = true; p.moving = true; p.hp = 5; p.swingT = 0.13; p.stamina = 0.82;
    state.horse.x = p.x; state.horse.y = p.y + 4; state.horse.face = 1;
    state.horse.moving = true; state.horse.gallop = true;
    state.cam.x = 1802; state.cam.y = 1162; state.cam.zoom = 1.45;
    dust(p.x - 46, p.y + 14, 7);
    burst(1920, 934, 'rgba(255,233,163,A)', 22, 90, 3.2);
    burst(2006, 1240, 'rgba(255,233,163,A)', 16, 120, 3.4);
    state.birds.forEach((b, i) => { if (i < 3) { b.x = 1480 + i * 150; b.y = 820 + i * 38; } });
    state.animals[0].x = 1638; state.animals[0].y = 1362; state.animals[0].face = 1;
  } else if (name === 'village') {
    state.dayT = 0.40; state.time = 18.2;
    const [mira, bram, sella, pip] = state.npcs;
    mira.x = 800; mira.y = 2025; mira.face = -1;
    bram.x = 918; bram.y = 2052; bram.face = -1;
    sella.x = 698; sella.y = 2162; sella.face = 1;
    pip.x = 818; pip.y = 2188; pip.face = -1; pip.moving = true;
    p.x = 738; p.y = 2092; p.face = 1; p.angle = -0.5;
    p.mounted = false; p.moving = false; p.hp = 5; p.swingT = 0; p.stamina = 1;
    state.horse.x = 632; state.horse.y = 2058; state.horse.face = 1;
    state.horse.moving = false; state.horse.gallop = false;
    state.cam.x = 785; state.cam.y = 2048; state.cam.zoom = 1.25;
    state.dialogue = { npc: mira, idx: 0, lines: linesFor(mira) };
    state.birds.forEach((b, i) => { b.x = 420 + i * 130; b.y = 1760 + (i % 3) * 36; });
    state.animals[9].x = 966; state.animals[9].y = 2148; state.animals[9].face = -1;
  } else if (name === 'combat') {
    state.dayT = 0.685; state.time = 44.6;
    p.x = 2986; p.y = 2106; p.face = 1; p.angle = -0.15;
    p.mounted = false; p.moving = true; p.hp = 4;
    p.swingT = 0.13; p.invulnT = 0.4; p.stamina = 0.64;
    state.horse.x = 2876; state.horse.y = 2174; state.horse.face = 1;
    state.horse.moving = false; state.horse.gallop = false;
    const wisps = state.wisps.filter((w) => w.homeX === 3080);
    wisps[0].x = 3062; wisps[0].y = 2078; wisps[0].hp = 1; wisps[0].flash = 0.18;
    wisps[1].x = 3128; wisps[1].y = 2158;
    wisps[2].x = 2968; wisps[2].y = 1996;
    burst(3062, 2052, 'rgba(190,150,255,A)', 20, 190, 3.8);
    burst(3018, 2064, 'rgba(160,220,255,A)', 10, 130, 3.0);
    floater(3062, 1996, 'Wisp scattered ✦', '#d8c9ff', 18);
    floater(p.x, p.y - 88, '−1 ♥', '#ff9aa4', 19);
    state.cam.x = 3046; state.cam.y = 2024; state.cam.zoom = 1.45;
  } else if (name === 'map') {
    state.dayT = 0.45; state.time = 20;
    state.cam.x = p.x; state.cam.y = p.y;
  }
  updateQuest(); // objective bearing from the pinned player position
}

updateQuest();
if (shot) stageShot(shot);

// Test hooks: harmless in play, handy for automated checks.
window.__aurelia = { get state() { return state; }, update, stageShot };

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!shot) update(dt);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw(ctx, W, H, state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

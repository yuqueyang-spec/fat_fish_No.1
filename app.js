/* ═══════════════════════════════════════════════════════════════════════════
   微光瓶 · Glowbottle
   一只会自己写历史的瓶子 —— 纯前端、零依赖的生态演化寓言。

   瓶中的每一只小生物都是一个独立的 agent：
     感知（光尘 / 光露 / 同类 / 天敌）→ 决策（觅食 / 追光 / 结伴 / 狩猎 / 惊逃）
     → 行动（转向、游动、进食、繁衍、死亡）→ 记忆（基因、代际、物种）
   而《瓶中纪年》不是预先写好的剧本，而是观察者与这些 agent 共同写下的事件日志。

   代码结构：
     1. 工具函数与常量           6. 声音（Web Audio，可静音）
     2. 物种命名与基因           7. 渲染（Canvas 2D）
     3. 世界创建与存档           8. HUD 同步（图鉴 / 纪年 / 曲线）
     4. 模拟内核（simStep）      9. 交互、导出、留影
     5. 行为与繁衍（updateAgent）10. 启动与主循环
   ═══════════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

/* ═══════════════════════ 1 · 工具函数与常量 ═══════════════════════ */
const TAU = Math.PI * 2;
const SAVE_KEY = 'glowbottle.save.v1';
const STEP = 1 / 30;              // 固定模拟步长（sim 秒）
const TIME_SCALE = 2;             // 1× 时：每 1 真实秒推进 2 sim 秒
const DAY_LEN = 240;              // 一昼夜 = 240 sim 秒（1× 时 120 真实秒）
const START_HOUR = 19;            // 第 1 日从暮色开始
const POP_CAP = 110;
const FOOD_CAP = 130;
const DEW_CAP = 170;
const MAX_SPECIES_LIVING = 10;
const MAX_SPECIES_TOTAL = 56;
const REPRO_ENERGY = 82;
const REPRO_COST = 42;
const MIN_REPRO_AGE = 13;
const REPRO_CD = 10;
const SPEC_THRESH = 0.165;         // 与最近物种的基因距离超过此值，才可能分化成新种
const SPEC_MIN_GAP = 18;           // 两次新种诞生之间至少相隔的 sim 秒（避免爆发式分化）
const MAX_CHRONICLE = 120;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const smooth = (rate, dt) => 1 - Math.exp(-rate * dt);
const gauss = () => {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
};
const $ = id => document.getElementById(id);
const pad2 = n => String(n).padStart(2, '0');

// 某个 sim 时刻在瓶中对应的小时（0-24）
function hourAt(t) { return (START_HOUR + (t / DAY_LEN) * 24) % 24; }
// 以午夜为界计算「第几日」：19:00 开局，约 50 sim 秒后迎来第 2 日的清晨
function dayAt(t) { return Math.floor((t + DAY_LEN * START_HOUR / 24) / DAY_LEN) + 1; }
function clockStr(h) { const hh = Math.floor(h) % 24; const mm = Math.floor((h - Math.floor(h)) * 60) % 60; return pad2(hh) + ':' + pad2(mm); }
function periodInfo(h) {
  if (h >= 5 && h < 8) return { glyph: '晨', word: '晨光初醒', name: '晨' };
  if (h >= 8 && h < 17) return { glyph: '昼', word: '日光正好', name: '昼' };
  if (h >= 17 && h < 20) return { glyph: '暮', word: '暮色四合', name: '暮' };
  return { glyph: '夜', word: '万籁俱寂', name: '夜' };
}
const KIND_LABEL = { species: '新种', extinct: '绝迹', player: '观察者', time: '四时', note: '瓶语', genesis: '初生' };
const STATE_WORD = { flee: '惊逃', hunt: '狩猎', seek: '追光', forage: '觅食', flock: '结伴', wander: '漫游' };

/* ═══════════════════════ 2 · 物种模板、基因与命名 ═══════════════════════ */
const TEMPLATES = [
  { name: '青萤', hue: 170, speed: .72, size: .30, sense: .55, glow: .62, social: .72, diet: .06, count: 8 },
  { name: '霜羽', hue: 214, speed: .38, size: .56, sense: .50, glow: .86, social: .46, diet: .04, count: 4 },
  { name: '金露', hue: 52,  speed: .52, size: .46, sense: .68, glow: .52, social: .40, diet: .05, count: 4 },
  { name: '绯梭', hue: 343, speed: .92, size: .62, sense: .74, glow: .50, social: .25, diet: .84, count: 2 },
];
const GENE_KEYS = ['speed', 'size', 'sense', 'glow', 'social', 'diet', 'hue'];
const MUT_SD = { speed: .042, size: .036, sense: .04, glow: .042, social: .038, diet: .028 };
const MUT_KEYS = Object.keys(MUT_SD);
function genesFromTemplate(tpl) { return { speed: tpl.speed, size: tpl.size, sense: tpl.sense, glow: tpl.glow, social: tpl.social, diet: tpl.diet, hue: tpl.hue }; }

const HUE_PREFIX = [[20, '绯'], [48, '丹'], [78, '金'], [128, '翠'], [165, '青'], [198, '碧'], [238, '霜'], [290, '紫'], [332, '霞'], [360, '绯']];
function huePrefix(h) { for (const [lim, s] of HUE_PREFIX) if (h < lim) return s; return '绯'; }
const SUFFIX_POOLS = {
  glow: ['萤', '灯', '星', '露', '珠', '焰'],
  speed: ['梭', '燕', '羽', '箭', '风', '影'],
  social: ['绒', '群', '纱', '云', '絮', '团'],
  sense: ['灵', '耳', '须', '瞳', '蝶', '眸'],
  size: ['鲸', '犀', '岳', '磐', '鳞', '象'],
  pred: ['隼', '鲨', '螳', '蛛', '鳄', '魇'],
  base: ['尘', '灵', '珠', '羽', '萤', '沫', '丝', '昙', '光', '潮'],
};
function newSpeciesName(g) {
  const used = new Set(S.species.map(s => s.name));
  const pre = huePrefix(g.hue);
  const vals = [['glow', g.glow], ['speed', g.speed], ['social', g.social], ['sense', g.sense], ['size', g.size], ['pred', g.diet * .95]];
  vals.sort((a, b) => b[1] - a[1]);
  const pools = g.diet > .58 ? ['pred', vals[0][0] === 'pred' ? 'size' : vals[0][0]] : [vals[0][0], vals[1][0]];
  for (const k of [...new Set([...pools, 'base'])]) {
    for (const suf of (SUFFIX_POOLS[k] || SUFFIX_POOLS.base)) {
      const n = pre + suf;
      if (!used.has(n)) return n;
    }
  }
  for (const s of ['明', '微', '隐', '幽', '初', '远', '静', '疏', '栖', '游']) { const n = pre + s; if (!used.has(n)) return n; }
  return pre + '尘' + randInt(2, 99);
}
function geneDist(a, b) {
  const dh = Math.abs(a.hue - b.hue) % 360;
  return Math.abs(a.speed - b.speed) * .9 + Math.abs(a.size - b.size) * .8 + Math.abs(a.sense - b.sense) * .7 +
    Math.abs(a.glow - b.glow) * .8 + Math.abs(a.social - b.social) * .6 + Math.abs(a.diet - b.diet) * 1.3 +
    (Math.min(dh, 360 - dh) / 360) * .7;
}
function mutate(genes) {
  const c = { ...genes };
  for (const k of MUT_KEYS) {
    c[k] = clamp(c[k] + gauss() * MUT_SD[k], k === 'diet' ? .01 : .05, k === 'diet' ? .99 : .99);
  }
  if (Math.random() < 0.055) { // 偶发的「跃变」：一个维度大幅偏移，可能催生新物种
    const k = pick(MUT_KEYS);
    c[k] = clamp(c[k] + (Math.random() < .5 ? -1 : 1) * rand(.13, .22), k === 'diet' ? .01 : .05, .99);
  }
  c.hue = (c.hue + gauss() * 3.2 + 360) % 360;
  return c;
}
function speciationLine(oldG, newG) {
  const diffs = [
    ['speed', Math.abs(newG.speed - oldG.speed) * .9, '它游得比先辈更快了。'],
    ['size', Math.abs(newG.size - oldG.size) * .8, '它的体形变了。'],
    ['sense', Math.abs(newG.sense - oldG.sense) * .7, '它能察觉到更远处的微光。'],
    ['glow', Math.abs(newG.glow - oldG.glow) * .8, '它的光，亮得不一样了。'],
    ['social', Math.abs(newG.social - oldG.social) * .6, '它更愿意贴近同类了。'],
    ['diet', Math.abs(newG.diet - oldG.diet) * 1.3, newG.diet > .58 ? '它开始追逐别的居民——瓶里从此多了一位掠食者。' : '它对食物的选择变了。'],
    ['hue', (Math.min(Math.abs(newG.hue - oldG.hue), 360 - Math.abs(newG.hue - oldG.hue)) / 360) * .7, '它发出的光，换了一种颜色。'],
  ];
  diffs.sort((a, b) => b[1] - a[1]);
  return '比起先辈，' + diffs[0][2];
}

/* ═══════════════════════ 运行时常量与全局状态 ═══════════════════════ */
let S = null; // 可序列化的瓶中世界（会写进 localStorage）
const R = {   // 运行时资源（不存档）
  canvas: null, ctx: null, W: 0, H: 0, dpr: 1, cx: 0, cy: 0, rx: 0, ry: 0,
  speed: 1, paused: false, started: false, modalOpen: false, tool: 'dew',
  acc: 0, dewAcc: 0, dragging: false, pointer: null, mouse: null,
  hoverId: null, tipAgent: null, tipTime: 0, focusSp: null,
  byId: new Map(), sprites: new Map(), sparks: [], stars: [], moss: [],
  lastEntryId: null, speciesKey: '', lastHud: 0, lastSave: 0, lastTick: 0, lastShake: 0,
  toastTimer: 0, sparkCtx: null,
};

/* ═══════════════════════ 3 · 世界创建、物种与存档 ═══════════════════════ */
function addEvent(kind, text, key, cool) {
  if (key) {
    const last = S.chronicle.find(e => e.key === key);
    if (last && S.time - last.t < (cool || 30)) return null;
  }
  const e = { id: S.nextEntry++, t: S.time, day: dayAt(S.time), hour: hourAt(S.time), kind, text, key: key || undefined };
  S.chronicle.unshift(e);
  if (S.chronicle.length > MAX_CHRONICLE) S.chronicle.length = MAX_CHRONICLE;
  return e;
}
function speciesById(id) { return S.species.find(s => s.id === id); }

function createSpecies(genes, name, parentName) {
  const sp = { id: S.nextSp++, name: name || newSpeciesName(genes), genes: { ...genes }, count: 0, peak: 0, maxGen: 1, extinct: false, born: S.time, bornDay: dayAt(S.time), diedAt: null, parentName: parentName || null };
  S.species.push(sp);
  return sp;
}

function randPoint(k = 0.9, minK = 0) {
  const a = rand(TAU), rr = Math.sqrt(rand(minK * minK, k * k));
  return { x: R.cx + Math.cos(a) * R.rx * rr, y: R.cy + Math.sin(a) * R.ry * rr };
}
function insideEllipse(x, y, k = 0.96) {
  const nx = (x - R.cx) / R.rx, ny = (y - R.cy) / R.ry;
  return nx * nx + ny * ny <= k * k;
}

function blankWorld(soundOn) {
  return {
    version: 1, createdAt: Date.now(), time: 0, nextId: 1, nextSp: 1, nextDust: 1, nextDew: 1, nextEntry: 1,
    agents: [], dust: [], dew: [], species: [], chronicle: [], history: [], reviveAt: null,
    stats: { births: 0, deaths: 0, deathHunt: 0, deathStarve: 0, deathOld: 0, maxPop: 0, moss: 1, spawnAcc: 0, histAcc: 0, nextMuse: 18, lastSpecAt: 0 },
    settings: { sound: soundOn },
  };
}

function makeAgent(genes, spId, gen, x, y, energy, age) {
  age = age || 0;
  const a = {
    id: S.nextId++, sp: spId, gen, genes: { ...genes }, x, y, vx: rand(-6, 6), vy: rand(-6, 6), energy, age,
    maxAge: age + 76 + Math.random() * 72 + genes.size * 30, dir: rand(TAU), phase: rand(TAU), think: rand(0, .4),
    state: 'wander', targetId: null, fear: 0, fleeAng: 0, reproCd: rand(2, 9), killCd: rand(1.5, 4.5),
    trail: [], hueOff: rand(-9, 9), wob: rand(.7, 1.3), dead: false,
  };
  if (!insideEllipse(x, y, 0.9)) { x = R.cx + (x - R.cx) * .86; y = R.cy + (y - R.cy) * .86; a.x = x; a.y = y; }
  S.agents.push(a);
  return a;
}

function recountSpecies() {
  const counts = new Map();
  for (const a of S.agents) counts.set(a.sp, (counts.get(a.sp) || 0) + 1);
  for (const sp of S.species) { const c = counts.get(sp.id) || 0; sp.count = c; if (c > sp.peak) sp.peak = c; }
}

function populateWorld() {
  for (const tpl of TEMPLATES) {
    const genes = genesFromTemplate(tpl);
    const sp = createSpecies(genes, tpl.name, null);
    for (let i = 0; i < tpl.count; i++) {
      const p = randPoint(0.62);
      makeAgent(genes, sp.id, 1, p.x, p.y, 60 + rand(0, 16), i === 0 ? 0 : rand(0, 14));
    }
  }
  recountSpecies();
  S.history = [{ t: 0, pop: S.agents.length }];
  S.stats.maxPop = S.agents.length;
  // 初始纪年（由早到晚加入，最新的在最上面）
  addEvent('genesis', '你封存了一只玻璃瓶。瓶底有一层湿润的苔意，像是早就等着谁。');
  addEvent('note', '青萤偏爱结群，金露总是最先发现新的光尘；霜羽游得慢，却亮得最久。');
  addEvent('note', '绯梭独来独往。它的影子比瓶里所有居民都长——没有谁愿意游在它前面。');
  addEvent('genesis', '暮色里，青萤、霜羽、金露与绯梭睁开了眼睛。它们还不知道自己从何而来，却已经学会了朝光游去。');
}

function saveGame() {
  if (!S) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* 隐私模式或空间不足时静默 */ }
}
function loadGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || s.version !== 1 || !Array.isArray(s.agents) || !Array.isArray(s.species) || !Array.isArray(s.chronicle) || !Array.isArray(s.dust) || !Array.isArray(s.dew)) return null;
    s.settings = s.settings || { sound: true };
    if (typeof s.settings.sound !== 'boolean') s.settings.sound = true;
    s.stats = Object.assign({ births: 0, deaths: 0, deathHunt: 0, deathStarve: 0, deathOld: 0, maxPop: 0, moss: 1, spawnAcc: 0, histAcc: 0, nextMuse: 20, lastSpecAt: 0 }, s.stats || {});
    s.history = Array.isArray(s.history) ? s.history : [{ t: 0, pop: s.agents.length }];
    s.reviveAt = s.reviveAt ?? null;
    for (const k of ['nextId', 'nextSp', 'nextDust', 'nextDew', 'nextEntry']) if (typeof s[k] !== 'number') s[k] = 1;
    for (const a of s.agents) {
      a.trail = []; a.dead = false; a.think = 0; a.fear = 0; a.targetId = null; a.state = a.state || 'wander';
      a.phase = a.phase || rand(TAU); a.wob = a.wob || 1; a.hueOff = a.hueOff || 0;
      a.genes = a.genes || {};
    }
    for (const d of s.dust) { d.phase = d.phase || rand(TAU); d.size = d.size || 1; }
    for (const d of s.dew) { d.phase = d.phase || rand(TAU); d.ttl = d.ttl ?? 15; d.max = d.max || 26; d.vy = d.vy || 5; d.size = d.size || 1; }
    for (const sp of s.species) { if (sp.extinct === undefined) sp.extinct = sp.count === 0; if (!sp.genes) sp.genes = {}; }
    return s;
  } catch (e) { return null; }
}

/* ═══════════════════════ 4 · 模拟内核 ═══════════════════════ */
const DAY_MARKS = [
  { h: 5, text: '破晓时分，第一缕晨光斜斜地落进瓶口。守了一夜的微光，渐渐安静下来。', sfx: 'dawn' },
  { h: 17, text: '日影西斜，瓶壁被染成了琥珀色。暮色四合，居民们的脚步慢了下来。', sfx: 'dusk' },
  { h: 20, text: '入夜了。最后一点天光沉下去，瓶里的微光开始显得明亮。', sfx: 'night' },
];
const MUSE_LINES = [
  '瓶壁上的雾气聚了又散。没有谁注意到，玻璃外有一双眼睛。',
  '一粒光尘落下去，又被谁轻轻地接住。',
  '它们并不语言。可是每一次转身，都像是在回答什么。',
  '苔藓在瓶底缓缓解开。那是最早的森林，也是最后的。',
  '有一只停在瓶壁前，朝外望了很久——它看见的只有自己的倒影。',
  '微光并不属于任何一只。可每一只都在认真地发光。',
  '睡着的居民把自己蜷成小小一团，像谁遗落的标点。',
  '旧的光尘沉下去，被苔藓收留。明天，它们会再被分给谁。',
  '瓶中也有风。那是它们游动时彼此留下的尾迹。',
  '玻璃记得所有划过的光。哪怕只有一瞬。',
  '这里没有钟。它们靠光的浓淡辨认时间。',
  '两只相互绕行的光点忽然停住，又各自游开。',
  '一只初生的幼体跟在母亲身后，游得笨拙，却不肯落下。',
  '它们不知道“明天”是什么。可它们一直在朝那里游。',
];

function ambientEvent() {
  if (S.time < S.stats.nextMuse) return;
  S.stats.nextMuse = S.time + rand(24, 44);
  const pop = S.agents.length;
  const living = S.species.filter(s => !s.extinct && s.count > 0);
  if (!living.length) return;
  const big = living.reduce((m, s) => (s.count > m.count ? s : m), living[0]);
  let line;
  const roll = Math.random();
  if (pop >= 70 && roll < .5) line = `瓶中从未这样热闹过。${pop} 点微光同时亮着，连玻璃都变得温暖。`;
  else if (pop > 20 && big.count / pop > .6 && roll < .75) line = `「${big.name}」的身影越来越多了。${big.count} 只，占据了瓶中的大半个时辰。`;
  else if (living.length >= 8 && roll < .55) line = `数一数，瓶里已经住着 ${living.length} 种不同的光了。谁能想到，它们原本是一家人。`;
  else line = pick(MUSE_LINES);
  addEvent('note', line);
}

function spawnSparks(x, y, n, hue, spread) {
  spread = spread || 30;
  for (let i = 0; i < n; i++) {
    if (R.sparks.length > 220) break;
    const a = rand(TAU), s = rand(.2, 1) * spread;
    R.sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 4, life: rand(.4, 1.1), max: 1.1, hue: hue + rand(-14, 14), size: rand(.5, 1.3) });
  }
}

function dayTextDuration(sec) {
  const d = sec / DAY_LEN;
  if (d < 1) return '不到一日';
  return Math.round(d) + ' 日';
}

function noteEvent(key, text, cool) { return addEvent('note', text, key, cool); }

/* ── 灭绝与重生 ── */
function reconcileSpecies() {
  recountSpecies();
  for (const sp of S.species) {
    if (!sp.extinct && sp.count === 0 && sp.born < S.time) {
      sp.extinct = true; sp.diedAt = S.time;
      addEvent('extinct', `「${sp.name}」的最后一点微光熄灭了。它在这只瓶里存在了 ${dayTextDuration(S.time - sp.born)}，最多时有 ${sp.peak} 只。`);
      Sfx.play('extinct');
    }
  }
}
function revive() {
  S.reviveAt = null;
  const pool = TEMPLATES.filter(t => t.diet < .58);
  for (let i = pool.length - 1; i > 0; i--) { const j = randInt(0, i); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const chosen = Math.random() < .3 ? [pool[0]] : pool.slice(0, 2);
  const names = [];
  for (const tpl of chosen) {
    const g = genesFromTemplate(tpl);
    g.hue = (g.hue + rand(-30, 30) + 360) % 360;
    g.speed = clamp(g.speed + rand(-.14, .14), .2, .92);
    g.size = clamp(g.size + rand(-.12, .12), .2, .75);
    g.glow = clamp(g.glow + rand(-.12, .12), .35, .95);
    g.sense = clamp(g.sense + rand(-.1, .1), .3, .9);
    g.social = clamp(g.social + rand(-.1, .1), .25, .9);
    const sp = createSpecies(g, undefined, null);
    for (let i = 0; i < 3; i++) {
      const p = randPoint(0.46);
      const a = makeAgent(g, sp.id, 1, p.x, p.y, 68 + rand(0, 8), 0);
      a.reproCd = rand(4, 9);
    }
    sp.peak = 3;
    names.push(sp.name);
  }
  addEvent('genesis', `不知过了多久，瓶底重新亮起了微光——${names.join('、')}在寂静里醒来。这一次，它们会走出怎样的路？`);
  Sfx.play('species');
  toast(`瓶底又亮起了新的微光：${names.join('、')}`);
}

/* ── 主模拟步 ── */
function simStep(dt) {
  const prevHour = hourAt(S.time);
  S.time += dt;
  const hour = hourAt(S.time);
  for (const m of DAY_MARKS) {
    if (prevHour < m.h && hour >= m.h) { addEvent('time', m.text); Sfx.play(m.sfx); }
  }
  // 苔藓缓缓恢复
  S.stats.moss += (1 - S.stats.moss) * Math.min(1, dt * .06);
  // 自然生成光尘
  S.stats.spawnAcc += 3.6 * S.stats.moss * dt;
  let n = Math.floor(S.stats.spawnAcc); S.stats.spawnAcc -= n;
  for (let i = 0; i < n; i++) {
    if (S.dust.length < FOOD_CAP) {
      const p = randPoint(0.92);
      S.dust.push({ id: S.nextDust++, x: p.x, y: p.y, phase: rand(TAU), hue: rand(38, 56), size: rand(.7, 1.25), born: S.time });
    }
  }
  // 光露：缓缓下沉、旋舞、消散
  for (let i = S.dew.length - 1; i >= 0; i--) {
    const d = S.dew[i];
    d.ttl -= dt; d.y += d.vy * dt; d.x += Math.sin(d.phase + S.time * 1.7) * 4 * dt;
    if (d.ttl <= 0 || !insideEllipse(d.x, d.y, 0.9)) S.dew.splice(i, 1);
  }
  // 火花
  for (let i = R.sparks.length - 1; i >= 0; i--) {
    const p = R.sparks[i]; p.life -= dt;
    if (p.life <= 0) { R.sparks.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.exp(-1.6 * dt); p.vy = p.vy * Math.exp(-1.6 * dt) + 8 * dt;
  }
  // 居民
  R.byId = new Map(S.agents.map(a => [a.id, a]));
  const list = S.agents.slice();
  for (const a of list) { if (a.dead) continue; try { updateAgent(a, dt); } catch (err) { console.error(err); } }
  if (S.agents.some(a => a.dead)) { S.agents = S.agents.filter(a => !a.dead); R.byId = new Map(S.agents.map(a => [a.id, a])); }
  reconcileSpecies();
  // 空瓶与自发生成
  if (S.agents.length === 0) {
    if (S.reviveAt == null) S.reviveAt = S.time + rand(5, 7);
    else if (S.time >= S.reviveAt) revive();
  } else if (S.reviveAt != null) S.reviveAt = null;
  // 种群历史
  S.stats.histAcc += dt;
  if (S.stats.histAcc >= 2) {
    S.stats.histAcc -= 2;
    S.history.push({ t: S.time, pop: S.agents.length });
    if (S.history.length > 150) S.history.shift();
  }
  S.stats.maxPop = Math.max(S.stats.maxPop || 0, S.agents.length);
  ambientEvent();
}

/* ═══════════════════════ 5 · 行为与繁衍 ═══════════════════════ */
function foodInList(list, id) { for (const d of list) if (d.id === id) return d; return null; }

function chooseAction(a, vision, scale) {
  const g = a.genes;
  if (a.fear > .18) { a.state = 'flee'; a.targetId = null; a.think = .3; return; }
  // 掠食者：优先找比自己小、在感知范围内的居民
  if (g.diet > .58 && a.energy > 42 && a.energy < 97 && a.killCd <= 0) {
    let best = null, bd = Infinity; const r2 = Math.pow(vision * 1.15, 2);
    for (const o of S.agents) {
      if (o === a || o.dead) continue;
      if (o.genes.size > g.size * .95) continue;
      const dx = o.x - a.x, dy = o.y - a.y, d2 = dx * dx + dy * dy;
      if (d2 < bd && d2 < r2) { bd = d2; best = o; }
    }
    if (best) { a.state = 'hunt'; a.targetId = best.id; a.think = .4; return; }
  }
  // 光露（所有居民都优先追光，掠食者收益较低）
  let best = null, bd = Infinity; const dR2 = Math.pow(vision * 1.3, 2);
  for (const d of S.dew) {
    const dx = d.x - a.x, dy = d.y - a.y, d2 = dx * dx + dy * dy;
    if (d2 < dR2 && d2 < bd) { bd = d2; best = d; }
  }
  if (best) { a.state = 'seek'; a.targetId = best.id; a.think = .45; return; }
  if (a.energy < 99) {
    best = null; bd = vision * vision;
    for (const d of S.dust) {
      const dx = d.x - a.x, dy = d.y - a.y, d2 = dx * dx + dy * dy;
      if (d2 < bd) { bd = d2; best = d; }
    }
    if (best) { a.state = 'forage'; a.targetId = best.id; a.think = .45; return; }
  }
  if (g.social > .42 && a.energy > 45 && Math.random() < g.social * .45) { a.state = 'flock'; a.think = rand(.7, 1.8); a.targetId = null; return; }
  a.state = 'wander'; a.targetId = null; a.think = rand(.5, 1.3);
}

function eatFood(a, target, isDew) {
  let gain = isDew ? 24 : 12;
  if (a.genes.diet > .58) gain *= .55;
  a.energy = Math.min(100, a.energy + gain);
  if (isDew) {
    const i = S.dew.indexOf(target); if (i >= 0) S.dew.splice(i, 1);
    spawnSparks(a.x, a.y, 4, 46, 22); Sfx.play('dew');
  } else {
    const i = S.dust.indexOf(target); if (i >= 0) S.dust.splice(i, 1);
  }
}

function dropDust(x, y, count) {
  for (let i = 0; i < count; i++) {
    if (S.dust.length >= FOOD_CAP) return;
    S.dust.push({ id: S.nextDust++, x: clamp(x + rand(-9, 9), 6, R.W - 6), y: clamp(y + rand(-9, 9), 6, R.H - 6), phase: rand(TAU), hue: rand(40, 54), size: rand(.7, 1.1), born: S.time });
  }
}

function killPrey(pred, prey) {
  if (prey.dead) return;
  prey.dead = true; R.byId.delete(prey.id); S.stats.deaths++;
  S.stats.deathHunt = (S.stats.deathHunt || 0) + 1;
  const g = prey.genes;
  spawnSparks(prey.x, prey.y, 5 + Math.round(g.size * 8), g.hue + prey.hueOff, 30);
  Sfx.play('birth');
  noteEvent('hunt', `「${speciesById(pred.sp)?.name || '掠食者'}」掠过一道微光。在瓶里，每一次进食都是一次告别。`, 55);
}

function dieOf(a, cause) {
  if (a.dead) return;
  a.dead = true; R.byId.delete(a.id); S.stats.deaths++;
  if (cause === 'old') S.stats.deathOld = (S.stats.deathOld || 0) + 1;
  else S.stats.deathStarve = (S.stats.deathStarve || 0) + 1;
  dropDust(a.x, a.y, cause === 'old' ? 3 : 2);
  spawnSparks(a.x, a.y, 3, a.genes.hue + a.hueOff, 14);
}

function reproduce(a) {
  const ga = mutate(a.genes);
  const parentSp = speciesById(a.sp);
  let best = null, bestD = Infinity;
  for (const sp of S.species) {
    if (sp.extinct) continue;
    const d = geneDist(ga, sp.genes);
    if (d < bestD) { bestD = d; best = sp; }
  }
  const living = S.species.filter(s => !s.extinct).length;
  const gapOk = S.time - (S.stats.lastSpecAt ?? 0) >= SPEC_MIN_GAP;
  const parentOk = !parentSp || parentSp.count >= 2;
  const canSpeciate = gapOk && parentOk && (!best || bestD > SPEC_THRESH) && living < MAX_SPECIES_LIVING && S.species.length < MAX_SPECIES_TOTAL;
  let sp;
  if (canSpeciate) {
    // 新种往往带一抹新的颜色：在遗传色相上再做一个可见的跃迁
    ga.hue = (ga.hue + rand(-28, 28) + 360) % 360;
    sp = createSpecies(ga, undefined, parentSp ? parentSp.name : null);
    sp.maxGen = Math.max(sp.maxGen, a.gen + 1);
    S.stats.lastSpecAt = S.time;
    addEvent('species', `在${parentSp ? '「' + parentSp.name + '」' : ''}的后代里，有一支走出了不同的路——新物种「${sp.name}」诞生了。${speciationLine(parentSp ? parentSp.genes : ga, ga)}`);
    Sfx.play('species');
    toast(`新物种「${sp.name}」在瓶中出现了`);
  } else {
    sp = best || createSpecies(ga, undefined, parentSp ? parentSp.name : null);
    if (a.gen + 1 > sp.maxGen) sp.maxGen = a.gen + 1;
  }
  const ang = rand(TAU), r = rand(6, 12) * (R.W / 420);
  let cx = a.x + Math.cos(ang) * r, cy = a.y + Math.sin(ang) * r;
  if (!insideEllipse(cx, cy, 0.9)) { cx = R.cx + (cx - R.cx) * .86; cy = R.cy + (cy - R.cy) * .86; }
  const child = makeAgent(ga, sp.id, a.gen + 1, cx, cy, 36 + rand(0, 4), 0);
  child.dir = a.dir; child.vx = a.vx * .6 + rand(-8, 8); child.vy = a.vy * .6 + rand(-8, 8);
  child.reproCd = ga.diet > .58 ? rand(18, 26) : rand(4, 9);
  R.byId.set(child.id, child);
  S.stats.births++;
  spawnSparks(a.x, a.y, 2, ga.hue, 12);
  Sfx.play('birth');
}

function updateAgent(a, dt) {
  const g = a.genes;
  const scale = R.W / 420;
  a.age += dt; a.phase += dt * (2.2 + g.glow * 2.8);
  a.reproCd = Math.max(0, a.reproCd - dt);
  a.killCd = Math.max(0, a.killCd - dt);
  if (a.fear > 0) a.fear = Math.max(0, a.fear - dt * .42);
  // 代谢：速度、体型、发光与掠食都要付出能量
  a.energy -= (0.33 + g.speed * .40 + g.size * .14 + g.glow * .10 + (g.diet > .58 ? .16 : 0)) * dt;
  if (a.energy <= 0) { dieOf(a, 'starve'); return; }
  if (a.age > a.maxAge) { dieOf(a, 'old'); return; }

  const vision = (42 + g.sense * 92) * scale;
  // 感知天敌：草食者发现附近的掠食者便会惊逃。感知半径小于掠食者的视野，因此仍可能被伏击。
  if (g.diet <= .58) {
    let threat = null, td2 = Infinity;
    const fearR = (30 + g.sense * 76) * scale;
    for (const o of S.agents) {
      if (o === a || o.dead || o.genes.diet <= .58) continue;
      if (g.size > o.genes.size * .95) continue; // 追不上自己的小掠食者不必害怕
      const ddx = a.x - o.x, ddy = a.y - o.y, dd = ddx * ddx + ddy * ddy;
      if (dd < fearR * fearR && dd < td2) { td2 = dd; threat = o; }
    }
    if (threat) {
      a.fear = Math.max(a.fear, .92);
      a.fleeAng = Math.atan2(a.y - threat.y, a.x - threat.x);
    }
  }
  a.think -= dt;
  if (a.fear > .18) { a.state = 'flee'; a.targetId = null; }
  else if (a.state === 'flee') { a.state = 'wander'; a.think = 0; }
  if (a.think <= 0) chooseAction(a, vision, scale);

  const px = a.x, py = a.y;
  let tx = px, ty = py, hasTarget = false;
  let desiredSpeed = (15 + g.speed * 36) * scale;

  if (a.state === 'flee') {
    tx = px + Math.cos(a.fleeAng) * 100; ty = py + Math.sin(a.fleeAng) * 100; hasTarget = true;
    desiredSpeed *= 1.28 + .28 * a.fear;
  } else if (a.state === 'hunt' || a.state === 'seek' || a.state === 'forage') {
    let t = null;
    if (a.state === 'hunt') t = R.byId.get(a.targetId) || null;
    else t = foodInList(a.state === 'seek' ? S.dew : S.dust, a.targetId);
    if (!t || t.dead) { a.state = 'wander'; a.think = 0; a.targetId = null; }
    else {
      tx = t.x; ty = t.y; hasTarget = true;
      if (a.state === 'hunt') desiredSpeed *= 1.14;
      else if (a.state === 'seek') desiredSpeed *= .95;
      const dx = tx - px, dy = ty - py, d2 = dx * dx + dy * dy;
      let reach;
      if (a.state === 'hunt') reach = (7 + g.size * 4) * scale + t.genes.size * 4 * scale;
      else if (a.state === 'seek') reach = 8.5 * scale;
      else reach = 6.5 * scale;
      if (d2 < reach * reach) {
        if (a.state === 'hunt') {
          if (a.killCd <= 0) {
            a.energy = Math.min(100, a.energy + 21 + Math.min(10, t.energy * .25));
            killPrey(a, t); a.killCd = 3.8; a.think = 0; a.state = 'wander'; a.targetId = null;
          }
        } else {
          eatFood(a, t, a.state === 'seek'); a.think = 0; a.state = 'wander'; a.targetId = null;
        }
      }
    }
  } else if (a.state === 'flock') {
    let avx = 0, avy = 0, ccx = 0, ccy = 0, n = 0;
    const look = 62 * scale;
    for (const o of S.agents) {
      if (o === a || o.dead || o.sp !== a.sp) continue;
      const dx = o.x - px, dy = o.y - py;
      if (dx * dx + dy * dy < look * look) { avx += o.vx; avy += o.vy; ccx += o.x; ccy += o.y; n++; if (n >= 7) break; }
    }
    if (n > 0) {
      tx = px + avx / n + (ccx / n - px) * .22; ty = py + avy / n + (ccy / n - py) * .22;
      hasTarget = true; desiredSpeed *= .85;
    } else {
      a.dir += rand(-1, 1) * dt * 2;
      tx = px + Math.cos(a.dir) * 100; ty = py + Math.sin(a.dir) * 100; hasTarget = true; desiredSpeed *= .6;
    }
  } else { // wander
    a.dir += rand(-1, 1) * dt * 2.2 + Math.sin(a.age * 1.3 + a.wob * 3) * dt * .8;
    tx = px + Math.cos(a.dir) * 100; ty = py + Math.sin(a.dir) * 100; hasTarget = true;
    desiredSpeed *= .55;
  }

  let dvx = 0, dvy = 0;
  if (hasTarget) { const dx = tx - px, dy = ty - py, m = Math.hypot(dx, dy) || 1; dvx = dx / m * desiredSpeed; dvy = dy / m * desiredSpeed; }
  // 边界：靠近瓶壁时轻轻往里收
  const nx = (px - R.cx) / R.rx, ny = (py - R.cy) / R.ry, rr = nx * nx + ny * ny;
  if (rr > .7) { const push = (rr - .7) * 170 * scale; dvx -= nx * push; dvy -= ny * push; }
  // 个体间距（分离）
  for (const o of S.agents) {
    if (o === a || o.dead) continue;
    const dx = px - o.x, dy = py - o.y, d2 = dx * dx + dy * dy;
    const rad = (10 + g.size * 8) * scale + (o.genes.size || .4) * 7 * scale;
    if (d2 > .01 && d2 < rad * rad) { const d = Math.sqrt(d2); const f = (1 - d / rad) * 80 * scale; dvx += dx / d * f; dvy += dy / d * f; }
  }
  const resp = smooth(a.state === 'flee' ? 4.5 : (a.state === 'wander' ? 2.4 : 4.2), dt);
  a.vx += (dvx - a.vx) * resp; a.vy += (dvy - a.vy) * resp;
  a.x += a.vx * dt; a.y += a.vy * dt;
  // 椭圆边界：投影回瓶内并反弹
  const ex = (a.x - R.cx) / R.rx, ey = (a.y - R.cy) / R.ry, er = Math.hypot(ex, ey);
  if (er > .985) {
    const k = .985 / er; a.x = R.cx + (a.x - R.cx) * k; a.y = R.cy + (a.y - R.cy) * k;
    const nln = Math.hypot(ex / R.rx, ey / R.ry) || 1; const nxn = (ex / R.rx) / nln, nyn = (ey / R.ry) / nln;
    const dot = a.vx * nxn + a.vy * nyn;
    if (dot > 0) { a.vx -= 1.7 * dot * nxn; a.vy -= 1.7 * dot * nyn; }
    if (a.state === 'wander') a.dir += rand(-2.2, 2.2);
    if (a.state === 'flee') a.fleeAng += rand(-.9, .9);
  }
  // 尾迹（短时记忆）
  const lastT = a.trail.length ? a.trail[a.trail.length - 1] : null;
  if (!lastT || (a.x - lastT.x) * (a.x - lastT.x) + (a.y - lastT.y) * (a.y - lastT.y) > Math.pow(2.6 * scale, 2)) {
    a.trail.push({ x: a.x, y: a.y });
    if (a.trail.length > 9) a.trail.shift();
  }
  // 繁衍
  const isPred = g.diet > .58;
  let canBreed = a.energy > (isPred ? 86 : REPRO_ENERGY) && a.age > (isPred ? 16 : MIN_REPRO_AGE) && a.reproCd <= 0 && S.agents.length < POP_CAP;
  if (canBreed && isPred) {
    // 掠食者需要领地与足够的猎物：约占一成时便暂停繁衍，避免把整瓶吃空
    let preds = 0; for (const o of S.agents) if (o.genes.diet > .58) preds++;
    if ((preds + 1) * 9 > S.agents.length || S.agents.length - preds < 14) canBreed = false;
  }
  if (canBreed) {
    a.energy -= REPRO_COST; a.reproCd = (isPred ? 30 : REPRO_CD) + rand(0, 4);
    reproduce(a);
  }
}

/* ═══════════════════════ 6 · 声音（Web Audio） ═══════════════════════ */
const Sfx = {
  ctx: null, master: null, enabled: true, nextBell: 0, lastDew: -9, lastBirth: -9,
  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = new AC(); this.ctx = c;
      const m = c.createGain(); m.gain.value = 0; m.connect(c.destination); this.master = m;
      try {
        const padG = c.createGain(); padG.gain.value = .05; padG.connect(m);
        const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420; f.Q.value = .5; f.connect(padG);
        [[110, .5], [164.81, .3], [220, .16]].forEach(([hz, v]) => {
          const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = hz;
          const gg = c.createGain(); gg.gain.value = v; o.connect(gg); gg.connect(f); o.start();
        });
        const lfo = c.createOscillator(); lfo.frequency.value = .07; const lg = c.createGain(); lg.gain.value = .018;
        lfo.connect(lg); lg.connect(padG.gain); lfo.start();
      } catch (e) { /* 环境音失败不影响游戏 */ }
      this.nextBell = c.currentTime + 2.5;
    } catch (e) { this.ctx = null; }
  },
  resume() { try { if (this.ctx && this.ctx.state === 'suspended') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } } catch (e) {} },
  setEnabled(on) {
    this.enabled = !!on; if (!this.ctx) return;
    try { const t = this.ctx.currentTime; this.master.gain.cancelScheduledValues(t); this.master.gain.setTargetAtTime(on ? .9 : 0, t, .2); if (on) this.resume(); } catch (e) {}
  },
  ready() { return !!(this.ctx && this.enabled && this.ctx.state === 'running'); },
  tone(freq, dur, type, gain, when, freqEnd) {
    if (!this.ready()) return;
    try {
      const c = this.ctx, t = c.currentTime + Math.max(0, when || 0);
      const o = c.createOscillator(); o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(.0002, gain), t + .014); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + .06);
    } catch (e) {}
  },
  noise(dur, gain, freq, when) {
    if (!this.ready()) return;
    try {
      const c = this.ctx, t = c.currentTime + (when || 0), len = Math.max(1, Math.floor(c.sampleRate * dur));
      const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource(); src.buffer = buf;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = .9;
      const g = c.createGain(); g.gain.value = gain;
      src.connect(f); f.connect(g); g.connect(this.master); src.start(t);
    } catch (e) {}
  },
  play(name) {
    if (!this.ready()) return;
    const now = this.ctx.currentTime;
    switch (name) {
      case 'dew': if (now - this.lastDew < .12) return; this.lastDew = now; this.tone(1318.5, .32, 'sine', .03); this.tone(1760, .28, 'sine', .02, .05); break;
      case 'feed': this.tone(392, .4, 'sine', .045); this.tone(587.3, .5, 'sine', .035, .07); this.noise(.18, .02, 900); break;
      case 'shake': this.tone(92, .5, 'sine', .06, 0, 46); this.tone(140, .3, 'triangle', .022, 0, 70); this.noise(.45, .05, 480); break;
      case 'birth': if (now - this.lastBirth < .4) return; this.lastBirth = now; this.tone(880, .26, 'sine', .026); this.tone(1174.7, .3, 'sine', .022, .06); break;
      case 'species': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, .9, 'sine', .052, i * .11)); this.tone(261.6, 1.4, 'sine', .028); break;
      case 'extinct': [392, 329.6, 261.6].forEach((f, i) => this.tone(f, 1, 'sine', .045, i * .22)); break;
      case 'dawn': [523.25, 783.99, 659.25].forEach((f, i) => this.tone(f, 1.1, 'sine', .034, i * .18)); break;
      case 'dusk': [392, 329.6].forEach((f, i) => this.tone(f, 1.2, 'sine', .034, i * .2)); break;
      case 'night': [220, 164.8].forEach((f, i) => this.tone(f, 1.4, 'sine', .03, i * .25)); break;
      case 'tap': this.tone(660, .12, 'sine', .016); break;
    }
  },
  tick() {
    if (!this.ready()) return;
    const c = this.ctx;
    if (c.currentTime < this.nextBell) return;
    this.nextBell = c.currentTime + 2.4 + Math.random() * 4.8;
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5, 1174.66, 1318.5, 1568];
    const f = scale[Math.floor(Math.random() * scale.length)];
    this.tone(f, 1.4 + Math.random() * 1.2, 'sine', .014 + Math.random() * .012);
    if (Math.random() < .3) this.tone(f * 2, .9, 'sine', .004, .25);
  },
};

/* ═══════════════════════ 7 · 渲染 ═══════════════════════ */
function mixRGB(a, b, t) { return `rgb(${Math.round(lerp(a[0], b[0], t))},${Math.round(lerp(a[1], b[1], t))},${Math.round(lerp(a[2], b[2], t))})`; }

function spriteFor(hue) {
  if (!R.sprites) R.sprites = new Map();
  const key = ((Math.round(hue / 6) * 6) % 360 + 360) % 360;
  let cv = R.sprites.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas'); cv.width = 96; cv.height = 96;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, 'rgba(255,252,238,1)');
  g.addColorStop(.10, `hsla(${key},100%,86%,.96)`);
  g.addColorStop(.28, `hsla(${key},96%,62%,.52)`);
  g.addColorStop(.58, `hsla(${key},96%,54%,.16)`);
  g.addColorStop(1, `hsla(${key},96%,52%,0)`);
  c.fillStyle = g; c.fillRect(0, 0, 96, 96);
  R.sprites.set(key, cv);
  return cv;
}
function drawGlow(c, x, y, hue, r) { const s = spriteFor(hue); c.drawImage(s, x - r, y - r, r * 2, r * 2); }

function buildDecor() {
  R.stars = []; R.moss = [];
  const W = R.W, H = R.H, sc = W / 420;
  for (let i = 0; i < 46; i++) {
    const p = randPoint(.94);
    R.stars.push({ x: p.x, y: p.y, r: rand(.5, 1.5) * Math.max(.8, sc), a: rand(.12, .38), tw: rand(.4, 1.8), ph: rand(TAU), col: Math.random() < .22 ? 'rgba(255,228,180,1)' : 'rgba(180,230,225,1)' });
  }
  for (let i = 0; i < 170; i++) {
    const ang = Math.PI * (.14 + Math.random() * .72), rr = .64 + Math.pow(Math.random(), .65) * .32;
    R.moss.push({ x: R.cx + Math.cos(ang) * R.rx * rr, y: R.cy + Math.sin(ang) * R.ry * rr, r: rand(.6, 2.2) * sc, a: rand(.1, .4), tw: rand(.5, 2.2), ph: rand(TAU), col: Math.random() < .18 ? 'rgba(240,208,140,1)' : 'rgba(96,224,170,1)' });
  }
}

function resizeCanvas() {
  if (!R.canvas) return;
  const rect = R.canvas.getBoundingClientRect();
  const w = Math.round(rect.width), h = Math.round(rect.height);
  if (w < 40 || h < 40) return; // 布局尚未完成
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const oldW = R.W, oldH = R.H;
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (R.canvas.width !== pw || R.canvas.height !== ph) { R.canvas.width = pw; R.canvas.height = ph; }
  R.W = w; R.H = h; R.dpr = dpr; R.cx = w / 2; R.cy = h / 2; R.rx = w / 2 - 12; R.ry = h / 2 - 12;
  if (S && oldW > 0 && oldH > 0 && (oldW !== w || oldH !== h)) {
    const sx = w / oldW, sy = h / oldH;
    const fit = p => { const ex = (p.x - R.cx) / R.rx, ey = (p.y - R.cy) / R.ry, er = Math.hypot(ex, ey); if (er > .95) { p.x = R.cx + (p.x - R.cx) * .95 / er; p.y = R.cy + (p.y - R.cy) * .95 / er; } };
    for (const a of S.agents) { a.x *= sx; a.y *= sy; a.vx *= sx; a.vy *= sy; if (a.trail) for (const t of a.trail) { t.x *= sx; t.y *= sy; } fit(a); }
    for (const d of S.dust) { d.x *= sx; d.y *= sy; fit(d); }
    for (const d of S.dew) { d.x *= sx; d.y *= sy; fit(d); }
    for (const p of R.sparks) { p.x *= sx; p.y *= sy; }
  }
  buildDecor();
}

function render() {
  if (!R.ctx || !S || !R.W) return;
  const c = R.ctx, W = R.W, H = R.H, t = S.time;
  c.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
  const hour = hourAt(t);
  const dayF = clamp((Math.sin(((hour - 6) / 24) * TAU) + .35) / 1.35, 0, 1);
  const twi = Math.exp(-Math.pow((hour - 6.4) / 1.7, 2)) + Math.exp(-Math.pow((hour - 18.6) / 1.7, 2));
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;

  // 1. 瓶内天色
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, mixRGB([4, 10, 19], [12, 38, 50], dayF));
  g.addColorStop(.55, mixRGB([6, 18, 29], [18, 54, 60], dayF));
  g.addColorStop(1, mixRGB([9, 24, 36], [24, 66, 64], dayF));
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  if (twi > .01) { const tg = c.createLinearGradient(0, 0, 0, H * .75); tg.addColorStop(0, `rgba(240,170,90,${(.13 * twi).toFixed(3)})`); tg.addColorStop(1, 'rgba(240,170,90,0)'); c.fillStyle = tg; c.fillRect(0, 0, W, H * .75); }
  const top = c.createRadialGradient(W * .5, -H * .08, 10, W * .5, -H * .08, H * .75);
  top.addColorStop(0, `rgba(160,235,225,${(.15 + .08 * dayF).toFixed(3)})`); top.addColorStop(1, 'rgba(160,235,225,0)');
  c.fillStyle = top; c.fillRect(0, 0, W, H * .8);

  c.globalCompositeOperation = 'lighter';
  // 2. 从瓶口斜落的天光
  const ba = .03 + .05 * dayF, beam = c.createLinearGradient(W * .62, 0, W * .2, H * .82);
  beam.addColorStop(0, `rgba(190,240,225,${ba.toFixed(3)})`); beam.addColorStop(1, 'rgba(190,240,225,0)');
  c.fillStyle = beam; c.beginPath(); c.moveTo(W * .52, 0); c.lineTo(W * .72, 0); c.lineTo(W * .5, H * .88); c.lineTo(W * .08, H * .76); c.closePath(); c.fill();
  // 3. 悬浮星尘
  for (const s of R.stars) { const a = s.a * (.45 + .55 * Math.sin(t * s.tw + s.ph)); if (a <= 0) continue; c.globalAlpha = clamp(a, 0, 1); c.fillStyle = s.col; c.beginPath(); c.arc(s.x, s.y, s.r, 0, TAU); c.fill(); }
  c.globalAlpha = 1;
  // 4. 瓶底苔藓
  if (R.moss.length) {
    const mg = c.createRadialGradient(W * .5, H * .93, 6, W * .5, H * .93, W * .6);
    mg.addColorStop(0, `rgba(64,196,152,${(.1 + .04 * dayF).toFixed(3)})`); mg.addColorStop(.6, 'rgba(40,140,120,.05)'); mg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = mg; c.fillRect(0, H * .58, W, H * .42);
    for (const m of R.moss) { c.globalAlpha = clamp(m.a * (.55 + .45 * Math.sin(t * m.tw + m.ph)), 0, 1); c.fillStyle = m.col; c.beginPath(); c.arc(m.x, m.y, m.r, 0, TAU); c.fill(); }
    c.globalAlpha = 1;
  }
  // 5. 光尘（食物）
  const sc = W / 420;
  for (const d of S.dust) {
    const a = .55 + .45 * Math.sin(t * 2 + d.phase);
    c.globalAlpha = .5 + .35 * a; drawGlow(c, d.x, d.y, d.hue, (8 + d.size * 7) * sc * (.8 + .3 * a));
  }
  // 6. 光露（玩家洒下的星星）
  for (const d of S.dew) {
    const a = .78 + .22 * Math.sin(t * 2.8 + d.phase);
    c.globalAlpha = 1; drawGlow(c, d.x, d.y, d.hue, (22 + d.size * 10) * sc * a);
    c.globalAlpha = .8; c.fillStyle = 'rgba(255,244,214,.95)'; c.beginPath(); c.arc(d.x, d.y, 1.8 + d.size * .8, 0, TAU); c.fill();
    const arm = (7 + d.size * 5) * sc * a; c.strokeStyle = 'rgba(255,232,180,.5)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(d.x - arm, d.y); c.lineTo(d.x + arm, d.y); c.moveTo(d.x, d.y - arm); c.lineTo(d.x, d.y + arm); c.stroke();
  }
  // 7. 火花
  for (const p of R.sparks) {
    const a = clamp(p.life / p.max, 0, 1); c.globalAlpha = a * .8; drawGlow(c, p.x, p.y, p.hue, (5 + p.size * 8) * sc * (.6 + .4 * a));
  }
  c.globalAlpha = 1; c.lineCap = 'round';
  // 8. 尾迹
  for (const a of S.agents) {
    if (a.dead) continue; const tr = a.trail; if (!tr || tr.length < 2) continue;
    const h = (a.genes.hue + a.hueOff + 360) % 360;
    c.strokeStyle = `hsl(${Math.round(h)},90%,72%)`;
    for (let i = 1; i < tr.length; i++) {
      const k = i / tr.length; c.globalAlpha = .03 + .24 * k * k; c.lineWidth = (0.8 + k * 1.6) * (.8 + a.genes.size) * sc;
      c.beginPath(); c.moveTo(tr[i - 1].x, tr[i - 1].y); c.lineTo(tr[i].x, tr[i].y); c.stroke();
    }
  }
  c.globalAlpha = 1;
  // 9. 生物外晕
  for (const a of S.agents) {
    if (a.dead) continue; const gg = a.genes;
    const pulse = .9 + .1 * Math.sin(a.phase * 1.4 + a.wob * 3);
    c.globalAlpha = .8; drawGlow(c, a.x, a.y, gg.hue + a.hueOff, (11 + gg.size * 9 + gg.glow * 13) * sc * pulse * (1 + .22 * a.fear));
  }
  c.globalAlpha = 1;
  // 10. 悬停高亮
  if (R.hoverId) {
    const a = R.byId.get(R.hoverId) || S.agents.find(x => x.id === R.hoverId);
    if (a && !a.dead) { c.globalAlpha = .85; c.strokeStyle = 'rgba(255,240,210,.9)'; c.lineWidth = 1.2; c.beginPath(); c.arc(a.x, a.y, (15 + a.genes.size * 9) * sc, 0, TAU); c.stroke(); c.globalAlpha = 1; }
  }
  // 11. 生物核心（source-over，保证亮点足够实）
  c.globalCompositeOperation = 'source-over';
  for (const a of S.agents) {
    if (a.dead) continue; const gg = a.genes, h = (gg.hue + a.hueOff + 360) % 360;
    const rot = (a.vx || a.vy) ? Math.atan2(a.vy, a.vx) : a.dir;
    const L = (3.2 + gg.size * 4.2) * sc, Wd = (2.3 + gg.size * 2.4) * sc;
    c.fillStyle = `hsl(${Math.round(h)},100%,88%)`;
    c.beginPath(); c.ellipse(a.x, a.y, L, Wd, rot, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,252,240,.95)';
    c.beginPath(); c.arc(a.x + Math.cos(rot) * L * .25, a.y + Math.sin(rot) * L * .25, Math.max(1, L * .36), 0, TAU); c.fill();
  }
  // 12. 图鉴聚焦环
  if (R.focusSp) {
    const sp = speciesById(R.focusSp);
    const rr = (19 + (sp ? sp.genes.size : .4) * 9) * sc;
    c.strokeStyle = 'rgba(255,226,170,.42)'; c.lineWidth = 1; c.setLineDash([3, 5]); c.lineDashOffset = -(t * 10) % 8;
    for (const a of S.agents) { if (a.sp !== R.focusSp || a.dead) continue; c.beginPath(); c.arc(a.x, a.y, rr, 0, TAU); c.stroke(); }
    c.setLineDash([]);
  }
  // 13. 暗角
  const vg = c.createRadialGradient(W * .5, H * .46, Math.min(W, H) * .3, W * .5, H * .5, Math.max(W, H) * .72);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(1,6,12,.58)');
  c.fillStyle = vg; c.fillRect(0, 0, W, H);
}

/* ═══════════════════════ 8 · HUD 同步 ═══════════════════════ */
function setText(id, text) { const el = $(id); if (el && el.textContent !== text) el.textContent = text; }

function healthIndex() {
  const pop = S.agents.length;
  if (!pop) return 0;
  const living = S.species.filter(s => s.count > 0 && !s.extinct);
  let even = 0;
  if (living.length > 1) {
    let H = 0; for (const sp of living) { const p = sp.count / pop; H -= p * Math.log(p); }
    even = H / Math.log(living.length);
  } else if (living.length === 1) even = .45;
  const foodScore = Math.min(1, (S.dust.length + S.dew.length * 2) / Math.max(8, pop * .8));
  return Math.round(clamp(18 + Math.min(24, pop * .52) + living.length * 3.2 + even * 16 + foodScore * 8 + (S.stats.moss - 1) * 20, 0, 100));
}

function drawSparkline() {
  const c2 = $('sparkline'); if (!c2) return;
  const c = R.sparkCtx || (R.sparkCtx = c2.getContext('2d'));
  const w = c2.width, h = c2.height;
  c.clearRect(0, 0, w, h);
  const data = S.history.slice(-70).map(p => p.pop);
  data.push(S.agents.length);
  if (data.length === 1) data.unshift(0);
  const n = data.length, max = Math.max(6, ...data) * 1.2, padX = 6, padY = 9;
  const pts = data.map((v, i) => ({ x: padX + (i / (n - 1)) * (w - 2 * padX), y: h - padY - (v / max) * (h - 2 * padY) }));
  c.beginPath(); c.moveTo(pts[0].x, h); for (const p of pts) c.lineTo(p.x, p.y); c.lineTo(pts[n - 1].x, h); c.closePath();
  const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(236,203,144,.3)'); g.addColorStop(1, 'rgba(236,203,144,0)'); c.fillStyle = g; c.fill();
  c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < n - 1; i++) { const xc = (pts[i].x + pts[i + 1].x) / 2, yc = (pts[i].y + pts[i + 1].y) / 2; c.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc); }
  c.lineTo(pts[n - 1].x, pts[n - 1].y);
  c.strokeStyle = 'rgba(236,203,144,.85)'; c.lineWidth = 2.4; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke();
  const last = pts[n - 1]; c.fillStyle = '#ffe4ad'; c.beginPath(); c.arc(last.x, last.y, 3.4, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(255,228,173,.35)'; c.lineWidth = 2; c.beginPath(); c.arc(last.x, last.y, 6.5, 0, TAU); c.stroke();
}

function rebuildTimeline() {
  const tl = $('timeline'); if (!tl) return;
  const prev = R.lastEntryId;
  const frag = document.createDocumentFragment();
  for (const e of S.chronicle.slice(0, 70)) {
    const art = document.createElement('article');
    art.className = 'entry kind-' + e.kind;
    if (prev != null && e.id > prev) art.classList.add('is-new');
    const meta = document.createElement('div'); meta.className = 'entry-meta';
    const time = document.createElement('span'); time.textContent = `第 ${e.day} 日 · ${periodInfo(e.hour).name}`;
    const tag = document.createElement('span'); tag.className = 'entry-tag'; tag.textContent = KIND_LABEL[e.kind] || '瓶语';
    meta.append(time, tag);
    const p = document.createElement('p'); p.className = 'entry-text'; p.textContent = e.text;
    art.append(meta, p); frag.appendChild(art);
  }
  tl.replaceChildren(frag); tl.scrollTop = 0;
  R.lastEntryId = S.chronicle.length ? S.chronicle[0].id : 0;
  setText('entryCount', `共 ${S.chronicle.length} 则`);
}

function speciesKey() { return S.species.map(s => `${s.id}:${s.count}:${s.extinct ? 1 : 0}:${s.peak}:${s.maxGen}`).join('|') + '#' + R.focusSp; }

function rebuildSpecies() {
  const list = $('speciesList'); if (!list) return;
  const arr = S.species.slice().sort((a, b) => ((a.extinct ? 1 : 0) - (b.extinct ? 1 : 0)) || (a.id - b.id));
  const frag = document.createDocumentFragment();
  for (const sp of arr) {
    const card = document.createElement('div');
    card.className = 'sp-card' + (sp.extinct ? ' is-extinct' : '') + (R.focusSp === sp.id ? ' is-focus' : '');
    card.setAttribute('role', 'listitem'); card.tabIndex = 0; card.dataset.sp = String(sp.id);
    card.setAttribute('aria-label', `${sp.name}，${sp.genes.diet > .58 ? '掠食者' : '草食者'}，现存 ${sp.count} 只`);
    const row = document.createElement('div'); row.className = 'sp-row';
    const orb = document.createElement('i'); orb.className = 'sp-orb'; orb.style.setProperty('--h', String(Math.round(sp.genes.hue)));
    const name = document.createElement('span'); name.className = 'sp-name'; name.textContent = sp.name;
    const tag = document.createElement('span'); tag.className = 'sp-tag' + (sp.genes.diet > .58 ? ' pred' : ''); tag.textContent = sp.genes.diet > .58 ? '掠食' : '草食';
    const cnt = document.createElement('span'); cnt.className = 'sp-count'; cnt.textContent = '×' + sp.count;
    row.append(orb, name, tag, cnt); card.appendChild(row);
    if (R.focusSp === sp.id) {
      const d = document.createElement('div'); d.className = 'sp-detail'; d.style.setProperty('--h', String(Math.round(sp.genes.hue)));
      for (const [label, k] of [['速度', 'speed'], ['感知', 'sense'], ['群性', 'social'], ['体型', 'size']]) {
        const tr = document.createElement('div'); tr.className = 'trait-row';
        const lab = document.createElement('span'); lab.textContent = label;
        const bar = document.createElement('div'); bar.className = 'trait-bar';
        const bi = document.createElement('i'); bi.style.width = Math.round(clamp(sp.genes[k] || 0, 0, 1) * 100) + '%'; bar.appendChild(bi);
        const val = document.createElement('b'); val.textContent = String(Math.round((sp.genes[k] || 0) * 100));
        tr.append(lab, bar, val); d.appendChild(tr);
      }
      const note = document.createElement('p'); note.className = 'sp-note';
      let nt = `生于第 ${sp.bornDay} 日` + (sp.parentName ? ` · 由「${sp.parentName}」分化` : '') + ` · 已传至第 ${sp.maxGen} 代`;
      if (sp.extinct) nt += ` · 于第 ${dayAt(sp.diedAt ?? S.time)} 日绝迹`;
      note.textContent = nt; d.appendChild(note);
      card.appendChild(d);
    }
    frag.appendChild(card);
  }
  list.replaceChildren(frag);
  R.speciesKey = speciesKey();
  setText('codexCount', 'SPECIES · ' + arr.filter(s => !s.extinct).length);
}

function syncHud(force) {
  if (!S) return;
  const hour = hourAt(S.time), pi = periodInfo(hour);
  setText('dayNum', String(dayAt(S.time)));
  setText('clock', clockStr(hour)); setText('periodGlyph', pi.glyph); setText('periodWord', pi.word);
  const dial = $('dial'); if (dial) dial.style.setProperty('--p', (hour / 24 * 100).toFixed(1));
  const bar = $('dayBar'); if (bar) bar.style.width = (hour / 24 * 100).toFixed(1) + '%';
  const now = performance.now();
  if (!force && now - R.lastHud < 180) return;
  R.lastHud = now;
  setText('statPop', String(S.agents.length));
  setText('statSpecies', String(S.species.filter(s => !s.extinct).length));
  setText('statHealth', String(healthIndex()));
  drawSparkline();
  const key = speciesKey();
  if (force || key !== R.speciesKey) rebuildSpecies();
  if (!S.chronicle.length || S.chronicle[0].id !== R.lastEntryId) rebuildTimeline();
}

/* ═══════════════════════ 9 · 交互、导出与留影 ═══════════════════════ */
function toast(text) {
  const el = $('toast'); if (!el) return;
  el.textContent = text; el.classList.add('is-on');
  clearTimeout(R.toastTimer); R.toastTimer = setTimeout(() => el.classList.remove('is-on'), 2400);
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const HINTS = { dew: '按住瓶身拖动 · 洒下光露，看居民追光', feed: '轻点瓶内任意处 · 投下一枚养料', shake: '轻点瓶身 · 轻轻摇一摇，看居民四散' };
function setTool(t, silent) {
  if (!HINTS[t]) t = 'dew';
  R.tool = t; R.dragging = false; R.pointer = null;
  document.querySelectorAll('.tool[data-tool]').forEach(b => { const on = b.dataset.tool === t; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  setText('hintText', HINTS[t]);
  if (R.canvas) R.canvas.style.cursor = t === 'shake' ? 'grab' : 'crosshair';
  if (!silent) Sfx.play('tap');
}
function setSpeed(n, silent) {
  R.speed = n; R.acc = 0;
  document.querySelectorAll('.speed-btn').forEach(b => { const on = Number(b.dataset.speed) === n; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  if (!silent) Sfx.play('tap');
}
function applyPauseUi() {
  const dock = $('dock'); if (dock) dock.classList.toggle('is-paused', R.paused);
  const flag = $('pausedFlag'); if (flag) flag.classList.toggle('is-on', R.paused);
  const b = $('btnPause'); if (b) b.setAttribute('aria-label', R.paused ? '继续' : '暂停');
}
function togglePause() {
  if (!R.started) return;
  R.paused = !R.paused; R.acc = 0; applyPauseUi(); Sfx.play('tap');
  if (R.paused) hideTip();
}

function eventPoint(e) {
  const rect = R.canvas.getBoundingClientRect();
  return { x: clamp((e.clientX - rect.left) * (R.W / rect.width), 0, R.W), y: clamp((e.clientY - rect.top) * (R.H / rect.height), 0, R.H) };
}
function hideTip() {
  R.hoverId = null; R.tipAgent = null;
  const tip = $('agentTip'); if (tip) { tip.classList.remove('is-on'); tip.setAttribute('aria-hidden', 'true'); }
}
function positionTip() {
  const tip = $('agentTip'); const m = R.mouse; if (!tip || !m) return;
  const vw = window.innerWidth, vh = window.innerHeight, tw = tip.offsetWidth || 198, th = tip.offsetHeight || 92;
  let left = m.clientX + 18, top = m.clientY + 16;
  if (left + tw > vw - 10) left = m.clientX - tw - 14;
  if (left < 8) left = 8;
  if (top + th > vh - 10) top = m.clientY - th - 12;
  if (top < 8) top = 8;
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
}
function refreshTip() {
  if (!S || !R.hoverId || R.dragging || !R.mouse) { if (R.tipAgent != null || R.hoverId) hideTip(); return; }
  const a = S.agents.find(x => x.id === R.hoverId);
  const tip = $('agentTip'); if (!a || !tip) { if (R.hoverId) hideTip(); return; }
  const now = performance.now();
  if (R.tipAgent === a.id && now - R.tipTime < 140) { positionTip(); return; }
  R.tipAgent = a.id; R.tipTime = now;
  const sp = speciesById(a.sp); const h = Math.round((a.genes.hue + a.hueOff + 360) % 360);
  const en = Math.round(clamp(a.energy, 0, 100));
  tip.innerHTML = `<div class="tip-name"><i style="--h:${h}"></i><span>${sp ? sp.name : '微光'}</span><em>第 ${a.gen} 代</em></div>` +
    `<div class="tip-state">正在${STATE_WORD[a.state] || '漫游'} · 点亮 ${en}</div>` +
    `<div class="tip-energy"><span>能量</span><div class="tip-bar"><i style="width:${en}%"></i></div><b>${en}</b></div>`;
  positionTip();
  tip.classList.add('is-on'); tip.setAttribute('aria-hidden', 'false');
}
function updateHoverTarget(p) {
  if (!S) return;
  const sc = R.W / 420; let best = null, bd = Infinity;
  for (const a of S.agents) {
    if (a.dead) continue;
    const dx = a.x - p.x, dy = a.y - p.y, d2 = dx * dx + dy * dy;
    const rr = Math.max(14 * sc, (11 + a.genes.size * 8) * sc);
    if (d2 < rr * rr && d2 < bd) { bd = d2; best = a; }
  }
  if (best) { if (R.hoverId !== best.id) { R.hoverId = best.id; R.tipAgent = null; } refreshTip(); }
  else hideTip();
}

function doDew(x, y, first) {
  if (!insideEllipse(x, y, .955)) return;
  if (S.dew.length >= DEW_CAP) S.dew.shift();
  S.dew.push({ id: S.nextDew++, x: x + rand(-9, 9), y: y + rand(-8, 8), ttl: rand(16, 26), max: 26, vy: rand(3, 8), phase: rand(TAU), hue: rand(38, 54), size: rand(.8, 1.3) });
  spawnSparks(x, y, 2, 46, 14);
  Sfx.play('dew');
  noteEvent('player-dew', '观察者洒下了一捧光露。细碎的金色落下来，整个瓶子都亮了亮。', 16);
}
function doFeed(x, y) {
  if (!insideEllipse(x, y, .955)) return;
  for (let i = 0; i < 14; i++) {
    const ang = rand(TAU), d = rand(4, 32) * (R.W / 420);
    let nx = x + Math.cos(ang) * d, ny = y + Math.sin(ang) * d;
    if (!insideEllipse(nx, ny, .93)) continue;
    S.dust.push({ id: S.nextDust++, x: nx, y: ny, phase: rand(TAU), hue: rand(36, 56), size: rand(.85, 1.35), born: S.time });
  }
  if (S.dust.length > FOOD_CAP + 30) S.dust.splice(0, S.dust.length - FOOD_CAP - 30);
  S.stats.moss = Math.min(1.4, S.stats.moss + .16);
  spawnSparks(x, y, 14, 48, 55);
  Sfx.play('feed');
  noteEvent('player-feed', '观察者投下一枚养料。苔藓悄悄舒展开来，瓶里多了一些可以分食的光。', 18);
}
function doShake() {
  const now = performance.now();
  if (now - R.lastShake < 700) return; R.lastShake = now;
  const wrap = $('bottleWrap');
  if (wrap) { wrap.classList.remove('is-shaking'); void wrap.offsetWidth; wrap.classList.add('is-shaking'); setTimeout(() => wrap.classList.remove('is-shaking'), 620); }
  for (const a of S.agents) {
    a.fear = 1; a.fleeAng = Math.atan2(a.y - R.cy, a.x - R.cx) + rand(-.5, .5);
    a.state = 'flee'; a.targetId = null; a.think = .2;
    a.vx += Math.cos(a.fleeAng) * rand(16, 46); a.vy += Math.sin(a.fleeAng) * rand(16, 46);
    spawnSparks(a.x, a.y, 2, a.genes.hue + a.hueOff, 36);
  }
  const p = randPoint(.5); spawnSparks(p.x, p.y, 18, rand(38, 56), 70);
  Sfx.play('shake');
  noteEvent('player-shake', '观察者轻轻摇了摇瓶子。满瓶星火飞散，居民们四散奔逃——请慢一点，它们会害怕。', 24);
  hideTip();
}

function exportChronicle() {
  if (!S) return;
  const hour = hourAt(S.time), day = dayAt(S.time);
  const living = S.species.filter(s => !s.extinct).length;
  const L = [];
  L.push('# 微光瓶 · 瓶中纪年', '');
  L.push('> 一只会自己写历史的瓶子。以下纪年由瓶中居民与观察者共同写就。', '');
  L.push(`- 封存进度：第 ${day} 日 · ${periodInfo(hour).word}（${clockStr(hour)}）`);
  L.push(`- 栖居：${S.agents.length} 只 · 现存物种：${living} 个（曾出现 ${S.species.length} 个） · 共生指数：${healthIndex()}`);
  L.push(`- 出生：${S.stats.births} 次 · 告别：${S.stats.deaths} 次 · 纪年：${S.chronicle.length} 则`);
  L.push(`- 导出时间：${new Date().toLocaleString('zh-CN')}`, '');
  L.push('## 一 · 瓶中图鉴', '');
  L.push('| 物种 | 食性 | 状态 | 现存 | 峰值 | 已传至 | 生于 | 亲缘 |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const sp of S.species.slice().sort((a, b) => a.id - b.id)) {
    L.push(`| ${sp.name} | ${sp.genes.diet > .58 ? '掠食' : '草食'} | ${sp.extinct ? '已绝迹' : '栖息中'} | ${sp.count} | ${sp.peak} | 第 ${sp.maxGen} 代 | 第 ${sp.bornDay} 日 | ${sp.parentName ? '由「' + sp.parentName + '」分化' : '原生居民'} |`);
  }
  L.push('', '## 二 · 编年纪事（由近及远）', '');
  for (const e of S.chronicle) { L.push(`### 第 ${e.day} 日 · ${periodInfo(e.hour).name} ｜ ${KIND_LABEL[e.kind] || '瓶语'}`, '', e.text, ''); }
  L.push('---', '', '*微光瓶 Glowbottle · 一次关于光、偶然与时间的观察。*');
  downloadBlob(new Blob([L.join('\n')], { type: 'text/markdown;charset=utf-8' }), `微光瓶纪年_第${day}日.md`);
  toast('纪年已导出为 Markdown 文档。');
}

function wrapLines(c, text, maxWidth) {
  const lines = []; let line = '';
  // 行首避头点：标点、破折号与右引号不另起一行，允许略微悬挂在行尾
  const noStart = '，。、；：？！）》」』】〉…—,.!?;:)';
  for (const ch of text) {
    if (line && c.measureText(line + ch).width > maxWidth) {
      if (noStart.includes(ch)) { lines.push(line + ch); line = ''; }
      else { lines.push(line); line = ch; }
    } else line += ch;
  }
  if (line) lines.push(line);
  return lines;
}
function drawSpaced(c, text, cx, y, sp) {
  c.save(); c.textAlign = 'left';
  const chars = [...text]; const ws = chars.map(ch => c.measureText(ch).width);
  const total = ws.reduce((a, b) => a + b, 0) + sp * (chars.length - 1);
  let x = cx - total / 2;
  for (let i = 0; i < chars.length; i++) { c.fillText(chars[i], x, y); x += ws[i] + sp; }
  c.restore();
}
function makePostcard() {
  try {
    const W = 1080, H = 1640;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    let g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0b1b29'); g.addColorStop(.55, '#071320'); g.addColorStop(1, '#040a12'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    let rg = c.createRadialGradient(540, 720, 50, 540, 720, 620); rg.addColorStop(0, 'rgba(70,180,170,.26)'); rg.addColorStop(.55, 'rgba(40,110,120,.10)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = rg; c.fillRect(0, 0, W, H);
    rg = c.createRadialGradient(900, 1450, 10, 900, 1450, 500); rg.addColorStop(0, 'rgba(200,150,80,.12)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = rg; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(236,203,144,.5)'; c.lineWidth = 2; c.strokeRect(44, 44, 992, 1552);
    c.strokeStyle = 'rgba(236,203,144,.16)'; c.lineWidth = 1; c.strokeRect(58, 58, 964, 1524);
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillStyle = 'rgba(236,203,144,.7)'; c.font = '21px "Palatino Linotype", Georgia, serif';
    drawSpaced(c, 'A LIVING BOTTLE  ·  瓶 中 留 影', 540, 140, 4);
    const tg = c.createLinearGradient(0, 180, 0, 300); tg.addColorStop(0, '#fff6e0'); tg.addColorStop(.55, '#f0d29c'); tg.addColorStop(1, '#c7a066');
    c.fillStyle = tg; c.font = '118px "KaiTi", "STKaiti", "Kaiti SC", serif'; c.fillText('微光瓶', 540, 292);
    const hour = hourAt(S.time);
    c.fillStyle = 'rgba(233,227,211,.78)'; c.font = '30px "SimSun", "Songti SC", serif';
    c.fillText(`第 ${dayAt(S.time)} 日 · ${periodInfo(hour).word} · ${clockStr(hour)}`, 540, 352);
    // 瓶内快照
    const cx = 540, cy = 745, Rr = 288;
    c.save(); c.beginPath(); c.arc(cx, cy, Rr, 0, TAU); c.clip();
    c.fillStyle = '#04101a'; c.fillRect(cx - Rr, cy - Rr, Rr * 2, Rr * 2);
    const sw = R.canvas.width, sh = R.canvas.height, dw = Rr * 2, dh = dw * sh / sw;
    c.drawImage(R.canvas, 0, 0, sw, sh, cx - Rr, cy - dh / 2, dw, dh);
    c.restore();
    c.lineWidth = 10; c.strokeStyle = 'rgba(8,18,28,.92)'; c.beginPath(); c.arc(cx, cy, Rr + 6, 0, TAU); c.stroke();
    c.lineWidth = 2.5; c.strokeStyle = 'rgba(236,203,144,.75)'; c.beginPath(); c.arc(cx, cy, Rr + 2, 0, TAU); c.stroke();
    c.lineWidth = 1; c.strokeStyle = 'rgba(236,203,144,.3)'; c.beginPath(); c.arc(cx, cy, Rr + 22, 0, TAU); c.stroke();
    // 此刻
    c.fillStyle = 'rgba(236,203,144,.75)'; c.font = '24px "SimSun", "Songti SC", serif'; c.fillText('——  瓶 中 此 刻  ——', 540, 1112);
    const e = S.chronicle[0];
    c.fillStyle = 'rgba(240,233,216,.93)'; c.font = '36px "SimSun", "Songti SC", serif';
    const lines = wrapLines(c, e ? e.text : '瓶里静悄悄的。', 790).slice(0, 4);
    let y = 1188; for (const ln of lines) { c.fillText(ln, 540, y); y += 58; }
    // 物种
    const living = S.species.filter(s => !s.extinct).sort((a, b) => b.count - a.count).slice(0, 5);
    c.font = '29px "KaiTi", "STKaiti", serif'; c.textAlign = 'left';
    const parts = living.map(s => ({ text: s.name + ' ×' + s.count, hue: s.genes.hue }));
    const widths = parts.map(p => 22 + c.measureText(p.text).width);
    const gap = 46, total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, parts.length - 1);
    let x = 540 - total / 2; const sy = 1448;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      c.fillStyle = `hsl(${Math.round(p.hue)},90%,68%)`; c.beginPath(); c.arc(x + 8, sy - 10, 7, 0, TAU); c.fill();
      c.fillStyle = 'rgba(242,236,220,.92)'; c.fillText(p.text, x + 22, sy);
      x += widths[i] + gap;
    }
    c.textAlign = 'center';
    c.fillStyle = 'rgba(233,227,211,.55)'; c.font = '25px "SimSun", "Songti SC", serif';
    c.fillText(`栖居 ${S.agents.length}  ·  物种 ${S.species.filter(s => !s.extinct).length}  ·  纪年 ${S.chronicle.length} 则`, 540, 1522);
    c.fillStyle = 'rgba(233,227,211,.38)'; c.font = '20px "Palatino Linotype", Georgia, serif';
    drawSpaced(c, 'GLOWBOTTLE  ·  一只会自己写历史的瓶子', 540, 1563, 3);
    cv.toBlob(blob => {
      if (!blob) { toast('留影失败，请再试一次'); return; }
      downloadBlob(blob, `微光瓶_第${dayAt(S.time)}日留影.png`);
      toast('明信片已留影：这一日的瓶子，记得了。');
    }, 'image/png');
  } catch (err) { console.warn(err); toast('留影失败：' + err.message); }
}

/* ── 弹窗、重置、进入 ── */
function openResetModal() {
  if (!R.started) return;
  const modal = $('modal'); modal.hidden = false; R.modalOpen = true;
  const ok = $('modalOk'); if (ok) ok.focus();
  hideTip();
}
function closeModal() { const modal = $('modal'); if (modal) modal.hidden = true; R.modalOpen = false; }
function startFresh() {
  R.dragging = false; R.pointer = null; hideTip(); R.focusSp = null; R.sparks = []; R.acc = 0; R.dewAcc = 0;
  R.lastEntryId = null; R.speciesKey = ''; R.paused = false;
  const sound = S ? S.settings.sound !== false : true;
  S = blankWorld(sound);
  populateWorld();
  R.byId = new Map(S.agents.map(a => [a.id, a]));
  applyPauseUi(); rebuildSpecies(); rebuildTimeline(); syncHud(true); drawSparkline();
  saveGame();
}
function enterFromIntro() {
  if (R.started) return;
  Sfx.init(); applySoundState(); Sfx.resume();
  R.started = true; R.lastTick = performance.now(); R.lastSave = performance.now();
  const intro = $('intro'); intro.classList.add('is-leaving');
  setTimeout(() => { intro.hidden = true; }, 800);
  saveGame();
  toast('瓶塞已经揭开——时光开始流动了。');
}
function applySoundState() {
  const on = S ? S.settings.sound !== false : true;
  const b = $('btnSound'); if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
  Sfx.setEnabled(on);
}
function setupIntroSaved(has) {
  const saved = $('introSaved'), fresh = $('btnFresh'), enter = $('btnEnter');
  if (has && S && S.chronicle) {
    enter.textContent = '继续观察这瓶微光'; fresh.hidden = false; saved.hidden = false;
    saved.textContent = `上一次封存于第 ${dayAt(S.time)} 日 · 已有 ${S.chronicle.length} 则纪年 · ${S.species.filter(s => !s.extinct).length} 个物种`;
  } else {
    enter.textContent = '揭开瓶塞，进入瓶中'; fresh.hidden = true; saved.hidden = true;
  }
}

/* ═══════════════════════ 绑定界面事件 ═══════════════════════ */
let uiBound = false;
function bindUi() {
  if (uiBound) return; uiBound = true;
  const canvas = R.canvas;

  canvas.addEventListener('pointerdown', e => {
    if (!R.started) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const p = eventPoint(e);
    R.mouse = { x: p.x, y: p.y, clientX: e.clientX, clientY: e.clientY };
    if (R.paused) { toast('时光暂停着——先按空格，或点底部中间的继续键。'); return; }
    if (R.modalOpen) return;
    if (R.tool === 'shake') { doShake(); return; }
    if (!insideEllipse(p.x, p.y, .955)) return;
    if (R.tool === 'feed') { doFeed(p.x, p.y); return; }
    // 光露：按住拖动持续洒下
    R.dragging = true; R.dewAcc = 0; R.pointer = p; hideTip();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    doDew(p.x, p.y, true);
  });
  canvas.addEventListener('pointermove', e => {
    const p = eventPoint(e);
    R.mouse = { x: p.x, y: p.y, clientX: e.clientX, clientY: e.clientY };
    if (R.dragging) { if (R.tool === 'dew') R.pointer = p; return; }
    if (e.pointerType === 'mouse' && R.started) updateHoverTarget(p);
  });
  const endDrag = e => {
    if (!R.dragging) return;
    R.dragging = false; R.pointer = null;
    try { if (e && e.pointerId != null) canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', () => { R.dragging = false; R.pointer = null; });
  canvas.addEventListener('pointerleave', () => { if (!R.dragging) hideTip(); });

  document.querySelectorAll('.tool[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('.speed-btn').forEach(b => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
  $('btnPause').addEventListener('click', togglePause);

  $('btnSound').addEventListener('click', () => {
    S.settings.sound = !(S.settings.sound !== false);
    applySoundState(); saveGame();
    toast(S.settings.sound ? '瓶中的声息回来了。' : '瓶中安静了下来。');
  });
  $('btnPostcard').addEventListener('click', makePostcard);
  $('btnExport').addEventListener('click', exportChronicle);
  $('btnReset').addEventListener('click', openResetModal);
  $('modalCancel').addEventListener('click', closeModal);
  $('modalOk').addEventListener('click', () => {
    closeModal(); startFresh(); toast('一只新的空瓶已经封存。时光，重新开始流动。');
  });
  $('modal').addEventListener('pointerdown', e => { if (e.target === $('modal')) closeModal(); });

  $('btnEnter').addEventListener('click', enterFromIntro);
  $('btnFresh').addEventListener('click', () => { startFresh(); enterFromIntro(); });

  $('speciesList').addEventListener('click', e => {
    const card = e.target.closest('.sp-card'); if (!card) return;
    const id = Number(card.dataset.sp);
    R.focusSp = R.focusSp === id ? null : id;
    rebuildSpecies(); Sfx.play('tap');
  });
  $('speciesList').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.sp-card'); if (!card) return;
    e.preventDefault();
    const id = Number(card.dataset.sp);
    R.focusSp = R.focusSp === id ? null : id;
    rebuildSpecies(); Sfx.play('tap');
  });

  window.addEventListener('keydown', e => {
    const modal = $('modal');
    if (!modal.hidden) { if (e.key === 'Escape') { e.preventDefault(); closeModal(); } return; }
    if (!R.started) return;
    const t = e.target; const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (t && t.closest && t.closest('.sp-card')) return; // 图鉴卡片自己处理 Enter / Space
    if (tag === 'button' || tag === 'input' || tag === 'textarea') { if (e.key === ' ') return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); togglePause(); }
    else if (e.key === '1') setTool('dew');
    else if (e.key === '2') setTool('feed');
    else if (e.key === '3') setTool('shake');
    else if (e.key === 'Escape') { R.focusSp = null; rebuildSpecies(); hideTip(); }
  });

  window.addEventListener('pagehide', saveGame);
  window.addEventListener('beforeunload', saveGame);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });
  // 鼠标点过按钮后释放焦点，让空格键继续扮演「暂停 / 继续」；键盘触发的点击(detail===0)不受影响
  document.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (btn && e.detail > 0) btn.blur();
  });

  if (window.ResizeObserver) {
    let raf = 0;
    const ro = new ResizeObserver(() => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; resizeCanvas(); }); });
    ro.observe(canvas);
  }
  window.addEventListener('resize', () => resizeCanvas());
}

/* ═══════════════════════ 10 · 启动与主循环 ═══════════════════════ */
function loop(now) {
  requestAnimationFrame(loop);
  const dtReal = Math.min(.05, Math.max(0, (now - R.lastTick) / 1000 || 0));
  R.lastTick = now;
  if (R.started && !R.paused && !R.modalOpen && S) {
    R.acc += dtReal * R.speed * TIME_SCALE;
    let guard = 0;
    while (R.acc >= STEP && guard < 60) { simStep(STEP); R.acc -= STEP; guard++; }
    if (guard >= 60) R.acc = 0;
    if (R.dragging && R.tool === 'dew' && R.pointer) {
      R.dewAcc += dtReal;
      while (R.dewAcc >= .075) { R.dewAcc -= .075; doDew(R.pointer.x, R.pointer.y, false); }
    }
  }
  if (S) {
    render();
    syncHud(false);
    if (R.started) refreshTip();
  }
  if (R.started && now - R.lastSave > 4000) { saveGame(); R.lastSave = now; }
  Sfx.tick();
}

function init() {
  R.canvas = $('world'); R.ctx = R.canvas.getContext('2d');
  resizeCanvas();
  const saved = loadGame();
  if (saved) {
    S = saved; R.byId = new Map(S.agents.map(a => [a.id, a]));
    R.lastEntryId = null; setupIntroSaved(true);
  } else {
    S = blankWorld(true); populateWorld(); R.byId = new Map(S.agents.map(a => [a.id, a])); setupIntroSaved(false);
  }
  R.sprites = new Map();
  bindUi();
  setTool('dew', true); setSpeed(1, true); applyPauseUi();
  const sb = $('btnSound'); if (sb) sb.setAttribute('aria-pressed', S.settings.sound !== false ? 'true' : 'false');
  rebuildSpecies(); rebuildTimeline(); syncHud(true); drawSparkline();
  R.lastTick = performance.now(); R.lastSave = performance.now();
  requestAnimationFrame(loop);

  // 供自动化测试与答辩演示使用的调试入口（不影响正常游玩）
  window.GlowDebug = {
    get state() { return S; }, get runtime() { return R; },
    fastForward(seconds) {
      const n = Math.round(seconds / STEP);
      for (let i = 0; i < n; i++) simStep(STEP);
      syncHud(true); render(); drawSparkline();
      return this.summary();
    },
    summary() {
      return {
        day: dayAt(S.time), time: +S.time.toFixed(2), pop: S.agents.length, dust: S.dust.length, dew: S.dew.length,
        alive: S.species.filter(s => !s.extinct).length, speciesTotal: S.species.length, entries: S.chronicle.length,
        living: S.species.filter(s => !s.extinct).map(s => `${s.name}×${s.count}`), births: S.stats.births, deaths: S.stats.deaths,
        deathHunt: S.stats.deathHunt || 0, deathStarve: S.stats.deathStarve || 0, deathOld: S.stats.deathOld || 0, maxPop: S.stats.maxPop,
        health: healthIndex(), lastEntries: S.chronicle.slice(0, 4).map(e => `[${e.kind}] ${e.text}`),
      };
    },
    saveGame, setTool, setSpeed, togglePause, startFresh,
    feed(x, y) { doFeed(x, y); }, dew(x, y) { for (let i = 0; i < 5; i++) doDew(x, y, i === 0); }, shake() { doShake(); },
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();

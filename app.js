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
const KIND_LABEL = { species: '新种', extinct: '绝迹', player: '观察者', time: '四时', note: '瓶语', genesis: '初生', legend: '列传', journal: '手记', omen: '瓶兆' };
const STATE_WORD = { flee: '惊逃', hunt: '狩猎', seek: '追光', forage: '觅食', flock: '结伴', wander: '漫游' };

// 瓶兆：一日的天时。先给前三天固定的剧本（寻常 → 丰露 → 月华），之后听凭偶然。
const OMEN_DEFS = {
  fair: { name: '寻常日', seal: '常', short: '风平浪静，适合静静观察。', long: '今日风平浪静，瓶中一切如常。', forecast: '无风无露，寻常光景。' },
  dew: { name: '丰露日', seal: '露', short: '光尘更丰，瓶底会自己凝出光露。', long: '晨光把露水酿成金色。今天光尘生成 ×1.18，瓶底还会不时凝出新的光露。', forecast: '明日露重，瓶底会自己凝出光来。' },
  moon: { name: '月华夜', seal: '月', short: '入夜后光尘变少，微光会替居民看清更远。', long: '入夜后（20:00–05:00）光尘生成 ×0.62；每只居民的视野 ×(1.22 + 0.16×发光)，越亮看得越远。', forecast: '夜里有月：微光看得更远，光尘却更稀少。' },
};
const OMEN_NIGHT_DUST = .62, OMEN_DEW_DUST = 1.18, OMEN_MOON_SENSE = .22, OMEN_MOON_GLOW = .16;
const OMEN_DEW_EVERY = 12;      // 丰露日：每 12 sim 秒自然凝出一枚光露

// 微光列传：每个居民都有的小名，以及归档上限
const NAME_FIRST = ['拾', '初', '望', '归', '知', '栖', '渡', '微', '晚', '照', '野', '松', '杳', '留', '听', '临', '问', '眠', '寻', '停', '枕', '衔', '朝', '织', '照', '涉', '泊', '守'];
const NAME_SECOND = ['光', '露', '星', '尘', '云', '风', '潮', '月', '苔', '萤', '雾', '舟', '澜', '音', '途', '灯', '眠', '沙', '霜', '雨', '舟', '葵', '泅', '白'];
const MAX_LIVES = 120;           // 已故列传最多保存最近 120 则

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
  canvas: null, ctx: null, W: 0, H: 0, dpr: 1, cx: 0, cy: 0, rx: 0, ry: 0, geom: null,
  speed: 1, paused: false, started: false, modalOpen: false, tool: 'dew',
  acc: 0, dewAcc: 0, dragging: false, pointer: null, mouse: null,
  hoverId: null, tipAgent: null, tipTime: 0, focusSp: null,
  byId: new Map(), sprites: new Map(), sparks: [], stars: [], moss: [],
  lastEntryId: null, speciesKey: '', lastHud: 0, lastSave: 0, lastTick: 0, lastShake: 0,
  toastTimer: 0, sparkCtx: null,
  followId: null, followName: '', bioId: null, bioReturn: null, rightTab: 'chron',
  lastJournalKey: '', lastLivesKey: '',
  uiOpen: null, timeCardOpen: false, uiTimer: 0, lastUiActivity: 0,
  chromeHover: false, openingTimer: 0, rippleTimer: 0,
  // v2.1 · 整屏光尘与工具的全屏回应（不存档）
  stage: null, stageCtx: null, SW: 0, SH: 0, stageDpr: 1, stageMotes: [], stageP: [],
  stageLast: 0, stageReduced: false, stagePointer: { x: -9999, y: -9999, t: 0 },
  sillY: 0, fxTimers: {},
  // v2.3 · 瓶内微地貌与四时色调（静态预渲染，不存档）
  terrarium: null, mood: null,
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

/* 瓶形：圆肩、直身、平底。这里与 style.css 中 .body 的宽高比和 border-radius 对应；
   所有居民、光尘、光露都活在这条轮廓里，而不是旧的椭圆里。 */
const BOTTLE_PROFILE = { topX: .46, topY: .36, botX: .17, botY: .11 };

function measureBottleGeometry() {
  const w = R.W, h = R.H;
  const rim = Math.max(8, Math.min(13, w * .025));
  const x0 = rim, x1 = w - rim, y0 = rim, y1 = h - rim;
  const iw = x1 - x0, ih = y1 - y0, halfW = iw / 2;
  const topRx = Math.min(halfW, w * BOTTLE_PROFILE.topX), botRx = Math.min(halfW, w * BOTTLE_PROFILE.botX);
  let topRy = Math.min(ih * .45, h * BOTTLE_PROFILE.topY), botRy = Math.min(ih * .45, h * BOTTLE_PROFILE.botY);
  if (topRy + botRy > ih) { const s = ih / (topRy + botRy); topRy *= s; botRy *= s; }
  R.geom = { x0, x1, y0, y1, iw, ih, halfW, topRx, topY: topRy, botRx, botY: botRy };
  R.cx = w / 2; R.cy = h / 2; R.rx = halfW; R.ry = ih / 2; // rx/ry 仅保留给旧调试脚本参考，不再代表椭圆
}

// 给定纵坐标，返回该高度处玻璃内壁的半宽
function bottleHalfWidth(y) {
  const g = R.geom; if (!g || y < g.y0 || y > g.y1) return 0;
  const topEnd = g.y0 + g.topY;
  if (y < topEnd) { const t = (topEnd - y) / g.topY; return g.halfW - g.topRx * (1 - Math.sqrt(Math.max(0, 1 - t * t))); }
  const botStart = g.y1 - g.botY;
  if (y > botStart) { const t = (y - botStart) / g.botY; return g.halfW - g.botRx * (1 - Math.sqrt(Math.max(0, 1 - t * t))); }
  return g.halfW;
}

function insideBottleAt(x, y) {
  const g = R.geom; if (!g || y < g.y0 || y > g.y1) return false;
  return Math.abs(x - R.cx) <= bottleHalfWidth(y) + 1e-7;
}

// k < 1 时把整条轮廓向瓶心等比收缩：洒露、喂食、落点与避壁共用同一把尺
function insideBottle(x, y, k = .96) {
  if (!R.geom || !(k > 0)) return false;
  return insideBottleAt(R.cx + (x - R.cx) / k, R.cy + (y - R.cy) / k);
}

// 点位于第几层“缩放轮廓”：瓶心 0，内壁 1，壁外大于 1（二分求交点）
function bottleLevel(x, y) {
  let hi = 1, lo = 0, guard = 0;
  while (!insideBottle(x, y, hi) && hi < 64 && guard++ < 8) hi *= 2;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (insideBottle(x, y, mid)) hi = mid; else lo = mid; }
  return hi;
}

// 轮廓外法线：对层数场做有限差分，圆肩和底角处也能得到平滑的反弹方向
function bottleNormal(x, y) {
  const eps = Math.max(1.5, R.geom.halfW * .012);
  const gx = bottleLevel(x + eps, y) - bottleLevel(x - eps, y), gy = bottleLevel(x, y + eps) - bottleLevel(x, y - eps);
  const m = Math.hypot(gx, gy) || 1; return { x: gx / m, y: gy / m };
}

// 把过界的点沿瓶心射线拉回第 limit 层（resize / 读档迁移用）
function fitBottlePoint(p, limit = .97) {
  const e = bottleLevel(p.x, p.y);
  if (e > limit) { p.x = R.cx + (p.x - R.cx) * limit / e; p.y = R.cy + (p.y - R.cy) * limit / e; }
  return p;
}

// 旧存档里的坐标按旧椭圆生成；换成新瓶形后读档时把它们轻轻拢回轮廓内
function settleWorldToBottle() {
  if (!S || !R.geom) return;
  for (const a of S.agents) { fitBottlePoint(a, .97); if (a.trail) for (const t of a.trail) fitBottlePoint(t, .97); }
  for (const d of S.dust) fitBottlePoint(d, .94);
  for (const d of S.dew) fitBottlePoint(d, .94);
}

// 按面积均匀地落在轮廓内：先选行再按该行半宽选横坐标，最后缩到 rr 层
function randPoint(k = .9, minK = 0) {
  const g = R.geom; const y = rand(g.y0, g.y1), hw = bottleHalfWidth(y);
  const bx = R.cx + rand(-hw, hw), rr = Math.sqrt(rand(minK * minK, k * k));
  return { x: R.cx + (bx - R.cx) * rr, y: R.cy + (y - R.cy) * rr };
}

function freshPersonName(world) {
  const taken = new Set();
  for (const a of world.agents || []) if (a.name) taken.add(a.name);
  for (const l of world.lives || []) if (l.name) taken.add(l.name);
  for (let i = 0; i < 90; i++) { const n = pick(NAME_FIRST) + pick(NAME_SECOND); if (!taken.has(n)) return n; }
  let n = '微光' + (world.nextId || 1);
  while (taken.has(n)) n += '·';
  return n;
}
function ensureAgentLife(a, world) {
  world = world || S;
  if (typeof a.bornT !== 'number') a.bornT = Math.max(0, world.time - (a.age || 0));
  if (!a.bornDay) a.bornDay = dayAt(a.bornT);
  if (!a.name) a.name = freshPersonName(world);
  if (!Array.isArray(a.titles)) a.titles = [];
  a.kids = a.kids || 0; a.kills = a.kills || 0; a.scares = a.scares || 0;
  if (a.parentId === undefined) a.parentId = null;
  if (a.parentName === undefined) a.parentName = null;
  a.watched = !!a.watched; a.lifeClosed = !!a.lifeClosed;
  return a;
}
function ensureOmens(world) {
  world = world || S; if (!world) return;
  if (!Array.isArray(world.omens)) world.omens = [];
  const cur = dayAt(world.time);
  for (let d = cur; d <= cur + 1; d++) {
    if (world.omens.some(o => o.day === d)) continue;
    let type;
    if (d <= 1) type = 'fair';
    else if (d === 2) type = 'dew';
    else if (d === 3) type = 'moon';
    else { const r = Math.random(); type = r < .3 ? 'dew' : r < .6 ? 'moon' : 'fair'; }
    world.omens.push({ day: d, type });
  }
  world.omens = world.omens.filter(o => o.day >= cur - 1).sort((a, b) => a.day - b.day);
}
function omenAt(day, world) {
  world = world || S;
  const e = world.omens && world.omens.find(o => o.day === day);
  return e && OMEN_DEFS[e.type] ? e.type : 'fair';
}
function currentOmen(world) { world = world || S; return omenAt(dayAt(world.time), world); }
function isNightHour(h) { return h >= 20 || h < 5; }

function blankWorld(soundOn) {
  return {
    version: 1, createdAt: Date.now(), time: 0, nextId: 1, nextSp: 1, nextDust: 1, nextDew: 1, nextEntry: 1,
    agents: [], dust: [], dew: [], species: [], chronicle: [], history: [], reviveAt: null,
    lives: [], journal: [], omens: [],
    stats: { births: 0, deaths: 0, deathHunt: 0, deathStarve: 0, deathOld: 0, maxPop: 0, moss: 1, spawnAcc: 0, histAcc: 0, nextMuse: 18, lastSpecAt: 0,
      dewSown: 0, fed: 0, shakes: 0, revives: 0, readLives: 0, followed: 0, maxLiving: 0, maxAgeSeen: 0, omenAcc: 0 },
    settings: { sound: soundOn },
  };
}

function makeAgent(genes, spId, gen, x, y, energy, age) {
  age = age || 0;
  const a = {
    id: S.nextId++, sp: spId, gen, genes: { ...genes }, x, y, vx: rand(-6, 6), vy: rand(-6, 6), energy, age,
    name: freshPersonName(S), bornT: Math.max(0, S.time - age), bornDay: dayAt(Math.max(0, S.time - age)),
    kids: 0, kills: 0, scares: 0, parentId: null, parentName: null, titles: [], watched: false, lifeClosed: false,
    maxAge: age + 76 + Math.random() * 72 + genes.size * 30, dir: rand(TAU), phase: rand(TAU), think: rand(0, .4),
    state: 'wander', targetId: null, fear: 0, fleeAng: 0, reproCd: rand(2, 9), killCd: rand(1.5, 4.5),
    trail: [], hueOff: rand(-9, 9), wob: rand(.7, 1.3), dead: false,
  };
  if (!insideBottle(x, y, 0.9)) { fitBottlePoint(a, .88); x = a.x; y = a.y; }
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
  ensureOmens();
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
    s.stats = Object.assign({ births: 0, deaths: 0, deathHunt: 0, deathStarve: 0, deathOld: 0, maxPop: 0, moss: 1, spawnAcc: 0, histAcc: 0, nextMuse: 20, lastSpecAt: 0,
      dewSown: 0, fed: 0, shakes: 0, revives: 0, readLives: 0, followed: 0, maxLiving: 0, maxAgeSeen: 0, omenAcc: 0 }, s.stats || {});
    s.history = Array.isArray(s.history) ? s.history : [{ t: 0, pop: s.agents.length }];
    s.reviveAt = s.reviveAt ?? null;
    s.lives = Array.isArray(s.lives) ? s.lives : [];
    s.journal = Array.isArray(s.journal) ? s.journal : [];
    s.omens = Array.isArray(s.omens) ? s.omens : [];
    for (const k of ['nextId', 'nextSp', 'nextDust', 'nextDew', 'nextEntry']) if (typeof s[k] !== 'number') s[k] = 1;
    for (const a of s.agents) {
      a.trail = []; a.dead = false; a.think = 0; a.fear = 0; a.targetId = null; a.state = a.state || 'wander';
      a.phase = a.phase || rand(TAU); a.wob = a.wob || 1; a.hueOff = a.hueOff || 0;
      a.genes = a.genes || {};
      ensureAgentLife(a, s);
    }
    for (const d of s.dust) { d.phase = d.phase || rand(TAU); d.size = d.size || 1; }
    for (const d of s.dew) { d.phase = d.phase || rand(TAU); d.ttl = d.ttl ?? 15; d.max = d.max || 26; d.vy = d.vy || 5; d.size = d.size || 1; }
    for (const sp of s.species) { if (sp.extinct === undefined) sp.extinct = sp.count === 0; if (!sp.genes) sp.genes = {}; }
    ensureOmens(s);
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
  S.stats.revives = (S.stats.revives || 0) + 1;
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

/* ── 微光列传：每个居民都有名字，也有一生 ── */
function livingLifeRecord(a) {
  const sp = speciesById(a.sp);
  return {
    id: a.id, name: a.name || '微光', sp: a.sp, spName: sp ? sp.name : '微光', hue: sp ? sp.genes.hue : (a.genes.hue || 170),
    gen: a.gen, bornT: a.bornT || 0, bornDay: a.bornDay || 1, age: a.age || 0, kids: a.kids || 0, kills: a.kills || 0,
    scares: a.scares || 0, titles: (a.titles || []).slice(), watched: !!a.watched, parentName: a.parentName || null,
    state: a.state, energy: a.energy, dead: false, cause: null,
  };
}
function legendScore(a) {
  return (a.titles || []).length * 3 + (a.kids || 0) + (a.kills || 0) * 2 + ((a.scares || 0) >= 3 ? 1 : 0) + (a.watched ? 1 : 0);
}
function grantTitle(a, title) {
  if (!a || !title) return false;
  if (!Array.isArray(a.titles)) a.titles = [];
  if (a.titles.includes(title)) return false;
  a.titles.push(title);
  // 称号只写进它的列传；纪年留给更稀有的时刻，免得满页都是相似的句子。
  R.lastLivesKey = '';
  return true;
}
function lifeCauseText(cause) {
  if (cause === 'hunt') return '它被掠食者追上，成了瓶中另一只微光的一餐。';
  if (cause === 'starve') return '它的能量耗尽，那点光沉入了瓶底的苔影。';
  if (cause === 'old') return '它活到了寿数的尽头，在一个寻常的时刻安静地熄灭了。';
  return '它的微光就这样熄灭了。';
}
function ageText(sec) { return Math.max(0, sec / DAY_LEN).toFixed(1) + ' 日'; }

function finishLife(a, cause) {
  if (!a || a.lifeClosed) return;
  if (cause === 'old' && (a.age / DAY_LEN) >= .45) grantTitle(a, '寿星');
  let peers = 0; for (const o of S.agents) if (o !== a && !o.dead && o.sp === a.sp) peers++;
  if (peers === 0) grantTitle(a, '最后的守夜人');
  a.lifeClosed = true;
  const rec = livingLifeRecord(a);
  rec.dead = true; rec.cause = cause; rec.age = a.age; rec.diedT = S.time; rec.diedDay = dayAt(S.time); rec.diedHour = hourAt(S.time); rec.state = null; rec.energy = 0;
  // 每一个离开的居民都值得被记住，而不只是有称号的少数。
  S.lives.unshift(rec);
  if (S.lives.length > MAX_LIVES) S.lives.length = MAX_LIVES;
  if (R.followId === a.id) {
    R.followId = null; R.followName = '';
    addEvent('legend', `你一直注视着的那点微光——「${rec.name}」——熄灭了。你陪它走完了这一程。`);
    toast(`「${rec.name}」走完了它的一生……你陪它到了最后。`);
  }
  R.lastLivesKey = '';
}
function bioParagraphs(rec) {
  const paras = [];
  if (rec.dead) paras.push(`「${rec.name}」是${rec.spName || '微光'}一族的第 ${rec.gen} 代，生于第 ${rec.bornDay} 日。它 ${ageText(rec.age)}的一生，止于第 ${rec.diedDay} 日的${periodInfo(rec.diedHour).name}。`);
  else paras.push(`「${rec.name}」是${rec.spName || '微光'}一族的第 ${rec.gen} 代，生于第 ${rec.bornDay} 日。此刻，它仍住在第 ${dayAt(S.time)} 日的瓶子里。`);
  if (rec.parentName) paras.push(`它的亲代是「${rec.parentName}」。`);
  else if (rec.gen === 1) paras.push('瓶子揭开瓶塞的那一天，它就在了。');
  const deeds = [];
  if (rec.kids > 0) deeds.push(`迎来过 ${rec.kids} 个孩子`);
  if (rec.kills > 0) deeds.push(`猎到过 ${rec.kills} 餐`);
  if (rec.scares > 0) deeds.push(`从天敌的影子里逃开 ${rec.scares} 次`);
  if (deeds.length) paras.push(`它${deeds.join('，')}。`);
  else if (rec.dead) paras.push('它的一生很短，短得像一次呼吸。');
  if (!rec.dead) paras.push(`此刻它正在${STATE_WORD[rec.state] || '漫游'}，身上的光还亮着（能量 ${Math.round(rec.energy)}）。`);
  else paras.push(lifeCauseText(rec.cause));
  return paras;
}

/* ── 瓶兆：一日的天时 ── */
function onNewDay(day) {
  ensureOmens();
  const type = currentOmen(); if (type === 'fair') return;
  const d = OMEN_DEFS[type];
  addEvent('omen', `新的一日，瓶兆应验——今天是「${d.name}」。${d.long}`);
  Sfx.play('omen');
}

/* ── 观察手记：二十枚印章 ── */
const JOURNAL = [
  { id: 'first-dew', seal: '露', title: '第一滴光露', hint: '洒下一捧光露', desc: '你第一次把光洒进瓶里。它们追着亮处游去，像一群认得回家路的小星星。', test: () => (S.stats.dewSown || 0) >= 1 },
  { id: 'first-feed', seal: '食', title: '春泥护花', hint: '投下一枚养料', desc: '一枚养料落下去，苔藓悄悄舒展开来。瓶底的世界，因此又厚了一寸。', test: () => (S.stats.fed || 0) >= 1 },
  { id: 'first-shake', seal: '风', title: '听风', hint: '轻轻摇一摇瓶子', desc: '瓶里的星火被风惊起。你第一次听见了它们的心跳——原来也会害怕。', test: () => (S.stats.shakes || 0) >= 1 },
  { id: 'first-newborn', seal: '生', title: '瓶中添丁', hint: '等一只新生命降生', desc: '第一只新生居民睁开了眼睛。它带着亲代的一小段代码，也带着一点偶然。', test: () => S.stats.births >= 1 },
  { id: 'first-species', seal: '种', title: '新种初见', hint: '等一个新物种诞生', desc: '一支后代走出了不同的路。基因的距离越过界线，一个新物种有了自己的名字。', test: () => S.species.some(s => s.parentName) },
  { id: 'first-old', seal: '寿', title: '寿终正寝', hint: '陪一位居民走完一生', desc: '你第一次目送一位居民因年迈而熄灭。它把最后一点微光，还给了瓶底的苔藓。', test: () => (S.stats.deathOld || 0) >= 1 },
  { id: 'first-hunt', seal: '猎', title: '掠食者动了', hint: '见证一次捕食', desc: '一道影子掠过了另一道微光。在瓶中，每一次进食都是一次告别。', test: () => (S.stats.deathHunt || 0) >= 1 },
  { id: 'first-extinct', seal: '绝', title: '第一次告别', hint: '见证一个物种绝迹', desc: '一个物种的最后一只熄灭了。它的颜色、它的速度、它的习性，只留在图鉴与纪年里。', test: () => S.species.some(s => s.extinct) },
  { id: 'living-6', seal: '六', title: '六光同尘', hint: '同时有 6 个现生物种', desc: '瓶里同时住着六个物种。它们原本是一家人，如今各有各的光。', test: () => (S.stats.maxLiving || 0) >= 6 },
  { id: 'living-8', seal: '八', title: '八方来光', hint: '同时有 8 个现生物种', desc: '八个物种在同一面玻璃后呼吸。小小的瓶子，成了一座会发光的森林。', test: () => (S.stats.maxLiving || 0) >= 8 },
  { id: 'peak-30', seal: '盛', title: '一族之盛', hint: '让一个物种同时达到 30 只', desc: '某一种微光占据了瓶中的许多角落。繁盛是偶然的恩赐，也是下一次变化的伏笔。', test: () => S.species.some(s => s.peak >= 30) },
  { id: 'pop-50', seal: '潮', title: '星光如潮', hint: '瓶中同时住着 50 只居民', desc: '五十点微光在同一刻亮着。你几乎能听见玻璃里潮水般的光。', test: () => (S.stats.maxPop || 0) >= 50 },
  { id: 'two-a-day', seal: '双', title: '一日双新', hint: '同一天见证两个新种诞生', desc: '同一天里，两个新物种先后从旧血统里分出来。这一天值得在瓶壁上多刻一道痕。', test: () => { const c = {}; for (const s of S.species) if (s.parentName) c[s.bornDay] = (c[s.bornDay] || 0) + 1; return Object.values(c).some(n => n >= 2); } },
  { id: 'gen-10', seal: '世', title: '十世同光', hint: '让某支血统传到第 10 代', desc: '十代人，在同一只瓶里出生、觅食、相爱与告别。血脉是一条看不见的河。', test: () => S.species.some(s => s.maxGen >= 10) },
  { id: 'old-half', seal: '岁', title: '岁月留痕', hint: '遇见一位活过半日的居民', desc: '瓶里的一位居民活过了半日光阴。它的身上，有你看不见的年轮。', test: () => (S.stats.maxAgeSeen || 0) >= DAY_LEN * .5 },
  { id: 'pred-new', seal: '影', title: '新的掠食者', hint: '见证一个掠食者新物种', desc: '食物网又长出了一道锋利的影子。一个以捕食为生的新物种，学会了在瓶里追逐。', test: () => S.species.some(s => s.parentName && s.genes.diet > .58) },
  { id: 'pred-gone', seal: '隐', title: '阴影退去', hint: '等一个掠食者物种绝迹', desc: '一个掠食者物种的最后一只也熄灭了。瓶里的奔跑与躲藏，暂时安静下来。', test: () => S.species.some(s => s.genes.diet > .58 && s.extinct) },
  { id: 'read-life', seal: '读', title: '翻开列传', hint: '用「端详」读一只居民的列传', desc: '你不再只数它们有多少只，而是看见其中一只的一生。观察，从此有了名字。', test: () => (S.stats.readLives || 0) >= 1 },
  { id: 'follow-life', seal: '随', title: '目光相随', hint: '在列传里跟随一只居民', desc: '你选择跟在一只微光身后。它游到哪儿，你的目光就跟到哪儿。', test: () => (S.stats.followed || 0) >= 1 },
  { id: 'day-3', seal: '约', title: '三日之约', hint: '与瓶中的微光共度到第 3 日', desc: '瓶中的日子走到了第三日。有些光熄灭了，有些光刚刚亮起，而你还在看。', test: () => dayAt(S.time) >= 3 },
];
function checkJournal() {
  if (!S) return false;
  const added = [];
  for (const it of JOURNAL) {
    if (S.journal.some(j => j.id === it.id)) continue;
    let ok = false; try { ok = !!it.test(); } catch (e) { ok = false; }
    if (!ok) continue;
    S.journal.push({ id: it.id, t: S.time, day: dayAt(S.time), hour: hourAt(S.time) });
    added.push(it);
  }
  if (!added.length) return false;
  Sfx.play('journal');
  if (added.length === 1) toast(`观察手记盖下一枚新印：「${added[0].title}」`);
  else if (added.length === 2) toast(`观察手记盖下两枚新印：「${added[0].title}」「${added[1].title}」`);
  else toast(`观察手记盖下了 ${added.length} 枚新印，翻到「手记」看看吧。`);
  R.lastJournalKey = '';
  if (typeof updatePanelBadges === 'function') updatePanelBadges();
  if (R.rightTab === 'journal') syncJournalUi(true);
  return true;
}

/* ── 主模拟步 ── */
function simStep(dt) {
  const prevDay = dayAt(S.time);
  const prevHour = hourAt(S.time);
  S.time += dt;
  const hour = hourAt(S.time);
  if (dayAt(S.time) !== prevDay) onNewDay(dayAt(S.time));
  for (const m of DAY_MARKS) {
    if (prevHour < m.h && hour >= m.h) { addEvent('time', m.text); Sfx.play(m.sfx); }
  }
  // 苔藓缓缓恢复
  S.stats.moss += (1 - S.stats.moss) * Math.min(1, dt * .06);
  // 自然生成光尘
  const omen = currentOmen();
  let dustMul = 1;
  if (omen === 'dew') dustMul *= OMEN_DEW_DUST;
  if (omen === 'moon' && isNightHour(hour)) dustMul *= OMEN_NIGHT_DUST;
  S.stats.spawnAcc += 3.6 * S.stats.moss * dustMul * dt;
  let n = Math.floor(S.stats.spawnAcc); S.stats.spawnAcc -= n;
  for (let i = 0; i < n; i++) {
    if (S.dust.length < FOOD_CAP) {
      const p = randPoint(0.92);
      S.dust.push({ id: S.nextDust++, x: p.x, y: p.y, phase: rand(TAU), hue: rand(38, 56), size: rand(.7, 1.25), born: S.time });
    }
  }
  // 丰露日：瓶底自己凝出光露
  if (omen === 'dew') {
    S.stats.omenAcc = (S.stats.omenAcc || 0) + dt;
    while (S.stats.omenAcc >= OMEN_DEW_EVERY) {
      S.stats.omenAcc -= OMEN_DEW_EVERY;
      if (S.dew.length < DEW_CAP) {
        const p = randPoint(.9);
        S.dew.push({ id: S.nextDew++, x: p.x, y: p.y, ttl: rand(15, 23), max: 24, vy: rand(2.5, 5.5), phase: rand(TAU), hue: rand(40, 56), size: rand(.8, 1.2), wild: true });
      }
    }
  } else S.stats.omenAcc = 0;
  // 光露：缓缓下沉、旋舞、消散
  for (let i = S.dew.length - 1; i >= 0; i--) {
    const d = S.dew[i];
    d.ttl -= dt; d.y += d.vy * dt; d.x += Math.sin(d.phase + S.time * 1.7) * 4 * dt;
    if (d.ttl <= 0 || !insideBottle(d.x, d.y, 0.9)) S.dew.splice(i, 1);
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
  S.stats.maxLiving = Math.max(S.stats.maxLiving || 0, S.species.filter(s => !s.extinct && s.count > 0).length);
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
  checkJournal();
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
  if (pred && !pred.dead) {
    pred.kills = (pred.kills || 0) + 1;
    if (pred.kills === 3) grantTitle(pred, '猎影者');
  }
  finishLife(prey, 'hunt');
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
  finishLife(a, cause);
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
    if (parentSp) {
      parentSp.foundedBy = a.name;
      grantTitle(a, '始祖·' + sp.name);
      addEvent('legend', `一个新物种「${sp.name}」从「${a.name}」的后代里分化出来。从今天起，瓶中的列传记下：「${a.name}」是这一族的始祖。`);
    }
  } else {
    sp = best || createSpecies(ga, undefined, parentSp ? parentSp.name : null);
    if (a.gen + 1 > sp.maxGen) sp.maxGen = a.gen + 1;
  }
  const ang = rand(TAU), r = rand(6, 12) * (R.W / 420);
  let cx = a.x + Math.cos(ang) * r, cy = a.y + Math.sin(ang) * r;
  if (!insideBottle(cx, cy, 0.9)) { const q = fitBottlePoint({ x: cx, y: cy }, .84); cx = q.x; cy = q.y; }
  const child = makeAgent(ga, sp.id, a.gen + 1, cx, cy, 36 + rand(0, 4), 0);
  child.parentId = a.id; child.parentName = a.name;
  a.kids = (a.kids || 0) + 1;
  if (a.kids === 3) grantTitle(a, '三子之亲');
  else if (a.kids === 6) grantTitle(a, '枝叶成荫');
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
  S.stats.maxAgeSeen = Math.max(S.stats.maxAgeSeen || 0, a.age);
  a.reproCd = Math.max(0, a.reproCd - dt);
  a.killCd = Math.max(0, a.killCd - dt);
  if (a.fear > 0) a.fear = Math.max(0, a.fear - dt * .42);
  // 代谢：速度、体型、发光与掠食都要付出能量
  a.energy -= (0.33 + g.speed * .40 + g.size * .14 + g.glow * .10 + (g.diet > .58 ? .16 : 0)) * dt;
  if (a.energy <= 0) { dieOf(a, 'starve'); return; }
  if (a.age > a.maxAge) { dieOf(a, 'old'); return; }

  let vision = (42 + g.sense * 92) * scale;
  if (currentOmen() === 'moon' && isNightHour(hourAt(S.time))) vision *= 1 + OMEN_MOON_SENSE + g.glow * OMEN_MOON_GLOW;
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
      if (a.fear <= .18) {
        a.scares = (a.scares || 0) + 1;
        if (a.scares === 3) grantTitle(a, '九死一生');
      }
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
  const level = bottleLevel(px, py), rr = level * level;
  if (rr > .7) { const nrm = bottleNormal(px, py); const push = (rr - .7) * 170 * scale; dvx -= nrm.x * push; dvy -= nrm.y * push; }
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
  // 瓶壁边界：沿瓶心射线投影回轮廓内并反弹
  const er = bottleLevel(a.x, a.y);
  if (er > .985) {
    const k = .985 / er; a.x = R.cx + (a.x - R.cx) * k; a.y = R.cy + (a.y - R.cy) * k;
    const nrm = bottleNormal(a.x, a.y);
    const dot = a.vx * nrm.x + a.vy * nrm.y;
    if (dot > 0) { a.vx -= 1.7 * dot * nrm.x; a.vy -= 1.7 * dot * nrm.y; }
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
      case 'journal': [783.99, 987.77, 1174.66].forEach((f, i) => this.tone(f, .7, 'sine', .036, i * .09)); break;
      case 'omen': [293.66, 440, 587.33].forEach((f, i) => this.tone(f, 1.6, 'sine', .032, i * .16)); break;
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

/* v2.3 · 瓶内四时色调：和窗外同一套时段，但换成一瓶自己的颜色。
   用少量关键色做连续插值（不新增动画循环），所以时间流动时瓶内也会慢慢换气。 */
const BOTTLE_MOODS = {
  night: { top: [4, 10, 22], mid: [8, 20, 36], bottom: [12, 28, 46], beam: [150, 188, 255], halo: [118, 154, 232], wash: [80, 106, 180], beamA: .028, haloA: .14, washA: .07 },
  dawn: { top: [13, 27, 36], mid: [30, 50, 56], bottom: [72, 62, 57], beam: [255, 197, 158], halo: [255, 188, 150], wash: [232, 150, 122], beamA: .062, haloA: .17, washA: .12 },
  day: { top: [12, 40, 52], mid: [24, 72, 74], bottom: [36, 82, 72], beam: [200, 244, 226], halo: [166, 240, 220], wash: [128, 224, 184], beamA: .08, haloA: .21, washA: .065 },
  dusk: { top: [16, 19, 38], mid: [40, 35, 59], bottom: [78, 55, 52], beam: [255, 182, 114], halo: [255, 176, 118], wash: [240, 150, 92], beamA: .066, haloA: .17, washA: .12 },
};
const BOTTLE_MOOD_KEYS = [[0, 'night'], [4.6, 'night'], [6.4, 'dawn'], [8.4, 'day'], [16.2, 'day'], [18.5, 'dusk'], [20.6, 'night'], [24, 'night']];
const BOTTLE_MOOD_VECS = ['top', 'mid', 'bottom', 'beam', 'halo', 'wash'];
const BOTTLE_MOOD_SCALARS = ['beamA', 'haloA', 'washA'];
function rgbaStr(rgb, alpha) {
  return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}
function bottleMood(hour) {
  const q = Math.round(hour * 20) / 20; // 每 0.05 游戏小时（约半秒真实时间）才重算一次
  if (R.mood && R.mood.q === q) return R.mood;
  let i = 0;
  while (i < BOTTLE_MOOD_KEYS.length - 2 && hour > BOTTLE_MOOD_KEYS[i + 1][0]) i++;
  const a = BOTTLE_MOOD_KEYS[i], b = BOTTLE_MOOD_KEYS[i + 1];
  let t = clamp((hour - a[0]) / Math.max(1e-6, b[0] - a[0]), 0, 1); t = t * t * (3 - 2 * t);
  const A = BOTTLE_MOODS[a[1]], B = BOTTLE_MOODS[b[1]], out = { q };
  for (const k of BOTTLE_MOOD_VECS) out[k] = A[k].map((v, j) => v + (B[k][j] - v) * t);
  for (const k of BOTTLE_MOOD_SCALARS) out[k] = A[k] + (B[k] - A[k]) * t;
  R.mood = out;
  return out;
}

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

/* ═══════════════════════ 7.5 · v2.1 暮色窗台：整屏光尘与工具反应 ═══════════════════════
   窗外的天光、花枝、飞鸟、远山都是 CSS；这里只负责两点：
   ① 飘过整个屏幕（包括瓶外、界面之后）的浮尘与光斑；② 工具落下时从瓶里溢到整个房间的回应。 */
function stageSeedMotes() {
  const W = R.SW, H = R.SH, arr = [];
  if (!W || !H) return arr;
  const n = Math.round(Math.min(78, Math.max(22, (W * H) / 23500)));
  const bokehN = Math.max(3, Math.round(n * .14));
  const scale = Math.max(.85, Math.min(1.5, W / 1440));
  for (let i = 0; i < n; i++) {
    const bokeh = i < bokehN;
    arr.push({
      x: rand(0, W), y: rand(0, H),
      r: bokeh ? rand(15, Math.min(46, W * .055)) : rand(1.4, 4.4) * scale,
      hue: Math.random() < .58 ? 44 : (Math.random() < .55 ? 174 : 208),
      a: bokeh ? rand(.045, .115) : rand(.2, .58),
      tw: rand(.3, 1.2), ph: rand(TAU), sway: rand(.16, .48), swayAmp: rand(5, 24),
      rise: bokeh ? rand(.8, 2.4) : rand(2.4, 8.4), drift: rand(-3.2, 3.2), bokeh,
    });
  }
  return arr;
}

function resizeStage() {
  const cv = R.stage; if (!cv || !R.stageCtx) return;
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  // 浮尘是柔光，不需要 2× 超采样；封顶 1.5× 省下约一半的整屏填充像素。
  // 注意不要低于 1×：画布再被 CSS 放大时会多一次整屏重采样，实测反而更慢。
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  const changed = (w !== R.SW || h !== R.SH || dpr !== R.stageDpr);
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  R.SW = w; R.SH = h; R.stageDpr = dpr;
  R.stageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (changed || !R.stageMotes.length) R.stageMotes = stageSeedMotes();

  // 窗台必须正好接住瓶底：把瓶子的真实布局高度交给 CSS 的 --tw-sill
  const wrap = $('bottleWrap');
  if (wrap) {
    const br = wrap.getBoundingClientRect();
    document.documentElement.style.setProperty('--bottle-bottom', br.bottom.toFixed(2) + 'px');
  }
  const sill = $('scenerySill');
  if (sill) R.sillY = sill.getBoundingClientRect().top;
}

/* 工具的全屏粒子反应。不改变任何生态数值，只是让「整个房间」回应这一次触碰。 */
function stageReact(kind) {
  if (!R.stageCtx) return;
  const W = R.SW, H = R.SH, sillY = R.sillY || H * .8, reduced = R.stageReduced;
  const push = p => { if (R.stageP.length >= 260) R.stageP.shift(); R.stageP.push(p); };
  if (kind === 'dew') {
    const n = reduced ? 8 : 23;
    for (let i = 0; i < n; i++) {
      const life = rand(1.35, 2.5);
      push({ kind: 'dew', age: 0, life, max: life, x: rand(W * .04, W * .96), y: rand(-H * .07, H * .18), vx: rand(-18, 18), vy: rand(150, 300), r: rand(2.3, 5.4), hue: rand(38, 54), sway: rand(10, 34), seed: rand(TAU) });
    }
  } else if (kind === 'feed') {
    const n = reduced ? 10 : 34, spread = Math.min(W * .47, 680);
    for (let i = 0; i < n; i++) {
      const life = rand(1.6, 3.2), x0 = W * .5 + rand(-spread, spread);
      push({ kind: 'feed', age: 0, life, max: life, x: x0, x0, y: sillY + rand(-8, 36), vy: rand(34, 90), amp: rand(10, 32), freq: rand(3.2, 7.4), ph: rand(TAU), r: rand(2.4, 6.2), hue: Math.random() < .52 ? rand(38, 54) : rand(140, 172), wind: rand(-5, 8) });
    }
  } else if (kind === 'shake') {
    const n = reduced ? 8 : 36;
    for (let i = 0; i < n; i++) {
      const ang = rand(-.42, .42), dir = Math.random() < .5 ? -1 : 1, sp = rand(360, 800), life = rand(.36, .72);
      push({ kind: 'streak', age: 0, life, max: life, x: rand(0, W), y: rand(H * .05, H * .93), vx: dir * Math.cos(ang) * sp, vy: Math.sin(ang) * sp, r: rand(1.5, 3.4), hue: Math.random() < .22 ? rand(188, 208) : rand(36, 54), len: rand(22, 70) });
    }
  }
  const cls = 'fx-' + kind;
  document.body.classList.add(cls);
  clearTimeout(R.fxTimers[kind]);
  R.fxTimers[kind] = setTimeout(() => document.body.classList.remove(cls), kind === 'shake' ? 640 : 1250);
}

function resetStageFx() {
  R.stageP = []; R.fxTimers = {};
  document.body.classList.remove('fx-dew', 'fx-feed', 'fx-shake');
  if (R.stageCtx && R.SW && R.SH) R.stageCtx.clearRect(0, 0, R.SW, R.SH);
}

function renderStage(now) {
  const c = R.stageCtx; if (!c || !R.SW || !R.SH) return;
  if (!R.started || document.hidden) { R.stageLast = now; return; }
  const W = R.SW, H = R.SH;
  const dt = Math.min(.05, Math.max(0, (now - (R.stageLast || now)) / 1000));
  R.stageLast = now;
  c.clearRect(0, 0, W, H);
  const t = now / 1000, phase = document.body.dataset.phase || 'dusk';
  const vis = R.stageReduced ? .42 : 1;
  const ptr = R.stagePointer;
  const ptrHot = ptr.t > 0 && (performance.now() - ptr.t) < 900;
  c.save();
  c.globalCompositeOperation = 'lighter';

  // 1 · 永远在飘的浮尘与虚焦光斑：它们不属于瓶子，而属于这间屋子
  for (const m of R.stageMotes) {
    m.y -= m.rise * dt;
    m.x += Math.sin(t * .34 * m.sway + m.ph) * m.swayAmp * dt + m.drift * dt;
    if (m.y < -m.r * 2.6) { m.y = H + m.r * 2.6; m.x = rand(0, W); }
    if (m.x < -m.r * 2.6) m.x = W + m.r * 2.6; else if (m.x > W + m.r * 2.6) m.x = -m.r * 2.6;
    let ox = 0, oy = 0;
    if (ptrHot) {
      const ax = m.x - ptr.x, ay = m.y - ptr.y, d = Math.hypot(ax, ay);
      if (d < 200 && d > 1) { const f = (1 - d / 200) * (m.bokeh ? 20 : 34); ox = ax / d * f; oy = ay / d * f; }
    }
    const tw = .55 + .45 * Math.sin(t * m.tw + m.ph);
    let a = m.a * tw * vis;
    if (phase === 'day') a *= .56; else if (phase === 'night') a *= 1.12;
    c.globalAlpha = Math.max(0, Math.min(1, a));
    drawGlow(c, m.x + ox, m.y + oy, m.hue, m.r);
  }

  // 2 · 工具反应粒子
  for (let i = R.stageP.length - 1; i >= 0; i--) {
    const p = R.stageP[i];
    p.age += dt;
    if (p.age >= p.life) { R.stageP.splice(i, 1); continue; }
    const f = p.age / p.life, fade = Math.sin(Math.PI * Math.min(1, f));
    if (p.kind === 'dew') {
      p.vy += 95 * dt;
      p.x += (p.vx + Math.sin(p.age * 4 + p.seed) * p.sway) * dt;
      p.y += p.vy * dt;
      const a = Math.pow(fade, .55);
      c.globalAlpha = Math.min(1, a * .95);
      c.strokeStyle = `hsla(${p.hue},100%,82%,${(a * .42).toFixed(3)})`;
      c.lineWidth = Math.max(1, p.r * .34);
      c.lineCap = 'round';
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * .03, p.y - p.vy * .05); c.stroke();
      drawGlow(c, p.x, p.y, p.hue, p.r * (1 + .22 * Math.sin(p.age * 10 + p.seed)));
    } else if (p.kind === 'feed') {
      p.y -= p.vy * dt * (.82 + .3 * Math.sin(p.age * 2.1 + p.ph));
      p.x = p.x0 + Math.sin(p.age * p.freq + p.ph) * p.amp + p.age * p.wind;
      c.globalAlpha = Math.min(1, fade * .86);
      drawGlow(c, p.x, p.y, p.hue, p.r * (.86 + .18 * Math.sin(p.age * 7 + p.ph)));
    } else if (p.kind === 'streak') {
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = Math.pow(1 - f, 1.35);
      c.globalAlpha = Math.min(1, a * .82);
      c.strokeStyle = `hsla(${p.hue},96%,82%,${a.toFixed(3)})`;
      c.lineWidth = p.r; c.lineCap = 'round';
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx / 710 * p.len, p.y - p.vy / 710 * p.len); c.stroke();
      drawGlow(c, p.x, p.y, p.hue, p.r * 2.4);
    }
  }
  c.restore();
}

function seedRng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* v2.3 · 瓶底微地貌：
   三层苔丘、石块、一截沉木、蕨草与几朵小菌子/苔花。
   全部画进一张离屏画布，只在尺寸或瓶子种子变化时重画；主循环只贴一次图。
   不使用任何 blur/filter，纯渐变和路径，所以几乎不增加每帧渲染成本。 */
function buildTerrarium() {
  if (!R.W || !R.H) return;
  const W = R.W, H = R.H, dpr = R.dpr || 1, sc = Math.max(.68, W / 420);
  const seed = (S && Number.isFinite(+S.createdAt) ? +S.createdAt : 20261224) >>> 0;
  const rnd = seedRng((seed ^ 0x9e3779b9) >>> 0), rr = (a, b) => a + (b - a) * rnd();
  const gauss = (x, c, w) => Math.exp(-Math.pow((x - c) / Math.max(1, w), 2));
  let cv = R.terrarium; if (!cv) cv = R.terrarium = document.createElement('canvas');
  const pw = Math.max(1, Math.round(W * dpr)), ph = Math.max(1, Math.round(H * dpr));
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  c.lineJoin = 'round'; c.lineCap = 'round'; c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';

  // ── 1. 三层起伏的苔丘（每一瓶用 createdAt 播种，地貌固定而略有不同） ──
  const ph0 = rr(0, TAU), ph1 = rr(0, TAU), ph2 = rr(0, TAU);
  const j0 = rr(0, 1), j1 = rr(0, 1), j2 = rr(0, 1);
  const far = x => H * (.862 - .016 * j0) - H * (.054 * gauss(x, W * (.27 + .05 * j0), W * .20) + .032 * gauss(x, W * (.72 + .04 * j1), W * .18)) + H * .006 * Math.sin(x / W * TAU * 1.15 + ph0);
  const mid = x => H * (.917 - .010 * j1) - H * (.040 * gauss(x, W * (.47 + .07 * j2), W * .20) + .026 * gauss(x, W * .905, W * .11)) + H * .005 * Math.sin(x / W * TAU * 1.55 + ph1);
  const near = x => H * (.955 - .008 * j2) - H * (.037 * gauss(x, W * (.29 + .04 * j0), W * .185) + .029 * gauss(x, W * .715, W * .125)) + H * .004 * Math.sin(x / W * TAU * 1.9 + ph2);
  const step = Math.max(3, W / 120);
  function fillRidge(fn, stops, rim) {
    c.beginPath(); c.moveTo(-24, H + 24); c.lineTo(-24, fn(-24));
    for (let x = -24 + step; x < W + 24; x += step) c.lineTo(x, fn(x));
    c.lineTo(W + 24, fn(W + 24)); c.lineTo(W + 24, H + 24); c.closePath();
    const lg = c.createLinearGradient(0, H * .77, 0, H);
    for (const s of stops) lg.addColorStop(s[0], s[1]);
    c.fillStyle = lg; c.fill();
    if (rim) {
      c.strokeStyle = rim; c.lineWidth = Math.max(.8, .95 * sc);
      c.beginPath();
      for (let x = -24, k = 0; x <= W + 24; x += step, k++) { const y = fn(x); if (!k) c.moveTo(x, y); else c.lineTo(x, y); }
      c.stroke();
    }
  }
  function sprinkle(fn, n, aMin, aMax) {
    for (let i = 0; i < n; i++) {
      const x = rr(-12, W + 12), y = rr(fn(x) + H * .012, H + 4);
      if (y > H + 2) continue;
      const al = rr(aMin, aMax);
      c.fillStyle = rnd() < .36 ? `rgba(206,238,186,${al.toFixed(3)})` : `rgba(93,190,146,${al.toFixed(3)})`;
      c.beginPath(); c.arc(x, y, rr(.45, 1.45) * sc, 0, TAU); c.fill();
    }
  }
  function mist(y, h, alpha) {
    const mg = c.createLinearGradient(0, y - h, 0, y + h);
    mg.addColorStop(0, 'rgba(170,232,214,0)'); mg.addColorStop(.5, `rgba(170,232,214,${alpha})`); mg.addColorStop(1, 'rgba(170,232,214,0)');
    c.fillStyle = mg; c.fillRect(0, y - h, W, h * 2);
  }
  // ── 2. 小植物、石头、菌子的低分辨率笔画工具 ──
  function tuft(bx, by, n, spread, height, alpha) {
    for (let i = 0; i < n; i++) {
      const q = n > 1 ? i / (n - 1) : .5;
      const ang = (q - .5) * spread + rr(-.15, .15);
      const len = height * rr(.55, 1);
      const x0 = bx + (q - .5) * W * .022;
      const tipx = x0 + Math.sin(ang) * len * 1.08, tipy = by - Math.cos(ang) * len;
      const cx = x0 + Math.sin(ang) * len * .28 + rr(-.12, .12) * len, cy = by - Math.cos(ang) * len * .58;
      c.strokeStyle = `hsla(${rr(136, 156).toFixed(0)}, ${Math.round(43 + rr(0, 12))}%, ${Math.round(36 + rr(0, 13))}%, ${(alpha * rr(.68, 1)).toFixed(3)})`;
      c.lineWidth = Math.max(.65, rr(.75, 1.35) * sc);
      c.beginPath(); c.moveTo(x0, by); c.quadraticCurveTo(cx, cy, tipx, tipy); c.stroke();
      if (i % 4 === 1) {
        c.fillStyle = `rgba(235,224,172,${(alpha * .55).toFixed(3)})`;
        c.beginPath(); c.ellipse(tipx, tipy, Math.max(1, 1.5 * sc), Math.max(.6, .85 * sc), ang, 0, TAU); c.fill();
      }
    }
  }
  function sprig(bx, by, len, bend, alpha) {
    const hue = rr(136, 154);
    c.save(); c.translate(bx, by);
    c.strokeStyle = `hsla(${hue.toFixed(0)},45%,44%,${(alpha * .85).toFixed(3)})`;
    c.lineWidth = Math.max(.75, .95 * sc);
    c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(bend * len * .32, -len * .62, bend * len, -len); c.stroke();
    for (let i = 1; i <= 6; i++) {
      const t = i / 6.4;
      const px = 2 * (1 - t) * t * bend * len * .32 + t * t * bend * len;
      const py = 2 * (1 - t) * t * (-len * .62) + t * t * (-len);
      const leafLen = len * rr(.075, .11) * (1 - .3 * t), leafW = Math.max(1, len * .015 * (1 - .2 * t));
      for (const side of [-1, 1]) {
        c.save(); c.translate(px, py); c.rotate(side > 0 ? -.5 + bend * .12 : Math.PI + .5 + bend * .12);
        c.fillStyle = `hsla(${(hue + rr(-4, 8)).toFixed(0)}, ${Math.round(40 + rr(0, 10))}%, ${Math.round(38 + rr(0, 12) + (side > 0 ? 3 : 0))}%, ${(alpha * rr(.68, 1)).toFixed(3)})`;
        c.beginPath(); c.ellipse(leafLen * .55, 0, leafLen * .55, leafW, 0, 0, TAU); c.fill();
        c.restore();
      }
    }
    c.restore();
  }
  function flower(x, y, r, tint) {
    for (let k = 0; k < 5; k++) {
      const a = k * TAU / 5 - Math.PI / 2;
      c.fillStyle = `rgba(${tint},.78)`;
      c.beginPath(); c.ellipse(x + Math.cos(a) * r * .82, y + Math.sin(a) * r * .82, r * .58, r * .34, a, 0, TAU); c.fill();
    }
    c.fillStyle = 'rgba(255,218,136,.92)';
    c.beginPath(); c.arc(x, y, Math.max(.8, r * .33), 0, TAU); c.fill();
  }
  function wildflower(fx, tint) {
    const x = W * fx, gy = near(x) + H * .002, len = H * rr(.022, .04);
    const tx = x + rr(-.006, .006) * W, ty = gy - len;
    c.strokeStyle = 'rgba(104,165,119,.55)'; c.lineWidth = Math.max(.7, .8 * sc);
    c.beginPath(); c.moveTo(x, gy); c.quadraticCurveTo(x + (tx - x) * .3, gy - len * .55, tx, ty); c.stroke();
    flower(tx, ty, Math.max(1.5, 2.2 * sc), tint);
  }
  function mushroom(x, baseY, h, capR, rot) {
    c.save(); c.translate(x, baseY); c.rotate(rot || 0);
    c.fillStyle = 'rgba(0,0,0,.24)'; c.beginPath(); c.ellipse(0, h * .05, capR * .95, capR * .28, 0, 0, TAU); c.fill();
    const sg = c.createLinearGradient(0, 0, 0, -h);
    sg.addColorStop(0, 'rgba(191,166,128,.62)'); sg.addColorStop(1, 'rgba(250,233,200,.92)');
    c.strokeStyle = sg; c.lineWidth = Math.max(1.3, capR * .35); c.lineCap = 'round';
    c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(-capR * .18, -h * .5, 0, -h); c.stroke();
    const cg = c.createLinearGradient(-capR, -h - capR * .7, capR * .6, -h + capR * .2);
    cg.addColorStop(0, 'rgba(246,190,118,.97)'); cg.addColorStop(.55, 'rgba(198,128,77,.97)'); cg.addColorStop(1, 'rgba(112,68,49,.97)');
    c.fillStyle = cg; c.beginPath(); c.moveTo(-capR, -h * .86);
    c.bezierCurveTo(-capR * .9, -h - capR * .82, -capR * .28, -h - capR * 1.08, 0, -h - capR * 1.02);
    c.bezierCurveTo(capR * .34, -h - capR * 1.05, capR * .9, -h - capR * .76, capR, -h * .86);
    c.quadraticCurveTo(capR * .4, -h * .64, 0, -h * .68); c.quadraticCurveTo(-capR * .45, -h * .64, -capR, -h * .86); c.closePath(); c.fill();
    c.fillStyle = 'rgba(255,230,184,.34)'; c.beginPath(); c.ellipse(-capR * .26, -h - capR * .55, capR * .38, capR * .17, -.45, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,244,214,.55)';
    for (let k = 0; k < 3; k++) { c.beginPath(); c.arc(capR * (-.35 + k * .34), -h - capR * (.45 + (k % 2) * .15), Math.max(.6, capR * .055), 0, TAU); c.fill(); }
    c.restore();
  }
  function pebble(x, y, w, h, rot, tone) {
    c.save(); c.translate(x, y); c.rotate(rot || 0);
    c.fillStyle = 'rgba(0,0,0,.28)'; c.beginPath(); c.ellipse(0, h * .52, w * 1.06, h * .55, 0, 0, TAU); c.fill();
    const g = c.createLinearGradient(-w * .4, -h, w * .45, h * .75);
    if (tone === 'warm') { g.addColorStop(0, '#7c8a84'); g.addColorStop(.42, '#435f63'); g.addColorStop(1, '#142b33'); }
    else { g.addColorStop(0, '#688b8d'); g.addColorStop(.42, '#345763'); g.addColorStop(1, '#112630'); }
    c.fillStyle = g; c.beginPath(); c.moveTo(-w, h * .12);
    c.bezierCurveTo(-w * 1.06, -h * .55, -w * .52, -h * .98, -w * .05, -h);
    c.bezierCurveTo(w * .55, -h * 1.04, w * 1.04, -h * .5, w, h * .04);
    c.bezierCurveTo(w * .96, h * .55, w * .5, h * .8, w * .12, h * .72);
    c.bezierCurveTo(-w * .34, h * .95, -w * .92, h * .62, -w, h * .12); c.closePath(); c.fill();
    const hl = c.createRadialGradient(-w * .3, -h * .55, 1, -w * .3, -h * .4, w * .95);
    hl.addColorStop(0, 'rgba(222,244,235,.34)'); hl.addColorStop(.45, 'rgba(170,220,215,.10)'); hl.addColorStop(1, 'rgba(170,220,215,0)');
    c.fillStyle = hl; c.fill();
    c.strokeStyle = 'rgba(215,240,232,.16)'; c.lineWidth = Math.max(.7, sc * .7);
    c.beginPath(); c.moveTo(-w * .74, -h * .07); c.quadraticCurveTo(-w * .42, -h * .82, w * .06, -h * .82); c.stroke();
    c.restore();
  }

  // ── 3. 远丘 → 中丘 → 后方植物 → 近丘 ──
  fillRidge(far, [[0, 'rgba(40,101,89,.80)'], [.4, 'rgba(22,73,68,.88)'], [1, 'rgba(7,27,34,.96)']], 'rgba(150,224,196,.16)');
  sprinkle(far, 46, .05, .16);
  mist(H * .835, H * .055, .075);
  fillRidge(mid, [[0, 'rgba(45,119,91,.90)'], [.42, 'rgba(20,76,62,.95)'], [1, 'rgba(6,30,30,.97)']], 'rgba(174,236,195,.22)');
  sprinkle(mid, 120, .07, .22);
  mist(H * .895, H * .028, .045);

  const b1 = W * (.285 + .02 * j1);
  tuft(b1, mid(b1) + H * .004, 11, .95, H * .052, .35);
  sprig(b1 + W * .018, mid(b1) + H * .003, H * .078, -.18, .38);
  sprig(W * .86, mid(W * .86) + H * .003, H * .055, .25, .32);
  tuft(W * .87, mid(W * .87) + H * .002, 8, .8, H * .04, .3);

  fillRidge(near, [[0, 'rgba(71,137,95,.93)'], [.42, 'rgba(28,88,68,.96)'], [1, 'rgba(7,28,28,.98)']], 'rgba(206,236,172,.22)');
  sprinkle(near, 130, .09, .24);

  // ── 4. 沉木：右侧拱起的一小截，半埋进近丘里 ──
  const wpx = [W * .585, W * .635, W * .744, W * .804];
  const wpy = [near(W * .585) - H * .002, near(W * .635) - H * .062, near(W * .744) - H * .074, near(W * .804) - H * .004];
  const wp = t => { const m = 1 - t; return { x: m * m * m * wpx[0] + 3 * m * m * t * wpx[1] + 3 * m * t * t * wpx[2] + t * t * t * wpx[3], y: m * m * m * wpy[0] + 3 * m * m * t * wpy[1] + 3 * m * t * t * wpy[2] + t * t * t * wpy[3] }; };
  function woodStroke(lw, style, dy) {
    c.strokeStyle = style; c.lineWidth = lw; c.beginPath(); c.moveTo(wpx[0], wpy[0] + dy);
    c.bezierCurveTo(wpx[1], wpy[1] + dy, wpx[2], wpy[2] + dy, wpx[3], wpy[3] + dy); c.stroke();
  }
  woodStroke(Math.max(3.2, 4.8 * sc), 'rgba(15,18,16,.42)', 0);
  const wg = c.createLinearGradient(0, near(W * .7) - H * .075, 0, near(W * .6) + H * .02);
  wg.addColorStop(0, 'rgba(128,92,62,.96)'); wg.addColorStop(.5, 'rgba(77,54,37,.98)'); wg.addColorStop(1, 'rgba(27,22,18,.98)');
  woodStroke(Math.max(2.2, 3.0 * sc), wg, 0);
  woodStroke(Math.max(.65, .8 * sc), 'rgba(215,172,118,.30)', -H * .011);
  const wb = wp(.42);
  c.strokeStyle = 'rgba(68,47,32,.97)'; c.lineWidth = Math.max(1.4, 1.7 * sc);
  c.beginPath(); c.moveTo(wb.x, wb.y - H * .005); c.quadraticCurveTo(wb.x + W * .016, wb.y - H * .026, wb.x + W * .038, wb.y - H * .03); c.stroke();
  for (const [wt, ws] of [[.27, .014], [.4, .017], [.56, .015], [.71, .012]]) {
    const p = wp(wt); c.fillStyle = 'rgba(102,180,116,.55)';
    c.beginPath(); c.ellipse(p.x, p.y - H * .006, W * ws, Math.max(1.4, W * ws * .36), -.18, 0, TAU); c.fill();
  }

  // ── 5. 近景：石块、蕨草、小蘑菇和苔花 ──
  pebble(W * .218, near(W * .218) - H * .004, W * .043, H * .019, -.12, 'cool');
  pebble(W * .274, near(W * .274) + H * .001, W * .032, H * .014, .18, 'warm');
  pebble(W * .155, near(W * .155) + H * .003, W * .022, H * .010, -.2, 'cool');
  pebble(W * .682, near(W * .682) - H * .004, W * .056, H * .026, .06, 'cool');
  pebble(W * .605, near(W * .605) + H * .001, W * .022, H * .010, -.18, 'warm');
  pebble(W * .765, near(W * .765) + H * .004, W * .019, H * .009, .1, 'cool');
  tuft(W * .208, near(W * .208) + H * .006, 17, 1.15, H * .083, .72);
  tuft(W * .38, near(W * .38) + H * .006, 9, .7, H * .036, .55);
  tuft(W * .775, near(W * .775) + H * .006, 13, .9, H * .058, .65);
  sprig(W * .33, near(W * .33) + H * .004, H * .125, -.2, .72);
  sprig(W * .748, near(W * .748) + H * .003, H * .085, .28, .58);
  mushroom(W * .405, near(W * .405) + H * .003, H * .037, W * .0145, -.08);
  mushroom(W * .428, near(W * .428) + H * .004, H * .025, W * .0095, .12);
  mushroom(W * .66, near(W * .66) + H * .002, H * .028, W * .011, .06);
  wildflower(.185, '255,228,178'); wildflower(.248, '210,238,215'); wildflower(.297, '255,226,170');
  wildflower(.362, '225,238,206'); wildflower(.73, '255,228,178'); wildflower(.84, '205,236,214');
}

function buildDecor() {
  R.stars = []; R.moss = [];
  const W = R.W, H = R.H, sc = W / 420;
  for (let i = 0; i < 46; i++) {
    const p = randPoint(.94);
    R.stars.push({ x: p.x, y: p.y, r: rand(.5, 1.5) * Math.max(.8, sc), a: rand(.12, .38), tw: rand(.4, 1.8), ph: rand(TAU), col: Math.random() < .22 ? 'rgba(255,228,180,1)' : 'rgba(180,230,225,1)' });
  }
  for (let i = 0; i < 200; i++) {
    const y = H * rand(.79, .962), hw = bottleHalfWidth(y) * .955;
    R.moss.push({ x: R.cx + rand(-hw, hw), y, r: rand(.6, 2.2) * sc, a: rand(.1, .4), tw: rand(.5, 2.2), ph: rand(TAU), col: Math.random() < .18 ? 'rgba(240,208,140,1)' : 'rgba(96,224,170,1)' });
  }
  buildTerrarium();
  R.mood = null;
}

function resizeCanvas() {
  if (!R.canvas) return;
  const rect = R.canvas.getBoundingClientRect();
  const w = Math.round(rect.width), h = Math.round(rect.height);
  if (w < 40 || h < 40) return; // 布局尚未完成
  // 瓶内是发光粒子与柔光，不是细字；把像素比封顶在 1.5× 足以保持晶莹，同时明显减少填充与内存
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const oldW = R.W, oldH = R.H;
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (R.canvas.width !== pw || R.canvas.height !== ph) { R.canvas.width = pw; R.canvas.height = ph; }
  R.W = w; R.H = h; R.dpr = dpr; measureBottleGeometry();
  if (S && oldW > 0 && oldH > 0 && (oldW !== w || oldH !== h)) {
    const sx = w / oldW, sy = h / oldH;
    const fit = p => fitBottlePoint(p, .95);
    for (const a of S.agents) { a.x *= sx; a.y *= sy; a.vx *= sx; a.vy *= sy; if (a.trail) for (const t of a.trail) { t.x *= sx; t.y *= sy; } fit(a); }
    for (const d of S.dust) { d.x *= sx; d.y *= sy; fit(d); }
    for (const d of S.dew) { d.x *= sx; d.y *= sy; fit(d); }
    for (const p of R.sparks) { p.x *= sx; p.y *= sy; }
  }
  buildDecor();
  if (R.stage) resizeStage();
  if (S && !R.started) render(); // 序幕仍盖在上面时，只在尺寸变化后重画一次底图
}

function render() {
  if (!R.ctx || !S || !R.W) return;
  const c = R.ctx, W = R.W, H = R.H, t = S.time;
  c.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
  const hour = hourAt(t);
  const dayF = clamp((Math.sin(((hour - 6) / 24) * TAU) + .35) / 1.35, 0, 1);
  const mood = bottleMood(hour);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;

  // 1. 瓶内四时天色：与窗外同一段时间，但调成一只玻璃瓶自己的光和色
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, rgbaStr(mood.top, 1));
  g.addColorStop(.55, rgbaStr(mood.mid, 1));
  g.addColorStop(1, rgbaStr(mood.bottom, 1));
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  const top = c.createRadialGradient(W * .5, -H * .08, 10, W * .5, -H * .08, H * .75);
  top.addColorStop(0, rgbaStr(mood.halo, mood.haloA + .03 * dayF)); top.addColorStop(1, rgbaStr(mood.halo, 0));
  c.fillStyle = top; c.fillRect(0, 0, W, H * .8);

  // 1.2 瓶底微地貌（离屏预渲染，每帧只贴一次图）
  if (R.terrarium) c.drawImage(R.terrarium, 0, 0, W, H);

  c.globalCompositeOperation = 'lighter';
  // 1.5 瓶兆 · 月华夜：冷色的月光从瓶口右上方漫进来
  const moonLit = currentOmen() === 'moon' && isNightHour(hour);
  if (moonLit) {
    const mx = W * .73, my = H * .2, mr = Math.min(W, H) * .115;
    const mg2 = c.createRadialGradient(mx, my, mr * .15, mx, my, mr * 2.8);
    mg2.addColorStop(0, 'rgba(180,212,255,.26)'); mg2.addColorStop(.32, 'rgba(130,168,255,.09)'); mg2.addColorStop(1, 'rgba(130,168,255,0)');
    c.fillStyle = mg2; c.beginPath(); c.arc(mx, my, mr * 2.8, 0, TAU); c.fill();
    c.fillStyle = 'rgba(214,232,255,.22)'; c.beginPath(); c.arc(mx, my, mr, 0, TAU); c.fill();
    c.strokeStyle = 'rgba(214,232,255,.34)'; c.lineWidth = 1.2; c.beginPath(); c.arc(mx, my, mr, 0, TAU); c.stroke();
    c.strokeStyle = 'rgba(190,218,255,.12)'; c.lineWidth = mr * .5; c.beginPath(); c.arc(mx, my, mr * 1.38, 0, TAU); c.stroke();
  }
  // 2. 从瓶口斜落的天光
  const ba = mood.beamA + .016 * dayF, beam = c.createLinearGradient(W * .62, 0, W * .2, H * .82);
  beam.addColorStop(0, rgbaStr(mood.beam, ba)); beam.addColorStop(1, rgbaStr(mood.beam, 0));
  c.fillStyle = beam; c.beginPath(); c.moveTo(W * .52, 0); c.lineTo(W * .72, 0); c.lineTo(W * .5, H * .88); c.lineTo(W * .08, H * .76); c.closePath(); c.fill();
  // 2.5 瓶内四时底色：底部一层很轻的时段色，让整只瓶子和窗外同呼吸
  if (mood.washA > .005) {
    const wg = c.createLinearGradient(0, H * .34, 0, H);
    wg.addColorStop(0, rgbaStr(mood.wash, 0));
    wg.addColorStop(.62, rgbaStr(mood.wash, mood.washA * .4));
    wg.addColorStop(1, rgbaStr(mood.wash, mood.washA));
    c.fillStyle = wg; c.fillRect(0, H * .34, W, H * .66);
  }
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
  // 10.5 跟随标记：一圈慢慢转动的金色目光
  if (R.followId != null) {
    const a = R.byId.get(R.followId) || S.agents.find(x => x.id === R.followId);
    if (a && !a.dead) {
      const rr = (23 + a.genes.size * 10) * sc * (1 + .035 * Math.sin(t * 3.2));
      c.save();
      c.strokeStyle = 'rgba(255,215,140,.96)'; c.lineWidth = 1.6; c.setLineDash([5, 4]); c.lineDashOffset = -(t * 15) % 9;
      c.beginPath(); c.arc(a.x, a.y, rr, 0, TAU); c.stroke();
      c.setLineDash([]); c.strokeStyle = 'rgba(255,235,190,.3)'; c.lineWidth = 1; c.beginPath(); c.arc(a.x, a.y, rr + 4.5, 0, TAU); c.stroke();
      c.restore();
    }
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
  // 12.5 跟随对象的小名牌
  if (R.followId != null) {
    const a = R.byId.get(R.followId) || S.agents.find(x => x.id === R.followId);
    if (a && !a.dead && a.name) {
      c.save();
      const fs = Math.max(11, Math.min(15, 13 * sc));
      c.font = `500 ${fs}px "Noto Serif SC", "Songti SC", "SimSun", serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      const tw = c.measureText(a.name).width + fs * 1.5, th = fs * 1.75;
      const pyAbove = a.y - (33 + a.genes.size * 10) * sc - th / 2;
      const py = pyAbove - th / 2 > 6 ? pyAbove : a.y + (40 + a.genes.size * 10) * sc + th / 2;
      const px = clamp(a.x, tw / 2 + 6, W - tw / 2 - 6);
      c.fillStyle = 'rgba(7,17,24,.82)'; c.strokeStyle = 'rgba(255,219,155,.55)'; c.lineWidth = 1;
      c.beginPath();
      if (c.roundRect) c.roundRect(px - tw / 2, py - th / 2, tw, th, th / 2); else c.rect(px - tw / 2, py - th / 2, tw, th);
      c.fill(); c.stroke();
      c.fillStyle = '#ffe9c2'; c.fillText(a.name, px, py + .5);
      c.restore();
    }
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
  if (R.rightTab === 'chron') setText('entryCount', `共 ${S.chronicle.length} 则`);
}

/* ── 右栏三个面板：纪年 / 手记 / 列传 ── */
const RIGHT_TABS = {
  chron: { kicker: '编年', en: 'THE CHRONICLE', title: '瓶中纪年', sub: '每一次相遇，都被这面玻璃记得。', foot: '此纪年由观察者与瓶中共写' },
  journal: { kicker: '手记', en: 'FIELD NOTES', title: '观察手记', sub: '把看见的微光，一枚一枚收进纸页。', foot: '二十枚印章 · 每一枚都由你亲手盖下' },
  lives: { kicker: '列传', en: 'THE LIVES', title: '微光列传', sub: '瓶子记得每一个物种，也记得每一只。', foot: '有些微光熄灭了，但名字留了下来' },
};
function newEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function updatePanelBadges() {
  if (!S) return;
  setText('chronTabCount', String(S.chronicle.length));
  setText('journalTabCount', `${S.journal.length}/${JOURNAL.length}`);
  setText('livesTabCount', String(S.agents.length + S.lives.length)); // 列传 = 在世者 + 已故旧传
  setText('navChronBadge', String(S.chronicle.length));
  if (R.rightTab === 'journal') setText('entryCount', `${S.journal.length} / ${JOURNAL.length} 枚印章`);
  else if (R.rightTab === 'lives') setText('entryCount', `${S.agents.length} 位在世 · ${S.lives.length} 则旧传`);
  else setText('entryCount', `共 ${S.chronicle.length} 则`);
}

/* ── v2.0 全屏舞台：此刻卡、纸页抽屉、自动隐身与玻璃触感 ── */
const UI_IDLE_MS = 4800;
const DRAWERS = {
  studio: { panel: 'studioPanel', nav: 'navStudio', close: 'studioClose' },
  story: { panel: 'rightPanel', nav: 'navChron', close: 'rightClose' },
};
function phaseName(hour) {
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'dusk';
  return 'night';
}
function anyOverlayOpen() { return !!(R.uiOpen || R.timeCardOpen); }
function clearUiIdleTimer() { if (R.uiTimer) { clearTimeout(R.uiTimer); R.uiTimer = 0; } }
function scheduleUiIdle() {
  clearUiIdleTimer();
  if (!R.started || R.paused || R.modalOpen || R.chromeHover || anyOverlayOpen()) return;
  R.uiTimer = setTimeout(() => {
    R.uiTimer = 0;
    if (!R.started || R.paused || R.modalOpen || R.chromeHover || anyOverlayOpen()) return;
    document.body.classList.add('ui-idle');
  }, UI_IDLE_MS);
}
function wakeUi() {
  document.body.classList.remove('ui-idle');
  scheduleUiIdle();
}
function noteActivity() {
  const now = performance.now();
  if (now - R.lastUiActivity < 240) return;
  R.lastUiActivity = now;
  wakeUi();
}
function setChromeHover(on) {
  R.chromeHover = !!on;
  if (on) { clearUiIdleTimer(); document.body.classList.remove('ui-idle'); }
  scheduleUiIdle();
}
function syncDrawerUi() {
  for (const [kind, refs] of Object.entries(DRAWERS)) {
    const on = R.uiOpen === kind;
    const panel = $(refs.panel), btn = $(refs.nav);
    if (panel) { panel.classList.toggle('is-open', on); panel.setAttribute('aria-hidden', on ? 'false' : 'true'); }
    if (btn) { btn.classList.toggle('is-active', on); btn.setAttribute('aria-expanded', on ? 'true' : 'false'); }
  }
  const scrim = $('scrim'); if (scrim) scrim.hidden = !R.uiOpen;
  if (R.uiOpen) document.body.dataset.drawer = R.uiOpen;
  else delete document.body.dataset.drawer;
}
function openDrawer(kind) {
  if (!R.started || !DRAWERS[kind] || R.modalOpen || R.uiOpen === kind) return;
  if (R.timeCardOpen) setTimeCard(false);
  R.uiOpen = kind; syncDrawerUi(); hideTip(); wakeUi();
  if (kind === 'story') setRightTab(R.rightTab);
  else { rebuildSpecies(); syncHud(true); }
  Sfx.play('tap');
}
function closeDrawer(restoreFocus) {
  const prev = R.uiOpen; if (!prev) return;
  R.uiOpen = null; syncDrawerUi();
  if (restoreFocus) {
    const btn = $(DRAWERS[prev].nav);
    if (btn) { try { btn.focus({ preventScroll: true }); } catch (_) {} }
  } else {
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('.side.drawer')) { try { ae.blur(); } catch (_) {} }
  }
  wakeUi();
}
function toggleDrawer(kind) {
  if (R.uiOpen === kind) closeDrawer(false); else openDrawer(kind);
}
function setTimeCard(open) {
  if (!R.started) return;
  const want = !!open;
  if (R.timeCardOpen === want) return;
  if (want && R.uiOpen) closeDrawer(false);
  R.timeCardOpen = want;
  const card = $('timeCard'), pill = $('timePill');
  if (card) card.hidden = !want;
  if (pill) pill.setAttribute('aria-expanded', want ? 'true' : 'false');
  if (want) { hideTip(); Sfx.play('tap'); }
  wakeUi();
}
function toggleTimeCard() { setTimeCard(!R.timeCardOpen); }
function resetOverlayUi() {
  R.uiOpen = null; R.timeCardOpen = false;
  const card = $('timeCard'), pill = $('timePill');
  if (card) card.hidden = true;
  if (pill) pill.setAttribute('aria-expanded', 'false');
  syncDrawerUi();
}
function rippleAt(xp, yp) {
  const wrap = $('bottleWrap'), rip = $('touchRipple'); if (!wrap) return;
  if (rip) {
    rip.style.setProperty('--rx', xp.toFixed(1) + '%');
    rip.style.setProperty('--ry', yp.toFixed(1) + '%');
  }
  wrap.classList.remove('is-rippling');
  void wrap.offsetWidth;
  wrap.classList.add('is-rippling');
  clearTimeout(R.rippleTimer);
  R.rippleTimer = setTimeout(() => wrap.classList.remove('is-rippling'), 1000);
}
function setGlassLight(xp, yp) {
  const b = $('bottleBody'); if (!b) return;
  b.style.setProperty('--gx', xp.toFixed(1) + '%');
  b.style.setProperty('--gy', yp.toFixed(1) + '%');
}
function syncOmenUi() {
  if (!S) return;
  const day = dayAt(S.time), cur = currentOmen(), next = omenAt(day + 1);
  const strip = $('omenStrip');
  if (strip) {
    strip.classList.toggle('is-dew', cur === 'dew');
    strip.classList.toggle('is-moon', cur === 'moon');
    strip.title = `今日瓶兆：${OMEN_DEFS[cur].name}——${OMEN_DEFS[cur].short} 明日预告：${OMEN_DEFS[next].name}——${OMEN_DEFS[next].short}`;
  }
  setText('omenSeal', OMEN_DEFS[cur].seal); setText('omenName', OMEN_DEFS[cur].name); setText('omenNext', `明日 · ${OMEN_DEFS[next].name}`);
}
function setRightTab(tab) {
  if (!RIGHT_TABS[tab]) tab = 'chron';
  R.rightTab = tab;
  document.querySelectorAll('.panel-tab').forEach(b => {
    const on = b.dataset.panel === tab;
    b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
  });
  for (const k of ['chron', 'journal', 'lives']) {
    const p = k === 'chron' ? $('timeline') : $(k + 'Pane');
    if (p) p.hidden = k !== tab;
  }
  const meta = RIGHT_TABS[tab];
  setText('panelKicker', meta.kicker); setText('panelKickerEn', meta.en); setText('panelTitle', meta.title);
  setText('panelSub', meta.sub); setText('panelFoot', meta.foot);
  const host = tab === 'chron' ? $('timeline') : $(tab + 'Pane'); if (host) host.scrollTop = 0;
  updatePanelBadges();
  if (tab === 'chron') rebuildTimeline();
  else if (tab === 'journal') syncJournalUi(true);
  else syncLivesUi(true);
}
function journalKey() { return S.journal.length + ':' + S.journal.map(j => j.id).join(','); }
function syncJournalUi(force) {
  const pane = $('journalPane'); if (!pane) return;
  const key = journalKey(); if (!force && R.lastJournalKey === key) return;
  R.lastJournalKey = key;
  const top = pane.scrollTop;
  const found = new Map(S.journal.map(j => [j.id, j]));
  const frag = document.createDocumentFragment();
  const head = newEl('div', 'journal-progress');
  const row = newEl('div', 'jp-row');
  row.append(newEl('span', 'jp-label', '已盖印'), newEl('b', 'jp-count', String(found.size)), newEl('span', 'jp-total', ' / ' + JOURNAL.length + ' 枚'));
  row.append(newEl('em', 'jp-note', found.size === JOURNAL.length ? '手记已满' : '尚有空白页在等光'));
  head.append(row);
  const bar = newEl('div', 'jp-bar'); const fill = newEl('i'); fill.style.width = (found.size / JOURNAL.length * 100).toFixed(1) + '%'; bar.append(fill); head.append(bar);
  const next = JOURNAL.find(it => !found.has(it.id));
  const nextLine = newEl('p', 'jp-next', next ? `下一枚线索 · ${next.hint}` : '二十枚印章已经盖满，瓶中的故事仍在继续。');
  nextLine.dataset.next = next ? next.id : '';
  head.append(nextLine); frag.append(head);
  const grid = newEl('div', 'stamp-grid');
  for (const it of JOURNAL) {
    const rec = found.get(it.id);
    const card = newEl('article', 'stamp-card ' + (rec ? 'is-found' : 'is-locked'));
    card.dataset.stamp = it.id; card.title = rec ? it.desc : `线索：${it.hint}`;
    card.append(newEl('i', 'stamp-seal', rec ? it.seal : '？'));
    const tx = newEl('div', 'stamp-text');
    tx.append(newEl('b', 'stamp-title', rec ? it.title : '尚未盖印'));
    tx.append(newEl('small', 'stamp-desc', rec ? `第 ${rec.day} 日 · ${periodInfo(rec.hour).name} 盖印` : it.hint));
    card.append(tx); grid.append(card);
  }
  frag.append(grid);
  pane.replaceChildren(frag); pane.scrollTop = top;
}
function livesSignature() {
  let k = S.agents.length + '#' + R.followId + '#' + S.lives.length + '#' + (S.lives[0] ? S.lives[0].id + ':' + S.lives[0].titles.length : '');
  for (const a of S.agents) k += '|' + a.id + ',' + (a.titles || []).length + ',' + (a.kids || 0) + ',' + (a.kills || 0) + ',' + (a.scares || 0) + ',' + (a.watched ? 1 : 0);
  return k;
}
function lifeRow(rec, dead) {
  const btn = newEl('button', 'life-row' + (dead ? ' is-dead' : '') + (R.followId === rec.id ? ' is-follow' : ''));
  btn.type = 'button'; btn.dataset.life = String(rec.id); btn.dataset.dead = dead ? '1' : '0';
  const orb = newEl('i', 'sp-orb'); orb.style.setProperty('--h', String(Math.round(rec.hue || 170)));
  const main = newEl('span', 'life-main');
  main.append(newEl('b', 'life-name', rec.name), newEl('small', 'life-sub', `${rec.spName || '微光'} · 第 ${rec.gen} 代`));
  const tags = newEl('span', 'life-tags');
  if (rec.titles && rec.titles.length) tags.append(newEl('em', 'life-badge', rec.titles[0] + (rec.titles.length > 1 ? ` +${rec.titles.length - 1}` : '')));
  else tags.append(newEl('em', 'life-open', dead ? '一生平淡' : '故事待续'));
  const arrow = newEl('span', 'life-arrow', '›'); arrow.setAttribute('aria-hidden', 'true');
  btn.append(orb, main, tags, arrow);
  btn.setAttribute('aria-label', `${rec.name}，${rec.spName || '微光'}，第 ${rec.gen} 代，${rec.titles && rec.titles.length ? rec.titles.join('、') : '暂无称号'}，${dead ? '已故' : '在世'}，点击端详列传`);
  return btn;
}
function syncLivesUi(force) {
  const pane = $('livesPane'); if (!pane) return;
  const key = livesSignature(); if (!force && R.lastLivesKey === key) return;
  R.lastLivesKey = key;
  const top = pane.scrollTop;
  const frag = document.createDocumentFragment();
  const living = S.agents.slice().sort((a, b) => legendScore(b) - legendScore(a) || a.id - b.id);
  const head = newEl('div', 'lives-head'); head.append(newEl('span', 'lives-head-label', '在世居民'), newEl('em', 'lives-head-note', `按生平事迹排序 · ${living.length} 位`)); frag.append(head);
  if (!living.length) frag.append(newEl('p', 'lives-empty', '瓶里暂时没有居民。'));
  for (const a of living) frag.append(lifeRow(livingLifeRecord(a), false));
  if (S.lives.length) {
    const h2 = newEl('div', 'lives-head'); h2.append(newEl('span', 'lives-head-label', '已故列传'), newEl('em', 'lives-head-note', `${S.lives.length} 则`)); frag.append(h2);
    for (const rec of S.lives) frag.append(lifeRow(rec, true));
  } else frag.append(newEl('p', 'lives-empty', '当一位居民做出值得记住的事，或走完一生，它的列传会被收在这里。'));
  pane.replaceChildren(frag); pane.scrollTop = top;
}
function syncFollowUi() {
  const bar = $('followBar'); if (!bar) return;
  const a = R.followId != null ? S.agents.find(x => x.id === R.followId) : null;
  const hint = $('hint');
  if (!a) { if (!bar.hidden) bar.hidden = true; if (hint) hint.hidden = false; return; }
  if (bar.hidden) bar.hidden = false;
  if (hint) hint.hidden = true;
  const sp = speciesById(a.sp);
  setText('followName', a.name || '微光');
  setText('followMeta', `${sp ? sp.name : '微光'} · 第 ${a.gen} 代 · ${STATE_WORD[a.state] || '漫游'}`);
}
function openBio(id) {
  if (!S) return;
  const a = S.agents.find(x => x.id === id);
  const rec = a ? livingLifeRecord(a) : S.lives.find(l => l.id === id);
  if (!rec) return;
  hideTip();
  R.modalOpen = true; R.bioId = id;
  R.chromeHover = false; wakeUi();
  const bm = $('bioModal'); if (!bm) return;
  bm.hidden = false;
  const live = !!a;
  const sig = $('bioSigil'); if (sig) sig.style.setProperty('--h', String(Math.round(rec.hue || 170)));
  setText('bioKicker', `微光列传 · ${live ? '在世' : '已故'} · 第 ${rec.gen} 代`);
  setText('bioName', `「${rec.name}」`);
  setText('bioSpecies', `${rec.spName || '微光'} · ${live ? '此刻仍在发光' : '已归于瓶底'}`);
  const chips = $('bioTitles'); if (chips) { chips.replaceChildren(); if (rec.titles && rec.titles.length) for (const t of rec.titles) chips.append(newEl('span', 'bio-title', t)); else chips.append(newEl('span', 'bio-title is-empty', '列传尚待落笔')); }
  const body = $('bioBody'); if (body) { body.replaceChildren(); for (const p of bioParagraphs(rec)) body.append(newEl('p', '', p)); }
  setText('bioMeta', `生于第 ${rec.bornDay} 日${rec.parentName ? ' · 亲代「' + rec.parentName + '」' : (rec.gen === 1 ? ' · 初代居民' : '')}`);
  setText('bioQuote', live ? '它的故事，还在继续。' : '瓶子记得它曾亮过。');
  const fb = $('bioFollowBtn');
  if (fb) { if (live) { fb.hidden = false; const on = R.followId === rec.id; fb.dataset.mode = on ? 'stop' : 'follow'; fb.textContent = on ? '松开目光' : '跟随这束微光'; } else { fb.hidden = true; fb.dataset.mode = ''; fb.textContent = ''; } }
  S.stats.readLives = (S.stats.readLives || 0) + 1;
  checkJournal();
  const cb = $('bioCloseBtn'); if (cb) { try { cb.focus({ preventScroll: true }); } catch (e) {} }
}
function closeBio() {
  const bm = $('bioModal'); if (!bm || bm.hidden) return;
  bm.hidden = true; R.bioId = null; R.modalOpen = !$('modal').hidden;
  const ae = document.activeElement; if (ae && ae !== document.body && ae.blur) try { ae.blur(); } catch (e) {}
  wakeUi();
}
function toggleFollow(id) {
  if (!S) return;
  const a = S.agents.find(x => x.id === id); if (!a) return;
  if (R.followId === id) {
    R.followId = null; R.followName = ''; toast('轻轻移开了目光。');
  } else {
    R.followId = id; R.followName = a.name;
    S.stats.followed = (S.stats.followed || 0) + 1;
    if (!a.watched) { a.watched = true; grantTitle(a, '被看见'); }
    toast(`开始跟随「${a.name}」。它游到哪儿，目光就跟到哪儿。`);
  }
  Sfx.play('tap'); R.lastLivesKey = ''; checkJournal(); syncFollowUi();
  if (R.rightTab === 'lives') syncLivesUi(true);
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
  const hourKey = `${dayAt(S.time)}|${clockStr(hour)}|${pi.glyph}|${hour.toFixed(2)}`;
  if (force || R.hudHourKey !== hourKey) {
    R.hudHourKey = hourKey;
    setText('dayNum', String(dayAt(S.time)));
    setText('clock', clockStr(hour)); setText('periodGlyph', pi.glyph); setText('periodWord', pi.word);
    setText('pillDay', `第 ${dayAt(S.time)} 日`);
    setText('pillClock', clockStr(hour));
    setText('pillPeriod', pi.word);
    const dial = $('dial'); if (dial) dial.style.setProperty('--p', (hour / 24 * 100).toFixed(1));
    const bar = $('dayBar'); if (bar) bar.style.width = (hour / 24 * 100).toFixed(1) + '%';
  }
  const phase = phaseName(hour);
  if (document.body.dataset.phase !== phase) document.body.dataset.phase = phase;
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
  syncOmenUi();
  syncFollowUi(); updatePanelBadges();
  if (R.rightTab === 'journal') syncJournalUi(false);
  else if (R.rightTab === 'lives') syncLivesUi(false);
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

const HINTS = { dew: '按住瓶身拖动 · 洒下光露，看居民追光', feed: '轻点瓶内任意处 · 投下一枚养料', shake: '轻点瓶身 · 轻轻摇一摇，看居民四散', observe: '轻点任意居民 · 端详它的列传，再决定是否跟随' };
function setTool(t, silent) {
  if (!HINTS[t]) t = 'dew';
  if (R.tool !== t) R.tipAgent = null;
  R.tool = t; R.dragging = false; R.pointer = null;
  document.querySelectorAll('.tool[data-tool]').forEach(b => { const on = b.dataset.tool === t; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  setText('hintText', HINTS[t]);
  if (R.canvas) R.canvas.style.cursor = t === 'shake' ? 'grab' : (t === 'observe' ? 'pointer' : 'crosshair');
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
  wakeUi();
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
  const vw = window.innerWidth, vh = window.innerHeight, tw = R.tipW || 198, th = R.tipH || 92;
  let left = m.clientX + 18, top = m.clientY + 16;
  if (left + tw > vw - 10) left = m.clientX - tw - 14;
  if (left < 8) left = 8;
  if (top + th > vh - 10) top = m.clientY - th - 12;
  if (top < 8) top = 8;
  if (R.tipLeft === left && R.tipTop === top) return;
  R.tipLeft = left; R.tipTop = top;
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
  const nm = a.name || '微光';
  tip.innerHTML = `<div class="tip-name"><i style="--h:${h}"></i><span class="tip-person">${nm}</span><em>${sp ? sp.name : '微光'} · 第 ${a.gen} 代</em></div>` +
    `<div class="tip-state">正在${STATE_WORD[a.state] || '漫游'} · 点亮 ${en}</div>` +
    `<div class="tip-energy"><span>能量</span><div class="tip-bar"><i style="width:${en}%"></i></div><b>${en}</b></div>` +
    `<div class="tip-cue">${R.tool === 'observe' ? '轻点它 · 翻开这束微光的列传' : '4 端详 · 读它的列传'}</div>`;
  // 文案只在悬停对象/状态改变时才变；量一次尺寸，之后的逐帧跟随不再触发布局回流
  R.tipW = tip.offsetWidth; R.tipH = tip.offsetHeight; R.tipLeft = null; R.tipTop = null;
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
  if (!insideBottle(x, y, .955)) return;
  if (S.dew.length >= DEW_CAP) S.dew.shift();
  S.dew.push({ id: S.nextDew++, x: x + rand(-9, 9), y: y + rand(-8, 8), ttl: rand(16, 26), max: 26, vy: rand(3, 8), phase: rand(TAU), hue: rand(38, 54), size: rand(.8, 1.3) });
  spawnSparks(x, y, 2, 46, 14);
  stageReact('dew');
  Sfx.play('dew');
  S.stats.dewSown = (S.stats.dewSown || 0) + 1;
  noteEvent('player-dew', '观察者洒下了一捧光露。细碎的金色落下来，整个瓶子都亮了亮。', 16);
  checkJournal();
}
function doFeed(x, y) {
  if (!insideBottle(x, y, .955)) return;
  for (let i = 0; i < 14; i++) {
    const ang = rand(TAU), d = rand(4, 32) * (R.W / 420);
    let nx = x + Math.cos(ang) * d, ny = y + Math.sin(ang) * d;
    if (!insideBottle(nx, ny, .93)) continue;
    S.dust.push({ id: S.nextDust++, x: nx, y: ny, phase: rand(TAU), hue: rand(36, 56), size: rand(.85, 1.35), born: S.time });
  }
  if (S.dust.length > FOOD_CAP + 30) S.dust.splice(0, S.dust.length - FOOD_CAP - 30);
  S.stats.moss = Math.min(1.4, S.stats.moss + .16);
  spawnSparks(x, y, 14, 48, 55);
  stageReact('feed');
  Sfx.play('feed');
  S.stats.fed = (S.stats.fed || 0) + 1;
  noteEvent('player-feed', '观察者投下一枚养料。苔藓悄悄舒展开来，瓶里多了一些可以分食的光。', 18);
  checkJournal();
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
  stageReact('shake');
  Sfx.play('shake');
  S.stats.shakes = (S.stats.shakes || 0) + 1;
  noteEvent('player-shake', '观察者轻轻摇了摇瓶子。满瓶星火飞散，居民们四散奔逃——请慢一点，它们会害怕。', 24);
  hideTip();
  checkJournal();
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
  L.push(`- 今日瓶兆：${OMEN_DEFS[currentOmen()].name}（${OMEN_DEFS[currentOmen()].short}） · 明日预告：${OMEN_DEFS[omenAt(day + 1)].name}`);
  L.push(`- 导出时间：${new Date().toLocaleString('zh-CN')}`, '');
  L.push('## 一 · 瓶中图鉴', '');
  L.push('| 物种 | 食性 | 状态 | 现存 | 峰值 | 已传至 | 生于 | 亲缘 |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const sp of S.species.slice().sort((a, b) => a.id - b.id)) {
    L.push(`| ${sp.name} | ${sp.genes.diet > .58 ? '掠食' : '草食'} | ${sp.extinct ? '已绝迹' : '栖息中'} | ${sp.count} | ${sp.peak} | 第 ${sp.maxGen} 代 | 第 ${sp.bornDay} 日 | ${sp.parentName ? '由「' + sp.parentName + '」分化' : '原生居民'} |`);
  }
  L.push('', '## 二 · 编年纪事（由近及远）', '');
  for (const e of S.chronicle) { L.push(`### 第 ${e.day} 日 · ${periodInfo(e.hour).name} ｜ ${KIND_LABEL[e.kind] || '瓶语'}`, '', e.text, ''); }
  L.push('## 三 · 微光列传', '');
  const notable = S.agents.filter(a => (a.titles || []).length).sort((a, b) => legendScore(b) - legendScore(a) || a.id - b.id);
  L.push(`> 在世 ${S.agents.length} 位，其中 ${notable.length} 位已有称号；已故列传 ${S.lives.length} 则。`, '');
  for (const a of notable) {
    const rec = livingLifeRecord(a);
    L.push(`### 「${rec.name}」· ${rec.spName} · 第 ${rec.gen} 代${rec.titles.length ? ' · ' + rec.titles.join(' / ') : ''}`, '');
    for (const p of bioParagraphs(rec)) L.push(p);
    L.push('');
  }
  for (const rec of S.lives) {
    L.push(`### 「${rec.name}」· ${rec.spName} · 第 ${rec.gen} 代 · 已故${rec.titles && rec.titles.length ? ' · ' + rec.titles.join(' / ') : ''}`, '');
    for (const p of bioParagraphs(rec)) L.push(p);
    L.push('');
  }
  if (!notable.length && !S.lives.length) L.push('（列传还是空白的。给某位居民一点关注，或等一等时间。）', '');
  L.push('## 四 · 观察手记', '');
  L.push(`已盖印 ${S.journal.length} / ${JOURNAL.length} 枚。`, '');
  for (const it of JOURNAL) {
    const rec = S.journal.find(j => j.id === it.id);
    if (rec) L.push(`- [x] ${it.title} —— 第 ${rec.day} 日 · ${periodInfo(rec.hour).name} 盖印。${it.desc}`);
    else L.push(`- [ ] ${it.title} —— 线索：${it.hint}`);
  }
  L.push('');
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
    // 瓶内快照：留影也跟随圆肩直身的瓶形，而不是把新瓶裁成旧圆窗
    const jarPath = (x, y, w, h) => {
      const k = w * .46, ky = h * .36, bx = w * .17, by = h * .11;
      c.beginPath(); c.moveTo(x + k, y); c.lineTo(x + w - k, y);
      c.ellipse(x + w - k, y + ky, k, ky, 0, -Math.PI / 2, 0); c.lineTo(x + w, y + h - by);
      c.ellipse(x + w - bx, y + h - by, bx, by, 0, 0, Math.PI / 2); c.lineTo(x + bx, y + h);
      c.ellipse(x + bx, y + h - by, bx, by, 0, Math.PI / 2, Math.PI); c.lineTo(x, y + ky);
      c.ellipse(x + k, y + ky, k, ky, 0, Math.PI, Math.PI * 1.5); c.closePath();
    };
    const jx = 286, jy = 440, jw = 508, jh = 570;
    jarPath(jx, jy, jw, jh); c.save(); c.clip();
    c.fillStyle = '#04101a'; c.fillRect(jx, jy, jw, jh);
    c.drawImage(R.canvas, 0, 0, R.canvas.width, R.canvas.height, jx, jy, jw, jh);
    c.restore();
    // 玻璃外沿：深色厚边 + 暖金细线 + 更外面的淡金描边
    jarPath(jx, jy, jw, jh); c.lineJoin = 'round'; c.lineWidth = 12; c.strokeStyle = 'rgba(8,18,28,.92)'; c.stroke();
    jarPath(jx, jy, jw, jh); c.lineWidth = 2.5; c.strokeStyle = 'rgba(236,203,144,.78)'; c.stroke();
    jarPath(jx - 14, jy - 14, jw + 28, jh + 28); c.lineWidth = 1; c.strokeStyle = 'rgba(236,203,144,.28)'; c.stroke();
    // 此刻
    c.fillStyle = 'rgba(236,203,144,.75)'; c.font = '24px "SimSun", "Songti SC", serif'; c.fillText('——  瓶 中 此 刻  ——', 540, 1112);
    const e = S.chronicle[0];
    c.fillStyle = 'rgba(240,233,216,.93)'; c.font = '36px "SimSun", "Songti SC", serif';
    const lines = wrapLines(c, e ? e.text : '瓶里静悄悄的。', 860).slice(0, 4);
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
  wakeUi();
}
function closeModal() { const modal = $('modal'); if (modal) modal.hidden = true; R.modalOpen = false; wakeUi(); }
function startFresh() {
  R.dragging = false; R.pointer = null; hideTip(); R.focusSp = null; R.sparks = []; R.acc = 0; R.dewAcc = 0;
  resetStageFx();
  R.lastEntryId = null; R.speciesKey = ''; R.paused = false;
  R.followId = null; R.followName = ''; R.bioId = null; R.lastJournalKey = ''; R.lastLivesKey = ''; R.rightTab = 'chron';
  resetOverlayUi();
  const bm = $('bioModal'); if (bm) bm.hidden = true;
  const fb = $('followBar'); if (fb) fb.hidden = true;
  const sound = S ? S.settings.sound !== false : true;
  S = blankWorld(sound);
  populateWorld();
  buildDecor(); R.mood = null;
  R.byId = new Map(S.agents.map(a => [a.id, a]));
  applyPauseUi(); rebuildSpecies(); setRightTab('chron'); rebuildTimeline(); syncHud(true); drawSparkline();
  saveGame();
  wakeUi();
  render();
}
function enterFromIntro() {
  if (R.started) return;
  Sfx.init(); applySoundState(); Sfx.resume();
  R.started = true; R.lastTick = performance.now(); R.lastSave = performance.now();
  document.body.classList.add('is-opening');
  clearTimeout(R.openingTimer);
  R.openingTimer = setTimeout(() => document.body.classList.remove('is-opening'), 1750);
  R.lastUiActivity = performance.now();
  wakeUi();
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
    R.lastUiActivity = performance.now(); wakeUi();
    setGlassLight(p.x / R.W * 100, p.y / R.H * 100);
    if (!R.modalOpen && insideBottle(p.x, p.y, .985)) { if (!R.paused) rippleAt(p.x / R.W * 100, p.y / R.H * 100); }
    if (R.paused) { toast('时光暂停着——先按空格，或点底部中间的继续键。'); return; }
    if (R.modalOpen) return;
    if (R.tool === 'shake') { doShake(); return; }
    if (R.tool === 'observe') {
      const sc = R.W / 420; let best = null, bd = Infinity;
      for (const a of S.agents) {
        if (a.dead) continue;
        const dx = a.x - p.x, dy = a.y - p.y, d2 = dx * dx + dy * dy;
        const rr = Math.max(18 * sc, (13 + a.genes.size * 9) * sc);
        if (d2 < rr * rr && d2 < bd) { bd = d2; best = a; }
      }
      if (best) openBio(best.id); else toast('轻点一只居民，才能翻开它的列传。');
      return;
    }
    if (!insideBottle(p.x, p.y, .955)) return;
    if (R.tool === 'feed') { doFeed(p.x, p.y); return; }
    // 光露：按住拖动持续洒下
    R.dragging = true; R.dewAcc = 0; R.pointer = p; hideTip();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    doDew(p.x, p.y, true);
  });
  canvas.addEventListener('pointermove', e => {
    const p = eventPoint(e);
    R.mouse = { x: p.x, y: p.y, clientX: e.clientX, clientY: e.clientY };
    setGlassLight(p.x / R.W * 100, p.y / R.H * 100);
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

  // v2.0：此刻卡、纸页抽屉、遮罩与唤醒。按钮都留在原地，方便键盘与自动化点击。
  $('timePill').addEventListener('click', toggleTimeCard);
  $('navStudio').addEventListener('click', () => toggleDrawer('studio'));
  $('navChron').addEventListener('click', () => toggleDrawer('story'));
  $('studioClose').addEventListener('click', () => closeDrawer(false));
  $('rightClose').addEventListener('click', () => closeDrawer(false));
  $('scrim').addEventListener('pointerdown', e => { e.preventDefault(); closeDrawer(false); });
  $('wakeOrb').addEventListener('click', () => { wakeUi(); Sfx.play('tap'); });
  document.addEventListener('pointerdown', e => {
    if (R.timeCardOpen && e.target && e.target.closest && !e.target.closest('#timeCard, #timePill')) setTimeCard(false);
  });
  ['topbar', 'dock', 'studioPanel', 'rightPanel'].forEach(id => {
    const el = $(id); if (!el) return;
    el.addEventListener('pointerenter', () => setChromeHover(true));
    el.addEventListener('pointerleave', () => setChromeHover(false));
  });
  ['pointermove', 'pointerdown', 'wheel'].forEach(ev => window.addEventListener(ev, noteActivity, { passive: true }));
  window.addEventListener('keydown', noteActivity);
  // v2.1：整屏光尘对指针有轻微趋避，像屋里的浮尘真的被你的手拂动
  const trackStagePointer = e => { R.stagePointer.x = e.clientX; R.stagePointer.y = e.clientY; R.stagePointer.t = performance.now(); };
  window.addEventListener('pointermove', trackStagePointer, { passive: true });
  window.addEventListener('pointerdown', trackStagePointer, { passive: true });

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

  // 右栏页签、跟随条与列传
  document.querySelectorAll('.panel-tab').forEach(b => b.addEventListener('click', () => setRightTab(b.dataset.panel)));
  const livesPane = $('livesPane');
  if (livesPane) livesPane.addEventListener('click', e => {
    const row = e.target.closest('.life-row'); if (!row) return;
    openBio(Number(row.dataset.life));
  });
  const bioClose = $('bioCloseBtn'); if (bioClose) bioClose.addEventListener('click', closeBio);
  const bioDone = $('bioDoneBtn'); if (bioDone) bioDone.addEventListener('click', closeBio);
  const bioFollow = $('bioFollowBtn'); if (bioFollow) bioFollow.addEventListener('click', () => { const id = R.bioId; closeBio(); if (id != null) toggleFollow(id); });
  const bioModal = $('bioModal'); if (bioModal) bioModal.addEventListener('pointerdown', e => { if (e.target === bioModal) closeBio(); });
  const followStop = $('btnFollowStop'); if (followStop) followStop.addEventListener('click', () => { if (R.followId != null) toggleFollow(R.followId); });
  const followBio = $('btnFollowBio'); if (followBio) followBio.addEventListener('click', () => { if (R.followId != null) openBio(R.followId); });

  window.addEventListener('keydown', e => {
    const bio = $('bioModal');
    if (bio && !bio.hidden) { if (e.key === 'Escape') { e.preventDefault(); closeBio(); } return; }
    const modal = $('modal');
    if (!modal.hidden) { if (e.key === 'Escape') { e.preventDefault(); closeModal(); } return; }
    if (!R.started) return;
    const t = e.target; const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (e.key === 'Escape') {
      if (R.timeCardOpen) { e.preventDefault(); setTimeCard(false); return; }
      if (R.uiOpen) { e.preventDefault(); closeDrawer(true); return; }
      R.focusSp = null; rebuildSpecies(); hideTip(); return;
    }
    if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); toggleTimeCard(); return;
    }
    if (t && t.closest && t.closest('.sp-card')) return; // 图鉴卡片自己处理 Enter / Space
    const tabBtn = t && t.closest ? t.closest('.panel-tab') : null;
    if (tabBtn && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const order = ['chron', 'journal', 'lives'];
      const nxt = order[(order.indexOf(R.rightTab) + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
      setRightTab(nxt);
      const nb = document.querySelector(`.panel-tab[data-panel="${nxt}"]`); if (nb) try { nb.focus(); } catch (_) {}
      return;
    }
    if (tag === 'button' || tag === 'input' || tag === 'textarea') { if (e.key === ' ') return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); togglePause(); }
    else if (e.key === '1') setTool('dew');
    else if (e.key === '2') setTool('feed');
    else if (e.key === '3') setTool('shake');
    else if (e.key === '4') setTool('observe');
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
  // 序幕遮着的时候世界是静止的，底图已经画好；不必每一帧在帘子后面重画两张画布
  if (S && R.started) {
    render();
    syncHud(false);
    refreshTip();
  }
  renderStage(now);
  if (R.started && now - R.lastSave > 4000) { saveGame(); R.lastSave = now; }
  Sfx.tick();
}

function init() {
  R.canvas = $('world'); R.ctx = R.canvas.getContext('2d');
  R.stage = $('stageFx'); R.stageCtx = R.stage ? R.stage.getContext('2d') : null;
  R.stageReduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  R.stageMotes = []; R.stageP = []; R.stageLast = 0;
  resizeCanvas();
  const saved = loadGame();
  if (saved) {
    S = saved; R.byId = new Map(S.agents.map(a => [a.id, a]));
    R.lastEntryId = null; setupIntroSaved(true);
  } else {
    S = blankWorld(true); populateWorld(); R.byId = new Map(S.agents.map(a => [a.id, a])); setupIntroSaved(false);
  }
  settleWorldToBottle();
  buildDecor(); R.mood = null;
  R.sprites = new Map();
  bindUi();
  resetOverlayUi();
  document.body.classList.remove('ui-idle', 'is-opening');
  setTool('dew', true); setSpeed(1, true); applyPauseUi();
  const sb = $('btnSound'); if (sb) sb.setAttribute('aria-pressed', S.settings.sound !== false ? 'true' : 'false');
  setRightTab('chron');
  rebuildSpecies(); rebuildTimeline(); syncHud(true); drawSparkline();
  render(); // 给序幕留一张静态的瓶中底图；进入后由主循环接管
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
        omen: OMEN_DEFS[currentOmen()].name, omenKey: currentOmen(), nextOmen: OMEN_DEFS[omenAt(dayAt(S.time) + 1)].name,
        journal: S.journal.map(j => j.id), journalCount: S.journal.length, lives: S.lives.length, followId: R.followId, followName: R.followName,
        rightTab: R.rightTab, bioId: R.bioId, readLives: S.stats.readLives || 0,
        tool: R.tool, paused: R.paused, speed: R.speed,
        uiOpen: R.uiOpen, timeCardOpen: R.timeCardOpen, uiIdle: document.body.classList.contains('ui-idle'),
        phase: document.body.dataset.phase || '',
        stageMotes: R.stageMotes.length, stageParticles: R.stageP.length, stageW: R.SW, stageH: R.SH, sillY: Math.round(R.sillY),
      };
    },
    saveGame, setTool, setSpeed, togglePause, startFresh, openBio, closeBio, toggleFollow, setRightTab, checkJournal, JOURNAL,
    openDrawer, closeDrawer, toggleDrawer, setTimeCard, toggleTimeCard, wakeUi, rippleAt, stageReact, renderStage, resizeStage,
    feed(x, y) { doFeed(x, y); }, dew(x, y) { for (let i = 0; i < 5; i++) doDew(x, y, i === 0); }, shake() { doShake(); },
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();

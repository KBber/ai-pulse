import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CATEGORIES, EVENTS } from './data.js';

/* =========================================================
   Helpers
   ========================================================= */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const approach = (v, target, step) => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/* =========================================================
   Time axis: piecewise — the recent past gets more room
   ========================================================= */
const SEG = [[1943, 0], [2005, 43.4], [2012, 58.8], [2027, 156.3]];
function depthOf(t) {
  for (let i = 1; i < SEG.length; i++) {
    const [t0, d0] = SEG[i - 1], [t1, d1] = SEG[i];
    if (t <= t1 || i === SEG.length - 1) return d0 + ((t - t0) / (t1 - t0)) * (d1 - d0);
  }
  return 0;
}
function yearAt(d) {
  for (let i = 1; i < SEG.length; i++) {
    const [t0, d0] = SEG[i - 1], [t1, d1] = SEG[i];
    if (d <= d1 || i === SEG.length - 1) return t0 + ((d - d0) / (d1 - d0)) * (t1 - t0);
  }
  return SEG[0][0];
}
const yOf = (t) => -depthOf(t);
const END_T = 2026.96;
const Y_END = yOf(END_T);
const TRUNK_TOP = 9;

// scroll phases
const P0 = 0.045;  // travel begins
const P1 = 0.875;  // travel ends
const PO = 0.885;  // overview begins

/* =========================================================
   Data / layout of the inverted tree
   ========================================================= */
const catIndex = Object.fromEntries(CATEGORIES.map((c, i) => [c.id, i]));
CATEGORIES.forEach((c, i) => { c.angle = (i / CATEGORIES.length) * Math.PI * 2 + 0.35; c.active = true; c.count = 0; });

const parseDate = (s) => { const [y, m] = s.split('.').map(Number); return y + ((m || 6) - 0.5) / 12; };
EVENTS.forEach((e) => { e.t = parseDate(e.date); });
EVENTS.sort((a, b) => a.t - b.t);
const byId = Object.fromEntries(EVENTS.map((e) => [e.id, e]));
EVENTS.forEach((e) => { e.children = []; });
EVENTS.forEach((e) => { if (e.parent && byId[e.parent]) byId[e.parent].children.push(e); });

EVENTS.forEach((e, i) => {
  const cat = CATEGORIES[catIndex[e.cat]];
  cat.count++;
  e.catObj = cat;
  e.y = yOf(e.t);
  e.s = clamp(e.y / Y_END, 0, 1);
  if (e.trunk) {
    e.angle = 0; e.radius = 0; e.depth = 0;
    e.pos = new THREE.Vector3(0, e.y, 0);
    return;
  }
  const p = e.parent ? byId[e.parent] : null;
  if (!p || p.trunk) {
    e.angle = cat.angle + (hash(i * 3.1) - 0.5) * 0.8;
    e.radius = 3.2 + hash(i + 7.7) * 1.8;
    e.depth = 1;
    e.start = new THREE.Vector3(0, (p ? p.y : e.y + 2.4 + hash(i + 3.3) * 2.2), 0);
  } else {
    const d = angleDiff(cat.angle, p.angle);
    e.angle = p.angle + d * 0.35 + (hash(i * 1.7) - 0.5) * 0.62;
    e.radius = p.radius + 2.1 + hash(i + 9.1) * 1.5;
    e.depth = p.depth + 1;
    e.start = p.pos.clone();
  }
  e.pos = new THREE.Vector3(Math.cos(e.angle) * e.radius, e.y, Math.sin(e.angle) * e.radius);
});

/* =========================================================
   Renderer
   ========================================================= */
const canvas = document.getElementById('gl');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  document.body.classList.add('no-webgl', 'ready');
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 1);

const scene = new THREE.Scene();
const world = new THREE.Group();
scene.add(world);
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 1500);
camera.position.set(14, 8, 14);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.15, 0.6, 0.04);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.12, 'rgba(255,255,255,0.65)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.14)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const glowTex = makeGlowTexture();

const shared = {
  uTime: { value: 0 },
  uHead: { value: 0 },
  uTop: { value: TRUNK_TOP },
};

/* =========================================================
   The beam (trunk)
   ========================================================= */
const trunkVS = /* glsl */`
  varying float vY;
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vY = wp.y;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const trunkFS = /* glsl */`
  uniform float uHead; uniform float uTime; uniform float uTop; uniform float uGain;
  varying float vY;
  void main(){
    if (vY < uHead) discard;
    float d = fract(vY * 0.045 + uTime * 0.28);
    float pulse = exp(-d * 24.0);
    float near = exp(-(vY - uHead) * 0.16);
    float topFade = smoothstep(uTop, uTop - 7.0, vY);
    float b = (0.34 + pulse * 0.95 + near * 1.6) * topFade * uGain;
    gl_FragColor = vec4(vec3(b), 1.0);
  }`;
function trunkMaterial(gain) {
  return new THREE.ShaderMaterial({
    uniforms: { uHead: shared.uHead, uTime: shared.uTime, uTop: shared.uTop, uGain: { value: gain } },
    vertexShader: trunkVS, fragmentShader: trunkFS,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
}
const trunkLen = TRUNK_TOP - Y_END;
const trunkCore = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, trunkLen, 16, 1, true), trunkMaterial(1.0));
const trunkHalo = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, trunkLen, 16, 1, true), trunkMaterial(0.07));
trunkCore.position.y = trunkHalo.position.y = (TRUNK_TOP + Y_END) / 2;
world.add(trunkCore, trunkHalo);

// 1px line so the beam never disappears at distance
const trunkLineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, TRUNK_TOP - 3, 0), new THREE.Vector3(0, 0, 0)]);
const trunkLine = new THREE.Line(trunkLineGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
world.add(trunkLine);

// head of the pulse
const head = new THREE.Group();
const headCore = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
const headGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
headGlow.scale.setScalar(4.2);
const headAura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false }));
headAura.scale.setScalar(9);
head.add(headCore, headGlow, headAura);
world.add(head);

// "now" slice — a faint horizontal ring at the head
const sliceRing = new THREE.Mesh(
  new THREE.RingGeometry(0.996, 1, 160),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
);
sliceRing.rotation.x = -Math.PI / 2;
world.add(sliceRing);

/* =========================================================
   Branches & nodes
   ========================================================= */
const branchVS = /* glsl */`
  varying vec2 vUv;
  void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const branchFS = /* glsl */`
  uniform float uProg; uniform float uTime; uniform vec3 uColor; uniform float uAlpha;
  varying vec2 vUv;
  void main(){
    if (vUv.x > uProg) discard;
    float tip = exp(-(uProg - vUv.x) * 16.0) * step(uProg, 0.995);
    float pulse = exp(-fract(vUv.x * 1.4 - uTime * 0.32) * 9.0) * 0.7;
    float base = 0.32 + 0.3 * vUv.x;
    vec3 c = uColor * (base + pulse) + vec3(1.0) * tip * 1.8;
    gl_FragColor = vec4(c * uAlpha, 1.0);
  }`;

const SEGS = 90;
const nodeGeo = new THREE.SphereGeometry(1, 20, 14);

EVENTS.forEach((e) => {
  const color = new THREE.Color(e.catObj.color);
  e.prog = 0;
  e.alpha = 1;
  e.passed = false;
  e.flash = 0;

  if (!e.trunk) {
    const S = e.start, E = e.pos;
    const c1 = new THREE.Vector3(lerp(S.x, E.x, 0.62), S.y - (S.y - E.y) * 0.04, lerp(S.z, E.z, 0.62));
    const c2 = new THREE.Vector3(E.x, lerp(S.y, E.y, 0.5), E.z);
    const curve = new THREE.CubicBezierCurve3(S, c1, c2, E);
    e.mat = new THREE.ShaderMaterial({
      uniforms: { uProg: { value: 0 }, uTime: shared.uTime, uColor: { value: color }, uAlpha: { value: 1 } },
      vertexShader: branchVS, fragmentShader: branchFS,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    e.tube = new THREE.Mesh(new THREE.TubeGeometry(curve, SEGS, e.major ? 0.05 : 0.036, 6, false), e.mat);
    e.tube.frustumCulled = false;
    const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(SEGS));
    lineGeo.setDrawRange(0, 0);
    e.line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
    e.line.frustumCulled = false;
    world.add(e.tube, e.line);
  }

  const size = e.trunk ? 0.24 : e.major ? 0.19 : 0.13;
  e.size = size;
  e.node = new THREE.Mesh(nodeGeo, new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  e.node.position.copy(e.pos);
  e.node.scale.setScalar(0.0001);
  e.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  e.halo.position.copy(e.pos);
  e.halo.scale.setScalar(size * 14);
  world.add(e.node, e.halo);
});

/* =========================================================
   Decade ticks on the beam
   ========================================================= */
const decades = [];
const tickGeo = new THREE.RingGeometry(0.3, 0.33, 48);
for (let d = 1950; d <= 2020; d += 10) {
  const m = new THREE.Mesh(tickGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = yOf(d);
  world.add(m);
  decades.push({ year: d, y: m.position.y, mesh: m, pos: new THREE.Vector3(0, m.position.y, 0) });
}

/* =========================================================
   Pulse rings (spawned when the beam passes an event)
   ========================================================= */
const ringGeo = new THREE.RingGeometry(0.97, 1, 128);
const rings = Array.from({ length: 10 }, () => {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.visible = false;
  world.add(m);
  return { mesh: m, age: 99, life: 1.6, size: 5 };
});
let ringCursor = 0;
function spawnRing(y, color, big) {
  const r = rings[ringCursor++ % rings.length];
  r.mesh.position.set(0, y, 0);
  r.mesh.material.color.set(color);
  r.age = 0;
  r.life = big ? 2.4 : 1.6;
  r.size = big ? 14 : 6;
  r.mesh.visible = true;
}

/* =========================================================
   Dust
   ========================================================= */
{
  const N = 2400;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const r = 6 + Math.pow(Math.random(), 0.55) * 140;
    const a = Math.random() * Math.PI * 2;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = 30 - Math.random() * (Math.abs(Y_END) + 80);
    pos[i * 3 + 2] = Math.sin(a) * r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dust = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex, size: 0.55, color: 0xffffff, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }));
  world.add(dust);
}

/* =========================================================
   DOM: labels, layers, rail, card
   ========================================================= */
const labelsEl = document.getElementById('labels');
EVENTS.forEach((e) => {
  const el = document.createElement('div');
  el.className = 'label';
  el.style.color = e.catObj.color;
  el.innerHTML = `<div class="li"><span class="ly">${e.date.split('.')[0]}</span><span class="lt">${e.title}</span></div>`;
  labelsEl.appendChild(el);
  e.el = el;
});
decades.forEach((d) => {
  const el = document.createElement('div');
  el.className = 'label decade';
  el.innerHTML = `<div class="li"><span class="ly">${d.year}</span></div>`;
  labelsEl.appendChild(el);
  d.el = el;
});

const layersEl = document.getElementById('layers');
CATEGORIES.forEach((c) => {
  const b = document.createElement('button');
  b.className = 'layer';
  b.type = 'button';
   b.title = '点击进入支线，再次点击返回主线';
  b.style.setProperty('--c', c.color);
  b.innerHTML = `<span class="e">${c.en}</span><span class="n">${c.name}</span><span class="c">${c.count}</span><i></i>`;
  b.addEventListener('click', () => {
    const activeCount = CATEGORIES.filter((x) => x.active).length;
    // Click a layer to isolate it; click it again to restore all.
    if (c.active && activeCount === 1) CATEGORIES.forEach((x) => { x.active = true; });
    else CATEGORIES.forEach((x) => { x.active = x === c; });
    layersEl.querySelectorAll('.layer').forEach((btn, i) => btn.classList.toggle('off', !CATEGORIES[i].active));
  });
  layersEl.appendChild(b);
});

const rail = document.getElementById('rail');
const railFill = rail.querySelector('.fill');
const railHead = rail.querySelector('.head');
const railMarks = rail.querySelector('.marks');
EVENTS.forEach((e) => {
  const t = document.createElement('div');
  t.className = 'tick' + (e.major ? ' major' : '');
  t.style.top = `${e.s * 100}%`;
  railMarks.appendChild(t);
  e.tick = t;
});
[1950, 1970, 1990, 2010, 2020].forEach((yr) => {
  const d = document.createElement('div');
  d.className = 'dec';
  d.textContent = yr;
  d.style.top = `${(yOf(yr) / Y_END) * 100}%`;
  railMarks.appendChild(d);
});

const yearY = document.querySelector('#year .y');
const yearM = document.querySelector('#year .m');
const card = document.getElementById('card');
const cardDot = card.querySelector('.dot');
const cardCat = card.querySelector('.cat');
const cardDate = card.querySelector('.date');
const cardTitle = card.querySelector('.title');
const cardDesc = card.querySelector('.desc');
const cardLine = card.querySelector('.lineage');
const intro = document.getElementById('intro');
const outro = document.getElementById('outro');
const hudEls = [document.querySelector('#year .year-v'), document.querySelector('.brand'), layersEl, card, ...document.querySelectorAll('#outro > *')];

let cardEvent = null;
let cardTimer = 0;
function showCard(e, pinned = false) {
  card.classList.toggle('pinned', pinned);
  if (e === cardEvent) { card.classList.toggle('show', !!e); return; }
  cardEvent = e;
  card.classList.remove('show');
  clearTimeout(cardTimer);
  if (!e) return;
  cardTimer = setTimeout(() => {
    card.style.setProperty('--c', e.catObj.color);
    cardCat.textContent = `${e.catObj.name} ${e.catObj.en}`;
    cardDate.textContent = e.date;
    cardTitle.textContent = e.title;
    cardDesc.textContent = e.desc;
    const parts = [];
    const p = e.parent ? byId[e.parent] : null;
    if (p) parts.push(`<div><b>FROM ↑</b>${p.title}</div>`);
    else if (!e.trunk) parts.push(`<div><b>FROM ↑</b>主干 · 脉冲</div>`);
    if (e.children.length) parts.push(`<div><b>INTO ↓</b>${e.children.map((c) => c.title).join(' · ')}</div>`);
    cardLine.innerHTML = parts.join('');
    card.classList.add('show');
  }, 220);
}

/* =========================================================
   Input
   ========================================================= */
let pTarget = 0;
function readScroll() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  pTarget = max > 0 ? clamp(window.scrollY / max, 0, 1) : 0;
}
window.addEventListener('scroll', readScroll, { passive: true });

function scrollToS(s) {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const p = P0 + clamp(s, 0, 1) * (P1 - P0);
  window.scrollTo({ top: p * max, behavior: 'smooth' });
}
function scrollToEvent(e) { scrollToS(e.s + 0.0025); }

rail.addEventListener('click', (ev) => {
  const r = rail.getBoundingClientRect();
  scrollToS((ev.clientY - r.top) / r.height);
});

const restartBtn = document.getElementById('restart');
restartBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

let currentEvent = null;
window.addEventListener('keydown', (ev) => {
  if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(ev.key)) return;
  ev.preventDefault();
  const idx = currentEvent ? EVENTS.indexOf(currentEvent) : -1;
  const next = ev.key === 'ArrowDown' || ev.key === 'ArrowRight';
  if (next) {
    if (idx < EVENTS.length - 1) scrollToEvent(EVENTS[idx + 1]);
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  } else if (idx > 0) scrollToEvent(EVENTS[idx - 1]);
  else window.scrollTo({ top: 0, behavior: 'smooth' });
});

const mouse = { x: -9999, y: -9999, nx: 0, ny: 0, sx: 0, sy: 0, onCanvas: false };
window.addEventListener('pointermove', (ev) => {
  mouse.x = ev.clientX; mouse.y = ev.clientY;
  mouse.nx = (ev.clientX / window.innerWidth) * 2 - 1;
  mouse.ny = (ev.clientY / window.innerHeight) * 2 - 1;
  mouse.onCanvas = ev.target === canvas;
});
let hovered = null;
let pinnedEvent = null;
canvas.addEventListener('click', () => {
  if (hovered) { pinnedEvent = hovered; showCard(hovered, true); }
  else if (pinnedEvent) { pinnedEvent = null; showCard(phase === 'overview' ? null : currentEvent); }
});

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloom.setSize(w, h);
  readScroll();
});

/* =========================================================
   Loop
   ========================================================= */
const clock = new THREE.Clock();
let time = 0;
let p = 0;
let lastHeadY = 0;
let spreadS = 4;
let ovSpin = 0;
let phase = 'intro';
const focusS = new THREE.Vector3();
let branchMix = 0;
const travelPos = new THREE.Vector3(), travelTarget = new THREE.Vector3();
const ovPos = new THREE.Vector3(), ovTarget = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const tmp = new THREE.Vector3();
const right = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

readScroll();
p = pTarget;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;
  p += (pTarget - p) * damp(3.4, dt);

  const s = clamp((p - P0) / (P1 - P0), 0, 1);
  const headY = lerp(0, Y_END, s);
  const ov = easeInOut(clamp((p - PO) / 0.075, 0, 1));
  const forward = headY < lastHeadY - 1e-4;
  lastHeadY = headY;

  shared.uTime.value = time;
  shared.uHead.value = headY;

  // phase
  const newPhase = p < P0 * 0.6 ? 'intro' : ov > 0.35 ? 'overview' : 'travel';
  if (newPhase !== phase) {
    phase = newPhase;
    document.body.dataset.phase = phase;
    if (phase === 'overview' && !pinnedEvent) showCard(null);
  }

  // head
  head.position.set(0, headY, 0);
  const breath = 1 + Math.sin(time * 2.4) * 0.08;
  headGlow.scale.setScalar(4.2 * breath);
  head.visible = s < 0.999 || ov < 0.99;
  const tl = trunkLineGeo.attributes.position;
  tl.setY(1, headY); tl.needsUpdate = true;
  trunkLineGeo.computeBoundingSphere();

  // events
  let current = null;
  let spread = 4;
  for (const e of EVENTS) {
    const passed = e.y >= headY - 1e-3;
    if (passed && !e.passed && forward && ov < 0.5 && (e.trunk || e.catObj.active)) {
      spawnRing(e.y, e.catObj.color, e.trunk || e.major);
      e.flash = 1;
    }
    e.passed = passed;
    e.prog = approach(e.prog, passed ? 1 : 0, dt * (passed ? 0.85 : 2.6));
    e.alpha += ((e.trunk || e.catObj.active ? 1 : 0) - e.alpha) * damp(5, dt);
    e.flash = Math.max(0, e.flash - dt * 0.9);
    const g = e.trunk ? smooth(0, 0.4, e.prog) : easeOut(e.prog);
    e.g = g;

    if (e.mat) {
      e.mat.uniforms.uProg.value = g;
      e.mat.uniforms.uAlpha.value = e.alpha;
      e.line.geometry.setDrawRange(0, Math.floor(g * (SEGS + 1)));
      e.line.material.opacity = 0.3 * e.alpha;
    }
    const k = e.trunk ? g : smooth(0.8, 1, g);
    const isHover = e === hovered || e === pinnedEvent;
    const sc = e.size * k * (1 + e.flash * 0.9 + (isHover ? 0.6 : 0));
    e.node.scale.setScalar(Math.max(sc, 0.0001));
    e.node.material.opacity = e.alpha;
    e.halo.material.opacity = k * e.alpha * (0.5 + e.flash * 0.5 + (isHover ? 0.4 : 0));
    e.halo.scale.setScalar(e.size * 14 * (1 + e.flash * 1.4));

    if (passed) {
      if (e.trunk || e.catObj.active) current = e;
      if (e.y <= headY + 16 && e.alpha > 0.5) spread = Math.max(spread, e.radius);
    }
  }

  if (current !== currentEvent) {
    currentEvent = current;
    pinnedEvent = null;
    if (phase !== 'overview') showCard(current);
  }
  if (phase === 'travel' && !pinnedEvent && cardEvent !== currentEvent) showCard(currentEvent);

  // decade ticks
  for (const d of decades) d.mesh.visible = d.y >= headY - 1e-3;

  // rings
  for (const r of rings) {
    if (!r.mesh.visible) continue;
    r.age += dt;
    const t = r.age / r.life;
    if (t >= 1) { r.mesh.visible = false; continue; }
    r.mesh.scale.setScalar(0.4 + easeOut(t) * r.size);
    r.mesh.material.opacity = Math.pow(1 - t, 2) * 0.85;
  }

  // camera
  spreadS += (spread - spreadS) * damp(1.1, dt);
  const active = CATEGORIES.filter(c => c.active);
   const branch = active.length === 1 ? active[0] : null;
   const points = branch ? EVENTS.filter(e => !e.trunk && e.catObj === branch) : [];
   const before = points.filter(e => e.y >= headY).at(-1), after = points.find(e => e.y < headY);
   if (before && after) tmp.copy(before.pos).lerp(after.pos, clamp((before.y - headY) / Math.max(0.001, before.y - after.y), 0, 1));
   else if (before) tmp.copy(before.pos);
   else if (after) tmp.copy(after.start).lerp(after.pos, clamp((after.start.y - headY) / Math.max(0.001, after.start.y - after.y), 0, 1));
   else if (current && !current.trunk && !branch) tmp.copy(current.pos);
   else tmp.set(0, headY, 0);
  focusS.lerp(tmp, damp(1.4, dt));

  const introK = 1 - smooth(0, P0 * 1.4, p);
  const sy = lerp(1, 0.5, ov);
  world.scale.y = sy;
  world.updateMatrixWorld();
  const theta = 0.9 + s * Math.PI * 2.3 + time * 0.012;
  branchMix += ((branch ? 1 : 0) - branchMix) * damp(1.4, dt);
   const R = lerp(13 + spreadS * 1.3, 7.5, branchMix) + introK * 16;
   travelPos.set(Math.cos(theta) * R + focusS.x * branchMix, headY * sy + 3.2 + R * 0.26 - introK * 6, Math.sin(theta) * R + focusS.z * branchMix);
   travelTarget.set(focusS.x * lerp(0.42, 1, branchMix), headY * sy + 1.4 - introK * 7.5, focusS.z * lerp(0.42, 1, branchMix));

  ovSpin += dt * 0.045 * ov;
  const thO = theta + ovSpin;
  const D = 150 * Math.max(1, 1.3 / camera.aspect);
  const midY = (Y_END * 0.5 + 3) * sy;
  ovPos.set(Math.cos(thO) * D, midY + D * 0.2, Math.sin(thO) * D);
  ovTarget.set(0, midY, 0);

  camera.position.lerpVectors(travelPos, ovPos, ov);
  camTarget.lerpVectors(travelTarget, ovTarget, ov);

  mouse.sx += (mouse.nx - mouse.sx) * damp(2, dt);
  mouse.sy += (mouse.ny - mouse.sy) * damp(2, dt);
  right.subVectors(camTarget, camera.position).cross(up).normalize();
  const par = 1.4 + ov * 10;
  camera.position.addScaledVector(right, mouse.sx * par).addScaledVector(up, -mouse.sy * par * 0.6);
  camera.lookAt(camTarget);
  // shift the scene right so the left-hand text never sits on the beam
  const Wv = window.innerWidth, Hv = window.innerHeight;
  const shift = Wv > 760 ? lerp(0.07, 0.1, ov) * (1 - introK) : 0;
  camera.setViewOffset(Wv, Hv, -Wv * shift, 0, Wv, Hv);

  sliceRing.position.set(0, headY, 0);
  sliceRing.scale.setScalar(spreadS + 5);
  sliceRing.material.opacity = 0.09 * (1 - ov) * smooth(0, 0.02, s);

  bloom.strength = lerp(1.15, 0.95, ov) - introK * 0.4;

  // labels
  camera.updateMatrixWorld();
  const W = window.innerWidth, H = window.innerHeight;
  let best = null, bestD = 22 * 22;
  const placed = [];
  if (W > 760) {
    for (const el of hudEls) {
      if (getComputedStyle(el).opacity < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width) placed.push({ x0: r.left - 12, x1: r.right + 12, y0: r.top - 8, y1: r.bottom + 8 });
    }
  }
  for (const e of EVENTS) {
    let o = e.alpha * smooth(0.7, 1, e.g);
    const wp = tmp.copy(e.pos).applyMatrix4(world.matrixWorld);
    const dist = camera.position.distanceTo(wp);
    o *= clamp(1.15 - (dist - 30) / 75, 0.14, 1);
    o = lerp(o, e.major ? e.alpha * smooth(0.7, 1, e.g) * 0.85 : 0, ov);
    if (e === currentEvent && phase === 'travel') o = Math.max(o, e.alpha);
    if (e === hovered || e === pinnedEvent) o = Math.max(o, 1);
    wp.project(camera);
    const x = (tmp.x * 0.5 + 0.5) * W, y = (-tmp.y * 0.5 + 0.5) * H;
    // keep labels clear of the screen edges and the header / layer UI
    if (!(e === hovered || e === pinnedEvent)) {
      o *= smooth(W - 50, W - 250, x) * smooth(40, 100, y) * smooth(H - 20, H - 70, y);
    }
    const vis = o > 0.01 && tmp.z < 1;
    e.sx = x; e.sy = y; e.o = vis ? o : 0;
    e.prio = (e === hovered || e === pinnedEvent ? 4 : 0) + (e === currentEvent ? 3 : 0) + (e.major ? 1 : 0) + e.t / 4000 + o;
    e.el.classList.toggle('is-current', e === currentEvent && phase === 'travel');
    e.el.classList.toggle('is-hover', e === hovered || e === pinnedEvent);

    if (mouse.onCanvas && e.g > 0.9 && e.alpha > 0.5 && tmp.z < 1) {
      const dx = x - mouse.x, dy = y - mouse.y, d2 = dx * dx + dy * dy;
      if (d2 < bestD) { bestD = d2; best = e; }
    }
  }
  // greedy de-overlap: higher-priority labels win, others fade out
  const order = EVENTS.filter((e) => e.o > 0.01).sort((a, b) => b.prio - a.prio);
  for (const e of EVENTS) e.free = e.o > 0.01 ? 1 : 0;
  for (const e of order) {
    if (!e.w) e.w = e.el.firstChild.offsetWidth || 120;
    const big = e === currentEvent || e === hovered || e === pinnedEvent;
    const box = { x0: e.sx + 6, x1: e.sx + 14 + e.w * (big ? 1.35 : 1), y0: e.sy - (big ? 12 : 10), y1: e.sy + (big ? 12 : 10) };
    const hit = !(e === hovered || e === pinnedEvent) && placed.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0);
    if (hit) e.free = 0; else placed.push(box);
  }
  for (const e of EVENTS) {
    e.vis = (e.vis ?? 0) + (e.free - (e.vis ?? 0)) * damp(8, dt);
    const o = e.o * e.vis;
    if (o > 0.01) {
      e.el.style.transform = `translate3d(${e.sx.toFixed(1)}px, ${e.sy.toFixed(1)}px, 0)`;
      e.el.style.opacity = o.toFixed(3);
    } else if (e.el.style.opacity !== '0') e.el.style.opacity = '0';
  }
  if (best !== hovered) {
    hovered = best;
    canvas.style.cursor = hovered ? 'pointer' : 'default';
  }

  for (const d of decades) {
    tmp.copy(d.pos).applyMatrix4(world.matrixWorld);
    const o = d.mesh.visible ? (1 - ov) * clamp(1.2 - camera.position.distanceTo(tmp) / 60, 0, 1) : 0;
    tmp.project(camera);
    if (o > 0.01 && tmp.z < 1) {
      d.el.style.transform = `translate3d(${((tmp.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-tmp.y * 0.5 + 0.5) * H).toFixed(1)}px, 0)`;
      d.el.style.opacity = o.toFixed(3);
    } else d.el.style.opacity = '0';
  }

  // HUD
  const yr = clamp(yearAt(-headY), 1943, END_T);
  const yi = Math.floor(yr);
  const mi = clamp(Math.floor((yr - yi) * 12) + 1, 1, 12);
  yearY.textContent = yi;
  yearM.textContent = '.' + String(mi).padStart(2, '0');
  railFill.style.height = `${s * 100}%`;
  railHead.style.top = `${s * 100}%`;
  for (const e of EVENTS) e.tick.classList.toggle('passed', e.passed);

  intro.style.opacity = (1 - smooth(0, P0 * 0.8, p)).toFixed(3);
  intro.style.transform = `translateY(${(-smooth(0, P0, p) * 40).toFixed(1)}px)`;
  outro.style.opacity = smooth(0.935, 0.975, p).toFixed(3);
  restartBtn.style.pointerEvents = p > 0.95 ? 'auto' : 'none';

  composer.render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(() => {
  frame();
  setTimeout(() => document.body.classList.add('ready'), 300);
});

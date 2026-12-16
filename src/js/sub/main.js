// Sala 1 · Submarino (prototipo). Sin detector de mano: se juega con la pantalla.
//  - Toca un bote → cae, se rompe y suelta su corcho.
//  - Arrastra el corcho hasta el agujero de su forma; al acercarlo se engancha.
//    Gira el dedo en círculo (o gira con dos dedos) hasta que encaje.
//  - Gira la manivela (dedo en círculo) para abrir el agua.
//  - Cada agujero abierto deja escapar el agua: el nivel no pasa de él, y lo que flota se va hacia allí.
//  - Cuando el agua toca los cables, salta la luz, se abre la trampilla y caes.
import * as THREE from 'three';
import { PS1Renderer } from '../ps1.js';
import { Sfx, vibrate, vibratePattern } from '../audio.js';
import { GyroLook, Joystick, PlayerMotion } from '../controls.js';
import { buildRoom, surfaceQuat, HALF, HEIGHT, CABLE_Y, TRAP, SHELF, R, CORK_T, SYM } from './room.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');

// ---------- Render ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
const post = new PS1Renderer(renderer);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const FOG_AIR = new THREE.Color(0x000000), FOG_WATER = new THREE.Color(0x0b3a3a);
scene.fog = new THREE.Fog(0x000000, 2, 10);
const camera = new THREE.PerspectiveCamera(62, 1, 0.03, 30);
scene.add(camera);
const ambient = new THREE.AmbientLight(0x60707a, 0.55);
scene.add(ambient);
const flashlight = new THREE.SpotLight(0xfff0d0, 3.5, 8, 0.55, 0.6, 1.6);
flashlight.position.set(0.08, -0.06, 0);
flashlight.target.position.set(0.02, -0.05, -1);
camera.add(flashlight, flashlight.target);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  post.resize(w, h);
  camera.aspect = w / h;
  camera.fov = camera.aspect < 1 ? 82 : 62;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const room = buildRoom(scene);
const bodies = [...room.corks, ...room.extras];

// ---------- Agua ----------
const WATER_SEG = 14;
const waterGeo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, WATER_SEG, WATER_SEG).rotateX(-Math.PI / 2);
const waterMat = new THREE.MeshLambertMaterial({ color: 0x2f6b66, emissive: 0x06201f, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
const water = new THREE.Mesh(waterGeo, waterMat);
water.visible = false;
water.renderOrder = 2;
scene.add(water);
const W = { level: 0, cap: HEIGHT, flow: 0 };
function waterCap() {
  let cap = HEIGHT;
  for (const h of room.holes) if (!h.plugged) cap = Math.min(cap, h.y - R * 0.55);
  return cap;
}
function waveAt(x, z, t) {
  return Math.sin(x * 3.1 + t * 1.6) * 0.008 + Math.sin(z * 2.7 - t * 1.2) * 0.007 + Math.sin((x + z) * 5 + t * 2.3) * 0.004 * (0.3 + W.flow);
}

// chorro que sale del tubo y remolinos en los agujeros abiertos
const dropMat = new THREE.MeshBasicMaterial({ color: 0x9ccfc8, transparent: true, opacity: 0.7 });
const drops = [];
for (let i = 0; i < 26; i++) {
  const d = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.03), dropMat);
  d.visible = false; scene.add(d);
  drops.push({ mesh: d, vel: new THREE.Vector3(), live: false });
}
const swirlMat = new THREE.MeshBasicMaterial({ color: 0xd8efe8, transparent: true, opacity: 0.8 });
const swirls = [];
for (let i = 0; i < 24; i++) {
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.006, 0.02), swirlMat);
  s.visible = false; scene.add(s);
  swirls.push({ mesh: s, a: Math.random() * 6.28, r: 0.1 + Math.random() * 0.3, hole: null });
}

// ---------- Sonido ----------
const sfx = new Sfx();
let waterSnd = null;
function initWaterSound() {
  const c = sfx.ctx;
  if (!c || waterSnd) return;
  const mk = (freq, q) => {
    const s = c.createBufferSource(); s.buffer = sfx.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = 0;
    s.connect(f).connect(g).connect(sfx.master); s.start(0, Math.random());
    return { g, f };
  };
  waterSnd = { pour: mk(1100, 0.6), gurgle: mk(380, 3) };
}
function setGain(node, v) { if (sfx.ctx) node.gain.setTargetAtTime(v, sfx.t, 0.1); }

// ---------- Controles ----------
const look = { x: 0, y: 0 };
const pointers = new Map();
let held = null;        // corcho que estás arrastrando
let heldPointer = null;
let snapHole = null;    // agujero en el que está enganchado el corcho
let dialRef = null;     // ángulo anterior del dedo alrededor del centro (corcho o manivela)
let twist = null;       // giro con dos dedos
let valvePointer = null;
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
const FINGER_UP = 55; // el corcho se dibuja un poco por encima del dedo para que no lo tape

function setRay(x, y) {
  ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function toScreen(v) {
  tmpV2.copy(v).project(camera);
  return { x: (tmpV2.x * 0.5 + 0.5) * window.innerWidth, y: (-tmpV2.y * 0.5 + 0.5) * window.innerHeight, front: tmpV2.z < 1 };
}
function wrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

// Qué hay bajo el dedo: bote, corcho, manivela
function pickInteractive(x, y) {
  setRay(x, y);
  const targets = [];
  for (const j of room.jars) if (j.state === 'shelf') targets.push(j.hit);
  for (const c of room.corks) if (c.state === 'free' || c.state === 'float' || c.state === 'rest') targets.push(c.mesh);
  targets.push(room.valve.hit);
  const hits = ray.intersectObjects(targets, false);
  // corchos: un poco más fáciles de coger (son pequeños)
  if (!hits.length) {
    let best = null, bd = 48;
    for (const c of room.corks) {
      if (!['free', 'float', 'rest'].includes(c.state)) continue;
      const s = toScreen(c.pos);
      if (!s.front || c.pos.distanceTo(camera.position) > 3.2) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) { bd = d; best = c; }
    }
    return best ? { cork: best } : null;
  }
  const h = hits[0];
  if (h.distance > 3.2) return null;
  if (h.object.userData.jar) return { jar: h.object.userData.jar };
  if (h.object.userData.body) return { cork: h.object.userData.body };
  if (h.object === room.valve.hit) return { valve: true };
  return null;
}

// Superficie bajo el dedo para colocar el corcho (paredes, suelo, estante o agua)
function surfaceUnder(x, y) {
  setRay(x, y);
  const hits = ray.intersectObjects(room.surfaces, false);
  let best = null;
  if (hits.length) {
    const h = hits[0];
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    best = { p: h.point.clone(), n, d: h.distance, water: false };
  }
  if (W.level > 0.03 && camera.position.y > W.level && ray.ray.direction.y < -0.01) {
    const t = (W.level - ray.ray.origin.y) / ray.ray.direction.y;
    if (t > 0 && (!best || t < best.d)) {
      best = { p: ray.ray.origin.clone().addScaledVector(ray.ray.direction, t), n: new THREE.Vector3(0, 1, 0), d: t, water: true };
    }
  }
  if (best && best.d > 3.0) {
    // demasiado lejos: el corcho se queda a 3 m, en el aire, mirando hacia ti
    best = { p: ray.ray.origin.clone().addScaledVector(ray.ray.direction, 3.0), n: ray.ray.direction.clone().negate(), d: 3, air: true };
  }
  return best;
}

function onDown(e) {
  if (!running || ending) return;
  sfx.init(); initWaterSound();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), mode: 'look' });
  const p = pointers.get(e.pointerId);
  if (held) {
    // segundo dedo mientras arrastras: girar con dos dedos
    if (heldPointer !== null && pointers.has(heldPointer)) {
      const a = pointers.get(heldPointer);
      twist = { id: e.pointerId, ang: Math.atan2(p.y - a.y, p.x - a.x) };
      p.mode = 'twist';
    }
    e.stopImmediatePropagation();
    return;
  }
  const hit = pickInteractive(e.clientX, e.clientY);
  if (!hit) return; // mirar: lo gestiona GyroLook
  e.stopImmediatePropagation();
  if (hit.jar) { p.mode = 'jar'; p.jar = hit.jar; }
  else if (hit.cork) { p.mode = 'cork'; grabCork(hit.cork, e.pointerId); }
  else if (hit.valve) { p.mode = 'valve'; valvePointer = e.pointerId; dialRef = null; }
}

function onMove(e) {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  if (p.mode === 'twist' && held && twist && pointers.has(heldPointer)) {
    const a = pointers.get(heldPointer);
    const ang = Math.atan2(p.y - a.y, p.x - a.x);
    rotateHeld(-wrap(ang - twist.ang));
    twist.ang = ang;
  }
  if (p.mode !== 'look') e.stopImmediatePropagation();
}

function onUp(e) {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (!p) return;
  if (p.mode === 'jar' && p.jar && p.jar.state === 'shelf') knockJar(p.jar, p.x - p.sx);
  if (e.pointerId === heldPointer) releaseCork();
  if (p.mode === 'twist') twist = null;
  if (e.pointerId === valvePointer) { valvePointer = null; dialRef = null; sfx.setCreak(0); }
}
canvas.addEventListener('pointerdown', onDown, { capture: true });
canvas.addEventListener('pointermove', onMove, { capture: true });
canvas.addEventListener('pointerup', onUp, { capture: true });
canvas.addEventListener('pointercancel', onUp, { capture: true });

const gyro = new GyroLook(canvas);
const joystick = new Joystick($('joy'), $('joyKnob'));
const motion = new PlayerMotion();
motion.maxSpeed = 1.1;
const player = new THREE.Vector3(0, 0, 0);
const EYE = 1.6;

// ---------- Botes ----------
function knockJar(j, dx) {
  j.state = 'falling';
  // hacia la sala (+z), con un poco de lado según hacia dónde deslizaste
  j.vel.set(THREE.MathUtils.clamp(dx / 300, -0.5, 0.5) + (Math.random() - 0.5) * 0.15, 0.5, 1.0);
  j.spin.set(3.5 + Math.random() * 2, 0, (Math.random() - 0.5) * 2);
  sfx.play('click');
  vibrate(15);
}

const shardMat = new THREE.MeshLambertMaterial({ color: 0xbfe6de, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
const shards = [];
function shatter(j) {
  const at = j.group.position.clone();
  j.group.visible = false;
  j.state = 'broken';
  sfx.play('glass');
  vibratePattern([30, 40, 20]);
  for (let i = 0; i < 14; i++) {
    const g = new THREE.BufferGeometry();
    const s = 0.025 + Math.random() * 0.04;
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, s, 0, Math.random() * s, Math.random() * s * 0.6, 0, s], 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, shardMat);
    m.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 0.15, 0.04, (Math.random() - 0.5) * 0.15));
    scene.add(m);
    const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 1.4;
    shards.push({ mesh: m, vel: new THREE.Vector3(Math.cos(a) * sp, 0.8 + Math.random() * 1.5, Math.sin(a) * sp), spin: new THREE.Vector3(Math.random() * 9, Math.random() * 9, Math.random() * 9), rest: false });
  }
  const c = j.cork;
  c.state = 'free';
  c.pos.copy(at).add(new THREE.Vector3(0, 0.08, 0));
  c.vel.set((Math.random() - 0.5) * 0.8, 1.6, 0.3 + Math.random() * 0.4);
  c.spin = 8;
}

function updateJars(dt) {
  for (const j of room.jars) {
    if (j.state === 'falling') {
      j.vel.y -= 9.8 * dt;
      // en el agua cae más despacio
      if (j.group.position.y < W.level) j.vel.multiplyScalar(Math.exp(-dt * 3));
      j.group.position.addScaledVector(j.vel, dt);
      j.group.rotation.x += j.spin.x * dt;
      j.group.rotation.z += j.spin.z * dt;
      if (j.group.position.y <= 0.05) { j.group.position.y = 0.05; shatter(j); }
    }
    if (j.cork && j.cork.state === 'onjar') {
      const c = j.cork;
      tmpV.set(0, 0.2 + CORK_T / 2, 0).applyQuaternion(j.group.quaternion);
      c.pos.copy(j.group.position).add(tmpV);
      c.mesh.position.copy(c.pos);
      surfaceQuat(tmpV.set(0, 1, 0), c.angle, c.mesh.quaternion);
      c.mesh.quaternion.premultiply(j.group.quaternion);
    }
  }
  for (const s of shards) {
    if (s.rest) continue;
    s.vel.y -= 9.8 * dt;
    if (s.mesh.position.y < W.level) s.vel.multiplyScalar(Math.exp(-dt * 5));
    s.mesh.position.addScaledVector(s.vel, dt);
    s.mesh.rotation.x += s.spin.x * dt; s.mesh.rotation.y += s.spin.y * dt; s.mesh.rotation.z += s.spin.z * dt;
    for (const k of ['x', 'z']) {
      if (Math.abs(s.mesh.position[k]) > HALF - 0.03) { s.mesh.position[k] = Math.sign(s.mesh.position[k]) * (HALF - 0.03); s.vel[k] *= -0.4; }
    }
    const overPit = Math.abs(s.mesh.position.x) < TRAP && Math.abs(s.mesh.position.z) < TRAP && trapOpen > 0.1;
    if (s.mesh.position.y <= 0.004 && !overPit) {
      s.mesh.position.y = 0.004;
      if (Math.abs(s.vel.y) > 0.6) { s.vel.y *= -0.3; s.vel.x *= 0.5; s.vel.z *= 0.5; }
      else { s.rest = true; s.mesh.rotation.set(-Math.PI / 2 * (Math.random() < 0.5 ? 1 : -1), 0, Math.random() * 6); }
    }
  }
}

// ---------- Corchos: coger, arrastrar, girar, encajar ----------
function grabCork(c, pid) {
  held = c; heldPointer = pid; snapHole = null; dialRef = null;
  c.state = 'held';
  c.vel.set(0, 0, 0);
  sfx.play('grab');
  vibrate(12);
  hintOnce('rot', 'Acércalo a su agujero y gira el dedo en círculo');
}

function releaseCork() {
  const c = held;
  held = null; heldPointer = null; twist = null;
  if (!c || c.state !== 'held') { snapHole = null; return; }
  c.state = 'free';
  c.vel.set(0, 0, 0);
  if (c.surface === 'floor') { c.state = 'rest'; }
  snapHole = null; dialRef = null;
}

function rotateHeld(d) {
  if (!held) return;
  held.angle += d;
  if (snapHole) tryPlug();
}

function fitError(c, h) {
  const per = (Math.PI * 2) / SYM[h.kind];
  let d = ((c.angle - h.angle) % per + per) % per;
  return Math.min(d, per - d);
}

function tryPlug() {
  const c = held, h = snapHole;
  if (!c || !h || h.kind !== c.shape) return;
  if (fitError(c, h) > 0.16) return;
  // ¡encaja!
  const per = (Math.PI * 2) / SYM[h.kind];
  c.angle = h.angle + Math.round((c.angle - h.angle) / per) * per;
  c.state = 'plugged';
  c.plugT = 0;
  h.plugged = true; h.cork = c;
  held = null; heldPointer = null; snapHole = null; twist = null;
  sfx.play('clack');
  sfx.play('key');
  vibratePattern([40, 30, 25]);
  const left = room.holes.filter((x) => !x.plugged).length;
  msg(left ? `Tapado. Quedan ${left}.` : 'Todos los agujeros tapados.', 1.8);
}

let lastFingerSurface = null;
function updateHeld(dt) {
  const c = held;
  if (!c || !pointers.has(heldPointer)) return;
  const f = pointers.get(heldPointer);

  if (snapHole) {
    // enganchado: el corcho se queda en la boca del agujero y el dedo hace de llave
    const h = snapHole;
    c.pos.copy(h.pos).addScaledVector(h.n, CORK_T / 2 + 0.012);
    const s = toScreen(h.pos);
    const vx = f.x - s.x, vy = f.y - s.y;
    const dist = Math.hypot(vx, vy);
    if (dist > 200) { snapHole = null; dialRef = null; }
    else if (dist > 16 && !twist) {
      const ang = Math.atan2(vy, vx);
      if (dialRef !== null) rotateHeld(-wrap(ang - dialRef));
      dialRef = ang;
    }
    if (held) {
      surfaceQuat(h.n, c.angle, c.mesh.quaternion);
      // pequeña ayuda visual: tiembla cuando está casi alineado
      const err = fitError(c, h);
      c.mesh.position.copy(c.pos);
      if (err < 0.4) c.mesh.position.addScaledVector(h.n, Math.sin(performance.now() * 0.05) * 0.002);
    }
    return;
  }

  const s = surfaceUnder(f.x, f.y - FINGER_UP);
  if (!s) return;
  lastFingerSurface = s;
  c.surface = s.water ? 'water' : (s.n.y > 0.7 && s.p.y < 0.05 ? 'floor' : (s.n.y > 0.7 ? 'shelf' : 'wall'));
  // ¿cerca de un agujero de esa pared?
  for (const h of room.holes) {
    if (h.plugged || s.n.dot(h.n) < 0.9) continue;
    const d = s.p.distanceTo(h.pos);
    if (d < 0.14) {
      if (h.kind === c.shape) {
        snapHole = h; dialRef = null;
        sfx.play('clunk');
        vibrate(20);
        hintOnce('dial', 'Gira el dedo alrededor del corcho hasta que encaje');
        return;
      }
      if (performance.now() - h.warned > 900) { h.warned = performance.now(); sfx.play('denied'); vibrate(30); msg('No es esa forma', 1.2); }
    }
  }
  tmpV.copy(s.p).addScaledVector(s.n, CORK_T / 2 + 0.004);
  c.pos.lerp(tmpV, 1 - Math.exp(-dt * 25));
  c.mesh.position.copy(c.pos);
  surfaceQuat(s.n, c.angle, tmpQ);
  c.mesh.quaternion.slerp(tmpQ, 1 - Math.exp(-dt * 18));
}

// ---------- Física de lo que flota ----------
let lost = false;
function supportAt(b) {
  // suelo, o el estante si está encima
  if (b.pos.x > SHELF.x0 && b.pos.x < SHELF.x1 && b.pos.z < -HALF + SHELF.depth && b.pos.y >= SHELF.y - 0.01) return SHELF.y;
  if (Math.abs(b.pos.x) < TRAP && Math.abs(b.pos.z) < TRAP && trapOpen > 0.1) return -50;
  return 0;
}

function updateBodies(dt, t) {
  for (const b of bodies) {
    if (b.state === 'plugged') {
      b.plugT = Math.min(1, (b.plugT || 0) + dt * 5);
      const h = room.holes.find((x) => x.cork === b);
      b.pos.copy(h.pos).addScaledVector(h.n, CORK_T / 2 + 0.012 - b.plugT * 0.03);
      b.mesh.position.copy(b.pos);
      surfaceQuat(h.n, b.angle, b.mesh.quaternion);
      continue;
    }
    if (b.state === 'sucked') {
      b.suckT += dt;
      const k = Math.min(1, b.suckT / 0.7);
      b.mesh.position.lerpVectors(b.suckFrom, tmpV.copy(b.hole.pos).addScaledVector(b.hole.n, -0.25), k * k);
      b.mesh.scale.setScalar(Math.max(0.01, 1 - k * 0.9));
      b.mesh.rotation.z += dt * 8;
      if (k >= 1) { b.state = 'gone'; b.mesh.visible = false; }
      continue;
    }
    if (b.state === 'gone' || b.state === 'held' || b.state === 'onjar') continue;

    const floating = b.floats && W.level > 0.01 && b.pos.y - b.half < W.level + 0.01 && supportAt(b) < W.level;
    if (floating) {
      b.state = 'float';
      const target = W.level + b.half - b.draft + waveAt(b.pos.x, b.pos.z, t);
      b.vel.y += (target - b.pos.y) * 45 * dt;
      b.vel.y *= Math.exp(-dt * 5);
      // corriente hacia los agujeros abiertos que están a la altura del agua
      for (const h of room.holes) {
        if (h.plugged) continue;
        const dh = Math.abs(W.level - h.y);
        if (dh > 0.25) continue;
        const dx = h.pos.x - b.pos.x, dz = h.pos.z - b.pos.z;
        const d = Math.hypot(dx, dz) + 0.25;
        const k = (0.35 * (1 - dh / 0.25)) / d;
        b.vel.x += (dx / d) * k * dt;
        b.vel.z += (dz / d) * k * dt;
      }
      // remolino suave del chorro de entrada
      if (W.flow > 0) {
        const dx = b.pos.x - room.inlet.x, dz = b.pos.z - room.inlet.z;
        const d = Math.hypot(dx, dz) + 0.4;
        b.vel.x += (dx / d) * 0.12 * W.flow * dt;
        b.vel.z += (dz / d) * 0.12 * W.flow * dt;
      }
      b.vel.x += Math.sin(t * 0.7 + b.r * 40) * 0.02 * dt;
      b.vel.z += Math.cos(t * 0.6 + b.r * 30) * 0.02 * dt;
      b.vel.x *= Math.exp(-dt * 0.9);
      b.vel.z *= Math.exp(-dt * 0.9);
      b.angle += (b.vel.x * 0.8 - b.vel.z * 0.5) * dt * 2;
    } else {
      b.vel.y -= 9.8 * dt;
      if (b.pos.y < W.level) b.vel.multiplyScalar(Math.exp(-dt * 4));
    }
    b.pos.addScaledVector(b.vel, dt);
    if (b.spin) { b.angle += b.spin * dt; b.spin *= Math.exp(-dt * 3); }

    const sup = supportAt(b);
    if (b.pos.y - b.half <= sup) {
      b.pos.y = sup + b.half;
      if (floating) { b.vel.y = Math.max(0, b.vel.y); }
      else {
        if (b.vel.y < -1.2) { b.vel.y *= -0.3; sfx.play(b.kind === 'cork' ? 'plop' : 'thud'); }
        else { b.vel.y = 0; b.state = 'rest'; }
        b.vel.x *= Math.exp(-dt * 10); b.vel.z *= Math.exp(-dt * 10);
      }
    }
    // paredes
    for (const k of ['x', 'z']) {
      const lim = HALF - b.r;
      if (Math.abs(b.pos[k]) > lim) { b.pos[k] = Math.sign(b.pos[k]) * lim; b.vel[k] *= -0.3; }
    }

    // ¿se lo traga un agujero abierto?
    if (b.state === 'float') {
      for (const h of room.holes) {
        if (h.plugged) continue;
        if (Math.abs(b.pos.y - h.y) > 0.16) continue;
        const dxz = Math.hypot(h.pos.x - b.pos.x, h.pos.z - b.pos.z);
        if (dxz > b.r + 0.07) continue;
        const fits = b.kind === 'boat' || (b.kind === 'cork' && b.shape === h.kind);
        if (!fits) continue;
        b.state = 'sucked'; b.suckT = 0; b.hole = h; b.suckFrom = b.pos.clone();
        sfx.play('plop');
        if (b.kind === 'cork') {
          lost = true;
          msg('El corcho se ha ido por el agujero…', 3);
          setTimeout(() => hint('Ya no se puede tapar. Pulsa REINICIAR.'), 1500);
        }
        break;
      }
    }

    // orientación
    b.mesh.position.copy(b.pos);
    if (b.kind === 'cork') {
      surfaceQuat(tmpV.set(0, 1, 0), b.angle, b.mesh.quaternion);
      if (b.state === 'float') {
        tmpQ.setFromEuler(new THREE.Euler(Math.sin(t * 1.7 + b.r) * 0.08, 0, Math.cos(t * 1.3) * 0.08));
        b.mesh.quaternion.premultiply(tmpQ);
      }
    } else {
      b.mesh.rotation.set(b.state === 'float' ? Math.sin(t * 1.5 + b.r * 9) * 0.1 : 0, b.angle, b.state === 'float' ? Math.cos(t * 1.2) * 0.08 : 0);
    }
  }

  // empujones entre objetos que flotan
  for (let i = 0; i < bodies.length; i++) for (let k = i + 1; k < bodies.length; k++) {
    const a = bodies[i], c = bodies[k];
    if (!['float', 'rest', 'free'].includes(a.state) || !['float', 'rest', 'free'].includes(c.state)) continue;
    if (Math.abs(a.pos.y - c.pos.y) > 0.2) continue;
    const dx = c.pos.x - a.pos.x, dz = c.pos.z - a.pos.z;
    const d = Math.hypot(dx, dz), min = a.r + c.r;
    if (d < min && d > 1e-4) {
      const push = (min - d) / 2;
      a.pos.x -= (dx / d) * push; a.pos.z -= (dz / d) * push;
      c.pos.x += (dx / d) * push; c.pos.z += (dz / d) * push;
    }
  }
}

// ---------- Manivela ----------
const VALVE_MAX = Math.PI * 4; // dos vueltas para abrir del todo
let valveStuck = 0;
function updateValve(dt) {
  const v = room.valve;
  if (valvePointer !== null && pointers.has(valvePointer)) {
    const f = pointers.get(valvePointer);
    const s = toScreen(v.center);
    const vx = f.x - s.x, vy = f.y - s.y;
    if (Math.hypot(vx, vy) > 14) {
      const ang = Math.atan2(vy, vx);
      if (dialRef !== null) {
        // en pantalla, girar a la izquierda (antihorario) abre, como un grifo
        const d = -wrap(ang - dialRef);
        const before = v.angle;
        v.angle = THREE.MathUtils.clamp(v.angle + d, 0, VALVE_MAX);
        const moved = v.angle - before;
        sfx.setCreak(Math.min(0.35, Math.abs(moved) / dt * 0.06), 0.3 + v.open * 0.5);
        if (Math.abs(moved) < 1e-4 && Math.abs(d) > 0.05 && performance.now() - valveStuck > 600) {
          valveStuck = performance.now(); sfx.play('clunk'); vibrate(25);
          if (v.angle <= 0) hintOnce('valve', 'Por ese lado no gira');
        }
      }
      dialRef = ang;
    }
  }
  v.wheel.rotation.z = v.angle;
  const wasOpen = v.open;
  v.open = v.angle / VALVE_MAX;
  if (wasOpen === 0 && v.open > 0) { sfx.play('lever'); vibrate(40); }
}

// ---------- Agua: nivel, chorro, remolinos ----------
const FILL_SPEED = 0.11; // m/s con la manivela abierta del todo
let leaking = 0;
function updateWater(dt, t) {
  W.flow = ending ? 0 : room.valve.open;
  W.cap = waterCap();
  if (W.level < W.cap) W.level = Math.min(W.cap, W.level + W.flow * FILL_SPEED * dt);
  leaking = W.flow > 0 && W.level >= W.cap - 0.01 ? 1 : 0;
  water.visible = W.level > 0.004;
  water.position.y = W.level;
  const pos = waterGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, waveAt(pos.getX(i), pos.getZ(i), t));
  pos.needsUpdate = true;

  // chorro del tubo
  for (const d of drops) {
    if (!d.live && W.flow > 0 && Math.random() < W.flow * 0.5) {
      d.live = true; d.mesh.visible = true;
      d.mesh.position.copy(room.inlet).add(tmpV.set((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.06, 0));
      d.vel.set((Math.random() - 0.5) * 0.15, 0, -(0.6 + W.flow * 1.2));
    }
    if (!d.live) continue;
    d.vel.y -= 9.8 * dt;
    d.mesh.position.addScaledVector(d.vel, dt);
    if (d.mesh.position.y < Math.max(0, W.level)) { d.live = false; d.mesh.visible = false; }
  }
  // remolinos en los agujeros que tragan agua
  const active = room.holes.filter((h) => !h.plugged && Math.abs(W.level - h.y) < 0.2 && W.level > 0.05);
  swirls.forEach((s, i) => {
    const h = active[i % Math.max(1, active.length)];
    if (!h || !leaking) { s.mesh.visible = false; return; }
    s.a += dt * (2 + 1 / s.r);
    s.r -= dt * 0.15;
    if (s.r < 0.03) s.r = 0.12 + Math.random() * 0.25;
    s.mesh.visible = true;
    const side = new THREE.Vector3(-h.n.z, 0, h.n.x);
    const out = s.r * (0.6 + 0.4 * Math.sin(s.a));
    s.mesh.position.copy(h.pos).addScaledVector(h.n, Math.abs(out) + 0.02).addScaledVector(side, Math.cos(s.a) * s.r);
    s.mesh.position.y = W.level + 0.004;
  });

  if (waterSnd) {
    setGain(waterSnd.pour.g, W.flow * 0.35 * (W.level < 0.42 ? 1 : 0.4));
    setGain(waterSnd.gurgle.g, leaking * 0.4);
  }
}

// ---------- Cables, chispas y final ----------
let ending = false, endT = 0, trapOpen = 0, fallV = 0;
let sparkT = 1;
function updateCables(dt) {
  sparkT -= dt;
  const near = Math.max(0, 1 - (CABLE_Y - W.level) / 1.5); // más chispas cuanto más sube el agua
  if (!ending && sparkT <= 0) {
    sparkT = 0.6 + Math.random() * (3 - near * 2.4);
    const tip = room.cables[Math.floor(Math.random() * room.cables.length)];
    room.lights.spark.position.copy(tip);
    room.lights.spark.intensity = 2.5;
    for (const s of room.sparks) {
      s.mesh.visible = true; s.t = 0.25 + Math.random() * 0.3;
      s.mesh.position.copy(tip);
      s.vel.set((Math.random() - 0.5) * 2, Math.random() * 0.5, (Math.random() - 0.5) * 2);
    }
    sfx.play('spark');
  }
  room.lights.spark.intensity *= Math.exp(-dt * 14);
  for (const s of room.sparks) {
    if (!s.mesh.visible) continue;
    s.t -= dt; s.vel.y -= 6 * dt;
    s.mesh.position.addScaledVector(s.vel, dt);
    if (s.t <= 0) s.mesh.visible = false;
  }
  if (!ending && W.level >= CABLE_Y - 0.01) startEnding();
}

function startEnding() {
  ending = true; endT = 0;
  releaseCork();
  sfx.play('shock'); sfx.play('spark');
  post.doFlash('#cfe4ff', 1);
  vibratePattern([120, 60, 200]);
  if (waterSnd) { setGain(waterSnd.pour.g, 0); setGain(waterSnd.gurgle.g, 0); }
}

function updateEnding(dt) {
  endT += dt;
  // parpadeo y apagón
  const on = endT < 0.9 ? (Math.random() < 0.5 ? 1 : 0) : 0;
  room.lights.lamp.intensity = on * 5;
  room.lights.bulb.color.setHex(on ? 0xffe2b0 : 0x1a1a1a);
  flashlight.intensity = endT < 0.9 ? on * 3.5 : 0;
  ambient.intensity = endT < 0.9 ? 0.55 : 0.08;
  room.trap.led.color.setHex(endT < 0.9 ? (on ? 0xff3020 : 0x200000) : 0x000000);
  room.trap.ledLight.intensity = 0;
  if (endT > 0.3 && endT < 0.9 && Math.random() < 0.2) { sfx.play('spark'); post.doFlash('#9fc8ff', 0.5); }
  // la trampilla se abre bajo tus pies
  if (endT > 1.6) {
    if (trapOpen === 0) { sfx.play('lever'); sfx.play('slam'); vibrate(80); }
    trapOpen = Math.min(1, trapOpen + dt * 2.2);
    // el agua escapa por la trampilla: el nivel baja deprisa
    W.level = Math.max(0, W.level - dt * 1.4);
  }
  for (const h of room.trap.halves) h.pivot.rotation.z = h.s * trapOpen * (Math.PI / 2) * 0.95;
  if (trapOpen > 0.3) {
    player.x *= Math.exp(-dt * 6); player.z *= Math.exp(-dt * 6);
    fallV += 9.8 * dt;
    player.y -= fallV * dt;
    $('under').style.opacity = Math.min(1, Math.max(0, -player.y / 3));
  }
  if (endT > 4.2 && $('end').hidden) {
    $('end').hidden = false;
    for (const id of ['hud', 'joy', 'btnRecenter', 'btnRestart', 'btnMenu']) $(id).hidden = true;
    $('endText').textContent = 'Has caído al siguiente nivel. (Prototipo: el nivel 2 está por hacer)';
  }
}

// ---------- UI ----------
let msgTimer = null, hintTimer = null;
function msg(text, secs = 2.5) {
  const el = $('msg');
  el.textContent = text; el.classList.add('show');
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => el.classList.remove('show'), secs * 1000);
}
function hint(text, secs = 4) {
  $('hint').textContent = text;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => ($('hint').textContent = ''), secs * 1000);
}
const shown = new Set();
function hintOnce(key, text) { if (shown.has(key)) return; shown.add(key); hint(text); }

$('btnRecenter').addEventListener('click', () => gyro.recenter(GyroLook.yawOf(camera.quaternion)));
$('btnRestart').addEventListener('click', () => location.reload());
$('btnMenu').addEventListener('click', () => (location.href = 'index.html'));

let running = false;
$('btnGo').addEventListener('click', async () => {
  sfx.init(); initWaterSound();
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission();
  } catch (e) { /* sin giroscopio: se mira arrastrando */ }
  $('start').hidden = true;
  for (const id of ['hud', 'joy', 'btnRecenter', 'btnRestart', 'btnMenu']) $(id).hidden = false;
  gyro.needRecenter = true;
  running = true;
  setTimeout(() => hint('Tapa los agujeros antes de abrir el agua', 5), 800);
});

// ---------- Bucle ----------
const clock = new THREE.Clock();
let time = 0;
function collide(x, z) { return Math.abs(x) > HALF - 0.3 || Math.abs(z) > HALF - 0.3; }

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, clock.getDelta());
  time += dt;
  if (running) {
    if (!ending) {
      const yaw = GyroLook.yawOf(camera.quaternion);
      const tmp = { x: player.x, z: player.z };
      motion.update(dt, joystick, yaw, tmp, collide, false);
      player.x = tmp.x; player.z = tmp.z;
    }
    gyro.update(camera.quaternion, 0);
    updateValve(dt);
    updateWater(dt, time);
    updateJars(dt);
    updateHeld(dt);
    updateBodies(dt, time);
    updateCables(dt);
    if (ending) updateEnding(dt);
    else {
      // LED de la trampilla: verde que late; rojo cuando el agua se acerca a los cables
      const danger = W.level > CABLE_Y - 0.5;
      const pulse = 0.55 + 0.45 * Math.sin(time * (danger ? 9 : 2.5));
      room.trap.led.color.setRGB(danger ? pulse : 0.15 * pulse, danger ? 0.08 : pulse, danger ? 0.05 : 0.35 * pulse);
      room.trap.ledLight.color.copy(room.trap.led.color);
      room.trap.ledLight.intensity = W.level > 0.05 ? 0.2 : 0.6;
      room.lights.lamp.intensity = 5 * (Math.random() < 0.015 ? 0.3 : 1);
    }
  }
  camera.position.set(player.x, player.y + EYE, player.z);
  // bajo el agua: niebla verdosa y viñeta
  const under = camera.position.y < W.level;
  scene.fog.color.copy(under ? FOG_WATER : FOG_AIR);
  scene.background.copy(under ? FOG_WATER : FOG_AIR);
  scene.fog.near = under ? 0.1 : 2; scene.fog.far = under ? 3 : 10;
  if (!ending || trapOpen < 0.3) $('under').style.opacity = under ? 1 : 0;
  post.render(scene, camera, dt, time);
}
frame();

// Para pruebas automáticas
window.SUB = { room, W, bodies, camera, player, pointers, get held() { return held; }, get snapHole() { return snapHole; },
  get ending() { return ending; }, get lost() { return lost; }, toScreen, gyro, startRun: () => $('btnGo').click() };

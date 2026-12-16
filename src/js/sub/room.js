// Sala 1 · Submarino: construcción de la sala (paredes de metal, trampilla POWER ON,
// estantería con botes, agujeros con forma, manivela, tubo de entrada de agua y cables).
// Todo son formas simples de código: los modelos de Blender las sustituirán más adelante.
import * as THREE from 'three';
import { ps1Mat, boxGeo, makeTex, makeTextTex } from '../ps1.js';

export const HALF = 2;          // la sala mide 4 x 4 m
export const HEIGHT = 2.6;
export const CABLE_Y = 2.15;    // cuando el agua llega aquí, salta la luz
export const TRAP = 0.5;        // media anchura de la trampilla
export const SHELF = { y: 1.0, z: -HALF + 0.17, x0: -1.0, x1: 1.0, depth: 0.3 };
export const R = 0.075;         // tamaño de las formas (agujeros y corchos)
export const CORK_T = 0.045;    // grosor del corcho

// Simetría de cada forma: el corcho entra cada 360/n grados
export const SYM = { triangulo: 3, cuadrado: 4, estrella: 5, semicirculo: 1 };

export function makeShape(kind, r = R) {
  const s = new THREE.Shape();
  const poly = (pts) => { s.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) s.lineTo(p[0], p[1]); s.closePath(); };
  switch (kind) {
    case 'triangulo': {
      const pts = [];
      for (let i = 0; i < 3; i++) { const a = Math.PI / 2 + (i * 2 * Math.PI) / 3; pts.push([Math.cos(a) * r * 1.15, Math.sin(a) * r * 1.15]); }
      poly(pts); break;
    }
    case 'cuadrado': {
      const h = r * 0.8;
      poly([[-h, -h], [h, -h], [h, h], [-h, h]]); break;
    }
    case 'estrella': {
      const pts = [];
      for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r * 0.5 : r * 1.12; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
      poly(pts); break;
    }
    case 'semicirculo': {
      const off = -r * 0.42;
      s.moveTo(r * 1.05, off);
      s.absarc(0, off, r * 1.05, 0, Math.PI, false);
      s.closePath(); break;
    }
  }
  return s;
}

// Base de una superficie: Z = normal, Y = "arriba" de la pared (o -Z del mundo en el suelo).
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4();
const _qa = new THREE.Quaternion(), ZAX = new THREE.Vector3(0, 0, 1);
export function surfaceQuat(n, angle, out = new THREE.Quaternion()) {
  _z.copy(n).normalize();
  if (Math.abs(_z.y) > 0.9) _y.set(0, 0, -1); else _y.set(0, 1, 0);
  _x.crossVectors(_y, _z).normalize();
  _y.crossVectors(_z, _x);
  _m.makeBasis(_x, _y, _z);
  out.setFromRotationMatrix(_m);
  return out.multiply(_qa.setFromAxisAngle(ZAX, angle));
}

function corkTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#a5794a'; g.fillRect(0, 0, 32, 32);
  for (let i = 0; i < 90; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? 'rgba(90,55,25,0.7)' : 'rgba(205,165,110,0.6)';
    g.fillRect(Math.floor(Math.random() * 32), Math.floor(Math.random() * 32), 1 + Math.floor(Math.random() * 2), 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(14, 14);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function corkGeometry(kind) {
  const g = new THREE.ExtrudeGeometry(makeShape(kind, R * 0.93), { depth: CORK_T, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -CORK_T / 2);
  return g;
}

function paperBoatGeometry() {
  const L = 0.13, W = 0.045, H = 0.05, S = 0.11;
  const v = [
    [-L * 0.55, 0, 0], [L * 0.55, 0, 0],               // 0,1 quilla
    [-L, H, -W], [L, H, -W], [-L, H, W], [L, H, W],     // 2-5 borde
    [0, H + S, 0], [-L * 0.45, H, 0], [L * 0.45, H, 0], // 6 vela, 7-8 base de la vela
  ];
  const f = [[0, 1, 3], [0, 3, 2], [1, 0, 4], [1, 4, 5], [0, 2, 4], [1, 5, 3], [7, 8, 6]];
  const pos = [];
  for (const t of f) for (const i of t) pos.push(...v[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

export function buildRoom(scene) {
  const room = { surfaces: [], holes: [], jars: [], corks: [], extras: [], lights: {}, trap: {}, cables: [] };
  const metal = ps1Mat({ map: makeTex('metal') });
  const rust = ps1Mat({ map: makeTex('rust') });
  const dark = ps1Mat({ color: 0x2a2c2e });

  // ---- Paredes, techo y suelo (con hueco para la trampilla) ----
  const T = 0.1;
  const walls = [
    { n: new THREE.Vector3(0, 0, 1), pos: [0, HEIGHT / 2, -HALF - T / 2], size: [HALF * 2 + 0.2, HEIGHT, T] },
    { n: new THREE.Vector3(0, 0, -1), pos: [0, HEIGHT / 2, HALF + T / 2], size: [HALF * 2 + 0.2, HEIGHT, T] },
    { n: new THREE.Vector3(-1, 0, 0), pos: [HALF + T / 2, HEIGHT / 2, 0], size: [T, HEIGHT, HALF * 2] },
    { n: new THREE.Vector3(1, 0, 0), pos: [-HALF - T / 2, HEIGHT / 2, 0], size: [T, HEIGHT, HALF * 2] },
  ];
  for (const w of walls) {
    const m = new THREE.Mesh(boxGeo(...w.size, 1), metal);
    m.position.set(...w.pos);
    scene.add(m);
    room.surfaces.push(m);
    // remaches y refuerzos horizontales, como un casco de submarino
    const alongX = Math.abs(w.n.z) > 0.5;
    for (const y of [0.08, 1.8, HEIGHT - 0.08]) {
      const rib = new THREE.Mesh(boxGeo(alongX ? HALF * 2 : 0.05, 0.07, alongX ? 0.05 : HALF * 2, 1), dark);
      rib.position.set(w.pos[0] + w.n.x * (T / 2 + 0.025), y, w.pos[2] + w.n.z * (T / 2 + 0.025));
      scene.add(rib);
    }
  }
  const ceil = new THREE.Mesh(boxGeo(HALF * 2, T, HALF * 2, 1), dark);
  ceil.position.set(0, HEIGHT + T / 2, 0);
  scene.add(ceil);
  room.surfaces.push(ceil);

  // suelo: cuatro planchas alrededor de la trampilla
  const fl = [
    [0, -HALF, HALF * 2, HALF - TRAP], [0, HALF, HALF * 2, HALF - TRAP],
  ];
  for (const [x, zEdge, w, d] of fl) {
    const m = new THREE.Mesh(boxGeo(w, T, d, 1), rust);
    m.position.set(x, -T / 2, zEdge + (zEdge < 0 ? d / 2 : -d / 2));
    scene.add(m); room.surfaces.push(m);
  }
  for (const s of [-1, 1]) {
    const w = HALF - TRAP;
    const m = new THREE.Mesh(boxGeo(w, T, TRAP * 2, 1), rust);
    m.position.set(s * (TRAP + w / 2), -T / 2, 0);
    scene.add(m); room.surfaces.push(m);
  }
  // pozo negro bajo la trampilla
  const pit = new THREE.Mesh(new THREE.BoxGeometry(TRAP * 2, 4, TRAP * 2), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide }));
  pit.position.set(0, -2.05, 0);
  scene.add(pit);

  // ---- Trampilla con "POWER ON" y borde LED ----
  const trapTex = makeTextTex(['POWER', 'ON'], { w: 64, h: 64, color: '#d8c890', bg: '#3a3c3e', font: 'bold 14px monospace' });
  const halves = [];
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * TRAP, 0, 0);
    const mat = ps1Mat({ map: trapTex.clone() });
    mat.map.needsUpdate = true;
    mat.map.repeat.set(0.5, 1);
    mat.map.offset.set(s < 0 ? 0 : 0.5, 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(TRAP, 0.04, TRAP * 2), [dark, dark, mat, dark, dark, dark]);
    // la textura va en la cara de arriba (índice 2); UV de esa cara: x → x, y → -z
    top.position.set(-s * TRAP / 2, -0.02, 0);
    pivot.add(top);
    scene.add(pivot);
    room.surfaces.push(top);
    halves.push({ pivot, s });
  }
  room.trap.halves = halves;
  const ledMat = new THREE.MeshBasicMaterial({ color: 0x30ff60 });
  const led = new THREE.Group();
  const L = TRAP + 0.04;
  for (const [x, z, w, d] of [[0, -L, L * 2 + 0.04, 0.025], [0, L, L * 2 + 0.04, 0.025], [-L, 0, 0.025, L * 2], [L, 0, 0.025, L * 2]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.012, d), ledMat);
    m.position.set(x, 0.006, z);
    led.add(m);
  }
  scene.add(led);
  room.trap.led = ledMat;
  const ledLight = new THREE.PointLight(0x30ff60, 0.6, 2.2, 1.5);
  ledLight.position.set(0, 0.15, 0);
  scene.add(ledLight);
  room.trap.ledLight = ledLight;

  // ---- Lámpara del techo (enrejada) ----
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
  bulb.position.set(0.4, HEIGHT - 0.12, -0.3);
  scene.add(bulb);
  const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.16, 6, 1, true), new THREE.MeshBasicMaterial({ color: 0x111111, wireframe: true }));
  cage.position.copy(bulb.position);
  scene.add(cage);
  const lamp = new THREE.PointLight(0xffd8a0, 5, 7, 1.4);
  lamp.position.copy(bulb.position).add(new THREE.Vector3(0, -0.1, 0));
  scene.add(lamp);
  room.lights.lamp = lamp;
  room.lights.bulb = bulb.material;

  // ---- Estantería con botes de cristal (pared norte) ----
  const wood = ps1Mat({ map: makeTex('wood') });
  const board = new THREE.Mesh(boxGeo(SHELF.x1 - SHELF.x0, 0.04, SHELF.depth, 0.5), wood);
  board.position.set(0, SHELF.y - 0.02, -HALF + SHELF.depth / 2);
  scene.add(board);
  room.surfaces.push(board);
  for (const x of [SHELF.x0 + 0.1, SHELF.x1 - 0.1]) {
    const br = new THREE.Mesh(boxGeo(0.04, 0.25, 0.04, 1), dark);
    br.position.set(x, SHELF.y - 0.16, -HALF + 0.03);
    scene.add(br);
  }
  const glassMat = new THREE.MeshLambertMaterial({ color: 0xa8d8d0, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
  const rimMat = ps1Mat({ color: 0x6f8f8a });
  const corkMat = ps1Mat({ map: corkTex() });
  const order = ['estrella', 'semicirculo', 'triangulo', 'cuadrado'];
  order.forEach((kind, i) => {
    const jar = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.09, 0.2, 10, 1, true), glassMat);
    body.position.y = 0.1;
    const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.09, 10), glassMat);
    bottom.rotation.x = -Math.PI / 2; bottom.position.y = 0.002;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.008, 4, 10), rimMat);
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.2;
    jar.add(body, bottom, rim);
    jar.position.set(-0.72 + i * 0.48, SHELF.y, SHELF.z);
    scene.add(jar);
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.24, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.12;
    jar.add(hit);
    const j = { group: jar, hit, state: 'shelf', vel: new THREE.Vector3(), spin: new THREE.Vector3(), cork: null };
    hit.userData.jar = j;
    room.jars.push(j);

    const cork = new THREE.Mesh(corkGeometry(kind), corkMat);
    scene.add(cork);
    const c = {
      kind: 'cork', shape: kind, mesh: cork, state: 'onjar', jar: j,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), angle: Math.random() * Math.PI * 2,
      half: CORK_T / 2, draft: CORK_T * 0.35, r: R * 0.9, floats: true,
    };
    cork.userData.body = c;
    j.cork = c;
    room.corks.push(c);
  });

  // ---- Agujeros con forma en las paredes ----
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const rimHole = ps1Mat({ color: 0x3b3d40 });
  const holes = [
    { kind: 'semicirculo', p: [-HALF, 0.3, 0.45], n: [1, 0, 0], angle: 0.4 },
    { kind: 'cuadrado', p: [1.45, 0.55, -HALF], n: [0, 0, 1], angle: 0.35 },
    { kind: 'triangulo', p: [HALF, 0.95, -0.6], n: [-1, 0, 0], angle: -0.5 },
    { kind: 'estrella', p: [-0.5, 1.45, HALF], n: [0, 0, -1], angle: 0.25 },
  ];
  for (const h of holes) {
    const n = new THREE.Vector3(...h.n);
    const pos = new THREE.Vector3(...h.p);
    const q = surfaceQuat(n, h.angle);
    const rimM = new THREE.Mesh(new THREE.ShapeGeometry(makeShape(h.kind, R * 1.35), 4), rimHole);
    rimM.quaternion.copy(q); rimM.position.copy(pos).addScaledVector(n, 0.003);
    const hole = new THREE.Mesh(new THREE.ShapeGeometry(makeShape(h.kind, R), 4), holeMat);
    hole.quaternion.copy(q); hole.position.copy(pos).addScaledVector(n, 0.005);
    scene.add(rimM, hole);
    room.holes.push({ kind: h.kind, pos, n, angle: h.angle, y: pos.y, plugged: false, cork: null, mesh: hole, warned: 0 });
  }

  // ---- Manivela redonda (pared este) que abre el agua ----
  const valve = new THREE.Group();
  const wheelMat = ps1Mat({ color: 0x8a2a1e });
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.022, 5, 12), wheelMat));
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.025, 0.02), wheelMat);
    sp.rotation.z = (i * Math.PI) / 3;
    wheel.add(sp);
  }
  wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 6).rotateX(Math.PI / 2), dark));
  wheel.position.z = 0.09;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.09, 6).rotateX(Math.PI / 2), dark);
  stem.position.z = 0.045;
  const plate = new THREE.Mesh(boxGeo(0.26, 0.26, 0.02, 1), dark);
  valve.add(plate, stem, wheel);
  const vn = new THREE.Vector3(-1, 0, 0);
  valve.quaternion.copy(surfaceQuat(vn, 0));
  valve.position.set(HALF, 1.25, 0.8);
  scene.add(valve);
  const valveHit = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false }));
  valveHit.position.z = 0.09;
  valve.add(valveHit);
  room.valve = { group: valve, wheel, hit: valveHit, n: vn, angle: 0, open: 0, center: new THREE.Vector3(HALF - 0.09, 1.25, 0.8) };

  // ---- Boca del tubo por donde entra el agua (pared sur, abajo) ----
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 8).rotateX(Math.PI / 2), rust);
  pipe.position.set(0.9, 0.42, HALF - 0.09);
  scene.add(pipe);
  const mouth = new THREE.Mesh(new THREE.CircleGeometry(0.065, 8), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  mouth.position.set(0.9, 0.42, HALF - 0.181);
  mouth.rotation.y = Math.PI;
  scene.add(mouth);
  room.inlet = new THREE.Vector3(0.9, 0.42, HALF - 0.19);

  // ---- Cables sueltos colgando cerca del techo ----
  const cableMat = ps1Mat({ color: 0x151515 });
  const copper = new THREE.MeshBasicMaterial({ color: 0xd08040 });
  for (const [x, z, len, col] of [[-1.35, 1.25, 0.42, 0x151515], [-1.2, 1.4, 0.38, 0x7a1510], [-1.5, 1.1, 0.45, 0x151515]]) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, len, 4), col === 0x151515 ? cableMat : ps1Mat({ color: col }));
    c.position.set(x, HEIGHT - len / 2, z);
    c.rotation.z = (Math.random() - 0.5) * 0.25;
    scene.add(c);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.02), copper);
    tip.position.set(x - Math.sin(c.rotation.z) * len / 2, HEIGHT - len, z);
    scene.add(tip);
    room.cables.push(tip.position.clone());
  }
  const sparkLight = new THREE.PointLight(0x9fc8ff, 0, 2.5, 1.5);
  sparkLight.position.copy(room.cables[0]);
  scene.add(sparkLight);
  room.lights.spark = sparkLight;
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xcfe6ff });
  room.sparks = [];
  for (let i = 0; i < 8; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.012), sparkMat);
    s.visible = false;
    scene.add(s);
    room.sparks.push({ mesh: s, vel: new THREE.Vector3(), t: 0 });
  }

  // ---- Objetos que flotan: barco de papel y una caja de madera ----
  const paper = ps1Mat({ color: 0xe8e2d0, side: THREE.DoubleSide });
  const boat = new THREE.Mesh(paperBoatGeometry(), paper);
  scene.add(boat);
  const b = { kind: 'boat', mesh: boat, state: 'free', pos: new THREE.Vector3(-1.1, 0, 0.9), vel: new THREE.Vector3(), angle: 0.6,
    half: 0, draft: 0.012, r: 0.11, floats: true };
  boat.userData.body = b;
  room.extras.push(b);

  const crate = new THREE.Mesh(boxGeo(0.26, 0.22, 0.26, 0.5), wood);
  scene.add(crate);
  const cr = { kind: 'crate', mesh: crate, state: 'free', pos: new THREE.Vector3(1.25, 0.11, 1.2), vel: new THREE.Vector3(), angle: 0.3,
    half: 0.11, draft: 0.12, r: 0.17, floats: true };
  crate.userData.body = cr;
  room.extras.push(cr);

  return room;
}

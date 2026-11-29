/* Inventory lot: one row of cars parked nose-out against a wall, seen from the front at an angle.
   Scrolling slides the camera along the row. The cars are the same full-quality model as the car page
   (geometry is shared, so each extra car only adds draw calls), and frames render only when something
   changes. Clicking a car hands the listing engine this camera, so the flight starts on the exact frame. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MODEL, prepareCar, applyLook, applyAlive, contactShadow, LOT_ALIVE, KEY_LIGHT, ENV_SIGMA } from './car3d.js';

const STALL = 3.05;        // metres between car centres
const CAR_YAW = 0.1;       // nose turned slightly toward the camera side
const lerp = (a, b, k) => a + (b - a) * k;

export function mountLot(section, { onSelect, describe }) {
  const sticky = section.querySelector('[data-lot-sticky]');
  const labelsEl = section.querySelector('[data-lot-labels]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(hover: none)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, coarse ? 1.5 : 2));
  renderer.setClearColor(0x0b0d0f, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.className = 'lot-canvas';
  sticky.prepend(renderer.domElement);

  // Same environment, key light and exposure as the car page at LOT_ALIVE.
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), ENV_SIGMA).texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(...KEY_LIGHT); scene.add(key);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 120);
  const look = new THREE.Vector3();

  const st = { cars: [], hover: null, z: 0, target: 0, raf: 0, visible: true, ready: false, x0: 0, x1: 0, list: null };
  const pick = new THREE.Group(); scene.add(pick);
  const world = new THREE.Group(); scene.add(world);

  /* ---------- wall and asphalt ---------- */
  const tex = (w, h, draw, rx = 1, ry = 1) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8; return t;
  };
  const asphalt = tex(1024, 1024, (x, w, h) => {
    x.fillStyle = '#3c3f42'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 60000; i++) { const v = 44 + Math.random() * 34 | 0; x.fillStyle = `rgba(${v},${v + 2},${v + 4},.55)`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    x.strokeStyle = 'rgba(30,30,30,.18)'; x.lineWidth = 1.5;
    for (let i = 0; i < 14; i++) { x.beginPath(); let px = Math.random() * w, py = Math.random() * h; x.moveTo(px, py); for (let j = 0; j < 8; j++) { px += (Math.random() - .5) * 90; py += (Math.random() - .5) * 90; x.lineTo(px, py); } x.stroke(); }
  }, 10, 6);
  const wallTex = tex(1024, 512, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#e8e9e7'); g.addColorStop(1, '#d6d7d4'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.04})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    x.fillStyle = 'rgba(0,0,0,.10)'; x.fillRect(w - 3, 0, 3, h);                       // panel seam
    x.fillStyle = '#1f6f86'; x.fillRect(0, 26, w, 7);                                      // trim stripe
  }, 8, 1);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 60), new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(30, 0, 20); world.add(ground);
  const WALL_Z = -3.4;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(120, 9), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9 }));
  wall.position.set(30, 4.5, WALL_Z); world.add(wall);
  const curb = new THREE.Mesh(new THREE.BoxGeometry(120, 0.14, 0.5), new THREE.MeshStandardMaterial({ color: '#9a9c9b', roughness: 0.9 }));
  curb.position.set(30, 0.07, WALL_Z + 0.25); world.add(curb);
  const lineMat = new THREE.MeshStandardMaterial({ color: '#e7e7e2', roughness: 0.8 });
  const doorMat = new THREE.MeshStandardMaterial({ map: tex(256, 256, (x, w, h) => { x.fillStyle = '#cfd1cf'; x.fillRect(0, 0, w, h); x.fillStyle = 'rgba(0,0,0,.12)'; for (let y = 0; y < h; y += 10) x.fillRect(0, y, w, 2); }), roughness: 0.8 });
  const signTex = tex(1024, 256, (x, w, h) => { x.fillStyle = '#0b0d0f'; x.fillRect(0, 0, w, h); x.fillStyle = '#38d6ff'; x.fillRect(0, h - 10, w, 10); x.fillStyle = '#ffffff'; x.font = '700 150px "Barlow Condensed", Arial Narrow, sans-serif'; x.textBaseline = 'middle'; x.fillText('ENERGIZED-EV', 40, h / 2 - 4); });
  signTex.wrapS = signTex.wrapT = THREE.ClampToEdgeWrapping; signTex.repeat.set(1, 1);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6 }));
  sign.position.set(-1.2, 2.7, WALL_Z + 0.02); world.add(sign);
  const fixtures = new THREE.Group(); world.add(fixtures);

  let CAR_Z = 0;
  function layoutGround(n) {
    fixtures.clear();
    for (let i = -1; i <= n; i++) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.006, 5.3), lineMat);   // bay lines at the same angle as the cars
      line.position.set((i + 0.5) * STALL, 0.003, CAR_Z); line.rotation.y = CAR_YAW; fixtures.add(line);
      if (i >= 0 && i % 3 === 1) {                                                    // roll-up doors every few bays
        const d = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.6), doorMat);
        d.position.set(i * STALL, 1.8, WALL_Z + 0.015); fixtures.add(d);
      }
    }
  }

  /* ---------- cars: shared geometry, per-car paint ---------- */
  let proto = null;
  const loaded = new Promise((res, rej) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(MODEL.url, gltf => {
    proto = prepareCar(gltf.scene);
    proto.shared = new Set([...proto.mats.paint, ...proto.mats.calipers, ...proto.mats.seats, ...proto.mats.trim]);
    applyAlive({ scene, renderer, key, lights: proto.mats.lights }, LOT_ALIVE);
    res();
  }, undefined, rej));

  function makeCar(c) {
    const root = proto.root.clone(true);
    const own = new Map(), mats = { paint: [], calipers: [], seats: [], trim: [], lights: proto.mats.lights };
    const kind = m => proto.mats.paint.includes(m) ? 'paint' : proto.mats.calipers.includes(m) ? 'calipers' : proto.mats.seats.includes(m) ? 'seats' : 'trim';
    root.traverse(o => {
      if (!o.isMesh) return;
      const swap = m => { if (!proto.shared.has(m)) return m; if (!own.has(m)) { const k = m.clone(); own.set(m, k); mats[kind(m)].push(k); } return own.get(m); };
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
    });
    applyLook(mats, c);
    root.add(contactShadow(proto.size.x * 1.25, proto.size.z * 1.35));
    return root;
  }

  function setCars(list) {
    st.list = list;
    CAR_Z = WALL_Z + 0.75 + proto.size.z / 2;
    st.cars.forEach(o => { world.remove(o.root); o.label.remove(); });
    pick.clear(); st.cars = []; st.hover = null; labelsEl.innerHTML = '';
    list.forEach((c, i) => {
      const root = new THREE.Group();
      const car = makeCar(c); root.add(car);
      root.position.set(i * STALL, 0, CAR_Z);
      root.rotation.y = CAR_YAW;
      world.add(root);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(proto.size.x * 0.92, proto.size.y, proto.size.z * 0.96), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.set(root.position.x, proto.size.y / 2, root.position.z); hit.rotation.y = CAR_YAW;
      hit.userData.index = i; pick.add(hit); hit.updateMatrixWorld();
      const label = document.createElement('button');
      label.type = 'button'; label.className = 'lot-label'; label.dataset.id = c.id;
      label.innerHTML = describe(c);
      label.addEventListener('click', () => select(i));
      label.addEventListener('pointerenter', () => setHover(i));
      label.addEventListener('pointerleave', () => setHover(null));
      labelsEl.appendChild(label);
      st.cars.push({ c, root, car, hit, label, lift: 0, pull: 0, hidden: false });
    });
    st.x0 = 0; st.x1 = Math.max(0, (list.length - 1) * STALL);
    section.style.setProperty('--lot-scroll', Math.round(Math.max(1, list.length - 1) * 260) + 'px');
    section.classList.toggle('is-empty', !list.length);
    layoutGround(list.length);
    st.z = st.target = scrollTarget();
    invalidate();
  }

  /* ---------- camera: slides along the row, looking back at it at an angle ---------- */
  const portrait = () => camera.aspect < 0.8;
  function scrollTarget() {
    const r = section.getBoundingClientRect(), travel = Math.max(1, section.offsetHeight - innerHeight);
    return lerp(st.x0, st.x1, Math.min(1, Math.max(0, -r.top / travel)));
  }
  function placeCamera() {
    const x = st.z;
    if (portrait()) { camera.position.set(x + 3.6, 2.2, 10.2); look.set(x - 0.4, 0.8, WALL_Z + 2.4); }
    else { camera.position.set(x + 7.4, 2.0, 10.6); look.set(x - 1.4, 0.75, WALL_Z + 2.2); }
    camera.lookAt(look);
  }
  function resize() {
    const w = sticky.clientWidth, h = sticky.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h;
    camera.fov = portrait() ? 44 : 30; camera.updateProjectionMatrix(); invalidate();
  }
  new ResizeObserver(resize).observe(sticky);
  addEventListener('scroll', () => { st.target = scrollTarget(); invalidate(); }, { passive: true });
  new IntersectionObserver(es => { st.visible = es[0].isIntersecting; if (st.visible) invalidate(); }).observe(sticky);
  // Sideways scrolling (trackpads, shift+wheel, horizontal swipes) drives along the row like vertical scrolling.
  sticky.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    scrollBy(0, e.deltaX * (e.deltaMode === 1 ? 32 : 1));
  }, { passive: false });
  let touch = null;
  sticky.addEventListener('touchstart', e => { const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY, axis: null }; }, { passive: true });
  sticky.addEventListener('touchmove', e => {
    if (!touch) return;
    const t = e.touches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    if (!touch.axis && Math.hypot(dx, dy) > 8) touch.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (touch.axis === 'x') { e.preventDefault(); scrollBy(0, -dx * 1.4); touch.x = t.clientX; touch.y = t.clientY; }
  }, { passive: false });
  sticky.addEventListener('touchend', () => { touch = null; }, { passive: true });

  /* ---------- hover + select (tight boxes so near cars don't steal far ones) ---------- */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let pendingMove = null;
  const cv = renderer.domElement;
  cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { pendingMove = e; invalidate(); } });
  cv.addEventListener('pointerleave', () => { pendingMove = null; setHover(null); });
  cv.addEventListener('click', e => { const i = hitTest(e); if (i != null) select(i); });
  function hitTest(e) {
    const r = cv.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(pick.children, false).find(x => !st.cars[x.object.userData.index].hidden);
    return h ? h.object.userData.index : null;
  }
  function setHover(i) {
    if (st.hover === i) return;
    st.hover = i;
    st.cars.forEach((o, k) => o.label.classList.toggle('is-hover', k === i));
    cv.style.cursor = i == null ? '' : 'pointer';
    invalidate();
  }
  function select(i) { const o = st.cars[i]; if (o && !o.hidden) onSelect(o.c); }

  /* ---------- render on demand ---------- */
  const v = new THREE.Vector3();
  function invalidate() { if (!st.raf && st.visible && st.ready) st.raf = requestAnimationFrame(frame); }
  function frame() {
    st.raf = 0;
    if (pendingMove) { setHover(hitTest(pendingMove)); pendingMove = null; }
    let moving = false;
    const dz = st.target - st.z;
    st.z = reduce ? st.target : st.z + dz * 0.12;
    if (Math.abs(dz) > 0.001) moving = true; else st.z = st.target;
    st.cars.forEach((o, i) => {
      const goal = i === st.hover ? 1 : 0;
      o.lift = reduce ? goal : o.lift + (goal - o.lift) * 0.18;
      if (Math.abs(goal - o.lift) > 0.002) moving = true; else o.lift = goal;
      o.car.position.y = o.lift * 0.28;
      o.car.position.z = o.pull || 0;
      o.car.scale.setScalar(1 + o.lift * 0.04);
      const shadow = o.car.children[o.car.children.length - 1];
      shadow.position.y = 0.004 - o.lift * 0.28; shadow.material.opacity = 1 - o.lift * 0.4;
    });
    placeCamera();
    renderer.render(scene, camera);
    const w = cv.clientWidth, h = cv.clientHeight;
    st.cars.forEach(o => {
      v.set(o.root.position.x, proto.size.y + 0.42 + o.lift * 0.28, o.root.position.z + 0.3).project(camera);
      const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
      const show = v.z < 1 && !o.hidden && x > -150 && x < w + 150 && y > 150;
      const half = (o.lw || (o.lw = o.label.offsetWidth || 200)) / 2 + 8, lx = Math.min(w - half, Math.max(half, x));   // keep cards on screen
      o.label.style.transform = `translate3d(${lx.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-100%)`;
      o.label.style.opacity = show ? '1' : '0';
      o.label.style.pointerEvents = show ? 'auto' : 'none';
    });
    if (moving) invalidate();
  }

  /* ---------- hand-off to the listing engine ---------- */
  // The lot camera expressed in this car's own space, plus the full lot rect: frame 0 of the flight.
  function poseFor(id) {
    const o = st.cars.find(x => x.c.id === id); if (!o) return null;
    return {
      v: PULL_V,
      rect: () => { const r = cv.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; },
      cam: () => {
        o.car.updateMatrixWorld(true);
        const inv = o.car.matrixWorld.clone().invert();
        return { pos: camera.position.clone().applyMatrix4(inv), target: look.clone().applyMatrix4(inv), fov: camera.fov };
      }
    };
  }
  // Drive the car straight out of its bay (in the lot itself, so the car in front still hides it correctly)
  // until it's clear of its neighbours; the flight takes over from there. parkIn() is the reverse.
  // Out: starts from rest and is still moving at full speed when the flight takes over (which keeps the
  // momentum). In: arrives at full speed from the flight and brakes to a stop in the bay.
  const PULL = 3.7, PULL_MS = 700, PULL_V = PULL * Math.PI / 2 / (PULL_MS / 1000);   // m/s at the hand-off
  function drive(id, curve) {
    const o = st.cars.find(x => x.c.id === id); if (!o) return Promise.resolve();
    if (reduce) { o.pull = curve(1); invalidate(); return Promise.resolve(); }
    return new Promise(res => {
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / PULL_MS);
        o.pull = curve(k);
        o.car.position.z = o.pull; placeCamera(); renderer.render(scene, camera);
        if (k < 1) requestAnimationFrame(step); else { invalidate(); res(); }
      };
      requestAnimationFrame(step);
    });
  }
  const pullOut = id => drive(id, k => PULL * (1 - Math.cos(k * Math.PI / 2)));
  const parkIn = id => drive(id, k => PULL * (1 - Math.sin(k * Math.PI / 2)));
  function setPull(id, v) { const o = st.cars.find(x => x.c.id === id); if (o) { o.pull = v; o.car.position.z = v; } }
  function hide(id, on) {
    const o = st.cars.find(x => x.c.id === id); if (!o) return;
    o.hidden = on; o.car.visible = !on;
    // Render immediately so the parked copy disappears/appears on the same frame as the flight.
    placeCamera(); renderer.render(scene, camera); invalidate();
  }

  const ready = loaded.then(() => { st.ready = true; resize(); });
  return { ready, setCars: list => ready.then(() => setCars(list)), poseFor, hide, pullOut, parkIn, setPull, invalidate };
}

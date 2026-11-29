/* Inventory "lot" view: the camera drives down a lane between two rows of diagonally parked cars.
   Performance: a separate exterior-only model (~32k triangles, ~0.5 MB) is shared by every car,
   frames render only while something is moving (scroll, hover, resize), and labels are plain DOM. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MODEL } from './car3d.js';

const LOT_URL = 'assets/models/model3-lot.glb';
const SPACING = 3.6, ROW_X = 3.7, FOV = 38;
const lerp = (a, b, k) => a + (b - a) * k;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function mountLot(section, { onSelect, describe }) {
  const sticky = section.querySelector('[data-lot-sticky]');
  const labelsEl = section.querySelector('[data-lot-labels]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(hover: none)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: !coarse, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, coarse ? 1.5 : 1.75));
  renderer.setClearColor(0x060708, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  sticky.prepend(renderer.domElement);
  renderer.domElement.className = 'lot-canvas';

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x060708, 14, 34);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.85;
  scene.add(new THREE.HemisphereLight(0xbfd4e6, 0x080808, 0.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(-4, 9, 6); scene.add(sun);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 80);

  const st = { cars: [], slots: [], proto: null, paintMats: new Map(), target: 0, z: 0, hover: null, dirty: true, raf: 0, visible: true, len: 0, start: 6, end: 6, ready: false };
  const ground = buildGround(); scene.add(ground);
  const pick = new THREE.Group(); scene.add(pick);

  /* ---------- ground: asphalt, diagonal bay lines, lane arrows, light pools ---------- */
  function buildGround() {
    const g = new THREE.Group();
    const c = document.createElement('canvas'); c.width = 512; c.height = 2048;
    const x = c.getContext('2d');
    x.fillStyle = '#0d0f11'; x.fillRect(0, 0, 512, 2048);
    for (let i = 0; i < 9000; i++) { const v = 14 + Math.random() * 12 | 0; x.fillStyle = `rgb(${v},${v + 1},${v + 3})`; x.fillRect(Math.random() * 512, Math.random() * 2048, 2, 2); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(3, 3); tex.anisotropy = 4;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(60, 200), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0 }));
    plane.rotation.x = -Math.PI / 2; plane.position.z = -80; g.add(plane);
    g.userData.lines = new THREE.Group(); g.add(g.userData.lines);
    return g;
  }
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd9dde2, transparent: true, opacity: 0.55, fog: true });
  const laneMat = new THREE.MeshBasicMaterial({ color: 0x38d6ff, transparent: true, opacity: 0.35, fog: true });
  const poolTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 2, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const shadowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,.85)'); gr.addColorStop(.6, 'rgba(0,0,0,.4)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();

  function paintLines(n) {
    const L = ground.userData.lines; L.clear();
    const rows = Math.max(1, Math.ceil(n / 2)) + 2;
    for (let i = -1; i <= rows; i++) {
      [-1, 1].forEach(side => {
        // Diagonal bay dividers between slots.
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 5.2), lineMat);
        m.rotation.x = -Math.PI / 2; m.rotation.z = side * Math.PI / 4;
        m.position.set(side * rowX(), 0.01, -(i * SPACING) + SPACING / 2); L.add(m);
      });
    }
    for (let i = -1; i <= rows * 1.6; i++) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.4), laneMat);
      d.rotation.x = -Math.PI / 2; d.position.set(0, 0.012, -i * 2.6); L.add(d);
    }
  }

  /* ---------- load the light lot model ---------- */
  const loaded = new Promise((res, rej) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(LOT_URL, gltf => {
    const car = gltf.scene; car.rotation.y = MODEL.yaw;
    const holder = new THREE.Group(); holder.add(car);
    let box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    holder.scale.setScalar(MODEL.length / Math.max(size.x, size.z));
    box = new THREE.Box3().setFromObject(holder);
    const c = box.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -box.min.y, -c.z);
    const proto = new THREE.Group(); proto.add(holder);
    box = new THREE.Box3().setFromObject(proto);
    st.size = box.getSize(new THREE.Vector3()); st.radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    car.traverse(o => {
      if (!o.isMesh) return;
      const m = o.material, n = m.name || '';
      const fx = MODEL.fixes && MODEL.fixes[n];
      if (fx) { Object.entries(fx).forEach(([k, v]) => { if (k === 'color') m.color.set(v); else m[k] = v; }); m.needsUpdate = true; }
      if (/^glass/.test(n)) { m.transparent = false; m.opacity = 1; m.color.set('#07090b'); m.roughness = 0.06; m.metalness = 0.2; m.envMapIntensity = 0.5; m.depthWrite = true; m.map = null; m.alphaMap = null; m.needsUpdate = true; }  // exterior-only model: tinted, opaque glass
      if (MODEL.paint.test(n)) o.userData.paint = true;
      if (MODEL.calipers.test(n)) o.userData.caliper = true;
    });
    st.proto = proto; res();
  }, undefined, rej));

  function makeCar(c) {
    const g = st.proto.clone(true);
    const p = String(c.paint || '').toLowerCase();
    const paint = new THREE.MeshPhysicalMaterial({ color: /^#[0-9a-f]{6}$/i.test(c.paintHex || '') ? c.paintHex : '#9aa1a8', metalness: /pearl|white/.test(p) ? 0.08 : /solid/.test(p) ? 0 : 0.7, roughness: /pearl|white|solid/.test(p) ? 0.36 : 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 0.8 });
    const cal = new THREE.MeshStandardMaterial({ color: /^P/i.test(c.trim || '') || String(c.calipers).toLowerCase() === 'red' ? '#b5121b' : '#4b4e53', roughness: 0.4 });
    g.traverse(o => { if (o.isMesh && o.userData.paint) o.material = paint; else if (o.isMesh && o.userData.caliper) o.material = cal; });
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(st.size.x * 1.5, st.size.z * 1.25), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.012; g.add(sh);
    return g;
  }

  /* ---------- layout ---------- */
  const portrait = () => camera.aspect < 0.8;
  const rowX = () => (portrait() ? 2.75 : ROW_X);
  function setCars(list) {
    st.list = list;
    st.cars.forEach(o => { scene.remove(o.root); scene.remove(o.pool); o.label.remove(); });
    pick.clear(); st.cars = []; st.hover = null;
    labelsEl.innerHTML = '';
    list.forEach((c, i) => {
      const side = i % 2 === 0 ? -1 : 1, slot = Math.floor(i / 2);
      const root = new THREE.Group();
      const car = makeCar(c); root.add(car);
      root.position.set(side * rowX(), 0, -slot * SPACING);
      root.rotation.y = side < 0 ? Math.PI / 4 : -Math.PI / 4;   // backed in, nose angled toward the lane and the camera
      scene.add(root);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      pool.rotation.x = -Math.PI / 2; pool.position.set(root.position.x, 0.008, root.position.z); scene.add(pool);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(st.size.x, st.size.y * 1.3, st.size.z), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.set(root.position.x, st.size.y * 0.65, root.position.z); hit.rotation.y = root.rotation.y;
      hit.userData.index = i; pick.add(hit); hit.updateMatrixWorld();
      const label = document.createElement('button');
      label.type = 'button'; label.className = 'lot-label'; label.dataset.id = c.id;
      label.innerHTML = describe(c);
      label.addEventListener('click', () => select(i));
      label.addEventListener('pointerenter', () => setHover(i));
      label.addEventListener('pointerleave', () => setHover(null));
      labelsEl.appendChild(label);
      st.cars.push({ c, root, car, pool, hit, label, lift: 0, hidden: false });
    });
    const slots = Math.max(1, Math.ceil(list.length / 2));
    st.start = 9.5; st.end = -(slots - 1) * SPACING + 4.2;
    st.len = Math.max(0, st.start - st.end);
    section.style.setProperty('--lot-scroll', Math.round(st.len * 140) + 'px');
    section.classList.toggle('is-empty', !list.length);
    paintLines(list.length);
    st.z = st.target = scrollTarget();
    invalidate();
  }

  /* ---------- camera + scroll ---------- */
  function scrollTarget() {
    const r = section.getBoundingClientRect(), travel = Math.max(1, section.offsetHeight - innerHeight);
    const p = Math.min(1, Math.max(0, -r.top / travel));
    return lerp(st.start, st.end, p);
  }
  function placeCamera() {
    if (portrait()) {                         // phones: higher and further back so both rows fit
      camera.position.set(0, 3.2, st.z + 2);
      camera.lookAt(0, 0.9, st.z - 10);
      return;
    }
    camera.position.set(0, 2.7, st.z);
    camera.lookAt(0, 0.75, st.z - 12);
  }
  function resize() {
    const w = sticky.clientWidth, h = sticky.clientHeight; if (!w || !h) return;
    const was = portrait();
    renderer.setSize(w, h, false); camera.aspect = w / h;
    camera.fov = portrait() ? 50 : FOV; camera.updateProjectionMatrix();
    if (was !== portrait() && st.list) setCars(st.list); else invalidate();
  }
  new ResizeObserver(resize).observe(sticky);
  addEventListener('scroll', () => { st.target = scrollTarget(); invalidate(); }, { passive: true });
  new IntersectionObserver(es => { st.visible = es[0].isIntersecting; if (st.visible) invalidate(); }).observe(sticky);

  /* ---------- hover + select ---------- */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let pendingMove = null;
  renderer.domElement.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { pendingMove = e; invalidate(); } });
  renderer.domElement.addEventListener('pointerleave', () => { pendingMove = null; setHover(null); });
  renderer.domElement.addEventListener('click', e => { const i = hitTest(e); if (i != null) select(i); });
  function hitTest(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(pick.children, false)[0];
    return h ? h.object.userData.index : null;
  }
  function setHover(i) {
    if (st.hover === i) return;
    st.hover = i;
    st.cars.forEach((o, k) => o.label.classList.toggle('is-hover', k === i));
    renderer.domElement.style.cursor = i == null ? '' : 'pointer';
    invalidate();
  }
  function select(i) { const o = st.cars[i]; if (o && !o.hidden) onSelect(o.c); }

  /* ---------- render on demand ---------- */
  const v = new THREE.Vector3();
  function invalidate() { st.dirty = true; if (!st.raf && st.visible && st.ready) st.raf = requestAnimationFrame(frame); }
  function frame() {
    st.raf = 0;
    if (pendingMove) { setHover(hitTest(pendingMove)); pendingMove = null; }
    let moving = false;
    const dz = st.target - st.z;
    st.z = reduce ? st.target : st.z + dz * 0.12;
    if (Math.abs(dz) > 0.002) moving = true; else st.z = st.target;
    st.cars.forEach((o, i) => {
      const goal = i === st.hover ? 1 : 0;
      o.lift = reduce ? goal : o.lift + (goal - o.lift) * 0.16;
      if (Math.abs(goal - o.lift) > 0.002) moving = true; else o.lift = goal;
      o.car.position.y = o.lift * 0.32;
      o.car.scale.setScalar(1 + o.lift * 0.05);
      o.car.children[o.car.children.length - 1].position.y = 0.012 - o.lift * 0.32;  // keep the shadow on the ground
      o.car.children[o.car.children.length - 1].material.opacity = 1 - o.lift * 0.45;
      o.pool.material.opacity = 0.7 + o.lift * 0.9;
    });
    placeCamera();
    renderer.render(scene, camera);
    // Stats float above each car.
    const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
    // Only the nearest few cars carry a label, so the lot never fills with overlapping cards.
    const near = st.cars.filter(o => !o.hidden && o.root.position.z < st.z + 1).sort((a, b) => camera.position.distanceTo(a.root.position) - camera.position.distanceTo(b.root.position)).slice(0, 4);
    st.cars.forEach(o => {
      v.set(o.root.position.x, st.size.y + 0.55 + o.lift * 0.32, o.root.position.z).project(camera);
      const behind = v.z > 1, x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
      const dist = camera.position.distanceTo(o.root.position);
      const show = !behind && !o.hidden && near.includes(o) && x > -120 && x < w + 120 && y > 150 && dist < 17;
      const half = (o.lw || (o.lw = o.label.offsetWidth || 200)) / 2 + 8, lx = Math.min(w - half, Math.max(half, x));  // keep cards on screen
      o.label.style.transform = `translate3d(${lx.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-100%) scale(${Math.max(0.62, Math.min(1, 9 / dist)).toFixed(3)})`;
      o.label.style.opacity = show ? String(Math.min(1, (17 - dist) / 4)) : '0';
      o.label.style.pointerEvents = show ? 'auto' : 'none';
      o.label.style.zIndex = String(100 - Math.round(dist));
    });
    if (moving) invalidate();
  }

  /* ---------- hand-off to the full-detail flight ---------- */
  function poseFor(id) {
    const o = st.cars.find(x => x.c.id === id); if (!o) return null;
    const rect = () => {
      const r = renderer.domElement.getBoundingClientRect();
      const ctr = new THREE.Vector3(o.root.position.x, st.size.y * 0.42 + o.car.position.y, o.root.position.z);
      const d = camera.position.distanceTo(ctr);
      const p = ctr.clone().project(camera);
      const cx = r.left + (p.x + 1) / 2 * r.width, cy = r.top + (1 - p.y) / 2 * r.height;
      const vf = THREE.MathUtils.degToRad(camera.fov);
      const projR = (st.radius / d) / Math.tan(vf / 2) * (r.height / 2);
      const hh = 2 * projR * 0.86 / Math.cos(THREE.MathUtils.degToRad(30) / 2), ww = hh * 1.6;
      return { x: cx - ww / 2, y: cy - hh / 2, w: ww, h: hh };
    };
    // Where the lot camera sits relative to the car's nose, in the detail engine's convention.
    const off = camera.position.clone().sub(o.root.position);
    const az = Math.atan2(off.x, off.z) - o.root.rotation.y;
    const el = Math.asin(Math.min(1, Math.max(-1, (off.y - st.size.y * 0.42) / off.length())));
    return { rect, az, el };
  }
  function hide(id, on) { const o = st.cars.find(x => x.c.id === id); if (o) { o.hidden = on; o.root.visible = !on; invalidate(); } }

  const ready = loaded.then(() => { st.ready = true; resize(); });
  return { ready, setCars: list => ready.then(() => setCars(list)), poseFor, hide, invalidate };
}

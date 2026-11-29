/* Real-time 3D car engine for the inventory.
   One WebGL renderer does everything: renders each listing's card image, flies the live car from its
   card into the listing view (spinning, lighting up, reflections updating every frame), then hands the
   same canvas to the listing stage for orbit controls. Swap the model by editing MODEL below. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const MODEL = window.EEV_MODEL || {
  url: 'assets/models/model3.glb',
  length: 4.69,                                  // metres, bumper to bumper
  yaw: Math.PI,                                  // radians to turn the file so the nose points at +Z
  paint: /^primary$/,                            // material names (exact file names) recoloured per listing
  calipers: /^hub_r[fb]\.0$/,
  seats: /^Seat_Leather_white/,
  trim: /^Putih/,                                // headliner, pillars and door panels
  // Per-material corrections for this file (its wheel textures render white in three.js).
  fixes: {
    'wheels.3': { color: '#121212', roughness: 0.92, metalness: 0, map: null },
    'wheels.2': { color: '#161616', roughness: 0.9, metalness: 0, map: null },
    'wheels.6': { color: '#8e9297', roughness: 0.32, metalness: 0.85, map: null },
    'wheels.4': { color: '#2a2c2f', roughness: 0.6, metalness: 0.4, map: null },
    'hub_rf.0': { map: null }, 'hub_rb.0': { map: null }
  },
  // Driver's eye and look-at point in car space (metres; nose +Z, driver's side +X, ground at 0).
  interior: { eye: [0.36, 1.13, -0.12], look: [0.3, 0.95, 1.6], fov: 64 },
  lights: /front_light|rear_light|light_pantulan|pantulans|breaklight|^LCDs|light_night/,
  credit: '3D model: <a href="https://sketchfab.com/3d-models/tesla-2018-model-3-5ef9b845aaf44203b6d04e2c677e444f" target="_blank" rel="noopener">Tesla 2018 Model 3</a> by Ameer Studio, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>'
};
const DRACO = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/';
const FOV = 30, CARD_AZ = 0.78, CARD_EL = 0.16, STAGE_EL = 0.13; // camera azimuth around the car: 0 = nose-on, PI/2 = driver's side
const INTERIOR = { black: '#141414', white: '#d8d5ce', cream: '#d8d5ce', tan: '#8a5a36', grey: '#56585c', gray: '#56585c' };
const ease = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = k => 1 - Math.pow(1 - k, 3);
const lerp = (a, b, k) => a + (b - a) * k;
const frame = () => new Promise(r => requestAnimationFrame(r));

/* ---------- shared by the listing engine and the parking lot (so both render the car identically) ---------- */
// Normalise the file (nose +Z, centred, wheels on y = 0) and collect the materials a listing recolours.
export function prepareCar(scene3d) {
  const car = scene3d;
  car.rotation.y = MODEL.yaw;
  const holder = new THREE.Group(); holder.add(car);
  let box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  holder.scale.setScalar(MODEL.length / Math.max(size.x, size.z));
  box = new THREE.Box3().setFromObject(holder);
  const c = box.getCenter(new THREE.Vector3());
  holder.position.set(-c.x, -box.min.y, -c.z);
  const wrap = new THREE.Group(); wrap.add(holder);
  box = new THREE.Box3().setFromObject(wrap);
  const sz = box.getSize(new THREE.Vector3());
  const mats = { paint: [], calipers: [], seats: [], trim: [], lights: [] };
  const seen = new Set();
  car.traverse(o => {
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    list.forEach((m, i) => {
      if (!m) return;
      const n = m.name || '';
      if (MODEL.paint.test(n)) {
        if (!mats.paint[0]) mats.paint.push(new THREE.MeshPhysicalMaterial({ name: n, color: m.color, metalness: 0.6, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.2 }));
        if (Array.isArray(o.material)) o.material[i] = mats.paint[0]; else o.material = mats.paint[0];
        return;
      }
      if (seen.has(m)) return; seen.add(m);
      const fx = MODEL.fixes && MODEL.fixes[n];
      if (fx) { Object.entries(fx).forEach(([k, v]) => { if (k === 'color') m.color.set(v); else m[k] = v; }); m.needsUpdate = true; }
      if (MODEL.calipers.test(n)) mats.calipers.push(m);
      else if (MODEL.seats.test(n)) mats.seats.push(m);
      else if (MODEL.trim && MODEL.trim.test(n)) mats.trim.push(m);
      if (MODEL.lights.test(n) && m.emissive) { m.userData.e0 = m.emissiveIntensity || 1; if (m.emissive.getHex() === 0) m.emissive.set(0xffffff); mats.lights.push(m); }
    });
  });
  return { root: wrap, holder, mats, size: sz, height: sz.y, radius: box.getBoundingSphere(new THREE.Sphere()).radius };
}
// Paint, calipers, seats and trim for one listing.
export function applyLook(mats, c) {
  const p = String(c.paint || '').toLowerCase();
  const metal = /pearl|white/.test(p) ? 0.08 : /solid/.test(p) ? 0 : 0.7;
  const rough = /pearl|white|solid/.test(p) ? 0.22 : 0.34;
  const col = /^#[0-9a-f]{6}$/i.test(c.paintHex || '') ? c.paintHex : '#9aa1a8';
  mats.paint.forEach(m => { m.color.set(col); m.metalness = metal; m.roughness = rough; });
  const cal = c.calipers ? ({ red: '#b5121b', black: '#121314' }[String(c.calipers).toLowerCase()] || '#4b4e53') : (/^P/i.test(c.trim || '') ? '#b5121b' : '#4b4e53');
  mats.calipers.forEach(m => m.color && m.color.set(cal));
  const seat = /^#[0-9a-f]{6}$/i.test(c.interiorHex || '') ? c.interiorHex : (INTERIOR[String(c.interior || '').toLowerCase()] || null);
  if (seat) mats.seats.forEach(m => m.color && m.color.set(seat));
  const trim = { black: '#2b2b2d', white: '#dcd9d2', cream: '#dcd9d2', tan: '#d2cbbd', grey: '#4f5154', gray: '#4f5154' }[String(c.interior || '').toLowerCase()] || '#2b2b2d';
  mats.trim.forEach(m => m.color && m.color.set(trim));
}
// 0 = asleep (card), 1 = alive (listing). The lot shows cars at LOT_ALIVE so flights start on the same light.
export const LOT_ALIVE = 0.55;
export function applyAlive({ scene, renderer, key, lights }, k) {
  scene.environmentIntensity = lerp(0.7, 1.25, k);
  renderer.toneMappingExposure = lerp(0.92, 1.06, k);
  key.intensity = lerp(1.0, 1.6, k);
  const l = Math.max(0, (k - 0.55) / 0.45);
  lights.forEach(m => { m.emissiveIntensity = (m.userData.e0 || 1) * lerp(0.15, 3.2, l); });
}
export function contactShadow(w, d) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'), g = x.createRadialGradient(128, 128, 6, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(0.5, 'rgba(0,0,0,.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.004; m.renderOrder = -1;
  return m;
}
export const KEY_LIGHT = [4, 7, 5];
export const ENV_SIGMA = 0.035;

export function createCar3D() {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.autoClear = false;
  const canvas = renderer.domElement;
  canvas.className = 'gl-car';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), ENV_SIGMA).texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(...KEY_LIGHT); scene.add(key);
  const camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.05, 200);
  const rig = new THREE.Group(); scene.add(rig);           // spins; holds car + contact shadow
  const state = { ready: null, car: null, radius: 2.6, height: 1.45, mats: { paint: [], calipers: [], seats: [], trim: [], lights: [] }, alive: 0, mode: 'idle', stage: null, controls: null, raf: 0 };

  /* ---------- loading ---------- */
  state.ready = new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO));
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(MODEL.url, gltf => {
      const P = prepareCar(gltf.scene);
      rig.add(P.root);
      state.height = P.height; state.radius = P.radius;
      rig.add(contactShadow(P.size.x * 1.25, P.size.z * 1.35));
      state.mats = P.mats;
      const car = gltf.scene;
      state.car = car;
      renderer.compile(scene, camera);
      resolve();
    }, undefined, reject);
  });

  const dress = c => applyLook(state.mats, c);
  function setAlive(k) { state.alive = k; applyAlive({ scene, renderer, key, lights: state.mats.lights }, k); }

  /* ---------- camera ---------- */
  const target = () => new THREE.Vector3(0, state.height * 0.42, 0);
  function place(aspect, az, el, fill) {
    camera.aspect = aspect; camera.fov = FOV; camera.updateProjectionMatrix();
    const v = THREE.MathUtils.degToRad(FOV), h = 2 * Math.atan(Math.tan(v / 2) * aspect);
    const dist = (state.radius * fill) / Math.sin(Math.min(v, h) / 2);
    const t = target();
    camera.position.set(t.x + Math.sin(az) * Math.cos(el) * dist, t.y + Math.sin(el) * dist, t.z + Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(t);
    return dist;
  }
  const CARD_FILL = 0.86, STAGE_FILL = 1.0;
  function frameFor(aspect, az, el, fill) {
    const v = THREE.MathUtils.degToRad(FOV), h = 2 * Math.atan(Math.tan(v / 2) * aspect);
    const dist = (state.radius * fill) / Math.sin(Math.min(v, h) / 2), t = target();
    return { pos: new THREE.Vector3(t.x + Math.sin(az) * Math.cos(el) * dist, t.y + Math.sin(el) * dist, t.z + Math.cos(az) * Math.cos(el) * dist), target: t, fov: FOV };
  }
  // Blend two camera views (position orbits around the moving look-at point) and apply to the camera.
  const _s0 = new THREE.Spherical(), _s1 = new THREE.Spherical(), _v = new THREE.Vector3();
  function blendCamera(A, B, e, aspect) {
    const t = A.target.clone().lerp(B.target, e);
    _s0.setFromVector3(_v.copy(A.pos).sub(A.target)); _s1.setFromVector3(_v.copy(B.pos).sub(B.target));
    let dth = _s1.theta - _s0.theta; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
    const sp = new THREE.Spherical(lerp(_s0.radius, _s1.radius, e), lerp(_s0.phi, _s1.phi, e), _s0.theta + dth * e);
    camera.position.copy(t).add(_v.setFromSpherical(sp));
    camera.fov = lerp(A.fov, B.fov, e); camera.aspect = aspect; camera.updateProjectionMatrix();
    camera.lookAt(t);
  }
  // Lot flights: frame 0 uses the parking lot's own camera (in this car's space), so the hand-off is exact.
  async function flyCamIn(pose, stageEl) {
    toFixed();
    const a = pose.rect(), A = pose.cam(), t0 = performance.now();
    rig.rotation.y = 0; rig.position.y = 0;
    for (;;) {
      const k = Math.min(1, (performance.now() - t0) / FLIGHT), e = ease(k), b = rectOf(stageEl);
      const r = { x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e), w: lerp(a.w, b.w, e), h: lerp(a.h, b.h, e) };
      rig.rotation.y = -Math.PI * 2 * (1 - e);
      // Carry the pull-out's momentum: the car keeps rolling forward and eases off as the flight takes over.
      const ts = (performance.now() - t0) / 1000;
      rig.position.z = (pose.v || 0) * DRIFT * (1 - Math.exp(-ts / DRIFT)) * (1 - e);
      setAlive(lerp(LOT_ALIVE, 1, e));
      blendCamera(A, frameFor(b.w / b.h, CARD_AZ, STAGE_EL, STAGE_FILL), e, r.w / r.h);
      draw(r);
      if (k >= 1) break;
      await frame();
    }
    rig.rotation.y = 0; rig.position.z = 0;
    attach(stageEl);
  }
  // From the driver's seat straight back to the parking spot in one motion: the camera rises out through
  // the glass roof while the car shrinks, spins back the other way and lands where it was parked.
  async function flyInsideOut(pose) {
    const from = rectOf(state.stage);
    const p0 = camera.position.clone(), t0v = (state.controls ? state.controls.target : target()).clone(), f0 = camera.fov;
    const yaw0 = rig.rotation.y, yawEnd = Math.round(yaw0 / (Math.PI * 2)) * Math.PI * 2 - Math.PI * 2;
    toFixed(); state.stage = null; state.inside = false;
    const DUR = 2300, t0 = performance.now(), up = state.height + 1.8;
    for (;;) {
      const k = Math.min(1, (performance.now() - t0) / DUR), e = ease(k), u = 1 - e, b = pose.rect(), B = pose.cam();
      const r = { x: lerp(from.x, b.x, e), y: lerp(from.y, b.y, e), w: lerp(from.w, b.w, e), h: lerp(from.h, b.h, e) };
      const ctrl = new THREE.Vector3((p0.x + B.pos.x) * 0.35, Math.max(up, B.pos.y + 1), (p0.z + B.pos.z) * 0.35);
      camera.position.set(u * u * p0.x + 2 * u * e * ctrl.x + e * e * B.pos.x, u * u * p0.y + 2 * u * e * ctrl.y + e * e * B.pos.y, u * u * p0.z + 2 * u * e * ctrl.z + e * e * B.pos.z);
      const tl = t0v.clone().lerp(B.target, ease(Math.min(1, k * 1.25)));
      camera.fov = lerp(f0, B.fov, e); camera.aspect = r.w / r.h; camera.updateProjectionMatrix();
      camera.lookAt(tl);
      rig.rotation.y = lerp(yaw0, yawEnd, ease(Math.max(0, (k - 0.25) / 0.75)));   // spin starts once we're clear of the cabin
      const left = Math.max(0, DUR - (performance.now() - t0)) / 1000;
      rig.position.z = (pose.v || 0) * DRIFT * (1 - Math.exp(-left / DRIFT)) * e;      // arrive rolling, like the normal return
      setAlive(lerp(1, LOT_ALIVE, e));
      draw(r);
      if (k >= 1) break;
      await frame();
    }
    rig.rotation.y = 0; rig.position.z = 0;
    canvas.remove();
  }
  async function flyCamOut(pose) {
    const from = rectOf(state.stage);
    const A = { pos: camera.position.clone(), target: (state.controls ? state.controls.target : target()).clone(), fov: camera.fov };
    const yaw0 = rig.rotation.y, yawEnd = Math.round(yaw0 / (Math.PI * 2)) * Math.PI * 2 - Math.PI * 2;
    toFixed(); state.stage = null;
    const t0 = performance.now();
    for (;;) {
      const k = Math.min(1, (performance.now() - t0) / FLIGHT), e = ease(k), b = pose.rect();
      const r = { x: lerp(from.x, b.x, e), y: lerp(from.y, b.y, e), w: lerp(from.w, b.w, e), h: lerp(from.h, b.h, e) };
      rig.rotation.y = lerp(yaw0, yawEnd, e);
      const left = Math.max(0, FLIGHT - (performance.now() - t0)) / 1000;            // seconds until the hand-off
      rig.position.z = (pose.v || 0) * DRIFT * (1 - Math.exp(-left / DRIFT)) * e;    // roll in toward the bay at full speed
      setAlive(lerp(1, LOT_ALIVE, e));
      blendCamera(A, pose.cam(), e, r.w / r.h);
      draw(r);
      if (k >= 1) break;
      await frame();
    }
    rig.rotation.y = 0; rig.position.z = 0;
    canvas.remove();
  }

  function draw(rect) {
    // rect in CSS px relative to the canvas. Clear everything, then render only inside rect.
    renderer.setScissorTest(false); renderer.clear();
    if (rect) {
      const H = canvas.clientHeight;
      renderer.setViewport(rect.x, H - rect.y - rect.h, rect.w, rect.h);
      renderer.setScissor(rect.x, H - rect.y - rect.h, rect.w, rect.h);
      renderer.setScissorTest(true);
    }
    renderer.render(scene, camera);
  }

  /* ---------- card images ---------- */
  async function snapshot(c, w, h) {
    await state.ready;
    stopLoop();
    const prevParent = canvas.parentNode;
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    Object.assign(canvas.style, { width: w + 'px', height: h + 'px' });
    dress(c); setAlive(0); rig.rotation.y = 0;
    place(w / h, CARD_AZ, CARD_EL, CARD_FILL);
    renderer.setScissorTest(false); renderer.setViewport(0, 0, w, h); renderer.clear(); renderer.render(scene, camera);
    const url = canvas.toDataURL('image/png');
    if (!prevParent) canvas.removeAttribute('style');
    return url;
  }

  /* ---------- flight: card -> listing stage ---------- */
  function toFixed() {
    stopLoop();
    if (state.controls) { state.controls.dispose(); state.controls = null; }
    document.body.appendChild(canvas);
    canvas.className = 'gl-car gl-fly'; canvas.removeAttribute('style');
    renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight, false);
  }
  const rectOf = el => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

  // One shared curve for size and spin: the car starts turning gently, speeds up as it grows,
  // and both settle together as it lands. Out is the exact reverse, spinning the other way.
  const FLIGHT = 1900, DRIFT = 0.26;   // DRIFT: how long (s) the pull-out momentum takes to fade
  async function flyIn(c, fromEl, stageEl) {
    await state.ready;
    dress(c);
    state.inside = false;
    const stageRect = () => rectOf(stageEl);
    if (!fromEl || reduce) { setAlive(1); rig.rotation.y = 0; attach(stageEl); return; }
    if (fromEl.cam) return flyCamIn(fromEl, stageEl);
    toFixed();
    // `fromEl` is a card element, or a pose from the parking lot: { rect, az, el }.
    const pose = fromEl instanceof Element ? null : fromEl;
    const a = pose ? (typeof pose.rect === 'function' ? pose.rect() : pose.rect) : rectOf(fromEl), t0 = performance.now();
    const az0 = pose ? pose.az : CARD_AZ, el0 = pose ? pose.el : CARD_EL;
    let daz = CARD_AZ - az0; daz = Math.atan2(Math.sin(daz), Math.cos(daz));
    for (;;) {
      const k = Math.min(1, (performance.now() - t0) / FLIGHT), e = ease(k), b = stageRect();
      const r = { x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e), w: lerp(a.w, b.w, e), h: lerp(a.h, b.h, e) };
      rig.rotation.y = -Math.PI * 2 * (1 - e);
      rig.position.y = Math.sin(Math.PI * e) * 0.1 * state.height;
      setAlive(pose ? lerp(0.45, 1, e) : e);
      place(r.w / r.h, az0 + daz * e, lerp(el0, STAGE_EL, e), lerp(CARD_FILL, STAGE_FILL, e));
      draw(r);
      if (k >= 1) break;
      await frame();
    }
    rig.position.y = 0; rig.rotation.y = 0;
    attach(stageEl);
  }

  async function flyOut(toEl) {
    if (!state.stage) return;
    if (toEl && toEl.cam && !reduce) return state.inside ? flyInsideOut(toEl) : flyCamOut(toEl);
    if (state.inside) await interior(false, 900);
    const from = rectOf(state.stage), t = target();
    const off = camera.position.clone().sub(t);
    const az0 = Math.atan2(off.x, off.z), el0 = Math.asin(Math.min(1, Math.max(-1, off.y / off.length())));
    const yaw0 = rig.rotation.y, yawEnd = Math.round(yaw0 / (Math.PI * 2)) * Math.PI * 2 - Math.PI * 2;
    const fill0 = STAGE_FILL * off.length() / place(from.w / from.h, az0, el0, STAGE_FILL);
    toFixed(); state.stage = null;
    if (!toEl || reduce) { rig.rotation.y = 0; canvas.remove(); return; }
    const t0 = performance.now();
    const pose = toEl instanceof Element ? null : toEl;
    const azEnd = pose ? pose.az : CARD_AZ, elEnd = pose ? pose.el : CARD_EL;
    const target1 = () => pose ? (typeof pose.rect === 'function' ? pose.rect() : pose.rect) : rectOf(toEl);
    let daz = azEnd - az0; daz = Math.atan2(Math.sin(daz), Math.cos(daz));
    for (;;) {
      const k = Math.min(1, (performance.now() - t0) / FLIGHT), e = ease(k), b = target1();  // re-measured every frame
      const r = { x: lerp(from.x, b.x, e), y: lerp(from.y, b.y, e), w: lerp(from.w, b.w, e), h: lerp(from.h, b.h, e) };
      rig.rotation.y = lerp(yaw0, yawEnd, e);                        // reverse spin back into the card
      rig.position.y = Math.sin(Math.PI * e) * 0.1 * state.height;
      setAlive(pose ? lerp(1, 0.45, e) : 1 - e);
      place(r.w / r.h, az0 + daz * e, lerp(el0, elEnd, e), lerp(fill0, CARD_FILL, e));
      draw(r);
      if (k >= 1) break;
      await frame();
    }
    rig.position.y = 0; rig.rotation.y = 0;
    canvas.remove();
  }

  /* ---------- listing stage (interactive) ---------- */
  function exteriorControls(dist) {
    const ctl = state.controls;
    ctl.target.copy(target()); ctl.enableZoom = true; ctl.enableRotate = true;
    ctl.minDistance = dist * 0.55; ctl.maxDistance = dist * 1.6;
    ctl.minPolarAngle = 0.25; ctl.maxPolarAngle = Math.PI / 2 - 0.04;
    ctl.minAzimuthAngle = -Infinity; ctl.maxAzimuthAngle = Infinity;
    ctl.rotateSpeed = 0.7;
  }
  function attach(stageEl) {
    state.stage = stageEl;
    stageEl.prepend(canvas);
    canvas.className = 'gl-car gl-stage'; canvas.removeAttribute('style');
    fitStage();
    const dist = place(stageEl.clientWidth / stageEl.clientHeight, CARD_AZ, STAGE_EL, STAGE_FILL);
    state.extDist = dist;
    setAlive(1);
    // Controls listen on the canvas only, so the view buttons above it still receive clicks.
    const ctl = new OrbitControls(camera, canvas);
    ctl.enableDamping = true; ctl.dampingFactor = 0.08; ctl.enablePan = false; ctl.zoomSpeed = 0.8;
    ctl.addEventListener('start', () => { if (!state.busy) state.tween = null; });
    state.controls = ctl;
    exteriorControls(dist);
    ctl.update();
    draw(null);
    startLoop();
  }
  function fitStage() {
    if (!state.stage) return;
    const w = state.stage.clientWidth, h = state.stage.clientHeight; if (!w || !h) return;
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  addEventListener('resize', () => { if (state.stage) fitStage(); });

  function startLoop() {
    stopLoop();
    const tick = now => {
      state.raf = requestAnimationFrame(tick);
      if (state.tween) state.tween(performance.now());
      else if (state.controls) state.controls.update();
      draw(null);
    };
    state.raf = requestAnimationFrame(tick);
  }
  function stopLoop() { cancelAnimationFrame(state.raf); state.raf = 0; }
  const run = (dur, step) => new Promise(res => {
    const t0 = performance.now();
    state.tween = now => { const k = Math.min(1, (now - t0) / dur); step(k); if (k >= 1) { state.tween = null; res(); } };
  });

  // Preset views and a full spin, animated in the stage.
  function view(name) {
    if (!state.controls || state.inside || state.busy) return;
    const t = state.controls.target, sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(t));
    const goal = { front: CARD_AZ, side: Math.PI / 2, rear: Math.PI - CARD_AZ, nose: 0 }[name] ?? CARD_AZ;
    let d = goal + rig.rotation.y - sph.theta; d = Math.atan2(Math.sin(d), Math.cos(d));
    const th0 = sph.theta, ph0 = sph.phi, r0 = sph.radius, r1 = state.extDist || r0;
    return run(reduce ? 1 : 1000, k => {
      const e = ease(k);
      sph.theta = th0 + d * e; sph.phi = lerp(ph0, Math.PI / 2 - STAGE_EL, e); sph.radius = lerp(r0, r1, e);
      camera.position.copy(t).add(new THREE.Vector3().setFromSpherical(sph)); camera.lookAt(t);
    });
  }
  function spin() {
    if (!state.controls || state.inside || state.busy) return;
    const y0 = rig.rotation.y;
    return run(reduce ? 1 : 2600, k => { rig.rotation.y = y0 + Math.PI * 2 * ease(k); });
  }

  // Interior: the camera rises over the car and drops through the glass roof into the driver's seat.
  async function interior(enter, dur = 2200) {
    if (!state.controls || state.busy || enter === !!state.inside) return state.inside;
    state.busy = true;
    const ctl = state.controls, I = MODEL.interior;
    const eye = rig.localToWorld(new THREE.Vector3(...I.eye));
    const look = rig.localToWorld(new THREE.Vector3(...I.look));
    const p0 = camera.position.clone(), t0 = ctl.target.clone(), f0 = camera.fov;
    let p1, t1, f1;
    if (enter) { p1 = eye; t1 = look; f1 = I.fov || 62; }
    else {
      t1 = target(); f1 = FOV;
      const az = CARD_AZ + rig.rotation.y, el = STAGE_EL, d = state.extDist;
      p1 = new THREE.Vector3(t1.x + Math.sin(az) * Math.cos(el) * d, t1.y + Math.sin(el) * d, t1.z + Math.cos(az) * Math.cos(el) * d);
    }
    const top = Math.max(p0.y, p1.y, state.height + 1.2);
    const ctrl = new THREE.Vector3((p0.x + p1.x) / 2 * (enter ? 0.4 : 1), top, (p0.z + p1.z) / 2 * (enter ? 0.4 : 1));
    ctl.enabled = false;
    await run(reduce ? 1 : dur, k => {
      const e = ease(k), u = 1 - e;
      camera.position.set(u * u * p0.x + 2 * u * e * ctrl.x + e * e * p1.x, u * u * p0.y + 2 * u * e * ctrl.y + e * e * p1.y, u * u * p0.z + 2 * u * e * ctrl.z + e * e * p1.z);
      ctl.target.lerpVectors(t0, t1, e);
      camera.fov = lerp(f0, f1, e); camera.updateProjectionMatrix();
      camera.lookAt(ctl.target);
    });
    state.inside = enter;
    if (enter) {
      // Look around from the seat: orbit a point a few centimetres ahead of the eye.
      const dir = look.clone().sub(eye).normalize();
      ctl.target.copy(eye).addScaledVector(dir, 0.08);
      camera.position.copy(eye);
      ctl.enableZoom = false; ctl.minDistance = ctl.maxDistance = 0.08;
      ctl.minPolarAngle = 0.5; ctl.maxPolarAngle = Math.PI - 0.6;
      ctl.rotateSpeed = -0.45;
    } else exteriorControls(state.extDist);
    ctl.enabled = true; ctl.update();
    state.busy = false;
    return enter;
  }

  return { ready: state.ready, snapshot, flyIn, flyOut, view, spin, interior, isInside: () => !!state.inside, dress, canvas, scene, rig, camera, credit: MODEL.credit };
}

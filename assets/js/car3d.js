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
  yaw: Math.PI,                                  // radians to turn the file so the nose points at +X
  paint: /^primary$/,                            // material names (exact file names) recoloured per listing
  calipers: /^hub_r[fb]\.0$/,
  seats: /^Seat_Leather_white|^Putih/,
  // Per-material corrections for this file (its wheel textures render white in three.js).
  fixes: {
    'wheels.3': { color: '#121212', roughness: 0.92, metalness: 0, map: null },
    'wheels.2': { color: '#161616', roughness: 0.9, metalness: 0, map: null },
    'wheels.6': { color: '#8e9297', roughness: 0.32, metalness: 0.85, map: null },
    'wheels.4': { color: '#2a2c2f', roughness: 0.6, metalness: 0.4, map: null },
    'hub_rf.0': { map: null }, 'hub_rb.0': { map: null }
  },
  lights: /front_light|rear_light|light_pantulan|pantulans|breaklight|^LCDs|light_night/,
  credit: '3D model: <a href="https://sketchfab.com/3d-models/tesla-2018-model-3-5ef9b845aaf44203b6d04e2c677e444f" target="_blank" rel="noopener">Tesla 2018 Model 3</a> by Ameer Studio, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>'
};
const DRACO = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/';
const FOV = 30, CARD_AZ = 0.78, CARD_EL = 0.16, STAGE_EL = 0.13; // azimuth 0 = side view, +PI/2 = nose-on
const INTERIOR = { black: '#141414', white: '#d8d5ce', cream: '#d8d5ce', tan: '#8a5a36', grey: '#56585c', gray: '#56585c' };
const ease = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = k => 1 - Math.pow(1 - k, 3);
const lerp = (a, b, k) => a + (b - a) * k;
const frame = () => new Promise(r => requestAnimationFrame(r));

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
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(4, 7, 5); scene.add(key);
  const camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.05, 200);
  const rig = new THREE.Group(); scene.add(rig);           // spins; holds car + contact shadow
  const state = { ready: null, car: null, radius: 2.6, height: 1.45, mats: { paint: [], calipers: [], seats: [], lights: [] }, alive: 0, mode: 'idle', stage: null, controls: null, raf: 0 };

  /* ---------- loading ---------- */
  state.ready = new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO));
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(MODEL.url, gltf => {
      const car = gltf.scene;
      car.rotation.y = MODEL.yaw;
      const holder = new THREE.Group(); holder.add(car);
      let box = new THREE.Box3().setFromObject(holder);
      const size = box.getSize(new THREE.Vector3());
      const s = MODEL.length / Math.max(size.x, size.z);
      holder.scale.setScalar(s);
      box = new THREE.Box3().setFromObject(holder);
      const c = box.getCenter(new THREE.Vector3());
      holder.position.set(-c.x, -box.min.y, -c.z);
      rig.add(holder);
      box = new THREE.Box3().setFromObject(rig);
      const sz = box.getSize(new THREE.Vector3());
      state.height = sz.y; state.radius = box.getBoundingSphere(new THREE.Sphere()).radius;
      rig.add(contactShadow(sz.x * 1.25, sz.z * 1.35));
      const seen = new Set();
      car.traverse(o => {
        if (!o.isMesh) return;
        o.frustumCulled = true;
        const list = Array.isArray(o.material) ? o.material : [o.material];
        list.forEach((m, i) => {
          if (!m || seen.has(m)) return; seen.add(m);
          const n = m.name || '';
          const fx = MODEL.fixes && MODEL.fixes[n];
          if (fx) { Object.entries(fx).forEach(([k, v]) => { if (k === 'color') m.color.set(v); else m[k] = v; }); m.needsUpdate = true; }
          if (MODEL.paint.test(n)) {
            const p = new THREE.MeshPhysicalMaterial({ name: m.name, color: m.color, metalness: 0.6, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.2 });
            if (Array.isArray(o.material)) o.material[i] = p; else o.material = p;
            state.mats.paint.push(p); seen.add(p);
          } else if (MODEL.calipers.test(n)) state.mats.calipers.push(m);
          else if (MODEL.seats.test(n)) state.mats.seats.push(m);
          if (MODEL.lights.test(n) && m.emissive) { m.userData.e0 = m.emissiveIntensity || 1; if (m.emissive.getHex() === 0) m.emissive.set(0xffffff); state.mats.lights.push(m); }
        });
      });
      // Paint swaps are per-mesh above; re-scan so every mesh sharing a paint material gets the physical one.
      car.traverse(o => { if (o.isMesh && !Array.isArray(o.material) && MODEL.paint.test(o.material.name || '') && !state.mats.paint.includes(o.material)) { o.material = state.mats.paint[0] || o.material; } });
      state.car = car;
      renderer.compile(scene, camera);
      resolve();
    }, undefined, reject);
  });

  function contactShadow(w, d) {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'), g = x.createRadialGradient(128, 128, 6, 128, 128, 128);
    g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(0.5, 'rgba(0,0,0,.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.004; m.renderOrder = -1;
    return m;
  }

  /* ---------- per-listing look ---------- */
  const lin = h => new THREE.Color(/^#[0-9a-f]{6}$/i.test(h || '') ? h : '#9aa1a8');
  function dress(c) {
    const p = String(c.paint || '').toLowerCase();
    const metal = /pearl|white/.test(p) ? 0.08 : /solid/.test(p) ? 0 : 0.7;
    const rough = /pearl|white|solid/.test(p) ? 0.22 : 0.34;
    state.mats.paint.forEach(m => { m.color.copy(lin(c.paintHex)); m.metalness = metal; m.roughness = rough; });
    const cal = c.calipers ? ({ red: '#b5121b', black: '#121314' }[String(c.calipers).toLowerCase()] || '#4b4e53') : (/^P/i.test(c.trim || '') ? '#b5121b' : '#4b4e53');
    state.mats.calipers.forEach(m => m.color && m.color.set(cal));
    const seat = /^#[0-9a-f]{6}$/i.test(c.interiorHex || '') ? c.interiorHex : (INTERIOR[String(c.interior || '').toLowerCase()] || null);
    if (seat) state.mats.seats.forEach(m => m.color && m.color.set(seat));
  }
  // 0 = asleep (card), 1 = alive (listing): reflections, exposure and lights all wake up together.
  function setAlive(k) {
    state.alive = k;
    scene.environmentIntensity = lerp(0.7, 1.25, k);
    renderer.toneMappingExposure = lerp(0.92, 1.06, k);
    key.intensity = lerp(1.0, 1.6, k);
    const lights = Math.max(0, (k - 0.55) / 0.45);
    state.mats.lights.forEach(m => { m.emissiveIntensity = (m.userData.e0 || 1) * lerp(0.15, 3.2, lights); });
  }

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

  async function flyIn(c, fromEl, stageEl) {
    await state.ready;
    dress(c);
    const stageRect = () => rectOf(stageEl);
    if (!fromEl || reduce) { setAlive(1); rig.rotation.y = 0; attach(stageEl); return; }
    toFixed();
    const a = rectOf(fromEl), dur = 1500, spinDur = 1750;
    const t0 = performance.now();
    for (;;) {
      const t = performance.now() - t0, k = Math.min(1, t / dur), ks = Math.min(1, t / spinDur);
      const e = ease(k), b = stageRect();
      const r = { x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e), w: lerp(a.w, b.w, e), h: lerp(a.h, b.h, e) };
      rig.rotation.y = -Math.PI * 2 * (1 - easeOut(ks));            // one full turn, settling on the card angle
      rig.position.y = Math.sin(Math.PI * e) * 0.12 * state.height; // a small lift mid-flight
      setAlive(easeOut(k));
      place(r.w / r.h, CARD_AZ, lerp(CARD_EL, STAGE_EL, e), lerp(CARD_FILL, STAGE_FILL, e));
      draw(r);
      if (k >= 1 && ks >= 1) break;
      await frame();
    }
    rig.position.y = 0; rig.rotation.y = 0;
    attach(stageEl);
  }

  async function flyOut(toEl) {
    if (!state.stage) return;
    const from = rectOf(state.stage);
    const az0 = Math.atan2(camera.position.x - target().x, camera.position.z - target().z);
    const el0 = Math.asin(Math.min(1, Math.max(-1, (camera.position.y - target().y) / camera.position.distanceTo(target()))));
    const yaw0 = rig.rotation.y;
    toFixed(); state.stage = null;
    if (!toEl || reduce) { canvas.remove(); return; }
    const b = rectOf(toEl), dur = 900, t0 = performance.now();
    let daz = CARD_AZ - az0; daz = Math.atan2(Math.sin(daz), Math.cos(daz));
    for (;;) {
      const k = Math.min(1, (performance.now() - t0) / dur), e = ease(k);
      const r = { x: lerp(from.x, b.x, e), y: lerp(from.y, b.y, e), w: lerp(from.w, b.w, e), h: lerp(from.h, b.h, e) };
      rig.rotation.y = lerp(yaw0, Math.round(yaw0 / (Math.PI * 2)) * Math.PI * 2, e);
      setAlive(1 - e);
      place(r.w / r.h, az0 + daz * e, lerp(el0, CARD_EL, e), lerp(STAGE_FILL, CARD_FILL, e));
      draw(r);
      if (k >= 1) break;
      await frame();
    }
    rig.rotation.y = 0;
    canvas.remove();
  }

  /* ---------- listing stage (interactive) ---------- */
  function attach(stageEl) {
    state.stage = stageEl;
    stageEl.prepend(canvas);
    canvas.className = 'gl-car gl-stage'; canvas.removeAttribute('style');
    fitStage();
    const dist = place(stageEl.clientWidth / stageEl.clientHeight, CARD_AZ, STAGE_EL, STAGE_FILL);
    setAlive(1);
    const ctl = new OrbitControls(camera, stageEl);
    ctl.target.copy(target()); ctl.enableDamping = true; ctl.dampingFactor = 0.08; ctl.enablePan = false;
    ctl.minDistance = dist * 0.55; ctl.maxDistance = dist * 1.6;
    ctl.minPolarAngle = 0.25; ctl.maxPolarAngle = Math.PI / 2 - 0.04;
    ctl.rotateSpeed = 0.7; ctl.zoomSpeed = 0.8;
    ctl.addEventListener('start', () => { state.tween = null; });
    state.controls = ctl;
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
      if (state.tween) state.tween(now);
      if (state.controls) state.controls.update();
      draw(null);
    };
    state.raf = requestAnimationFrame(tick);
  }
  function stopLoop() { cancelAnimationFrame(state.raf); state.raf = 0; }

  // Preset views and a full spin, animated in the stage.
  function view(name) {
    if (!state.controls) return;
    const ctl = state.controls, t = ctl.target, off = camera.position.clone().sub(t);
    const sph = new THREE.Spherical().setFromVector3(off);
    const goal = { front: CARD_AZ, side: 0, rear: -CARD_AZ, nose: Math.PI / 2, top: CARD_AZ }[name] ?? CARD_AZ;
    const polar = name === 'top' ? 0.35 : Math.PI / 2 - STAGE_EL;
    let d = goal - sph.theta; d = Math.atan2(Math.sin(d), Math.cos(d));
    const th0 = sph.theta, ph0 = sph.phi, t0 = performance.now(), dur = reduce ? 1 : 900;
    state.tween = now => {
      const k = Math.min(1, (now - t0) / dur), e = ease(k);
      sph.theta = th0 + d * e; sph.phi = lerp(ph0, polar, e);
      camera.position.copy(t).add(new THREE.Vector3().setFromSpherical(sph));
      camera.lookAt(t);
      if (k >= 1) state.tween = null;
    };
  }
  function spin() {
    if (!state.controls) return;
    const y0 = rig.rotation.y, t0 = performance.now(), dur = reduce ? 1 : 2400;
    state.tween = now => { const k = Math.min(1, (now - t0) / dur); rig.rotation.y = y0 + Math.PI * 2 * ease(k); if (k >= 1) state.tween = null; };
  }

  return { ready: state.ready, snapshot, flyIn, flyOut, view, spin, dress, canvas, scene, credit: MODEL.credit };
}

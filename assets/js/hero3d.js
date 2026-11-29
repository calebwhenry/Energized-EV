/* Home hero: the car materialises out of a high-voltage diagnostic scan.
   A sheet of light sweeps the car; on one side the real car (paint, reflections), on the other an x-ray
   hologram of its structure. The visitor drives the scan with the pointer; it sweeps on its own on touch. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MODEL } from './car3d.js';

const CYAN = new THREE.Color('#38d6ff');
// Premultiplied additive blending so glow adds light without blacking out the page behind the canvas.
const ADD = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };
const ease = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

export function mountHero(host, { modelUrl, onReady } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(hover: none)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, coarse ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.localClippingEnabled = true;
  renderer.autoClear = false;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0;
  const key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(5, 8, 3); scene.add(key);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 100);
  const rig = new THREE.Group(); scene.add(rig);

  // Real car keeps z <= scan; hologram draws z > scan. Car length runs along z (nose +Z).
  const clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const holo = new THREE.ShaderMaterial({
    uniforms: { uScan: { value: 0 }, uColor: { value: CYAN }, uTime: { value: 0 }, uFade: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(normalMatrix * normal);
        vec4 mv = viewMatrix * w; vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uScan; uniform vec3 uColor; uniform float uTime; uniform float uFade;
      varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){ if (vW.z < uScan) discard;
        float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        float lines = smoothstep(0.86, 1.0, abs(sin(vW.y * 46.0))) * 0.35;
        float rings = smoothstep(0.96, 1.0, abs(sin((vW.z - uTime * 0.25) * 9.0))) * 0.25;
        float edge = exp(-abs(vW.z - uScan) * 9.0);
        float a = (fr * 0.55 + lines + rings + 0.03) * 0.42 + edge * 0.5;
        vec3 c = uColor * a * uFade; gl_FragColor = vec4(c, max(c.r, max(c.g, c.b))); }`,
    ...ADD
  });
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { uColor: { value: CYAN }, uFade: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uFade; varying vec2 vUv;
      void main(){ float ex = min(vUv.x, 1.0 - vUv.x), ey = min(vUv.y, 1.0 - vUv.y);
        float a = 0.05 + smoothstep(0.03, 0.0, ex) * 0.6 + smoothstep(0.03, 0.0, ey) * 0.6;
        a *= smoothstep(0.0, 0.25, vUv.y) * 0.7 + 0.3;
        vec3 c = uColor * a * uFade; gl_FragColor = vec4(c, max(c.r, max(c.g, c.b))); }`,
    ...ADD
  }));
  beam.renderOrder = 5;

  const st = { len: 4.69, h: 1.45, w: 2, ready: false, scan: 3, target: 3, px: 0.5, py: 0.5, sx: 0.5, sy: 0.5, pointer: false, t0: 0, visible: true, raf: 0 };
  const lights = [];

  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(modelUrl || MODEL.url, gltf => {
    const car = gltf.scene;
    car.rotation.y = MODEL.yaw;
    const holder = new THREE.Group(); holder.add(car);
    let box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    holder.scale.setScalar(MODEL.length / Math.max(size.x, size.z));
    box = new THREE.Box3().setFromObject(holder);
    const c = box.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -box.min.y, -c.z);
    rig.add(holder);
    box = new THREE.Box3().setFromObject(rig);
    const sz = box.getSize(new THREE.Vector3());
    st.len = sz.z; st.h = sz.y; st.w = sz.x;
    const seen = new Set();
    car.traverse(o => {
      if (!o.isMesh) return;
      const swap = m => {
        const n = m.name || '';
        const fx = MODEL.fixes && MODEL.fixes[n];
        if (fx && !seen.has(m)) { Object.entries(fx).forEach(([k, v]) => { if (k === 'color') m.color.set(v); else m[k] = v; }); m.needsUpdate = true; }
        if (MODEL.paint.test(n)) {
          if (!st.paint) st.paint = new THREE.MeshPhysicalMaterial({ color: '#e9e8e3', metalness: 0.08, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03, clippingPlanes: [clip] });
          return st.paint;
        }
        if (!seen.has(m)) {
          seen.add(m);
          m.clippingPlanes = [clip];
          if (MODEL.calipers.test(n) && m.color) m.color.set('#b5121b');
          if (MODEL.lights.test(n) && m.emissive) { m.userData.e0 = m.emissiveIntensity || 1; if (m.emissive.getHex() === 0) m.emissive.set(0xffffff); lights.push(m); }
        }
        return m;
      };
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
    });
    beam.scale.set(st.w * 1.25, st.h * 1.3, 1);
    beam.position.y = st.h * 0.62;
    scene.add(beam);
    st.scan = st.target = -st.len * 0.62;       // start fully holographic... (z > scan is hologram)
    st.ready = true; st.t0 = performance.now();
    resize();
    renderer.compile(scene, camera);
    host.classList.add('is-ready');
    onReady && onReady();
  }, undefined, () => host.classList.add('is-failed'));

  function resize() {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(host);

  // Pointer drives the scan (desktop). Map the pointer to the car's length via a ray onto the car's mid-plane.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), mid = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0), hit = new THREE.Vector3();
  const zone = host.closest('section') || host;
  zone.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const r = host.getBoundingClientRect();
    st.px = (e.clientX - r.left) / r.width; st.py = (e.clientY - r.top) / r.height; st.pointer = true;
  });
  zone.addEventListener('pointerleave', () => { st.pointer = false; });
  new IntersectionObserver(es => { st.visible = es[0].isIntersecting; if (st.visible) loop(); }, { threshold: 0 }).observe(host);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loop(); });

  const AZ = 1.12, EL = 0.12;
  function frameCamera(now) {
    st.sx += (st.px - st.sx) * 0.06; st.sy += (st.py - st.sy) * 0.06;
    const az = AZ + (st.sx - 0.5) * (reduce ? 0 : 0.22), el = EL + (0.5 - st.sy) * (reduce ? 0 : 0.08);
    const v = THREE.MathUtils.degToRad(camera.fov), hf = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
    const wide = camera.aspect > 1;
    const fit = Math.max((st.len * (wide ? 0.74 : 0.6)) / Math.tan(hf / 2), (st.h * 2.6) / Math.tan(v / 2));
    const t = new THREE.Vector3(0, st.h * (wide ? 0.12 : 0.05), 0);   // aim low so the car sits above the headline
    camera.position.set(Math.sin(az) * Math.cos(el) * fit, t.y + Math.sin(el) * fit, Math.cos(az) * Math.cos(el) * fit);
    camera.lookAt(t);
    // Tell the page where the car's tyres meet the floor so the CSS floor line and glow sit under it.
    const g = new THREE.Vector3(0, 0, 0).project(camera), pct = ((1 - g.y) / 2) * 100;
    if (Math.abs(pct - (st.floor || 0)) > 0.2) { st.floor = pct; zone.style.setProperty('--floor', pct.toFixed(2) + '%'); }
  }

  function loop() {
    if (st.raf || !st.visible || document.hidden) return;
    const tick = now => {
      st.raf = 0;
      if (!st.visible || document.hidden) return;
      st.raf = requestAnimationFrame(tick);
      if (!st.ready) return;
      const since = (now - st.t0) / 1000, L = st.len * 0.62;
      // Intro: the scan sweeps the full car once, materialising it from hologram into paint.
      const intro = reduce ? 1 : Math.min(1, since / 2.6), ie = ease(intro);
      scene.environmentIntensity = 0.2 + 1.0 * ie;
      renderer.toneMappingExposure = 0.85 + 0.2 * ie;
      lights.forEach(m => { m.emissiveIntensity = (m.userData.e0 || 1) * (0.2 + 2.8 * Math.max(0, (ie - 0.6) / 0.4)); });
      frameCamera(now);
      if (intro < 1) st.target = -L + 2 * L * ie;
      else if (st.pointer) {
        ndc.set(st.px * 2 - 1, -(st.py * 2 - 1)); ray.setFromCamera(ndc, camera);
        if (ray.ray.intersectPlane(mid, hit)) st.target = THREE.MathUtils.clamp(hit.z, -L, L);
      } else if (!reduce) st.target = Math.sin((since - 2.6) * 0.42 + Math.PI / 2) * L * 0.9;
      else st.target = L;
      st.scan += (st.target - st.scan) * (intro < 1 ? 1 : 0.08);
      clip.constant = st.scan;                     // real car: z <= scan
      holo.uniforms.uScan.value = st.scan;
      holo.uniforms.uTime.value = since;
      const fade = THREE.MathUtils.clamp((L - Math.abs(st.scan)) / (L * 0.12), 0, 1);
      beam.material.uniforms.uFade.value = fade; holo.uniforms.uFade.value = 1;
      beam.position.z = st.scan;
      renderer.setScissorTest(false); renderer.clear();
      beam.visible = false;
      renderer.render(scene, camera);              // pass 1: the real car, clipped at the scan
      scene.overrideMaterial = holo;
      renderer.render(scene, camera);              // pass 2: hologram beyond the scan
      scene.overrideMaterial = null;
      beam.visible = true;
      rig.visible = false; renderer.render(scene, camera); rig.visible = true;  // pass 3: the light sheet
    };
    st.raf = requestAnimationFrame(tick);
  }
  loop();
}

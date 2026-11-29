/* Inventory lot: one row of cars parked nose-out against a wall, seen from the front at an angle.
   Scrolling slides the camera along the row. The cars are the same full-quality model as the car page
   (geometry is shared, so each extra car only adds draw calls), and frames render only when something
   changes. Clicking a car hands the listing engine this camera, so the flight starts on the exact frame.

   The space is a private gallery garage at night: a polished concrete floor with real (blurred) reflections,
   a board-formed concrete wall washed by a downlight over every bay, a recessed LED cove, concrete columns
   and a halo-lit sign. Floor and wall lighting is computed in their shaders (it's periodic per bay), so it
   costs nothing per light; the cars use the same studio environment as the listing view. */
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadCarAsset, prepareCar, applyLook, applyAlive, carShadow, studioEnvironment, LOT_ALIVE, KEY_LIGHT } from './car3d.js';

const STALL = 3.05;        // metres between car centres
const CAR_YAW = 0.1;       // nose turned slightly toward the camera side
const WALL_Z = -3.4;
const TOP = 4.35;          // downlight height (scallops start here)
const COVE = 4.05;         // LED cove height
const BG = new THREE.Color('#050607');
const lerp = (a, b, k) => a + (b - a) * k;
const INTERIOR_MATS = /Seat_Leather|movsteer|^Putih|^Carpet|^belt|texture_Buttons|^LCDs|mirror_inside|satin_red|^dvorright/;

/* ---------- procedural textures (generated once, tileable) ---------- */
const rnd = (() => { let s = 1337; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
const wrapDraw = (w, h, x, y, r, f) => { for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) if (x + ox + r > 0 && x + ox - r < w && y + oy + r > 0 && y + oy - r < h) f(x + ox, y + oy); };
function blobs(x, w, h, n, rMin, rMax, col, aMax) {
  for (let i = 0; i < n; i++) {
    const px = rnd() * w, py = rnd() * h, r = rMin + rnd() * (rMax - rMin), a = rnd() * aMax;
    wrapDraw(w, h, px, py, r, (cx, cy) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`); x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2); });
  }
}
function specks(x, w, h, n, size, light, dark) {
  for (let i = 0; i < n; i++) { const v = rnd(); x.fillStyle = v > 0.5 ? `rgba(255,255,255,${light * rnd()})` : `rgba(0,0,0,${dark * rnd()})`; const s = size * (0.5 + rnd()); x.fillRect(rnd() * w, rnd() * h, s, s); }
}
// Polished concrete: mottled cloud, fine aggregate, a few faint tyre scuffs. R/G/B = albedo; it also drives gloss.
const concreteFloor = () => canvasTex(1024, 1024, (x, w, h) => {
  x.fillStyle = '#7b7c7a'; x.fillRect(0, 0, w, h);
  blobs(x, w, h, 260, 40, 260, '0,0,0', 0.10); blobs(x, w, h, 200, 30, 200, '255,255,255', 0.07);
  blobs(x, w, h, 900, 4, 26, '0,0,0', 0.06);
  specks(x, w, h, 70000, 1.4, 0.22, 0.25); specks(x, w, h, 2500, 3, 0.12, 0.22);
});
// Large-scale variation sampled at a second scale in the shader, so the floor never visibly tiles.
const cloud = () => canvasTex(512, 512, (x, w, h) => { x.fillStyle = '#808080'; x.fillRect(0, 0, w, h); blobs(x, w, h, 140, 40, 180, '0,0,0', 0.22); blobs(x, w, h, 140, 40, 180, '255,255,255', 0.2); }, false);
// Board-formed concrete: 0.3 m boards (8 per tile) with grain, per-board tone and pour marks.
const boardWall = () => canvasTex(1024, 1024, (x, w, h) => {
  x.fillStyle = '#8a8985'; x.fillRect(0, 0, w, h);
  const bh = h / 8;
  for (let b = 0; b < 8; b++) {
    const t = (rnd() - 0.5) * 0.10; x.fillStyle = t > 0 ? `rgba(255,255,255,${t})` : `rgba(0,0,0,${-t})`; x.fillRect(0, b * bh, w, bh);
    for (let g = 0; g < 46; g++) {                                   // wood grain transferred into the concrete
      const y0 = b * bh + rnd() * bh, amp = 1 + rnd() * 3, f = 0.004 + rnd() * 0.01, ph = rnd() * 6.28;
      x.strokeStyle = `rgba(0,0,0,${0.03 + rnd() * 0.06})`; x.lineWidth = 0.6 + rnd() * 1.4; x.beginPath();
      for (let px = 0; px <= w; px += 8) { const py = y0 + Math.sin(px * f * 6.283 + ph) * amp; px ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke();
    }
  }
  blobs(x, w, h, 120, 20, 140, '0,0,0', 0.08); blobs(x, w, h, 80, 20, 120, '255,255,255', 0.06);
  specks(x, w, h, 30000, 1.3, 0.12, 0.18);
});
// Smooth cast concrete for the columns and curb.
const smoothConcrete = () => canvasTex(512, 512, (x, w, h) => { x.fillStyle = '#8e8d89'; x.fillRect(0, 0, w, h); blobs(x, w, h, 120, 20, 120, '0,0,0', 0.09); blobs(x, w, h, 90, 20, 100, '255,255,255', 0.07); specks(x, w, h, 16000, 1.2, 0.12, 0.16); });

/* ---------- shaders ---------- */
const FOG = /* glsl */`
  vec3 fogged(vec3 c, vec3 w) { float d = length(w - cameraPosition); return mix(c, fogCol, 1.0 - exp(-pow(d * 0.028, 2.0))); }`;
// Floor: lit by a pool under each bay's downlight plus the wall wash; blurred, Fresnel-weighted reflection
// of the real scene (Reflector render target); bay lines and saw-cut joints drawn analytically (crisp at any distance).
const FloorShader = {
  name: 'LotFloor',
  uniforms: {
    color: { value: new THREE.Color() }, tDiffuse: { value: null }, textureMatrix: { value: new THREE.Matrix4() },
    map: { value: null }, cloud: { value: null }, rpx: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
    stall: { value: STALL }, carZ: { value: 0 }, frontZ: { value: 0 }, wallZ: { value: WALL_Z }, yaw: { value: CAR_YAW }, bays: { value: new THREE.Vector2(-1, 6) },
    fogCol: { value: BG.clone() }
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix; varying vec4 vRefl; varying vec3 vWorld;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vRefl = textureMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, map, cloud; uniform vec3 color, fogCol; uniform vec2 rpx, bays; uniform float stall, carZ, frontZ, wallZ, yaw;
    varying vec4 vRefl; varying vec3 vWorld;
    ${FOG}
    float aaLine(float d, float halfW) { float f = fwidth(d) * 1.2; return 1.0 - smoothstep(halfW - f, halfW + f, abs(d)); }
    void main() {
      vec2 p = vWorld.xz;
      vec3 alb = texture2D(map, p * 0.24).rgb;
      float c2 = texture2D(cloud, p * 0.043 + 0.31).r, c3 = texture2D(cloud, p * 0.011 + 0.7).r;
      alb *= 0.8 + 0.35 * (c2 - 0.5) + 0.25 * (c3 - 0.5);
      float gloss = clamp(0.8 + (c2 - 0.5) * 0.9, 0.45, 1.0);

      // saw-cut control joints every 4.6 m
      vec2 j = abs(fract(p / 4.6 + vec2(0.13, 0.4)) - 0.5) * 4.6;
      float joint = max(aaLine(j.x, 0.004), aaLine(j.y, 0.004));
      alb *= 1.0 - 0.55 * joint;

      // bay lines (same angle as the cars), worn white paint
      vec2 q = p - vec2(0.0, carZ);
      float s = q.x - q.y * tan(yaw) - 0.5 * stall;
      float i = clamp(floor(s / stall + 0.5), bays.x, bays.y);
      float x0 = (i + 0.5) * stall, cy = cos(yaw), sy = sin(yaw);
      float u = (q.x - x0) * cy - q.y * sy, v = (q.x - x0) * sy + q.y * cy;
      float wear = smoothstep(0.25, 0.55, texture2D(map, p * vec2(3.1, 0.9)).r + c2 * 0.35);
      float paint = aaLine(u, 0.05) * (1.0 - smoothstep(2.55, 2.6, abs(v))) * mix(0.55, 1.0, wear);
      alb = mix(alb, vec3(0.78, 0.78, 0.75), paint);

      // light: pool under each bay's downlight, wash spilling off the wall, darker where floor meets wall
      float bx = mod(p.x + stall * 0.5, stall) - stall * 0.5, dz = p.y - (carZ + 0.9);
      float pool = exp(-(bx * bx) / 2.2 - (dz * dz) / 9.0);
      float wall = exp(-max(p.y - wallZ - 0.55, 0.0) * 0.7);
      float light = 0.055 + 0.95 * pool + 0.28 * wall;
      light *= mix(0.45, 1.0, smoothstep(0.0, 0.7, p.y - wallZ - 0.55));
      vec3 col = alb * light * vec3(1.0, 0.985, 0.96);

      // glossy reflection: stretched vertically like real wet-look concrete, sharper near contact
      // How high up the reflected object is (estimated where the mirrored ray meets the wall): reflections of
      // things near the floor stay sharp, things higher up blur out and fade, like real polished concrete.
      vec3 Vd = normalize(vWorld - cameraPosition), R = vec3(Vd.x, -Vd.y, Vd.z);
      float hgt = R.z < -0.001 ? clamp(R.y * (wallZ - vWorld.z) / R.z, 0.0, 6.0) : 6.0;
      if (R.z < -0.001 && vWorld.z > frontZ) {                     // in front of the row: the ray meets a car first
        float hc = R.y * (frontZ - vWorld.z) / R.z;
        if (hc < 1.4) hgt = hc;
      } else if (vWorld.z <= frontZ) hgt = min(hgt, 0.4);          // under / beside the cars
      float bk = smoothstep(0.0, 3.2, hgt);
      vec2 ruv = vRefl.xy / vRefl.w; vec3 r = vec3(0.0);
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831;
      for (int k = 0; k < 10; k++) {
        float a = float(k) * 2.39996 + jit, rr = sqrt((float(k) + 0.5) / 10.0);
        r += texture2D(tDiffuse, ruv + vec2(cos(a) * 2.0, sin(a) * 6.0) * rr * rpx * mix(0.5, 3.2, bk), mix(0.2, 3.0, bk)).rgb;
      }
      r /= 10.0;
      vec3 V = normalize(cameraPosition - vWorld);
      float F = 0.04 + 0.96 * pow(1.0 - max(V.y, 0.0), 5.0);
      float rk = 0.6 * gloss * mix(0.3, 1.0, F) * (1.0 - 0.75 * paint) * mix(1.0, 0.45, bk);
      col = col * (1.0 - 0.35 * rk) + r * rk;

      gl_FragColor = vec4(fogged(col, vWorld), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
};
// Wall: board-formed concrete washed by a downlight over every bay (parabolic scallops) and the LED cove.
const wallMaterial = (map, cloudTex) => new THREE.ShaderMaterial({
  uniforms: { map: { value: map }, cloud: { value: cloudTex }, stall: { value: STALL }, refl: { value: 0 }, fogCol: { value: BG.clone() } },
  vertexShader: /* glsl */`varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */`
    uniform sampler2D map, cloud; uniform float stall, refl; uniform vec3 fogCol; varying vec3 vWorld;
    ${FOG}
    float scallop(float dx, float y) {
      float d = ${TOP.toFixed(2)} - y; if (d < 0.0) return 0.0;
      float sp = 0.14 + d * 0.24;
      float core = exp(-dx * dx / (sp * sp) * 1.3);
      float edge = smoothstep(-0.06, 0.22, d - 1.35 * dx * dx);          // the crisp parabolic top of a wall-wash
      return core * edge * 0.8 / (1.0 + d * d * 0.22);
    }
    void main() {
      vec2 p = vWorld.xy;
      vec3 alb = texture2D(map, p / 2.4).rgb * (0.75 + 0.5 * texture2D(cloud, p * 0.07).r);
      float fy = fract(p.y / 0.3), fw = fwidth(p.y / 0.3);
      float seam = 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.03 + fw, fy));    // shadow under each board lip
      float lip = smoothstep(0.03, 0.05 + fw, fy) * (1.0 - smoothstep(0.05, 0.11, fy));
      vec2 th = abs(fract(vec2(p.x / 0.9, (p.y - 0.15) / 0.6)) - 0.5) * vec2(0.9, 0.6);   // form-tie holes
      float tie = 1.0 - 0.5 * (1.0 - smoothstep(0.012, 0.02, length(th)));
      float bx = mod(p.x + stall * 0.5, stall) - stall * 0.5;
      float wash = scallop(bx, p.y);
      float cove = p.y < ${COVE.toFixed(2)} ? exp(-(${COVE.toFixed(2)} - p.y) * 2.6) * 0.3 : exp(-(p.y - ${COVE.toFixed(2)}) * 1.8) * 0.45;
      float light = 0.03 + wash + cove;
      light *= mix(0.5, 1.0, smoothstep(0.0, 0.9, p.y));
      light *= 1.0 - refl * 0.9 * smoothstep(0.2, 3.0, p.y);
      vec3 col = alb * seam * tie * light * (1.0 + 0.35 * lip * (wash + cove)) * vec3(1.0, 0.975, 0.94);
      gl_FragColor = vec4(fogged(col, vWorld), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
});
const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, amount: { value: 0.55 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float amount; varying vec2 vUv;
    void main() { vec4 c = texture2D(tDiffuse, vUv); vec2 d = (vUv - 0.5) * vec2(1.15, 1.0); c.rgb *= mix(1.0, smoothstep(0.95, 0.25, length(d)), amount); gl_FragColor = c; }`
};

export function mountLot(section, { onSelect, describe }) {
  const sticky = section.querySelector('[data-lot-sticky]');
  const labelsEl = section.querySelector('[data-lot-labels]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(hover: none)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  // 1.5x with 4x MSAA is indistinguishable from 2x here and draws ~45% fewer pixels on retina screens.
  const DPR = Math.min(devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(DPR);
  renderer.setClearColor(BG, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.className = 'lot-canvas';
  sticky.prepend(renderer.domElement);

  // Same environment, key light and exposure as the car page at LOT_ALIVE.
  const scene = new THREE.Scene();
  scene.background = BG;
  scene.environment = studioEnvironment(renderer);
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(...KEY_LIGHT); scene.add(key);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 140);
  camera.layers.enable(1);                                   // layer 1 = cabin interior: drawn, but left out of the floor reflection
  const look = new THREE.Vector3();

  // Post: MSAA scene buffer, gentle bloom (LEDs, sign halo, headlights), vignette, then ACES + sRGB.
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: coarse ? 2 : 4 }));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.5, 2.2); composer.addPass(bloom);
  composer.addPass(new ShaderPass(VignetteShader));
  composer.addPass(new OutputPass());
  const draw = () => composer.render();

  const st = { cars: [], hover: null, z: 0, target: 0, raf: 0, visible: true, ready: false, x0: 0, x1: 0, list: null };
  const pick = new THREE.Group(); scene.add(pick);
  const world = new THREE.Group(); scene.add(world);

  /* ---------- the room ---------- */
  const tex = { floor: concreteFloor(), cloud: cloud(), wall: boardWall(), smooth: smoothConcrete() };
  const floor = new Reflector(new THREE.PlaneGeometry(1, 1), { shader: FloorShader, textureWidth: 1024, textureHeight: 1024, clipBias: 0.002, multisample: 0 });
  const rt = floor.getRenderTarget(); rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const fu = floor.material.uniforms; fu.map.value = tex.floor; fu.cloud.value = tex.cloud;
  floor.rotation.x = -Math.PI / 2; world.add(floor);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 14), wallMaterial(tex.wall, tex.cloud));
  wall.position.set(0, 7, WALL_Z); world.add(wall);
  const concrete = new THREE.MeshStandardMaterial({ map: tex.smooth, roughness: 0.85, color: '#8d8b87', envMapIntensity: 0.35 });
  const curb = new THREE.Mesh(new THREE.BoxGeometry(1, 0.13, 0.42), concrete);
  curb.position.set(0, 0.065, WALL_Z + 0.21); world.add(curb);
  const coveMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4e6').multiplyScalar(7) });
  const coveLine = new THREE.Mesh(new THREE.BoxGeometry(1, 0.022, 0.05), coveMat);
  coveLine.position.set(0, COVE, WALL_Z + 0.03); world.add(coveLine);
  const coveLip = new THREE.Mesh(new THREE.BoxGeometry(1, 0.06, 0.16), new THREE.MeshStandardMaterial({ color: '#141516', roughness: 0.5, metalness: 0.6 }));
  coveLip.position.set(0, COVE + 0.045, WALL_Z + 0.08); world.add(coveLip);
  const fixtures = new THREE.Group(); world.add(fixtures);
  // In the reflection pass: drop what's high on the wall (the floor would only show it as a faint blur).
  const reflClip = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.8)];
  const reflBefore = floor.onBeforeRender;
  floor.onBeforeRender = function (r, sc, cam, ...rest) {
    // (Per-material clipping: renderer-wide planes set inside a nested render would leak into the main pass.)
    wall.material.uniforms.refl.value = 1; sign.visible = coveLine.visible = coveLip.visible = false; concrete.clippingPlanes = reflClip;
    reflBefore.call(this, r, sc, cam, ...rest);
    wall.material.uniforms.refl.value = 0; sign.visible = coveLine.visible = coveLip.visible = true; concrete.clippingPlanes = null;
  };
  const columnGeo = new THREE.BoxGeometry(0.62, 14, 0.62);

  // Halo-lit sign: dark brushed letters standing off the wall, backlit (the glow blooms).
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.9), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
  sign.position.set(-1.25, 2.95, WALL_Z + 0.02); world.add(sign);
  const drawSign = () => {
    const t = canvasTex(2048, 360, (x, w, h) => {
      x.clearRect(0, 0, w, h);
      x.font = '600 230px "Barlow Condensed", "Arial Narrow", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.letterSpacing = '14px';
      const word = 'ENERGIZED-EV';
      for (const [b, a] of [[36, 0.45], [14, 0.8], [4, 0.95]]) { x.shadowColor = `rgba(214,236,255,${a})`; x.shadowBlur = b; x.fillStyle = '#0d0f11'; x.fillText(word, w / 2, h / 2); }
      x.shadowBlur = 0;
      const g = x.createLinearGradient(0, h / 2 - 100, 0, h / 2 + 100); g.addColorStop(0, '#26292c'); g.addColorStop(0.45, '#101214'); g.addColorStop(1, '#08090a');
      x.fillStyle = g; x.fillText(word, w / 2, h / 2);
    });
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    sign.material.map = t; sign.material.color.setScalar(2.6); sign.material.needsUpdate = true; invalidate();
  };
  drawSign();
  (document.fonts ? Promise.race([document.fonts.load('600 230px "Barlow Condensed"'), new Promise(r => setTimeout(r, 2500))]) : Promise.resolve()).then(drawSign);

  let CAR_Z = 0;
  function layoutRoom(n) {
    const x0 = -STALL * 6, x1 = Math.max(n, 1) * STALL + STALL * 6, len = x1 - x0, cx = (x0 + x1) / 2;
    floor.scale.set(len, 70, 1); floor.position.set(cx, 0, WALL_Z + 35);
    [wall, curb, coveLine, coveLip].forEach(m => { m.scale.x = len; m.position.x = cx; });
    fu.carZ.value = CAR_Z; fu.frontZ.value = CAR_Z + (proto ? proto.size.z / 2 : 2.3); fu.bays.value.set(-1, n);
    fixtures.clear();
    for (let i = -2; i <= n; i += 3) {                                           // structural columns on bay lines
      const c = new THREE.Mesh(columnGeo, concrete);
      c.position.set((i + 0.5) * STALL, 7, WALL_Z + 0.31); fixtures.add(c);
    }
  }

  /* ---------- cars: shared geometry, per-car paint ---------- */
  let proto = null;
  const loaded = loadCarAsset().then(asset => new Promise(res => {
    proto = prepareCar(asset.clone(true));
    proto.shared = new Set([...proto.mats.paint, ...proto.mats.calipers, ...proto.mats.seats, ...proto.mats.trim]);
    applyAlive({ scene, renderer, key, lights: proto.mats.lights }, LOT_ALIVE);
    proto.shadow = carShadow(renderer, proto);
    res();
  }));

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
    // The cabin (~40% of the triangles) can't be seen in a blurred floor reflection; skip it there.
    root.traverse(o => { if (o.isMesh && INTERIOR_MATS.test(o.material.name || '')) o.layers.set(1); });
    const shadow = proto.shadow.clone(true);                              // shared baked textures, own opacity
    shadow.children.forEach(m => { m.material = m.material.clone(); });
    root.add(shadow); root.userData.shadow = shadow;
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
    layoutRoom(list.length);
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
    renderer.setSize(w, h, false); composer.setPixelRatio(DPR); composer.setSize(w, h); camera.aspect = w / h;
    const rs = coarse ? 0.25 : 0.33;                                               // reflection buffer: half resolution is plenty once blurred
    rt.setSize(Math.round(w * DPR * rs), Math.round(h * DPR * rs)); fu.rpx.value.set(1 / (w * DPR * rs), 1 / (h * DPR * rs));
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
  function invalidate() { if (!st.raf && st.visible && st.ready && !st.paused) st.raf = requestAnimationFrame(frame); }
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
      const shadow = o.car.userData.shadow;                                // stays on the floor and softens as the car lifts
      shadow.position.y = -o.lift * 0.28;
      shadow.children.forEach(m => { m.material.opacity = m.material.userData.o0 * (1 - o.lift * 0.45); });
    });
    placeCamera();
    draw();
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
        o.car.position.z = o.pull; placeCamera(); draw();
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
    // Render immediately so the parked copy disappears/appears on the same frame as the flight. While a car
    // is out (flight, car page, spin) the lot is just a still backdrop, so it stops rendering and leaves the GPU to the car.
    if (on && st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    placeCamera(); draw();
    st.paused = on; invalidate();
  }

  const ready = loaded.then(async () => {
    resize();
    // Warm up: build a car so every program exists, compile them all off the main thread where supported.
    const warm = makeCar({}); world.add(warm);
    try { await renderer.compileAsync(scene, camera); } catch (e) { /* older browsers compile on first draw */ }
    world.remove(warm);
    st.ready = true; resize();
  });
  return { ready, setCars: list => ready.then(() => setCars(list)), poseFor, hide, pullOut, parkIn, setPull, invalidate };
}

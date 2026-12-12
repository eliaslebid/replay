// SMC Replay, the landing as a walk into depth: six lit rooms along one road.
//
// Scrolling walks forward. The road on the floor is a real session's price line, lit only as far
// as you have walked. The drawings are the site's own vector sketches, drawn into textures at load
// and stood up in space as paste-up cutouts: board, pen, marker, each at its own depth, each
// casting a shadow. Each room has one light that does something as you arrive.
//
// index.html holds every word; this file only stands the picture up behind them. It is bundled
// with three.js into assets/js/depth.js (`npm run build`) and loaded by landing.js only when the
// page has WebGL 2 and the visitor has not asked for less motion. If anything here fails, the
// page falls back to the plain column.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Score } from "./score.js";

const $ = (id) => document.getElementById(id);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sm = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// the drawings, read from the same files the plain page shows
const CAST = { torch: null, bench: null, peek: null, camera: null, gardener: null, sprayer: null };
async function loadCast(name) {
  const res = await fetch("assets/img/cast/" + name + ".svg");
  if (!res.ok) throw new Error("drawing " + name + ": " + res.status);
  const svg = await res.text(), box = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const layer = (id) => { const m = svg.match(new RegExp('<g id="' + id + '"[^>]*>[\\s\\S]*?</g>')); return m ? m[0].replace(' id="' + id + '"', "") : ""; };
  CAST[name] = { w: +box[1], h: +box[2], k: layer("k"), t: layer("t") };
}
const N = 6, D = 30, EYE = 1.55;
const C = {
  night: new THREE.Color(0x060607), paper: new THREE.Color(0xf4f3ef), dawn: new THREE.Color(0xd9b79a),
  chalk: new THREE.Color(0xf5f5f2), pen: new THREE.Color(0xcfcfcb), ink: new THREE.Color(0x0b0b0c),
  turqN: new THREE.Color(0x40e0d0), turqD: new THREE.Color(0x19c3b6),
  slabN: new THREE.Color(0x5c5d60), slabD: new THREE.Color(0xffffff),
  floorN: new THREE.Color(0x4a4b4d), floorD: new THREE.Color(0xf1f0ec),
  fillN: new THREE.Color(0x26272a), fillD: new THREE.Color(0xffffff),
};

/* ---------- the price line is the road: 120 five-minute closes of EURUSD, 10 March 2025 ---------- */
const CLOSES = [0,39,46,72,40,72,57,63,54,22,21,16,54,-1,17,2,-47,-17,-2,-20,28,-130,-125,-127,-125,-162,-244,-187,-220,-167,-142,-158,-175,-203,-280,-252,-204,-254,-188,-73,50,50,76,106,68,199,176,159,193,229,247,199,289,317,300,302,243,235,277,258,-49,140,69,188,193,161,148,108,150,249,208,154,121,162,139,128,147,198,229,147,188,106,108,86,48,92,115,72,111,96,67,80,63,17,-16,-2,-36,37,35,27,54,23,-9,-1,62,61,69,99,13,-31,-6,-32,-16,46,-41,-82,-114,-125,-39,18];
const lo = Math.min(...CLOSES), hi = Math.max(...CLOSES);
const norm = CLOSES.map((c) => ((c - (lo + hi) / 2) / (hi - lo)) * 2);
const trend = norm.map((_, i) => { let s = 0, k = 0; for (let j = i - 10; j <= i + 10; j++) if (j >= 0 && j < norm.length) { s += norm[j]; k++; } return s / k; });
const Z0 = 16, Z1 = -(N - 1) * D + 0.25;
const along = (arr, z) => { const f = clamp((Z0 - z) / (Z0 - Z1)) * (arr.length - 1), i = Math.min(arr.length - 2, Math.floor(f)); return lerp(arr[i], arr[i + 1], f - i); };
const camX = (z) => along(trend, z) * 1.15;
const calm = (z) => 1 - Math.max(sm(5, 1.5, Math.abs(z + 2 * D)), sm(Z1 + 9, Z1 + 2, z));   // straight through the gate and into the wall
const lineX = (z) => camX(z) + (along(norm, z) - along(trend, z)) * 1.7 * calm(z) - 0.62 * sm(Z1 + 9, Z1 + 1.5, z);

/* ---------- renderer ---------- */
const canvas = $("gl");
const SMALL = Math.min(window.screen.width, window.screen.height) < 600 || matchMedia("(pointer: coarse)").matches;
let DPR = Math.min(window.devicePixelRatio || 1, SMALL ? 1.75 : 2);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(DPR);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
scene.background = C.night.clone();
scene.fog = new THREE.FogExp2(C.night.clone(), 0.03);
const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 400);
scene.add(camera);

const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SMALL ? 0 : 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.45, 0.6, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ---------- materials that change between night and day ---------- */
const tint = [];   // { m, kind } : ink | turq | fill | slab | floor | word
const reg = (m, kind) => { tint.push({ m, kind }); return m; };

/* ---------- textures ---------- */
function grainTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d"), d = x.createImageData(256, 256);
  let seed = 5;
  for (let i = 0; i < d.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = 240 + ((seed >>> 16) % 13);
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const grain = grainTexture();
function grained(rx, ry) { const t = grain.clone(); t.repeat.set(rx, ry); t.needsUpdate = true; return t; }

function glowTexture(stops) {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d"), g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  stops.forEach(([o, a]) => g.addColorStop(o, "rgba(255,255,255," + a + ")"));
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const softGlow = glowTexture([[0, 1], [0.25, 0.42], [0.6, 0.1], [1, 0]]); softGlow.userData.keep = true;
function glow(color, size) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softGlow, color, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0 }));
  s.scale.setScalar(size); return s;
}

const maxAniso = renderer.capabilities.getMaxAnisotropy();
function alphaTex(canvas, keep) {
  const t = new THREE.CanvasTexture(canvas); t.userData.keep = !!keep; t.anisotropy = Math.min(8, maxAniso); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
}

// one layer of a drawing, white on black: the green channel is the coverage
async function raster(markup, vb, W, H) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb + '" width="' + W + '" height="' + H + '"><rect x="-9999" y="-9999" width="29999" height="29999"/><g fill="#fff">' + markup + "</g></svg>";
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })), img = new Image();
  await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("a drawing would not rasterise")); img.src = url; });   // not decode(): Safari rejects it for SVG
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  c.getContext("2d").drawImage(img, 0, 0, W, H);
  URL.revokeObjectURL(url);
  return c;
}

// The board behind a drawing: close the pen lines, fill what they enclose, leave a sticker's margin.
function silhouette(layers, W, H) {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = "#000"; x.fillRect(0, 0, W, H); x.globalCompositeOperation = "lighten";
  layers.forEach((l) => x.drawImage(l, 0, 0, W, H));
  const src = x.getImageData(0, 0, W, H), n = W * H;
  let a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = src.data[i * 4 + 1] > 40 ? 1 : 0;
  const box = (inp, r) => {            // dilation by a (2r+1) box, two running sums
    const tmp = new Uint8Array(n), out = new Uint8Array(n), acc = new Int32Array(Math.max(W, H) + 1);
    for (let y = 0; y < H; y++) {
      acc[0] = 0; for (let xx = 0; xx < W; xx++) acc[xx + 1] = acc[xx] + inp[y * W + xx];
      for (let xx = 0; xx < W; xx++) tmp[y * W + xx] = acc[Math.min(W, xx + r + 1)] - acc[Math.max(0, xx - r)] > 0 ? 1 : 0;
    }
    for (let xx = 0; xx < W; xx++) {
      acc[0] = 0; for (let y = 0; y < H; y++) acc[y + 1] = acc[y] + tmp[y * W + xx];
      for (let y = 0; y < H; y++) out[y * W + xx] = acc[Math.min(H, y + r + 1)] - acc[Math.max(0, y - r)] > 0 ? 1 : 0;
    }
    return out;
  };
  const R = Math.round(H * 0.03), margin = Math.max(2, Math.round(H * 0.008));
  const closed = box(a, R);
  const outside = new Uint8Array(n), stack = [];
  const push = (i) => { if (!closed[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let xx = 0; xx < W; xx++) { push(xx); push((H - 1) * W + xx); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (stack.length) {
    const i = stack.pop(), xx = i % W;
    if (xx > 0) push(i - 1); if (xx < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < n - W) push(i + W);
  }
  const grown = box(outside, R - margin);          // erode the body back, less the margin
  const out = x.createImageData(W, H);
  for (let i = 0; i < n; i++) { const v = grown[i] ? 0 : 255; out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v; out.data[i * 4 + 3] = 255; }
  x.globalCompositeOperation = "source-over"; x.putImageData(out, 0, 0);
  const s = document.createElement("canvas"); s.width = W; s.height = H;   // one soft pass so the cut edge is a curve
  const sx = s.getContext("2d"); if ("filter" in sx) sx.filter = "blur(1.6px)"; sx.drawImage(c, 0, 0);
  return s;
}

const TEXH = SMALL ? 900 : 1400, drawn = {};
// The three textures of a drawing, made once and kept: the rooms are rebuilt when the window turns.
function textures(name) {
  if (!drawn[name]) drawn[name] = (async () => {
    const c = CAST[name], p = Math.round(c.h * 0.06), vb = -p + " " + -p + " " + (c.w + 2 * p) + " " + (c.h + 2 * p);
    const aspect = (c.w + 2 * p) / (c.h + 2 * p), TH = TEXH, TW = Math.round(TH * aspect);
    const [k, t] = await Promise.all([raster(c.k, vb, TW, TH), raster(c.t, vb, TW, TH)]);
    const SH = 440, SW = Math.round(SH * aspect);
    return { c, p, aspect, k: alphaTex(k, true), t: alphaTex(t, true), sil: alphaTex(silhouette([k, t], SW, SH), true) };
  })();
  return drawn[name];
}
// A drawing as a cutout: board, pen, marker. Origin at its feet.
async function figure(name, height, opt = {}) {
  const tx = await textures(name), { c, p, aspect } = tx;
  const H = (height * (c.h + 2 * p)) / c.h, W = H * aspect;
  const geo = new THREE.PlaneGeometry(W, H); geo.translate(0, H / 2 - (height * p) / c.h, 0);
  const g = new THREE.Group(), depth = opt.depth || 1, Mat = opt.unlit ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
  const extra = opt.unlit ? { fog: false, depthTest: false } : {};
  const fill = new THREE.Mesh(geo, new Mat({ color: C.fillN.clone(), alphaMap: tx.sil, alphaTest: 0.5, shadowSide: THREE.DoubleSide, ...extra }));
  if (opt.unlit) { fill.material.color.set(0x0a0a0b); fill.material.transparent = true; fill.material.opacity = 0.9; }
  else { reg(fill.material, "fill"); fill.castShadow = true; fill.material.alphaToCoverage = true; }
  const ink = new THREE.Mesh(geo, new Mat({ color: C.chalk.clone(), alphaMap: tx.k, transparent: true, depthWrite: false, ...extra }));
  const mk = new THREE.Mesh(geo, new Mat({ color: C.turqN.clone(), alphaMap: tx.t, transparent: true, depthWrite: false, ...extra }));
  if (!opt.unlit) { reg(ink.material, "ink"); reg(mk.material, "turq"); mk.material.emissive = C.turqN.clone(); mk.material.emissiveIntensity = 0.22; }
  ink.position.z = 0.05 * depth; mk.position.z = 0.2 * depth;
  if (opt.unlit) { fill.renderOrder = 1000; ink.renderOrder = 1001; mk.renderOrder = 1002; }
  g.add(fill, ink, mk);
  g.userData = { w: (height * c.w) / c.h, h: height, fill, ink, mk };
  return g;
}

// Stencil lettering as its own floating layer. `*word*` is sprayed turquoise. Origin at the block's centre.
function words(lines, width, opt = {}) {
  const px = 200, lh = px * 0.86, pad = 24, font = '900 ' + px + 'px "Big Shoulders Stencil", Impact, sans-serif';
  const probe = document.createElement("canvas").getContext("2d"); probe.font = font; probe.letterSpacing = "5px";
  const parsed = lines.map((l) => l.split("*").map((text, i) => ({ text, accent: i % 2 === 1 })).filter((s) => s.text));
  const widths = parsed.map((segs) => segs.reduce((w, s) => w + probe.measureText(s.text).width, 0));
  const max = Math.max(...widths), cw = Math.ceil(max + pad * 2), ch = Math.ceil(lines.length * lh + pad * 2);
  const mk = () => { const c = document.createElement("canvas"); c.width = cw; c.height = ch; const x = c.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, cw, ch); x.font = font; x.letterSpacing = "5px"; x.fillStyle = "#fff"; x.textBaseline = "alphabetic"; return [c, x]; };
  const [cm, xm] = mk(), [ca, xa] = mk(), [cs, xs] = mk();
  let any = false;
  parsed.forEach((segs, i) => {
    let x = pad + (opt.align === "right" ? max - widths[i] : opt.align === "center" ? (max - widths[i]) / 2 : 0);
    const y = pad + i * lh + px * 0.79;
    segs.forEach((s) => { (s.accent ? xa : xm).fillText(s.text, x, y); xs.fillText(s.text, x, y); any = any || s.accent; x += probe.measureText(s.text).width; });
  });
  const upp = width / max, W = cw * upp, H = ch * upp, geo = new THREE.PlaneGeometry(W, H), g = new THREE.Group();
  const main = new THREE.Mesh(geo, reg(new THREE.MeshLambertMaterial({ color: C.chalk.clone(), emissive: C.chalk.clone(), emissiveIntensity: 0.16, alphaMap: alphaTex(cm), transparent: true, depthWrite: false }), "word"));
  g.add(main);
  if (any) {
    const acc = new THREE.Mesh(geo, reg(new THREE.MeshLambertMaterial({ color: C.turqN.clone(), emissive: C.turqN.clone(), emissiveIntensity: 0.3, alphaMap: alphaTex(ca), transparent: true, depthWrite: false }), "turq"));
    g.add(acc);
  }
  const caster = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ alphaMap: alphaTex(cs), alphaTest: 0.5, colorWrite: false, depthWrite: false, shadowSide: THREE.DoubleSide }));
  caster.castShadow = true; g.add(caster);
  g.userData = { w: W, h: H };
  return g;
}

function slab(w, h, t = 0.2) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, t), reg(new THREE.MeshLambertMaterial({ color: C.slabN.clone(), map: grained(w / 2.2, h / 2.2) }), "slab"));
  m.castShadow = true; m.receiveShadow = true; return m;
}

// A beam you can see. The cone mesh is only a stand-in to draw on: each pixel walks the view ray
// through the cone and adds up the light in the air, so the beam has no edge to find.
function beamMesh(color, angle) {
  const geo = new THREE.CylinderGeometry(0, 1, 1, 40, 1, false); geo.translate(0, -0.5, 0); geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uI: { value: 0 }, uApex: { value: new THREE.Vector3() }, uAxis: { value: new THREE.Vector3(0, 0, -1) }, uCos: { value: Math.cos(angle * 1.5) }, uSig: { value: 2 / Math.pow(angle * 0.5, 2) }, uLen: { value: 1 }, uT: { value: 0 } },
    vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: [
      "uniform vec3 uColor; uniform float uI; uniform vec3 uApex; uniform vec3 uAxis; uniform float uCos; uniform float uSig; uniform float uLen; uniform float uT; varying vec3 vW;",
      "float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }",
      "float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y), mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }",
      "float hash(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }",
      "void main(){",
      "  vec3 ro = cameraPosition, rd = normalize(vW - ro), co = ro - uApex; float c2 = uCos * uCos;",
      "  float da = dot(rd, uAxis), ca = dot(co, uAxis);",
      "  float a = da * da - c2, b = 2.0 * (da * ca - dot(rd, co) * c2), c = ca * ca - dot(co, co) * c2;",
      "  float disc = b * b - 4.0 * a * c, ta = -1e9, tb = 1e9;",
      "  if (abs(a) > 1e-6) { float sq = sqrt(max(disc, 0.0)), r1 = (-b - sq) / (2.0 * a), r2 = (-b + sq) / (2.0 * a), lo = min(r1, r2), hi = max(r1, r2);",
      "    if (a < 0.0) { if (disc <= 0.0) discard; ta = lo; tb = hi; } else if (disc > 0.0) { if (da > 0.0) ta = hi; else tb = lo; } }",
      "  if (abs(da) > 1e-5) { float h0 = -ca / da, h1 = (uLen - ca) / da; ta = max(ta, min(h0, h1)); tb = min(tb, max(h0, h1)); } else if (ca < 0.0 || ca > uLen) discard;",
      "  ta = max(ta, 0.0); if (tb <= ta) discard;",
      "  float dt = (tb - ta) / 20.0, acc = 0.0, j = hash(gl_FragCoord.xy);",
      "  vec3 drift = vec3(uT * 0.06, -uT * 0.025, uT * 0.04);",
      "  for (int i = 0; i < 20; i++) { vec3 v = co + rd * (ta + (float(i) + j) * dt); float h = dot(v, uAxis), cs = h / max(length(v), 1e-4);",
      "    float d = exp(-(1.0 - cs) * uSig) * smoothstep(uCos, mix(uCos, 1.0, 0.3), cs); float f = clamp(1.0 - h / uLen, 0.0, 1.0);",
      "    vec3 w = v + uApex; float n = 0.35 + 0.85 * vn(w * 0.8 + drift) + 0.35 * vn(w * 2.3 - drift);",
      "    acc += d * n * f * f / (1.0 + h * 0.3); }",
      "  float v = acc * dt * 1.3; gl_FragColor = vec4(uColor * uI * v / (1.0 + 0.6 * v), 1.0);",
      "}"].join("\n"),
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.BackSide, transparent: true, fog: false,
  }));
  m.frustumCulled = false; m.userData.angle = angle; return m;
}
const _v = new THREE.Vector3();
function aimBeam(mesh, from, to, reach) {
  const u = mesh.material.uniforms, L = Math.min(reach, from.distanceTo(to)), r = L * Math.tan(mesh.userData.angle * 1.5) * 1.02;
  mesh.position.copy(from); mesh.lookAt(to); mesh.scale.set(r, r, L);
  u.uApex.value.copy(from); u.uAxis.value.copy(to).sub(from).normalize(); u.uLen.value = L; u.uT.value = performance.now() / 1000;
}

/* ---------- the world ---------- */
const floor = new THREE.Mesh(new THREE.PlaneGeometry(260, 420), reg(new THREE.MeshLambertMaterial({ color: C.floorN.clone(), map: grained(90, 150) }), "floor"));
floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, -(N - 1) * D / 2); floor.receiveShadow = true; scene.add(floor);

const hemi = new THREE.HemisphereLight(0xffffff, 0xcfccc4, 0.03); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 0); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 140 });
scene.add(sun, sun.target);
C.sunLow = new THREE.Color(0xffb878); C.sunHigh = new THREE.Color(0xfff4e4);
const sunGlow = glow(0xffe6c4, 130);
const fillLamp = new THREE.SpotLight(0xffffff, 0, 0, 0.5, 1, 1); scene.add(fillLamp, fillLamp.target); scene.add(sunGlow);

// the road
const M = 1100, ribbon = new THREE.BufferGeometry();
{
  const pos = new Float32Array((M + 1) * 6), idx = [];
  for (let k = 0; k <= M; k++) {
    const z = lerp(Z0, Z1, k / M), x = lineX(z), dz = (Z1 - Z0) / M, dx = lineX(z + dz) - lineX(z - dz);
    const len = Math.hypot(dx, 2 * dz), nx = (-2 * dz) / len, nz = dx / len, w = 0.05;
    pos.set([x + nx * w, 0.02, z + nz * w, x - nx * w, 0.02, z - nz * w], k * 6);
    if (k < M) idx.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
  }
  ribbon.setAttribute("position", new THREE.BufferAttribute(pos, 3)); ribbon.setIndex(idx);
}
const road = new THREE.Mesh(ribbon, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
road.frustumCulled = false; scene.add(road);
const head = new THREE.Mesh(new THREE.CircleGeometry(0.1, 24), new THREE.MeshBasicMaterial({ color: 0xffffff }));
head.rotation.x = -Math.PI / 2; scene.add(head);
const headLight = new THREE.PointLight(0x40e0d0, 0, 6, 1.6); scene.add(headLight);
const headGlow = glow(0x40e0d0, 1.5); scene.add(headGlow);

// the torch: the light itself, the beam, the dust in it
const TORCH = { angle: 0.4, reach: 22 };
const torch = new THREE.SpotLight(0xfff3df, 0, 0, TORCH.angle, 0.85, 1.2);
torch.castShadow = true; torch.shadow.mapSize.set(SMALL ? 1024 : 2048, SMALL ? 1024 : 2048);
torch.shadow.camera.near = 0.4; torch.shadow.camera.far = 60; torch.shadow.bias = -0.0012; torch.shadow.normalBias = 0.02; torch.shadow.radius = 5;
camera.add(torch); scene.add(torch.target);
const torchBeam = beamMesh(0xfff0d6, TORCH.angle); scene.add(torchBeam);
const lensGlow = glow(0xfff0d6, 0.5); lensGlow.material.depthTest = false; lensGlow.renderOrder = 1003; camera.add(lensGlow);

const DUST = SMALL ? 500 : 1300;
const dust = (() => {
  const g = new THREE.BufferGeometry(), p = new Float32Array(DUST * 3), s = new Float32Array(DUST * 3);
  let seed = 9; const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < DUST * 3; i += 3) { p[i] = r() * 18; p[i + 1] = r() * 6; p[i + 2] = r() * 24; s[i] = r(); s[i + 1] = r(); s[i + 2] = r(); }
  g.setAttribute("position", new THREE.BufferAttribute(p, 3)); g.setAttribute("aSeed", new THREE.BufferAttribute(s, 3));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uCam: { value: new THREE.Vector3() }, uLP: { value: new THREE.Vector3() }, uLD: { value: new THREE.Vector3(0, 0, -1) }, uCos: { value: Math.cos(TORCH.angle) }, uT: { value: 0 }, uI: { value: 0 }, uPx: { value: 60 } },
    vertexShader: "uniform vec3 uCam; uniform vec3 uLP; uniform vec3 uLD; uniform float uCos; uniform float uT; uniform float uI; uniform float uPx; attribute vec3 aSeed; varying float vA;" +
      "void main(){ vec3 box = vec3(18.0, 6.0, 24.0); vec3 p = position + vec3(sin(uT * 0.11 + aSeed.x * 6.3) * 0.5, uT * 0.035 * (0.4 + aSeed.y), cos(uT * 0.09 + aSeed.z * 6.3) * 0.5);" +
      "p.xz = mod(p.xz - uCam.xz + box.xz * 0.5, box.xz) - box.xz * 0.5 + uCam.xz; p.y = mod(p.y, box.y) + 0.05;" +
      "vec3 d = p - uLP; float dist = length(d); float c = dot(d / dist, uLD); float cone = smoothstep(uCos, mix(uCos, 1.0, 0.55), c);" +
      "vA = cone * uI / (1.0 + dist * 0.1); vec4 mv = viewMatrix * vec4(p, 1.0); gl_PointSize = uPx * (0.4 + aSeed.x * 0.8) / max(1.5, -mv.z); gl_Position = projectionMatrix * mv; }",
    fragmentShader: "varying float vA; void main(){ float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)); gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * vA * a, 1.0); }",
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
  }));
  m.frustumCulled = false; scene.add(m); return m;
})();

/* ---------- the six rooms; each is built around the path's x at its depth ---------- */
let ST = [], rooms = null, portrait = false;
const tintBase = tint.length;
const place = (o, x, y, z, ry) => { o.position.set(x, y, z); if (ry) o.rotation.y = ry; return o; };
const FX = {};                                   // everything the frame loop drives
const L = (wide, tall) => (portrait ? tall : wide);   // one value for a wide screen, another for a tall one
function unbuild(group) {
  group.traverse((o) => {
    if (o.geometry && !o.isSprite) o.geometry.dispose();
    if (o.material) { ["map", "alphaMap"].forEach((k) => { const t = o.material[k]; if (t && !t.userData.keep) t.dispose(); }); o.material.dispose(); }
    if (o.isLight && o.shadow && o.shadow.map) o.shadow.map.dispose();
  });
  scene.remove(group);
}

// Rooms are laid out twice: wide (the drawing beside its words) and tall (the words over the drawing).
async function buildRooms() {
  const tall = portrait, next = [], fx = {}, root = new THREE.Group(), keep = tint.splice(tintBase);
  const room = (i) => { const z = -i * D, x = camX(z), g = new THREE.Group(); g.position.set(x, 0, z); root.add(g); return (next[i] = { z, x, group: g, focus: new THREE.Vector3(), pin: new THREE.Vector3(), pinH: 2.5 }); };
  try {
    /* 0 — the dark: only the torch */
    {
      const s = room(0), wall = slab(L(9.4, 5.9), L(4.9, 6.6)), g = new THREE.Group();
      place(g, L(5.6, 3.6), 0, 0, L(-0.14, -0.08)); s.group.add(g);
      g.add(place(wall, 0, L(2.45, 3.3), 0));
      g.add(place(words(L(["THE NEXT BAR", "IS *DARK.*"], ["THE NEXT", "BAR IS", "*DARK.*"]), L(6.6, 4.3)), L(-0.6, 0), L(2.75, 3.75), 0.42));
      s.focus.set(s.x + L(3.0, 3.5), L(2.2, 1.5), s.z);
      s.pin.set(s.x + L(5.0, 3.6), L(2.75, 3.75), s.z + 0.4); s.pinH = L(3.6, 4.6); s.pinW = L(7.4, 4.9);
    }

    /* 1 — afterwards: a cold tube catches */
    {
      const s = room(1), wall = slab(L(9.2, 5.9), L(4.7, 6.9)), g = new THREE.Group();
      place(g, L(5.5, 3.6), 0, 0, L(-0.12, -0.08)); s.group.add(g);
      g.add(place(wall, 0, L(2.35, 3.45), 0));
      g.add(place(words(L(["AFTERWARDS,", "EVERYONE *KNEW.*"], ["AFTERWARDS,", "EVERYONE", "*KNEW.*"]), L(4.5, 4.1)), L(1.75, 0.1), L(3.2, 4.85), 0.4));
      const bench = await figure("bench", L(2.55, 2.3)); g.add(place(bench, L(-1.7, 0), 0, 1.25));
      const tx = L(-1.2, 0), ty = L(4.3, 6.5);
      const tube = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: 0x000000 }));
      g.add(place(tube, tx, ty, 2.6));
      const tl = new THREE.SpotLight(0xdbe8ff, 0, 0, 1.05, 1, 1);
      place(tl, tx, ty, 2.9); place(tl.target, tx + 0.4, 1.2, 0); g.add(tl, tl.target);
      tl.castShadow = true; tl.shadow.mapSize.set(1024, 1024); tl.shadow.bias = -0.002; tl.shadow.camera.near = 0.5; tl.shadow.camera.far = 20; tl.shadow.radius = 6;
      const tg = glow(0xdbe8ff, 3.2); g.add(place(tg, tx, ty, 2.6));
      Object.assign(fx, { tube, tubeLight: tl, tubeGlow: tg, tubeI: L(8, 13) });
      s.focus.set(s.x + L(3.0, 3.6), L(2.1, 1.6), s.z);
      s.pin.set(s.x + L(3.8, 3.6), 1.25, s.z + 1.2); s.pinH = L(2.55, 2.3); s.pinW = L(3.7, 3.4);
    }

    /* 2 — no peeking: a wall as tall as her reach, a gate, warm light behind it */
    {
      const s = room(2), Hw = 2.86, gap = 0.85, gx = L(-2.35, -1.8);
      const left = slab(18, Hw, 0.3), right = slab(18, Hw, 0.3);
      s.group.add(place(left, -gap - 9, Hw / 2, 0), place(right, gap + 9, Hw / 2, 0));
      const girl = await figure("peek", 2.8); s.group.add(place(girl, gx, 0, 0.2));
      const w = words(["NO *PEEKING.*"], L(5.2, 4.9));
      s.group.add(tall ? place(w, 0.25, Hw + w.userData.h / 2 - 0.1, 0) : place(w, 4.3, 1.55, 0.42));   // tall: the words stand on the wall
      const hinge = new THREE.Group(); place(hinge, -gap, 0, -0.1); s.group.add(hinge);
      const gate = new THREE.Mesh(new THREE.BoxGeometry(gap * 2, Hw, 0.09), reg(new THREE.MeshLambertMaterial({ color: C.slabN.clone(), map: grained(1, 1.4) }), "slab"));
      gate.castShadow = true; gate.receiveShadow = true; place(gate, gap, Hw / 2, 0); hinge.add(gate);
      const warm = new THREE.SpotLight(0xffc48a, 0, 0, 0.62, 0.7, 1);
      place(warm, 0.9, 2.5, -7.5); place(warm.target, -0.2, 0, 7); s.group.add(warm, warm.target);
      warm.castShadow = true; warm.shadow.mapSize.set(1024, 1024); warm.shadow.bias = -0.0015; warm.shadow.camera.near = 1; warm.shadow.camera.far = 40; warm.shadow.radius = 4;
      const bulb = glow(0xffc48a, 2.2); s.group.add(place(bulb, 0.9, 2.5, -7.5));
      const haze = glow(0xffb070, 26); s.group.add(place(haze, 0, 2.2, -9));
      Object.assign(fx, { hinge, warm, bulb, haze });
      s.focus.set(s.x + L(0.45, 0.2), L(1.75, 1.3), s.z);
      s.pin.set(s.x + gx, 1.5, s.z + 0.2); s.pinH = 2.8; s.pinW = 1.7;
      s.fill = { from: [s.x + gx - 1.8, 3.0, s.z + 5.5], to: [s.x + gx, 1.5, s.z], color: 0xffd2a6, k: 9 };
    }

    /* 3 — lose in private: a searchlight that finds nothing */
    {
      const s = room(3), wall = slab(L(7.6, 5.7), L(5.6, 7.2)), g = new THREE.Group(), gx = L(4.9, 3.5);
      place(g, gx, 0, 0, L(-0.12, -0.08)); s.group.add(g);
      g.add(place(wall, 0, L(2.8, 3.6), 0));
      const cx = L(-1.3, -0.3), cy = L(2.9, 4.5), cam = await figure("camera", 2.2, { depth: 0.8 }); g.add(place(cam, cx, cy, 0.3));
      g.add(place(words(["LOSE IN", "*PRIVATE.*"], L(3.9, 4.0)), L(1.35, 0), L(1.55, 2.2), 0.4));
      const sl = new THREE.SpotLight(0xf3f6ff, 0, 0, 0.3, 0.6, 1);
      place(sl, cx + 0.85, cy + 0.85, 0.7); g.add(sl, sl.target);
      const sb = beamMesh(0xe9f0ff, 0.29); root.add(sb);
      Object.assign(fx, { search: sl, searchBeam: sb, sweep: L([-3.6, 3.4], [-3.2, 2.5]) });
      s.focus.set(s.x + L(2.9, 3.5), L(2.5, 1.8), s.z);
      s.pin.set(s.x + gx + cx, cy + 1.1, s.z + 0.4); s.pinH = 2.2; s.pinW = 2.5;
      s.fill = { from: [s.x + gx + cx - 2, 1.2, s.z + 5], to: [s.x + gx + cx, cy + 1.0, s.z], color: 0xe6eeff, k: L(8, 11) };
    }

    /* 4 — win from loss: the sun comes up behind the letters */
    {
      const s = room(4), mx = L(-2.9, -1.35), mh = L(2.2, 1.9);
      const man = await figure("gardener", mh); s.group.add(place(man, mx, 0, 0.9));
      const w = words(L(["*WIN* FROM", "LOSS."], ["*WIN*", "FROM", "LOSS."]), L(6.2, 3.0)); s.group.add(place(w, L(4.3, 2.2), w.userData.h / 2 - 0.12, -2.6));
      fx.sprout = man.userData.mk.material;
      s.focus.set(s.x + L(1.5, 0.6), L(1.75, 1.3), s.z - 1);
      s.pin.set(s.x + mx, mh * 0.5, s.z + 0.9); s.pinH = mh; s.pinW = mh * 1.05;
      s.fill = { from: [s.x + mx + 1.9, 2.2, s.z + 7], to: [s.x + mx, 1.1, s.z + 0.9], color: 0xffe2c4, k: 5, day: true };
    }

    /* 5 — your turn: daylight, the wall, the can */
    {
      const s = room(5), wall = slab(60, 9, 0.4), bx = L(0.85, 0.95);
      s.group.add(place(wall, 0, 4.5, -0.2));
      const boy = await figure("sprayer", 2.75); s.group.add(place(boy, bx, 0, 0.75));
      s.group.add(place(words(["YOUR", "*TURN.*"], 2.9), L(-3.6, -0.5), L(2.35, 4.75), 0.3));
      // the mark, sprayed on the wall itself
      const can = document.createElement("canvas"), mark = Sprayer(can, 440, 370);
      const tex = new THREE.CanvasTexture(can); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = Math.min(8, maxAniso);
      const piece = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5 * 370 / 440), new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false }));
      s.group.add(place(piece, L(-0.35, -0.3), 1.72, 0.02));
      Object.assign(fx, { mark, markTex: tex });
      s.focus.set(s.x + L(-0.4, 0), L(2.0, 1.5), s.z);
      s.pin.set(s.x + bx - 0.5, 1.7, s.z + 0.75); s.pinH = 3.0; s.pinW = 2.2;
    }
  } catch (e) { tint.push(...keep); unbuild(root); throw e; }

  if (tall !== portrait) { unbuild(root); return buildRooms(); }   // the window turned while this was being built
  if (rooms) unbuild(rooms);
  rooms = root; scene.add(root); ST = next; Object.assign(FX, fx);
  sprayed = false; day = -1;
}

/* ---------- the spray can (from the old hero), painting into a texture ---------- */
function Sprayer(canvas, W, H) {
  const k = 3, ctx = canvas.getContext("2d");
  let seed = 3, queue = [];
  canvas.width = W * k; canvas.height = H * k; ctx.setTransform(k, 0, 0, k, 0, 0);
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const g = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  const dot = (x, y, r, c, a) => { ctx.globalAlpha = a; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1; };
  const puff = (x, y, r, c) => { dot(x + g() * r * 0.1, y + g() * r * 0.1, r * 0.9, c, 0.93); for (let i = 0; i < 10; i++) dot(x + g() * r * 2, y + g() * r * 2, 0.3 + rnd() * 0.8, c, 0.2 + rnd() * 0.6); };
  const api = {
    busy: () => queue.length > 0,
    clear() { queue = []; seed = 3; ctx.clearRect(0, 0, W, H); ctx.strokeStyle = "#0b0b0c"; ctx.lineWidth = 37; ctx.lineJoin = "miter"; ctx.beginPath(); ctx.moveTo(106.5, 84); ctx.lineTo(106.5, 185.6); ctx.lineTo(154, 185.6); ctx.stroke(); return api; },
    stroke(pts, r, c, per) {
      const atoms = [];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1.2, r * 0.3)));
        for (let j = 0; j <= n; j++) { const x = a[0] + (b[0] - a[0]) * j / n, y = a[1] + (b[1] - a[1]) * j / n; atoms.push(() => puff(x, y, r, c)); }
      }
      queue.push({ atoms, per: per || 3 }); return api;
    },
    fill(poly, r, c, per) {
      const ys = poly.map((p) => p[1]), y0 = Math.max(...ys), y1 = Math.min(...ys), pts = []; let flip = false;
      for (let y = y0 - r * 0.6; y > y1 + r * 0.4; y -= r * 1.1) {
        const xs = [];
        for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if (a[1] !== b[1] && (a[1] - y) * (b[1] - y) <= 0) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); }
        if (xs.length < 2) continue;
        let l = Math.min(...xs) + r * 0.7, rt = Math.max(...xs) - r * 0.7; if (rt < l) l = rt = (l + rt) / 2;
        pts.push(flip ? [rt, y] : [l, y], flip ? [l, y] : [rt, y]); flip = !flip;
      }
      return api.stroke(pts, r, c, per || 7);
    },
    drip(x, y, len, w, c) { const atoms = []; let yy = y, v = 2.4; while (yy < y + len) { const py = yy; atoms.push(() => dot(x, py, w / 2, c, 1)); yy += v; v = Math.max(0.35, v * 0.965); } atoms.push(() => dot(x, y + len, w * 0.72, c, 1)); queue.push({ atoms, per: 2 }); return api; },
    step() { const op = queue[0]; if (!op) return false; for (let i = 0; i < op.per && op.atoms.length; i++) op.atoms.shift()(); if (!op.atoms.length) queue.shift(); return true; },
  };
  return api.clear();
}
function sprayMark() {
  const tq = "#19c3b6";
  FX.mark.clear().stroke([[154, 185.6], [198.5, 185.6], [198.5, 86]], 18.5, tq, 3).fill([[198.5, 16], [144, 92], [253, 92]], 4.6, tq, 18)
    .drip(186, 204, 26, 6, tq).drip(211, 202, 12, 4, tq).drip(243, 94, 16, 4, tq);
  FX.markTex.needsUpdate = true;
}

/* ---------- layout ---------- */
let W = 0, H = 0, dwell = 9, vTan = 0.42, hTan = 0.75, rebuilding = null;
const lens = new THREE.Vector3(), lensW = new THREE.Vector3();
function layout(force) {
  const cw = canvas.clientWidth || window.innerWidth, ch = canvas.clientHeight || window.innerHeight;
  if (!force && cw === W && ch === H) return;
  W = cw; H = ch;
  const was = portrait; portrait = W / H < 0.85;
  camera.fov = portrait ? 58 : 46; camera.aspect = W / H; camera.updateProjectionMatrix();
  renderer.setPixelRatio(DPR); renderer.setSize(W, H, false); composer.setPixelRatio(DPR); composer.setSize(W, H);
  vTan = Math.tan((camera.fov * Math.PI) / 360); hTan = vTan * camera.aspect;
  dwell = portrait ? clamp(3.25 / hTan, 10, 16) : clamp(4.9 / hTan, 9, 14);   // far enough back that a room fits the width
  dust.material.uniforms.uPx.value = H * DPR * 0.035;
  if (FX.kid) {
    const zk = 2.4, vh = 2 * zk * vTan, vw = vh * camera.aspect, hk = vh * (portrait ? 0.2 : 0.5), wk = hk * FX.kid.userData.w;
    FX.kid.scale.setScalar(hk);
    // wide: feet at the bottom edge. tall: standing on the caption, which takes the bottom quarter of the screen
    FX.kidHome = new THREE.Vector3(-vw / 2 + wk * 0.5 + vw * 0.012, -vh / 2 + (portrait ? vh * 0.27 : -hk * 0.03), -zk);
    FX.kidSize = { hk, wk };
  }
  if (rooms && was !== portrait && !rebuilding) rebuilding = buildRooms().catch(fail).then(() => { rebuilding = null; });
}

/* ---------- state ---------- */
const walk = $("walk"), root = document.documentElement, foot = document.querySelector("footer");
const roomEls = Array.from(document.querySelectorAll(".room")), dotEls = Array.from(document.querySelectorAll("#dots i")), hint = $("hint");
let lifted = -1, sTarget = 0, s = 0, day = -1, tPrev = 0, tStart = 0, started = false, dead = false;
const mouse = { x: 0.3, y: 0.22, tx: 0.3, ty: 0.22, at: -1e9 };
const aim = new THREE.Vector3(), look = new THREE.Vector3(), ahead = new THREE.Vector3(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), close = new THREE.Vector3();
let isDay = false, score = null, soundOn = false, lastStation = -1, sprayed = false, tinked = false, gated = false, speed = 0;
let open = null, openAt = 0, zoom = 0;          // the room whose detail is out, where the walk stood when it opened, and how far the camera has pushed in
let slow = 0, frames = 0, tier = 0;

function readScroll() {
  const r = walk.getBoundingClientRect(), span = r.height - window.innerHeight;
  sTarget = clamp(-r.top / span) * (N - 1);
}
const uOf = (sv) => { const i = Math.min(N - 2, Math.floor(sv)), f = sv - i; return i + ease(clamp((f - 0.2) / 0.6)) * 0.94 + f * 0.06; };
const flick = (a) => (a < 0.15 ? 0.05 : a < 0.2 ? 1 : a < 0.32 ? 0.08 : a < 0.36 ? 0.9 : a < 0.5 ? 0.12 : a < 0.56 ? 1 : a < 0.62 ? 0.3 : 1);

function applyDay(d) {
  if (Math.abs(d - day) < 0.002) return;
  day = d;
  const k = sm(0.16, 0.4, d);   // pen and lettering flip from chalk to ink as the sky passes mid-grey
  tint.forEach(({ m, kind }) => {
    if (kind === "ink") m.color.lerpColors(C.pen, C.ink, k);
    else if (kind === "word") { m.color.lerpColors(C.chalk, C.ink, k); m.emissive.copy(C.chalk); m.emissiveIntensity = 0.16 * (1 - sm(0, 0.3, d)); }
    else if (kind === "turq") { m.color.lerpColors(C.turqN, C.turqD, d); m.emissive.copy(m.color); }
    else if (kind === "fill") m.color.lerpColors(C.fillN, C.fillD, d);
    else if (kind === "slab") m.color.lerpColors(C.slabN, C.slabD, d);
    else if (kind === "floor") m.color.lerpColors(C.floorN, C.floorD, d);
  });
  bloom.strength = 0.45 * (1 - sm(0.05, 0.55, d));
  road.material.color.lerpColors(C.turqN, C.turqD, d).multiplyScalar(lerp(1.7, 1, d));
  head.material.color.copy(road.material.color);
}

// A slow device gets fewer pixels first, then loses the bloom, then the shadows. It keeps the walk.
function easeOff() {
  tier++;
  if (tier === 1 && DPR > 1) DPR = Math.max(1, DPR - 0.5);
  else if (tier <= 2) { tier = 2; bloom.enabled = false; }
  else if (tier === 3) { renderer.shadowMap.enabled = false; scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; }); }
  else if (tier === 4) DPR = Math.max(0.6, DPR * 0.6);
  layout(true);
}

function frame(ms) {
  if (dead || !root.classList.contains("depth")) { dead = true; return; }
  const t = ms / 1000, real = t - tPrev || 0.016, dt = Math.min(0.25, real); tPrev = t;
  if (!tStart) tStart = t;
  if (started && real < 1) { slow += real; if (++frames === 50) { if (slow / frames > 0.03 && tier < 4) easeOff(); slow = 0; frames = 0; } }
  layout(false);
  readScroll();
  const before = s;
  s += (sTarget - s) * (1 - Math.exp(-dt * 5.5)); if (Math.abs(sTarget - s) < 0.0006) s = sTarget;
  speed = lerp(speed, Math.abs(s - before) / dt, 0.2);
  const u = uOf(s), i = Math.round(u), st = ST[i];
  if (open && Math.abs(sTarget - openAt) > 0.14) setOpen(null);
  zoom += ((open ? 1 : 0) - zoom) * (1 - Math.exp(-dt * 3.6));
  const z = ease(clamp(zoom));
  // nobody steering: the torch wanders on its own, so a phone has a living light too
  if (t - mouse.at > 4) { mouse.tx = 0.24 + 0.22 * Math.sin(t * 0.37); mouse.ty = (portrait ? 0.3 : 0.2) + 0.13 * Math.sin(t * 0.53 + 1); }
  mouse.x += (mouse.tx - mouse.x) * (1 - Math.exp(-dt * 6)); mouse.y += (mouse.ty - mouse.y) * (1 - Math.exp(-dt * 6));

  /* camera: along the road; turned to the room when you stand in it; pushed in on the drawing while its detail is out */
  const zc = dwell - u * D, cx = camX(zc);
  camera.position.set(cx + mouse.x * 0.3, EYE + mouse.y * 0.1 + Math.sin(u * D * 1.3) * 0.02, zc);
  ahead.set(camX(zc - 14), 1.45, zc - 14);
  const pull = u <= i ? sm(0.5, 0.08, i - u) : sm(0.2, 0.02, u - i);
  look.lerpVectors(ahead, st.focus, pull);
  if (z > 0.001) {
    const share = portrait ? 0.86 : 0.78 * (1 - Math.min(0.42, 480 / W));   // of the width the sheet leaves free
    const far = Math.max(st.pinH / ((portrait ? 0.34 : 0.62) * 2 * vTan), st.pinW / (share * 2 * hTan));
    close.set(st.pin.x + (portrait ? 0 : -0.4), clamp(st.pin.y, 1.1, 2.6), st.pin.z + far);
    camera.position.lerp(close, z); look.lerp(st.pin, z);
  }
  camera.lookAt(look); camera.rotateY(-mouse.x * 0.035 * (1 - z)); camera.rotateX(mouse.y * 0.02 * (1 - z));
  // leave room for the sheet: it takes the right of a wide screen and the bottom of a tall one
  if (z > 0.001) { if (portrait) camera.rotateX(-Math.atan(0.5 * vTan) * z); else camera.rotateY(-Math.atan(Math.min(0.42, 480 / W) * hTan) * z); }
  camera.updateMatrixWorld();

  /* day */
  applyDay(sm(3.6, 4.05, s));
  const night = 1 - day, glowT = sm(3.5, 3.85, s), paperT = sm(4.0, 4.6, s);
  if (paperT <= 0) scene.background.lerpColors(C.night, C.dawn, glowT); else scene.background.lerpColors(C.dawn, C.paper, paperT);
  scene.fog.color.copy(scene.background);
  scene.fog.density = lerp(0.03, 0.0115, sm(4.3, 4.85, s));
  hemi.intensity = 0.03 + 0.5 * sm(3.6, 4.0, s) + 1.3 * sm(4.1, 4.65, s);
  if ((glowT > 0.45) !== isDay) { isDay = glowT > 0.45; root.classList.toggle("day", isDay); }

  /* the road: lit only as far as now */
  const zNow = zc - 8.5, f = clamp((Z0 - zNow) / (Z0 - Z1));
  ribbon.setDrawRange(0, Math.floor(f * M) * 6);
  head.position.set(lineX(zNow), 0.03, zNow); headLight.position.set(head.position.x, 0.35, zNow); headGlow.position.copy(headLight.position);
  headLight.intensity = 2.2 * night; headGlow.material.opacity = 0.5 * night;
  head.visible = f < 0.999;

  /* the torch */
  const intro = clamp((t - tStart - 0.25) / 1.1), on = (intro < 1 ? flick(intro) : 1) * (1 - sm(3.5, 3.95, s));
  const { hk, wk } = FX.kidSize, out = Math.max(sm(3.5, 4.0, s), z);
  FX.kid.position.copy(FX.kidHome); FX.kid.position.y -= out * hk * (portrait ? 3 : 1.25); FX.kid.position.x += mouse.x * -0.03; FX.kid.position.y += mouse.y * -0.02;
  FX.kid.visible = out < 0.999;
  lens.set(FX.kid.position.x + (0.894 - 0.5) * wk, FX.kid.position.y + (1 - 0.326) * hk, FX.kid.position.z - 0.05);
  torch.position.copy(lens); lensGlow.position.copy(lens); lensGlow.material.opacity = 0.75 * on * (1 - z);
  lensW.copy(lens).applyMatrix4(camera.matrixWorld);
  tmp.set(mouse.x, mouse.y, 0.5).unproject(camera).sub(camera.position).normalize();
  aim.copy(camera.position).addScaledVector(tmp, dwell + 1.5).lerp(st.pin, z);
  torch.target.position.copy(aim);
  torch.intensity = 25 * on * (1 - 0.35 * z);
  aimBeam(torchBeam, lensW, aim, TORCH.reach); torchBeam.material.uniforms.uI.value = 0.42 * on * (1 - z);
  const du = dust.material.uniforms;
  du.uCam.value.copy(camera.position); du.uLP.value.copy(lensW); du.uLD.value.copy(aim).sub(lensW).normalize(); du.uT.value = t; du.uI.value = 1.5 * on;

  /* 1: the tube catches as you arrive, and hums */
  const tubeOn = (s < 0.5 ? 0.05 : flick(sm(0.5, 0.86, s))) * (1 - sm(1.35, 1.75, s)), hum = 1 + Math.sin(t * 47) * 0.015;
  FX.tubeLight.intensity = FX.tubeI * tubeOn * hum; FX.tube.material.color.setRGB(1.25 * tubeOn, 1.35 * tubeOn, 1.6 * tubeOn); FX.tubeGlow.material.opacity = 0.2 * tubeOn;
  if (s > 0.56 && s < 1.3 && !tinked) { tinked = true; score && soundOn && score.shot("tink"); } else if (s < 0.4) tinked = false;

  /* 2: the gate swings while you stand at it; the wedge of warm light comes to your feet */
  const swing = sm(1.8, 2.14, s), warmOn = (0.22 + 0.78 * sm(1.3, 1.85, s)) * sm(0.7, 1.2, s) * (1 - sm(2.32, 2.7, s));
  FX.hinge.rotation.y = swing * 1.85;
  FX.warm.intensity = 80 * warmOn; FX.bulb.material.opacity = 0.9 * warmOn; FX.haze.material.opacity = 0.16 * warmOn * night;
  if (s > 1.84 && s < 2.3 && !gated) { gated = true; score && soundOn && score.shot("gate"); } else if (s < 1.6) gated = false;

  /* 3: the searchlight sweeps the floor and passes over you */
  const sOn = sm(2.25, 2.8, s) * (1 - sm(3.3, 3.75, s));
  FX.search.target.position.set(FX.sweep[0] + Math.sin(t * 0.55) * FX.sweep[1], 0, 5.5 + Math.cos(t * 0.37) * 1.5);
  FX.search.intensity = 60 * sOn;
  FX.search.updateMatrixWorld(); FX.search.target.updateMatrixWorld();
  FX.search.getWorldPosition(tmp); FX.search.target.getWorldPosition(tmp2);
  aimBeam(FX.searchBeam, tmp, tmp2, 16); FX.searchBeam.material.uniforms.uI.value = 0.8 * sOn;

  /* 4 → 5: the sun clears the far wall behind the letters, then swings round to light that wall */
  const rise = sm(3.7, 4.15, s), el = lerp(lerp(0.1, 0.4, rise), 0.86, sm(4.3, 4.85, s)), az = lerp(0.34, 2.5, sm(4.2, 4.6, s));
  tmp.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  sun.target.position.set(cx, 0, zc - 9); sun.position.copy(sun.target.position).addScaledVector(tmp, 60);
  sun.intensity = lerp(3.8, 2.5, sm(4.3, 4.9, s)) * sm(3.68, 3.98, s); sun.color.lerpColors(C.sunLow, C.sunHigh, sm(0.1, 0.6, el)); sunGlow.material.color.copy(sun.color);
  sunGlow.position.copy(camera.position).addScaledVector(tmp, 150); sunGlow.material.opacity = sm(2.9, 3.8, s) * 0.8 * (1 - sm(4.35, 4.9, s) * 0.7);
  FX.sprout.emissiveIntensity = 0.22 + 0.9 * sm(3.7, 4.1, s) * (1 - sm(4.3, 4.7, s));

  /* 5: the can */
  if (s > 4.78 && !sprayed) { sprayed = true; sprayMark(); score && soundOn && score.shot("spray"); }
  else if (s < 4.3 && sprayed) { sprayed = false; FX.mark.clear(); FX.markTex.needsUpdate = true; }
  if (FX.mark.busy()) { FX.mark.step(); FX.mark.step(); if (real > 0.03) { FX.mark.step(); FX.mark.step(); } FX.markTex.needsUpdate = true; }

  const near2 = Math.round(s), fl = ST[near2].fill;
  if (fl) { fillLamp.position.fromArray(fl.from); fillLamp.target.position.fromArray(fl.to); fillLamp.color.set(fl.color); fillLamp.intensity = fl.k * sm(0.5, 0.2, Math.abs(s - near2)) * (fl.day ? 1 - sm(4.2, 4.5, s) : night); } else fillLamp.intensity = 0;

  /* shadows only where a light is on */
  torch.shadow.autoUpdate = on > 0.01; FX.tubeLight.shadow.autoUpdate = tubeOn > 0.02; FX.warm.shadow.autoUpdate = warmOn > 0.01; sun.shadow.autoUpdate = sun.intensity > 0.01;

  /* the page around the picture */
  if (near2 !== lastStation) {
    lastStation = near2;
    roomEls.forEach((el2, k) => el2.classList.toggle("on", k === near2));
    dotEls.forEach((el2, k) => el2.classList.toggle("on", k === near2));
    hint.classList.toggle("on", near2 === 0);
  }
  root.style.setProperty("--cap", sm(0.34, 0.16, Math.abs(s - near2)).toFixed(3));
  walk.dataset.s = s.toFixed(3);
  const lift = Math.max(0, Math.round(window.innerHeight - foot.getBoundingClientRect().top));
  if (lift !== lifted) { lifted = lift; root.style.setProperty("--lift", lift + "px"); }
  if (score && soundOn) { score.setStation(near2); score.schedule(score.ctx.currentTime + 0.5); score.setSpeed(clamp(speed * 1.4)); }

  composer.render();
  if (!started) { started = true; root.classList.add("ready"); }
  requestAnimationFrame(frame);
}

/* ---------- a room's detail: the sheet slides out, the camera walks up to the drawing ---------- */
function setOpen(el, quiet) {
  if (open === el) return;
  const was = open; open = el;
  root.classList.toggle("opened", !!el);          // first: the caption (and its button) is hidden while a sheet is out
  if (was) {
    was.classList.remove("open"); was.querySelector(".more").setAttribute("aria-expanded", "false");
    if (!el && !quiet) was.querySelector(".more").focus({ preventScroll: true });
    setTimeout(() => { if (open !== was) was.classList.remove("in"); }, 700);
  }
  if (el) {
    el.classList.add("open", "in"); el.querySelector(".more").setAttribute("aria-expanded", "true");
    openAt = sTarget;
    el.querySelector(".detail .x").focus({ preventScroll: true });
  }
}

/* ---------- sound ---------- */
function setSound(on) {
  if (on && !score) { const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return; score = new Score(new Ctx()); }
  soundOn = on;
  if (score) { if (on) { score.ctx.resume(); score.fade(0.85, 2.5); } else score.fade(0, 0.6); }
  $("snd").setAttribute("aria-pressed", String(on));
  root.classList.toggle("sound", on);
}

/* ---------- start, or hand the page back to the plain column ---------- */
function fail(e) {
  if (dead || !root.classList.contains("depth")) { dead = true; return; }
  dead = true; console.warn("SMC Replay: the walk-through could not start; showing the plain page.", e);
  if (score) score.fade(0, 0.2);
  if (window.__landingPlain) window.__landingPlain();
}

(async function start() {
  await Promise.all([document.fonts.load('900 100px "Big Shoulders Stencil"'), document.fonts.ready, ...Object.keys(CAST).map(loadCast)]);
  FX.kid = await figure("torch", 1, { unlit: true, depth: 0.2 });
  FX.kid.userData.ink.material.color.setScalar(0.62); FX.kid.userData.mk.material.color.copy(C.turqN).multiplyScalar(0.8);
  camera.add(FX.kid);
  layout(true);
  await buildRooms();
  applyDay(0);

  const point = (x, y) => { const r = canvas.getBoundingClientRect(); mouse.tx = ((x - r.left) / r.width) * 2 - 1; mouse.ty = -(((y - r.top) / r.height) * 2 - 1); mouse.at = performance.now() / 1000; };
  window.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") point(e.clientX, e.clientY); }, { passive: true });
  window.addEventListener("touchmove", (e) => { const p = e.touches[0]; if (p) point(p.clientX, p.clientY); }, { passive: true });
  $("snd").addEventListener("click", () => setSound(!soundOn));
  const goTo = (k) => window.scrollTo({ top: walk.getBoundingClientRect().top + window.scrollY + ((walk.offsetHeight - window.innerHeight) * k) / (N - 1), behavior: "smooth" });
  $("walkLoud").addEventListener("click", () => { setSound(true); goTo(1); });
  $("walkQuiet").addEventListener("click", () => goTo(1));
  roomEls.forEach((el) => {
    const more = el.querySelector(".more"); if (!more) return;
    more.addEventListener("click", () => setOpen(open === el ? null : el));
    el.querySelector(".detail .x").addEventListener("click", () => setOpen(null));
  });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) setOpen(null); });
  canvas.addEventListener("pointerdown", () => { if (open) setOpen(null, true); });
  document.addEventListener("visibilitychange", () => { if (score && soundOn) score.fade(document.hidden ? 0 : 0.85, 0.4); });
  requestAnimationFrame(frame);
})().catch(fail);

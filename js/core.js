'use strict';
/* 公共底座：数学工具、噪声、GLSL 片段库、几何构建器、全屏 Pass。
   three.js 核心库在 main.js 里动态加载后挂到 window.THREE，其余代码全部手写。 */
const App = window.App = {};

/* ---------- 数学 ---------- */
const M = App.M = {
  clamp: (x, a = 0, b = 1) => x < a ? a : x > b ? b : x,
  lerp: (a, b, t) => a + (b - a) * t,
  smooth(a, b, x) { const t = M.clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); },
  // 与帧率无关的指数趋近
  damp: (a, b, rate, dt) => b + (a - b) * Math.exp(-rate * dt),
  mod: (x, n) => ((x % n) + n) % n,
  // 环上的最短有符号差
  wrapDiff(a, b, n) { let d = M.mod(a - b, n); return d > n / 2 ? d - n : d; },
  rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
};

/* CPU 梯度噪声（地形、散布用） */
{
  const r = M.rng(90210), P = new Uint8Array(512), GX = new Float32Array(256), GY = new Float32Array(256);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 512; i++) P[i] = perm[i & 255];
  for (let i = 0; i < 256; i++) { const a = r() * Math.PI * 2; GX[i] = Math.cos(a); GY[i] = Math.sin(a); }
  M.noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const X = xi & 255, Y = yi & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const g = (ix, iy, dx, dy) => { const h = P[P[ix & 255] + (iy & 255)]; return GX[h] * dx + GY[h] * dy; };
    const a = g(X, Y, fx, fy), b = g(X + 1, Y, fx - 1, fy), c = g(X, Y + 1, fx, fy - 1), d = g(X + 1, Y + 1, fx - 1, fy - 1);
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
  };
  M.fbm = (x, y, oct = 5, gain = .5) => {
    let s = 0, a = .5;
    for (let i = 0; i < oct; i++) { s += a * M.noise(x, y); const t = x * 1.62 + y * 1.18; y = y * 1.62 - x * 1.18; x = t; a *= gain; }
    return s;
  };
  M.ridge = (x, y, oct = 5) => {
    let s = 0, a = .5, w = 1;
    for (let i = 0; i < oct; i++) {
      let n = 1 - Math.abs(M.noise(x, y)); n *= n; s += a * n * w; w = M.clamp(n * 1.6);
      const t = x * 1.62 + y * 1.18; y = y * 1.62 - x * 1.18; x = t; a *= .5;
    }
    return s;
  };
}

/* ---------- 画质分级：自动按渲染器判断，也可在界面里切换（记在本机，刷新后生效） ---------- */
App.TIERS = {
  high: { name: '高', skyW: 3072, skyH: 640, steps: 46, n3: 96, fft: 256, grass: 90000, shadow: 4096, msaa: 4, px: 3.2e6, dpr: 1.5, oa: 400, or: 190, ao: true, fancy: true, minScale: .5 },
  mid: { name: '中', skyW: 2048, skyH: 448, steps: 32, n3: 64, fft: 128, grass: 42000, shadow: 2048, msaa: 4, px: 1.5e6, dpr: 1, oa: 260, or: 130, ao: true, fancy: true, minScale: .5 },
  low: { name: '低', skyW: 1024, skyH: 256, steps: 20, n3: 40, fft: 64, grass: 9000, shadow: 1024, msaa: 0, px: 2.3e5, dpr: 1, oa: 140, or: 80, ao: false, fancy: false, minScale: .6 }
};
App.pickQuality = gl => {
  const e = gl.getExtension('WEBGL_debug_renderer_info'), gpu = String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  const soft = /Basic Render|SwiftShader|llvmpipe|Software/i.test(gpu); let t = null; try { t = localStorage.getItem('pelican-quality'); } catch (_) { }
  const m = /q=(high|mid|low)/.exec(location.search); if (m) t = m[1];
  if (!App.TIERS[t]) t = soft ? 'low' : /Mobile|Android|iPhone|iPad/i.test(navigator.userAgent) || /Intel|UHD|Iris|Mali|Adreno/i.test(gpu) ? 'mid' : 'high';
  return App.Q = { tier: t, soft, gpu, ...App.TIERS[t] };
};

/* ---------- 全局共享 uniform：所有材质引用同一批对象，改一处全场生效 ---------- */
App.initUniforms = () => {
  const V3 = THREE.Vector3;
  App.U = {
    uTime: { value: 0 },
    uSunDir: { value: new V3(0, 1, 0) },     // 真实太阳方向
    uMoonDir: { value: new V3(0, 1, 0) },
    uLightDir: { value: new V3(0, 1, 0) },   // 当前主光（太阳或月亮）
    uLightCol: { value: new V3(1, 1, 1) },   // 主光颜色 × 强度
    uNight: { value: 0 },                    // 0 白天 → 1 夜晚
    uSkyA: { value: null }, uSkyB: { value: null }, uSkyMix: { value: 0 }, uSkyLow: { value: null },
    uNoise3: { value: null },
    uCam: { value: new V3() },
    uRider: { value: new V3() },             // 骑手位置（草会躲开它）
    uSpeed: { value: 0 }
  };
};

/* ---------- GLSL 片段库 ---------- */
App.GLSL = {
  noise: /* glsl */`
    uint pH(uint x){ x ^= x >> 16u; x *= 0x7feb352dU; x ^= x >> 15u; x *= 0x846ca68bU; x ^= x >> 16u; return x; }
    float hh2(vec2 p){ ivec2 i = ivec2(floor(p)); return float(pH(uint(i.x) * 73856093u ^ uint(i.y) * 19349663u)) / 4294967295.; }
    float hh3(vec3 p){ ivec3 i = ivec3(floor(p)); return float(pH(uint(i.x) * 73856093u ^ uint(i.y) * 19349663u ^ uint(i.z) * 83492791u)) / 4294967295.; }
    float vn2(vec2 p){ vec2 i = floor(p), f = p - i; f = f*f*(3.-2.*f);
      return mix(mix(hh2(i), hh2(i+vec2(1,0)), f.x), mix(hh2(i+vec2(0,1)), hh2(i+vec2(1,1)), f.x), f.y); }
    float vn3(vec3 p){ vec3 i = floor(p), f = p - i; f = f*f*(3.-2.*f);
      return mix(mix(mix(hh3(i), hh3(i+vec3(1,0,0)), f.x), mix(hh3(i+vec3(0,1,0)), hh3(i+vec3(1,1,0)), f.x), f.y),
                 mix(mix(hh3(i+vec3(0,0,1)), hh3(i+vec3(1,0,1)), f.x), mix(hh3(i+vec3(0,1,1)), hh3(i+vec3(1,1,1)), f.x), f.y), f.z); }
    float fb2(vec2 p){ float s = 0., a = .5; for(int i=0;i<4;i++){ s += a*vn2(p); p = mat2(1.6,1.2,-1.2,1.6)*p + 17.3; a *= .5; } return s; }
    float fb3(vec3 p){ float s = 0., a = .5; for(int i=0;i<4;i++){ s += a*vn3(p); p = p*2.03 + 11.7; a *= .5; } return s; }
  `,
  // 天空贴图：方位角 × 仰角（低仰角处分辨率更高），全场的反射、雾色、环境光都从这里取
  sky: /* glsl */`
    uniform sampler2D uSkyA, uSkyB, uSkyLow; uniform float uSkyMix;
    vec2 skyUV(vec3 d){ float e = asin(clamp(d.y, 0., 1.)) * .63661977;
      return vec2(atan(d.z, d.x) * .15915494 + .5, pow(e, .75)); }
    vec4 skyMap(vec3 d){ vec2 u = skyUV(d); return mix(textureLod(uSkyA, u, 0.), textureLod(uSkyB, u, 0.), uSkyMix); }
    vec3 skyLow(vec3 d){ return textureLod(uSkyLow, skyUV(d), 0.).rgb; }
  `
};

/* ---------- 全屏 Pass ---------- */
{
  let cam, geo, scene, mesh;
  App.Pass = class {
    constructor(frag, uniforms = {}, opt = {}) {
      if (!cam) {
        cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
        scene = new THREE.Scene(); mesh = new THREE.Mesh(geo); mesh.frustumCulled = false; scene.add(mesh);
        scene.matrixWorldAutoUpdate = false;
      }
      this.u = uniforms;
      // 循环上界乘一个值恒为 1 的 uniform：D3D 编译器就不会把循环整个展开，编译从几十秒降到毫秒级
      frag = frag.replace(/(for\s*\(int (\w+)=-?\d+;\s*\2<=?)(\d+);/g, '$1$3*uOne;'); uniforms.uOne = { value: 1 };
      this.mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false,
        blending: opt.blending ?? THREE.NoBlending, transparent: !!opt.blending,
        vertexShader: 'out vec2 vUv; void main(){ vUv = position.xy*.5+.5; gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: 'precision highp float; precision highp int; precision highp sampler3D; uniform int uOne;\n' +
          (opt.mrt ? 'layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;' : 'out vec4 o0;') + '\nin vec2 vUv;\n' + frag
      });
    }
    render(r, target, layer = 0) {
      mesh.material = this.mat;
      const ac = r.autoClear; r.autoClear = false;
      r.setRenderTarget(target, layer); r.render(scene, cam);
      r.autoClear = ac;
    }
  };
  App.rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false, ...o
  });
}

/* ---------- 几何构建器：把很多零件合批进一个 BufferGeometry ---------- */
App.Builder = class {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.x = {}; }
  get count() { return this.p.length / 3; }
  vert(x, y, z, nx, ny, nz, r = 1, g = 1, b = 1, u = 0, v = 0) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(r, g, b); this.u.push(u, v); return this.count - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  // 自定义属性：name → [itemSize, array]
  ext(name, size, ...vals) { (this.x[name] ||= [size, []])[1].push(...vals); }
  // 合并一个现成几何体；color 可为 [r,g,b] 或 (x,y,z,i)=>[r,g,b]
  add(geo, mat4, color = [1, 1, 1]) {
    const g = mat4 ? geo.clone().applyMatrix4(mat4) : geo, base = this.count;
    const P = g.attributes.position, N = g.attributes.normal, T = g.attributes.uv;
    for (let i = 0; i < P.count; i++) {
      const c = typeof color === 'function' ? color(P.getX(i), P.getY(i), P.getZ(i), i) : color;
      this.vert(P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), c[0], c[1], c[2], T ? T.getX(i) : 0, T ? T.getY(i) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.i.push(base + g.index.getX(i));
    else for (let i = 0; i < P.count; i++) this.i.push(base + i);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry(), F = (a, s) => new THREE.BufferAttribute(new Float32Array(a), s);
    g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3));
    g.setAttribute('color', F(this.c, 3)); g.setAttribute('uv', F(this.u, 2));
    for (const k in this.x) g.setAttribute(k, F(this.x[k][1], this.x[k][0]));
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.i), 1) : new THREE.BufferAttribute(new Uint16Array(this.i), 1));
    return g;
  }
};

/* 参数曲面：fn(u,v) → {p:[x,y,z], c:[r,g,b]}，法线用有限差分求 */
App.surface = (nu, nv, fn, { flip = false, extra, e: opts_e = 1e-3 } = {}) => {
  const B = new App.Builder(), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), e = opts_e;
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = i / nu, v = j / nv, q = fn(u, v), p = q.p;
    const u0 = Math.max(0, u - e), u1 = Math.min(1, u + e), v0 = Math.max(0, v - e), v1 = Math.min(1, v + e);
    const pu0 = fn(u0, v).p, pu1 = fn(u1, v).p, pv0 = fn(u, v0).p, pv1 = fn(u, v1).p;
    a.set(pu1[0] - pu0[0], pu1[1] - pu0[1], pu1[2] - pu0[2]); b.set(pv1[0] - pv0[0], pv1[1] - pv0[1], pv1[2] - pv0[2]);
    n.crossVectors(a, b); if (n.lengthSq() < 1e-16) n.set(0, 1, 0); n.normalize(); if (flip) n.negate();
    const c = q.c || [1, 1, 1];
    B.vert(p[0], p[1], p[2], n.x, n.y, n.z, c[0], c[1], c[2], u, v);
    if (extra) extra(B, u, v, q);
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const s = nv + 1, A = i * s + j, C = A + s;
    if (flip) B.quad(A, A + 1, C + 1, C); else B.quad(A, C, C + 1, A + 1);
  }
  return B;
};

/* 小工具 */
App.tube = (pts, r, mat, seg = 40, rad = 8, closed = false) => {
  const curve = pts.isCurve ? pts : new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, rad, closed), mat);
};
// 两点之间的圆台
App.rod = (a, b, r0, r1, mat, seg = 12) => {
  const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), L = D.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, L, seg, 1), mat);
  m.position.copy(A).addScaledVector(D, .5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), D.normalize()); return m;
};
App.shadow = o => { o.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };
App.lin = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
/* 给内置材质打补丁：把共享 uniform 和自定义 GLSL 注入 */
App.patch = (mat, { uniforms = {}, vHead = '', fHead = '', v = {}, f = {}, key = '' }) => {
  mat.onBeforeCompile = s => {
    for (const k in uniforms) s.uniforms[k] = uniforms[k];
    s.vertexShader = vHead + '\n' + s.vertexShader; s.fragmentShader = fHead + '\n' + s.fragmentShader;
    for (const k in v) s.vertexShader = s.vertexShader.replace(`#include <${k}>`, v[k].replace('@@', `\n#include <${k}>\n`));
    for (const k in f) s.fragmentShader = s.fragmentShader.replace(`#include <${k}>`, f[k].replace('@@', `\n#include <${k}>\n`));
  };
  mat.customProgramCacheKey = () => key || (vHead + fHead + JSON.stringify(v) + JSON.stringify(f));
  return mat;
};

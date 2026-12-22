'use strict';
/* 自行车：复古沙滩车。坐标系：+Z 前进、+Y 向上、+X 骑手左侧，原点在两轮中点的地面上。 */
App.fishGeo = () => {
  const { surface, M } = App, S = Math.sin, PI = Math.PI;
  const B = surface(18, 14, (u, v) => {
    const a = v * PI * 2, w = Math.pow(S(PI * Math.min(1, .06 + u * .97)), .75) * (1 - .35 * u) + .012, x = Math.cos(a) * w * .10, y = S(a) * w * .20, up = y > 0 ? 1 : 0;
    const k = M.smooth(-.4, .7, S(a)), bar = up * (.75 + .25 * S(u * 60 + S(a) * 3)); return { p: [x, y, .5 - u], c: [M.lerp(.86, .07, k * bar), M.lerp(.88, .24, k * bar), M.lerp(.90, .36, k * bar)] };
  }, { flip: true });
  const fin = (pts, c) => { const id = pts.map(p => B.vert(p[0], p[1], p[2], 1, 0, 0, ...c)); for (let i = 1; i < id.length - 1; i++) B.tri(id[0], id[i], id[i + 1]); };
  const c = [.10, .30, .42]; fin([[0, 0, -.44], [0, .20, -.68], [0, .03, -.58]], c); fin([[0, 0, -.44], [0, .03, -.58], [0, -.20, -.68]], c);
  fin([[0, .16, .18], [0, .30, .0], [0, .22, -.10], [0, .12, -.16]], c); fin([[0, -.14, -.05], [0, -.24, -.18], [0, -.09, -.22]], c);
  for (const s of [-1, 1]) { fin([[s * .08, -.03, .22], [s * .30, .02, .02], [s * .26, .0, -.10], [s * .08, -.05, .10]], [.30, .55, .66]); B.add(new THREE.SphereGeometry(.026, 8, 6), new THREE.Matrix4().makeTranslation(s * .062, .045, .36), [.9, .85, .6]); B.add(new THREE.SphereGeometry(.017, 8, 6), new THREE.Matrix4().makeTranslation(s * .078, .045, .365), [.01, .01, .01]); }
  return B.build();
};

App.createBike = () => {
  const { tube, rod, surface, Builder, M, lin, patch, GLSL, U } = App, { sin, cos, PI, hypot, acos, sqrt, atan2 } = Math, V3 = THREE.Vector3;
  const root = new THREE.Group(), steer = new THREE.Group(), front = new THREE.Group();
  const phys = (color, o) => new THREE.MeshPhysicalMaterial({ color, roughness: .3, ...o });
  const paint = phys(0x0c8f8a, { metalness: .35, roughness: .32, clearcoat: 1, clearcoatRoughness: .06 }), cream = phys(0xf2e6cb, { roughness: .35, clearcoat: .8, clearcoatRoughness: .12 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, metalness: 1, roughness: .13 }), steel = new THREE.MeshStandardMaterial({ color: 0x8b8f93, metalness: 1, roughness: .34 }), dark = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: .6, metalness: .3 });
  const leather = patch(phys(0x7a3d1a, { roughness: .5, clearcoat: .35, clearcoatRoughness: .35 }), { key: 'leather', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL;', f: { color_fragment: 'float lt = vn3(vL*420.)*.5+vn3(vL*150.)*.5; diffuseColor.rgb *= .72+.5*lt;' } });

  const WR = .339, RH = [0, WR, -.50], FH = [0, WR, .56], BB = [0, .29, -.04], HB = [0, .68, .405], HT = [0, .84, .352], CR = .105;

  /* 车架 */
  root.add(tube([[0, .29, -.04], [0, .50, -.115], [0, .70, -.19]], .0155, paint, 12, 14), rod([0, .69, -.186], [0, .775, -.218], .0125, .0125, chrome));
  root.add(tube([[0, .715, .393], [0, .60, .30], [0, .43, .13], [0, .29, -.04]], .019, paint, 40, 16), tube([[0, .80, .365], [0, .755, .22], [0, .655, .03], [0, .585, -.147]], .0155, paint, 40, 14), tube([[0, .765, .378], [0, .69, .22], [0, .565, .03], [0, .47, -.105]], .0125, paint, 40, 12));
  for (const s of [-1, 1]) {
    root.add(tube([[s * .012, .30, -.055], [s * .042, .315, -.18], [s * .055, .335, -.42], [s * .055, WR, -.50]], .0095, paint, 24, 10));
    root.add(tube([[s * .008, .655, -.172], [s * .036, .60, -.24], [s * .055, .42, -.44], [s * .055, WR, -.50]], .008, paint, 24, 10));
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(.011, .011, .014, 6), chrome); nut.rotation.z = PI / 2; nut.position.set(s * .068, WR, -.5); root.add(nut);
  }
  root.add(rod(HB, HT, .023, .023, paint, 20), rod([0, .674, .407], [0, .69, .4017], .027, .027, chrome, 20), rod([0, .83, .3553], [0, .846, .35], .027, .027, chrome, 20));
  const bbs = new THREE.Mesh(new THREE.CylinderGeometry(.026, .026, .075, 20), paint); bbs.rotation.z = PI / 2; bbs.position.set(...BB); root.add(bbs);

  /* 前叉、把立、车把（随转向轴转动） */
  const axis = new V3(0, HT[1] - HB[1], HT[2] - HB[2]).normalize(); steer.position.set(...HT); front.position.set(-HT[0], -HT[1], -HT[2]); steer.add(front); root.add(steer);
  for (const s of [-1, 1]) front.add(tube([[s * .012, .672, .409], [s * .046, .645, .418], [s * .05, .50, .465], [s * .05, .39, .52], [s * .05, WR, .56]], .0105, paint, 30, 12));
  front.add(rod([0, .80, .365], [0, .945, .317], .0125, .0125, chrome), rod([0, .945, .317], [0, .955, .352], .013, .013, chrome));
  const bar = []; for (const s of [-1, 1]) { const p = [[.285, 1.0, .085], [.287, 1.003, .16], [.272, 1.0, .235], [.215, .99, .305], [.11, .966, .347], [0, .955, .352]].map(v => [v[0] * s, v[1], v[2]]); bar.push(...(s < 0 ? p : p.slice(0, 5).reverse())); }
  front.add(tube(bar, .0105, chrome, 120, 12));
  const grips = {}; for (const s of [-1, 1]) {
    const g = tube([[s * .285, 1.0, .08], [s * .287, 1.003, .16], [s * .284, 1.0025, .195]], .0165, leather, 16, 14); front.add(g); for (const z of [.082, .194]) { const r = new THREE.Mesh(new THREE.TorusGeometry(.0165, .003, 6, 18), chrome); r.position.set(s * .285, 1.0, z); front.add(r); }
    front.add(tube([[s * .272, .99, .235], [s * .29, .965, .20], [s * .296, .958, .11]], .0045, chrome, 14, 8), tube([[s * .268, .99, .24], [s * .20, .95, .40], [s * .06, .86, .44], [s * .02, .72, .42]], .0032, dark, 30, 6));
    const o = new THREE.Object3D(); o.position.set(s * .286, 1.012, .142); front.add(o); grips[s] = o;
  }
  const bell = new THREE.Mesh(new THREE.SphereGeometry(.026, 24, 12, 0, PI * 2, 0, PI / 2), chrome); bell.position.set(.20, .998, .312); bell.rotation.x = -.35; front.add(bell, rod([.20, .984, .308], [.20, 1.0, .312], .009, .009, dark));

  /* 挡泥板 */
  const fender = (h, a0, a1, mat) => new THREE.Mesh(surface(56, 10, (u, v) => { const a = M.lerp(a0, a1, u), b = (v - .5) * 2.5, r = WR + .006 + .017 * cos(b), x = sin(b) * .034; return { p: [x, h[1] + sin(a) * r, h[2] + cos(a) * r] }; }).build(), mat);
  cream.side = THREE.DoubleSide; root.add(fender(RH, .30, 3.42, cream)); front.add(fender(FH, .42, 2.62, cream));
  for (const s of [-1, 1]) { root.add(rod([s * .06, WR, -.5], [s * .030, .30, -.855], .0025, .0025, chrome, 6), rod([s * .06, WR, -.5], [s * .030, .60, -.755], .0025, .0025, chrome, 6)); front.add(rod([s * .05, WR, .56], [s * .030, .52, .875], .0025, .0025, chrome, 6)); }

  /* 车轮：轮胎、轮圈、交叉编制的辐条、花鼓 */
  const tyreMat = patch(new THREE.MeshStandardMaterial({ roughness: .85 }), { key: 'tyre', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL;', f: { color_fragment: 'float rr = length(vL.xy), an = atan(vL.y,vL.x); float tr = smoothstep(.327,.330,rr); float gr = step(.45, fract(an*22.+abs(vL.z)*60.)); diffuseColor.rgb = mix(vec3(.74,.62,.42), vec3(.028)*(1.+.8*gr), tr); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.16,.12,.08), tr*.35*fb2(vec2(an*8.,vL.z*90.)));' } });
  const wheel = () => {
    const g = new THREE.Group(), X = o => { o.rotation.y = PI / 2; g.add(o); return o; };
    X(new THREE.Mesh(new THREE.TorusGeometry(WR - .022, .0215, 18, 96), tyreMat)); const rim = X(new THREE.Mesh(new THREE.TorusGeometry(.293, .011, 10, 96), chrome)); rim.scale.z = 1.25;
    const B = new Builder(), up = new V3(0, 1, 0), a = new V3(), b = new V3(), sp = new THREE.CylinderGeometry(.00125, .00125, 1, 5, 1, true);
    for (let i = 0; i < 36; i++) { const sd = i % 2 ? 1 : -1, dr = (i >> 1) % 2 ? 1 : -1, t = i / 36 * PI * 2, h = t + dr * 1.15; a.set(sd * .029, sin(h) * .024, cos(h) * .024); b.set(sd * .003, sin(t) * .287, cos(t) * .287); const d = b.clone().sub(a), L = d.length(); B.add(sp, new THREE.Matrix4().compose(a.clone().lerp(b, .5), new THREE.Quaternion().setFromUnitVectors(up, d.normalize()), new V3(1, L, 1))); }
    g.add(new THREE.Mesh(B.build(), chrome)); for (const [r, w, x] of [[.014, .09, 0], [.028, .004, .029], [.028, .004, -.029]]) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 20), chrome); m.rotation.z = PI / 2; m.position.x = x; g.add(m); }
    // 高速时的辐条残影
    const bl = new THREE.Mesh(new THREE.RingGeometry(.03, .285, 64, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uK: { value: 0 }, uLightCol: U.uLightCol, uSkyLow: U.uSkyLow }, vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec2 vP; uniform float uK; uniform vec3 uLightCol; uniform sampler2D uSkyLow; void main(){ float a = atan(vP.y,vP.x), s = .6+.4*sin(a*18.); gl_FragColor = vec4(uLightCol*.10+textureLod(uSkyLow,vec2(.3,.6),0.).rgb*.5, uK*.16*s*smoothstep(.29,.03,length(vP))); }' })); X(bl); g.userData.blur = bl.material.uniforms.uK;
    const rf = new THREE.Mesh(new THREE.BoxGeometry(.008, .05, .016), new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0xff5a00, emissiveIntensity: .25, roughness: .2 })); rf.position.set(0, .19, 0); g.add(rf);
    return g;
  };
  const wR = wheel(), wF = wheel(); wR.position.set(...RH); wF.position.set(...FH); root.add(wR); front.add(wF);

  /* 传动：牙盘、曲柄、脚踏、飞轮、逐节滚动的链条（右侧 = -X） */
  const crank = new THREE.Group(); crank.position.set(...BB); root.add(crank); const cx = -.047, RA = .078, RB = .031;
  const gear = (R, n, holes) => {
    const s = new THREE.Shape(); for (let i = 0; i <= n * 4; i++) { const a = i / (n * 4) * PI * 2, r = R + [-.004, .0035, .0035, -.004][i % 4]; i ? s.lineTo(cos(a) * r, sin(a) * r) : s.moveTo(cos(a) * r, sin(a) * r); }
    for (let i = 0; i < holes; i++) { const a0 = i / holes * PI * 2, w = PI / holes * .72, h = new THREE.Path(); h.absarc(0, 0, R * .80, a0 - w, a0 + w, false); h.absarc(0, 0, R * .40, a0 + w * .6, a0 - w * .6, true); s.holes.push(h); }
    const g = new THREE.ExtrudeGeometry(s, { depth: .003, bevelEnabled: false, curveSegments: 10 }); g.rotateY(PI / 2); g.translate(cx - .0015, 0, 0); return g;
  };
  crank.add(new THREE.Mesh(gear(RA, 34, 6), chrome)); const cog = new THREE.Mesh(gear(RB, 14, 0), steel); cog.position.set(...RH); root.add(cog);
  const pedals = {}; for (const s of [-1, 1]) {
    const d = s; crank.add(rod([s * .058, 0, 0], [s * .072, d * CR, 0], .0115, .0085, chrome, 12)); const p = new THREE.Group(); p.position.set(s * .118, d * CR, 0); crank.add(p); pedals[s] = p;
    p.add(rod([-s * .045, 0, 0], [s * .045, 0, 0], .005, .005, steel, 8)); for (const z of [-.028, .028]) { const b = new THREE.Mesh(new THREE.BoxGeometry(.078, .017, .018), dark); b.position.z = z; p.add(b); const r = new THREE.Mesh(new THREE.BoxGeometry(.05, .009, .004), new THREE.MeshStandardMaterial({ color: 0xffa21a, emissive: 0xff7a00, emissiveIntensity: .3 })); r.position.set(0, 0, z + Math.sign(z) * .010); p.add(r); }
    for (const x of [-.034, .034]) { const b = new THREE.Mesh(new THREE.BoxGeometry(.006, .013, .07), steel); b.position.x = x; p.add(b); }
  }
  const dz = RH[2] - BB[2], dy = RH[1] - BB[1], CL = hypot(dz, dy), del = atan2(dy, dz), be = acos((RA - RB) / CL), st = sqrt(CL * CL - (RA - RB) ** 2), arcA = RA * (2 * PI - 2 * be), arcB = RB * 2 * be, PER = arcA + arcB + 2 * st, NL = 96;
  const linkG = new Builder(); { const e = new THREE.SphereGeometry(.0048, 8, 5), I = (x, z, sx, sz) => new THREE.Matrix4().compose(new V3(x, 0, z), new THREE.Quaternion(), new V3(sx, 1, sz)); for (const x of [-.0035, .0035]) { linkG.add(e, I(x, -.0055, .22, 1)); linkG.add(e, I(x, .0055, .22, 1)); linkG.add(new THREE.BoxGeometry(.002, .0062, .011), I(x, 0, 1, 1)); } }
  const chain = new THREE.InstancedMesh(linkG.build(), steel, NL); chain.frustumCulled = false; root.add(chain);
  const cP = new V3(), cQ = new THREE.Quaternion(), cS = new V3(1, 1, 1), cM = new THREE.Matrix4(), cE = new THREE.Euler();
  const chainAt = u => { // → [z, y, 切向角]
    u = M.mod(u, PER); let f; if (u < arcA) { f = del + be + u / RA; return [BB[2] + cos(f) * RA, BB[1] + sin(f) * RA, f + PI / 2]; } u -= arcA;
    f = del - be; const ax = BB[2] + cos(f) * RA, ay = BB[1] + sin(f) * RA, bx = RH[2] + cos(f) * RB, by = RH[1] + sin(f) * RB; if (u < st) { const k = u / st, sag = sin(k * PI) * -.006; return [M.lerp(ax, bx, k), M.lerp(ay, by, k) + sag, atan2(by - ay, bx - ax)]; } u -= st;
    if (u < arcB) { f = del - be + u / RB; return [RH[2] + cos(f) * RB, RH[1] + sin(f) * RB, f + PI / 2]; } u -= arcB;
    f = del + be; const cxx = RH[2] + cos(f) * RB, cy = RH[1] + sin(f) * RB, dx = BB[2] + cos(f) * RA, dyy = BB[1] + sin(f) * RA, k = u / st; return [M.lerp(cxx, dx, k), M.lerp(cy, dyy, k), atan2(dyy - cy, dx - cxx)];
  };

  /* 弹簧皮座 */
  root.add(new THREE.Mesh(surface(36, 28, (u, v) => { const a = v * PI * 2, z = M.lerp(-.375, -.075, u), w = M.lerp(.098, .021, M.smooth(.18, .82, u)) * Math.pow(sin(PI * M.clamp(.02 + u * .965)), .42), t = .017 + .012 * (1 - u), y = .800 + .018 * Math.pow(Math.abs(u - .55) * 1.8, 2); return { p: [cos(a) * w, y + sin(a) * (sin(a) > 0 ? t : t * 1.15) * (1 - .25 * Math.abs(cos(a))), z] }; }, { flip: true }).build(), leather));
  for (const s of [-1, 1]) { const p = []; for (let i = 0; i <= 90; i++) { const a = i / 90 * PI * 2 * 5; p.push([s * .055 + cos(a) * .0145, .738 + i / 90 * .050, -.325 + sin(a) * .0145]); } root.add(tube(p, .0028, chrome, 180, 6), tube([[s * .055, .738, -.325], [s * .03, .752, -.25], [s * .012, .772, -.12]], .004, chrome, 16, 6)); }

  /* 后货架 + 风车 + 尾灯 */
  for (const s of [-1, 1]) root.add(tube([[s * .035, .70, -.27], [s * .045, .725, -.42], [s * .045, .728, -.72]], .005, chrome, 20, 8), rod([s * .045, .727, -.68], [s * .06, WR, -.5], .004, .004, chrome, 8)); for (let i = 0; i < 6; i++) root.add(rod([-.045, .727, -.40 - i * .06], [.045, .727, -.40 - i * .06], .0035, .0035, chrome, 6));
  const tail = new THREE.MeshStandardMaterial({ color: 0x7a0a08, emissive: 0xff1a0a, emissiveIntensity: .4, roughness: .2 }), tl = new THREE.Mesh(new THREE.SphereGeometry(.02, 16, 12), tail); tl.scale.z = .6; tl.position.set(0, .665, -.665 - .055); root.add(tl);
  root.add(rod([.04, .72, -.70], [.055, 1.13, -.78], .0035, .003, cream, 8)); const pin = new THREE.Group(); pin.position.set(.055, 1.13, -.768); root.add(pin);
  { const B = new Builder(), cs = [0xe4572e, 0xf3a712, 0x29a19c, 0xf6efe0].map(lin); for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2, r = .095, p = (an, rr, z) => [cos(an) * rr, sin(an) * rr, z], q = [p(a, .004, .004), p(a, r, 0), p(a + .55, r * .82, .022), p(a + .42, r * .3, .026)], id = q.map(v => B.vert(...v, sin(a) * .3, -cos(a) * .3, .9, ...cs[i % 4])); B.quad(...id); } pin.add(new THREE.Mesh(B.build(), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .45, metalness: .1 }))); const k = new THREE.Mesh(new THREE.SphereGeometry(.009, 10, 8), chrome); k.position.z = .014; pin.add(k); }

  /* 藤编车筐 + 前灯 */
  const wick = patch(new THREE.MeshStandardMaterial({ color: 0xb98a4e, roughness: .78 }), { key: 'wick', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL;', f: { color_fragment: 'diffuseColor.rgb *= .55+.75*vn3(vL*vec3(90.,240.,90.));' } });
  const bk = new THREE.Group(); bk.position.set(0, .755, .575); front.add(bk); {
    const hw = t => .118 + .042 * t, hd = t => .085 + .030 * t, HH = .185, ring = (t, a) => { const p = 3.2, c = cos(a), s = sin(a), k = 1 / Math.pow(Math.abs(c) ** p + Math.abs(s) ** p, 1 / p); return [c * k * hw(t), t * HH, s * k * hd(t)]; }, R = 40;
    for (let j = 0; j < 13; j++) { const t = (j + .3) / 13, pts = []; for (let i = 0; i < R * 2; i++) { const a = i / (R * 2) * PI * 2, p = ring(t, a), o = 1 + .028 * sin(a * R / 1 + j * PI) * 1; pts.push([p[0] * o, p[1], p[2] * o]); } bk.add(tube(pts, .0056, wick, 240, 5, true)); }
    for (let i = 0; i < R; i++) { const a = (i + .5) / R * PI * 2; bk.add(rod(ring(0, a), ring(1, a), .0032, .0032, wick, 5)); }
    for (const o of [-.35, .35]) { const pts = []; for (let i = 0; i < 160; i++) { const a = i / 160 * PI * 2, p = ring(1.02, a), k = 1 + .035 * sin(a * 26 + o * 9); pts.push([p[0] * k, p[1] + .007 * cos(a * 26 + o * 9), p[2] * k]); } bk.add(tube(pts, .0075, wick, 320, 6, true)); }
    const base = new THREE.Mesh(new THREE.CylinderGeometry(.115, .115, .01, 24), wick); base.scale.z = .75; bk.add(base); const cloth = new THREE.Mesh(surface(20, 40, (u, v) => { const a = v * PI * 2, p = ring(.30 + u * .73, a), k = .93 + .14 * M.smooth(.86, 1, u), sc = 1 + .02 * sin(a * 14); return { p: [p[0] * k * sc, p[1] + (u > .9 ? -(u - .9) * .06 : 0), p[2] * k * sc] }; }).build(), patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .9 }), { key: 'ging', vHead: 'varying vec2 vQ;', v: { begin_vertex: '@@ vQ = uv;' }, fHead: 'varying vec2 vQ;', f: { color_fragment: 'vec2 g = step(.5,fract(vQ*vec2(5.,22.))); diffuseColor.rgb = mix(vec3(.86,.82,.74), vec3(.62,.05,.04), (g.x+g.y)*.5);' } })); bk.add(cloth);
    front.add(rod([.05, .76, .50], [.02, .80, .372], .005, .005, steel, 6), rod([-.05, .76, .50], [-.02, .80, .372], .005, .005, steel, 6)); for (const s of [-1, 1]) front.add(rod([s * .055, WR, .56], [s * .10, .755, .60], .0035, .0035, chrome, 6));
  }
  const fishG = App.fishGeo(), fishM = phys(0xffffff, { vertexColors: true, roughness: .22, metalness: .35, clearcoat: 1, clearcoatRoughness: .1, side: THREE.DoubleSide }), fishes = [], fr = M.rng(3);
  for (let i = 0; i < 12; i++) { const f = new THREE.Mesh(fishG, fishM); const a = i * 2.4, r = .065 * sqrt((i + .5) / 12) * 1.3; f.position.set(cos(a) * r * 1.3, .175 + fr() * .03 + (i > 6 ? .03 : 0), sin(a) * r * .85); f.rotation.set(PI / 2 + (fr() - .5) * .7, fr() * 6, (fr() - .5) * .8, 'YXZ'); f.scale.setScalar(.25 + fr() * .06); f.userData.r = f.rotation.x; bk.add(f); fishes.push(f); }
  const lampM = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xffe2ab, emissiveIntensity: .4, roughness: .1 }), hl = new THREE.Group(); hl.position.set(0, .728, .715); front.add(hl, rod([0, .735, .66], [0, .76, .60], .005, .005, steel, 6));
  hl.add(new THREE.Mesh(new THREE.LatheGeometry([[.001, -.055], [.018, -.05], [.031, -.02], [.036, .008], [.038, .012], [.034, .014]].map(v => new THREE.Vector2(...v)), 28).rotateX(PI / 2), chrome)); const lens = new THREE.Mesh(new THREE.SphereGeometry(.05, 20, 8, 0, PI * 2, 0, .72).rotateX(PI / 2).translate(0, 0, -.026), lampM); hl.add(lens);
  const spot = new THREE.SpotLight(0xffe3b4, 0, 34, .42, .75, 1.5); spot.position.set(0, 0, .03); spot.target.position.set(0, -.9, 9); hl.add(spot, spot.target);
  const beam = new THREE.Mesh(new THREE.ConeGeometry(.62, 5, 32, 1, true).translate(0, -2.5, 0).rotateX(-PI / 2 + .02), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uNight: U.uNight }, vertexShader: 'varying vec3 vP,vN2,vV; void main(){ vP=position; vec4 m=modelViewMatrix*vec4(position,1.); vN2=normalMatrix*normal; vV=-m.xyz; gl_Position=projectionMatrix*m; }', fragmentShader: 'varying vec3 vP,vN2,vV; uniform float uNight; void main(){ float f=pow(abs(dot(normalize(vN2),normalize(vV))),2.); gl_FragColor=vec4(vec3(1.,.86,.6)*uNight*f*.16*pow(max(0.,1.-vP.z/5.),2.5),1.); }' })); hl.add(beam);

  App.shadow(root); for (const m of [beam, wR.userData.b, chain]) if (m) m.castShadow = false; beam.receiveShadow = false; chain.castShadow = true;

  const tmp = new V3();
  return {
    root, front, steer, grips, bell, WR, CR, BB, wheelAngle: 0, crankAngle: 0, basket: 3, fishG, fishM, paint, ding: 0,
    pedal(s, out) { const a = this.crankAngle + (s > 0 ? 0 : PI); return out.set(s * .118, BB[1] + cos(a) * CR, BB[2] + sin(a) * CR); },
    update(dt, v, pedalling, steerA, t) {
      this.wheelAngle += v / WR * dt; if (pedalling > 0) this.crankAngle += v / WR / 2.75 * dt * pedalling;
      wR.rotation.x = this.wheelAngle; wF.rotation.x = this.wheelAngle + .4; cog.rotation.x = this.wheelAngle; crank.rotation.x = this.crankAngle; for (const s of [-1, 1]) pedals[s].rotation.x = -this.crankAngle + sin(this.crankAngle + (s > 0 ? 0 : PI)) * .22;
      steer.quaternion.setFromAxisAngle(axis, steerA); pin.rotation.z += dt * v * 3.4; wR.userData.blur.value = wF.userData.blur.value = M.smooth(3, 9, v);
      const off = -this.crankAngle * RA; for (let i = 0; i < NL; i++) { const p = chainAt(i / NL * PER + off); cP.set(cx, p[1], p[0]); cE.set(-p[2], 0, 0); cQ.setFromEuler(cE); cS.set(i % 2 ? .72 : 1, 1, 1); chain.setMatrixAt(i, cM.compose(cP, cQ, cS)); } chain.instanceMatrix.needsUpdate = true;
      fishes.forEach((f, i) => { f.visible = i < this.basket; f.rotation.x = f.userData.r + sin(t * 9 + i * 2.1) * .05 * (sin(t * .7 + i) > .6 ? 3.5 : .4); });
      const n = U.uNight.value; spot.intensity = 120 * n; lampM.emissiveIntensity = .3 + 26 * n; tail.emissiveIntensity = .5 + 7 * n * (.75 + .25 * sin(t * 9)); beam.visible = n > .05;
      this.ding = Math.max(0, this.ding - dt * 2.2); bell.rotation.z = sin(t * 60) * .18 * this.ding;
    }
  };
};

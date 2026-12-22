'use strict';
/* 主程序：加载、骑行物理、镜头导演、输入与界面。 */
(async () => {
  const { M } = App, $ = id => document.getElementById(id), { sin, cos, PI, atan, atan2, hypot, min, max, abs } = Math;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const T0 = performance.now(), log = App.loadLog = [];
  const load = async (p, txt) => { log.push([Math.round(performance.now() - T0), txt]); if (location.hash === '#log') console.log(log.at(-1).join(' ms  ')); $('bar').style.width = p + '%'; $('ltxt').textContent = txt; await tick(); await new Promise(r => setTimeout(r, 16)); };
  const fail = m => { $('ltxt').textContent = m; $('load').classList.add('err'); };

  /* ---- 加载 three.js 核心库（两个 CDN 互为备份） ---- */
  await load(4, '正在取 three.js'); const VER = '0.180.0';
  for (const u of [`https://cdn.jsdelivr.net/npm/three@${VER}/build/three.module.min.js`, `https://unpkg.com/three@${VER}/build/three.module.min.js`]) { try { window.THREE = await import(u); break; } catch (e) { console.warn('CDN 不可用', u, e); } }
  if (!window.THREE) return fail('没能加载 three.js，请检查网络后刷新');
  const cv = $('c'); let R; try { R = new THREE.WebGLRenderer({ canvas: cv, antialias: false, powerPreference: 'high-performance', depth: false, stencil: false, alpha: false }); } catch (e) { return fail('这个浏览器没有开启 WebGL 2，无法渲染'); }
  if (!R.getContext().getExtension('EXT_color_buffer_float')) return fail('显卡不支持浮点渲染目标，无法运行');
  const Q = App.pickQuality(R.getContext()); R.outputColorSpace = THREE.LinearSRGBColorSpace; R.toneMapping = THREE.NoToneMapping; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.autoClear = false; R.info.autoReset = false;
  App.initUniforms(); const U = App.U, V3 = THREE.Vector3, scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(38, 1, .08, 9000);

  await load(12, '烘焙云的 3D 噪声'); const sky = App.createSky(R, scene); sky.setHour(17.4);
  await load(20, '堆出一座岛'); const island = App.createIsland(R, scene);
  await load(52, '解算海浪频谱'); const ocean = App.createOcean(R, scene, island);
  await load(58, '组装自行车'); const bike = App.createBike();
  await load(66, '一片片种羽毛'); const bird = App.createPelican(bike);
  await load(78, '放飞海鸥'); const life = App.createLife(R, scene, island, bike), post = App.createPost(R), audio = App.createAudio();
  const rider = new THREE.Group(); rider.rotation.order = 'YXZ'; rider.add(bike.root, bird.root); scene.add(rider);

  const sun = new THREE.DirectionalLight(0xffffff, 1); sun.castShadow = true; sun.shadow.mapSize.set(Q.shadow, Q.shadow); const SR = 24; Object.assign(sun.shadow.camera, { left: -SR, right: SR, top: SR, bottom: -SR, near: 1, far: 260 }); sun.shadow.bias = -.00025 * 4096 / Q.shadow; sun.shadow.normalBias = .012 * Math.sqrt(4096 / Q.shadow); sun.shadow.radius = 2.2; scene.add(sun, sun.target);
  const lampL = [0, 1].map(() => { const l = new THREE.PointLight(0xffa656, 0, 22, 1.6); scene.add(l); return l; });

  await load(84, '等云聚拢'); while (!sky.primeStep()) await tick(); sky.prime();

  /* ---- 状态 ---- */
  const S = { s: island.sOf(2.86), lane: 1.45, laneT: 1.45, v: 0, vT: 6.4, y: 0, vy: 0, air: 0, spread: 0, nextSpread: 16, lean: 0, steer: 0, bob: 0, bobV: 0, acc: 0, dist: 0, laps: 0, fish: 0, t: 0, manual: 99, look: null, flow: false };
  const K = {}, frame = {}, fwd = new V3(), right = new V3(), pos = new V3(), beakW = new V3(), headW = new V3(), t1 = new V3(), t2 = new V3();
  const C = { mode: 'follow', yaw: .92, pitch: .10, dist: 5.0, yv: 0, pv: 0, idle: 0, head: 0, pos: new V3(), tgt: new V3(), fov: 34, shot: 0, shotT: 0, fix: new V3(), drag: false, cut: true, dYaw: -1.15, dPitch: .36, dDist: 62 };

  /* ---- 动作 ---- */
  const hop = () => { if (S.y <= .001) { S.vy = 4.75; S.air = 1; audio.flap(); life.poof(t1.copy(pos).setY(pos.y + 1.1), 5, fwd.x * S.v, fwd.z * S.v); } else { S.vy = max(S.vy, 1.7); audio.flap(); } };
  const spread = () => { S.spread = S.spread > .3 ? .01 : 4.2; S.nextSpread = 24; if (S.spread > 1) audio.flap(); };
  const call = () => { bird.squawk(); bike.ding = 1; audio.bell(); setTimeout(() => audio.squawk(), 330); life.poof(t1.copy(headW).setY(headW.y - .25), 7, fwd.x * S.v, fwd.z * S.v); };
  const feed = () => { if (life.fish.on) return; const lane = M.clamp(S.laneT + (Math.random() - .5) * 3, -1.9, 2.1); life.spawnFish(S.s + S.v * 2.5 + .9, lane, Math.random() < .4); };
  let snap = false, setMode;

  /* ---- 骑行物理 ---- */
  const G = 9.8; function ride(dt) {
    S.manual += dt; let ax = 0; if (K.up) S.vT = min(12, S.vT + dt * 3); if (K.down) S.vT = max(1.6, S.vT - dt * 4); if (K.left) ax += 1; if (K.right) ax -= 1; if (ax) { S.manual = 0; S.laneT = M.clamp(S.laneT + ax * dt * 3.2, -2.3, 2.45); }
    const F = life.fish, auto = S.manual > 4; if (auto) S.laneT = F.on && !F.held && F.tau > -.4 && F.tau < 1.02 ? F.d : M.damp(S.laneT, 1.45, .6, dt);
    if (F.on && F.high && auto && !F.held) { const eta = (1 - F.tau) * 1.75; if (eta < .47 && eta > .3 && S.y <= .001) hop(); }
    island.at(S.s, frame); const goal = max(1.2, S.vT - frame.slope * 13), v0 = S.v; S.v = M.damp(S.v, goal, S.y > 0 ? .1 : .9, dt); S.acc = M.damp(S.acc, (S.v - v0) / max(dt, 1e-3), 6, dt);
    const l0 = S.lane; S.lane = M.damp(S.lane, S.laneT, 2.3, dt); const lv = (S.lane - l0) / max(dt, 1e-3), kk = frame.k; S.s = M.mod(S.s + S.v * dt / (1 + kk * -S.lane), island.LEN); S.dist += S.v * dt;
    const mark = 14; if (M.wrapDiff(S.s, mark, island.LEN) >= 0 && M.wrapDiff(S.s - S.v * dt * 1.2, mark, island.LEN) < 0 && S.dist > 200) S.laps++;
    // 跳跃与滑翔：翅膀展开时下落变慢
    if (S.y > 0 || S.vy > 0) { S.vy -= G * dt * (S.vy < 0 ? .42 : 1); S.y += S.vy * dt; if (S.y <= 0) { S.y = 0; S.bobV -= min(2.2, -S.vy) * .42; S.vy = 0; S.air = 0; audio.thud(); } }
    S.spread = max(0, S.spread - dt); S.nextSpread -= dt; if (S.nextSpread < 0 && !F.on) { S.spread = 3.6; S.nextSpread = 26 + Math.random() * 16; audio.flap(); }
    const rough = (M.noise(S.dist * 1.7, 3) * .5 + M.noise(S.dist * 6.1, 9) * .22) * .010 * min(1, S.v / 5); S.bobV += ((rough * 14 - S.bob) * 260 - S.bobV * 15) * min(dt, .02) * .5; S.bob = M.clamp(S.bob + S.bobV * min(dt, .02), -.06, .06);
    const wob = sin(bike.crankAngle) * .012 + sin(S.t * 1.3) * .006, latA = S.v * S.v * kk + lv * S.v * .28; S.lean = M.damp(S.lean, M.clamp(atan(-latA / G), -.42, .42) + wob * 1.4, 5, dt); S.steer = M.damp(S.steer, M.clamp(kk * 1.06 * 1.7 + lv / max(3, S.v) * .8 - wob * 2.2, -.5, .5), 7, dt);
    island.at(S.s, frame); pos.set(frame.x + frame.nx * S.lane, frame.y + .045 - .004 * S.lane * S.lane + S.y + S.bob * .5, frame.z + frame.nz * S.lane); fwd.set(frame.tx, frame.slope, frame.tz).normalize(); right.set(-frame.nx, 0, -frame.nz);
    rider.position.copy(pos); rider.rotation.set(-atan(frame.slope) - (S.y > 0 ? M.clamp(S.vy * .055, -.12, .24) : 0), atan2(frame.tx, frame.tz) + M.clamp(lv / max(3, S.v), -.4, .4) * .8, S.lean); rider.updateMatrixWorld(true);
    U.uRider.value.copy(pos); U.uSpeed.value = S.v; island.uGrass.uS.value = S.s;
    let ly, lp, open = 0, reach = 0; if (F.on && F.tau > .05 && F.tau < 1.12) { rider.worldToLocal(t1.copy(F.m.position)); t1.y -= 1.75; t1.z -= .3; const h = hypot(t1.x, t1.z); if (t1.z > -.2) { ly = M.clamp(atan2(t1.x, t1.z), -1.2, 1.2); lp = M.clamp(-atan2(t1.y, h), -.5, .5); } open = M.smooth(.70, .92, F.tau); reach = M.smooth(.75, 1, F.tau); if (F.held > 0) { open = F.held / .22 * .8; ly = 0; lp = .1; } }
    const airT = S.y > 0 ? 1 : S.spread > .3 ? 1 : 0, coast = S.v > goal + .6 || S.y > 0; bike.update(dt, S.v, coast ? 0 : 1, S.steer, S.t);
    bird.update(dt, S.t, { speed: S.v, lean: S.lean, steer: S.steer, bob: S.bob, acc: S.acc, pedal: coast ? .25 : 1, air: airT, flapRate: S.y > 0 ? (S.vy > 0 ? 17 : 9) : 3.6, lookYaw: ly, lookPitch: lp, open, reach });
    rider.updateMatrixWorld(true); bird.catchPt.getWorldPosition(beakW); bird.bones[7].getWorldPosition(headW);
    U.uCam.value.copy(cam.position);
    life.update(dt, { t: S.t, s: S.s, speed: S.v, rider: pos, frame, catchW: beakW, reach: .62, onCatch(high) { S.fish++; bird.swallow(); bird.st.ruf = .8; bike.basket = min(12, 3 + S.fish); audio.gulp(high); audio.splash(.18); life.poof(headW, 3, fwd.x * S.v, fwd.z * S.v); }, onMiss() { S.missed = 1; }, onSplash(p) { audio.splash(M.clamp(9 / p.distanceTo(pos), .03, .3)); } });
    if (!F.on && F.next < 0) feed();
    if (Math.random() < dt * .10) audio.gull(.05);
  }

  /* ---- 镜头 ---- */
  const local = (o, f, r, u) => o.copy(pos).addScaledVector(t2.set(sin(C.head), 0, cos(C.head)), f).addScaledVector(t2.set(-cos(C.head), 0, sin(C.head)), r).setY(pos.y - S.y * .6 + u);
  // 每个镜头：时长、fov、景深光圈、逐帧摆位函数 (x: 0→1)
  const SHOTS = [
    { n: 7.5, fov: 40, ap: 9, f: (x, p, t) => { local(p, 2.5 - x * .5, 1.15 + x * .4, .34 + x * .3); local(t, -.1, .1, 1.02); } },
    { n: 8, fov: 21, ap: 13, f: (x, p, t) => { local(p, M.lerp(-2.2, 2.4, x), 7.4, 1.35); local(t, .06, 0, 1.12); } },
    { n: 6.5, fov: 30, ap: 6, fix: 21, f: (x, p, t) => { p.copy(C.fix); local(t, .1, 0, 1.15); } },
    { n: 7, fov: 26, ap: 16, f: (x, p, t) => { local(p, 1.95 - x * .3, .95 - x * .35, 1.78 + x * .06); local(t, .28, 0, 1.62); } },
    { n: 8, fov: 44, ap: 0, f: (x, p, t) => { local(p, -5.2, 1.6 - x * 2, 1.5 + M.smooth(0, 1, x) * 5.5); local(t, 5 * x, 0, 1.1); } },
    { n: 8, fov: 30, ap: 0, f: (x, p, t) => { local(p, 5 - x * 4, -15 - x * 3, 4.2 + x * 2.5); local(t, 0, 0, 1.4); } },
    { n: 5.5, fov: 34, ap: 14, f: (x, p, t) => { local(p, M.lerp(-.9, .25, x), 1.55, .42); local(t, M.lerp(-.25, 0, x), 0, .44); } },
    { n: 7, fov: 38, ap: 7, f: (x, p, t) => { local(p, -2.7 + x * .4, 1.5 - x * 2.9, .75 + x * .4); local(t, .3, 0, 1.05); } }
  ];
  function camera(dt) {
    const h = atan2(frame.tx, frame.tz); if (C.cut) C.head = h; C.head += M.wrapDiff(h, C.head, PI * 2) * (1 - Math.exp(-dt * 3.2)); C.idle += dt; const tall = cam.aspect < .85 ? 1.35 : cam.aspect < 1.2 ? 1.12 : 1; let ap = 0, focus = 4, fov = 36, k = 14; post.blur = calm ? 0 : .5;
    if (!C.drag) { C.yaw += C.yv * dt; C.pitch += C.pv * dt; C.yv *= Math.exp(-dt * 4); C.pv *= Math.exp(-dt * 4); } C.pitch = M.clamp(C.pitch, -.12, 1.35);
    if (C.mode === 'follow') { const sway = calm ? 0 : M.smooth(2, 8, C.idle), y = C.yaw + sin(S.t * .16) * .30 * sway, p = C.pitch + sin(S.t * .11 + 1) * .03 * sway, D = C.dist * tall, c = cos(p); local(t1, cos(y) * c * D, sin(y) * c * D, 1.08 + sin(p) * D); local(C.want ||= new V3(), .06, 0, 1.08); fov = 36; ap = M.smooth(7, 2.4, D) * 7; focus = D; }
    else if (C.mode === 'drone') { const y = C.dYaw + S.t * (calm ? 0 : .035), c = cos(C.dPitch); local(t1, cos(y) * c * C.dDist, sin(y) * c * C.dDist, 1 + sin(C.dPitch) * C.dDist); local(C.want ||= new V3(), 0, 0, 1); fov = 40; k = 5; post.blur = 0; }
    else if (C.mode === 'pov') { C.want ||= new V3(); t1.set(0, 1.92, .29).applyMatrix4(rider.matrixWorld); const y = M.clamp(C.look || 0, -1.4, 1.4); t2.copy(fwd).applyAxisAngle(t2.clone().set(0, 1, 0), y); C.want.copy(t1).addScaledVector(t2, 5).setY(t1.y + fwd.y * 5 - 1.15); fov = 62; k = 40; if (!C.drag) C.look = M.damp(C.look || 0, 0, .8, dt); }
    else { C.shotT += dt; let sh = SHOTS[C.shot]; if (C.shotT > sh.n || C.next) { C.next = false; C.shot = (C.shot + 1) % SHOTS.length; C.shotT = 0; C.cut = true; sh = SHOTS[C.shot]; } if (sh.fix && C.cut) { const p = island.place(S.s + sh.fix, -3.9); C.fix.set(p.x, island.at(S.s + sh.fix, {}).y + .85, p.z); } sh.f(calm ? .5 : C.shotT / sh.n, t1, C.want ||= new V3()); fov = sh.fov; ap = sh.ap; k = sh.fix ? 1e4 : 60; }
    const gy = max(island.height(t1.x, t1.z), .2) + (C.mode === 'drone' ? 3 : .16); if (t1.y < gy) t1.y = gy; if (C.mode !== 'pov') fov *= cam.aspect < .85 ? 1.2 : 1;
    if (C.cut) { C.pos.copy(t1); C.tgt.copy(C.want); C.fov = fov; (C.last ||= new V3()).copy(pos); post.cut(); C.cut = false; }
    // 相机跟随骑手平移，只对相对位移做阻尼，避免高速时拖尾
    C.last ||= pos.clone(); t2.copy(pos).sub(C.last); C.last.copy(pos); C.pos.add(t2); C.tgt.add(t2); const e = 1 - Math.exp(-dt * k); C.pos.lerp(t1, e); C.tgt.lerp(C.want, e); C.fov = M.lerp(C.fov, fov, 1 - Math.exp(-dt * 6));
    cam.position.copy(C.pos); if (!calm && C.mode !== 'drone') { const a = .004 * min(1, S.v / 8); cam.position.y += sin(S.t * 7.1) * a + S.bob * .25; cam.position.x += sin(S.t * 5.3) * a; } cam.lookAt(C.tgt); if (C.mode === 'pov') cam.rotateZ(-S.lean * .5); if (abs(cam.fov - C.fov) > .001) { cam.fov = C.fov; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
    focus = max(.4, cam.position.distanceTo(t1.copy(pos).setY(pos.y + 1.2)) - .1); if (C.mode === 'cine' && SHOTS[C.shot].ap > 13) focus = max(.4, cam.position.distanceTo(C.tgt) - .05); post.focus = focus; post.dof = post.noDof ? 0 : ap; U.uCam.value.copy(cam.position);
  }

  /* ---- 光照跟随 ---- */
  const lq = new THREE.Quaternion(), lm = new THREE.Matrix4(), lx = new V3(), ly2 = new V3(), up = new V3(0, 1, 0), zero = new V3();
  function lights() {
    const L = U.uLightDir.value, c = U.uLightCol.value, m = max(c.x, c.y, c.z, 1e-4); sun.color.setRGB(c.x / m, c.y / m, c.z / m); sun.intensity = m; sun.visible = m > .002;
    cam.getWorldDirection(t1); t1.y = 0; t1.normalize(); t2.copy(pos).addScaledVector(t1, C.mode === 'pov' || C.mode === 'follow' ? 9 : 4); // 贴合纹素移动，阴影边缘不闪
    lm.lookAt(L, zero, up); lx.setFromMatrixColumn(lm, 0); ly2.setFromMatrixColumn(lm, 1); const ts = SR * 2 / Q.shadow, a = t2.dot(lx), b = t2.dot(ly2); t2.addScaledVector(lx, Math.round(a / ts) * ts - a).addScaledVector(ly2, Math.round(b / ts) * ts - b); sun.target.position.copy(t2); sun.position.copy(t2).addScaledVector(L, 130);
    const n = U.uNight.value, i0 = Math.round(S.s / island.lampStep - .5), N = island.lamps.length; lampL.forEach((l, j) => { const c0 = S.s / island.lampStep - .5, i = j ? (c0 > i0 ? i0 + 1 : i0 - 1) : i0; l.position.copy(island.lamps[M.mod(i, N)]); l.intensity = 95 * M.smooth(.12, .5, n); });
  }

  /* ---- 画布尺寸与自适应分辨率 ---- */
  let scale = 1, ema = 16, slow = 0, fast = 0;
  function size() { const w = innerWidth, h = innerHeight, d = min(devicePixelRatio || 1, Q.dpr), cap = min(1, Math.sqrt(Q.px / (w * h * d * d))), r = d * cap * scale, W = max(2, Math.round(w * r / 2) * 2), H = max(2, Math.round(h * r / 2) * 2); R.setPixelRatio(1); R.setSize(W, H, false); post.setSize(W, H); cam.aspect = w / h; cam.updateProjectionMatrix(); life.pxu.value = H * .9 / Math.tan(cam.fov * PI / 360); }
  addEventListener('resize', size); size();
  function adapt(ms) { if (ms > 1500 || document.hidden) return; ema += (min(ms, 120) - ema) * .06; if (ema > 24) { slow += max(1, ms / 40); fast = 0; } else if (ema < 14) { fast++; slow = 0; } else slow = fast = 0; if (slow > 45 && scale > Q.minScale) { scale = max(Q.minScale, scale * .85); slow = 0; ema = 18; size(); island.grassMesh.geometry.instanceCount = Math.round(island.GMAX * M.lerp(.45, 1, (scale - .5) * 2)); } if (fast > 400 && scale < 1) { scale = min(1, scale * 1.1); fast = 0; size(); } }

  /* ---- 界面 ---- */
  { const pts = []; for (let i = 0; i <= 160; i++) { const p = island.at(i / 160 * island.LEN); pts.push(`${p.x.toFixed(1)},${p.z.toFixed(1)}`); } const co = []; for (let i = 0; i <= 160; i++) { const p = island.at(i / 160 * island.LEN), d = island.shore(p.th); co.push(`${(p.x + p.nx * d).toFixed(1)},${(p.z + p.nz * d).toFixed(1)}`); }
    $('coast').setAttribute('points', co.join(' ')); $('route').setAttribute('points', pts.join(' ')); const mk = (id, th, d) => { const p = island.place(island.sOf(th), d); $(id).setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.z.toFixed(1)})`); }; mk('mL', island.TL, island.shore(island.TL) - 16); mk('mV', island.TV, -26); }
  setMode = m => { C.mode = m; C.cut = true; C.want = null; C.shotT = 0; C.shot = m === 'cine' ? (C.shot + 1) % SHOTS.length : C.shot; document.querySelectorAll('[data-cam]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cam === m)); };
  document.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => { if (b.dataset.cam === C.mode && C.mode === 'cine') C.next = true; else setMode(b.dataset.cam); });
  const acts = { hop, spread, call, feed, photo: () => { snap = true; }, sound: () => { $('sound').setAttribute('aria-pressed', audio.toggle()); $('sound').textContent = audio.on ? '声音开' : '声音关'; }, flow: () => { S.flow = !S.flow; $('flow').setAttribute('aria-pressed', S.flow); }, ui: () => document.body.classList.toggle('bare'), quality: () => { const k = Object.keys(App.TIERS), n = k[(k.indexOf(Q.tier) + k.length - 1) % k.length]; try { localStorage.setItem('pelican-quality', n); } catch (_) { } location.search = '?q=' + n; }, help: () => { $('help').hidden = !$('help').hidden; } };
  document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => acts[b.dataset.act]());
  const tr = $('hour'), showHour = () => { const h = sky.hour, hh = Math.floor(h), mm = Math.floor((h - hh) * 60); $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; }; tr.oninput = () => { sky.setHour(+tr.value); showHour(); }; let tween = null;
  document.querySelectorAll('[data-h]').forEach(b => b.onclick = () => { tween = { a: sky.hour, d: M.wrapDiff(+b.dataset.h, sky.hour, 24), t: 0 }; });
  const keys = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' }, one = { Space: hop, KeyX: spread, KeyB: call, KeyF: feed, KeyP: acts.photo, KeyM: acts.sound, KeyT: acts.flow, KeyH: acts.ui, Digit1: () => setMode('follow'), Digit2: () => C.mode === 'cine' ? C.next = true : setMode('cine'), Digit3: () => setMode('drone'), Digit4: () => setMode('pov') };
  addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey) return; const onRange = e.target === tr; if (keys[e.code] && !(onRange && e.code.startsWith('Arrow'))) { K[keys[e.code]] = 1; e.preventDefault(); } else if (one[e.code] && !e.repeat && !(e.code === 'Space' && e.target.tagName === 'BUTTON')) { one[e.code](); e.preventDefault(); } if (e.code === 'Escape') $('help').hidden = true; }); addEventListener('keyup', e => { if (keys[e.code]) K[keys[e.code]] = 0; }); addEventListener('blur', () => { for (const k in K) K[k] = 0; });
  // 拖拽环绕、滚轮/双指缩放、点击鹈鹕按铃
  const ptr = new Map(); let moved = 0, pinch = 0; const zoom = f => { C.idle = 0; if (C.mode === 'drone') C.dDist = M.clamp(C.dDist * f, 24, 260); else { if (C.mode !== 'follow') setMode('follow'); C.dist = M.clamp(C.dist * f, 1.7, 16); } };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; C.drag = true; C.yv = C.pv = 0; $('help').hidden = true; });
  cv.addEventListener('pointermove', e => { const p = ptr.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY; moved += abs(dx) + abs(dy); C.idle = 0; if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; return; } const k = 4.2 / min(innerWidth, innerHeight); if (C.mode === 'drone') { C.dYaw -= dx * k; C.dPitch = M.clamp(C.dPitch + dy * k, .06, 1.4); } else if (C.mode === 'pov') C.look = (C.look || 0) + dx * k * .6; else { if (C.mode === 'cine' && moved > 6) { t1.copy(cam.position).sub(pos); C.dist = M.clamp(hypot(t1.x, t1.z), 2, 14); setMode('follow'); } C.yaw -= dx * k; C.pitch += dy * k; C.yv = M.clamp(-dx * k * 22, -4, 4); C.pv = M.clamp(dy * k * 14, -2, 2); } });
  const rel = e => { ptr.delete(e.pointerId); pinch = 0; if (!ptr.size) C.drag = false; }; cv.addEventListener('pointercancel', rel); cv.addEventListener('pointerup', e => { rel(e); if (moved < 6) { t1.copy(pos).setY(pos.y + 1.1).project(cam); const x = e.clientX / innerWidth * 2 - 1, y = 1 - e.clientY / innerHeight * 2, r = 1.0 / (cam.position.distanceTo(pos) * Math.tan(cam.fov * PI / 360)); if (hypot((x - t1.x) * cam.aspect, y - t1.y) < r) call(); } }); cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(M.clamp(e.deltaY, -120, 120) * .0011)); }, { passive: false });
  let hudT = 0; const hud = dt => { hudT -= dt; if (hudT > 0) return; hudT = .12; $('kmh').textContent = (S.v * 3.6).toFixed(0); $('km').textContent = (S.dist / 1000).toFixed(2); $('fish').textContent = S.fish; $('lap').textContent = S.laps + 1; $('me').setAttribute('transform', `translate(${pos.x.toFixed(1)} ${pos.z.toFixed(1)}) rotate(${(atan2(frame.tz, frame.tx) * 180 / PI).toFixed(0)})`); };

  /* ---- 主循环 ---- */
  let gt = 0; function step(dt, draw = true) {
    S.t += dt; U.uTime.value = S.t; if (tween) { tween.t = min(1, tween.t + dt / 2.2); sky.setHour(tween.a + tween.d * M.smooth(0, 1, tween.t)); tr.value = sky.hour; showHour(); if (tween.t >= 1) tween = null; } else if (S.flow) { sky.setHour(sky.hour + dt / 14); tr.value = sky.hour; showHour(); }
    if (U.uNight.value > .5) { const m = sky.meteor; if (m.w >= 0) { m.w += dt * 1.3; if (m.w > 1) m.w = -1; } else if (Math.random() < dt * .10) { const a = Math.random() * 6.28; m.set(cos(a) * .8, .5 + Math.random() * .4, sin(a) * .8, 0); } }
    ride(dt); camera(dt); lights(); sky.update(dt); island.update(dt, S.t); ocean.update(S.t + 40, dt); audio.update(S.v, U.uNight.value > .5, S.y > 0 ? 1 : 0); hud(dt);
    if (!draw) return; post.flash = max(0, post.flash - dt * 3.2); R.info.reset(); post.render(scene, cam, sky.exposure);
    if (snap) { snap = false; cv.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = '鹈鹕环岛.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }); audio.shutter(); post.flash = .85; }
  }
  App.dbg = { S, C, U, R, cam, scene, sky, island, ocean, bike, bird, life, post, step, setMode, size, Q, SHOTS, frameN: () => gt, ms: () => ema, scale: () => scale, set scaleTo(v) { scale = v; size(); }, paused: false };
  $('q').textContent = '画质 ' + Q.name; if (Q.soft && Q.tier === 'low') $('soft').hidden = false; setMode('follow'); showHour(); tr.value = sky.hour; S.v = 5.5; await load(94, '编译着色器'); ride(1 / 60); camera(1 / 60); lights(); await R.compileAsync(scene, cam); log.push([Math.round(performance.now() - T0), 'compiled']); for (let i = 0; i < 50; i++) { S.t += 1 / 60; ride(1 / 60); } C.cut = true; step(1 / 60); await load(100, '出发');
  let last = performance.now(); const loop = now => { requestAnimationFrame(loop); if (App.dbg.paused) { last = now; return; } const ms = now - last; last = now; if (ms <= 0) return; adapt(ms); step(min(ms / 1000, .05)); gt++; }; requestAnimationFrame(loop);
  document.body.classList.add('ready'); setTimeout(() => $('load').remove(), 900);
})().catch(e => { console.error(e); const t = document.getElementById('ltxt'); if (t) t.textContent = '出错了：' + e.message; });

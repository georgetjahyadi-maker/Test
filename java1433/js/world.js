/* 3D chapters: the painted map draped on terrain, and a walkable royal compound.
   Built lazily when their page opens; rendering stops when the page is left. */
{
const T = window.THREE;
const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ---------- small helpers ---------- */
function canvasTex(w, h, paint, rep) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  if (rep) t.repeat.set(rep[0], rep[1]);
  t.anisotropy = 4; t.encoding = T.sRGBEncoding;
  return t;
}
let seed = 11;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;

function makeRenderer(canvas) {
  const r = new T.WebGLRenderer({ canvas, antialias: devicePixelRatio < 1.5 });
  const coarse = matchMedia('(pointer:coarse)').matches;
  r.setPixelRatio(Math.min(devicePixelRatio, coarse ? 1.25 : 2));
  r.userData = { maxPR: r.getPixelRatio() };
  r.outputEncoding = T.sRGBEncoding;
  r.shadowMap.enabled = !(navigator.deviceMemory && navigator.deviceMemory <= 4);
  r.shadowMap.type = T.PCFSoftShadowMap;
  return r;
}
function fit(r, cam, canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * r.getPixelRatio()) || canvas.height !== Math.round(h * r.getPixelRatio())) {
    r.setSize(w, h, false); cam.aspect = w / h;
    if (cam.userData.baseFov) cam.fov = cam.aspect < 1.3 ? Math.min(75, 2 * Math.atan(Math.tan(cam.userData.baseFov / 2 * Math.PI / 180) * 1.3 / cam.aspect) * 180 / Math.PI) : cam.userData.baseFov;
    cam.updateProjectionMatrix();
  }
}
function webglOK() {
  try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl'))); } catch (e) { return false; }
}

/* ========================================================
   1. THE MAP
   ======================================================== */
const MAP = {
  places: [
    { n: 'Tuban', x: .10, y: .15, p: 3, q: 'Ships arriving from other countries first reach a place called Tuban… On the seashore is a small pool of fresh, sweet water fit to drink.', w: 'Ma Huan', img: 'tuban' },
    { n: 'Gresik', x: .45, y: .16, p: 4, q: 'Originally it was a barren stretch of shore. Because people from China came and established a settlement there, it came to be called the New Village.', w: 'Ma Huan', img: 'gresik' },
    { n: 'Surabaya', x: .80, y: .10, p: 5, q: 'In its harbour is an island thickly covered with trees, on which tens of thousands of long-tailed monkeys gather.', w: 'Ma Huan', img: 'surabaya' },
    { n: 'Canggu', x: .55, y: .37, p: 6, q: 'From Surabaya, travelling seventy or eighty li by small boat, one arrives at a landing place called Zhanggu.', w: 'Ma Huan', img: 'canggu' },
    { n: 'Majapahit', x: .57, y: .55, p: 7, q: 'Going ashore and travelling southwest for a day and a half, one reaches Majapahit, the place where the king resides.', w: 'Ma Huan', img: 'palace' }
  ],
  route: [[.02, .04], [.08, .1], [.18, .09], [.32, .08], [.44, .12], [.58, .07], [.72, .11], [.78, .17], [.80, .22], [.74, .27], [.66, .31], [.60, .34], [.55, .38], [.53, .45], [.56, .51], [.57, .55]]
};
window.JAVA_MAP = MAP; // the page reads places from here to build its list

function initMap(box) {
  const canvas = box.querySelector('canvas');
  const r = makeRenderer(canvas);
  const scene = new T.Scene();
  scene.background = new T.Color(0x9fb8c4);
  scene.fog = new T.Fog(0x9fb8c4, 38, 90);
  const cam = new T.PerspectiveCamera(42, 1.5, .1, 200); cam.userData.baseFov = 42;
  cam.position.set(0, 19, 21);
  const ctl = new T.OrbitControls(cam, canvas);
  ctl.target.set(0, 0, 1.5); ctl.enableDamping = true; ctl.maxPolarAngle = 1.2; ctl.minDistance = 6; ctl.maxDistance = 40;
  ctl.enablePan = true; ctl.screenSpacePanning = false;
  ctl.autoRotate = !reduce; ctl.autoRotateSpeed = .25;
  canvas.addEventListener('pointerdown', () => ctl.autoRotate = false);

  scene.add(new T.HemisphereLight(0xfff1d6, 0x1b2a3a, .9));
  const sun = new T.DirectionalLight(0xffe2b0, 1.1); sun.position.set(-10, 18, 8); scene.add(sun);

  const W = 30, H = 20, SX = 240, SY = 160;
  const geo = new T.PlaneGeometry(W, H, SX, SY); geo.rotateX(-Math.PI / 2);
  const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .95 });
  const land = new T.Mesh(geo, mat); scene.add(land);
  const water = new T.Mesh(new T.PlaneGeometry(W * 6, H * 6), new T.MeshStandardMaterial({ color: 0x2d6b8a, transparent: true, opacity: .28, roughness: .2, metalness: .3 }));
  water.rotation.x = -Math.PI / 2; water.position.y = .005; scene.add(water);
  // a frame of dark "table" beyond the paper so edges feel finished
  const base = new T.Mesh(new T.BoxGeometry(W + .6, .6, H + .6), new T.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 1 }));
  base.position.y = -.62; scene.add(base);

  const toWorld = (u, v) => new T.Vector3((u - .5) * W, 0, (v - .5) * H);
  let heightAt = () => 0;

  const img = new Image();
  img.onload = () => {
    const tex = new T.Texture(img); tex.encoding = T.sRGBEncoding; tex.anisotropy = 8; tex.needsUpdate = true;
    mat.map = tex; mat.needsUpdate = true;
    // derive relief from the painting: blue sea stays low, land rises, darker/greyer upland near the south edge rises into volcanoes
    const c = document.createElement('canvas'); c.width = SX + 1; c.height = SY + 1;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, SX + 1, SY + 1);
    const d = g.getImageData(0, 0, SX + 1, SY + 1).data;
    const hm = new Float32Array((SX + 1) * (SY + 1));
    for (let j = 0; j <= SY; j++) for (let i = 0; i <= SX; i++) {
      const k = (j * (SX + 1) + i), R = d[k * 4], G = d[k * 4 + 1], B = d[k * 4 + 2];
      const u = i / SX, v = j / SY;
      const sea = v < .3 && B > R + 8 && B >= G - 12 ? 1 : 0;
      const cone = (cu, cv, rad, ht) => { const d = Math.hypot((u - cu) * 1.5, v - cv) / rad; return d < 1 ? ht * (1 - d) ** 1.6 : 0 };
      let h = sea ? -.012 : .1 + cone(.75, .86, .2, 1.5) + cone(.46, .9, .12, .8) + Math.max(0, v - .82) * .7 + (1 - (R + G + B) / 765) * .06;
      hm[k] = h;
    }
    // smooth twice
    for (let pass = 0; pass < 3; pass++) {
      const cp = hm.slice();
      for (let j = 1; j < SY; j++) for (let i = 1; i < SX; i++) {
        const k = j * (SX + 1) + i;
        hm[k] = (cp[k] * 4 + cp[k - 1] + cp[k + 1] + cp[k - SX - 1] + cp[k + SX + 1]) / 8;
      }
    }
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) pos.setY(k, hm[k] * 2.2);
    pos.needsUpdate = true; geo.computeVertexNormals();
    heightAt = (u, v) => hm[Math.round(v * SY) * (SX + 1) + Math.round(u * SX)] * 2.2;
    placeMarkers();
    const rpts = curve.getSpacedPoints(300).map(p => { p.y = Math.max(0, heightAt(p.x / W + .5, p.z / H + .5)) + .06; return p });
    path.geometry.dispose(); path.geometry = new T.TubeGeometry(new T.CatmullRomCurve3(rpts), 300, .04, 6, false); path.position.y = 0;
    setShip(0);
    box.classList.add('ready');
  };
  img.src = 'img/map.jpg';

  // markers
  const markers = [];
  const labelBox = box.querySelector('.labels');
  function placeMarkers() {
    MAP.places.forEach((p, i) => {
      const g = new T.Group();
      const pole = new T.Mesh(new T.CylinderGeometry(.04, .04, 1.4, 8), new T.MeshStandardMaterial({ color: 0xe3b44f }));
      pole.position.y = .7; g.add(pole);
      const ball = new T.Mesh(new T.SphereGeometry(.22, 20, 14), new T.MeshStandardMaterial({ color: 0xc8553a, emissive: 0x401008 }));
      ball.position.y = 1.5; g.add(ball);
      const pt = toWorld(p.x, p.y); pt.y = Math.max(0, heightAt(p.x, p.y));
      g.position.copy(pt); scene.add(g);
      const lab = document.createElement('button');
      lab.className = 'lab'; lab.textContent = p.n; lab.dataset.i = i;
      labelBox.appendChild(lab);
      markers.push({ g, ball, lab, p });
    });
  }

  // the junk that sails the route
  const ship = new T.Group();
  const hull = new T.Mesh(new T.BoxGeometry(.9, .22, .32), new T.MeshStandardMaterial({ color: 0x5a3a22 })); hull.position.y = .14; ship.add(hull);
  const sailM = new T.MeshStandardMaterial({ color: 0xa8432a, side: T.DoubleSide });
  [-.25, .05, .3].forEach((x, i) => { const s = new T.Mesh(new T.PlaneGeometry(.36, .7 - i * .1), sailM); s.position.set(x, .6, 0); s.rotation.y = .5; ship.add(s) });
  ship.scale.setScalar(1.4); scene.add(ship);
  const curve = new T.CatmullRomCurve3(MAP.route.map(([u, v]) => toWorld(u, v)));
  const path = new T.Mesh(new T.TubeGeometry(curve, 200, .04, 6, false), new T.MeshBasicMaterial({ color: 0xe3b44f, transparent: true, opacity: .75 }));
  path.position.y = .18; scene.add(path);
  function setShip(t) {
    const p = curve.getPointAt(t), a = curve.getTangentAt(t);
    const u = p.x / W + .5, v = p.z / H + .5;
    ship.position.set(p.x, Math.max(.05, heightAt(u, v)) + .02, p.z);
    ship.rotation.y = Math.atan2(-a.z, a.x);
  }
  setShip(0);

  /* ---------- navigation ---------- */
  const HOME = { c: new T.Vector3(0, 19, 21), t: new T.Vector3(0, 0, 1.5) };
  const clampT = () => { ctl.target.x = Math.max(-W / 2, Math.min(W / 2, ctl.target.x)); ctl.target.z = Math.max(-H / 2, Math.min(H / 2, ctl.target.z)); ctl.target.y = Math.max(0, Math.min(2, ctl.target.y)) };
  ctl.addEventListener('change', clampT);
  let tw = null;
  function tween(t1, c1, dur) { tw = { t0: ctl.target.clone(), t1, c0: cam.position.clone(), c1, k: 0, dur: dur || 1.3 } }
  function flyTo(pt, dist) {
    const off = cam.position.clone().sub(ctl.target); off.y = 0;
    if (off.lengthSq() < .01) off.set(0, 0, 1);
    off.setLength((dist || 9) * .75); off.y = (dist || 9) * .7;
    tween(pt.clone(), pt.clone().add(off));
  }
  // orbit helpers (spherical around target)
  const sph = new T.Spherical();
  function orbit(dTheta, dPhi, zoom) {
    const off = cam.position.clone().sub(ctl.target); sph.setFromVector3(off);
    sph.theta += dTheta || 0;
    sph.phi = Math.max(.15, Math.min(ctl.maxPolarAngle, sph.phi + (dPhi || 0)));
    sph.radius = Math.max(ctl.minDistance, Math.min(ctl.maxDistance, sph.radius * (zoom || 1)));
    off.setFromSpherical(sph); cam.position.copy(ctl.target).add(off);
  }
  function pan(dx, dz) {
    const f = new T.Vector3(); cam.getWorldDirection(f); f.y = 0; f.normalize();
    const rgt = new T.Vector3(-f.z, 0, f.x), k = cam.position.distanceTo(ctl.target) * .03;
    const mv = rgt.multiplyScalar(dx * k).add(f.multiplyScalar(dz * k));
    ctl.target.add(mv); cam.position.add(mv); clampT();
  }
  const held = {};
  const acts = { zin: () => orbit(0, 0, .97), zout: () => orbit(0, 0, 1.03), rl: () => orbit(-.03), rr: () => orbit(.03), tu: () => orbit(0, -.02), td: () => orbit(0, .02), pl: () => pan(-1, 0), pr: () => pan(1, 0), pu: () => pan(0, 1), pd: () => pan(0, -1) };

  // on-canvas control cluster
  const nav = document.createElement('div'); nav.className = 'mnav';
  nav.innerHTML = `<button class="cmp" data-a="home" title="North up and reset (Home)" aria-label="Reset view, north up"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" stroke-width="1.5"/><g class="ndl"><path d="M20 5 L25 20 L20 18 L15 20Z" fill="#c8553a"/><path d="M20 35 L25 20 L20 22 L15 20Z" fill="currentColor" opacity=".6"/><text x="20" y="4" text-anchor="middle" font-size="7" fill="currentColor">N</text></g></svg></button>
  <div class="mgrid">
   <button data-h="zin" title="Zoom in (+)" aria-label="Zoom in">+</button><button data-h="tu" title="Tilt up (R)" aria-label="Tilt up">⤒</button><button data-h="zout" title="Zoom out (−)" aria-label="Zoom out">−</button>
   <button data-h="rl" title="Rotate left (Q)" aria-label="Rotate left">⟲</button><button data-h="td" title="Tilt down (F)" aria-label="Tilt down">⤓</button><button data-h="rr" title="Rotate right (E)" aria-label="Rotate right">⟳</button>
  </div>
  <div class="mrow"><button data-a="prev" aria-label="Previous place">‹ Place</button><button data-a="next" aria-label="Next place">Place ›</button></div>
  <button data-a="fs" class="fsb" aria-label="Full screen" title="Full screen">⛶</button>`;
  box.appendChild(nav);
  const status = document.createElement('div'); status.className = 'mstatus'; status.setAttribute('aria-live', 'polite'); box.appendChild(status);
  nav.addEventListener('pointerdown', e => { const b = e.target.closest('[data-h]'); if (!b) return; e.preventDefault(); held[b.dataset.h] = 1; ctl.autoRotate = false; tw = null; b.setPointerCapture(e.pointerId) });
  const release = e => { const b = e.target.closest('[data-h]'); if (b) held[b.dataset.h] = 0 };
  nav.addEventListener('pointerup', release); nav.addEventListener('pointercancel', release); nav.addEventListener('lostpointercapture', release);
  let curI = -1;
  nav.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b) return; const a = b.dataset.a;
    if (a === 'home') api.reset();
    if (a === 'next' || a === 'prev') { const n = MAP.places.length; const i = curI < 0 ? 0 : (curI + (a === 'next' ? 1 : -1) + n) % n; box.dispatchEvent(new CustomEvent('pick', { detail: i })) }
    if (a === 'fs') { try { document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen().catch(() => {}) } catch (err) {} }
  });

  // keyboard on the canvas
  const keymap = { arrowleft: 'pl', a: 'pl', arrowright: 'pr', d: 'pr', arrowup: 'pu', w: 'pu', arrowdown: 'pd', s: 'pd', '+': 'zin', '=': 'zin', '-': 'zout', _: 'zout', q: 'rl', e: 'rr', r: 'tu', f: 'td' };
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', e => { const k = keymap[e.key.toLowerCase()]; if (k) { held[k] = 1; ctl.autoRotate = false; tw = null; e.preventDefault(); e.stopPropagation() } if (e.key === 'Home') api.reset() });
  canvas.addEventListener('keyup', e => { const k = keymap[e.key.toLowerCase()]; if (k) held[k] = 0 });
  canvas.addEventListener('blur', () => { for (const k in held) held[k] = 0 });
  canvas.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }));

  // double-click the land to fly there
  const ray = new T.Raycaster(), ndc = new T.Vector2();
  canvas.addEventListener('dblclick', e => {
    const rc = canvas.getBoundingClientRect(); ndc.set((e.clientX - rc.left) / rc.width * 2 - 1, -(e.clientY - rc.top) / rc.height * 2 + 1);
    ray.setFromCamera(ndc, cam); const hit = ray.intersectObject(land)[0];
    if (hit) { flyTo(hit.point, Math.max(6, cam.position.distanceTo(ctl.target) * .6)); ctl.autoRotate = false }
  });

  // minimap: the painting with the current view
  const mm = document.createElement('canvas'); mm.className = 'mmap'; mm.width = 300; mm.height = 200; mm.setAttribute('aria-label', 'Overview map: click to move the view');
  box.appendChild(mm);
  const mg = mm.getContext('2d');
  function drawMini() {
    if (!img.complete) return;
    mg.drawImage(img, 0, 0, 300, 200);
    mg.fillStyle = 'rgba(10,15,30,.25)'; mg.fillRect(0, 0, 300, 200);
    MAP.places.forEach((p, i) => { mg.beginPath(); mg.arc(p.x * 300, p.y * 200, i === curI ? 6 : 4, 0, 7); mg.fillStyle = i === curI ? '#e3b44f' : '#c8553a'; mg.fill(); mg.lineWidth = 1.5; mg.strokeStyle = '#fff'; mg.stroke() });
    const tx = (ctl.target.x / W + .5) * 300, tz = (ctl.target.z / H + .5) * 200;
    const dir = Math.atan2(ctl.target.z - cam.position.z, ctl.target.x - cam.position.x);
    const reach = Math.min(120, cam.position.distanceTo(ctl.target) * 6);
    mg.beginPath(); mg.moveTo(tx - Math.cos(dir) * reach * .5, tz - Math.sin(dir) * reach * .5);
    mg.arc(tx - Math.cos(dir) * reach * .5, tz - Math.sin(dir) * reach * .5, reach, dir - .45, dir + .45); mg.closePath();
    mg.fillStyle = 'rgba(227,180,79,.28)'; mg.fill(); mg.strokeStyle = '#e3b44f'; mg.stroke();
    mg.beginPath(); mg.arc(tx, tz, 3, 0, 7); mg.fillStyle = '#fff'; mg.fill();
    const sx = (ship.position.x / W + .5) * 300, sz = (ship.position.z / H + .5) * 200;
    mg.fillStyle = '#a8432a'; mg.fillRect(sx - 3, sz - 3, 6, 6);
  }
  let mmDrag = false;
  const mmMove = e => { const rc = mm.getBoundingClientRect(); const u = (e.clientX - rc.left) / rc.width, v = (e.clientY - rc.top) / rc.height; const pt = toWorld(Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))); pt.y = Math.max(0, heightAt(u, v)); const d = pt.clone().sub(ctl.target); ctl.target.add(d); cam.position.add(d); clampT(); ctl.autoRotate = false; tw = null };
  mm.addEventListener('pointerdown', e => { mmDrag = true; mm.setPointerCapture(e.pointerId); mmMove(e) });
  mm.addEventListener('pointermove', e => { if (mmDrag) mmMove(e) });
  mm.addEventListener('pointerup', () => mmDrag = false);

  /* ---------- guided voyage ---------- */
  const LEGS = [
    'Out of Champa: twenty days and nights with a favourable wind, says Fei Xin.',
    'Tuban: first landfall. Fresh water from the spring on the beach.',
    'Half a day east along the coast to Gresik, the New Village.',
    'Half a day south by ship to Surabaya; the big ships stop at the sandbars.',
    '70 to 80 li upriver by small boat to the landing at Canggu.',
    'A day and a half on foot southwest: Majapahit, where the king resides.'
  ];
  // where along the route each place lies
  const samples = curve.getSpacedPoints(400);
  const stopT = MAP.places.map(p => { const w = toWorld(p.x, p.y); let bi = 0, bd = 1e9; samples.forEach((q, i) => { const dd = (q.x - w.x) ** 2 + (q.z - w.z) ** 2; if (dd < bd) { bd = dd; bi = i } }); return bi / 400 });
  let sailing = 0, st = 0, hold = 0, nextStop = 0, paused = false;
  function say(t) { status.textContent = t; status.classList.toggle('on', !!t) }

  const api = {
    sail() {
      if (sailing && !paused) { paused = true; box.dispatchEvent(new CustomEvent('sailstate', { detail: 'paused' })); return }
      if (sailing && paused) { paused = false; box.dispatchEvent(new CustomEvent('sailstate', { detail: 'sailing' })); return }
      st = 0; nextStop = 0; hold = 2.5; sailing = 1; paused = false; ctl.autoRotate = false; tw = null; say(LEGS[0]);
      box.dispatchEvent(new CustomEvent('sailstate', { detail: 'sailing' }));
    },
    reset() { ctl.autoRotate = false; tween(HOME.t.clone(), HOME.c.clone()); },
    focus(i) {
      const m = markers[i]; if (!m) return; curI = i;
      flyTo(m.g.position.clone(), 9);
      markers.forEach((k, j) => k.lab.classList.toggle('on', j === i));
      ctl.autoRotate = false;
    }
  };

  const v3 = new T.Vector3();
  let raf = 0, last = performance.now();
  const needle = nav.querySelector('.ndl');
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.3, (now - last) / 1000); last = now;
    fit(r, cam, canvas);
    for (const k in held) if (held[k]) for (let n = Math.max(1, Math.round(dt * 60)); n--;) acts[k]();
    if (tw) {
      tw.k = Math.min(1, tw.k + dt / tw.dur); const e = tw.k < .5 ? 2 * tw.k * tw.k : 1 - (-2 * tw.k + 2) ** 2 / 2;
      ctl.target.lerpVectors(tw.t0, tw.t1, e); cam.position.lerpVectors(tw.c0, tw.c1, e);
      if (tw.k >= 1) tw = null;
    }
    if (sailing && !paused) {
      if (hold > 0) hold -= dt;
      else {
        st = Math.min(1, st + dt / 22); setShip(st);
        if (nextStop < stopT.length && st >= stopT[nextStop]) {
          curI = nextStop; markers.forEach((k, j) => k.lab.classList.toggle('on', j === nextStop));
          box.dispatchEvent(new CustomEvent('arrive', { detail: nextStop }));
          say(LEGS[nextStop + 1]); hold = 3; nextStop++;
        }
        if (st >= 1) { sailing = 0; box.dispatchEvent(new CustomEvent('sailstate', { detail: 'done' })); setTimeout(() => say(''), 6000) }
      }
      const off = cam.position.clone().sub(ctl.target);
      ctl.target.lerp(ship.position, Math.min(1, dt * 2));
      cam.position.copy(ctl.target).add(off.setLength(Math.max(8, Math.min(off.length(), 13))));
    }
    water.material.opacity = .24 + Math.sin(now / 1400) * .04;
    markers.forEach(m => { m.ball.position.y = 1.5 + Math.sin(now / 500 + m.p.x * 9) * .08; });
    ctl.update();
    r.render(scene, cam);
    const az = Math.atan2(cam.position.x - ctl.target.x, cam.position.z - ctl.target.z);
    needle.setAttribute('transform', `rotate(${az * 180 / Math.PI} 20 20)`);
    drawMini();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    markers.forEach(m => {
      v3.copy(m.g.position); v3.y += 1.9; v3.project(cam);
      const sx = (v3.x * .5 + .5) * w, sy = (-v3.y * .5 + .5) * h, vis = v3.z < 1 && sx > -40 && sx < w + 40 && sy > 0 && sy < h + 40;
      m.lab.style.transform = `translate(${sx}px,${sy}px) translate(-50%,-100%)`;
      m.lab.style.visibility = vis ? 'visible' : 'hidden';
    });
  }
  api.start = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame) } };
  api.stop = () => { cancelAnimationFrame(raf); raf = 0 };
  return api;
}

/* ========================================================
   2. THE PALACE
   Dimensions follow Ma Huan where he gives them (wall 3+ zhang ≈ 9.3 m; halls 3–4 zhang;
   storage platforms 3–4 chi), the rest from the Trowulan excavations. 1 unit = 1 m.
   ======================================================== */
const STOPS = [
  { k: 'aerial', t: 'The compound from above', pos: [70, 75, 120], look: [0, 0, -5],
    q: 'The king’s residence is enclosed by a brick wall more than three zhang high, with a circumference of more than two hundred paces.',
    n: 'Two hundred paces (bu) is about 320 m, an enclosure only some 80 m across. Ma Huan may be describing the inner royal compound, not the whole city. Other recensions give different figures.' },
  { k: 'gate', t: 'The outer split gate', pos: [4, 1.7, 88], look: [0, 4, 55],
    q: 'Inside are successive gates, and everything is very neat and clean.',
    n: 'Split gates (candi bentar) such as Wringin Lawang still stand at Trowulan: two mirrored brick halves with nothing above the passage.' },
  { k: 'court', t: 'The first courtyard', pos: [-24, 1.7, 20], look: [0, 8, 0],
    q: 'Inside are successive gates, and everything is very neat and clean.',
    n: 'Beyond the first court, a roofed brick gate (paduraksa) like Bajang Ratu leads to the inner court.' },
  { k: 'hall', t: 'Up into a raised hall', pos: [0, 7.3, -29], look: [0, 6.2, -42.5],
    q: 'The buildings are raised like towers, three or four zhang high. Boards are laid down and covered with fine rattan mats or mats woven with floral patterns, upon which people sit cross-legged. The roofs are covered with split or overlapping hardwood boards used as tiles.',
    n: 'You are standing on the board floor, about six metres up. The roof ridge is roughly eleven metres above the court.' },
  { k: 'palace', t: 'The king goes out', pos: [9, 2.6, 41], look: [0, 1.6, 30],
    q: 'He goes barefoot; when he goes out, he rides in an ox-drawn carriage or on an elephant.',
    n: 'The ox-carriage waits in the first court, facing the gates.' },
  { k: 'pool', t: 'The great pool', pos: [-48, 7, 40], look: [-100, 0, 0],
    q: 'The houses in which ordinary people live are thatched with grass. All have brick-built platforms or storage structures three or four chi high, in which they keep their household property and utensils; they live, sit and sleep on top of them.',
    n: 'Ma Huan does not mention it, but Trowulan has a huge brick-lined reservoir, Kolam Segaran. Commoners’ houses stand on brick platforms around it, as he describes.' }
];
window.JAVA_STOPS = STOPS;

function initPalace(box) {
  const canvas = box.querySelector('canvas');
  const r = makeRenderer(canvas);
  const scene = new T.Scene();
  scene.background = (() => { const t = canvasTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#5f8fc0'); gr.addColorStop(.6, '#a9c6dc'); gr.addColorStop(1, '#e6dcc4'); g.fillStyle = gr; g.fillRect(0, 0, w, h) }); t.wrapS = t.wrapT = T.ClampToEdgeWrapping; return t })();
  scene.fog = new T.Fog(0xe6dcc4, 80, 420);
  const cam = new T.PerspectiveCamera(60, 1.5, .1, 1400);

  const hemi = new T.HemisphereLight(0xfff4e0, 0x5a4630, .75); scene.add(hemi);
  const sun = new T.DirectionalLight(0xffe0b0, 1.25);
  sun.position.set(-80, 120, 60); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, far: 400 });
  scene.add(sun);

  /* textures */
  const brick = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#7a3322'; g.fillRect(0, 0, w, h);
    const bh = 16, bw = 64;
    for (let y = 0; y < h; y += bh) for (let x = -(y / bh % 2) * bw / 2; x < w; x += bw) {
      const s = 150 + rnd() * 50 | 0;
      g.fillStyle = `rgb(${s},${s * .42 | 0},${s * .28 | 0})`;
      g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
    }
  });
  const shingle = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#2a1f18'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 20) for (let x = (y / 20 % 2) * 12; x < w; x += 24) {
      const s = 55 + rnd() * 35 | 0; g.fillStyle = `rgb(${s},${s * .8 | 0},${s * .62 | 0})`;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 22, y); g.lineTo(x + 22, y + 16); g.quadraticCurveTo(x + 11, y + 22, x, y + 16); g.fill();
    }
  });
  const earth = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#a3845e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2500; i++) { const s = 130 + rnd() * 50 | 0; g.fillStyle = `rgba(${s},${s * .8 | 0},${s * .58 | 0},.35)`; g.fillRect(rnd() * w, rnd() * h, 2, 2) }
  }, [18, 18]);
  const grass = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#56693a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { const s = rnd(); g.fillStyle = `rgba(${60 + s * 40 | 0},${90 + s * 30 | 0},${40 + s * 15 | 0},.3)`; g.fillRect(rnd() * w, rnd() * h, 2, 3) }
  }, [120, 120]);
  const thatch = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#9b7a43'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { const s = 110 + rnd() * 70 | 0; g.strokeStyle = `rgba(${s},${s * .8 | 0},${s * .45 | 0},.7)`; const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 3 - 1.5, y + 10); g.stroke() }
  });
  const mat = {
    brick: new T.MeshStandardMaterial({ map: brick, roughness: .9 }),
    shingle: new T.MeshStandardMaterial({ map: shingle, roughness: .85 }),
    wood: new T.MeshStandardMaterial({ color: 0x6b4428, roughness: .8 }),
    darkwood: new T.MeshStandardMaterial({ color: 0x3e2615, roughness: .8 }),
    mat: new T.MeshStandardMaterial({ color: 0xc9a86a, roughness: 1 }),
    thatch: new T.MeshStandardMaterial({ map: thatch, roughness: 1 }),
    gold: new T.MeshStandardMaterial({ color: 0xd9a93a, metalness: .7, roughness: .35 }),
    leaf: new T.MeshStandardMaterial({ color: 0x3f6b2a, roughness: .9, side: T.DoubleSide }),
    trunk: new T.MeshStandardMaterial({ color: 0x6d5a45, roughness: 1 }),
    darkbrick: new T.MeshStandardMaterial({ color: 0x5a2416, roughness: .95 })
  };
  const add = (geo, m, x, y, z, ry) => { const o = new T.Mesh(geo, m); o.position.set(x, y, z); if (ry) o.rotation.y = ry; o.castShadow = o.receiveShadow = true; scene.add(o); return o };
  const box3 = (w, h, d, m, x, y, z, ry) => {
    const g = new T.BoxGeometry(w, h, d);
    if (m.map) { // scale UVs so bricks keep size
      const uv = g.attributes.uv, n = g.attributes.normal;
      for (let i = 0; i < uv.count; i++) {
        const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
        const sx = ax > .5 ? d : w, sy = ay > .5 ? d : h;
        uv.setXY(i, uv.getX(i) * sx / 3, uv.getY(i) * sy / 3);
      }
    }
    return add(g, m, x, y + h / 2, z, ry);
  };

  /* ground */
  const gr = new T.Mesh(new T.PlaneGeometry(1600, 1600), new T.MeshStandardMaterial({ map: grass, roughness: 1 }));
  gr.rotation.x = -Math.PI / 2; gr.receiveShadow = true; scene.add(gr);
  const court = new T.Mesh(new T.PlaneGeometry(88, 108), new T.MeshStandardMaterial({ map: earth, roughness: 1 }));
  court.rotation.x = -Math.PI / 2; court.position.set(0, .02, 0); court.receiveShadow = true; scene.add(court);
  const road = new T.Mesh(new T.PlaneGeometry(8, 120), new T.MeshStandardMaterial({ map: earth, roughness: 1 }));
  road.rotation.x = -Math.PI / 2; road.position.set(0, .03, 115); scene.add(road);

  /* outer wall: 90 x 110 m, 9.3 m high (3 zhang), opening at the south for the split gate */
  const WH = 9.3, WT = 1.6, OX = 45, OZ = 55;
  box3(OX * 2, WH, WT, mat.brick, 0, 0, -OZ);
  box3(WT, WH, OZ * 2, mat.brick, -OX, 0, 0);
  box3(WT, WH, OZ * 2, mat.brick, OX, 0, 0);
  box3(OX - 4, WH, WT, mat.brick, -(OX + 4) / 2, 0, OZ);
  box3(OX - 4, WH, WT, mat.brick, (OX + 4) / 2, 0, OZ);
  // coping course
  [[0, -OZ, OX * 2 + 1, 2.2], [-OX, 0, 2.2, OZ * 2], [OX, 0, 2.2, OZ * 2]].forEach(([x, z, w, d]) => box3(w, .5, d, mat.brick, x, WH, z));

  /* split gate (candi bentar): two mirrored stepped towers */
  function splitGate(z) {
    [-1, 1].forEach(s => {
      let y = 0;
      [[6, 3, 7], [5.2, 3, 6], [4.4, 2.6, 5.2], [3.6, 2.2, 4.4], [2.8, 1.8, 3.6], [2, 1.4, 2.8], [1.2, 1.2, 2]].forEach(([w, h, d]) => {
        box3(w, h, d, mat.brick, s * (2 + w / 2), y, z);
        box3(w + .3, .25, d + .3, mat.brick, s * (2 + w / 2), y + h - .1, z); // ledge at each step
        if (w > 2) box3(w * .5, h * .55, .12, mat.darkbrick, s * (2 + w / 2), y + h * .2, z + d / 2 + .02); // recessed panel
        y += h;
      });
      box3(6.4, 1.1, 7.4, mat.darkbrick, s * 5, 0, z); // darker base band
      guard(s * 3.3, z + 4.5);
    });
  }
  function figure(x, z, cloth, seated, crown, ry) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = ry || 0; scene.add(g);
    const skin = new T.MeshStandardMaterial({ color: 0x7a4e32, roughness: .8 });
    const cm = new T.MeshStandardMaterial({ color: cloth, roughness: .9 });
    const add2 = (geo, m, a, b, c) => { const o = new T.Mesh(geo, m); o.position.set(a, b, c); o.castShadow = true; g.add(o); return o };
    if (seated) { add2(new T.CylinderGeometry(.3, .45, .45, 10), cm, 0, .22, 0); add2(new T.CylinderGeometry(.16, .2, .55, 8), skin, 0, .72, 0); add2(new T.SphereGeometry(.14, 10, 8), skin, 0, 1.1, 0); if (crown) add2(new T.TorusGeometry(.13, .04, 6, 14), mat.gold, 0, 1.22, 0).rotation.x = Math.PI / 2 }
    else { add2(new T.CylinderGeometry(.2, .28, .95, 8), cm, 0, .48, 0); add2(new T.CylinderGeometry(.15, .19, .65, 8), skin, 0, 1.28, 0); add2(new T.SphereGeometry(.13, 10, 8), skin, 0, 1.72, 0); }
    return g;
  }
  function guard(x, z) {
    const g = figure(x, z, 0x2f3a5c, false, false, 0);
    const sh = new T.Mesh(new T.CylinderGeometry(.42, .42, .06, 16), new T.MeshStandardMaterial({ color: 0x6b4428 })); sh.rotation.x = Math.PI / 2; sh.position.set(.3, 1.1, .25); g.add(sh);
    const sp = new T.Mesh(new T.CylinderGeometry(.03, .03, 2.8, 6), mat.wood); sp.position.set(-.3, 1.4, 0); g.add(sp);
    return g;
  }
  function banyan(x, z) {
    add(new T.CylinderGeometry(1.1, 1.8, 9, 10), mat.trunk, x, 4.5, z);
    const cm = new T.MeshStandardMaterial({ color: 0x2c4420, roughness: 1, flatShading: true }); for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, o = add(new T.IcosahedronGeometry(3.5 + rnd() * 2, 1), cm, x + Math.cos(a) * 5, 10.5 + rnd() * 3, z + Math.sin(a) * 5); o.scale.y = .6 }
    for (let i = 0; i < 10; i++) add(new T.CylinderGeometry(.08, .08, 9, 5), mat.trunk, x + (rnd() - .5) * 8, 4.5, z + (rnd() - .5) * 8);
  }
  splitGate(OZ);
  banyan(-26, OZ + 10); banyan(27, OZ + 13);

  /* inner wall with roofed gate (paduraksa) at z = 0 */
  box3(OX - 3, WH - 2, WT, mat.brick, -(OX + 3) / 2, 0, 0);
  box3(OX - 3, WH - 2, WT, mat.brick, (OX + 3) / 2, 0, 0);
  (function paduraksa(z) {
    box3(2.4, 9, 5, mat.brick, -3.2, 0, z); box3(2.4, 9, 5, mat.brick, 3.2, 0, z);
    box3(8.8, 2, 5, mat.brick, 0, 9, z);
    let y = 11;
    [[8, 2.2, 4.6], [6.4, 2, 4], [5, 1.8, 3.4], [3.6, 1.6, 2.8], [2.2, 1.4, 2], [1, 1.2, 1]].forEach(([w, h, d]) => { box3(w, h, d, mat.brick, 0, y, z); y += h });
  })(0);

  /* raised hall on posts */
  function hall(x, z, w, d, floor, ridge, ry, withPeople) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = ry || 0; scene.add(g);
    const put = (geo, m, px, py, pz) => { const o = new T.Mesh(geo, m); o.position.set(px, py, pz); o.castShadow = o.receiveShadow = true; g.add(o); return o };
    put(new T.BoxGeometry(w + 2, .8, d + 2), mat.brick, 0, .4, 0); // brick plinth
    const cols = Math.max(3, Math.round(w / 4)), rows = Math.max(3, Math.round(d / 4));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++)
      put(new T.CylinderGeometry(.28, .32, floor + 3.2, 10), mat.wood, -w / 2 + i * w / (cols - 1), (floor + 3.2) / 2 + .8, -d / 2 + j * d / (rows - 1));
    put(new T.BoxGeometry(w + .6, .35, d + .6), mat.darkwood, 0, floor, 0); // board floor
    put(new T.BoxGeometry(w - .6, .04, d - .6), mat.mat, 0, floor + .2, 0);   // rattan mats
    // low rail
    [[0, -d / 2, w, .12], [0, d / 2, w, .12]].forEach(([px, pz, ww, dd]) => put(new T.BoxGeometry(ww, .12, .12), mat.wood, px, floor + 1, pz));
    // stair
    const steps = Math.ceil(floor / .35);
    for (let s = 0; s < steps; s++) put(new T.BoxGeometry(2.2, .2, .6), mat.wood, 0, .8 + s * (floor - .8) / steps, d / 2 + 1 + (steps - s) * .55);
    // steep hipped roof of shingles
    const rh = ridge - floor - 3.2;
    const roof = put(new T.ConeGeometry(1, 1, 4, 1, true), mat.shingle, 0, floor + 3.2 + rh / 2, 0);
    roof.rotation.y = Math.PI / 4; roof.scale.set((w + 4) / 1.414, rh, (d + 4) / 1.414);
    roof.material.side = T.DoubleSide;
    put(new T.BoxGeometry(.5, .5, .5), mat.gold, 0, ridge + .1, 0);
    if (withPeople) {
      const cloths = [0x7a2e1e, 0x2f3a5c, 0x8a5a2a, 0x5a2a3a];
      for (let i = 0; i < 12; i++) {
        const side = i % 2 ? 1 : -1, row = Math.floor(i / 2);
        const f = figure(side * (2.2 + (row % 2) * 1.4), -d / 2 + 3 + row * 1.3 + 2, cloths[i % 4], true, false, side * Math.PI / 2);
        g.remove(f); f.position.y = floor + .2; f.position.x = side * (2.2 + (row % 3) * 1.2); f.position.z = -d / 2 + 4 + Math.floor(row / 2) * 2.2; g.add(f);
      }
      put(new T.BoxGeometry(5, .4, 3), mat.darkwood, 0, floor + .4, -d / 2 + 1.8); // dais
      put(new T.BoxGeometry(4.4, .05, 2.6), new T.MeshStandardMaterial({ color: 0x9a3a22 }), 0, floor + .62, -d / 2 + 1.8);
      const k = figure(0, 0, 0xa8432a, true, true, 0); g.remove(k); k.position.set(0, floor + .62, -d / 2 + 1.8); k.scale.setScalar(1.25); g.add(k);
    }
    return g;
  }
  hall(0, -36, 22, 14, 5.6, 12, 0, true); // audience hall
  hall(-26, -24, 12, 9, 4.6, 10, Math.PI / 2);
  hall(26, -24, 12, 9, 4.6, 10, -Math.PI / 2);
  hall(-28, 30, 10, 8, 3.8, 9.5, Math.PI / 2);
  hall(28, 30, 10, 8, 3.8, 9.5, -Math.PI / 2);
  // open pendopo in the outer court
  (function pendopo(x, z) {
    box3(16, 1, 12, mat.brick, x, 0, z);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) add(new T.CylinderGeometry(.25, .25, 5, 10), mat.wood, x - 6 + i * 4, 3.5, z - 4 + j * 4);
    const ro = add(new T.ConeGeometry(1, 1, 4, 1, true), mat.shingle, x, 7.2, z); ro.rotation.y = Math.PI / 4; ro.scale.set(13.5, 4.5, 10.5); ro.material.side = T.DoubleSide;
  })(0, 18);

  /* ox carriage in the first court, facing the gate */
  const cartG = (function cart(x, z) {
    const g = new T.Group(); g.position.set(x, 0, z); scene.add(g);
    const p = (geo, m, a, b, c) => { const o = new T.Mesh(geo, m); o.position.set(a, b, c); o.castShadow = true; g.add(o); return o };
    p(new T.BoxGeometry(2.4, .3, 3.2), mat.wood, 0, 1.3, 0);
    p(new T.BoxGeometry(2.2, 1.6, .1), mat.darkwood, 0, 2.2, -1.5);
    const can = p(new T.ConeGeometry(2, 1.4, 4, 1, true), mat.gold, 0, 3.6, -.2); can.rotation.y = Math.PI / 4; can.material.side = T.DoubleSide;
    [[-1.3, -.8], [1.3, -.8]].forEach(([a, c]) => { const wh = p(new T.TorusGeometry(.75, .12, 8, 20), mat.darkwood, a, .8, c); wh.rotation.y = Math.PI / 2 });
    const ox = new T.MeshStandardMaterial({ color: 0xd8c9b0, roughness: .9 });
    [-.6, .6].forEach(a => { p(new T.BoxGeometry(.8, .9, 2), ox, a, 1.2, 3.2); p(new T.BoxGeometry(.5, .5, .6), ox, a, 1.5, 4.4);
      [[-.3, 2.5], [.3, 2.5], [-.3, 3.9], [.3, 3.9]].forEach(([b, c]) => p(new T.CylinderGeometry(.09, .09, .8, 6), ox, a + b, .4, c)) });
    p(new T.BoxGeometry(.15, .15, 3), mat.wood, 0, 1.4, 2.2);
    return g;
  })(0, 30);
  { const k = figure(0, 0, 0xa8432a, true, true, 0); k.position.set(0, 1.45, -.4); cartG.add(k);
    [[-3, 3], [3, 3], [-3, -3], [3, -3]].forEach(([x, z]) => { const gd = guard(x, 0); gd.position.set(x, 0, z); cartG.add(gd) }); }
  const cartHome = cartG.position.clone(); let cartT = -1;

  /* palms */
  function palm(x, z, h) {
    const lean = (rnd() - .5) * .25;
    const t = add(new T.CylinderGeometry(.18, .3, h, 7), mat.trunk, x, h / 2, z); t.rotation.z = lean;
    const top = new T.Vector3(x - Math.sin(lean) * h / 2, h, z);
    for (let i = 0; i < 9; i++) {
      const f = new T.Mesh(new T.PlaneGeometry(.9, 4.2), mat.leaf);
      f.position.copy(top); f.rotation.set(-1.0 - rnd() * .5, i / 9 * Math.PI * 2, 0, 'YXZ');
      f.translateY(1.9); f.castShadow = true; scene.add(f);
    }
  }
  /* commoners' houses: brick platform 3–4 chi (~1 m) with thatched roof */
  function house(x, z, ry) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    const p = (geo, m, a, b, c) => { const o = new T.Mesh(geo, m); o.position.set(a, b, c); o.castShadow = o.receiveShadow = true; g.add(o); return o };
    p(new T.BoxGeometry(6, 1.05, 4.5), mat.brick, 0, .52, 0);
    [[-2.6, -1.9], [2.6, -1.9], [-2.6, 1.9], [2.6, 1.9]].forEach(([a, c]) => p(new T.CylinderGeometry(.12, .12, 2.6, 6), mat.wood, a, 2.3, c));
    const ro = p(new T.ConeGeometry(1, 1, 4, 1), mat.thatch, 0, 4.6, 0); ro.rotation.y = Math.PI / 4; ro.scale.set(5.2, 3, 4);
  }
  const houses = [];
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2, d = 78 + rnd() * 90;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (x < -50 && x > -150 && z > -40 && z < 40) continue; // keep the pool clear
    if (Math.abs(x) < 10 && z > 55) continue; // keep the road clear
    house(x, z, rnd() * 3); houses.push([x, z]);
  }
  for (let i = 0; i < 70; i++) {
    const a = rnd() * Math.PI * 2, d = 62 + rnd() * 130, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (x < -50 && x > -150 && z > -38 && z < 38) continue;
    if (Math.abs(x) < 16 && z > 40) continue; // keep the approach to the gate clear
    palm(x, z, 8 + rnd() * 7);
  }
  [[-20, 45], [20, 45], [-36, 8], [36, 8], [-12, -48], [12, -48]].forEach(([x, z]) => palm(x, z, 9 + rnd() * 4));

  /* the great pool (after Kolam Segaran), brick-lined, west of the compound */
  (function pool(cx, cz, w, d) {
    const depth = 2.4;
    box3(w + 4, 1, 2, mat.brick, cx, 0, cz - d / 2 - 1); box3(w + 4, 1, 2, mat.brick, cx, 0, cz + d / 2 + 1);
    box3(2, 1, d, mat.brick, cx - w / 2 - 1, 0, cz); box3(2, 1, d, mat.brick, cx + w / 2 + 1, 0, cz);
    const wtr = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshStandardMaterial({ color: 0x3f6f6a, roughness: .15, metalness: .4, transparent: true, opacity: .9 }));
    wtr.rotation.x = -Math.PI / 2; wtr.position.set(cx, .5, cz); scene.add(wtr); STOPS.water = wtr;
    const lot = new T.MeshStandardMaterial({ color: 0x3d6b2a, roughness: .8 }), pink = new T.MeshStandardMaterial({ color: 0xe8a0b4 });
    for (let i = 0; i < 70; i++) { const lx = cx + (rnd() - .5) * w * .9, lz = cz + (rnd() - .5) * d * .9; const pd = new T.Mesh(new T.CircleGeometry(.6 + rnd() * .7, 12), lot); pd.rotation.x = -Math.PI / 2; pd.position.set(lx, .53, lz); scene.add(pd); if (rnd() < .3) { const fl = new T.Mesh(new T.ConeGeometry(.22, .35, 6), pink); fl.position.set(lx + .2, .7, lz); scene.add(fl) } }
    for (let s = 0; s < 4; s++) box3(8, .25, 1, mat.brick, cx + w / 2 - 6, .9 - s * .22, cz + d / 2 - .5 - s);
    void depth;
  })(-98, 0, 90, 60);


  /* ---- the wider world: moat, paddies, far volcanoes ---- */
  const waterM = new T.MeshStandardMaterial({ color: 0x3a6660, roughness: .12, metalness: .5 });
  [[0, -OZ - 8, OX * 2 + 24, 8], [-OX - 8, 0, 8, OZ * 2 + 24], [OX + 8, 0, 8, OZ * 2 + 24], [-(OX + 16) / 2 - 5, OZ + 8, OX + 6 - 8, 8], [(OX + 16) / 2 + 5, OZ + 8, OX + 6 - 8, 8]].forEach(([x, z, w, d]) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, d), waterM); m.rotation.x = -Math.PI / 2; m.position.set(x, .06, z); m.receiveShadow = true; scene.add(m);
  });
  box3(7, .5, 10, mat.wood, 0, 0, OZ + 8); // plank bridge over the moat
  const paddyTex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#6f8f4a'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${80 + rnd() * 40 | 0},${120 + rnd() * 40 | 0},${60 + rnd() * 20 | 0},.5)`; g.fillRect(rnd() * w, rnd() * h, 1, 3) } g.strokeStyle = '#8a7a52'; g.lineWidth = 3; g.strokeRect(0, 0, w, h) }, [1, 1]);
  const paddyM = new T.MeshStandardMaterial({ map: paddyTex, roughness: .35, metalness: .15 });
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const x = i * 34, z = j * 30 - 40;
    if (Math.abs(x) < 80 && z > -90 && z < 90) continue; // town
    if (x < -40 && x > -160 && z > -50 && z < 50) continue; // pool
    if (Math.abs(x) < 14 && z > 60) continue; // road
    if (rnd() < .45) continue;
    const m = new T.Mesh(new T.PlaneGeometry(30, 26), paddyM); m.rotation.x = -Math.PI / 2; m.position.set(x, .04, z); m.receiveShadow = true; scene.add(m);
  }
  const farM = new T.MeshBasicMaterial({ color: 0x7f8fa6, fog: false });
  [[-240, -430, 150, 230], [70, -480, 190, 300], [390, -310, 130, 190], [470, 150, 100, 140]].forEach(([x, z, rr, hh]) => {
    const v = new T.Mesh(new T.ConeGeometry(rr, hh, 24, 1, true), farM); v.position.set(x, hh / 2 - 20, z); scene.add(v);
  });

  /* ---- an elephant waits by the outer gate ---- */
  (function elephant(x, z) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = .6; scene.add(g);
    const em = new T.MeshStandardMaterial({ color: 0x6d6862, roughness: .95 });
    const q = (geo, a, b, c) => { const o = new T.Mesh(geo, em); o.position.set(a, b, c); o.castShadow = true; g.add(o); return o };
    const body = q(new T.SphereGeometry(1, 16, 12), 0, 2.2, 0); body.scale.set(1.9, 1.25, 1.2);
    [[-1.1, -.6], [1.1, -.6], [-1.1, .6], [1.1, .6]].forEach(([a, c]) => q(new T.CylinderGeometry(.34, .38, 1.7, 10), a, .85, c));
    const head = q(new T.SphereGeometry(.75, 14, 10), 2.1, 2.7, 0);
    const trunk = q(new T.CylinderGeometry(.12, .24, 2.2, 8), 2.75, 1.7, 0); trunk.rotation.z = .25;
    [-1, 1].forEach(s2 => { const ear = q(new T.CircleGeometry(.7, 12), 1.7, 2.8, s2 * .62); ear.rotation.y = Math.PI / 2; ear.material = new T.MeshStandardMaterial({ color: 0x5f5a54, side: T.DoubleSide }) });
    const cloth = new T.Mesh(new T.BoxGeometry(1.6, .08, 2.5), new T.MeshStandardMaterial({ color: 0x9a3a22 })); cloth.position.set(-.1, 3.4, 0); g.add(cloth);
    const howdah = new T.Mesh(new T.BoxGeometry(1.1, .7, 1.1), mat.gold); howdah.position.set(-.1, 3.8, 0); g.add(howdah);
    void head;
  })(-11, OZ + 18);

  /* ---- townspeople walking loops ---- */
  const walkers = [];
  const cl = [0x7a2e1e, 0x2f3a5c, 0x8a5a2a, 0x5a2a3a, 0x4a5a2a];
  function loop(cx, cz, rx, rz, n, speed) { for (let i = 0; i < n; i++) { const f = figure(0, 0, cl[(walkers.length) % 5], false, false, 0); walkers.push({ f, cx, cz, rx, rz, a: i / n * Math.PI * 2 + rnd(), sp: speed * (.8 + rnd() * .4) }) } }
  loop(0, 28, 26, 14, 8, .05);    // first court
  loop(0, -26, 28, 12, 6, .04);   // inner court
  loop(0, 110, 4, 45, 8, .03);    // the road
  loop(-98, 0, 50, 35, 6, .025);  // round the pool
  const moonW = [];
  for (let i = 0; i < 18; i++) { const f = figure(0, 0, cl[i % 5], false, false, 0); f.visible = false; moonW.push(f) }

  /* ---- hearth smoke ---- */
  const puff = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(235,230,220,.55)'); gr.addColorStop(1, 'rgba(235,230,220,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h) });
  puff.encoding = T.LinearEncoding;
  const smokes = [];
  houses.slice(0, 8).forEach(([hx, hz]) => { for (let i = 0; i < 12; i++) { const sm = new T.Sprite(new T.SpriteMaterial({ map: puff, transparent: true, depthWrite: false })); sm.userData = { hx, hz, t: i / 12 }; scene.add(sm); smokes.push(sm) } });

  /* ---- torches (lit at night) ---- */
  const flameM = new T.MeshBasicMaterial({ color: 0xffb347 });
  const torches = [[-5, OZ + 3], [5, OZ + 3], [-5, 3], [5, 3], [-6, -27], [6, -27]].map(([x, z]) => {
    add(new T.CylinderGeometry(.08, .1, 2.6, 6), mat.wood, x, 1.3, z);
    const fl = new T.Mesh(new T.SphereGeometry(.22, 8, 6), flameM); fl.position.set(x, 2.75, z); scene.add(fl);
    return fl;
  });
  const torchLights = [[0, OZ + 3], [0, 3], [0, -27]].map(([x, z]) => { const l = new T.PointLight(0xffa040, 0, 40, 2); l.position.set(x, 3, z); scene.add(l); return l });
  const moon = new T.Mesh(new T.SphereGeometry(14, 20, 14), new T.MeshBasicMaterial({ color: 0xf4ecd0, fog: false })); moon.position.set(-200, 260, -500); moon.visible = false; scene.add(moon);

  /* ---- time of day ---- */
  const SKY = { dawn: ['#3e5a8a', '#e9a77a', '#f6d2a8'], noon: ['#5f8fc0', '#a9c6dc', '#e6dcc4'], dusk: ['#2a2f5a', '#c8664a', '#f0a868'], night: ['#050914', '#16244a', '#2a3a5a'] };
  const LIGHT = { dawn: [[-160, 60, 40], 0xffc08a, .9, .55], noon: [[-80, 160, 60], 0xfff0d0, 1.3, .8], dusk: [[170, 45, -30], 0xff9a5a, .85, .5], night: [[-120, 140, -200], 0x9fb4ff, .32, .22] };
  function skyTex(c) { const t = canvasTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, c[0]); gr.addColorStop(.62, c[1]); gr.addColorStop(1, c[2]); g.fillStyle = gr; g.fillRect(0, 0, w, h) }); t.wrapS = t.wrapT = T.ClampToEdgeWrapping; return t }
  let tod = 'noon';
  function setTime(m) {
    tod = m; const L = LIGHT[m];
    if (scene.background && scene.background.dispose) scene.background.dispose();
    scene.background = skyTex(SKY[m]); scene.fog.color.set(SKY[m][2]);
    sun.position.set(...L[0]); sun.color.setHex(L[1]); sun.intensity = L[2]; hemi.intensity = L[3];
    hemi.color.setHex(m === 'night' ? 0x6a7aa8 : 0xfff4e0);
    farM.color.set(m === 'night' ? '#1c2540' : m === 'noon' ? '#7f8fa6' : '#6a5a6a');
    const night = m === 'night', low = night || m === 'dusk';
    torches.forEach(t => t.visible = low); torchLights.forEach(l => l.intensity = night ? 2.2 : m === 'dusk' ? .8 : 0);
    moon.visible = night; moonW.forEach(f => f.visible = night);
    walkers.forEach(w => w.f.visible = !night || w.cz > 100);
  }
  scene.traverse(o => { const m = o.material; if (m && m.color && !m.map && !m.userData.lin) { m.color.convertSRGBToLinear(); m.userData.lin = 1 } });
  /* camera, look and walk controls */
  const s0 = STOPS[0];
  cam.position.set(...s0.pos);
  let yaw = 0, pitch = 0;
  function lookAt(p) { const d = new T.Vector3(...p).sub(cam.position); yaw = Math.atan2(-d.x, -d.z); pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)) }
  lookAt(s0.look);
  let tw = null;
  let sitting = false;
  function go(i) {
    sitting = false;
    if (STOPS[i].k === 'palace') cartT = 0; else { cartT = -1; cartG.position.copy(cartHome) }
    const s = STOPS[i]; const from = cam.position.clone(), fy = yaw, fp = pitch;
    const tmp = cam.position.clone(); cam.position.set(...s.pos); lookAt(s.look); const ty = yaw, tp = pitch; cam.position.copy(tmp); yaw = fy; pitch = fp;
    let dy = ty - fy; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    tw = { from, to: new T.Vector3(...s.pos), fy, dy, fp, tp, k: 0, dur: from.distanceTo(new T.Vector3(...s.pos)) > 60 ? 3 : 2.2 };
  }
  const keys = {};
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', e => { keys[e.key.toLowerCase()] = 1; if (/^(arrow|w$|a$|s$|d$)/i.test(e.key)) { e.preventDefault(); e.stopPropagation() } });
  canvas.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = 0 });
  canvas.addEventListener('blur', () => { for (const k in keys) keys[k] = 0 });
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); canvas.focus(); tw = null });
  canvas.addEventListener('pointermove', e => { if (!drag) return; yaw += (e.clientX - drag[0]) * .005; pitch = Math.max(-1.3, Math.min(1.3, pitch + (e.clientY - drag[1]) * .004)); drag = [e.clientX, e.clientY] });
  canvas.addEventListener('pointerup', () => drag = null);
  canvas.addEventListener('wheel', e => { e.preventDefault(); const f = new T.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)); cam.position.addScaledVector(f, -e.deltaY * .05); tw = null }, { passive: false });
  // touch / on-screen pad
  const pad = {};
  box.querySelectorAll('[data-mv]').forEach(b => {
    const on = e => { e.preventDefault(); pad[b.dataset.mv] = 1; tw = null }, off = () => pad[b.dataset.mv] = 0;
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
  });

  const gov = { n: 0, t: 0 }; let sitY = 0;
  let raf = 0, last = performance.now();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const last0 = last, dt = Math.min(.05, (now - last) / 1000); last = now;
    fit(r, cam, canvas);
    if (tw) {
      tw.k = Math.min(1, tw.k + Math.min(.3, (now - last0) / 1000) / tw.dur); const e = tw.k < .5 ? 4 * tw.k ** 3 : 1 - (-2 * tw.k + 2) ** 3 / 2;
      cam.position.lerpVectors(tw.from, tw.to, e);
      const arc = Math.sin(e * Math.PI) * Math.min(25, tw.from.distanceTo(tw.to) * .15); cam.position.y += arc;
      yaw = tw.fy + tw.dy * e; pitch = tw.fp + (tw.tp - tw.fp) * e;
      if (tw.k >= 1) tw = null;
    }
    const sp = (keys.shift ? 18 : 7) * dt;
    const fwd = (keys.w || keys.arrowup || pad.f ? 1 : 0) - (keys.s || keys.arrowdown || pad.b ? 1 : 0);
    const turn = (keys.a || keys.arrowleft || pad.l ? 1 : 0) - (keys.d || keys.arrowright || pad.r ? 1 : 0);
    if (fwd || turn) {
      tw = null;
      yaw += turn * 1.6 * dt;
      cam.position.x -= Math.sin(yaw) * fwd * sp; cam.position.z -= Math.cos(yaw) * fwd * sp;
      if (cam.position.y > 30) cam.position.y -= Math.min(cam.position.y - 30, 20 * dt) * (fwd ? 1 : 0);
      if (cam.position.y < 1.7) cam.position.y = 1.7;
    }
    if (STOPS.water) STOPS.water.material.color.setHSL(.47, .28, .33 + Math.sin(now / 1500) * .015);
    const tsec = now / 1000;
    walkers.forEach(w => { w.a += w.sp * dt * (reduce ? 0 : 1); const x = w.cx + Math.cos(w.a) * w.rx, z = w.cz + Math.sin(w.a) * w.rz; w.f.position.set(x, Math.abs(Math.sin(tsec * 6 + w.a * 9)) * .05, z); w.f.rotation.y = Math.atan2(-Math.sin(w.a) * w.rx, Math.cos(w.a) * w.rz) });
    if (tod === 'night') moonW.forEach((f, i) => { const z = 140 - ((tsec * 1.2 + i * .9) % 120); f.position.set(-1.2 + (i % 2) * .7, 0, z) });
    smokes.forEach(sm => { const u = (sm.userData.t + tsec * .06) % 1; sm.position.set(sm.userData.hx + u * 3, 4.5 + u * 14, sm.userData.hz + u * 1.5); sm.scale.setScalar(1.5 + u * 5); sm.material.opacity = (1 - u) * .7 });
    torches.forEach((t, i) => t.scale.setScalar(.85 + Math.sin(tsec * 13 + i) * .15));
    if (cartT >= 0) { cartT += dt; const k = Math.max(0, cartT - 1.5); cartG.position.z = cartHome.z + Math.min(60, k * 2.2); if (k * 2.2 > 60) { cartT = -1 } }
    // frame-rate governor: drop resolution when frames are slow
    gov.n++; gov.t += now - last0;
    if (gov.n >= 60) { const avg = gov.t / gov.n; const pr = r.getPixelRatio(); if (avg > 33 && pr > .75) r.setPixelRatio(Math.max(.75, pr - .25)); else if (avg < 18 && pr < r.userData.maxPR) r.setPixelRatio(Math.min(r.userData.maxPR, pr + .25)); gov.n = 0; gov.t = 0 }
    if (sitting && !tw) cam.position.y = sitY;
    cam.rotation.set(pitch, yaw, 0, 'YXZ');
    r.render(scene, cam);
  }
  setTime('noon');
  return {
    go, setTime,
    sit() { sitting = !sitting; cam.position.y += sitting ? -.65 : .65; sitY = cam.position.y; return sitting },
    start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame) } },
    stop() { cancelAnimationFrame(raf); raf = 0 }
  };
}

/* ---------- wiring to the book ---------- */
const built = {};
const builders = { map: initMap, palace: initPalace };
function onPage(sec) {
  for (const k in built) built[k].stop();
  const box = sec && sec.querySelector('[data-3d]');
  if (!box) return;
  const k = box.dataset['3d'];
  if (!T || !webglOK()) { box.classList.add('no3d'); return }
  if (!built[k]) { try { built[k] = builders[k](box); box.dispatchEvent(new CustomEvent('built', { detail: built[k] })) } catch (e) { console.error(e); box.classList.add('no3d'); return } }
  built[k].start();
}
window.JAVA_3D = { onPage };
}

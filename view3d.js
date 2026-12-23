// 3D 檢視：平行投影。單指旋轉、兩指移動縮放；量測時按住模型滑動對點。
import * as T from './three.min.js';
const SOLID = /實體|構件|模型/; // 封閉的物件，剖切時填實切面
export function create3D(gl, ov, hk) {
  const R = new T.WebGLRenderer({ canvas: gl, antialias: true }), scene = new T.Scene(), camera = new T.OrthographicCamera(), g = ov.getContext('2d'), hemi = new T.HemisphereLight(0xffffff, 0x8a93a3, 1.5), sun = new T.DirectionalLight(0xffffff, 1.9);
  scene.add(hemi, sun, sun.target);
  let W = 1, H = 1, dpr = 1, on = false, S = null, groups = [], hid = new Set(), mode = '著色', sec = null, sel = null, hi = null, pend = 0;
  let t = [0, 0, 0], yaw = -Math.PI / 3, pit = Math.PI / 6, k = 1, rad = 1, bb = [0, 0, 0, 1, 1, 1];
  let meas = false, mp = [], pv = null, fp = null, hold = 0, q = 0;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], along = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let D = [1, 0, 0], X = [0, 1, 0], U = [0, 0, 1];
  const axes = () => { const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pit), s = Math.sin(pit); D = [c * a, c * b, s]; X = [-b, a, 0]; U = [-s * a, -s * b, c]; };
  const P = p => { const d = sub(p, t); return [W / 2 + dot(d, X) * k, H / 2 - dot(d, U) * k, dot(d, D)]; };
  const vis = p => !p.hide && !hid.has(p.l), kept = p => !sec || (p[sec.a] - sec.v) * sec.s <= 1e-9;

  function load(three) {
    for (const o of groups) { for (const x of [o.m, o.e, o.b]) if (x) { scene.remove(x); x.material.dispose(); } o.m?.geometry.dispose(); o.e?.geometry.dispose(); }
    S = three; groups = []; sel = null; mp = []; pv = null; sec = null; mode = '著色'; mark(null);
    const by = new Map(); for (const p of S.parts) { const key = p.l + '/' + p.c + '/' + (p.a || 1) + '/' + (p.pos.length ? 1 : 0) + SOLID.test(p.k); (by.get(key) || by.set(key, []).get(key)).push(p); }
    for (const l of by.values()) { // 同圖層同顏色合併成一次繪製，物件仍指向各自的區段
      const sum = f => l.reduce((a, p) => a + p[f].length, 0), pos = new Float32Array(sum('pos')), nor = new Float32Array(pos.length), edg = new Float32Array(sum('edg')); let a = 0, b = 0; const o = { l: l[0].l, c: l[0].c, a: l[0].a || 1, z: SOLID.test(l[0].k) };
      for (const p of l) { pos.set(p.pos, a); nor.set(p.nor, a); edg.set(p.edg, b); p.pos = pos.subarray(a, a += p.pos.length); p.nor = nor.subarray(a - p.pos.length, a); p.edg = edg.subarray(b, b += p.edg.length); p.o = o; p.hide = false; const q = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const A of [p.pos, p.edg]) for (let i = 0; i < A.length; i++) { const z = i % 3, v = A[i]; if (v < q[z]) q[z] = v; if (v > q[z + 3]) q[z + 3] = v; } p.bb = q; }
      if (pos.length) { const G = new T.BufferGeometry(); G.setAttribute('position', new T.BufferAttribute(pos, 3)); G.setAttribute('normal', new T.BufferAttribute(nor, 3)); o.m = new T.Mesh(G, new T.MeshLambertMaterial({ side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })); o.m.frustumCulled = false; scene.add(o.m); if (o.z) { o.b = new T.Mesh(G, new T.MeshBasicMaterial({ side: T.BackSide, color: 0xd9914a })); o.b.frustumCulled = false; o.b.visible = false; scene.add(o.b); } }
      if (edg.length) { const G = new T.BufferGeometry(); G.setAttribute('position', new T.BufferAttribute(edg, 3)); o.e = new T.LineSegments(G, new T.LineBasicMaterial()); o.e.frustumCulled = false; scene.add(o.e); }
      groups.push(o);
    }
    const solid = S.parts.filter(p => p.pos.length), use = solid.length ? solid : S.parts; bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const p of use) for (let i = 0; i < 3; i++) { bb[i] = Math.min(bb[i], p.bb[i]); bb[i + 3] = Math.max(bb[i + 3], p.bb[i + 3]); } rad = Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) / 2 || 1;
    look(); view('等角');
  }
  function look() { // 顏色與顯示模式
    const lt = hk.light(); R.setClearColor(lt ? 0xffffff : 0x15171a);
    for (const o of groups) {
      const c = o.c < 0 || (o.c === 0xffffff) ? 0xc3c9d1 : o.c === 0 ? 0x4b5058 : o.c;
      if (o.m) { const m = o.m.material, x = mode === '透明' ? .28 : o.a; m.color.set(c); m.transparent = x < 1; m.opacity = x; m.depthWrite = x === 1; o.m.visible = !hid.has(o.l) && mode !== '線框'; const cut = !!sec && o.z && x === 1; m.side = cut ? T.FrontSide : T.DoubleSide; const key = cut + '/' + (x < 1) + !!sec; if (o.key !== key) { o.key = key; m.needsUpdate = true; } // 只有真的改變才重編著色器
 if (o.b) o.b.visible = cut && o.m.visible; }
      if (o.e) { o.e.material.color.set(!o.m || mode === '線框' ? hk.css(o.c) : lt ? 0x30353d : mode === '透明' ? 0xaab2bd : 0x111317); o.e.visible = !hid.has(o.l); }
    }
    draw();
  }
  function render() {
    if (Math.abs(ov.clientHeight - H) > 1 || Math.abs(ov.clientWidth - W) > 1) size(true); // 工具列出現或收起時，避免畫面被壓扁
    axes(); const far = rad * 40 + dist(t, [(bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2]) * 4, e = along(t, D, far / 2);
    camera.left = -W / 2 / k; camera.right = W / 2 / k; camera.top = H / 2 / k; camera.bottom = -H / 2 / k; camera.near = 0; camera.far = far; camera.position.set(...e); camera.up.set(...U); camera.lookAt(...t); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    sun.position.set(...along(along(e, X, -far * .18), U, far * .22)); sun.target.position.set(...t); sun.target.updateMatrixWorld();
    R.clippingPlanes = sec ? [new T.Plane(new T.Vector3(...[0, 1, 2].map(i => i === sec.a ? -sec.s : 0)), sec.s * sec.v)] : []; R.render(scene, camera); over();
  }
  const draw = () => { if (on && !pend) pend = requestAnimationFrame(() => { pend = 0; render(); }); };
  function over() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); const A = hk.light() ? '#1d4ed8' : '#7ea2ff';
    const o = [44, H - 44]; g.lineWidth = 3; g.font = '700 13px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; [['X', [1, 0, 0], '#ef4444'], ['Y', [0, 1, 0], '#22a55a'], ['Z', [0, 0, 1], '#3b82f6']].sort((a, b) => dot(a[1], D) - dot(b[1], D)).forEach(([n, v, c]) => { const x = dot(v, X) * 26, y = -dot(v, U) * 26; g.strokeStyle = g.fillStyle = c; g.beginPath(); g.moveTo(...o); g.lineTo(o[0] + x, o[1] + y); g.stroke(); g.fillText(n, o[0] + x * 1.38, o[1] + y * 1.38); });
    const l = pv ? [...(mp.length > 1 ? [] : mp), pv] : mp; if (l.length) { const s = l.map(p => P(p.p)); g.strokeStyle = g.fillStyle = A; g.lineWidth = 3; g.beginPath(); s.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1])); g.stroke(); for (const p of s) { g.beginPath(); g.arc(p[0], p[1], 5, 0, 7); g.fill(); } }
    if (pv && fp) hk.cross(g, ...P(pv.p), pv.s, W);
  }

  /* 射線：回傳最前面的面 */
  function ray(sx, sy) {
    const o = along(along(along(t, X, (sx - W / 2) / k), U, (H / 2 - sy) / k), D, rad * 30), d = [-D[0], -D[1], -D[2]]; let best = null, bt = Infinity;
    for (const p of S.parts) {
      if (!p.pos.length || !vis(p)) continue; let a = -Infinity, b = Infinity; for (let i = 0; i < 3; i++) { if (Math.abs(d[i]) < 1e-12) { if (o[i] < p.bb[i] || o[i] > p.bb[i + 3]) { a = 1; b = 0; break; } continue; } let u = (p.bb[i] - o[i]) / d[i], v = (p.bb[i + 3] - o[i]) / d[i]; if (u > v) [u, v] = [v, u]; if (u > a) a = u; if (v < b) b = v; } if (a > b + rad * 1e-6 || (a > bt && !sec)) continue;
      const v = p.pos; for (let i = 0; i < v.length; i += 9) {
        const x = v[i], y = v[i + 1], z = v[i + 2], e1 = v[i + 3] - x, e2 = v[i + 4] - y, e3 = v[i + 5] - z, f1 = v[i + 6] - x, f2 = v[i + 7] - y, f3 = v[i + 8] - z, h1 = d[1] * f3 - d[2] * f2, h2 = d[2] * f1 - d[0] * f3, h3 = d[0] * f2 - d[1] * f1, det = e1 * h1 + e2 * h2 + e3 * h3; if (det === 0) continue;
        const s1 = o[0] - x, s2 = o[1] - y, s3 = o[2] - z, u = (s1 * h1 + s2 * h2 + s3 * h3) / det; if (u < 0 || u > 1) continue; const q1 = s2 * e3 - s3 * e2, q2 = s3 * e1 - s1 * e3, q3 = s1 * e2 - s2 * e1, w = (d[0] * q1 + d[1] * q2 + d[2] * q3) / det; if (w < 0 || u + w > 1) continue; const T = (f1 * q1 + f2 * q2 + f3 * q3) / det;
        if (T < bt) { const c = along(o, d, T); if (kept(c)) { bt = T; best = { p: c, part: p, n: [p.nor[i], p.nor[i + 1], p.nor[i + 2]], flat: p.nor[i] === p.nor[i + 3] && p.nor[i + 1] === p.nor[i + 4] }; } }
      }
    }
    return best;
  }
  const near = (p, x, y, r) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < 8; i++) { const s = P([p.bb[i & 1 ? 3 : 0], p.bb[i & 2 ? 4 : 1], p.bb[i & 4 ? 5 : 2]]); a = Math.min(a, s[0]); c = Math.max(c, s[0]); b = Math.min(b, s[1]); d = Math.max(d, s[1]); } return x > a - r && x < c + r && y > b - r && y < d + r; };
  function snap(x, y) {
    const h = ray(x, y), SN = hk.snap(), hz = h ? dot(sub(h.p, t), D) - 30 / k : -Infinity, from = mp.length === 1 ? mp[0].p : null; let best = null, bd = 24, on = null, od = 14;
    const hit = (p, w, s) => { if (!SN[s === '垂面' ? '垂點' : s] || !kept(p)) return; const c = P(p), d = Math.hypot(c[0] - x, c[1] - y); if (d < 24 && d * w < bd && c[2] >= hz) { bd = d * w; best = { p, s }; } };
    for (const p of S.parts) {
      if (!vis(p) || !p.edg.length || !near(p, x, y, 24)) continue; const e = p.edg;
      for (let i = 0; i < e.length; i += 6) {
        const a = [e[i], e[i + 1], e[i + 2]], b = [e[i + 3], e[i + 4], e[i + 5]], A = P(a), B = P(b), c = B[0] - A[0], d = B[1] - A[1], L = c * c + d * d, u = L ? Math.max(0, Math.min(1, ((x - A[0]) * c + (y - A[1]) * d) / L)) : 0, z = Math.hypot(A[0] + u * c - x, A[1] + u * d - y); if (z > 24) continue;
        hit(a, 1, '端點'); hit(b, 1, '端點'); const m = along(a, sub(b, a), .5); if (L > 1600) hit(m, 1.5, '中點');
        if (from) { const v = sub(b, a), l = dot(v, v), w = l ? dot(sub(from, a), v) / l : -1; if (w > 1e-6 && w < 1 - 1e-6) { const f = along(a, v, w); if (dist(f, from) * k > 3) hit(f, .4, '垂點'); } }
        if (SN.線上 && z < od) { const f = along(a, sub(b, a), u); if (P(f)[2] >= hz && kept(f)) { od = z; on = { p: f, s: '線上' }; } }
      }
    }
    if (from && h?.flat) { const f = along(from, h.n, dot(sub(h.p, from), h.n)), b = h.part.bb, e = rad * 1e-5; if (dist(f, from) * k > 3 && f.every((v, i) => v > b[i] - e && v < b[i + 3] + e)) hit(f, .6, '垂面'); }
    return best || on || (h ? { p: h.p, s: '面上' } : null);
  }
  function mark(p, top) { if (hi) { scene.remove(hi); hi.geometry.dispose(); hi = null; } sel = p; if (p?.pos.length) { const G = new T.BufferGeometry(); G.setAttribute('position', new T.BufferAttribute(p.pos.slice(), 3)); G.setAttribute('normal', new T.BufferAttribute(p.nor.slice(), 3)); hi = new T.Mesh(G, new T.MeshLambertMaterial({ color: 0x3b82f6, emissive: 0x1d3f8a, side: T.DoubleSide, transparent: true, opacity: top ? .6 : .85, depthTest: !top })); if (top) hi.renderOrder = 9; hi.frustumCulled = false; scene.add(hi); } draw(); }

  /* 手勢 */
  const ptr = new Map(); let moved = false, multi = false, t0 = null, aimOn = false, last = 0;
  const at = e => { const r = ov.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }, off = () => hk.snap().上方 ? 64 : 0; let OFF = 64;
  const aim = p => { aimOn = true; fp = p; if (!q) q = requestAnimationFrame(() => { q = 0; if (!fp) return; pv = snap(fp.x, fp.y - OFF); hk.live(res(pv ? [...(mp.length > 1 ? [] : mp), pv] : mp)); over(); }); };
  const stop = () => { clearTimeout(hold); cancelAnimationFrame(q); q = 0; pv = fp = null; aimOn = false; over(); };
  const res = l => l.length < 2 ? { n: l.length } : { n: 2, d: dist(l[0].p, l[1].p), v: sub(l[1].p, l[0].p) };
  const pan = (dx, dy) => { t = along(along(t, X, -dx / k), U, dy / k); };
  const zoom = (x, y, f) => { const lo = Math.min(W, H) / rad / 40; f = Math.min(Math.max(f, lo / k), lo * 1e6 / k); const a = (x - W / 2) / k, b = (H / 2 - y) / k; k *= f; t = along(along(t, X, a - (x - W / 2) / k), U, b - (H / 2 - y) / k); };
  ov.addEventListener('pointerdown', e => { hk.down(); ov.setPointerCapture(e.pointerId); const p = at(e); ptr.set(e.pointerId, p); if (ptr.size > 1) { multi = true; return stop(); } moved = multi = false; t0 = p; OFF = e.pointerType === 'mouse' ? 0 : off(); aimOn = false; axes(); if (meas && S && [0, OFF].some(o => ray(p.x, p.y - o) || snap(p.x, p.y - o))) { aimOn = 'wait'; hold = setTimeout(() => ptr.size === 1 && !multi && aim(ptr.values().next().value), 180); } });
  ov.addEventListener('pointermove', e => {
    const o = ptr.get(e.pointerId); if (!o) return; const p = at(e), far = Math.hypot(p.x - t0.x, p.y - t0.y) > 7; axes();
    if (ptr.size === 1) { if (multi && meas) { ptr.set(e.pointerId, p); return; } if (aimOn) { ptr.set(e.pointerId, p); if (aimOn === true || far) { clearTimeout(hold); aim(p); } return; } if (!moved && !far) return; moved = true; if (e.shiftKey || e.buttons & 6) pan(p.x - o.x, p.y - o.y); else { yaw -= (p.x - o.x) * .008; pit = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pit + (p.y - o.y) * .008)); } }
    else if (ptr.size === 2) { let z; for (const [i, v] of ptr) if (i !== e.pointerId) z = v; const a = Math.hypot(o.x - z.x, o.y - z.y) || 1, b = Math.hypot(p.x - z.x, p.y - z.y) || 1, mx = (p.x + z.x) / 2, my = (p.y + z.y) / 2; pan(mx - (o.x + z.x) / 2, my - (o.y + z.y) / 2); zoom(mx, my, b / a); }
    ptr.set(e.pointerId, p); draw();
  });
  const up = e => {
    if (!ptr.delete(e.pointerId)) return; const p = at(e), bad = e.type === 'pointercancel' || multi || !S; clearTimeout(hold); axes();
    if (aimOn) { const s = bad ? null : snap(p.x, aimOn === true ? p.y - OFF : p.y); stop(); if (s) { mp = mp.length > 1 ? [s] : [...mp, s]; hk.done(res(mp)); over(); } else hk.live(res(mp)); return; }
    if (ptr.size || moved || bad || meas) return; const n = performance.now(); if (n - last < 320) { last = 0; zoom(p.x, p.y, 2.2); mark(null); hk.pick(null); return draw(); } last = n; const h = ray(p.x, p.y); mark(h?.part || null); hk.pick(h?.part || null);
  };
  ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', up);
  ov.addEventListener('wheel', e => { e.preventDefault(); axes(); const p = at(e); zoom(p.x, p.y, Math.exp(-e.deltaY * .0016)); draw(); }, { passive: false });
  ov.addEventListener('contextmenu', e => e.preventDefault());

  function fit(b = bb) { axes(); let a = [Infinity, Infinity, -Infinity, -Infinity]; t = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; for (let i = 0; i < 8; i++) { const d = sub([b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]], t), x = dot(d, X), y = dot(d, U); a = [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)]; } k = Math.min(W / (a[2] - a[0] || rad), H / (a[3] - a[1] || rad)) * .88; draw(); }
  function view(n) { [yaw, pit] = { 等角: [-Math.PI / 3, Math.PI / 6], 上: [-Math.PI / 2, Math.PI / 2], 前: [-Math.PI / 2, 0], 後: [Math.PI / 2, 0], 左: [Math.PI, 0], 右: [0, 0] }[n]; fit(); }
  function size(quiet) { const r = ov.getBoundingClientRect(); if (!r.width) return; const o = Math.min(W, H); W = r.width; H = r.height; dpr = Math.min(3, devicePixelRatio || 1); R.setPixelRatio(Math.min(2, dpr)); R.setSize(W, H, false); ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); if (o > 1) k *= Math.min(W, H) / o; if (on && S && quiet !== true) { cancelAnimationFrame(pend); pend = 0; render(); } }
  new ResizeObserver(size).observe(ov);
  return {
    load(s) { size(true); on = true; load(s); }, show(v) { on = v; if (v) { size(true); draw(); } }, fit: () => fit(), view, look, setHidden(h) { hid = h; if (sel && hid.has(sel.l)) mark(null); look(); },
    mode(m) { if (m) { mode = m; look(); } return mode; }, measure(v) { meas = v; mp = []; stop(); mark(null); }, undo() { mp = mp.slice(0, -1); over(); hk.live(res(mp)); }, clear() { mp = []; over(); hk.live(res(mp)); }, unpick() { mark(null); },
    section(o) { if (o === undefined) return sec; if (o === null) sec = null; else { const a = o.a ?? sec?.a ?? 2, f = o.f ?? sec?.f ?? .5; sec = { a, f, s: o.s ?? sec?.s ?? 1, v: bb[a] + (bb[a + 3] - bb[a]) * f }; } look(); return sec; },
    level: () => sec ? sec.v + (S.org?.[sec.a] || 0) : 0,
    hide(p) { p.hide = true; p.bak = [p.pos.slice(), p.edg.slice()]; p.pos.fill(NaN); p.edg.fill(NaN); touch(p.o); mark(null); }, unhide() { let n = 0; for (const p of S.parts) if (p.hide) { p.pos.set(p.bak[0]); p.edg.set(p.bak[1]); p.hide = false; p.bak = null; touch(p.o); n++; } draw(); return n; }, hiddenCount: () => S ? S.parts.filter(p => p.hide).length : 0,
    focus(p) { mark(p, true); fit(p.bb); k *= .5; draw(); }, shot() { render(); const c = document.createElement('canvas'); c.width = ov.width; c.height = ov.height; const x = c.getContext('2d'); x.drawImage(gl, 0, 0, c.width, c.height); x.drawImage(ov, 0, 0); return c; },
    _p: (x, y, z) => { axes(); return P([x - S.org[0], y - S.org[1], z - S.org[2]]); }
  };
  function touch(o) { if (o.m) o.m.geometry.attributes.position.needsUpdate = true; if (o.e) o.e.geometry.attributes.position.needsUpdate = true; }
}

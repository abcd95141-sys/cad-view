// AutoCAD 3D 實體（ACIS SAT/SAB）→ 三角網格。支援平面、圓柱、圓錐、球、圓環、NURBS 曲面。
import earcut from './earcut.js';
const V = { sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add: (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len: a => Math.hypot(a[0], a[1], a[2]), mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s] };
V.norm = a => { const l = V.len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
V.dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const TAU = Math.PI * 2, STEP = Math.PI / 24;

/* ---------- 讀檔：每筆記錄 {n:名稱, t:[{k,v}]}；k = p 指標、n 數字、s 字串、b 布林、{ } 子型別 ---------- */
function readSab(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), td = new TextDecoder('latin1'); let i = 15;
  const sig = td.decode(u8.subarray(0, 15)); if (!/^(ACIS|ASM) BinaryFile/.test(sig)) throw Error('不是 SAB');
  const i32 = () => { const v = dv.getInt32(i, true); i += 4; return v; }, f64 = () => { const v = dv.getFloat64(i, true); i += 8; return v; }, str = n => { const s = td.decode(u8.subarray(i, i + n)); i += n; return s; };
  const ver = i32(); i += 12; for (let q = 0; q < 3; q++) { i++; str(u8[i++]); } for (let q = 0; q < 3; q++) { i++; f64(); }
  const recs = []; let t = [], nm = [], name = null;
  while (i < u8.length) {
    const g = u8[i++];
    if (g === 4 || g === 21) t.push({ k: 'n', v: i32(), i: 1 }); else if (g === 6 || g === 23) t.push({ k: 'n', v: f64() });
    else if (g === 7) t.push({ k: 's', v: str(u8[i++]) }); else if (g === 8) { const n = dv.getUint16(i, true); i += 2; t.push({ k: 's', v: str(n) }); } else if (g === 9 || g === 18) t.push({ k: 's', v: str(i32()) });
    else if (g === 12) t.push({ k: 'p', v: i32() }); else if (g === 10 || g === 11) t.push({ k: 'b', v: g === 10 });
    else if (g === 14) nm.push(str(u8[i++])); else if (g === 13) { nm.push(str(u8[i++])); const s = nm.join('-'); nm = []; if (name === null) name = s; else t.push({ k: 's', v: s }); }
    else if (g === 19 || g === 20) for (let q = 0; q < 3; q++) t.push({ k: 'n', v: f64() }); else if (g === 22) for (let q = 0; q < 2; q++) t.push({ k: 'n', v: f64() });
    else if (g === 15) t.push({ k: '{' }); else if (g === 16) t.push({ k: '}' });
    else if (g === 17) { recs.push({ n: name, t }); t = []; name = null; } else throw Error('SAB 標記 ' + g);
    if (name && /^End-of/.test(name)) break;
  }
  return { ver, recs };
}
function readSat(txt) {
  const L = txt.split('\n'), ver = parseInt(L[0], 10), body = L.slice(3).join(' '), recs = [];
  // 帶長度的字串（@n xxx）可能含空白，逐字掃描
  let i = 0, t = [], name = null; const N = body.length;
  while (i < N) {
    while (i < N && body.charCodeAt(i) <= 32) i++; if (i >= N) break;
    let j = i; while (j < N && body.charCodeAt(j) > 32) j++; const w = body.slice(i, j); i = j;
    if (w === '#') { recs.push({ n: name, t }); t = []; name = null; continue; }
    if (name === null) { if (/^-\d+$/.test(w)) continue; name = w; if (/^End-of/.test(w)) break; continue; }
    if (w[0] === '@' && /^@\d+$/.test(w)) { const n = +w.slice(1); t.push({ k: 's', v: body.slice(i + 1, i + 1 + n) }); i += 1 + n; continue; }
    if (w[0] === '$') { t.push({ k: 'p', v: parseInt(w.slice(1), 10) }); continue; }
    if (w === '{' || w === '}') { t.push({ k: w }); continue; }
    const v = Number(w); if (!isNaN(v)) { t.push({ k: 'n', v, i: /^-?\d+$/.test(w) ? 1 : 0 }); continue; }
    if (w === 'F' || w === 'reversed' || w === 'reverse_v' || w === 'double' || w === 'in') t.push({ k: 'b', v: true }); else if (w === 'I' || w === 'forward' || w === 'forward_v' || w === 'single' || w === 'out') t.push({ k: 'b', v: false }); else t.push({ k: 's', v: w });
  }
  return { ver, recs };
}

/* ---------- NURBS ---------- */
function span(kn, deg, n, u) { let k = deg; while (k < n - 1 && u >= kn[k + 1]) k++; return k; }
function basis(kn, deg, k, u) { const N = [1], l = [], r = []; for (let j = 1; j <= deg; j++) { l[j] = u - kn[k + 1 - j]; r[j] = kn[k + j] - u; let s = 0; for (let q = 0; q < j; q++) { const d = r[q + 1] + l[j - q], t = d ? N[q] / d : 0; N[q] = s + r[q + 1] * t; s = l[j - q] * t; } N[j] = s; } return N; }
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
function knots(t, i, n, deg) { const kn = []; for (let q = 0; q < n; q++) { const v = t[i++].v, m = t[i++].v + (q === 0 || q === n - 1 ? 1 : 0); for (let z = 0; z < m; z++) kn.push(v); } return [kn, i]; }
function bs3curve(t, i) { // t[i] = nubs / nurbs
  const rat = t[i].v === 'nurbs', deg = t[i + 1].v; let j = i + 2; while (t[j].k !== 'n') j++; if (t[j].i && t[j + 1].k === 'n' && t[j + 1].i && t[j - 1] === t[i + 1]) j++; // 二進位檔的開閉旗標是整數
  const nk = t[j++].v; let kn; [kn, j] = knots(t, j, nk, deg); const n = kn.length - deg - 1, P = [];
  for (let q = 0; q < n; q++) { const w = rat ? t[j + 3].v : 1; P.push([t[j].v * w, t[j + 1].v * w, t[j + 2].v * w, w]); j += rat ? 4 : 3; }
  if (P.some(p => p.some(x => !isFinite(x)))) throw Error('曲線資料不完整');
  const a = kn[deg], b = kn[n];
  return { a, b, n, at: u => { u = clamp(u, a, b); const k = span(kn, deg, n, u), N = basis(kn, deg, k, u), o = [0, 0, 0, 0]; for (let q = 0; q <= deg; q++) for (let z = 0; z < 4; z++) o[z] += N[q] * P[k - deg + q][z]; return [o[0] / o[3], o[1] / o[3], o[2] / o[3]]; } };
}
function bs3surf(t, i) {
  const rat = t[i].v === 'nurbs', du = t[i + 1].v, dv = t[i + 2].v; let j = i + 3; for (let q = 0; q < (rat ? 5 : 4) && !(t[j].k === 'n' && !t[j].i); q++) { if (rat && q === 0 && /^(both|u|v|none|not)/.test(t[j].v)) { j++; continue; } if (q === (rat ? 5 : 4)) break; j++; }
  const nu = t[j++].v, nv = t[j++].v; let U, K; [U, j] = knots(t, j, nu, du); [K, j] = knots(t, j, nv, dv);
  const n = U.length - du - 1, m = K.length - dv - 1, P = []; if (!(n > du && m > dv && n * m < 1e6)) throw Error('曲面資料不支援');
  for (let q = 0; q < n * m; q++) { const w = rat ? t[j + 3].v : 1; P.push([t[j].v * w, t[j + 1].v * w, t[j + 2].v * w, w]); j += rat ? 4 : 3; }
  if (P.some(p => p.some(x => !isFinite(x)))) throw Error('曲面資料不完整');
  const r = [U[du], U[n], K[dv], K[m]];
  return { r, n, m, at: (u, v) => { u = clamp(u, r[0], r[1]); v = clamp(v, r[2], r[3]); const a = span(U, du, n, u), b = span(K, dv, m, v), A = basis(U, du, a, u), B = basis(K, dv, b, v), o = [0, 0, 0, 0]; for (let y = 0; y <= dv; y++) for (let x = 0; x <= du; x++) { const w = A[x] * B[y], p = P[(b - dv + y) * n + a - du + x]; for (let z = 0; z < 4; z++) o[z] += w * p[z]; } return [o[0] / o[3], o[1] / o[3], o[2] / o[3]]; } };
}

/* ---------- 主體 ---------- */
export function tessellate(data) {
  const { ver, recs } = typeof data === 'string' ? readSat(data) : readSab(data), cut = r => ver < 700 ? 1 : r.t[2]?.k === 'p' ? 3 : 2; // 共通欄位：屬性、（編號、樣式）
  const T = r => r.t.slice(cut(r)), R = p => p >= 0 ? recs[p] : null, ptrs = r => T(r).filter(x => x.k === 'p').map(x => x.v), is = (r, n) => r && (r.n === n || r.n.endsWith('-' + n));
  // 子型別表（給 ref n 用）
  const subs = []; for (const r of recs) r.t.forEach((x, i) => { if (x.k === '{' && !(r.t[i + 1]?.v === 'ref')) subs.push([r.t, i + 1]); });
  const findBs = (t, i, end) => { for (; i < end; i++) if (t[i].k === 's' && (t[i].v === 'nubs' || t[i].v === 'nurbs')) return [t, i]; return null; };
  const bsOf = r => { let t = r.t, i = t.findIndex(x => x.k === '{'), g = 0; while (i >= 0 && t[i + 1]?.v === 'ref' && g++ < 9) { const s = subs[t[i + 2].v]; if (!s) return null; t = s[0]; i = s[1] - 1; } return i < 0 ? null : findBs(t, i, t.length); };
  const point = p => { const v = R(p); if (!v) return null; const q = R(ptrs(v).find(x => is(R(x), 'point'))); return q ? T(q).filter(x => x.k === 'n').slice(0, 3).map(x => x.v) : null; };

  const ec = new Map(); let bad = 0;
  function edgePts(p) { // 邊 → 折線（起點到終點）
    if (ec.has(p)) return ec.get(p); const r = R(p), q = ptrs(r), a = point(q[0]), b = point(q[1]) || a, rev = !!T(r).find(x => x.k === 'b')?.v, cr = R(q.find((x, i) => i > 1 && R(x)?.n.endsWith('curve'))); let o;
    const same = a && b && V.dist(a, b) < 1e-7 * (1 + V.len(a)); let real = true;
    try {
      if (!cr) { o = [a]; real = false; }
      else if (cr.n.startsWith('straight')) o = [a, b];
      else if (cr.n.startsWith('ellipse')) {
        const n = T(cr).filter(x => x.k === 'n').map(x => x.v), c = n.slice(0, 3), ax = n.slice(3, 6), M = n.slice(6, 9), m = V.mul(V.cross(V.norm(ax), M), n[9]), mm = V.dot(M, M), nn = V.dot(m, m);
        const par = P => { const d = V.sub(P, c); return Math.atan2(V.dot(d, m) / nn, V.dot(d, M) / mm); };
        let t0 = par(a), t1 = same ? t0 : par(b); if (rev) { while (t1 >= t0 - 1e-9) t1 -= TAU; } else while (t1 <= t0 + 1e-9) t1 += TAU;
        const k = Math.max(2, Math.ceil(Math.abs(t1 - t0) / STEP)); o = []; for (let i = 0; i <= k; i++) { const t = t0 + (t1 - t0) * i / k; o.push(V.add(V.add(c, M, Math.cos(t)), m, Math.sin(t))); } o[0] = a; o[k] = b;
      } else {
        const f = bsOf(cr); if (!f) throw 0; const c = bs3curve(...f), K = clamp(c.n * 8, 32, 600), s = []; for (let i = 0; i <= K; i++) s.push(c.at(c.a + (c.b - c.a) * i / K));
        const own = !!T(cr).find(x => x.k === 'b')?.v; if (own !== rev) s.reverse();
        if (same) o = s; else { const near = P => { let z = 0, d = Infinity; s.forEach((x, i) => { const e = V.dist(x, P); if (e < d) { d = e; z = i; } }); return z; }; let i = near(a), j = near(b); const closed = V.dist(s[0], s[K]) < 1e-6 * (1 + V.len(a)); o = i < j ? s.slice(i, j + 1) : closed ? [...s.slice(i), ...s.slice(1, j + 1)] : s.slice(j, i + 1).reverse(); }
        const every = Math.max(1, Math.floor(o.length / 120)); o = o.filter((_, i) => i % every === 0 || i === o.length - 1); o[0] = a; o[o.length - 1] = b;
      }
    } catch { o = [a, b]; bad++; }
    o = { p: o.filter(Boolean), real }; ec.set(p, o); return o;
  }

  function surface(r) { // {inv, at, nor, pu, pv, su, sv}
    const t = T(r), n = t.filter(x => x.k === 'n').map(x => x.v);
    if (r.n.startsWith('plane')) { const N = V.norm(n.slice(3, 6)); let U = n.slice(6, 9); if (V.len(U) < 1e-9) U = V.cross(N, Math.abs(N[2]) < .9 ? [0, 0, 1] : [1, 0, 0]); U = V.norm(U); const O = n.slice(0, 3), W = V.cross(N, U); return { flat: 1, inv: p => { const d = V.sub(p, O); return [V.dot(d, U), V.dot(d, W)]; }, nor: () => N }; }
    if (r.n.startsWith('cone')) {
      const C = n.slice(0, 3), A = V.norm(n.slice(3, 6)), M = n.slice(6, 9), R0 = V.len(M), ra = n[9]; let i = t.findIndex((x, q) => x.k === 'b'), z = i; for (let q = 0; q < 2 && t[z]?.k === 'b'; q++) z += t[z].v && t[z + 1].k === 'n' && q < 2 && t[z].v ? 2 : 1;
      const s = t[z].v, c = t[z + 1].v, tan = s / c, m = V.mul(V.cross(A, M), ra), mm = V.dot(M, M), nn = V.dot(m, m), sg = c < 0 ? -1 : 1, apex = Math.abs(tan) > 1e-9 ? -R0 / tan : null;
      return { pu: TAU, su: STEP, apex, inv: p => { const d = V.sub(p, C), h = V.dot(d, A), x = V.dot(d, M) / mm, y = V.dot(d, m) / nn; return [Math.atan2(y, x), h]; }, at: (u, h) => { const f = 1 + h * tan / R0; return V.add(V.add(V.add(C, A, h), M, f * Math.cos(u)), m, f * Math.sin(u)); }, nor: (u) => { const d = V.add(V.mul(M, Math.cos(u) * nn / R0), m, Math.sin(u) * mm / R0), q = V.norm(d); return V.mul(V.norm(V.add(V.mul(q, Math.abs(c)), A, -s * sg)), sg); } };
    }
    if (r.n.startsWith('sphere')) { const C = n.slice(0, 3), Q = n[3], sg = Q < 0 ? -1 : 1, Ra = Math.abs(Q), U = V.norm(n.slice(4, 7)), P = V.norm(n.slice(7, 10)), W = V.cross(P, U), f = (u, v) => V.add(V.add(V.mul(U, Math.cos(v) * Math.cos(u)), W, Math.cos(v) * Math.sin(u)), P, Math.sin(v)); return { pu: TAU, su: STEP * 1.5, sv: STEP * 1.5, box: [-Math.PI, Math.PI, -Math.PI / 2, Math.PI / 2], pole: Math.PI / 2, inv: p => { const d = V.mul(V.sub(p, C), 1 / Ra), z = clamp(V.dot(d, P), -1, 1); return [Math.atan2(V.dot(d, W), V.dot(d, U)), Math.asin(z)]; }, at: (u, v) => V.add(C, f(u, v), Ra), nor: (u, v) => V.mul(f(u, v), sg) }; }
    if (r.n.startsWith('torus')) { const C = n.slice(0, 3), A = V.norm(n.slice(3, 6)), Rj = n[6], q = n[7], sg = q < 0 ? -1 : 1, ri = Math.abs(q), U = V.norm(n.slice(8, 11)), W = V.cross(A, U), rad = u => V.add(V.mul(U, Math.cos(u)), W, Math.sin(u)); return { pu: TAU, pv: TAU, su: STEP, sv: STEP * 2, box: [-Math.PI, Math.PI, -Math.PI, Math.PI], inv: p => { const d = V.sub(p, C), h = V.dot(d, A), x = V.dot(d, U), y = V.dot(d, W); return [Math.atan2(y, x), Math.atan2(h, Math.hypot(x, y) - Rj)]; }, at: (u, v) => V.add(V.add(C, rad(u), Rj + ri * Math.cos(v)), A, ri * Math.sin(v)), nor: (u, v) => V.mul(V.add(V.mul(rad(u), Math.cos(v)), A, Math.sin(v)), sg) }; }
    const f = bsOf(r); if (!f) return null; const s = bs3surf(...f), [a, b, c, d] = s.r, GU = clamp(s.n * 4, 12, 60), GV = clamp(s.m * 4, 12, 60), g = []; for (let j = 0; j <= GV; j++) for (let i = 0; i <= GU; i++) g.push(s.at(a + (b - a) * i / GU, c + (d - c) * j / GV));
    const own = !!t.find(x => x.k === 'b')?.v, eu = (b - a) * 1e-4, ev = (d - c) * 1e-4, D = (u, v) => { const u0 = Math.min(u, b - eu), v0 = Math.min(v, d - ev), p = s.at(u0, v0); return [V.mul(V.sub(s.at(u0 + eu, v0), p), 1 / eu), V.mul(V.sub(s.at(u0, v0 + ev), p), 1 / ev)]; };
    const cu = Array.from({ length: 5 }, (_, i) => V.dist(s.at(a, c + (d - c) * i / 4), s.at(b, c + (d - c) * i / 4))).every(x => x < 1e-6), cv = Array.from({ length: 5 }, (_, i) => V.dist(s.at(a + (b - a) * i / 4, c), s.at(a + (b - a) * i / 4, d))).every(x => x < 1e-6);
    return { pu: cu ? b - a : 0, pv: cv ? d - c : 0, su: (b - a) / GU * 2, sv: (d - c) / GV * 2, box: [a, b, c, d], inv: p => { let z = 0, q = Infinity; g.forEach((x, i) => { const e = V.dist(x, p); if (e < q) { q = e; z = i; } }); let u = a + (b - a) * (z % (GU + 1)) / GU, v = c + (d - c) * Math.floor(z / (GU + 1)) / GV; for (let k = 0; k < 12; k++) { const e = V.sub(p, s.at(u, v)), [Su, Sv] = D(u, v), A = V.dot(Su, Su), B = V.dot(Su, Sv), E = V.dot(Sv, Sv), x = V.dot(e, Su), y = V.dot(e, Sv), det = A * E - B * B; if (Math.abs(det) < 1e-20) break; const U = clamp(u + (x * E - y * B) / det, a, b), Q = clamp(v + (y * A - x * B) / det, c, d); if (Math.abs(U - u) + Math.abs(Q - v) < 1e-12) break; u = U; v = Q; } return [u, v]; }, at: s.at, nor: (u, v) => { const [x, y] = D(u, v), n = V.norm(V.cross(x, y)); return own ? V.mul(n, -1) : n; } };
  }

  const pos = [], nor = [], edges = []; let vol = 0, area = 0, faces = 0;
  const xf = (() => { const b = recs.find(r => r.n === 'body'), t = b && R(ptrs(b).find(x => R(x)?.n === 'transform')); if (!t) return null; let n = T(t).filter(x => x.k === 'n').map(x => x.v); if (n.length < 12) n = (T(t).find(x => x.k === 's')?.v || '').trim().split(/\s+/).map(Number); return n.length >= 12 && n.slice(0, 12).every(isFinite) ? [...n.slice(0, 12), n[12] || 1] : null; })();
  const X = p => { if (!xf) return p; const s = xf[12]; return [0, 1, 2].map(i => s * (p[0] * xf[i] + p[1] * xf[3 + i] + p[2] * xf[6 + i]) + xf[9 + i]); }, XN = p => xf ? V.norm([0, 1, 2].map(i => p[0] * xf[i] + p[1] * xf[3 + i] + p[2] * xf[6 + i])) : p;
  let O = null;
  const tri = (a, b, c, na, nb, nc) => { // 轉座標、統一朝外
    a = X(a); b = X(b); c = X(c); na = XN(na); nb = XN(nb); nc = XN(nc); let n = V.cross(V.sub(b, a), V.sub(c, a)); if (V.dot(n, V.add(V.add(na, nb), nc)) < 0) { [b, c] = [c, b]; [nb, nc] = [nc, nb]; n = V.mul(n, -1); }
    const l = V.len(n); if (!(l > 0)) return; O ||= a; area += l / 2; vol += V.dot(V.sub(a, O), n) / 6; pos.push(...a, ...b, ...c); nor.push(...na, ...nb, ...nc);
  };

  function face(r) {
    const q = ptrs(r), sr = R(q.find(x => R(x)?.n.endsWith('surface'))), rev = !!T(r).find(x => x.k === 'b')?.v, loops = [];
    let lp = q.find(x => is(R(x), 'loop')), g = 0;
    while (lp >= 0 && lp !== undefined && g++ < 1e4) {
      const l = R(lp), lq = ptrs(l), first = lq.find(x => is(R(x), 'coedge')), P = []; let ce = first, h = 0;
      while (ce >= 0 && ce !== undefined && h++ < 1e5) { const c = R(ce), cq = ptrs(c), e = cq.find(x => is(R(x), 'edge')), E = e === undefined ? null : edgePts(e); if (E) { const s = !!T(c).find(x => x.k === 'b')?.v ? [...E.p].reverse() : E.p; s.forEach((p, i) => { if (!P.length || i > 0 || V.dist(P.at(-1), p) > 1e-9 * (1 + V.len(p))) P.push(p); }); } ce = cq[0]; if (ce === first) break; }
      if (P.length > 1 && V.dist(P[0], P.at(-1)) < 1e-9 * (1 + V.len(P[0]))) P.pop();
      if (P.length) loops.push(P); lp = lq.find(x => is(R(x), 'loop'));
      if (lp !== undefined && ptrs(l)[0] !== lp) lp = undefined;
    }
    const S = sr && surface(sr), fn = rev ? n => V.mul(n, -1) : n => n; faces++;
    if (!S) { bad++; return flatFallback(loops); }
    if (S.flat) return planar(loops, S.inv, fn(S.nor()));
    // 攤平到參數平面
    let polys = [], wind = [];
    for (const P of loops) {
      const c = P.map(p => S.inv(p)), sing = p => (S.apex != null && Math.abs(p[1] - S.apex) < 1e-6 * (1 + Math.abs(S.apex))) || (S.pole && Math.abs(Math.abs(p[1]) - S.pole) < 1e-6);
      for (let i = 1; i < c.length; i++) { if (S.pu) { if (sing(c[i])) c[i][0] = c[i - 1][0]; else if (!sing(c[i - 1]) || i > 1) c[i][0] += Math.round((c[i - 1][0] - c[i][0]) / S.pu) * S.pu; } if (S.pv) c[i][1] += Math.round((c[i - 1][1] - c[i][1]) / S.pv) * S.pv; }
      const z = c.at(-1), wu = S.pu && c.length > 2 ? Math.round((z[0] - c[0][0] + (c[0][0] - z[0] - Math.round((c[0][0] - z[0]) / S.pu) * S.pu)) / S.pu) : 0, wv = S.pv && c.length > 2 ? Math.round((z[1] - c[0][1] + (c[0][1] - z[1] - Math.round((c[0][1] - z[1]) / S.pv) * S.pv)) / S.pv) : 0;
      if (c.length === 1 || (c.length === 2 && sing(c[0]))) wind.push({ c, w: 0, pt: 1 }); else if (wu || wv) wind.push({ c, wu, wv }); else polys.push(c);
    }
    const W = wind.filter(w => !w.pt);
    if (!loops.length || (!W.length && !polys.length)) { if (!S.box) return; const [a, b, c, d] = S.box; polys = [[[a, c], [b, c], [b, d], [a, d]]]; }
    else if (W.length) { // 繞一整圈的邊界：切開接成一片
      const ax = W[0].wu ? 0 : 1, oy = 1 - ax, per = ax ? S.pv : S.pu, st = w => { let c = w.c.map(p => [...p]); if ((ax ? w.wv : w.wu) < 0) c.reverse(); let i = 0; c.forEach((p, k) => { const m = x => ((x % per) + per) % per; if (m(p[ax]) < m(c[i][ax])) i = k; }); c = [...c.slice(i), ...c.slice(0, i)]; const b = Math.floor(c[0][ax] / per) * per; c.forEach((p, k) => { p[ax] -= b; if (k) p[ax] += Math.round((c[k - 1][ax] - p[ax]) / per) * per; }); const e = [...c[0]]; e[ax] += per; c.push(e); return c; };
      const A = st(W[0]); let B;
      if (W[1]) { B = st(W[1]); if (S.pv && !ax || S.pu && ax) { const pr = ax ? S.pu : S.pv, dir = Math.sign(ax ? W[0].wv : W[0].wu) * (rev ? -1 : 1) * (ax ? -1 : 1), ma = A[0][oy]; let mb = B[0][oy]; const ns = Math.sign(V.dot(V.cross(V.sub(S.at(A[0][0] + 1e-4, A[0][1]), S.at(...A[0])), V.sub(S.at(A[0][0], A[0][1] + 1e-4), S.at(...A[0]))), S.nor(...A[0]))) || 1, want = dir * ns; let sh = 0; while ((mb + sh - ma) * want <= 1e-9) sh += pr * want; while ((mb + sh - ma) * want > pr) sh -= pr * want; B.forEach(p => { p[oy] += sh; }); } }
      else { let v = S.apex; if (v == null && S.pole) { const nn = S.nor(...A[0]), d = Math.sign(W[0].wu) * (rev ? -1 : 1) * (V.dot(V.cross(V.sub(S.at(A[0][0] + 1e-4, A[0][1]), S.at(...A[0])), V.sub(S.at(A[0][0], A[0][1] + 1e-4), S.at(...A[0]))), nn) < 0 ? -1 : 1); v = d > 0 ? S.pole : -S.pole; } if (v == null) { bad++; return flatFallback(loops); } B = [[A[0][0], v], [A.at(-1)[0], v]]; }
      if (B[0][ax] !== A[0][ax] && W[1]) { // 起點不同：把 B 對齊到 A 的範圍
        const s = A[0][ax], c = B.slice(0, -1).map(p => { const q = [...p]; while (q[ax] < s - 1e-9) q[ax] += per; while (q[ax] >= s + per - 1e-9) q[ax] -= per; return q; }).sort((p, q) => p[ax] - q[ax]), f = c[0], l = c.at(-1), t = (s + per - l[ax]) / ((f[ax] + per - l[ax]) || 1), y = l[oy] + (f[oy] - l[oy]) * t, e0 = [], e1 = []; e0[ax] = s; e0[oy] = y; e1[ax] = s + per; e1[oy] = y; B = [e0, ...c, e1]; }
      const lo = A[0][ax]; polys = polys.map(c => { const m = Math.min(...c.map(p => p[ax])), k = Math.ceil((lo - m) / per - 1e-9) * per; return c.map(p => { const q = [...p]; q[ax] += k; return q; }); });
      polys.unshift([...A, ...B.reverse()]);
    }
    // 外圈＝面積最大者；洞平移到外圈範圍
    const ar = c => { let s = 0; c.forEach((p, i) => { const q = c[(i + 1) % c.length]; s += p[0] * q[1] - q[0] * p[1]; }); return Math.abs(s); };
    polys.sort((a, b) => ar(b) - ar(a)); const o = polys[0], cx = o.reduce((s, p) => s + p[0], 0) / o.length, cy = o.reduce((s, p) => s + p[1], 0) / o.length;
    for (let i = 1; i < polys.length && !W.length; i++) { const c = polys[i], x = c.reduce((s, p) => s + p[0], 0) / c.length, y = c.reduce((s, p) => s + p[1], 0) / c.length, a = S.pu ? Math.round((cx - x) / S.pu) * S.pu : 0, b = S.pv ? Math.round((cy - y) / S.pv) * S.pv : 0; if (a || b) polys[i] = c.map(p => [p[0] + a, p[1] + b]); }
    const flat = [], holes = []; polys.forEach((c, i) => { if (i) holes.push(flat.length / 2); c.forEach(p => flat.push(p[0], p[1])); });
    const put = p => { for (let k = 1; k < p.length - 1; k++) { const q = [p[0], p[k], p[k + 1]]; tri(...q.map(z => S.at(...z)), ...q.map(z => fn(S.nor(...z)))); } }, grid = ps => { for (const [d, s] of [[0, S.su], [1, S.sv]]) if (s) ps = ps.flatMap(p => slice(p, d, s)); return ps; };
    if (polys.length === 1) { for (const p of grid([o])) { const f = p.flat(), id = earcut(f); for (let i = 0; i < id.length; i += 3) put([p[id[i]], p[id[i + 1]], p[id[i + 2]]]); } return; }
    const id = earcut(flat, holes);
    for (let i = 0; i < id.length; i += 3) for (const p of grid([[0, 1, 2].map(k => [flat[2 * id[i + k]], flat[2 * id[i + k] + 1]])])) put(p);
  }
  function slice(p, d, s) { // 以等距格線切割凸多邊形
    const lo = Math.min(...p.map(q => q[d])), hi = Math.max(...p.map(q => q[d])), out = []; let r = p;
    for (let g = (Math.floor(lo / s + 1e-9) + 1) * s; g < hi - 1e-9 * s; g += s) { const a = [], b = []; r.forEach((q, i) => { const n = r[(i + 1) % r.length], x = q[d] - g, y = n[d] - g; (x <= 0 ? a : b).push(q); if (x === 0) b.push(q); if (x * y < 0) { const t = x / (x - y), m = [q[0] + (n[0] - q[0]) * t, q[1] + (n[1] - q[1]) * t]; m[d] = g; a.push(m); b.push(m); } }); if (a.length > 2) out.push(a); r = b; if (r.length < 3) break; }
    if (r.length > 2) out.push(r); return out;
  }
  function planar(loops, inv, N) {
    if (!loops.length) return; const c = loops.map(P => P.map(p => ({ p, q: inv(p) }))), ar = P => Math.abs(P.reduce((s, a, i) => { const b = P[(i + 1) % P.length]; return s + a.q[0] * b.q[1] - b.q[0] * a.q[1]; }, 0)); c.sort((a, b) => ar(b) - ar(a));
    const inside = (x, y, P) => { let r = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i].q, b = P[j].q; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) r = !r; } return r; };
    const gs = []; for (const P of c) { const m = P[0].q, n = P[1]?.q || m, h = gs.find(o => inside((m[0] + n[0]) / 2, (m[1] + n[1]) / 2, o[0]) || inside(m[0], m[1], o[0])); h ? h.push(P) : gs.push([P]); }
    for (const o of gs) { const f = [], h = [], pp = []; o.forEach((P, i) => { if (i) h.push(pp.length); P.forEach(a => { f.push(a.q[0], a.q[1]); pp.push(a.p); }); }); const id = earcut(f, h); for (let i = 0; i < id.length; i += 3) tri(pp[id[i]], pp[id[i + 1]], pp[id[i + 2]], N, N, N); }
  }
  function flatFallback(loops) { // 不支援的曲面：用邊界近似，只求看得到
    const P = loops.reduce((a, b) => b.length > (a?.length || 0) ? b : a, null); if (!P || P.length < 3) return; let N = [0, 0, 0]; P.forEach((p, i) => { N = V.add(N, V.cross(p, P[(i + 1) % P.length])); }); N = V.norm(N); const U = V.norm(V.cross(N, Math.abs(N[2]) < .9 ? [0, 0, 1] : [1, 0, 0])), W = V.cross(N, U); planar(loops, p => [V.dot(p, U), V.dot(p, W)], N);
  }
  for (const r of recs) if (r.n === 'face' || r.n?.endsWith('-face')) { try { face(r); } catch (e) { bad++; } }
  recs.forEach((r, i) => { if (r.n === 'edge' || r.n?.endsWith('-edge')) { const e = edgePts(i); if (e.real) for (let k = 1; k < e.p.length; k++) edges.push(...X(e.p[k - 1]), ...X(e.p[k])); } });
  return { pos, nor, edges, vol: Math.abs(vol), area, bad, faces };
}
export function unscramble(lines) { return lines.map(s => { let o = ''; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 94 && s[i + 1] === ' ') { o += String.fromCharCode(159 - 94); i++; } else o += c <= 32 ? s[i] : String.fromCharCode(159 - c); } return o; }).join('\n'); }

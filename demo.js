// 示範圖：用程式產生一份 DXF（4F 結構平面＋梁配筋詳圖）（示範）
export function demoDXF() {
  const o = [], p = (...a) => { for (let i = 0; i < a.length; i += 2) o.push(a[i], a[i + 1]); };
  const line = (l, a, b, c, d) => p(0, 'LINE', 8, l, 10, a, 20, b, 11, c, 21, d);
  const rect = (l, a, b, c, d) => p(0, 'LWPOLYLINE', 8, l, 90, 4, 70, 1, 10, a, 20, b, 10, c, 20, b, 10, c, 20, d, 10, a, 20, d);
  const text = (l, s, x, y, h = 28, r = 0) => p(0, 'TEXT', 8, l, 10, x, 20, y, 40, h, 1, s, 50, r, 72, 1, 11, x, 21, y, 73, 2);
  p(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1021', 9, '$INSUNITS', 70, 5, 0, 'ENDSEC');
  p(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER');
  for (const [n, c] of [['S-COLU', 7], ['S-BEAM', 7], ['S-TAGG', 4], ['A-WALL', 40], ['A-DOOR', 40], ['A-TAGG', 2], ['S-SLAB', 5], ['R-CONC', 7], ['R-BAR', 1], ['R-STIR', 3], ['R-TEXT', 4], ['R-DIM', 8], ['TITLE', 7], ['3D-柱', 9], ['3D-梁', 5], ['3D-版', 254]]) p(0, 'LAYER', 2, n, 70, 0, 62, c);
  p(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const X = [0, 720, 1380, 2100], Y = [0, 650, 1250, 1900];
  let k = 1, g = 1;
  Y.forEach((y, j) => X.forEach((x, i) => {
    p(0, 'SOLID', 8, 'S-COLU', 62, 8, 10, x - 45, 20, y - 45, 11, x + 45, 21, y - 45, 12, x - 45, 22, y + 45, 13, x + 45, 23, y + 45);
    rect('S-COLU', x - 45, y - 45, x + 45, y + 45); text('S-TAGG', 'C' + k++, x + 75, y + 72);
    if (i < 3) { line('S-BEAM', x + 45, y - 35, X[i + 1] - 45, y - 35); line('S-BEAM', x + 45, y + 35, X[i + 1] - 45, y + 35); text('S-TAGG', 'G' + g++, (x + X[i + 1]) / 2, y); }
  }));
  X.forEach((x, i) => Y.forEach((y, j) => { if (j < 3) { line('S-BEAM', x - 35, y + 45, x - 35, Y[j + 1] - 45); line('S-BEAM', x + 35, y + 45, x + 35, Y[j + 1] - 45); text('S-TAGG', 'G' + g++, x, (y + Y[j + 1]) / 2, 28, 90); } }));
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const cx = (X[i] + X[i + 1]) / 2, cy = (Y[j] + Y[j + 1]) / 2;
    p(0, 'CIRCLE', 8, 'S-SLAB', 10, cx - 150, 20, cy + 120, 40, 42); text('S-TAGG', 'S' + (1 + (i + j) % 3), cx - 150, cy + 120);
    line('A-WALL', cx, Y[j] + 35, cx, Y[j + 1] - 35); line('A-WALL', cx + 12, Y[j] + 35, cx + 12, Y[j + 1] - 35);
    p(0, 'ARC', 8, 'A-DOOR', 10, cx, 20, cy - 60, 40, 90, 50, 180, 51, 270); line('A-DOOR', cx, cy - 60, cx - 90, cy - 60); text('A-TAGG', 'D' + (1 + (i * j) % 4), cx - 60, cy - 100, 22);
    text('A-TAGG', 'W' + (1 + (i + 2 * j) % 5), cx + 150, Y[j] + 62, 22);
  }
  text('TITLE', '4F 結構平面圖', 1050, -190, 60);
  for (let n = 1; n <= 12; n++) {
    const w = [720, 660, 720][(n - 1) % 3], x = 2900 + ((n - 1) % 2) * 1250, y = 1800 - Math.floor((n - 1) / 2) * 330, a = x + 90, b = a + w - 90, H = n > 9 ? 80 : 90;
    for (const q of [x, b]) { line('R-CONC', q, y - 40, q, y + H + 40); line('R-CONC', q + 90, y - 40, q + 90, y + H + 40); }
    line('R-CONC', a, y, b, y); line('R-CONC', a, y + H, b, y + H);
    for (const q of [6, 12]) { line('R-BAR', x + 8, y + H - q, b + 82, y + H - q); line('R-BAR', x + 8, y + q, b + 82, y + q); }
    line('R-BAR', x + 8, y + H - 6, x + 8, y + H - 40); line('R-BAR', b + 82, y + H - 6, b + 82, y + H - 40);
    for (let s = a + 5; s < b; s += (s < a + 180 || s > b - 195) ? 10 : 15) line('R-STIR', s, y + 4, s, y + H - 4);
    text('R-TEXT', (4 + n % 3) + '-#8', a + 110, y + H + 22, 13); text('R-TEXT', (4 + n % 3) + '-#8', b - 110, y + H + 22, 13); text('R-TEXT', (3 + n % 2) + '-#8', (a + b) / 2, y - 18, 13);
    text('R-TEXT', '#4@10', a + 90, y + H / 2, 12); text('R-TEXT', '#4@15', (a + b) / 2, y + H / 2, 12); text('R-TEXT', '#4@10', b - 90, y + H / 2, 12);
    line('R-DIM', a, y + H + 62, b, y + H + 62); line('R-DIM', a, y + H + 54, a, y + H + 70); line('R-DIM', b, y + H + 54, b, y + H + 70); text('R-DIM', String(b - a), (a + b) / 2, y + H + 76, 13);
    text('R-TEXT', '4G' + n + ' (70x' + H + ')', (x + b + 90) / 2, y - 62, 18);
  }
  text('TITLE', '4F 梁配筋詳圖', 3900, -190, 60);
  // 3D 模型：4F 柱、梁、版（網格實體）
  const box = (l, a, b, c, d, e, f) => { p(0, 'MESH', 8, l, 71, 2, 72, 0, 91, 0, 92, 8); for (const z of [c, f]) for (const [x, y] of [[a, b], [d, b], [d, e], [a, e]]) p(10, x, 20, y, 30, z); p(93, 30); for (const q of [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) { p(90, 4); q.forEach(i => p(90, i)); } p(94, 0, 95, 0); };
  X.forEach((x, i) => Y.forEach((y, j) => { box('3D-柱', x - 45, y - 45, 0, x + 45, y + 45, 320); if (i < 3) box('3D-梁', x + 45, y - 35, 230, X[i + 1] - 45, y + 35, 320); if (j < 3) box('3D-梁', x - 35, y + 45, 230, x + 35, Y[j + 1] - 45, 320); }));
  box('3D-版', -45, -45, 320, 2145, 1945, 335);
  p(0, 'ENDSEC', 0, 'EOF', '', '');
  return o.join('\n');
}

// Rechenteil des Scanners: Entzerren, Schwarzweiß, PDF. Läuft im Browser und in Node (für den Test).
(function (root) {
  // Homographie: bildet Punkte des Ausgabe-Rechtecks auf das Viereck im Foto ab.
  function homography(from, to) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [u, v] = to[i];
      A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -x * v, -y * v]); b.push(v);
    }
    for (let c = 0; c < 8; c++) { // Gauß-Elimination mit Pivotsuche
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    return b.map((v, i) => v / A[i][i]);
  }

  // Ausgabegröße aus den Kantenlängen des Vierecks (tl, tr, br, bl).
  function outSize(q, maxSide) {
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let w = Math.max(d(q[0], q[1]), d(q[3], q[2])), h = Math.max(d(q[0], q[3]), d(q[1], q[2]));
    const s = Math.min(1, maxSide / Math.max(w, h));
    return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
  }

  // Schneidet das Viereck q aus src (RGBA) aus und zieht es gerade, bilinear abgetastet.
  function warp(src, q, W, H) {
    const h = homography([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], q);
    const out = new Uint8ClampedArray(W * H * 4), s = src.data, sw = src.width, sh = src.height;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = h[6] * x + h[7] * y + 1;
      let u = (h[0] * x + h[1] * y + h[2]) / z, v = (h[3] * x + h[4] * y + h[5]) / z;
      u = Math.min(Math.max(u, 0), sw - 1); v = Math.min(Math.max(v, 0), sh - 1);
      const x0 = u | 0, y0 = v | 0, x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1), fx = u - x0, fy = v - y0;
      const o = (y * W + x) * 4, a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, e = (y1 * sw + x1) * 4;
      for (let k = 0; k < 3; k++)
        out[o + k] = (s[a + k] * (1 - fx) + s[b + k] * fx) * (1 - fy) + (s[c + k] * (1 - fx) + s[e + k] * fx) * fy;
      out[o + 3] = 255;
    }
    return out;
  }

  // Schwarzweiß wie ein Scanner: Papierhelligkeit je Block schätzen (Schatten raus), dann Kontrast hoch.
  function blackWhite(px, W, H) {
    const B = 32, bw = Math.ceil(W / B), bh = Math.ceil(H / B), g = new Float32Array(W * H), bg = new Float32Array(bw * bh);
    for (let i = 0; i < W * H; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const hist = new Uint32Array(256); let n = 0;
      for (let y = by * B; y < Math.min(H, by * B + B); y++) for (let x = bx * B; x < Math.min(W, bx * B + B); x++) { hist[g[y * W + x] | 0]++; n++; }
      let acc = 0, v = 255; // 90-%-Wert = Papier
      for (; v > 0; v--) { acc += hist[v]; if (acc >= n * 0.1) break; }
      bg[by * bw + bx] = Math.max(v, 40);
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const fx = Math.min(Math.max(x / B - 0.5, 0), bw - 1), fy = Math.min(Math.max(y / B - 0.5, 0), bh - 1);
      const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(x0 + 1, bw - 1), y1 = Math.min(y0 + 1, bh - 1), ax = fx - x0, ay = fy - y0;
      const p = (bg[y0 * bw + x0] * (1 - ax) + bg[y0 * bw + x1] * ax) * (1 - ay) + (bg[y1 * bw + x0] * (1 - ax) + bg[y1 * bw + x1] * ax) * ay;
      const r = g[y * W + x] / p, val = Math.min(255, Math.max(0, (r - 0.55) / 0.4 * 255)), o = (y * W + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = val;
    }
    return px;
  }

  // Baut eine PDF aus JPEG-Seiten ({jpeg: Uint8Array, w, h}); Seitenbreite = A4-Breite.
  function buildPdf(pages) {
    const enc = new TextEncoder(), parts = [], offsets = [];
    let len = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offsets[n] = len; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`));
    pages.forEach((p, i) => {
      const n = 3 + i * 3, W = 595.28, H = +(W * p.h / p.w).toFixed(2), cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`));
      obj(n + 1, () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`); put(p.jpeg); put('\nendstream'); });
      obj(n + 2, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    });
    const count = 3 + pages.length * 3, xref = len;
    put(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let n = 1; n < count; n++) put(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
    put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(len); let o = 0;
    for (const b of parts) { out.set(b, o); o += b.length; }
    return out;
  }

  const api = { homography, outSize, warp, blackWhite, buildPdf };
  if (typeof module !== 'undefined') module.exports = api; else root.ScanMath = api;
})(this);

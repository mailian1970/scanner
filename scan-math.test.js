// Selbsttest: node scan-math.test.js
const assert = require('assert');
const M = require('./scan-math.js');

// Homographie trifft alle vier Ecken
const q = [[10, 20], [300, 5], [320, 400], [0, 380]], rect = [[0, 0], [99, 0], [99, 149], [0, 149]];
const h = M.homography(rect, q);
rect.forEach(([x, y], i) => {
  const z = h[6] * x + h[7] * y + 1;
  assert(Math.abs((h[0] * x + h[1] * y + h[2]) / z - q[i][0]) < 1e-6);
  assert(Math.abs((h[3] * x + h[4] * y + h[5]) / z - q[i][1]) < 1e-6);
});

// Entzerren mit dem ganzen Bild als Viereck gibt das Bild unverändert zurück
const W = 8, H = 6, data = new Uint8ClampedArray(W * H * 4).map((_, i) => (i * 37) % 256);
for (let i = 3; i < data.length; i += 4) data[i] = 255;
const out = M.warp({ data, width: W, height: H }, [[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], W, H);
assert.deepStrictEqual(Array.from(out), Array.from(data));

// Schwarzweiß: Papier wird weiß, Schrift schwarz, auch im Schatten
const S = 64, px = new Uint8ClampedArray(S * S * 4);
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const paper = x < 32 ? 220 : 120, v = (x % 16 === 0) ? paper * 0.2 : paper; // rechts Schatten
  px.fill(v, (y * S + x) * 4, (y * S + x) * 4 + 3); px[(y * S + x) * 4 + 3] = 255;
}
M.blackWhite(px, S, S);
assert.strictEqual(px[(5 * S + 5) * 4], 255); assert.strictEqual(px[(5 * S + 60) * 4], 255);
assert.strictEqual(px[(5 * S + 16) * 4], 0); assert.strictEqual(px[(5 * S + 48) * 4], 0);

// PDF: Kopf, Ende und Verweistabelle zeigen auf die richtigen Stellen
const pdf = M.buildPdf([{ jpeg: new Uint8Array([255, 216, 1, 2, 255, 217]), w: 100, h: 141 }, { jpeg: new Uint8Array([255, 216, 255, 217]), w: 200, h: 100 }]);
const txt = Buffer.from(pdf).toString('latin1');
assert(txt.startsWith('%PDF-1.4') && txt.trimEnd().endsWith('%%EOF'));
const xref = +txt.match(/startxref\n(\d+)/)[1];
assert(txt.startsWith('xref', xref));
const offs = [...txt.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map(m => +m[1]);
offs.forEach((o, i) => assert(txt.startsWith(`${i + 1} 0 obj`, o), `Objekt ${i + 1}`));
assert(/\/Count 2/.test(txt));
console.log('Alle Tests bestanden');

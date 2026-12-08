import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const output = new URL('../src-tauri/icons/', import.meta.url);
const source = await readFile(new URL('../src/assets/brand/dachs-terminal.png', import.meta.url));
await mkdir(output, { recursive: true });
async function png(size) {
  return sharp(source)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}
for (const [name, size] of [
  ['32x32.png', 32],
  ['128x128.png', 128],
  ['128x128@2x.png', 256],
])
  await writeFile(new URL(name, output), await png(size));
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(png));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
images.forEach((buffer, i) => {
  const p = 6 + i * 16;
  header[p] = sizes[i] % 256;
  header[p + 1] = sizes[i] % 256;
  header.writeUInt16LE(1, p + 4);
  header.writeUInt16LE(32, p + 6);
  header.writeUInt32LE(buffer.length, p + 8);
  header.writeUInt32LE(offset, p + 12);
  offset += buffer.length;
});
await writeFile(new URL('icon.ico', output), Buffer.concat([header, ...images]));
// Finder draws PNG data in the icp4/icp5/icp6 slots as noise, so the 16 and 32 pixel images use
// the ARGB slots and the larger ones the PNG slots, the same layout iconutil writes.
async function argb(size) {
  const raw = await sharp(source)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const pixels = size * size;
  const encoded = [Buffer.from('ARGB')];
  // Straight (not premultiplied) alpha, one plane per channel in A, R, G, B order.
  for (const channel of [3, 0, 1, 2]) {
    const plane = Buffer.alloc(pixels);
    for (let i = 0; i < pixels; i++) plane[i] = raw[i * 4 + channel];
    encoded.push(packBits(plane));
  }
  return Buffer.concat(encoded);
}
// The icns run-length code: 0x00-0x7f copies the next n+1 bytes, 0x80-0xff repeats the next byte
// n-0x80+3 times.
function packBits(plane) {
  const out = [];
  let i = 0;
  while (i < plane.length) {
    let run = 1;
    while (run < 130 && i + run < plane.length && plane[i + run] === plane[i]) run++;
    if (run >= 3) {
      out.push(0x80 + run - 3, plane[i]);
      i += run;
      continue;
    }
    const start = i;
    while (
      i < plane.length &&
      i - start < 128 &&
      !(plane[i] === plane[i + 1] && plane[i] === plane[i + 2])
    )
      i++;
    out.push(i - start - 1, ...plane.subarray(start, i));
  }
  return Buffer.from(out);
}
const chunks = await Promise.all(
  [
    ['ic04', 16, argb],
    ['ic05', 32, argb],
    ['ic11', 32, png],
    ['ic12', 64, png],
    ['ic07', 128, png],
    ['ic13', 256, png],
    ['ic08', 256, png],
    ['ic14', 512, png],
    ['ic09', 512, png],
    ['ic10', 1024, png],
  ].map(async ([type, size, encode]) => {
    const buffer = await encode(size);
    const head = Buffer.alloc(8);
    head.write(type);
    head.writeUInt32BE(buffer.length + 8, 4);
    return Buffer.concat([head, buffer]);
  }),
);
const icns = Buffer.alloc(8);
icns.write('icns');
icns.writeUInt32BE(8 + chunks.reduce((sum, c) => sum + c.length, 0), 4);
await writeFile(new URL('icon.icns', output), Buffer.concat([icns, ...chunks]));
console.log('Generated DachsTerm PNG / ICO / ICNS icons.');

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
// macOS shrinks an icon that does not follow its grid into a grey frame: an 824-point rounded
// square with a 185.4 corner radius, centred on a 1024 canvas. The artwork fills its canvas, so
// the macOS images fit it to that grid. Windows and the window icon keep the full artwork.
const grid = { canvas: 1024, shape: 824, radius: 185.4 };
const macMaster = await (async () => {
  const { data, info } = await sharp(source)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let [left, top, right, bottom] = [info.width, info.height, 0, 0];
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++)
      if (data[(y * info.width + x) * 4 + 3] > 128) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
  const inset = (grid.canvas - grid.shape) / 2;
  // The artwork reaches past the mask, so the grid's corners replace its own rounder ones.
  const bleed = 8;
  const art = await sharp(source)
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .resize(grid.shape + 2 * bleed, grid.shape + 2 * bleed)
    .png()
    .toBuffer();
  // The case colour at the artwork's left edge fills any corner the artwork leaves open.
  const at = ((top + bottom) >> 1) * info.width * 4 + (left + 4) * 4;
  const edge = `rgb(${data[at]},${data[at + 1]},${data[at + 2]})`;
  const square = (fill) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${grid.canvas}" height="${grid.canvas}">` +
        `<rect x="${inset}" y="${inset}" width="${grid.shape}" height="${grid.shape}" ` +
        `rx="${grid.radius}" fill="${fill}"/></svg>`,
    );
  return sharp({
    create: {
      width: grid.canvas,
      height: grid.canvas,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      { input: square(edge) },
      { input: art, left: inset - bleed, top: inset - bleed },
      { input: square('#fff'), blend: 'dest-in' },
    ])
    .png()
    .toBuffer();
})();
const macPng = (size) => sharp(macMaster).resize(size, size).png().toBuffer();
// Finder draws PNG data in the icp4/icp5/icp6 slots as noise, so the 16 and 32 pixel images use
// the ARGB slots and the larger ones the PNG slots, the same layout iconutil writes.
async function argb(size) {
  const raw = await sharp(macMaster).resize(size, size).ensureAlpha().raw().toBuffer();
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
    ['ic11', 32, macPng],
    ['ic12', 64, macPng],
    ['ic07', 128, macPng],
    ['ic13', 256, macPng],
    ['ic08', 256, macPng],
    ['ic14', 512, macPng],
    ['ic09', 512, macPng],
    ['ic10', 1024, macPng],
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

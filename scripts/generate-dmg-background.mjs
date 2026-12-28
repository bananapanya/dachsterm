// Draws the macOS DMG window background, laid out like DachsRun's. The icon positions here must match icon_locations in
// src-tauri/dmg/settings.py; Finder draws the two icons and their names on top.
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.error('DMG 배경은 macOS의 tiffutil로 1x·2x를 한 파일에 담으므로 macOS에서 생성합니다.');
  process.exit(1);
}

const width = 660;
const height = 400;
const output = fileURLToPath(new URL('../src-tauri/dmg/background.tiff', import.meta.url));

// The default cream theme (src/themes/presets/light.ts).
const color = { canvas: '#F1E7D3', ink: '#263447', action: '#315F83' };
const font = "-apple-system, 'SF Pro Text', 'Helvetica Neue', 'Apple SD Gothic Neo', sans-serif";

function svg() {
  const slot = (x) =>
    `<rect x="${x - 84}" y="123" width="168" height="183" rx="26" fill="#fff" opacity="0.72"/>`;
  const line = (text, y, size, weight, fill) =>
    `<text x="${width / 2}" y="${y}" text-anchor="middle" font-family="${font}" font-size="${size}"
    font-weight="${weight}" fill="${fill}">${text}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff"/>
      <stop offset="1" stop-color="${color.canvas}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  ${slot(160)}
  ${slot(500)}
  <path d="M 281 199 H 379 M 360 182 L 379 199 L 360 216" fill="none" stroke="${color.action}"
    stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  ${line('DachsTerm', 60, 30, 700, color.ink)}
  ${line('앱을 오른쪽 응용 프로그램 폴더로 드래그하세요.', 93, 15, 500, color.ink)}
  ${line('Drag DachsTerm into Applications', 354, 15, 500, color.action)}
</svg>`;
}

function render(scale) {
  return sharp(Buffer.from(svg()), { density: 72 * scale })
    .resize(width * scale, height * scale)
    .png()
    .toBuffer();
}

const dir = await mkdtemp(join(tmpdir(), 'dachsterm-dmg-'));
try {
  const one = join(dir, 'background.png');
  const two = join(dir, 'background@2x.png');
  await sharp(await render(1)).toFile(one);
  await sharp(await render(2))
    .withMetadata({ density: 144 })
    .toFile(two);
  execFileSync('/usr/bin/tiffutil', ['-cathidpicheck', one, two, '-out', output]);
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log(`Generated ${output}`);

// Draws the macOS DMG window background. The icon positions here must match icon_locations in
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
const app = { x: 170, y: 190 };
const applications = { x: 490, y: 190 };
const output = fileURLToPath(new URL('../src-tauri/dmg/background.tiff', import.meta.url));
const mascot = fileURLToPath(new URL('../src/assets/brand/dachs-resting.webp', import.meta.url));

// The default cream theme (src/themes/presets/light.ts).
const color = {
  paper: '#FFFCF5',
  canvas: '#F1E7D3',
  ink: '#263447',
  muted: '#4F5960',
  action: '#315F83',
  accent: '#D9AA42',
};
const font = "-apple-system, 'SF Pro Text', 'Helvetica Neue', 'Apple SD Gothic Neo', sans-serif";

function svg() {
  const from = app.x + 78;
  const to = applications.x - 78;
  const mid = (from + to) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${color.paper}"/>
      <stop offset="1" stop-color="${color.canvas}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <circle cx="${app.x}" cy="${app.y}" r="84" fill="${color.paper}" opacity="0.85"/>
  <circle cx="${applications.x}" cy="${applications.y}" r="84" fill="${color.paper}" opacity="0.85"/>
  <path d="M ${from} ${app.y} Q ${mid} ${app.y - 34} ${to - 6} ${app.y}" fill="none"
    stroke="${color.action}" stroke-width="3" stroke-linecap="round" stroke-dasharray="2 9"/>
  <path d="M ${to - 18} ${app.y - 11} L ${to - 2} ${app.y + 1} L ${to - 19} ${app.y + 10}" fill="none"
    stroke="${color.action}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${width / 2}" y="54" text-anchor="middle" font-family="${font}" font-size="22"
    font-weight="700" fill="${color.ink}">DachsTerm</text>
  <text x="${width / 2}" y="80" text-anchor="middle" font-family="${font}" font-size="13"
    fill="${color.muted}">Drag the app onto Applications to install</text>
  <text x="${width / 2}" y="${height - 46}" text-anchor="middle" font-family="${font}"
    font-size="12" fill="${color.muted}">앱을 Applications 폴더로 끌어 놓으면 설치됩니다</text>
  <rect x="${width / 2 - 18}" y="${height - 30}" width="36" height="3" rx="1.5" fill="${color.accent}"/>
</svg>`;
}

async function render(scale) {
  const mascotWidth = 104 * scale;
  const dog = await sharp(mascot).resize(mascotWidth).toBuffer();
  const { height: dogHeight } = await sharp(dog).metadata();
  return sharp(Buffer.from(svg()), { density: 72 * scale })
    .resize(width * scale, height * scale)
    .composite([
      { input: dog, left: (width - 112) * scale, top: height * scale - dogHeight - 8 * scale },
    ])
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

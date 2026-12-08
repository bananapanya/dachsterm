// A .mjs test because this one reads the disk and the project has no Node type definitions.
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

// Finder draws PNG data in the icp4/icp5/icp6 slots as noise, so the small sizes must use the
// ARGB slots. Pixel sizes per slot follow the icns format.
const slots = {
  ic04: { size: 16, format: 'ARGB' },
  ic05: { size: 32, format: 'ARGB' },
  ic11: { size: 32, format: 'PNG' },
  ic12: { size: 64, format: 'PNG' },
  ic07: { size: 128, format: 'PNG' },
  ic13: { size: 256, format: 'PNG' },
  ic08: { size: 256, format: 'PNG' },
  ic14: { size: 512, format: 'PNG' },
  ic09: { size: 512, format: 'PNG' },
  ic10: { size: 1024, format: 'PNG' },
};

function chunks(file) {
  const found = [];
  for (let offset = 8; offset < file.length;) {
    const length = file.readUInt32BE(offset + 4);
    found.push({
      type: file.toString('latin1', offset, offset + 4),
      body: file.subarray(offset + 8, offset + length),
    });
    offset += length;
  }
  return found;
}

// The icns run-length code: 0x00-0x7f copies the next n+1 bytes, 0x80-0xff repeats the next byte
// n-0x80+3 times.
function unpackedLength(body) {
  let length = 0;
  for (let i = 0; i < body.length;) {
    const control = body[i];
    if (control < 0x80) {
      length += control + 1;
      i += control + 2;
    } else {
      length += control - 0x80 + 3;
      i += 2;
    }
  }
  return length;
}

describe('macOS app icon', () => {
  const file = readFileSync(new URL('../../../src-tauri/icons/icon.icns', import.meta.url));
  const found = chunks(file);

  it('uses only the slots Finder draws correctly', () => {
    expect(file.toString('latin1', 0, 4)).toBe('icns');
    expect(file.readUInt32BE(4)).toBe(file.length);
    expect(found.map((chunk) => chunk.type).sort()).toEqual(Object.keys(slots).sort());
  });

  it('stores each image at the size its slot declares', () => {
    for (const { type, body } of found) {
      const { size, format } = slots[type];
      if (format === 'ARGB') {
        expect(body.toString('latin1', 0, 4), type).toBe('ARGB');
        expect(unpackedLength(body.subarray(4)), type).toBe(size * size * 4);
      } else {
        expect(body.subarray(1, 4).toString('latin1'), type).toBe('PNG');
        expect([body.readUInt32BE(16), body.readUInt32BE(20)], type).toEqual([size, size]);
      }
    }
  });

  // macOS puts an icon that fills its canvas in a grey frame. The grid's rounded square is 824
  // of 1024 points, starting 100 points in.
  it('leaves the margin of the macOS grid clear', async () => {
    const png = found.find((chunk) => chunk.type === 'ic10').body;
    const { data, info } = await sharp(png)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const alpha = (x, y) => data[(y * info.width + x) * 4 + 3];
    for (const [x, y] of [
      [90, 512],
      [512, 90],
      [933, 512],
      [512, 933],
      [130, 130],
    ])
      expect(alpha(x, y), `${x},${y}`).toBe(0);
    for (const [x, y] of [
      [110, 512],
      [512, 110],
      [913, 512],
      [512, 913],
      [512, 512],
    ])
      expect(alpha(x, y), `${x},${y}`).toBe(255);
  });
});

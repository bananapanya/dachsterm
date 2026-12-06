import { mkdtemp, rm } from 'node:fs/promises';
import { cpus, release, tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import '../tests/api-render/measure.js';

const visibleWindowRequested = process.argv.slice(2).includes('--visible');
const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-api-render-'));
let opened;
try {
  opened = await launchNativeApp({ directory, visible: visibleWindowRequested });
  await opened.page.waitForFunction(() => document.readyState === 'complete');
  const result = await opened.page.evaluate(globalThis.measureApiRendering);
  console.log(
    JSON.stringify(
      {
        platform: process.platform,
        osRelease: release(),
        arch: process.arch,
        cpu: cpus()[0]?.model,
        webview: opened.version,
        visibleWindowRequested,
        ...result,
      },
      null,
      2,
    ),
  );
} finally {
  try {
    await opened?.stop();
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

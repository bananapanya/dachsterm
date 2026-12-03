// The agent monitor (AM) in the built app, reading a made-up Claude Code folder on this PC: a
// session of a live process appears, follows its transcript as it grows, shows its subagent and the
// status line's usage, and leaves when the process ends. CLAUDE_CONFIG_DIR points the app at that
// folder, so the user's own sessions are not part of the run. Running WSL distributions are read
// as in normal use; the checks look only for the made-up session.
import { expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-am-'));
const claude = path.join(directory, 'claude');
const sessionId = randomUUID();
const project = path.join(claude, 'projects', 'E--Work-am-fixture');
const transcript = path.join(project, `${sessionId}.jsonl`);
/** A process that lives until the check ends it, standing in for a Claude Code process. */
const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

const write = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const assistant = (id, input, tool) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: iso(Date.now()),
    gitBranch: 'feat/am-fixture',
    message: {
      id,
      model: 'claude-opus-5-5',
      stop_reason: tool ? 'tool_use' : null,
      usage: {
        input_tokens: input,
        output_tokens: 300,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      content: tool
        ? [{ type: 'tool_use', id: `t-${id}`, name: 'Bash', input: { command: tool } }]
        : [],
    },
  })}\n`;

write(
  path.join(claude, 'sessions', `${holder.pid}.json`),
  JSON.stringify({
    pid: holder.pid,
    sessionId,
    cwd: 'E:\\Work\\am-fixture',
    startedAt: now,
    status: 'busy',
    version: '2.1.80',
  }),
);
write(path.join(claude, 'sessions', `${holder.pid}.0123abcd.key`), 'never read');
write(
  transcript,
  `${JSON.stringify({ type: 'user', timestamp: iso(now), message: { role: 'user', content: 'check the monitor' } })}\n` +
    assistant('m1', 40_000, 'npm run typecheck'),
);
write(
  path.join(project, sessionId, 'subagents', 'agent-a1.meta.json'),
  JSON.stringify({ agentType: 'Explore', description: 'find the poll command' }),
);
write(path.join(project, sessionId, 'subagents', 'agent-a1.jsonl'), assistant('s1', 20_000));
write(
  path.join(claude, 'agent-monitor', `${sessionId}.json`),
  JSON.stringify({
    session_id: sessionId,
    rate_limits: { five_hour: { used_percentage: 42, resets_at: Math.floor(now / 1000) + 3600 } },
    context_window: { context_window_size: 200_000 },
  }),
);

const app = await launchNativeApp({
  directory: path.join(directory, 'app'),
  env: { CLAUDE_CONFIG_DIR: claude },
});
const { page } = app;
const summary = page.locator('.agent-monitor .sr-only');
try {
  await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
  await page.getByRole('button', { name: 'Claude Code 세션' }).click();
  await expect(page.locator('.agent-monitor canvas')).toBeVisible();
  // 40,000 of a 200,000 window from the status line: 20%.
  await expect(summary).toContainText('am-fixture working 20%', { timeout: 15_000 });
  console.log('PASS the live session appears with its context share');

  appendFileSync(transcript, assistant('m2', 100_000, 'cargo test'));
  await expect(summary).toContainText('am-fixture working 50%', { timeout: 15_000 });
  console.log('PASS appended transcript records are read');

  if (process.env.DACHSTERM_AM_SHOT) await page.screenshot({ path: process.env.DACHSTERM_AM_SHOT });

  holder.kill();
  await expect(summary).not.toContainText('am-fixture', { timeout: 15_000 });
  console.log('PASS the session leaves when its process ends');
} finally {
  holder.kill();
  await app.stop();
  rmSync(directory, { recursive: true, force: true });
}

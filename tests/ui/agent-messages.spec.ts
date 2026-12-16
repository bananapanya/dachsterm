import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/agent-monitor';

type Drawn = { text: string; x: number; y: number };
type Recorder = { __drawn: Drawn[]; __dashes: number };

/** Records every text the canvas draws, where, and how often a dashed line is started. */
const record = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Recorder;
    w.__drawn = [];
    w.__dashes = 0;
    const proto = CanvasRenderingContext2D.prototype;
    const fill = proto.fillText;
    proto.fillText = function (text: string, x: number, y: number, max?: number) {
      const m = this.getTransform();
      const r = window.devicePixelRatio || 1;
      w.__drawn.push({
        text: String(text),
        x: Math.round((m.a * x + m.c * y + m.e) / r),
        y: Math.round((m.b * x + m.d * y + m.f) / r),
      });
      if (w.__drawn.length > 100_000) w.__drawn.splice(0, 50_000);
      return max === undefined ? fill.call(this, text, x, y) : fill.call(this, text, x, y, max);
    };
    const dash = proto.setLineDash;
    proto.setLineDash = function (segments: number[]) {
      if (segments.length) w.__dashes++;
      return dash.call(this, segments);
    };
  });

/**
 * Hands the screen a new sample, whose messages are new to it, and returns what it drew in the
 * next moment: each row's text with spaces left out, split into the play zone (the top), the left
 * part (table and detail) and the right part (log), and the dashed lines started.
 */
const drawAfterNewSample = (page: Page) =>
  page.evaluate(async () => {
    const w = window as unknown as Recorder & Window;
    // The screen has the sample when this returns, so no frame recorded below shows the old rows.
    w.__setSnapshot(w.__sampleSnapshot(Date.now()));
    w.__drawn = [];
    w.__dashes = 0;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const canvas = document.querySelector('canvas')!;
    const half = canvas.clientWidth / 2;
    const rows = (keep: (d: Drawn) => boolean) => {
      const byRow = new Map<number, Map<number, string>>();
      for (const d of w.__drawn.filter(keep)) {
        const row = byRow.get(d.y) ?? new Map<number, string>();
        row.set(d.x, d.text);
        byRow.set(d.y, row);
      }
      return [...byRow.values()].map((row) =>
        [...row.entries()]
          .sort(([a], [b]) => a - b)
          .map(([, text]) => text)
          .join('')
          .replace(/\s/g, ''),
      );
    };
    return {
      play: rows((d) => d.y < 175).join('\n'),
      left: rows((d) => d.y >= 175 && d.x < half).join('\n'),
      right: rows((d) => d.y >= 175 && d.x >= half).join('\n'),
      dashes: w.__dashes,
    };
  });

test('shows messages between agents in the log, the detail and, when wide, the play zone', async ({
  page,
}) => {
  await record(page);
  await page.setViewportSize({ width: 1400, height: 1200 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/tests/ui/fixtures/agent-monitor.html?theme=github-dark&messages');
  const summary = page.locator('.sr-only');
  // Both sessions list the message between them: it is told once.
  await expect(summary).toContainText('dachsterm → dachsterm-2: Merge done, all checks green');
  await expect(summary).toContainText('dachsterm-2 → gone-worker: Please rebase onto dev');
  expect((await summary.innerText()).split('Merge done').length).toBe(2);

  const wide = await drawAfterNewSample(page);
  // The play zone: a dotted line and the summary in a bubble.
  expect(wide.dashes).toBeGreaterThan(0);
  expect(wide.play).toContain('Mergedone,allchecksgreen');
  // The log zone: `from → to: summary`, a side with no running session by its name.
  expect(wide.right).toContain('dachsterm→dachsterm-2:Mergedone,allchecksgreen');
  expect(wide.right).toContain('dachsterm-2→gone-worker:Pleaserebaseontodev');
  // The selected first session's detail, tall enough for it: what it and its subagent sent and
  // received.
  expect(wide.left).toContain('dachsterm→dachsterm-2:Mergedone,allchecksgreen');
  expect(wide.left).toContain('IPClookup→dachsterm:generate_handlerisinlib.rs');
  expect(wide.left).not.toContain('gone-worker');

  // Reduced motion: no line, the log alone.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await drawAfterNewSample(page);
  expect(still.dashes).toBe(0);
  expect(still.play).not.toContain('Mergedone');
  expect(still.right).toContain('dachsterm→dachsterm-2:Mergedone,allchecksgreen');

  // A narrow monitor: no room in the play zone, and no log zone; the detail still lists them.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 760, height: 1200 });
  const narrow = await drawAfterNewSample(page);
  expect(narrow.dashes).toBe(0);
  expect(narrow.play).not.toContain('Mergedone');
  expect(narrow.left).toContain('dachsterm→dachsterm-2:');
  expect(errors).toEqual([]);
});

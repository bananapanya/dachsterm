import { describe, expect, it } from 'vitest';
import { oneAtATime } from './oneAtATime';

describe('oneAtATime', () => {
  it('runs once more for any number of calls made while it runs', async () => {
    let runs = 0;
    let release = () => {};
    const run = oneAtATime(async () => {
      runs++;
      await new Promise<void>((done) => (release = done));
    });
    const first = run();
    void run();
    void run();
    expect(runs).toBe(1);
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(runs).toBe(2);
    release();
    await first;
    expect(runs).toBe(2);
    // Free again for the next call.
    const later = run();
    expect(runs).toBe(3);
    release();
    await later;
  });

  it('does not run, or run again, once it is no longer wanted', async () => {
    let runs = 0;
    let wanted = true;
    let release = () => {};
    const run = oneAtATime(
      async () => {
        runs++;
        await new Promise<void>((done) => (release = done));
      },
      () => wanted,
    );
    const first = run();
    void run();
    wanted = false;
    release();
    await first;
    expect(runs).toBe(1);
    await run();
    expect(runs).toBe(1);
  });

  it('is free again after the work failed', async () => {
    let runs = 0;
    const run = oneAtATime(async () => {
      runs++;
      throw new Error('x');
    });
    await expect(run()).rejects.toThrow('x');
    await expect(run()).rejects.toThrow('x');
    expect(runs).toBe(2);
  });
});

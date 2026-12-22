/**
 * Runs `work` one at a time. Calls made while it runs come to one more run after it, however many
 * they were, and to none once `wanted` says no: what the work reads has changed since it began,
 * but each change does not need a run of its own.
 */
export function oneAtATime(work: () => Promise<void>, wanted: () => boolean = () => true) {
  let running = false;
  let again = false;
  return async () => {
    if (!wanted()) return;
    if (running) return void (again = true);
    running = true;
    try {
      do {
        again = false;
        await work();
      } while (again && wanted());
    } finally {
      running = false;
    }
  };
}

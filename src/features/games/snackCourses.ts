import type { Snack, Treat } from './dachsEngines';

export const snackCourses = [
  { title: 'games.snack.garden', order: 'games.snack.collectTreats', target: 5, bonus: 40 },
  { title: 'games.snack.orchard', order: 'games.snack.collectStars', target: 2, bonus: 60 },
  { title: 'games.snack.lanterns', order: 'games.snack.catchTrail', target: 4, bonus: 80 },
] as const;

export function snackCourse(elapsed: number) {
  return elapsed < 15 ? 0 : elapsed < 30 ? 1 : 2;
}

// A complete round retains only counters for the current order and its rewards.
export function countSnackOrder(s: Snack, kind: Treat['kind'] | 'miss') {
  const course = snackCourses[s.course];
  if (s.orderProgress === course.target) return;
  if (kind === 'onion' || kind === 'miss') {
    if (s.course === 2) s.orderProgress = 0;
    return;
  }
  if (s.course === 1 && kind !== 'star') return;
  if (++s.orderProgress === course.target) {
    s.stamps++;
    s.orderPoints += course.bonus;
    s.score += course.bonus;
  }
}

// In the orchard a star and an onion land together. At dusk a bouncing
// five-lane trail lets the player anticipate where the next treat will land.
export function dropSnacks(s: Snack, width: number, random: () => number) {
  const chance = random();
  let x = 24 + random() * (width - 48);
  const variation = random();
  const speed = s.course === 2 ? 200 : 110 + s.elapsed * 2 + variation * 45;
  let kind: Treat['kind'] = chance < 0.22 ? 'onion' : chance > 0.91 ? 'star' : 'bone';
  const beat = s.courseDrop++;
  const spacing = Math.min(145, (width - 96) / 4);
  const pair = (s.course === 1 && beat % 3 === 0) || (s.course === 2 && beat % 4 === 0);
  if (s.course === 2) {
    const lane = 4 - Math.abs(4 - (beat % 8));
    x = width / 2 + (lane - 2) * spacing;
    kind = pair ? 'star' : 'bone';
  } else if (pair) {
    kind = 'star';
  }
  // Even the busiest course has fewer than twelve live items at supported speeds.
  if (s.items.length + (pair ? 2 : 1) > 12) return;
  s.items.push({ id: s.sequence++, x, y: -20, speed, kind });
  if (pair) {
    const gap = s.course === 2 ? spacing : Math.min(125, width / 3);
    const hazardX = x + (x < width / 2 ? gap : -gap);
    s.items.push({ id: s.sequence++, x: hazardX, y: -20, speed, kind: 'onion' });
  }
}

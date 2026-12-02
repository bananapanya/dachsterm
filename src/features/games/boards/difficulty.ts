export type Difficulty = 'easy' | 'normal' | 'hard';

export function pickMove<T>(
  moves: T[],
  difficulty: Difficulty,
  score: (move: T) => number,
): T | undefined {
  if (difficulty === 'easy') return moves[Math.floor(Math.random() * moves.length)];
  let best: T | undefined;
  let bestScore = -Infinity;
  for (const move of moves) {
    const value = score(move);
    if (value > bestScore) {
      bestScore = value;
      best = move;
    }
  }
  return best;
}

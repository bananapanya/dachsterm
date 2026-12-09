import type { CSSProperties, ReactNode } from 'react';

export function GameArena({ ratio = 1, children }: { ratio?: number; children: ReactNode }) {
  return (
    <div className="game-arena" style={{ '--board-ratio': ratio } as CSSProperties}>
      {children}
    </div>
  );
}

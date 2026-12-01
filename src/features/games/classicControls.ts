import { useEffect, useRef, type PointerEvent } from 'react';
import type { Direction } from './engines';
export const directions: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

export function useClock(running: boolean, delay: number, tick: () => void) {
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(tick, delay);
    return () => window.clearInterval(timer);
  }, [running, delay, tick]);
}

export function useBoardSwipe(move: (direction: Direction) => void) {
  const origin = useRef<{ id: number; x: number; y: number } | null>(null);
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      origin.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onLostPointerCapture() {
      origin.current = null;
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const start = origin.current;
      if (!start || event.pointerId !== start.id) return;
      origin.current = null;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 16) return;
      move(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down');
    },
  };
}

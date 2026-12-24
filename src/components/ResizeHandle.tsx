import type { CSSProperties } from 'react';
export function ResizeHandle({
  value,
  min,
  max,
  onChange,
  label,
  reverse = false,
  horizontal = false,
  style,
  className = '',
  onReset,
  onStart,
  onEnd,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  label: string;
  reverse?: boolean;
  horizontal?: boolean;
  style?: CSSProperties;
  className?: string;
  /** Double click: return to the default size. */
  onReset?: () => void;
  /** A pointer drag starts; `alone` when Alt is held. Keyboard moves have no start or end. */
  onStart?: (alone: boolean) => void;
  onEnd?: () => void;
}) {
  return (
    <div
      className={`resize-handle ${horizontal ? 'horizontal' : ''} ${className}`}
      style={style}
      onDoubleClick={onReset}
      role="separator"
      aria-label={label}
      aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onKeyDown={(e) => {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
          e.preventDefault();
          onChange(
            Math.max(
              min,
              Math.min(max, value + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -10 : 10)),
            ),
          );
        }
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        onStart?.(e.altKey);
        const start = horizontal ? e.clientY : e.clientX;
        const target = e.currentTarget;
        // A mouse can report many moves in one frame, and each size is laid out by every terminal.
        let frame = 0;
        let size = value;
        const apply = () => {
          frame = 0;
          onChange(size);
        };
        const move = (event: PointerEvent) => {
          const moved = (horizontal ? event.clientY : event.clientX) - start;
          size = Math.max(min, Math.min(max, value + moved * (reverse ? -1 : 1)));
          frame ||= requestAnimationFrame(apply);
        };
        const end = () => {
          if (frame) {
            cancelAnimationFrame(frame);
            apply();
          }
          onEnd?.();
          target.removeEventListener('pointermove', move);
          target.removeEventListener('pointerup', end);
          target.removeEventListener('pointercancel', end);
        };
        target.addEventListener('pointermove', move);
        target.addEventListener('pointerup', end);
        target.addEventListener('pointercancel', end);
      }}
    />
  );
}

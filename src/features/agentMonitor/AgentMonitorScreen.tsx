import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { agentMonitorPalette } from '../../themes/adapters/agentMonitor';
import { getCurrentTheme, subscribeTheme } from '../../themes/store';
import { tr } from '../../lib/i18n';
import { Grid } from './grid';
import { pick, render } from './render';
import { Scene } from './scene';
import type { Snapshot } from './types';
import './agentMonitor.css';

const FRAME = 1 / 30;
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The sessions of the latest read, drawn as a terminal program would draw them. Nothing is drawn
 * while the tab is hidden. `note` is a problem to show over the drawing.
 */
export function AgentMonitorScreen({
  snapshot,
  visible,
  note,
}: {
  snapshot: Snapshot | null;
  visible: boolean;
  note: string | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const scene = useRef(new Scene());
  const grid = useRef<Grid | null>(null);
  const view = useRef({
    selected: 0,
    paused: false,
    dirty: true,
    geometry: {} as ReturnType<typeof render>,
  });
  const theme = useSyncExternalStore(subscribeTheme, getCurrentTheme);

  useEffect(() => {
    if (!snapshot) return;
    scene.current.receive(snapshot);
    const state = view.current;
    state.selected = Math.min(state.selected, Math.max(0, snapshot.sessions.length - 1));
    state.dirty = true;
  }, [snapshot]);
  const summary = (snapshot?.sessions ?? [])
    .map((s) => `${s.name} ${s.state} ${Math.round(s.context.percent)}%`)
    .join(', ');

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    grid.current = new Grid(context, theme.foundations.font.mono);
    grid.current.palette = agentMonitorPalette(theme);
    view.current.dirty = true;
  }, [theme]);

  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const fit = () => {
      grid.current?.resize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
      view.current.dirty = true;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [theme]);

  useEffect(() => {
    if (!visible) return;
    let last = performance.now();
    let pending = 0;
    let handle = 0;
    const tick = (time: number) => {
      handle = requestAnimationFrame(tick);
      pending += Math.min(0.1, (time - last) / 1000);
      last = time;
      if (pending < FRAME) return;
      const still = reducedMotion();
      const state = view.current;
      const dt = state.paused || still ? 0 : pending;
      pending = 0;
      // Reduced motion: values change only when a read brings new ones.
      if (still && !state.dirty) return;
      const g = grid.current;
      if (!g) return;
      const now = Date.now();
      scene.current.step(dt, now, still);
      state.geometry = render(g, scene.current, state.selected, dt, now, state.paused);
      state.dirty = false;
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [visible]);

  const select = (next: number) => {
    const count = scene.current.actors.length;
    if (!count) return;
    view.current.selected = (next + count) % count;
    view.current.dirty = true;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const state = view.current;
    if (event.key === 'ArrowDown') select(state.selected + 1);
    else if (event.key === 'ArrowUp') select(state.selected - 1);
    else if (event.key === ' ') {
      state.paused = !state.paused;
      state.dirty = true;
    } else return;
    event.preventDefault();
  };
  const onClick = (event: MouseEvent) => {
    const g = grid.current;
    const box = canvas.current?.getBoundingClientRect();
    if (!g || !box) return;
    const hit = pick(
      view.current.geometry,
      scene.current,
      g,
      event.clientX - box.left,
      event.clientY - box.top,
    );
    if (hit !== null) select(hit);
  };

  return (
    <div className="agent-monitor" ref={frame}>
      <canvas
        ref={canvas}
        className="agent-monitor-canvas"
        tabIndex={0}
        role="img"
        aria-label={tr('agentMonitor.title')}
        onKeyDown={onKeyDown}
        onClick={onClick}
      />
      <p className="sr-only">{summary}</p>
      {note && <p className="agent-monitor-note">{note}</p>}
    </div>
  );
}

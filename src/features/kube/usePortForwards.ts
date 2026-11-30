import { Channel } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type KubeSettings } from '../../lib/ipc';
import {
  endingNote,
  type ForwardEnded,
  type ForwardEnding,
  type ForwardStarted,
  type ForwardTarget,
  type PortForward,
} from './portForwardModel';

export type PortForwards = {
  open: PortForward[];
  /** The last forward that closed on its own, until dismissed. */
  ended: string;
  dismiss: () => void;
  start: (kube: KubeSettings, target: ForwardTarget, port: number) => Promise<ForwardStarted>;
  stop: (id: string) => void;
};

/**
 * The forwards of one Kubernetes workspace. Closing the workspace closes them all, so none
 * outlives the tab that shows it (design IX.4).
 */
export function usePortForwards(connectionId: string): PortForwards {
  const [open, setOpen] = useState<PortForward[]>([]);
  const [ended, setEnded] = useState('');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // The connection may already be gone, and then there is nothing left to close.
      void call('kube_port_forward_stop', {
        request: { scope: 'connection', id: connectionId },
      }).catch(() => {});
    };
  }, [connectionId]);

  const start = useCallback(
    async (kube: KubeSettings, target: ForwardTarget, port: number) => {
      const onEvent = new Channel<ForwardEnded>();
      // The end can arrive before the start's answer does, so whichever comes second finishes.
      let forward: PortForward | null = null;
      let ending: ForwardEnding | null = null;
      const finish = (opened: PortForward, how: ForwardEnding) => {
        setOpen((list) => list.filter((item) => item.id !== opened.id));
        const note = endingNote(opened, how);
        if (note) setEnded(note);
      };
      onEvent.onmessage = (event) => {
        ending = event.ending;
        if (forward) finish(forward, ending);
      };
      const started = await call<ForwardStarted>('kube_port_forward_start', {
        id: connectionId,
        kube,
        target,
        port,
        onEvent,
      });
      if (started.kind !== 'open') return started;
      const opened = started.forward;
      forward = opened;
      if (!mounted.current) {
        // The tab closed while this was opening, after its forwards were closed.
        void call('kube_port_forward_stop', { request: { scope: 'one', id: opened.id } }).catch(
          () => {},
        );
        return started;
      }
      if (ending) {
        finish(opened, ending);
        return started;
      }
      setEnded('');
      setOpen((list) => (list.some((item) => item.id === opened.id) ? list : [...list, opened]));
      return started;
    },
    [connectionId],
  );

  const stop = useCallback((id: string) => {
    setOpen((list) => list.filter((item) => item.id !== id));
    // A forward that already ended has nothing to close.
    void call('kube_port_forward_stop', { request: { scope: 'one', id } }).catch(() => {});
  }, []);

  const dismiss = useCallback(() => setEnded(''), []);
  return { open, ended, dismiss, start, stop };
}

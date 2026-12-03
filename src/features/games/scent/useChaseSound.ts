import { useEffect, useRef, useState } from 'react';
import { readSetting, saveSetting } from '../../../lib/saveSetting';
import type { Chase } from './chase';

const key = 'dachsterm.games.scent.sound';
const notes = {
  crumb: [587],
  bone: [392, 494, 587, 784],
  tag: [784, 988, 1175],
  caught: [440, 392, 294, 220],
  clear: [523, 659, 784, 1047],
};
export function useChaseSound({ cue, sequence }: Chase, active: boolean) {
  const [enabled, setEnabled] = useState(() => readSetting(key) === 'on');
  const audio = useRef<AudioContext | null>(null);
  const played = useRef(0);
  function unlock(on = enabled) {
    if (!on || typeof AudioContext === 'undefined') return;
    try {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
    } catch {
      // Audio may be unavailable in a restricted webview.
    }
  }
  useEffect(() => {
    if (played.current === sequence) return;
    played.current = sequence;
    const ctx = audio.current;
    if (!enabled || !active || !cue || ctx?.state !== 'running') return;
    const melody = cue === 'crumb' && sequence % 2 ? [494] : notes[cue];
    const beat = cue === 'crumb' ? 0.055 : 0.09;
    const voice = ctx.createOscillator(),
      envelope = ctx.createGain();
    voice.type = 'sine';
    melody.forEach((hz, i) => {
      const t = ctx.currentTime + i * beat;
      voice.frequency.setValueAtTime(hz, t);
      envelope.gain.setValueAtTime(0.0001, t);
      envelope.gain.exponentialRampToValueAtTime(0.065, t + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + beat - 0.002);
    });
    voice.connect(envelope).connect(ctx.destination);
    voice.onended = () => {
      voice.disconnect();
      envelope.disconnect();
    };
    voice.start();
    voice.stop(ctx.currentTime + melody.length * beat);
  }, [active, cue, enabled, sequence]);
  useEffect(() => {
    if ((!active || !enabled) && audio.current?.state === 'running')
      void audio.current.suspend().catch(() => {});
  }, [enabled, active]);
  useEffect(
    () => () => {
      void audio.current?.close().catch(() => {});
      audio.current = null;
    },
    [],
  );
  return {
    enabled,
    unlock,
    toggle() {
      unlock(!enabled);
      saveSetting(key, enabled ? 'off' : 'on');
      setEnabled(!enabled);
    },
  };
}

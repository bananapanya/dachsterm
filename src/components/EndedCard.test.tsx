// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EndedCard } from './EndedCard';

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const buttons = () => [...host.querySelectorAll('button')].map((b) => b.textContent);

it('offers the connection settings only for a connection that never opened', () => {
  const edit = vi.fn();
  act(() => root.render(<EndedCard message="끊김" reconnect={() => {}} edit={edit} />));
  expect(buttons()).not.toContain('연결 설정 수정');
  act(() => root.render(<EndedCard message="실패" reconnect={() => {}} edit={edit} failed />));
  expect(buttons()).toContain('연결 설정 수정');
  act(() => {
    [...host.querySelectorAll('button')].find((b) => b.textContent === '연결 설정 수정')!.click();
  });
  expect(edit).toHaveBeenCalledOnce();
});

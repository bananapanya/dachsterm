import { describe, expect, it } from 'vitest';
import type { GraphCommit, GraphRef } from './commitGraphModel';
import { syncBands, syncMarks, syncState } from './gitSync';

const commit = (hash: string, parents: string[], refs: GraphRef[] = []) => ({
  hash,
  parents,
  refs,
});
const here = (name: string): GraphRef => ({ kind: 'branch', name, current: true });
const remote = (name: string): GraphRef => ({ kind: 'remote', name, current: false });
const marked = (commits: Pick<GraphCommit, 'hash' | 'parents' | 'refs'>[], upstream?: string) =>
  Object.fromEntries(syncMarks(commits, upstream));

describe('syncState', () => {
  it('names the one action that brings the branch and its upstream together', () => {
    const upstream = 'origin/dev';
    expect(syncState({ upstream, ahead: 0, behind: 10 })).toEqual({
      kind: 'pull',
      upstream,
      behind: 10,
    });
    expect(syncState({ upstream, ahead: 2, behind: 0 })).toEqual({
      kind: 'push',
      upstream,
      ahead: 2,
    });
    expect(syncState({ upstream, ahead: 2, behind: 3 })).toEqual({
      kind: 'sync',
      upstream,
      ahead: 2,
      behind: 3,
    });
  });

  it('shows nothing in step or without an upstream', () => {
    expect(syncState({ upstream: 'origin/dev', ahead: 0, behind: 0 })).toBeNull();
    expect(syncState({ upstream: null, ahead: 0, behind: 0 })).toBeNull();
    expect(syncState(null)).toBeNull();
  });
});

describe('syncMarks', () => {
  it('marks the commits only the upstream has when the branch is behind', () => {
    const commits = [
      commit('c', ['b'], [remote('origin/dev')]),
      commit('b', ['a']),
      commit('a', ['0'], [here('dev')]),
      commit('0', []),
    ];
    expect(marked(commits, 'origin/dev')).toEqual({ c: 'incoming', b: 'incoming' });
  });

  it('marks the commits only the branch has when it is ahead', () => {
    const commits = [
      commit('b', ['a'], [here('dev')]),
      commit('a', ['0'], [remote('origin/dev')]),
      commit('0', []),
    ];
    expect(marked(commits, 'origin/dev')).toEqual({ b: 'outgoing' });
  });

  it('marks both sides of a branch that has diverged, and nothing it shares', () => {
    const commits = [
      commit('u2', ['u1'], [remote('origin/dev')]),
      commit('h1', ['base'], [here('dev')]),
      commit('u1', ['base']),
      commit('base', ['0']),
      commit('0', []),
    ];
    expect(marked(commits, 'origin/dev')).toEqual({
      u2: 'incoming',
      u1: 'incoming',
      h1: 'outgoing',
    });
  });

  it('leaves other branches unmarked and ignores a remote branch of another name', () => {
    const commits = [
      commit('x', ['a'], [remote('origin/other')]),
      commit('c', ['a'], [remote('origin/dev')]),
      commit('a', ['0'], [here('dev')]),
      commit('0', []),
    ];
    expect(marked(commits, 'origin/dev')).toEqual({ c: 'incoming' });
  });

  it('marks nothing in step, without an upstream, or with a tip outside the list', () => {
    const same = [commit('a', ['0'], [here('dev'), remote('origin/dev')]), commit('0', [])];
    expect(marked(same, 'origin/dev')).toEqual({});
    expect(marked(same, null as unknown as undefined)).toEqual({});
    expect(marked([commit('a', ['0'], [here('dev')])], 'origin/dev')).toEqual({});
  });
});

describe('syncBands', () => {
  it('puts one band before the first row of each kind', () => {
    const commits = ['u2', 'h1', 'u1', 'base'].map((hash) => ({ hash }));
    const marks = new Map([
      ['u2', 'incoming' as const],
      ['h1', 'outgoing' as const],
      ['u1', 'incoming' as const],
    ]);
    expect(Object.fromEntries(syncBands(commits, marks))).toEqual({
      0: 'incoming',
      1: 'outgoing',
    });
  });
});

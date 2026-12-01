import { describe, expect, it } from 'vitest';
import {
  checked,
  computerMove,
  legalMoves,
  newPosition,
  passJanggi,
  playMove,
  royalResult,
  type Position,
} from './royal';
import { janggiReach } from './janggi';
import { promotions } from './chess';

const sq = (name: string) => (8 - Number(name[1])) * 8 + name.charCodeAt(0) - 97;
function given(game: 'chess' | 'janggi', pieces: Record<number, string>) {
  const state = newPosition(game);
  state.board.fill('.');
  for (const [square, piece] of Object.entries(pieces)) state.board[Number(square)] = piece;
  return state;
}
const can = (s: Position, from: number, to: number) =>
  legalMoves(s).some((m) => m.from === from && m.to === to);
function step(s: Position, from: string, to: string) {
  const move = { from: sq(from), to: sq(to) };
  expect(legalMoves(s)).toContainEqual(move);
  return playMove(s, move);
}
describe('chess', () => {
  it('generates the reference opening tree through three plies', () => {
    const count = (s: Position, depth: number): number => {
      const moves = legalMoves(s);
      return depth === 1
        ? moves.length
        : moves.reduce((sum, m) => sum + count(playMove(s, m), depth - 1), 0);
    };
    expect(count(newPosition('chess'), 3)).toBe(8902);
  });
  it('ends Fool’s Mate before another move', () => {
    let s = newPosition('chess');
    for (const [from, to] of [
      ['f2', 'f3'],
      ['e7', 'e5'],
      ['g2', 'g4'],
      ['d8', 'h4'],
    ])
      s = step(s, from, to);
    expect(legalMoves(s)).toEqual([]);
    expect(royalResult(s, [])).toContain('흑 승리');
  });
  it('castles both ways but not across check or after a rook returns', () => {
    const s = given('chess', { 0: 'r', 4: 'k', 56: 'R', 60: 'K', 63: 'R' });
    expect(can(s, 60, 58)).toBe(true);
    expect(can(s, 60, 62)).toBe(true);
    expect(playMove(s, { from: 60, to: 58 }).board.slice(56, 61)).toEqual([
      '.',
      '.',
      'K',
      'R',
      '.',
    ]);
    s.board[5] = 'r';
    expect(can(s, 60, 62)).toBe(false);
    const moved = playMove(s, { from: 56, to: 48 });
    expect(moved.rights).not.toContain('Q');
    expect(playMove(s, { from: 0, to: 56 }).rights).not.toContain('Q');
  });
  it('allows en passant only on the reply and rejects an exposed king', () => {
    let s = newPosition('chess');
    for (const [from, to] of [
      ['e2', 'e4'],
      ['a7', 'a6'],
      ['e4', 'e5'],
      ['d7', 'd5'],
    ])
      s = step(s, from, to);
    const captured = step(s, 'e5', 'd6');
    expect(captured.board[sq('d5')]).toBe('.');
    expect(step(s, 'a2', 'a3').ep).toBe(null);
    s.board[sq('e8')] = 'r';
    s.board[sq('b8')] = 'k';
    s.board[sq('e7')] = '.';
    expect(can(s, sq('e5'), sq('d6'))).toBe(false);
  });
  it('promotes to each chosen piece and detects drawn endings', () => {
    const s = given('chess', { 12: 'P', 7: 'k', 56: 'K' });
    for (const promotion of promotions)
      expect(playMove(s, { from: 12, to: 4, promotion }).board[4]).toBe(promotion.toUpperCase());
    const stale = given('chess', { 0: 'k', 10: 'K', 17: 'Q' });
    stale.turn = 'second';
    expect(royalResult(stale, legalMoves(stale))).toContain('스테일메이트');
    const bare = given('chess', { 0: 'k', 56: 'K', 48: 'B' });
    expect(royalResult(bare, legalMoves(bare))).toContain('기물 부족');
    s.quiet = 100;
    expect(royalResult(s, legalMoves(s))).toContain('50수');
  });
  it('counts the starting position toward a threefold repetition', () => {
    let s = newPosition('chess');
    for (let i = 0; i < 2; i++)
      for (const [from, to] of [
        ['g1', 'f3'],
        ['g8', 'f6'],
        ['f3', 'g1'],
        ['f6', 'g8'],
      ])
        s = step(s, from, to);
    expect(royalResult(s, legalMoves(s))).toContain('동일 국면');
  });
});
describe('janggi', () => {
  it('starts with full armies in the selected formations', () => {
    const s = newPosition('janggi', '상마마상', '마상상마');
    expect(s.board.filter((p) => p !== '.')).toHaveLength(32);
    expect(s.board.slice(81).join('')).toBe('RBNA.ANBR');
    expect(s.board.slice(0, 9).join('')).toBe('rnba.abnr');
    expect(can(s, 54, 45)).toBe(true);
    const moves = legalMoves(s);
    expect(moves).toContainEqual(computerMove(s, moves));
  });
  it('blocks the horse leg and both elephant steps', () => {
    const b = Array<string>(90).fill('.');
    b[40] = 'N';
    expect(janggiReach(b, 40, 21, 'first')).toBe(true);
    b[31] = 'p';
    expect(janggiReach(b, 40, 21, 'first')).toBe(false);
    b[40] = 'B';
    expect(janggiReach(b, 40, 11, 'first')).toBe(false);
    b[31] = '.';
    b[21] = 'p';
    expect(janggiReach(b, 40, 11, 'first')).toBe(false);
    b[21] = '.';
    expect(janggiReach(b, 40, 11, 'first')).toBe(true);
  });
  it('requires a non-cannon screen and follows only marked palace diagonals', () => {
    const b = Array<string>(90).fill('.');
    b[3] = 'C';
    expect(janggiReach(b, 3, 23, 'first')).toBe(false);
    b[13] = 'p';
    expect(janggiReach(b, 3, 23, 'first')).toBe(true);
    b[23] = 'c';
    expect(janggiReach(b, 3, 23, 'first')).toBe(false);
    b[23] = '.';
    b[13] = 'c';
    expect(janggiReach(b, 3, 23, 'first')).toBe(false);
    b[3] = 'r';
    b[13] = '.';
    expect(janggiReach(b, 3, 23, 'second')).toBe(true);
    b[4] = 'r';
    expect(janggiReach(b, 4, 14, 'second')).toBe(false);
    b[23] = 'P';
    expect(janggiReach(b, 23, 13, 'first')).toBe(true);
    b[13] = 'P';
    expect(janggiReach(b, 13, 23, 'first')).toBe(false);
  });
  it('allows a facing offer, then requires breaking it or accepting the draw', () => {
    const s = given('janggi', { 13: 'k', 76: 'K', 40: 'R', 0: 'r' });
    expect(can(s, 40, 39)).toBe(true);
    const offer = playMove(s, { from: 40, to: 39 });
    expect(can(offer, 0, 1)).toBe(false);
    expect(can(offer, 13, 14)).toBe(true);
    expect(passJanggi(offer).draw).toBe('빅장');
  });
  it('requires a reply to check and adjudicates consecutive passes', () => {
    const s = given('janggi', { 13: 'k', 75: 'K', 39: 'r' });
    expect(checked(s)).toBe(true);
    expect(passJanggi(s)).toBe(s);
    const start = newPosition('janggi');
    expect(passJanggi(passJanggi(start)).draw).toBe('연속 한 수 쉼');
  });
});

describe('computer difficulty', () => {
  it('takes a free rook on normal and chooses immediate mate on hard', () => {
    const s = given('chess', { 0: 'k', 10: 'K', 17: 'Q', 25: 'r' });
    const moves = legalMoves(s);
    expect(computerMove(s, moves, 'normal')).toEqual({ from: 17, to: 25 });
    const after = playMove(s, computerMove(s, moves, 'hard')!);
    expect(royalResult(after, legalMoves(after))).toContain('체크메이트');
  });
  it('looks past a free soldier to save a chariot on hard', () => {
    const s = given('janggi', { 13: 'k', 76: 'K', 56: 'R', 39: 'n', 67: 'P', 62: 'P', 53: 'p' });
    const moves = legalMoves(s);
    const canTakeChariot = (level: 'normal' | 'hard') => {
      const after = playMove(s, computerMove(s, moves, level)!);
      return legalMoves(after).some((m) => after.board[m.to] === 'R');
    };
    expect(canTakeChariot('normal')).toBe(true);
    expect(canTakeChariot('hard')).toBe(false);
  });
});

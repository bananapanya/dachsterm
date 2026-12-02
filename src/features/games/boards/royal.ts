import { tr } from '../../../lib/i18n';
import { pickMove, type Difficulty } from './difficulty';
import { chessRanks, chessReach, insufficientMaterial, rookCorners, type Promotion } from './chess';
import { facingGenerals, janggiRanks, janggiReach, type Formation } from './janggi';
import { forward, forSide, other, owner, type Side } from './geometry';

export type RoyalGame = 'chess' | 'janggi';
export interface Position {
  game: RoyalGame;
  board: string[];
  turn: Side;
  rights: string;
  ep: number | null;
  quiet: number;
  history: string[];
  passed: boolean;
  draw: string | null;
}
export interface Move {
  from: number;
  to: number;
  promotion?: Promotion;
}

export function newPosition(
  game: RoyalGame,
  cho: Formation = '마상상마',
  han: Formation = '마상상마',
): Position {
  const ranks = game === 'chess' ? chessRanks : janggiRanks(cho, han);
  const state: Position = {
    game,
    board: ranks.join('').split(''),
    turn: 'first',
    rights: game === 'chess' ? 'KQkq' : '',
    ep: null,
    quiet: 0,
    history: [],
    passed: false,
    draw: null,
  };
  state.history.push(positionKey(state));
  return state;
}

function reaches(s: Position, from: number, to: number, side: Side, attack = false) {
  return s.game === 'chess'
    ? chessReach(s.board, from, to, side, s.ep, attack)
    : janggiReach(s.board, from, to, side);
}
function attacked(s: Position, to: number, by: Side) {
  return s.board.some(
    (piece, from) => from !== to && owner(piece) === by && reaches(s, from, to, by, true),
  );
}
export function checked(s: Position, side = s.turn) {
  return attacked(s, s.board.indexOf(forSide('k', side)), other(side));
}

function canCastle(s: Position, from: number, to: number) {
  const home = s.turn === 'first' ? 60 : 4;
  if (
    s.game !== 'chess' ||
    from !== home ||
    s.board[from].toLowerCase() !== 'k' ||
    Math.abs(to - from) !== 2
  )
    return false;
  const dir = Math.sign(to - from);
  const rook = home + (dir === 1 ? 3 : -4);
  if (
    !s.rights.includes(forSide(dir === 1 ? 'k' : 'q', s.turn)) ||
    s.board[rook] !== forSide('r', s.turn)
  )
    return false;
  for (let sq = home + dir; sq !== rook; sq += dir) if (s.board[sq] !== '.') return false;
  return !checked(s) && !attacked(s, home + dir, other(s.turn));
}

// Simulate on a fresh board. The same operation covers self-check, including en passant discoveries.
function movedBoard(s: Position, { from, to, promotion }: Move) {
  const board = s.board.slice(),
    piece = board[from];
  board[to] = piece;
  board[from] = '.';
  if (s.game !== 'chess') return board;
  if (piece.toLowerCase() === 'p') {
    if (to === s.ep) board[to - forward(s.turn) * 8] = '.';
    if (to < 8 || to >= 56) board[to] = forSide(promotion ?? 'q', s.turn);
  }
  if (piece.toLowerCase() === 'k' && Math.abs(to - from) === 2) {
    const dir = Math.sign(to - from);
    board[to - dir] = forSide('r', s.turn);
    board[from + (dir === 1 ? 3 : -4)] = '.';
  }
  return board;
}

function legal(s: Position, from: number, to: number, mustBreakFacing: boolean) {
  if (owner(s.board[to]) === s.turn || s.board[to].toLowerCase() === 'k') return false;
  if (!reaches(s, from, to, s.turn) && !canCastle(s, from, to)) return false;
  const board = movedBoard(s, { from, to });
  return !(mustBreakFacing && facingGenerals(board)) && !checked({ ...s, board });
}
export function legalMoves(s: Position): Move[] {
  const moves: Move[] = [];
  if (s.draw) return moves;
  const mustBreakFacing = s.game === 'janggi' && facingGenerals(s.board);
  s.board.forEach((piece, from) => {
    if (owner(piece) !== s.turn) return;
    for (let to = 0; to < s.board.length; to++)
      if (legal(s, from, to, mustBreakFacing)) moves.push({ from, to });
  });
  return moves;
}

// Positions differ by an en passant right only if a legal capture actually exists.
function positionKey(s: Position) {
  let ep: number | null = null;
  if (s.ep !== null) {
    const target = s.ep;
    const available = s.board.some(
      (p, from) =>
        p === forSide('p', s.turn) && legal(s, from, target, false) && from % 8 !== target % 8,
    );
    if (available) ep = target;
  }
  return [s.board.join(''), s.turn, s.rights, ep].join('|');
}

export function playMove(s: Position, move: Move): Position {
  const { from, to } = move;
  const pawn = s.board[from].toLowerCase() === 'p';
  let rights = s.rights;
  if (s.game === 'chess') {
    if (s.board[from] === 'K') rights = rights.replace(/[KQ]/g, '');
    if (s.board[from] === 'k') rights = rights.replace(/[kq]/g, '');
    for (const [corner, right] of rookCorners)
      if (from === corner || to === corner) rights = rights.replace(right, '');
  }
  const quiet = pawn || s.board[to] !== '.' ? 0 : s.quiet + 1;
  const next: Position = {
    ...s,
    board: movedBoard(s, move),
    turn: other(s.turn),
    rights,
    ep: s.game === 'chess' && pawn && Math.abs(to - from) === 16 ? (from + to) / 2 : null,
    quiet,
    passed: false,
  };
  next.history = [
    ...(s.game === 'chess' && (!quiet || rights !== s.rights) ? [] : s.history),
    positionKey(next),
  ];
  return next;
}

export function passJanggi(s: Position): Position {
  if (s.game !== 'janggi' || s.draw || checked(s)) return s;
  const reason = facingGenerals(s.board)
    ? 'games.board.facingGenerals'
    : s.passed
      ? 'games.board.consecutivePasses'
      : null;
  const next = {
    ...s,
    turn: other(s.turn),
    passed: true,
    get draw() {
      return reason ? tr(reason) : null;
    },
  };
  next.history = [...s.history, positionKey(next)];
  return next;
}
export const sideName = (game: RoyalGame, side: Side) =>
  game === 'chess'
    ? side === 'first'
      ? tr('games.board.white')
      : tr('games.board.black')
    : side === 'first'
      ? tr('games.board.cho')
      : tr('games.board.han');
export function royalResult(s: Position, moves: Move[]) {
  if (!moves.length && checked(s))
    return (
      sideName(s.game, other(s.turn)) +
      (s.game === 'chess' ? tr('games.board.checkmate') : tr('games.board.janggiMate'))
    );
  let draw = s.draw;
  if (s.game === 'chess') {
    if (!moves.length) draw = tr('games.board.stalemate');
    else if (insufficientMaterial(s.board)) draw = tr('games.board.insufficientMaterial');
    else if (s.quiet >= 100) draw = tr('games.board.fiftyMoves');
  }
  if (!draw && s.history.filter((key) => key === s.history[s.history.length - 1]).length >= 3)
    draw = tr('games.board.repetition');
  return draw ? tr('games.board.drawPrefix') + draw : null;
}

const worth: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 6,
  q: 10,
  k: 12,
  a: 3,
  c: 5,
  '.': 0,
};

function moveScore(s: Position, move: Move) {
  const width = s.game === 'chess' ? 8 : 9;
  const board = movedBoard(s, move);
  const piece = board[move.to].toLowerCase();
  const capture = worth[s.board[move.to].toLowerCase()];
  let score = 10 * capture;
  if (attacked({ ...s, board }, move.to, other(s.turn))) score -= 8 * worth[piece];
  if (checked({ ...s, board }, other(s.turn))) score += 2;
  if (piece === 'q' && s.board[move.from].toLowerCase() === 'p') score += 80;
  score -= Math.abs((move.to % width) - (width - 1) / 2) * 0.3;
  score += (Math.floor(move.to / width) - Math.floor(move.from / width)) * forward(s.turn) * 0.5;
  return score;
}

export function computerMove(s: Position, moves: Move[], difficulty: Difficulty = 'normal') {
  return pickMove(moves, difficulty, (move) => {
    const score = moveScore(s, move);
    if (difficulty !== 'hard') return score;
    const next = playMove(s, move);
    const replies = legalMoves(next);
    if (!replies.length && checked(next)) return 10000;
    if (royalResult(next, replies)) return 0;
    // In janggi the opponent can also pass if not in check.
    let strongest = next.game === 'janggi' && !checked(next) ? 0 : -Infinity;
    for (const reply of replies) {
      const threat = moveScore(next, reply);
      const after = playMove(next, reply);
      if (checked(after) && !legalMoves(after).length) return -10000;
      strongest = Math.max(strongest, threat);
    }
    return score - strongest;
  });
}

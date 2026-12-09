import { GameArena } from '../GameArena';
import { richText, tr } from '../../../lib/i18n';
import { useMemo, useState } from 'react';
import { Board, MatchOptions, useComputerTurn, useMatchOptions } from './Board';
import { promotions } from './chess';
import { owner } from './geometry';
import { formations, facingGenerals, type Formation } from './janggi';
import { computerPlacement, discResult, newOthello, placeDisc, placements } from './othello';
import {
  checked,
  computerMove,
  legalMoves,
  newPosition,
  passJanggi,
  playMove,
  royalResult,
  sideName,
  type Move,
  type RoyalGame,
} from './royal';
import './boards.css';

const formationNames = {
  마상상마: 'games.board.horseElephantElephantHorse',
  상마마상: 'games.board.elephantHorseHorseElephant',
  마상마상: 'games.board.horseElephantHorseElephant',
  상마상마: 'games.board.elephantHorseElephantHorse',
} as const;
const chessName: Record<string, string> = {
  get k() {
    return tr('games.board.king');
  },
  get q() {
    return tr('games.board.queen');
  },
  get r() {
    return tr('games.board.rook');
  },
  get b() {
    return tr('games.board.bishop');
  },
  get n() {
    return tr('games.board.knight');
  },
  get p() {
    return tr('games.board.pawn');
  },
};
const chessGlyph: Record<string, string> = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
  P: '♙',
  k: '♚',
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};
const janggiGlyph: Record<string, string> = {
  K: '楚',
  k: '漢',
  r: '車',
  c: '包',
  n: '馬',
  b: '象',
  a: '士',
  P: '卒',
  p: '兵',
};
const janggiName: Record<string, string> = {
  get k() {
    return tr('games.board.general');
  },
  get r() {
    return tr('games.board.chariot');
  },
  get c() {
    return tr('games.board.cannon');
  },
  get n() {
    return tr('games.board.horse');
  },
  get b() {
    return tr('games.board.elephant');
  },
  get a() {
    return tr('games.board.guard');
  },
  get P() {
    return tr('games.board.choSoldier');
  },
  get p() {
    return tr('games.board.hanSoldier');
  },
};

function RoyalBoard({ game, active }: { game: RoyalGame; active: boolean }) {
  const chess = game === 'chess';
  const [cho, setCho] = useState<Formation>('마상상마'),
    [han, setHan] = useState<Formation>('마상상마');
  const [state, setState] = useState(() => newPosition(game));
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState<Move | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const options = useMatchOptions();
  const moves = useMemo(() => legalMoves(state), [state]);
  const result = royalResult(state, moves);
  const turn = sideName(game, state.turn);
  const inCheck = checked(state);
  const facing = !chess && facingGenerals(state.board);
  const cpu = options.computer && state.turn === 'second';
  function commit(move: Move) {
    setState(playMove(state, move));
    setLast(move.to);
    setPending(null);
    setSelected(null);
  }
  function pass() {
    setState(passJanggi(state));
    setLast(null);
    setSelected(null);
  }
  useComputerTurn(active && cpu && !result, state, () => {
    const best = computerMove(state, moves, options.difficulty);
    if (best) commit(best);
    else if (!chess) pass();
  });
  function choose(square: number) {
    if (!active || result || cpu || pending) return;
    if (owner(state.board[square]) === state.turn) {
      setSelected(square === selected ? null : square);
      return;
    }
    const move = moves.find((m) => m.from === selected && m.to === square);
    if (!move) return;
    if (chess && state.board[move.from].toLowerCase() === 'p' && (square < 8 || square >= 56))
      setPending(move);
    else commit(move);
  }
  function reset(first = cho, second = han) {
    setState(newPosition(game, first, second));
    setLast(null);
    setSelected(null);
    setPending(null);
  }
  const cells = state.board.map((p) => {
    const side = owner(p);
    if (!side) return { label: tr('games.gamePane.emptyCell') };
    const kind = p.toLowerCase();
    const piece = chess ? chessName[kind] : (janggiName[p] ?? janggiName[kind]);
    return {
      label: sideName(game, side) + ' ' + piece,
      glyph: chess ? chessGlyph[p] : (janggiGlyph[p] ?? janggiGlyph[kind]),
      side,
    };
  });
  const status =
    result ??
    [
      tr('games.board.toMove', { side: turn }),
      cpu ? tr('games.board.computer') : '',
      inCheck ? (chess ? tr('games.board.chessCheck') : tr('games.board.janggiCheck')) : '',
      facing ? tr('games.board.facingGenerals') : '',
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <section className="game-layout strategy-match">
      <GameArena ratio={chess ? 1 : 0.9}>
        <Board
          game={game}
          name={chess ? tr('games.board.chess') : tr('games.board.janggi')}
          cells={cells}
          selected={selected}
          last={last}
          targets={cpu || result ? [] : moves.filter((m) => m.from === selected).map((m) => m.to)}
          choose={choose}
        />
      </GameArena>
      <div className="game-interface">
        <footer className="game-footer">
          {pending && (
            <fieldset>
              <legend>{tr('games.board.promotion')}</legend>
              {promotions.map((p) => (
                <button key={p} onClick={() => commit({ ...pending, promotion: p })}>
                  {chessName[p]}
                </button>
              ))}
            </fieldset>
          )}
          <button onClick={() => reset()}>{tr('games.survivorGame.restart')}</button>
          {!chess && (
            <button disabled={!!result || cpu || inCheck} onClick={pass}>
              {facing ? tr('games.board.acceptDraw') : tr('games.board.pass')}
            </button>
          )}
        </footer>
        <p className="strategy-status" role="status">
          {status}
        </p>
        <aside className="game-tools strategy-guide">
          <MatchOptions {...options} />
          <p>{tr('games.board.selectPiece')}</p>
          {chess ? (
            <details>
              <summary>{tr('games.board.chessRules')}</summary>
              <p>{tr('games.board.chessMovement')}</p>
              <p>{tr('games.board.chessDraws')}</p>
            </details>
          ) : (
            <>
              <details>
                <summary>{tr('games.board.janggiRules')}</summary>
                <p>{tr('games.board.janggiMovement')}</p>
                <p>{tr('games.board.janggiDraws')}</p>
              </details>
              {state.history.length === 1 && (
                <fieldset>
                  <legend>{tr('games.board.startingFormation')}</legend>
                  {([tr('games.board.cho'), tr('games.board.han')] as const).map((team, i) => (
                    <label key={team}>
                      {team}{' '}
                      <select
                        aria-label={tr('games.board.formation', { side: team })}
                        value={i ? han : cho}
                        onChange={(e) => {
                          const f = e.target.value as Formation;
                          if (i) {
                            setHan(f);
                            reset(cho, f);
                          } else {
                            setCho(f);
                            reset(f, han);
                          }
                        }}
                      >
                        {formations.map((f) => (
                          <option key={f} value={f}>
                            {tr(formationNames[f])}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </fieldset>
              )}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
function OthelloBoard({ active }: { active: boolean }) {
  const [state, setState] = useState(newOthello);
  const options = useMatchOptions();
  const [last, setLast] = useState<number | null>(null);
  const squares = useMemo(() => placements(state.board, state.turn), [state]);
  const { black, white, result } = discResult(state);
  const cpu = options.computer && state.turn === 'second';
  function place(sq: number) {
    const next = placeDisc(state, sq);
    if (next !== state) {
      setState(next);
      setLast(sq);
    }
  }
  useComputerTurn(active && cpu && !result, state, () => {
    const sq = computerPlacement(state, squares, options.difficulty);
    if (sq !== undefined) place(sq);
  });
  const name = (s: string) => (s === 'first' ? tr('games.board.black') : tr('games.board.white'));
  return (
    <section className="game-layout strategy-match">
      <GameArena>
        <Board
          game="othello"
          name={tr('games.board.othello')}
          last={last}
          targets={cpu ? [] : squares}
          cells={state.board.map((side) =>
            side
              ? { label: name(side) + tr('games.board.disc'), glyph: '●', side }
              : { label: tr('games.gamePane.emptyCell') },
          )}
          choose={(sq) => {
            if (active && !cpu) place(sq);
          }}
        />
      </GameArena>
      <div className="game-interface">
        <footer className="game-footer">
          <button
            onClick={() => {
              setState(newOthello());
              setLast(null);
            }}
          >
            {tr('games.survivorGame.restart')}
          </button>
        </footer>
        <p className="strategy-status" role="status">
          {result ??
            [
              state.skipped && name(state.skipped) + tr('games.board.mustPass'),
              tr('games.board.toMove', { side: name(state.turn) }),
              cpu && tr('games.board.computer'),
            ]
              .filter(Boolean)
              .join(' · ')}{' '}
          <span>{richText('games.board.discCount', { black: black, white: white })}</span>
        </p>
        <aside className="game-tools strategy-guide">
          <MatchOptions {...options} />
          <p>{tr('games.board.othelloInstructions')}</p>
          <details>
            <summary>{tr('games.board.othelloRules')}</summary>
            <p>{tr('games.board.othelloMovement')}</p>
          </details>
        </aside>
      </div>
    </section>
  );
}
export function BoardGames({ game, active }: { game: RoyalGame | 'othello'; active: boolean }) {
  return game === 'othello' ? (
    <OthelloBoard active={active} />
  ) : (
    <RoyalBoard key={game} game={game} active={active} />
  );
}

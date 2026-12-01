import { useMemo, useState } from 'react';
import { Board, MatchOptions, useComputerTurn } from './Board';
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

const chessName: Record<string, string> = {
  k: '킹',
  q: '퀸',
  r: '룩',
  b: '비숍',
  n: '나이트',
  p: '폰',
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
  k: '궁',
  r: '차',
  c: '포',
  n: '마',
  b: '상',
  a: '사',
  P: '졸',
  p: '병',
};

function RoyalBoard({ game, active }: { game: RoyalGame; active: boolean }) {
  const chess = game === 'chess';
  const [cho, setCho] = useState<Formation>('마상상마'),
    [han, setHan] = useState<Formation>('마상상마');
  const [state, setState] = useState(() => newPosition(game));
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState<Move | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const [computer, setComputer] = useState(true);
  const moves = useMemo(() => legalMoves(state), [state]);
  const result = royalResult(state, moves);
  const turn = sideName(game, state.turn);
  const inCheck = checked(state);
  const facing = !chess && facingGenerals(state.board);
  const cpu = computer && state.turn === 'second';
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
    const best = computerMove(state, moves);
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
    if (!side) return { label: '빈칸' };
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
      turn + ' 차례',
      cpu ? '컴퓨터' : '',
      inCheck ? (chess ? '체크' : '장군') : '',
      facing ? '빅장' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <section className="strategy-match">
      <MatchOptions computer={computer} setComputer={setComputer} restart={() => reset()} />
      <p className="strategy-status" role="status">
        {status}
      </p>
      <div className="strategy-stage">
        <Board
          game={game}
          name={chess ? '체스' : '장기'}
          cells={cells}
          selected={selected}
          last={last}
          targets={cpu || result ? [] : moves.filter((m) => m.from === selected).map((m) => m.to)}
          choose={choose}
        />
        <aside className="strategy-guide">
          {pending && (
            <fieldset>
              <legend>승격할 기물</legend>
              {promotions.map((p) => (
                <button key={p} onClick={() => commit({ ...pending, promotion: p })}>
                  {chessName[p]}
                </button>
              ))}
            </fieldset>
          )}
          <p>
            말을 고르면 갈 수 있는 곳이 표시됩니다. 방향키로 이동하고 Enter로 선택할 수 있습니다.
          </p>
          {chess ? (
            <details>
              <summary>체스 규칙</summary>
              <p>
                상대 킹이 체크를 피할 수 없으면 승리합니다. 캐슬링은 킹을 두 칸 옮겨 두세요. 폰이
                끝줄에 닿으면 승격할 기물을 고릅니다.
              </p>
              <p>
                같은 국면이 세 번 나오거나 폰 이동·잡기 없이 양쪽이 50수씩 두면 자동 무승부입니다.
              </p>
            </details>
          ) : (
            <>
              <details>
                <summary>장기 규칙</summary>
                <p>
                  포는 포 이외의 말 하나를 넘어 움직이며 상대 포를 잡을 수 없습니다. 마와 상의
                  길목이 막히면 이동할 수 없습니다.
                </p>
                <p>
                  장군을 받지 않았을 때 한 수 쉴 수 있습니다. 빅장은 두 궁 사이를 막거나 궁을 옮겨
                  풀 수 있고, 수락하면 무승부입니다. 연속으로 한 수씩 쉬거나 같은 국면이 세 번
                  나오면 무승부입니다.
                </p>
              </details>
              {state.history.length === 1 && (
                <fieldset>
                  <legend>시작 차림</legend>
                  {(['초', '한'] as const).map((team, i) => (
                    <label key={team}>
                      {team}{' '}
                      <select
                        aria-label={team + ' 차림'}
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
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </fieldset>
              )}
              <button disabled={!!result || cpu || inCheck} onClick={pass}>
                {facing ? '빅장 수락' : '한 수 쉼'}
              </button>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
function OthelloBoard({ active }: { active: boolean }) {
  const [state, setState] = useState(newOthello);
  const [computer, setComputer] = useState(true);
  const [last, setLast] = useState<number | null>(null);
  const squares = useMemo(() => placements(state.board, state.turn), [state]);
  const { black, white, result } = discResult(state);
  const cpu = computer && state.turn === 'second';
  function place(sq: number) {
    const next = placeDisc(state, sq);
    if (next !== state) {
      setState(next);
      setLast(sq);
    }
  }
  useComputerTurn(active && cpu && !result, state, () => {
    const sq = computerPlacement(state, squares);
    if (sq !== undefined) place(sq);
  });
  const name = (s: string) => (s === 'first' ? '흑' : '백');
  return (
    <section className="strategy-match">
      <MatchOptions
        computer={computer}
        setComputer={setComputer}
        restart={() => {
          setState(newOthello());
          setLast(null);
        }}
      />
      <p className="strategy-status" role="status">
        {result ??
          [
            state.skipped && name(state.skipped) + ' 착수 불가',
            name(state.turn) + ' 차례',
            cpu && '컴퓨터',
          ]
            .filter(Boolean)
            .join(' · ')}{' '}
        <span>
          흑 {black} · 백 {white}
        </span>
      </p>
      <div className="strategy-stage">
        <Board
          game="othello"
          name="오델로"
          last={last}
          targets={cpu ? [] : squares}
          cells={state.board.map((side) =>
            side ? { label: name(side) + '돌', glyph: '●', side } : { label: '빈칸' },
          )}
          choose={(sq) => {
            if (active && !cpu) place(sq);
          }}
        />
        <aside className="strategy-guide">
          <p>
            점을 고르면 사이에 끼인 상대 돌이 모두 뒤집힙니다. 방향키와 Enter로도 둘 수 있습니다.
          </p>
          <details>
            <summary>오델로 규칙</summary>
            <p>
              가로·세로·대각선으로 상대 돌을 하나 이상 감싸야 합니다. 둘 곳이 없으면 자동으로 차례를
              넘깁니다. 양쪽 모두 둘 곳이 없을 때 돌이 더 많은 쪽이 이깁니다.
            </p>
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

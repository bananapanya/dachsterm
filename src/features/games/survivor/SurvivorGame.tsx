import { SurvivorPad, SurvivorLoadout } from './SurvivorControls';
import { richText, tr } from '../../../lib/i18n';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { useTheme } from '../../../themes/useTheme';
import { ABILITIES, EVOLUTIONS, MAX_LEVEL, WEAPONS, xpToNextLevel } from './content';
import { SurvivorAudio } from './audio';
import { SurvivorController } from './controller';
import { drawSurvivor, loadSurvivorAtlas } from './renderer';
import { SurvivorHub } from './SurvivorHub';
import './survivor.css';

const movement: Record<string, [number, number]> = {
  w: [0, -1],
  ArrowUp: [0, -1],
  s: [0, 1],
  ArrowDown: [0, 1],
  a: [-1, 0],
  ArrowLeft: [-1, 0],
  d: [1, 0],
  ArrowRight: [1, 0],
};
const time = (ticks: number) =>
  `${Math.floor(ticks / 3600)}:${String(Math.floor(ticks / 60) % 60).padStart(2, '0')}`;
const subscribeMotion = (fn: () => void) => {
  const query = matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener('change', fn);
  return () => query.removeEventListener('change', fn);
};
export type SurvivorCloseRegistration = (close: (() => boolean) | null) => void;

export function SurvivorGame({
  active,
  registerClose,
  controller: provided,
}: {
  active: boolean;
  registerClose?: SurvivorCloseRegistration;
  controller?: SurvivorController;
}) {
  const [controller] = useState(() => provided ?? new SurvivorController());
  const revision = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const profile = useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot);
  const [audio] = useState(() => new SurvivorAudio());
  const [input] = useState(() => ({
    held: new Set<string>(),
    keys: new Set<string>(),
    pointers: new Map<number, readonly [number, number]>(),
  }));
  const [temporaryMuted, setTemporaryMuted] = useState(true);
  const theme = useTheme();
  const systemReduced = useSyncExternalStore(
    subscribeMotion,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const reduced =
    profile.profile.settings.motion === 'reduced' ||
    (profile.profile.settings.motion === 'system' && systemReduced);
  const muted = controller.session.temporary ? temporaryMuted : profile.profile.settings.muted;
  const root = useRef<HTMLElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const previousActive = useRef(active);
  const atlasRef = useRef<HTMLImageElement | null>(null);
  const run = controller.inHub ? null : controller.session.run;
  const phase = run?.phase ?? 'hub',
    choiceId = run?.choice?.id;
  const choice = run?.choice,
    stageIndex = run?.stage.index ?? 1;
  const clearMovement = () => {
    input.keys.clear();
    input.pointers.clear();
  };
  const gesture = () => audio.unlock(muted);

  useEffect(() => controller.mount(), [controller]);
  useEffect(() => {
    registerClose?.(controller.close);
    return () => registerClose?.(null);
  }, [controller, registerClose]);
  useEffect(() => {
    const pause = () => {
      input.keys.clear();
      input.pointers.clear();
      input.held.clear();
      audio.stop();
      controller.pause();
    };
    const visibility = () => {
      if (document.hidden) pause();
    };
    const up = (e: globalThis.KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      input.keys.delete(key);
      input.held.delete(key);
    };
    const release = (e: PointerEvent) => input.pointers.delete(e.pointerId);
    window.addEventListener('blur', pause);
    window.addEventListener('pagehide', pause);
    document.addEventListener('freeze', pause);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('keyup', up);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('blur', pause);
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('freeze', pause);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('keyup', up);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      audio.dispose();
    };
  }, [controller, audio, input]);
  useEffect(() => {
    if (!active) {
      input.keys.clear();
      input.pointers.clear();
      input.held.clear();
      audio.stop();
      controller.pause();
    }
  }, [active, controller, input, audio]);
  useLayoutEffect(() => {
    const reentered = active && !previousActive.current;
    previousActive.current = active;
    if (phase !== 'playing') {
      input.keys.clear();
      input.pointers.clear();
    }
    if (!active) return;
    if (phase === 'paused' && !reentered && !root.current?.contains(document.activeElement)) return;
    if (phase === 'playing') canvas.current?.focus({ preventScroll: true });
    else if (phase === 'hub')
      root.current
        ?.querySelector<HTMLElement>('.survivor-hub button:not(:disabled)')
        ?.focus({ preventScroll: true });
    else
      panel.current
        ?.querySelector<HTMLElement>('button:not(:disabled)')
        ?.focus({ preventScroll: true });
  }, [phase, choiceId, active, input, profile.mode]);
  useEffect(() => {
    if (!active || phase === 'hub') return;
    const field = canvas.current,
      current = controller.session.run;
    if (!field || !current) return;
    let frame = 0,
      last = performance.now(),
      stopped = false;
    const draw = () => {
      if (!stopped) drawSurvivor(field, current, theme, atlas, reduced);
    };
    const atlas = (atlasRef.current ??= loadSurvivorAtlas(draw));
    atlas.onload = draw;
    const resize = new ResizeObserver(draw);
    resize.observe(field);
    const tick = (now: number) => {
      // Suspend/resume and a stalled WebView can omit blur/visibility events.
      // Pause before advancing any catch-up ticks and discard all held input.
      if (
        now - last >= 1000 ||
        document.hidden ||
        !root.current?.contains(document.activeElement)
      ) {
        input.keys.clear();
        input.pointers.clear();
        input.held.clear();
        controller.pause();
        audio.stop();
        return;
      }
      let x = 0,
        y = 0;
      for (const key of input.keys) {
        x += movement[key]?.[0] ?? 0;
        y += movement[key]?.[1] ?? 0;
      }
      for (const vector of input.pointers.values()) {
        x += vector[0];
        y += vector[1];
      }
      controller.frame((now - last) / 1000, now, {
        moveX: Math.max(-1, Math.min(1, x)),
        moveY: Math.max(-1, Math.min(1, y)),
      });
      last = now;
      audio.observe(current, !muted);
      draw();
      if (current.phase === 'playing') frame = requestAnimationFrame(tick);
    };
    draw();
    if (phase === 'playing') frame = requestAnimationFrame(tick);
    else if (phase !== 'choosing') audio.stop();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      atlas.onload = null;
    };
  }, [active, phase, controller, input, audio, muted, theme, reduced]);
  // Rerolls and paused theme changes do not start the simulation.
  useEffect(() => {
    if (muted) audio.stop();
  }, [muted, audio]);

  const toggleMute = () => {
    if (controller.session.temporary) {
      setTemporaryMuted(!muted);
      if (muted) audio.unlock(false);
      else audio.stop();
      return;
    }
    const p = controller.store.getSnapshot().profile;
    if (controller.store.settings({ ...p.settings, muted: !muted }, p.revision)) {
      if (muted) audio.unlock(false);
      else audio.stop();
    } else controller.pause();
  };
  const choose = (id: string) => {
    if (choice && run) {
      gesture();
      controller.choose(choice.id, id);
      audio.observe(run, !muted);
    }
  };
  const resume = () => {
    gesture();
    controller.resume();
  };
  const start = (rev: number, temporary = false) => {
    if (controller.start(rev, temporary)) {
      audio.reset();
      gesture();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (
      !active ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.nativeEvent.isComposing ||
      (e.target instanceof HTMLElement &&
        (e.target.matches('input,select,textarea') || e.target.isContentEditable))
    )
      return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (key === 'Escape') {
      clearMovement();
      audio.stop();
      controller.pause();
      return;
    }
    const action = ['Enter', ' ', '1', '2', '3', 'r', 'p', 'm'].includes(key);
    if (!movement[key] && !action) return;
    e.preventDefault();
    e.stopPropagation();
    const held = input.held.has(key);
    input.held.add(key);
    if (e.repeat || held) return;
    gesture();
    if (key === 'm') {
      toggleMute();
      return;
    }
    if (key === 'p' && run) {
      if (phase === 'paused') resume();
      else controller.pause();
      return;
    }
    if (phase === 'choosing' && run?.choice) {
      if (key === 'r') controller.reroll(run.choice.id);
      if (/^[123]$/.test(key)) {
        const card = run.choice.cards[Number(key) - 1];
        if (card) choose(card.id);
      }
      if (movement[key]) {
        const cards = Array.from(
          panel.current?.querySelectorAll<HTMLButtonElement>('.survivor-card') ?? [],
        );
        const at = cards.indexOf(document.activeElement as HTMLButtonElement);
        cards[
          (at + (movement[key][0] + movement[key][1] > 0 ? 1 : -1) + cards.length) % cards.length
        ]?.focus();
      }
    } else if (phase === 'playing' && movement[key]) input.keys.add(key);
    if (key === 'Enter' || key === ' ') {
      if (e.target instanceof HTMLButtonElement) e.target.click();
      else if (phase === 'paused') resume();
      else if (phase === 'stageClear' && run) controller.next(stageIndex);
    }
  };
  const settlement = profile.profile.settlements.find((s) => s.runId === controller.session.runId);
  const firstBossGold =
    settlement?.firstBossGold ??
    (run?.bossesDefeated && !profile.profile.firstBossRewarded ? 30 : 0);
  const boss = run?.enemies.find((e) => e.kind === 'boss');
  const weapons =
    run?.weapons.map(
      (w) =>
        `${w.evolved ? Object.values(EVOLUTIONS).find((e) => e.weapon === w.id)?.name : WEAPONS[w.id].name} ${w.rank}${w.evolved ? tr('games.survivorGame.evolution') : ''}`,
    ) ?? [];
  const abilities = run?.abilities.map((a) => `${ABILITIES[a.id].name} ${a.rank}`) ?? [];
  return (
    <section
      ref={root}
      className="survivor-game"
      aria-label={tr('games.survivorGame.dachsSurvivor')}
      data-phase={phase}
      data-revision={revision}
      data-motion={reduced ? 'reduced' : 'full'}
      onKeyDownCapture={onKey}
      onKeyUpCapture={(e) => {
        if (
          (e.key === ' ' || e.key === 'Enter') &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          e.target instanceof HTMLButtonElement
        )
          e.preventDefault();
      }}
      onClickCapture={(e) => {
        if (e.detail > 1 && (e.target as HTMLElement).closest('button')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          clearMovement();
          audio.stop();
          controller.pause();
        }
      }}
    >
      {!run ? (
        <>
          <p className="survivor-intro">{tr('games.survivorGame.surviveInTheForestAnd')}</p>
          <SurvivorHub
            store={controller.store}
            onStart={(rev) => start(rev)}
            onTemporaryStart={() => start(0, true)}
          />
        </>
      ) : (
        <>
          <div className="survivor-hud" aria-label={tr('games.survivorGame.battleInfo')}>
            <div>
              <strong>{richText('games.survivorGame.stage', { index: run.stage.index })}</strong>
              <span>
                {run.stage.phase === 'wave'
                  ? tr('games.survivorGame.timeRemainingSeconds', {
                      value1: Math.max(0, Math.ceil((3600 - run.stage.waveTicks) / 60)),
                    })
                  : run.stage.phase === 'bossWarning'
                    ? tr('games.survivorGame.bossAlert')
                    : tr('games.survivorGame.bossFight', { value1: time(run.stage.bossTicks) })}
              </span>
            </div>
            <div>
              <label htmlFor="survivor-hp">
                HP {Math.ceil(run.player.hp)} / {run.player.stats.maxHp}
              </label>
              <progress id="survivor-hp" max={run.player.stats.maxHp} value={run.player.hp} />
            </div>
            <div>
              <label htmlFor="survivor-xp">
                {richText('games.survivorGame.level', {
                  level: run.level,
                  value2:
                    run.level === MAX_LEVEL
                      ? 'MAX'
                      : `XP ${Math.floor(run.xp)} / ${xpToNextLevel(run.level)}`,
                })}
              </label>
              <progress
                id="survivor-xp"
                max={run.level === MAX_LEVEL ? 1 : xpToNextLevel(run.level)}
                value={run.level === MAX_LEVEL ? 1 : run.xp}
              />
            </div>
            <div>
              <span>
                {richText('games.survivorGame.thisRoundCollectBoss', {
                  value1: Math.floor(run.gold),
                  bossRewardGold: run.bossRewardGold,
                })}
              </span>
              <span>
                {richText('games.survivorGame.permanentBalanceKilled', {
                  gold: profile.profile.gold,
                  kills: run.kills,
                })}
              </span>
            </div>
          </div>
          {controller.session.temporary && (
            <p role="status">{tr('games.survivorGame.temporaryPlayNoRewardsOr')}</p>
          )}
          {(controller.saveFailed || profile.error) && (
            <div className="survivor-save-error" role="alert">
              <p>
                {richText('games.survivorGame.maintainsCurrentResult', {
                  value1: profile.error ?? tr('games.survivorGame.failedToSaveAndPaused'),
                })}
              </p>
              <button onClick={controller.retry}>{tr('games.survivorGame.retrySave')}</button>
            </div>
          )}
          <div className="survivor-field">
            <canvas
              ref={canvas}
              tabIndex={phase === 'playing' ? 0 : -1}
              aria-label={tr('games.survivorGame.survivorBattlefieldMoveWithWasd')}
              role="img"
              data-tick={run.tick}
              data-x={Math.round(run.player.x)}
              data-y={Math.round(run.player.y)}
              onPointerDown={() => canvas.current?.focus({ preventScroll: true })}
            />
            {boss && (
              <div className="survivor-boss">
                <label htmlFor="survivor-boss-hp">
                  {richText('games.survivorGame.forestTyrantHp', {
                    value1: Math.ceil(boss.hp),
                    maxHp: boss.maxHp,
                  })}
                </label>
                <progress id="survivor-boss-hp" value={boss.hp} max={boss.maxHp} />
              </div>
            )}
            {run.stage.phase === 'bossWarning' && (
              <p className="survivor-warning" role="status">
                {tr('games.survivorGame.theForestTyrantIsApproaching')}
              </p>
            )}
            {phase !== 'playing' && (
              <div
                className={
                  phase === 'choosing' ? 'survivor-panel survivor-choice' : 'survivor-panel'
                }
                ref={panel}
                role="group"
                aria-label={
                  phase === 'choosing'
                    ? tr('games.survivorGame.selectGrowthCard')
                    : phase === 'paused'
                      ? tr('games.survivorGame.pause')
                      : phase === 'stageClear'
                        ? tr('games.survivorGame.stagePassed')
                        : tr('games.survivorGame.challengeResult')
                }
              >
                {phase === 'choosing' && run.choice && (
                  <>
                    <header className="survivor-choice-heading">
                      <h2>
                        {richText('games.survivorGame.levelGrowthSelection', { level: run.level })}
                      </h2>
                      <span>
                        {run.pendingChoices > 1
                          ? tr('games.survivorGame.remainingSelectionsTimes', {
                              pendingChoices: run.pendingChoices,
                            })
                          : tr('games.survivorGame.battlePaused')}
                      </span>
                    </header>
                    <div className="survivor-cards" key={run.choice.id}>
                      {run.choice.cards.map((card, i) => (
                        <button
                          className="survivor-card"
                          data-kind={card.kind}
                          key={card.id}
                          onClick={() => choose(card.id)}
                          disabled={controller.saveFailed}
                        >
                          <small>
                            <kbd>{i + 1}</kbd>{' '}
                            {
                              {
                                weapon: tr('games.survivorGame.weapon'),
                                ability: tr('games.survivorGame.sustainAbility'),
                                evolution: tr('games.survivorGame.evolution2'),
                                reward: tr('games.survivorGame.immediateReward'),
                              }[card.kind]
                            }
                          </small>
                          <strong>{card.name}</strong>
                          {(card.kind === 'weapon' || card.kind === 'ability') && (
                            <span>
                              {card.fromRank
                                ? tr('games.survivorGame.rank', {
                                    fromRank: card.fromRank,
                                    toRank: card.toRank,
                                  })
                                : tr('games.survivorGame.newRank1')}
                            </span>
                          )}
                          <span className="survivor-card-stats">
                            {card.effects.map((effect) => (
                              <span key={effect.label}>
                                {effect.label}{' '}
                                <b>
                                  {(card.fromRank > 0 ||
                                    card.kind === 'reward' ||
                                    effect.before !== 0) &&
                                    `${Number(effect.before.toFixed(2))}${effect.unit} → `}
                                  {Number(effect.after.toFixed(2))}
                                  {effect.unit}
                                </b>
                              </span>
                            ))}
                          </span>
                          {card.kind === 'evolution' && (
                            <span>{tr('games.survivorGame.conditionMetAccumulated3Minutes')}</span>
                          )}
                        </button>
                      ))}
                    </div>
                    <div className="survivor-choice-footer">
                      <span>
                        {tr('games.survivorGame.moveWithArrowKeysSelect')}
                        <small>{tr('games.survivorGame.youMayDrawTheSame')}</small>
                      </span>
                      <button
                        disabled={controller.saveFailed || !run.rerolls}
                        onClick={() => controller.reroll(choiceId!)}
                      >
                        {richText('games.survivorGame.drawAgainRTimes', { rerolls: run.rerolls })}
                      </button>
                    </div>
                  </>
                )}
                {phase === 'paused' && (
                  <>
                    <h2>{tr('games.survivorGame.pause')}</h2>
                    <p>{tr('games.survivorGame.movementAttackCardAndTime')}</p>
                    <button disabled={controller.saveFailed} onClick={resume}>
                      {tr('games.survivorGame.resume')}
                    </button>
                    <button onClick={() => controller.finish('abandoned')}>
                      {tr('games.survivorGame.giveUpChallengeAndSettle')}
                    </button>
                    <p>{tr('games.survivorGame.wasdOrArrowKeysMove')}</p>
                    <p>{tr('games.survivorGame.sections369Must')}</p>
                    <p>{tr('games.survivorGame.evolution3MinutesOfCumulative')}</p>
                  </>
                )}
                {phase === 'stageClear' && (
                  <>
                    <h2>
                      {richText('games.survivorGame.passedStage', { index: run.stage.index })}
                    </h2>
                    <p>
                      {richText('games.survivorGame.hpCumulativeBossRewardGold', {
                        value1: Math.ceil(run.player.hp),
                        maxHp: run.player.stats.maxHp,
                        bossRewardGold: run.bossRewardGold,
                      })}
                    </p>
                    <p>{tr('games.survivorGame.levelEquipmentHpAndDrops')}</p>
                    <button
                      disabled={controller.saveFailed}
                      onClick={() => {
                        gesture();
                        controller.next(stageIndex);
                      }}
                    >
                      {richText('games.survivorGame.nextStage', { value1: run.stage.index + 1 })}
                    </button>
                    <button
                      disabled={controller.saveFailed}
                      onClick={() => controller.finish('retired', stageIndex)}
                    >
                      {tr('games.survivorGame.settleAndReturnToShelter')}
                    </button>
                  </>
                )}
                {phase === 'result' && (
                  <>
                    <h2>
                      {run.result === 'defeat'
                        ? tr('games.survivorGame.fellInTheForest')
                        : run.result === 'retired'
                          ? tr('games.survivorGame.challengeCompleted')
                          : tr('games.survivorGame.challengeAbandoned')}
                    </h2>
                    <p>
                      {richText('games.survivorGame.highestPassedHighestReachedFights', {
                        highestCompletedStage: run.highestCompletedStage,
                        highestReachedStage: run.highestReachedStage,
                        value3: time(run.tick),
                        bossesDefeated: run.bossesDefeated,
                      })}
                    </p>
                    <p>
                      {richText('games.survivorGame.levelKilled', {
                        level: run.level,
                        kills: run.kills,
                      })}
                    </p>
                    <p>
                      {richText('games.survivorGame.collectBossFirstBossGold', {
                        value1: Math.floor(run.gold),
                        bossRewardGold: run.bossRewardGold,
                        firstBossGold,
                        value4: Math.floor(run.gold) + run.bossRewardGold + firstBossGold,
                      })}
                    </p>
                    <p>
                      {controller.session.temporary
                        ? tr('games.survivorGame.temporaryPlayNoPayment')
                        : controller.session.settled
                          ? tr('games.survivorGame.settlementSavedActualPaymentTotal', {
                              value1: settlement?.creditedGold ?? 0,
                              gold: profile.profile.gold,
                            })
                          : tr('games.survivorGame.settlementSavingPendingYouCan')}
                    </p>
                    <button
                      disabled={!controller.session.settled}
                      onClick={() => start(profile.profile.revision, controller.session.temporary)}
                    >
                      {tr('games.survivorGame.restart')}
                    </button>
                    <button disabled={!controller.session.settled} onClick={controller.hub}>
                      {tr('games.survivorGame.shelter')}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <SurvivorLoadout weapons={weapons} abilities={abilities} />
          <div className="survivor-controls">
            <SurvivorPad
              playing={phase === 'playing'}
              pointers={input.pointers}
              pause={controller.pause}
              focus={() => {
                gesture();
                canvas.current?.focus({ preventScroll: true });
              }}
            />
            <div>
              <button onClick={toggleMute} aria-pressed={muted}>
                {richText('games.survivorGame.soundEffectM', {
                  value1: muted ? tr('games.survivorGame.off') : tr('games.survivorGame.on'),
                })}
              </button>
              <p>
                {richText('games.survivorGame.cumulativeFightsPausePEsc', {
                  value1: time(run.tick),
                })}
              </p>
              <p>{tr('games.survivorGame.goldTreatRedDashedLine')}</p>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

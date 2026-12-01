import { richText, tr } from '../../../lib/i18n';
import { useState, useSyncExternalStore } from 'react';
import {
  GOLD_CAP,
  UNLOCKS,
  UNLOCK_IDS,
  UPGRADES,
  UPGRADE_IDS,
  purchaseQuote,
  refundAmount,
  type Purchase,
} from './profile';
import { SurvivorProfileStore } from './profileStore';
import './hub.css';

/** Standalone hub; G.8.5 owns the tab/session lifetime and supplies start callbacks. */
export function SurvivorHub({
  store,
  onStart,
  onTemporaryStart,
}: {
  store: SurvivorProfileStore;
  onStart: (revision: number) => void;
  onTemporaryStart: () => void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const p = state.profile;
  const [refund, setRefund] = useState<{ revision: number; amount: number } | null>(null);
  const [retry, setRetry] = useState<(() => boolean) | null>(null);
  const [notice, setNotice] = useState('');
  const writable = state.mode === 'owner' && !p.checkpoint;
  const execute = (action: () => boolean, message: string) => {
    if (action()) {
      setRetry(null);
      setRefund(null);
      setNotice(message);
    } else {
      setRetry(() => action);
      setNotice(tr('games.survivorHub.changesNotSaved'));
    }
  };
  const purchase = (item: Purchase) =>
    execute(
      () => store.purchase(item, p.revision),
      tr('games.survivorHub.purchaseSavedWillApplyStarting'),
    );
  return (
    <section
      className="survivor-hub"
      aria-label={tr('games.survivorHub.dachsSurvivorShelter')}
      onKeyDownCapture={(e) => {
        if (
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          e.repeat &&
          (e.key === 'Enter' || e.key === ' ') &&
          e.target instanceof HTMLButtonElement
        )
          e.preventDefault();
      }}
    >
      <h2>{tr('games.survivorHub.dachsSurvivorShelter2')}</h2>
      <p>
        {richText('games.survivorHub.goldPrepareForUpgradeAnd', {
          value1: <strong data-testid="survivor-balance">{p.gold.toLocaleString()}</strong>,
        })}
      </p>
      <p role="status">{state.error ?? notice}</p>
      {state.mode === 'loading' && <p>{tr('games.survivorHub.checkingOwnership')}</p>}
      {state.mode === 'readonly' && (
        <p>
          {tr('games.survivorHub.inUseInAnotherWindow')}{' '}
          <button onClick={() => void store.connect()}>
            {tr('games.survivorHub.recheckOwnership')}
          </button>
        </p>
      )}
      {(state.mode === 'temporary' || state.mode === 'blocked' || (writable && state.error)) && (
        <div>
          <p>{tr('games.survivorHub.temporaryPlayStartsWithBase')}</p>
          <button onClick={onTemporaryStart}>
            {tr('games.survivorHub.temporaryPlayWithoutSaving')}
          </button>
        </div>
      )}
      {state.mode === 'owner' && p.checkpoint && (
        <p>
          {tr('games.survivorHub.previousSessionsSettlementRemains')}{' '}
          <button onClick={() => store.recover()}>
            {tr('games.survivorHub.retrySavingSettlement')}
          </button>
        </p>
      )}
      {retry && writable && (
        <button onClick={() => execute(retry, tr('games.survivorHub.changesSaved'))}>
          {tr('games.survivorHub.retrySave')}
        </button>
      )}
      <button disabled={!writable} onClick={() => onStart(p.revision)}>
        {tr('games.survivorHub.startNewChallenge')}
      </button>
      <h3>{tr('games.survivorHub.permanentUpgrade')}</h3>
      <div className="survivor-shop">
        {UPGRADE_IDS.map((id) => {
          const spec = UPGRADES[id],
            q = purchaseQuote(p, { kind: 'upgrade', id });
          return (
            <article key={id} aria-label={spec.name}>
              <h4>
                {spec.name}{' '}
                <small>
                  {q.rank}/{spec.costs.length}
                </small>
              </h4>
              <p>
                {spec.effect} +{q.rank * spec.perRank}%
                {q.cost !== undefined && ` → +${(q.rank + 1) * spec.perRank}%`}
              </p>
              <p>
                {q.cost === undefined
                  ? tr('games.survivorHub.maximumLevel')
                  : tr('games.survivorHub.goldPurchaseCosts', {
                      cost: q.cost,
                      value2:
                        q.balanceAfter < 0
                          ? tr('games.survivorHub.insufficientBalance')
                          : tr('games.survivorHub.gold', {
                              value1: q.balanceAfter.toLocaleString(),
                            }),
                    })}
              </p>
              <button
                disabled={!writable || !q.available}
                onClick={(e) => {
                  if (e.detail <= 1) purchase({ kind: 'upgrade', id });
                }}
              >
                {richText('games.survivorHub.upgrade', { name: spec.name })}
              </button>
            </article>
          );
        })}
      </div>
      <h3>{tr('games.survivorHub.unlockWeaponAndRedraw')}</h3>
      <div className="survivor-shop">
        {UNLOCK_IDS.map((id) => {
          const spec = UNLOCKS[id],
            q = purchaseQuote(p, { kind: 'unlock', id });
          return (
            <article key={id} aria-label={spec.name}>
              <h4>{spec.name}</h4>
              <p>{spec.effect}</p>
              <p>
                {q.rank
                  ? tr('games.survivorHub.unlocked')
                  : tr('games.survivorHub.goldPurchaseCosts', {
                      cost: spec.cost,
                      value2:
                        q.balanceAfter < 0
                          ? tr('games.survivorHub.insufficientBalance')
                          : tr('games.survivorHub.gold', {
                              value1: q.balanceAfter.toLocaleString(),
                            }),
                    })}
              </p>
              <button
                disabled={!writable || !q.available}
                onClick={(e) => {
                  if (e.detail <= 1) purchase({ kind: 'unlock', id });
                }}
              >
                {richText('games.survivorHub.unlock', { name: spec.name })}
              </button>
            </article>
          );
        })}
      </div>
      <p>{tr('games.survivorHub.weaponsAreEquippedUsingChallenge')}</p>
      <button
        disabled={!writable || !UPGRADE_IDS.some((id) => p.upgrades[id].rank)}
        onClick={() => setRefund({ revision: p.revision, amount: refundAmount(p) })}
      >
        {tr('games.survivorHub.fullRefundForPermanentEnhancement')}
      </button>
      {refund && (
        <div
          className="survivor-refund"
          role="group"
          aria-label={tr('games.survivorHub.refundConfirmation')}
        >
          <p>
            {richText('games.survivorHub.resetAll4UpgradesAnd', {
              value1: refund.amount.toLocaleString(),
              value2: Math.min(GOLD_CAP, p.gold + refund.amount).toLocaleString(),
              value3: GOLD_CAP.toLocaleString(),
            })}
          </p>
          <button
            disabled={!writable || refund.revision !== p.revision}
            onClick={() =>
              execute(() => store.refund(refund.revision), tr('games.survivorHub.refundSaved'))
            }
          >
            {tr('games.survivorHub.refundConfirmed')}
          </button>
          <button onClick={() => setRefund(null)}>{tr('common.cancel')}</button>
        </div>
      )}
      <h3>{tr('games.survivorHub.record')}</h3>
      <p>
        {richText('games.survivorHub.bestPassageBestReachLongest', {
          highestCompletedStage: p.records.highestCompletedStage,
          highestReachedStage: p.records.highestReachedStage,
          value3: Math.floor(p.records.longestTicks / 60),
          highestLevel: p.records.highestLevel,
          mostKills: p.records.mostKills,
          totalBosses: p.records.totalBosses,
        })}
      </p>
      <label>
        <input
          type="checkbox"
          checked={p.settings.muted}
          disabled={!writable}
          onChange={(e) => {
            const settings = { ...p.settings, muted: e.target.checked };
            execute(
              () => store.settings(settings, p.revision),
              tr('games.survivorHub.soundSettingsSaved'),
            );
          }}
        />
        {tr('games.survivorHub.muteEffects')}
      </label>
      <label>
        {tr('games.survivorHub.motion')}{' '}
        <select
          value={p.settings.motion}
          disabled={!writable}
          onChange={(e) => {
            const settings = { ...p.settings, motion: e.target.value as typeof p.settings.motion };
            execute(
              () => store.settings(settings, p.revision),
              tr('games.survivorHub.motionSettingsSaved'),
            );
          }}
        >
          <option value="system">{tr('games.survivorHub.systemSettings')}</option>
          <option value="reduced">{tr('games.survivorHub.collapse')}</option>
          <option value="full">{tr('games.survivorHub.all')}</option>
        </select>
      </label>
    </section>
  );
}

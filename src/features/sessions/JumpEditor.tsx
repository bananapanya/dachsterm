import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import { routeNames } from './model';

export function JumpEditor({
  profile,
  profiles,
  change,
}: {
  profile: Profile;
  profiles: Profile[];
  change: (ids: string[]) => void;
}) {
  const ids = profile.jumpIds ?? [];
  return (
    <fieldset className="wide">
      <legend>{tr('sessions.jumpEditor.jumpHostInSequence')}</legend>
      <ol>
        {ids.map((id, i) => (
          <li key={`${id}-${i}`}>
            {profiles.find((p) => p.id === id)?.name ?? tr('sessions.jumpEditor.noJumpHost')}
            <button
              type="button"
              disabled={i === 0}
              aria-label={tr('sessions.jumpEditor.jumpHostsAhead', { value1: i + 1 })}
              onClick={() => {
                const next = [...ids];
                [next[i - 1], next[i]] = [next[i], next[i - 1]];
                change(next);
              }}
            >
              ↑
            </button>
            <button type="button" onClick={() => change(ids.filter((_, n) => n !== i))}>
              {tr('sessions.jumpEditor.remove')}
            </button>
          </li>
        ))}
      </ol>
      <label>
        {tr('sessions.jumpEditor.addJumpHostProfile')}
        <select
          value=""
          disabled={ids.length >= 4}
          onChange={(e) => {
            if (e.target.value) change([...ids, e.target.value]);
          }}
        >
          <option value="">{tr('sessions.jumpEditor.directConnectionJumpHostSelection')}</option>
          {profiles
            .filter((p) => p.protocol === 'ssh' && p.id !== profile.id && !ids.includes(p.id))
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.host}:{p.port}
              </option>
            ))}
        </select>
      </label>
      <p className="muted">{routeNames(profile, profiles).join(' → ')}</p>
      <small>{tr('sessions.jumpEditor.theJumpHostProfilePath')}</small>
    </fieldset>
  );
}

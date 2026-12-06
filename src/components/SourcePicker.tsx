import './sourcePicker.css';
import { tr } from '../lib/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { AuthPromptCard, HostKeyCard } from './ConnectionCards';
import { Icon } from './Icon';
import { userAtHost, type Profile } from '../lib/ipc';
import { filterSessions } from '../lib/sourceLink';
import type { SourceControl } from '../lib/useSource';

function SessionSelect({
  profiles,
  live,
  selected,
  pick,
}: {
  profiles: Profile[];
  live: (profileId: string) => boolean;
  selected: Profile | null;
  pick: (profile: Profile) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const shown = open ? filterSessions(profiles, query) : [];
  return (
    <div
      className="tool-session"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        root.current?.querySelector('button')?.focus();
      }}
    >
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        {selected?.name ?? tr('tools.sourcePicker.sessionSelection')}
        <Icon name="chevron" size={12} />
      </button>
      {open && (
        <div className="tool-session-list">
          <input
            type="search"
            aria-label={tr('tree.search')}
            placeholder={tr('tools.sourcePicker.nameAddressAccount')}
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {shown.map((profile) => (
            <button
              key={profile.id}
              onClick={() => {
                setOpen(false);
                setQuery('');
                pick(profile);
              }}
            >
              <strong>{profile.name}</strong>
              <span>
                {userAtHost(profile)}:{profile.port}
              </span>
              <small>
                {live(profile.id)
                  ? tr('tools.sourcePicker.connected')
                  : tr('tools.sourcePicker.notConnected')}
              </small>
            </button>
          ))}
          {!shown.length && <p>{tr('tools.sourcePicker.noSshSessionsFound')}</p>}
        </div>
      )}
    </div>
  );
}

/** 출발지: this PC or a registered SSH session, with that session's login questions. */
export function SourcePicker({
  source,
  profiles,
  live,
  inheritance,
  labels,
  disconnected = false,
}: {
  disconnected?: boolean;
  labels?: { legend: string; local: string; remote: string };
  inheritance?: { active: boolean; label: string; select: () => void };
  source: SourceControl;
  profiles: Profile[];
  live: (profileId: string) => boolean;
}) {
  const group = useId();
  const { link, mode } = source;
  const ended = disconnected || link.status === 'closed' || link.status === 'error';
  return (
    <>
      <fieldset className="tool-source">
        <legend>{labels?.legend ?? tr('tools.sourcePicker.origin')}</legend>
        {inheritance && (
          <label>
            <input
              type="radio"
              name={group}
              checked={inheritance.active}
              onChange={inheritance.select}
            />
            {inheritance.label}
          </label>
        )}
        <label>
          <input
            type="radio"
            name={group}
            checked={!inheritance?.active && mode === 'local'}
            onChange={source.chooseLocal}
          />
          {labels?.local ?? tr('tree.local')}
        </label>
        <label>
          <input
            type="radio"
            name={group}
            checked={!inheritance?.active && mode === 'remote'}
            onChange={source.chooseRemote}
          />
          {labels?.remote ?? tr('tools.sourcePicker.remote')}
        </label>
        {!inheritance?.active && mode === 'remote' && (
          <SessionSelect
            profiles={profiles}
            live={live}
            selected={link.profile}
            pick={source.pick}
          />
        )}
        {mode === 'remote' && link.message && (
          <span className="tool-source-state" role="status">
            {link.message}
          </span>
        )}
        {mode === 'remote' && ended && (
          <button onClick={source.retry}>{tr('tools.sourcePicker.reconnect')}</button>
        )}
      </fieldset>
      {link.hostKey && <HostKeyCard request={link.hostKey} answer={source.trust} />}
      {link.authPrompt && (
        <AuthPromptCard
          key={link.authPrompt.challenge}
          host={link.profile?.host ?? ''}
          prompt={link.authPrompt}
          reply={source.reply}
          cancel={source.cancel}
        />
      )}
    </>
  );
}

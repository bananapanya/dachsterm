import { tr } from '../../lib/i18n';
import { useEffect, useEffectEvent } from 'react';
import { useHandoff, type HandoffOf } from '../../lib/handoff';
import type { Profile } from '../../lib/ipc';
import { networkTools, type NetworkToolId } from './catalog';
import { PortOpenTool } from './PortOpenTool';
import { PortUseTool } from './PortUseTool';
import { ServiceTool } from './ServiceTool';
import { SourcePicker } from '../../components/SourcePicker';
import type { VaultReady } from '../../lib/useSource';
import { useSource } from '../../lib/useSource';
import './tools.css';

/** What another feature can send a tool: a value for its form and the source to check from. */
type Received = HandoffOf<'serviceCheck' | 'portOpenCheck'>;

/** One network tool's tab: where it runs from, then the tool's own screen. */
export default function ToolPane({
  tool,
  profiles,
  live,
  vaultReady,
  handoff = null,
  start = null,
}: {
  tool: NetworkToolId;
  profiles: Profile[];
  live: (profileId: string) => boolean;
  vaultReady: VaultReady;
  /** Set when something was sent to this tool. It takes the source and fills the form. */
  handoff?: Received | null;
  /**
   * The saved session the tab starts from, chosen when it opened. Only the source is chosen:
   * nothing runs, and a value handed over or the user's own choice comes first.
   */
  start?: string | null;
}) {
  const source = useSource(vaultReady);
  const handoffs = useHandoff();
  const title = networkTools.find((item) => item.id === tool)!.title;
  const sourceName =
    source.source?.kind === 'local'
      ? tr('tools.toolPane.thisPc')
      : (source.link.profile?.name ?? tr('tools.toolPane.selectedSession'));
  const remote = source.mode === 'remote' ? source.link.profile : null;
  const adopt = useEffectEvent((next: Received) => {
    const profile = profiles.find((p) => p.id === next.profileId);
    if (profile) {
      source.chooseRemote();
      source.pick(profile);
    } else {
      source.chooseLocal();
    }
  });
  useEffect(() => {
    if (handoff) adopt(handoff);
  }, [handoff]);
  // Once, as the tab appears: a later change of the focused tab never moves an open tool.
  const begin = useEffectEvent(() => {
    const profile = !handoff && profiles.find((p) => p.id === start);
    if (!profile) return;
    source.chooseRemote();
    source.pick(profile);
  });
  useEffect(() => begin(), []);
  return (
    <section className="tool-pane" aria-label={title}>
      <h2>{title}</h2>
      <SourcePicker source={source} profiles={profiles} live={live} />
      {tool === 'portOpen' ? (
        <PortOpenTool
          source={source.source}
          sourceName={sourceName}
          viewService={
            handoffs.can('serviceCheck')
              ? (target) =>
                  handoffs.send({
                    kind: 'serviceCheck',
                    target,
                    profileId: remote?.id ?? null,
                  })
              : undefined
          }
          forward={
            handoffs.can('forwardPort') && remote
              ? {
                  terminal: () => live(remote.id),
                  open: (host, port) =>
                    handoffs.send({ kind: 'forwardPort', profileId: remote.id, host, port }),
                }
              : undefined
          }
          received={handoff?.kind === 'portOpenCheck' ? handoff : null}
        />
      ) : tool === 'portUse' ? (
        <PortUseTool control={source} />
      ) : (
        <ServiceTool
          profileId={remote?.id ?? null}
          source={source.source}
          sourceName={sourceName}
          handoff={handoff?.kind === 'serviceCheck' ? handoff : null}
        />
      )}
    </section>
  );
}

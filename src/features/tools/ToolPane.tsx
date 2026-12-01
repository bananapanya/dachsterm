import { useEffect, useEffectEvent } from 'react';
import { useHandoff, type HandoffOf } from '../../lib/handoff';
import type { Profile } from '../../lib/ipc';
import { networkTools, type NetworkToolId } from './catalog';
import { PortOpenTool } from './PortOpenTool';
import { PortUseTool } from './PortUseTool';
import { ServiceTool } from './ServiceTool';
import { SourcePicker } from './SourcePicker';
import type { VaultReady } from './useSource';
import { useSource } from './useSource';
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
}: {
  tool: NetworkToolId;
  profiles: Profile[];
  live: (profileId: string) => boolean;
  vaultReady: VaultReady;
  /** Set when something was sent to this tool. It takes the source and fills the form. */
  handoff?: Received | null;
}) {
  const source = useSource(vaultReady);
  const handoffs = useHandoff();
  const title = networkTools.find((item) => item.id === tool)!.title;
  const sourceName =
    source.source?.kind === 'local' ? '이 PC' : (source.link.profile?.name ?? '선택한 세션');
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
          source={source.source}
          sourceName={sourceName}
          handoff={handoff?.kind === 'serviceCheck' ? handoff : null}
        />
      )}
    </section>
  );
}

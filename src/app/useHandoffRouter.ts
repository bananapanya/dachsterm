import type { Handoff, HandoffKind, HandoffOf, HandoffPort } from '../lib/handoff';
import { errorText, UserError, type Profile } from '../lib/ipc';

/** The hooks a handoff ends in. Each kind goes to one of them. */
export type HandoffTargets = {
  profiles: Profile[];
  serviceCheck(handoff: HandoffOf<'serviceCheck'>): void;
  installKey(handoff: HandoffOf<'installKey'>): void;
};

/** Every kind this window receives. A kind added to `Handoff` without a line here fails to build. */
const routed: Record<HandoffKind, true> = { serviceCheck: true, installKey: true };

/** Sends one handoff on, or says why it cannot go: a target gone since it was sent is not dropped. */
export function routeHandoff(handoff: Handoff, to: HandoffTargets) {
  switch (handoff.kind) {
    case 'serviceCheck':
      if (handoff.profileId !== null && !to.profiles.some((p) => p.id === handoff.profileId))
        throw new UserError('점검할 세션이 삭제되어 서비스 연결을 열지 못했습니다.');
      return to.serviceCheck(handoff);
    case 'installKey':
      if (handoff.profileId !== undefined && !to.profiles.some((p) => p.id === handoff.profileId))
        throw new UserError('키를 등록할 세션이 삭제되었습니다.');
      return to.installKey(handoff);
    default: {
      const unknown: never = handoff;
      throw new UserError(`넘겨받을 수 없는 작업입니다: ${(unknown as Handoff).kind}`);
    }
  }
}

/** The main window's handoff router, given to features through `HandoffContext`. */
export function useHandoffRouter(targets: HandoffTargets, fail: (message: string) => void) {
  return {
    send: (handoff) => {
      try {
        routeHandoff(handoff, targets);
      } catch (e) {
        fail(errorText(e));
      }
    },
    can: (kind) => routed[kind],
  } satisfies HandoffPort;
}

import { useState } from 'react';
import { startOfChat, type ChatStart } from '../features/chat/chatDefaults';
import { ChatOpenDialog } from '../features/chat/ChatOpenDialog';
import type { ChatProgram } from '../features/chat/chatPlaces';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { favoriteOf } from './chatFavorites';
import { keepFavorite } from './folderFavorites';
import type { NewChat } from './useAskAgent';

type Asking = { profile: Profile | null; folder?: string; choose: boolean };

/**
 * The start screen of a new chat (AC.6): for a session picked in the tree, or with the computer to
 * choose as well (AC.14).
 */
export function useNewChat({
  profiles,
  program,
  open,
}: {
  profiles: readonly Profile[];
  /** The agent picked last in the title bar's chat entry. */
  program: ChatProgram;
  open: (chat: NewChat, start: ChatStart) => void;
}) {
  const [asking, setAsking] = useState<Asking | null>(null);
  return {
    ask: (profile: Profile, folder?: string) => setAsking({ profile, folder, choose: false }),
    choose: (profile: Profile | null, folder?: string) =>
      setAsking({ profile, folder, choose: true }),
    dialog: asking && (
      <ChatOpenDialog
        profile={asking.profile}
        places={
          asking.choose
            ? [null, ...profiles.filter((p) => (p.protocol ?? 'ssh') === 'ssh')]
            : undefined
        }
        keep={({ profile, folder, program }) =>
          keepFavorite(
            favoriteOf(
              {
                ...(profile ? { kind: 'ssh', profileId: profile.id } : { kind: 'local' }),
                folder,
                program,
              },
              profile?.name ?? tr('chat.chatSession.thisPc'),
            ),
          )
        }
        folder={asking.folder}
        program={program}
        open={(folder, chosen, mode, profile) => {
          setAsking(null);
          open({ profile, folder, program: chosen }, startOfChat(chosen, mode));
        }}
        close={() => setAsking(null)}
      />
    ),
  };
}

import { call, errorText } from '../../lib/ipc';
import { oneAtATime } from '../../lib/oneAtATime';
import type { Asked } from './chatAnswers';
import { gitOf, type ChatGit, type GitRefs } from './chatGit';
import type { FileList } from './chatMention';

/** `git` is null in a folder that is no repository, and until the first answer. */
export type WorkState = { git: ChatGit | null; switching: boolean };
/** How a switch of branch went. `skipped` when there was nothing to switch, or one already runs. */
export type Switched = { kind: 'done' } | { kind: 'failed'; why: string } | { kind: 'skipped' };

const nothing: FileList = { files: [], truncated: false };

/**
 * Where a chat works (AC.13): the Git branch of its folder, and the files a message can name. Both
 * are asked of the place the agent runs in, through the chat, and asked again once a turn may have
 * changed them.
 */
export class ChatWorkplace {
  private state: WorkState = { git: null, switching: false };
  private readonly listeners = new Set<() => void>();
  /** Counts the askings, so an answer to an earlier one does not overwrite a later one. */
  private asking = 0;
  private fresh = false;
  private listed: Promise<FileList> | null = null;

  constructor(
    private readonly chat: Asked,
    /** The folder the agent works in, as far as known; empty until it names it. */
    private readonly folder: () => string,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    // The first one watching asks; later ones see what is known.
    if (!this.fresh) void this.refresh();
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.state;
  private set(next: WorkState) {
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  /** What is known may no longer hold: asked again now if someone watches, else when one does. */
  stale() {
    this.fresh = false;
    this.listed = null;
    if (this.listeners.size) void this.refresh();
  }

  /** The chat moves to another folder: nothing known of the old one holds. */
  forget() {
    this.asking++;
    this.fresh = false;
    this.listed = null;
    this.set({ git: null, switching: false });
  }

  /**
   * Asks for the repository. A folder that is none, or no git there, leaves `git` null. One
   * asking at a time: every turn read back from a server's log would else ask on its own.
   */
  refresh = oneAtATime(
    async () => {
      const folder = this.folder();
      if (!folder) return;
      const token = ++this.asking;
      this.fresh = true;
      let git: ChatGit | null = null;
      try {
        git = gitOf(await call<GitRefs>('chat_git_refs', { id: this.chat.id(), folder }));
      } catch {
        // Not a repository, or no git there: the chip is simply not shown.
      }
      if (token === this.asking) this.set({ ...this.state, git });
    },
    () => this.chat.live(),
  );

  /**
   * Switches to `branch`, or makes it when `create` is set; one only a remote has is made from
   * `from`, as `origin/name`. Says why it could not, such as uncommitted changes in the way;
   * nothing is stashed or thrown away to make it work.
   */
  checkout = async (branch: string, create: boolean, from?: string): Promise<Switched> => {
    const root = this.state.git?.root;
    if (!root || this.state.switching) return { kind: 'skipped' };
    this.set({ ...this.state, switching: true });
    let result: Switched = { kind: 'done' };
    try {
      const remote = from ?? null;
      await call('chat_checkout', { id: this.chat.id(), root, branch, create, from: remote });
    } catch (e) {
      result = { kind: 'failed', why: errorText(e) };
    }
    this.set({ ...this.state, switching: false });
    this.listed = null;
    await this.refresh();
    return result;
  };

  /** The files under the folder, asked once until something may have changed them. */
  files = (): Promise<FileList> => {
    const folder = this.folder();
    if (!folder || !this.chat.live()) return Promise.resolve(nothing);
    if (this.listed) return this.listed;
    const asked = call<FileList>('chat_files', { id: this.chat.id(), folder }).catch(() => {
      // A list that could not be read is asked for again with the next `@`, unless a later
      // asking has already taken its place.
      if (this.listed === asked) this.listed = null;
      return nothing;
    });
    return (this.listed = asked);
  };
}

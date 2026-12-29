import { call, errorText } from '../../lib/ipc';
import { oneAtATime } from '../../lib/oneAtATime';
import type { Asked } from './chatAnswers';
import { withNotice, type ChatState } from './chatState';

/** What a chat's composer changes about its agent: the model, effort and mode, and stopping. */
export class ChatSettings {
  constructor(private readonly chat: Asked) {}

  /** A request that changes a setting: `shown` at once, `undone` if the agent was not reached. */
  private async request(
    command: string,
    args: Record<string, unknown>,
    shown: Partial<ChatState> = {},
    undone: Partial<ChatState> = {},
  ): Promise<boolean> {
    const { chat } = this;
    chat.set({ ...chat.state(), ...shown });
    try {
      await call(command, { id: chat.id(), ...args });
      return true;
    } catch (e) {
      // A phase shown for the request is taken back only if nothing else changed it meanwhile:
      // a connection lost during the request must stay lost, to be connected again.
      const { phase, ...rest } = undone;
      const back = phase && chat.state().phase === shown.phase ? { phase } : {};
      chat.set(withNotice({ ...chat.state(), ...rest, ...back }, 'error', errorText(e)));
      return false;
    }
  }
  /**
   * Asks how full the context is and what was used. One asking at a time: a chat read back from
   * its log ends many turns at once, and each asking waits its turn behind the user's own
   * messages. A failure is not worth a message in the conversation: the indicators just keep
   * their last values.
   */
  refresh = oneAtATime(
    async () => {
      await call('chat_context', { id: this.chat.id() }).catch(() => {});
      await call('chat_usage', { id: this.chat.id() }).catch(() => {});
    },
    () => this.chat.live(),
  );

  private settable = () => this.chat.live() && this.chat.state().phase !== 'ended';

  /** Changes the effort for the next turns. */
  setEffort = async (level: string) => {
    if (!this.settable()) return;
    const undone = { effort: this.chat.state().effort };
    await this.request('chat_set_effort', { level }, { effort: level }, undone);
  };

  /** Changes how the agent writes its answers, from the next turn on. True when it was told. */
  setStyle = async (style: string): Promise<boolean> => {
    if (!this.settable()) return false;
    const undone = { style: this.chat.state().style };
    return this.request('chat_set_output_style', { style }, { style }, undone);
  };

  /** Ultracode runs as a short turn of its own, so it waits until no turn is running. */
  setUltracode = async (on: boolean) => {
    if (!this.chat.live() || this.chat.state().phase !== 'ready') return;
    const undone = { ultracode: !on, phase: 'ready' } as const;
    await this.request('chat_set_ultracode', { on }, { ultracode: on, phase: 'working' }, undone);
  };

  /** Changes the permission mode. The agent confirms it, or the chat says why not. */
  setMode = async (mode: string) => {
    if (this.settable()) await this.request('chat_set_mode', { mode });
  };

  /** Switches the model for the next turns. A refusal comes back as a problem in the chat. */
  setModel = async (model: string) => {
    if (!this.settable()) return;
    await this.request('chat_set_model', { model }, { chosen: model }, { chosen: '' });
  };

  /** Stops the running turn. The agent stays for the next message. */
  interrupt = async () => {
    if (!this.chat.live() || this.chat.state().phase !== 'working') return;
    await this.request('chat_interrupt', {}, { stopping: true }, { stopping: false });
  };
}

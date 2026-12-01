import { useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { composingEnter } from './WorkspaceSaveDialog';
import { skippedLines, type PlannedTab, type RestorePlan } from './workspaceRestore';
import { tunnelRoute } from './workspaceSnapshot';
import './namedWorkspaces.css';

/** What the user chose to start along with the tabs. */
export type OpenChoice = { chats: boolean; tunnels: string[] };

const line = (tab: PlannedTab) => `${tab.label}${tab.folder ? ` · ${tab.folder}` : ''}`;

/**
 * Asks before a workspace opens: the tabs it opens, what it leaves out and why, the open tabs it
 * keeps, and the chats and tunnels to start. Chats start unchecked, since a chat runs its agent
 * program; saved tunnels start checked, and only once their tab connects.
 */
export function WorkspaceOpenDialog({
  name,
  plan,
  problem,
  existing,
  open,
  close,
}: {
  name: string;
  plan: RestorePlan | null;
  /** Why the workspace cannot be read, shown instead of a plan. */
  problem?: string;
  /** Tabs open now, which stay. */
  existing: number;
  open: (choice: OpenChoice) => void;
  close: () => void;
}) {
  const [chats, setChats] = useState(false);
  const [tunnels, setTunnels] = useState(() => new Set(plan?.tunnels.map((t) => t.id)));
  if (!plan)
    return (
      <Dialog title={`작업 공간 열기 · ${name}`} size="small" close={close}>
        <p role="alert">{problem}</p>
        <div className="form-actions">
          <button ref={defaultChoice} onClick={close}>
            닫기
          </button>
        </div>
      </Dialog>
    );
  const terminals = plan.tabs.filter((t) => t.kind !== 'chat');
  const chatTabs = plan.tabs.filter((t) => t.kind === 'chat');
  const nothing = !terminals.length && !(chats && chatTabs.length);
  return (
    <Dialog
      title={`작업 공간 열기 · ${name}`}
      size="medium"
      close={close}
      className="named-workspace"
    >
      <form
        onKeyDown={composingEnter}
        onSubmit={(e) => {
          e.preventDefault();
          if (nothing) return;
          close();
          open({ chats, tunnels: [...tunnels] });
        }}
      >
        <section aria-label="열 탭">
          <h3>열 탭 {terminals.length}개</h3>
          <ul className="named-workspace-list">
            {terminals.map((tab, i) => (
              <li key={i}>{line(tab)}</li>
            ))}
          </ul>
        </section>
        {skippedLines(plan.skipped).map((text) => (
          <p className="field-help" key={text}>
            {text}
          </p>
        ))}
        {existing > 0 && (
          <p className="field-help">지금 열린 탭 {existing}개는 닫지 않고 첫 칸에 둡니다.</p>
        )}
        {chatTabs.length > 0 && (
          <label className="checkbox">
            <input type="checkbox" checked={chats} onChange={(e) => setChats(e.target.checked)} />
            채팅 {chatTabs.length}개를 새 대화로 시작 (에이전트 프로그램을 시작합니다. 대화 내용은
            되살리지 않습니다.)
          </label>
        )}
        {plan.tunnels.length > 0 && (
          <fieldset>
            <legend>함께 켤 터널 · 연결되면 켭니다</legend>
            {plan.tunnels.map((config) => (
              <label className="checkbox" key={config.id}>
                <input
                  type="checkbox"
                  checked={tunnels.has(config.id)}
                  onChange={(e) => {
                    const next = new Set(tunnels);
                    if (e.target.checked) next.add(config.id);
                    else next.delete(config.id);
                    setTunnels(next);
                  }}
                />
                {config.name} · {tunnelRoute(config)}
              </label>
            ))}
          </fieldset>
        )}
        <p className="field-help">
          인증·OTP·호스트 키 확인은 평소대로 묻습니다. 명령은 다시 실행하지 않고, SSH 탭에는 첫
          프롬프트에 저장한 폴더로 가는 <code>cd</code> 한 줄만 입력합니다.
        </p>
        {nothing && <p role="alert">열 탭이 없습니다. 건너뛴 것만 남았습니다.</p>}
        <div className="form-actions">
          <button type="button" onClick={close}>
            취소
          </button>
          <button className="primary" ref={defaultChoice} disabled={nothing}>
            열기
          </button>
        </div>
      </form>
    </Dialog>
  );
}

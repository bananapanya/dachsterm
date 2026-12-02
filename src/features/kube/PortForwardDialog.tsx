import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { call, errorText, type KubeSettings } from '../../lib/ipc';
import { useLocalCluster } from './localCluster';
import {
  firstChoice,
  parsePort,
  startNote,
  targetLabel,
  type ForwardTarget,
  type PortForward,
  type PortsRead,
} from './portForwardModel';
import { stateNote } from './polling';
import { ForwardRow } from './OpenPorts';
import type { PortForwards } from './usePortForwards';
import './portForward.css';

const TYPED = 'typed';

/**
 * Asks which port and says where it will be reachable, then opens it only when the user says so.
 * The ports are read once, here: the snapshot does not have them.
 */
export function PortForwardDialog({
  target,
  connectionId,
  kube,
  forwards,
  close,
}: {
  target: ForwardTarget;
  connectionId: string;
  kube: KubeSettings;
  forwards: PortForwards;
  close: () => void;
}) {
  const local = useLocalCluster();
  const [read, setRead] = useState<PortsRead | null>(null);
  const [choice, setChoice] = useState<string>('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState<PortForward | null>(null);

  useEffect(() => {
    let alive = true;
    call<PortsRead>('kube_port_forward_ports', { id: connectionId, kube, target })
      .then((answer) => {
        if (!alive) return;
        setRead(answer);
        const only = answer.kind === 'ready' ? firstChoice(answer.ports) : null;
        setChoice(
          only ? String(only) : answer.kind === 'ready' && answer.ports.length ? '' : TYPED,
        );
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(errorText(e));
        setChoice(TYPED);
      });
    return () => {
      alive = false;
    };
  }, [connectionId, kube, target]);

  const port = choice === TYPED ? parsePort(typed) : parsePort(choice);
  const open = () => {
    if (!port || busy) return;
    setBusy(true);
    setError('');
    forwards
      .start(kube, target, port)
      .then((started) => {
        if (started.kind === 'open') setOpened(started.forward);
        else setError(startNote(started));
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };

  const ports = read?.kind === 'ready' ? read.ports : [];
  const title = `${targetLabel(target)} 포트 포워딩`;
  if (opened)
    return (
      <Dialog key="opened" title={title} size="small" close={close}>
        <p>
          내 PC로 포워딩했습니다. 쿠버네티스 화면 머리의 ‘포트 포워딩’에서 다시 찾거나 닫습니다.
        </p>
        <ForwardRow forward={opened} stop={null} />
        <div className="form-actions">
          <button type="button" ref={defaultChoice} onClick={close}>
            닫기
          </button>
        </div>
      </Dialog>
    );
  return (
    <Dialog
      title={title}
      size="small"
      description={`${target.namespace} · 내 PC의 127.0.0.1로만 포워딩합니다.`}
      close={() => !busy && close()}
    >
      {read === null && !error && <p className="muted">포트를 읽는 중입니다.</p>}
      {read?.kind === 'blocked' && (
        <p className="muted">포트 목록을 읽지 못했습니다. {stateNote(read.state)}</p>
      )}
      {read?.kind === 'ready' && ports.length === 0 && (
        <p className="muted">선언된 포트가 없습니다. 포트 번호를 입력하세요.</p>
      )}
      <fieldset className="kube-forward-ports" disabled={busy}>
        <legend>포트</legend>
        {ports.map((item) => (
          <label key={item.port} className="checkbox">
            <input
              type="radio"
              name="kube-forward-port"
              checked={choice === String(item.port)}
              onChange={() => setChoice(String(item.port))}
            />
            <code>{item.port}</code>
            {item.name && <span>{item.name}</span>}
            {item.note && <span className="muted">{item.note}</span>}
          </label>
        ))}
        <label className="checkbox kube-forward-typed">
          <input
            type="radio"
            name="kube-forward-port"
            checked={choice === TYPED}
            onChange={() => setChoice(TYPED)}
          />
          직접 입력
          <input
            type="text"
            inputMode="numeric"
            aria-label="포트 번호"
            value={typed}
            onFocus={() => setChoice(TYPED)}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              // Otherwise the same key press reaches the next window's focused button.
              event.preventDefault();
              open();
            }}
          />
        </label>
      </fieldset>
      <p className="kube-forward-warning">
        {local
          ? '이 PC의 kubectl이 포트를 엽니다. 탭을 닫거나 대상 파드가 끝나면 함께 닫힙니다.'
          : '서버의 127.0.0.1에도 포트가 열리며, 열려 있는 동안 그 서버의 다른 계정도 접속할 수 있습니다. 탭을 닫거나 연결이 끝나면 함께 닫힙니다.'}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={close}>
          취소
        </button>
        <button type="button" className="primary" disabled={!port || busy} onClick={open}>
          {busy ? '시작하는 중…' : '포워딩 시작'}
        </button>
      </div>
    </Dialog>
  );
}

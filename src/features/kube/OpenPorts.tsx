import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { call, errorText } from '../../lib/ipc';
import { localAddress, localUrl, targetLabel, type PortForward } from './portForwardModel';
import type { PortForwards } from './usePortForwards';
import './portForward.css';

/** One open forward: where it is here, and what can be done with it. */
export function ForwardRow({
  forward,
  stop,
}: {
  forward: PortForward;
  /** `null` where closing is offered elsewhere. */
  stop: (() => void) | null;
}) {
  const [note, setNote] = useState('');
  const address = localAddress(forward);
  const label = targetLabel(forward.target, forward.port);
  return (
    <div className="kube-forward-row">
      <span>
        <code>{address}</code> → {forward.target.namespace}/{label}
        {note && <span className="muted"> · {note}</span>}
      </span>
      <button
        type="button"
        aria-label={`${label} 주소 복사`}
        onClick={() =>
          call('clipboard_write_text', { text: address }).then(
            () => setNote('복사했습니다'),
            (e: unknown) => setNote(errorText(e)),
          )
        }
      >
        주소 복사
      </button>
      <button
        type="button"
        aria-label={`${label} 브라우저로 열기`}
        onClick={() =>
          call('url_open', { url: localUrl(forward) }).catch((e: unknown) => setNote(errorText(e)))
        }
      >
        브라우저로 열기
      </button>
      {stop && (
        <button type="button" aria-label={`${label} 닫기`} onClick={stop}>
          닫기
        </button>
      )}
    </div>
  );
}

/** In the workspace header, only while a port is open or one has just closed on its own. */
export function OpenPorts({ forwards }: { forwards: PortForwards }) {
  const [listing, setListing] = useState(false);
  const { open, ended, dismiss, stop } = forwards;
  return (
    <>
      {ended && (
        <span className="kube-forward-ended" role="status">
          <em className="kube-status-note">{ended}</em>
          <button type="button" aria-label="포워딩 안내 닫기" onClick={dismiss}>
            ×
          </button>
        </span>
      )}
      {open.length > 0 && (
        <button type="button" onClick={() => setListing(true)}>
          포트 포워딩 {open.length}
        </button>
      )}
      {listing && (
        <Dialog
          title="포트 포워딩"
          description="내 PC의 127.0.0.1로 포워딩 중인 쿠버네티스 포트입니다. 저장하지 않으며 탭을 닫으면 함께 닫힙니다."
          close={() => setListing(false)}
        >
          {open.length === 0 && <p className="dialog-empty">포워딩 중인 포트가 없습니다.</p>}
          {open.map((forward) => (
            <ForwardRow key={forward.id} forward={forward} stop={() => stop(forward.id)} />
          ))}
        </Dialog>
      )}
    </>
  );
}

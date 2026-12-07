import { tr } from '../../lib/i18n';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { isDraggingOut } from '../../lib/fileDrop';
import { call, desktop, errorText } from '../../lib/ipc';
import { isMacPlatform } from './preferences';
import { localShell } from '../../lib/shell';
import { pixelScale } from '../../themes/uiScale';
import { insertText } from './pathInsert';
import {
  approveClipboard,
  clipboardApproved,
  insideRect,
  localDropText,
  posixQuote,
  type AttachItem,
  type ClipboardImage,
  type PendingAttachment,
} from './promptAttachments';
import type { TerminalSession } from './session';
import { localTargetOf } from './sessionKind';

/** Clipboard images and dropped files for one terminal pane. Enter is never sent. */
export function usePromptAttachments(
  session: TerminalSession,
  active: boolean,
  pane: RefObject<HTMLElement | null>,
) {
  const [pending, setPending] = useState<PendingAttachment | null>(null);
  const visible = useRef(active);
  useEffect(() => {
    visible.current = active;
  }, [active]);
  // A server or this PC's shell. Telnet, a serial line and a pod command take no files.
  const attachable = session.kind === 'ssh' || session.kind === 'local';

  /** The tab or connection may have changed during the upload. Then the path is only reported. */
  const type = useCallback(
    (id: string, text: string) => {
      const here = id === session.connectionId && visible.current;
      if (here && insertText(session, text)) return true;
      session.notice(tr('terminal.usePromptAttachments.inputMissingPath', { text }));
      return false;
    },
    [session],
  );

  const send = useCallback(
    async (attachment: PendingAttachment) => {
      const { id } = attachment;
      session.notice(tr('terminal.usePromptAttachments.sendingToServer'));
      try {
        const paths =
          attachment.kind === 'clipboard'
            ? [
                await call<string>('prompt_clipboard_image', {
                  id,
                  expected: attachment.digest,
                }),
              ]
            : await call<string[]>('prompt_files_upload', { id, paths: attachment.paths });
        if (type(id, paths.map(posixQuote).join(' ')))
          session.notice(tr('terminal.usePromptAttachments.savedToServerAndPath'));
      } catch (e) {
        session.notice(errorText(e));
      }
    },
    [session, type],
  );

  const attachImage = useCallback(async () => {
    if (!attachable) return;
    const id = session.connectionId;
    try {
      const local = localTargetOf(session);
      if (local) {
        // Saved as a file on this PC and typed as a path, like a dropped file.
        const path = await call<string | null>('prompt_clipboard_save');
        if (!path) return;
        const text = localDropText([path], localShell(local, isMacPlatform));
        if (text === null)
          session.notice(tr('terminal.usePromptAttachments.invalidPathForThisTerminal'));
        else type(id, text);
        return;
      }
      const image = await call<ClipboardImage | null>('prompt_clipboard_inspect');
      if (!image) return;
      const attachment: PendingAttachment = {
        id,
        kind: 'clipboard',
        items: [image.item],
        digest: image.digest,
      };
      if (clipboardApproved(id)) await send(attachment);
      else setPending(attachment);
    } catch (e) {
      session.notice(errorText(e));
    }
  }, [attachable, send, session, type]);

  const drop = useCallback(
    async (paths: string[]) => {
      const id = session.connectionId;
      const local = localTargetOf(session);
      try {
        // Checked first, because looking up a network path can block for seconds on Windows.
        const text = local ? localDropText(paths, localShell(local, isMacPlatform)) : null;
        if (local && text === null)
          return session.notice(tr('terminal.usePromptAttachments.invalidPathForThisTerminal'));
        const items = await call<AttachItem[]>('prompt_files_inspect', { paths, upload: !local });
        if (text === null) setPending({ id, kind: 'files', items, paths });
        else type(id, text);
      } catch (e) {
        session.notice(errorText(e));
      }
    },
    [session, type],
  );

  useEffect(() => {
    if (!desktop || !active || !attachable) return;
    let off: (() => void) | undefined;
    let disposed = false;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== 'drop' || isDraggingOut()) return;
        if (document.querySelector('dialog[open]')) return;
        const rect = pane.current?.getBoundingClientRect();
        const { x, y } = event.payload.position;
        const scale = pixelScale();
        if (!rect || !insideRect(rect, x / scale, y / scale)) return;
        if (session.snapshot().status === 'connected') void drop(event.payload.paths);
      })
      .then((unlisten) => {
        if (disposed) unlisten();
        else off = unlisten;
      });
    return () => {
      disposed = true;
      off?.();
    };
  }, [active, attachable, drop, pane, session]);

  return {
    pending: pending?.id === session.connectionId ? pending : null,
    attachable,
    attachImage,
    cancel: () => setPending(null),
    confirm: (remember: boolean) => {
      if (!pending) return;
      if (remember) approveClipboard(pending.id);
      setPending(null);
      void send(pending);
    },
  };
}

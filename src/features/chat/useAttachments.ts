import { useEffect, useRef, useState, type RefObject } from 'react';
import { useFileDrop } from '../../lib/fileDrop';
import { call, errorText } from '../../lib/ipc';
import {
  addFiles,
  type AttachItem,
  type ChatAttachment,
  type ClipboardImage,
} from './chatAttachments';
import { pictureOf } from './chatPictures';

/**
 * What waits in the prompt box to go with the next message: files picked or dropped on `form`, and
 * images pasted. Each is looked at once to see whether it is a picture to draw small (AC.13).
 */
export function useAttachments(
  form: RefObject<HTMLFormElement | null>,
  /** A server receives at most 20 MiB a file; this PC's files are only named. */
  remote: boolean,
  enabled: boolean,
) {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [error, setError] = useState('');
  const looked = useRef(new Set<string>());
  useEffect(() => {
    for (const attachment of attachments) {
      if (looked.current.has(attachment.id)) continue;
      looked.current.add(attachment.id);
      void pictureOf(attachment).then((picture) => {
        if (!picture) return;
        setAttachments((list) => list.map((a) => (a.id === attachment.id ? { ...a, picture } : a)));
      });
    }
  }, [attachments]);
  const run = async (work: () => Promise<void>) => {
    setError('');
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const addPaths = (paths: string[]) =>
    run(async () => {
      if (!paths.length) return;
      const items = await call<AttachItem[]>('prompt_files_inspect', { paths, upload: remote });
      setAttachments((list) => addFiles(list, paths, items));
    });
  const dropping = useFileDrop(form, (paths) => void addPaths(paths), enabled);
  return {
    attachments,
    error,
    dropping,
    set: setAttachments,
    /** Asks for files in the OS dialog. */
    pick: () => run(async () => addPaths(await call<string[]>('chat_pick_files'))),
    /** The clipboard's image, which goes as an attachment; text pastes as usual. */
    pasteImage: () =>
      run(async () => {
        const image = await call<ClipboardImage | null>('prompt_clipboard_inspect');
        if (!image) return;
        const { digest, item } = image;
        const pasted: ChatAttachment = {
          id: crypto.randomUUID(),
          kind: 'clipboard',
          digest,
          ...item,
        };
        setAttachments((list) => [...list, pasted]);
      }),
    remove: (gone: ChatAttachment) =>
      setAttachments((list) => list.filter((a) => a.id !== gone.id)),
  };
}

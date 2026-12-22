import { call } from '../../lib/ipc';
import type { ChatAttachment } from './chatAttachments';

/** Attachments that are pictures, drawn small beside the message they go with (AC.13). */

/** The longer side of a picture as the chat keeps it. The file itself is what the agent reads. */
const side = 320;

/** `source` drawn no larger than `side`, as a data URL small enough to keep with the chat. */
function small(source: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, side / Math.max(image.width, image.height, 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) return resolve(null);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      } catch {
        // A picture the web view will not hand back is shown by its name alone.
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = source;
  });
}

/** The attachment drawn small, or null when it is no picture or cannot be read. */
export async function pictureOf(attachment: ChatAttachment): Promise<string | null> {
  const args =
    attachment.kind === 'file'
      ? { path: attachment.path, digest: null }
      : { path: null, digest: attachment.digest };
  try {
    const source = await call<string | null>('chat_attachment_picture', args);
    return source ? await small(source) : null;
  } catch {
    // Outside the desktop app, or a file gone since it was attached: its name is enough.
    return null;
  }
}

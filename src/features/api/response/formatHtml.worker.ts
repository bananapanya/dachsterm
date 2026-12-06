import { format } from 'prettier/standalone';
import html from 'prettier/plugins/html';

self.onmessage = async ({ data }: MessageEvent<string>) => {
  try {
    const text = await format(data, {
      parser: 'html',
      plugins: [html],
      htmlWhitespaceSensitivity: 'css',
    });
    self.postMessage({ text });
  } catch {
    self.postMessage({ failed: true });
  }
};

import { lazy, Suspense } from 'react';

// The Markdown renderer is its own chunk, loaded with the first reply.
const MarkdownPreview = lazy(() => import('../../components/MarkdownPreview'));

/** What the agent wrote, drawn as Markdown: a reply, a plan, a subagent's task. */
export function Reply({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return (
    <Suspense fallback={<p className="chat-plain">{text}</p>}>
      <MarkdownPreview
        text={text}
        className={`chat-markdown${streaming ? ' streaming' : ''}`}
        // A block still being written is drawn again many times a second.
        copyCode={!streaming}
      />
    </Suspense>
  );
}

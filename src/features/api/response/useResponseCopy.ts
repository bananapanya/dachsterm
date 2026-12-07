import { useEffect, useState } from 'react';

export function useResponseCopy<T>() {
  const [feedback, setFeedback] = useState<{ target: T } | 'failed' | null>(null);
  useEffect(() => {
    if (!feedback || feedback === 'failed') return;
    const timer = window.setTimeout(() => setFeedback(null), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  async function copy(text: string, target: T) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ target });
    } catch {
      setFeedback('failed');
    }
  }
  return {
    copy,
    copied: feedback && feedback !== 'failed' ? feedback.target : null,
    failed: feedback === 'failed',
  };
}

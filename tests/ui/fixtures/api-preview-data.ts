import type { RequestData, Snapshot } from '../../../src/features/api/request/model';
import type { HttpResponse } from '../../../src/features/api/response/types';

export function previewSnapshot(path = ''): Snapshot | undefined {
  const index = /^status-(\d+)\.req\.json$/.exec(path)?.[1];
  if (index === undefined) return;
  return {
    revision: '1',
    inheritedHeaders: [],
    inheritedAuth: null,
    document: { name: '상태 ' + index, method: 'GET', url: 'https://example.test/status/' + index },
  };
}

export async function pendingPreviewResponse(request: RequestData): Promise<HttpResponse> {
  await new Promise<void>((resolve) =>
    window.addEventListener('fixture-finish-preview-send', () => resolve(), { once: true }),
  );
  const body = 'preview-result';
  return {
    status: 200,
    reason: 'OK',
    elapsedMs: 12,
    size: body.length,
    bodyBase64: btoa(body),
    headers: [{ name: 'Content-Type', value: 'text/plain' }],
    sent: { method: request.method, url: request.url, headers: [], body: '' },
    timeline: [],
    truncated: false,
    tlsUnverified: false,
  };
}

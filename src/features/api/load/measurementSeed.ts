import { withQuery, type RequestData, type Row } from '../request/model';

export const measurementMethods = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const measurementTypes = [
  'application/json',
  'text/plain',
  'application/x-www-form-urlencoded',
];
export const measurementAcceptsBody = (method: string) => ['POST', 'PUT', 'PATCH'].includes(method);

export function measurementSeed(request: RequestData, inherited: Row[] = []) {
  const method = request.method;
  const body = request.body;
  const text = !request.soap && ['text', 'json', 'xml', 'form'].includes(body?.type ?? '');
  const copy = measurementAcceptsBody(method) && text;
  const declared = [...(request.headers ?? []), ...inherited]
    .find((row) => row.enabled !== false && row.name.trim().toLowerCase() === 'content-type')
    ?.value.trim();
  const format =
    body?.type === 'form'
      ? measurementTypes[2]
      : body?.type === 'text'
        ? 'text/plain'
        : body?.type === 'xml'
          ? 'application/xml'
          : 'application/json';
  return {
    url: request.url,
    method,
    body: copy
      ? body?.type === 'form'
        ? withQuery('', body.rows ?? []).slice(1)
        : (body?.text ?? '')
      : '',
    contentType: declared || format,
    omittedBody: !!request.soap || (!!body && body.type !== 'none' && !copy),
  };
}
export type MeasurementSeed = ReturnType<typeof measurementSeed>;

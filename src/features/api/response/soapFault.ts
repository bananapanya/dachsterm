import { contentType, parseXml, responseBytes, responseText } from './responseModel';
import type { HttpResponse } from './types';
export function soapFault(response: HttpResponse) {
  const mime = contentType(response);
  if (
    !mime.toLowerCase().includes('xml') ||
    response.truncated ||
    response.bodyBase64.length > 8 * 1024 * 1024
  )
    return null;
  try {
    const root = parseXml(
      responseText(responseBytes(response.bodyBase64), mime, ''),
    ).documentElement;
    const ns = root.namespaceURI;
    if (
      root.localName !== 'Envelope' ||
      (ns !== 'http://schemas.xmlsoap.org/soap/envelope/' &&
        ns !== 'http://www.w3.org/2003/05/soap-envelope')
    )
      return null;
    const child = (p: Element | undefined, k: string, uri: string | null = ns) =>
      p && Array.from(p.children).find((e) => e.localName === k && e.namespaceURI === uri);
    const fault = child(child(root, 'Body'), 'Fault');
    if (!fault) return null;
    const first = (k: string) => child(fault, k, null) ?? child(fault, k);
    const text = (n: Element | undefined) => n?.textContent?.trim() ?? '';
    const detail = first('detail') ?? child(fault, 'Detail');
    return {
      code: text(first('faultcode') ?? child(child(fault, 'Code'), 'Value')),
      reason: text(first('faultstring') ?? child(child(fault, 'Reason'), 'Text')),
      detail: detail ? new XMLSerializer().serializeToString(detail) : '',
    };
  } catch {
    return null;
  }
}

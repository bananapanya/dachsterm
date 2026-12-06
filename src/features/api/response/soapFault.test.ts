// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { soapFault } from './soapFault';
import { publicXml } from '../request/model';
import type { HttpResponse } from './types';
it('reads both SOAP Fault versions including a service-specific detail', () => {
  const fault = (ns: string, xml: string) =>
    soapFault({
      headers: [{ name: 'content-type', value: 'text/xml' }],
      bodyBase64: btoa(
        `<s:Envelope xmlns:s="${ns}"><s:Body><s:Fault>${xml}</s:Fault></s:Body></s:Envelope>`,
      ),
    } as HttpResponse);
  expect(
    fault(
      'http://schemas.xmlsoap.org/soap/envelope/',
      '<faultcode>s:Client</faultcode><faultstring>Missing</faultstring><detail><sku/></detail>',
    ),
  ).toMatchObject({ code: 's:Client', reason: 'Missing', detail: expect.stringContaining('sku') });
  expect(
    fault(
      'http://www.w3.org/2003/05/soap-envelope',
      '<s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text>Invalid</s:Text></s:Reason>',
    ),
  ).toMatchObject({ code: 's:Sender', reason: 'Invalid' });
  expect(fault('urn:other', '')).toBeNull();
});
it('excludes literal SOAP passwords from examples and curl', () => {
  expect(publicXml('<w:Password>example</w:Password>')).toBe('<w:Password>••••</w:Password>');
  expect(publicXml('<w:Password>{{v}}</w:Password>')).toBe('<w:Password>{{v}}</w:Password>');
});

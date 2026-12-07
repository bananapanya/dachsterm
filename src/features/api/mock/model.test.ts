// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { routeFromRequest } from './model';

it('keeps typed OpenAPI examples and a status with no response body', () => {
  const route = routeFromRequest({
    name: 'List',
    method: 'GET',
    url: 'https://orders.test/v1/orders/{id}?details=1',
    examples: [
      { status: 201, body: 'created', contentType: 'text/plain' },
      { status: 204, body: '', contentType: '' },
    ],
  });
  expect(route.path).toBe('/v1/orders/:id');
  expect(route.rules[0].responses).toEqual([
    { status: 201, body: 'created', headers: { 'content-type': 'text/plain' } },
    { status: 204, body: '' },
  ]);
});

it.each([
  ['1.1', 'http://schemas.xmlsoap.org/soap/envelope/', 'text/xml'],
  ['1.2', 'http://www.w3.org/2003/05/soap-envelope', 'application/soap+xml'],
] as const)(
  'uses the qualified first Body element and declared action for SOAP %s',
  (version, ns, contentType) => {
    const route = routeFromRequest({
      name: 'Lookup',
      method: 'POST',
      url: '/orders',
      soap: { version, action: 'urn:lookup', operation: 'Lookup' },
      body: {
        type: 'xml',
        text:
          '<e:Envelope xmlns:e="' +
          ns +
          '"><e:Header/><e:Body><o:find xmlns:o="urn:orders"/></e:Body></e:Envelope>',
      },
      examples: [{ status: 200, body: '<reply/>' }],
    });
    expect(route).toMatchObject({
      path: '/orders',
      soapVersion: version,
      soapAction: 'urn:lookup',
      soapBody: 'find',
      soapNamespace: 'urn:orders',
    });
    expect(route.rules[0].responses[0].headers).toEqual({ 'content-type': contentType });
  },
);

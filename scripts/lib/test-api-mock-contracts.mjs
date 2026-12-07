import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { expect } from '@playwright/test';
import { availablePort, configurePort, registry, serviceRow } from './test-api-mock-services.mjs';

function openapi(origin) {
  return JSON.stringify({
    openapi: '3.1.0',
    info: { title: 'Catalog contract', version: '1' },
    servers: [{ url: origin }],
    paths: {
      '/catalog': {
        get: {
          summary: 'Read contract catalog',
          operationId: 'readContractCatalog',
          responses: {
            200: {
              description: 'Inventory',
              content: { 'application/json': { example: { available: 17, sku: 'D-1042' } } },
            },
          },
        },
      },
    },
  });
}
function wsdl(origin) {
  return (
    '<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:t="urn:fixture:stock" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:s11="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:s12="http://schemas.xmlsoap.org/wsdl/soap12/" targetNamespace="urn:fixture:stock">' +
    '<types><xsd:schema targetNamespace="urn:fixture:stock" elementFormDefault="qualified"><xsd:element name="ReadStock" type="xsd:string"/><xsd:element name="StockReply" type="xsd:string"/></xsd:schema></types>' +
    '<message name="Input"><part name="input" element="t:ReadStock"/></message><message name="Output"><part name="output" element="t:StockReply"/></message>' +
    ['11', '12']
      .map(
        (v) =>
          '<portType name="Interface' +
          v +
          '"><operation name="ReadContractSoap' +
          v +
          '"><input message="t:Input"/><output message="t:Output"/></operation></portType>' +
          '<binding name="Binding' +
          v +
          '" type="t:Interface' +
          v +
          '"><s' +
          v +
          ':binding/><operation name="ReadContractSoap' +
          v +
          '"><s' +
          v +
          ':operation soapAction="urn:read:' +
          v +
          '"/></operation></binding>',
      )
      .join('') +
    '<service name="Stock contract">' +
    ['11', '12']
      .map(
        (v) =>
          '<port name="Port' +
          v +
          '" binding="t:Binding' +
          v +
          '"><s' +
          v +
          ':address location="' +
          origin +
          '/service"/></port>',
      )
      .join('') +
    '</service></definitions>'
  );
}

async function previewSpec(dialog, text, soap) {
  if (!soap) {
    await dialog.getByRole('button', { name: '스펙 붙여넣기' }).click();
    await dialog.getByRole('textbox', { name: '스펙 붙여넣기' }).fill(text);
    await dialog.getByRole('button', { name: '미리 보기' }).click();
    return;
  }
  const sources = [];
  const schema = text.match(/<xsd:schema[^>]*>.*?<\/xsd:schema>/)[0];
  const xml = text.replace(
    schema,
    '<xsd:schema><xsd:import namespace="urn:fixture:stock" schemaLocation="types.xsd"/></xsd:schema>',
  );
  const server = createServer((request, response) => {
    sources.push(request.url);
    const body =
      request.url === '/stock.wsdl'
        ? xml
        : request.url === '/types.xsd'
          ? schema.replace(
              '<xsd:schema ',
              '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" ',
            )
          : null;
    response.writeHead(body ? 200 : 404, { 'content-type': 'application/xml' }).end(body || '');
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    await dialog.getByRole('button', { name: 'URL', exact: true }).click();
    await dialog
      .getByRole('textbox', { name: 'URL', exact: true })
      .fill('http://127.0.0.1:' + server.address().port + '/stock.wsdl');
    await dialog.getByRole('button', { name: '미리 보기' }).click();
    await expect(dialog).toContainText('요청 경로 2개');
    assert.deepEqual(sources, ['/stock.wsdl', '/types.xsd']);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

export async function testMockContracts(page) {
  for (const soap of [false, true]) {
    const port = await availablePort(),
      origin = 'http://127.0.0.1:' + port;
    const text = soap ? wsdl(origin) : openapi(origin),
      name = soap ? 'Stock contract mock' : 'Catalog contract mock';
    const list = await registry(page);
    await list.getByRole('button', { name: '스펙에서 만들기', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await previewSpec(dialog, text, soap);
    await expect(dialog).toContainText('요청 경로 ' + (soap ? 2 : 1) + '개');
    await dialog.getByRole('textbox', { name: '서비스 이름' }).fill(name);
    await dialog.getByRole('button', { name: '서비스 만들기' }).click();
    const pane = page.locator('.api-mock-pane:visible');
    await expect(pane.locator('header strong')).toHaveText(name);
    await configurePort(pane, port);
    const service = serviceRow(list, name);
    await service.getByRole('button', { name: '시작', exact: true }).click();
    await expect(service.getByRole('button', { name: '정지', exact: true })).toBeVisible();
    try {
      await page.getByRole('tab', { name: '컬렉션', exact: true }).click();
      await page.getByRole('button', { name: '컬렉션 추가', exact: true }).click();
      await page.getByRole('menuitem', { name: '가져오기', exact: true }).click();
      await dialog.getByRole('button', { name: '붙여 넣기', exact: true }).click();
      await dialog.getByRole('textbox', { name: /OpenAPI, WSDL/ }).fill(text);
      await dialog.getByRole('button', { name: '가져오기', exact: true }).click();
      await expect(dialog).toContainText('요청 ' + (soap ? 2 : 1) + '개');
      await dialog.getByRole('button', { name: '닫기', exact: true }).last().click();
      const search = page.getByRole('searchbox', { name: '요청 찾기' });
      for (const op of soap
        ? ['ReadContractSoap11', 'ReadContractSoap12']
        : ['Read contract catalog']) {
        await search.fill(op);
        await page.getByRole('treeitem').filter({ hasText: op }).dblclick();
        const editor = page.locator('.api-request-shell:visible');
        if (!soap)
          await editor
            .getByRole('combobox', { name: '환경', exact: true })
            .selectOption({ label: 'server-1' });
        await editor.getByRole('button', { name: '보내기', exact: true }).click();
        const response = editor.getByRole('region', { name: '응답', exact: true });
        await expect(response).toContainText('200 OK');
        await expect(response).toContainText(soap ? 'StockReply' : 'D-1042');
        if (soap)
          await expect(response).toContainText(
            op.endsWith('12')
              ? 'http://www.w3.org/2003/05/soap-envelope'
              : 'http://schemas.xmlsoap.org/soap/envelope/',
          );
      }
      await search.fill('');
      if (!soap)
        assert.deepEqual(await (await fetch(origin + '/catalog')).json(), {
          available: 17,
          sku: 'D-1042',
        });
    } finally {
      await registry(page);
      await service.getByRole('button', { name: '정지', exact: true }).click();
    }
  }
  console.log(
    'PASS native OpenAPI client and SOAP 1.1/1.2 clients receive their spec-generated Mock responses',
  );
}

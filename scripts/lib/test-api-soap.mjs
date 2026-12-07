import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { expect } from '@playwright/test';
import { showSidebarView } from '../native-workspace.mjs';

const xsd =
  '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:dachs:wsdl:types" elementFormDefault="qualified"><xsd:element name="Read"><xsd:complexType><xsd:sequence><xsd:element name="sku" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element></xsd:schema>';
const namespaces = {
  11: 'http://schemas.xmlsoap.org/soap/envelope/',
  12: 'http://www.w3.org/2003/05/soap-envelope',
};
function wsdl(origin) {
  return `<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:t="urn:dachs:wsdl" xmlns:v="urn:dachs:wsdl:types" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:s11="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:s12="http://schemas.xmlsoap.org/wsdl/soap12/" targetNamespace="urn:dachs:wsdl">
  <types><xsd:schema targetNamespace="urn:dachs:wsdl"><xsd:import namespace="urn:dachs:wsdl:types" schemaLocation="schema.xsd"/></xsd:schema></types>
  <message name="Message"><part name="payload" element="v:Read"/></message>
  ${Object.keys(namespaces)
    .map(
      (version) =>
        `<portType name="Interface${version}"><operation name="Read${version}"><input message="t:Message"/><output message="t:Message"/></operation></portType><binding name="Binding${version}" type="t:Interface${version}"><s${version}:binding/><operation name="Read${version}"><s${version}:operation soapAction="urn:read:${version}"/></operation></binding>`,
    )
    .join('')}
  <service name="FixtureSoap">${Object.keys(namespaces)
    .map(
      (v) =>
        `<port name="Port${v}" binding="t:Binding${v}"><s${v}:address location="${origin}/soap/${v}"/></port>`,
    )
    .join('')}</service></definitions>`;
}

export async function testApiSoap(page) {
  const requests = new Map();
  let fetchedSchema = false;
  const server = createServer(async (req, res) => {
    if (req.url === '/api.wsdl') {
      res
        .writeHead(200, { 'Content-Type': 'application/xml' })
        .end(wsdl('http://127.0.0.1:' + server.address().port));
      return;
    }
    if (req.url === '/schema.xsd') {
      res.writeHead(200, { 'Content-Type': 'application/xml' }).end(xsd, () => {
        fetchedSchema = true;
      });
      return;
    }
    const version = req.url.split('/')[2];
    if (req.method !== 'POST' || !namespaces[version]) {
      res.writeHead(404).end();
      return;
    }
    let envelope = '';
    for await (const chunk of req) envelope += chunk.toString('utf8');
    requests.set(version, { envelope, headers: req.headers });
    const fault =
      version === '11'
        ? '<faultcode>s:Server</faultcode><faultstring>fixture error 11</faultstring><detail>detail-11</detail>'
        : '<s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">fixture error 12</s:Text></s:Reason><s:Detail>detail-12</s:Detail>';
    const type = version === '11' ? 'text/xml' : 'application/soap+xml';
    res
      .writeHead(500, { 'Content-Type': type })
      .end(
        `<s:Envelope xmlns:s="${namespaces[version]}"><s:Body><s:Fault>${fault}</s:Fault></s:Body></s:Envelope>`,
      );
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    await showSidebarView(page, 'API');
    await page.getByRole('button', { name: '컬렉션 추가', exact: true }).click();
    await page.getByRole('menuitem', { name: '가져오기', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'URL', exact: true }).click();
    await dialog
      .getByRole('textbox', { name: 'URL' })
      .fill('http://127.0.0.1:' + server.address().port + '/api.wsdl');
    await dialog.getByRole('button', { name: '가져오기', exact: true }).click();
    await expect.poll(() => fetchedSchema).toBe(true);
    await expect(dialog).toContainText('요청 2개');
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    const search = page.getByRole('searchbox', { name: '요청 찾기' });
    for (const version of Object.keys(namespaces)) {
      await search.fill('Read' + version);
      const row = page.getByRole('treeitem').filter({ hasText: 'Read' + version });
      await row.dblclick();
      const active = page.locator('.pane-cell.focused');
      await active.getByRole('button', { name: '보내기', exact: true }).click();
      const response = active.getByRole('region', { name: '응답', exact: true });
      await expect(response).toContainText('SOAP Fault');
      await expect(response).toContainText('fixture error ' + version);
      await expect(response).toContainText('detail-' + version);
      const record = requests.get(version);
      assert.ok(record.envelope.includes(namespaces[version]));
      assert.match(record.envelope, /<(\w+:)?sku[^>]*>\s*\?\s*<\//);
      const action = 'urn:read:' + version;
      if (version === '11') {
        assert.match(record.headers['content-type'], /^text\/xml/i);
        assert.equal(record.headers.soapaction.replaceAll('"', ''), action);
      } else {
        assert.match(record.headers['content-type'], /^application\/soap\+xml/i);
        assert.ok(record.headers['content-type'].includes(action));
      }
    }
    await search.fill('');
    console.log(
      'PASS native WSDL URL import follows relative XSD, sends SOAP 1.1 and 1.2 with their action, and displays both server Fault details',
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

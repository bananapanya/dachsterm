import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { expect } from '@playwright/test';

export async function testTcpPreview(invoke, root, path) {
  const sockets = new Set();
  const chunks = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', (chunk) => chunks.push(chunk));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const id = randomUUID();
  try {
    const layout = {
      name: 'Native preview',
      revision: '',
      fields: [
        { name: 'length', kind: 'total', width: 2 },
        { name: 'count', kind: 'number', width: 1, default: '1' },
        {
          name: 'items',
          kind: 'group',
          countField: 'count',
          fields: [{ name: 'label', kind: 'text', width: 3, default: '뷁' }],
        },
      ],
    };
    const config = {
      host: '127.0.0.1',
      port: server.address().port,
      encoding: 'cp949',
      framing: { kind: 'length', format: 'be', width: 2, includesHeader: true },
      sendLayout: layout.name,
    };
    const messages = [
      { mode: 'layout', value: { items: [{}] } },
      { mode: 'hex', value: '30 36 31 94 EE 20' },
      { mode: 'text', value: '061뷁 ' },
    ];
    const expected = '000830363194EE20';
    for (const message of messages) {
      const info = await invoke('api_tcp_preview', { config, layout, ...message });
      assert.deepEqual(info, {
        payloadBytes: 6,
        wireBytes: 8,
        hex: expected,
        fields: { length: '06', count: '1', items: [{ label: '뷁' }] },
        fieldError: null,
        truncated: false,
      });
    }
    const mismatch = await invoke('api_tcp_preview', { config, layout, mode: 'hex', value: 'FF' });
    assert.equal(mismatch.hex, '0003FF');
    assert.equal(mismatch.fields, null);
    assert.ok(mismatch.fieldError);
    await assert.rejects(
      invoke('api_tcp_preview', {
        config: { ...config, encoding: 'eucKr' },
        layout: null,
        mode: 'text',
        value: '뷁',
      }),
    );
    const template = '{{$seq}}';
    const literal = await invoke('api_tcp_preview', {
      config: { encoding: 'utf8', framing: { kind: 'raw' } },
      layout: null,
      mode: 'text',
      value: template,
    });
    assert.equal(literal.hex, Buffer.from(template).toString('hex').toUpperCase());
    assert.equal(sockets.size, 0);
    assert.equal(chunks.length, 0);

    await invoke('api_tcp_layout_save', { root, name: layout.name, fields: layout.fields });
    await invoke('api_tcp_open', {
      id,
      root,
      path,
      environment: '',
      source: { kind: 'local' },
      listener: false,
      config,
    });
    await expect
      .poll(async () => (await invoke('api_tcp_poll', { id, after: 0 })).state)
      .toBe('connected');
    for (const message of messages) await invoke('api_tcp_write', { id, ...message });
    await expect
      .poll(() => Buffer.concat(chunks).toString('hex').toUpperCase())
      .toBe(expected.repeat(3));
    console.log(
      'PASS disconnected TCP preview resolves no variables or sockets and all three input modes match actual framed CP949 bytes',
    );
  } finally {
    try {
      await invoke('api_tcp_close', { id });
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

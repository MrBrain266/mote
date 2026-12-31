const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mote-rpc-'));
process.env.MOTE_HOME = directory;
fs.writeFileSync(path.join(directory, 'ipc.token'), 'test-token');
const { rpc, address } = require('../dist/rpc.js');
after(() => fs.rmSync(directory, {recursive: true}));

test('Node IPC authenticates, handles split Unicode frames and propagates conflicts', async () => {
  const server = net.createServer(socket => {
    let request = '';
    socket.on('data', chunk => {
      request += chunk;
      if (!request.includes('\n')) return;
      const data = JSON.parse(request);
      assert.equal(data.token, 'test-token');
      if (data.method === 'write') socket.end('{"ok":false,"error":"version conflict"}\n');
      else {
        const reply = Buffer.from('{"ok":true,"result":{"summary":"记忆🌱"}}\n');
        socket.write(reply.subarray(0, 38));
        setImmediate(() => socket.end(reply.subarray(38)));
      }
    });
  });
  await new Promise(resolve => server.listen(address, resolve));
  try {
    assert.deepEqual(await rpc('read', {id:'test'}), {summary:'记忆🌱'});
    await assert.rejects(rpc('write', {}), /version conflict/);
    await assert.rejects(rpc('exec', {}), /Invalid request/);
    await assert.rejects(rpc('read', []), /Invalid request/);
    await assert.rejects(rpc('write', {body:'x'.repeat(1024 * 1024)}), /too large/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

const fallback = process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || homedir(), 'Mote')
  : path.join(process.env.XDG_STATE_HOME || path.join(homedir(), '.local/state'), 'mote');
export const memoryHome = path.resolve((process.env.MOTE_HOME || fallback).replace(/^~(?=[/\\]|$)/, homedir()));
export const address = process.platform === 'win32'
  ? `\\\\.\\pipe\\mote-${createHash('sha256').update(memoryHome.toLowerCase()).digest('hex').slice(0, 16)}`
  : path.join(memoryHome, 'daemon.sock');
const methods = new Set(['search', 'read', 'write', 'archive', 'context', 'status']);

export async function rpc(method: string, params: unknown): Promise<unknown> {
  if (!methods.has(method) || !params || typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('Invalid request');
  }
  let token: string;
  try { token = (await readFile(path.join(memoryHome, 'ipc.token'), 'utf8')).trim(); }
  catch { throw new Error('Daemon offline. Start “mote daemon” in a terminal, then Retry.'); }
  const frame = JSON.stringify({method, params, token}) + '\n';
  if (Buffer.byteLength(frame) > 1024 * 1024) throw new Error('Request is too large');
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(address);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(10000, () => socket.destroy(new Error('Daemon request timed out')));
    socket.on('connect', () => socket.write(frame));
    socket.on('error', () => reject(new Error('Daemon unavailable. Start “mote daemon”, then Retry.')));
    socket.on('end', () => { if (!buffer.includes('\n')) reject(new Error('Incomplete daemon response')); });
    socket.on('data', chunk => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 1024 * 1024) {
        reject(new Error('Response is too large')); socket.destroy(); return;
      }
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      socket.destroy();
      try {
        const reply = JSON.parse(buffer.slice(0, end));
        if (reply.ok) resolve(reply.result);
        else reject(new Error(reply.error));
      } catch (error) { reject(error); }
    });
  });
}

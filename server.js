// Multiplayer server for the game. Needs only Node.js (no installs).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || ''; // empty = admin actions on other players are off
const PAGE = path.join(__dirname, 'public', 'index.html');
const MAX_PLAYERS = 10, MAX_ROOMS = 200, MAX_MSG = 4000;
const rooms = new Map(); // code -> { players: Map(id -> client), next, host, mode, started }

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url !== '/' && url !== '/index.html') { res.writeHead(404); return res.end('Not found'); }
  const stream = fs.createReadStream(PAGE);
  stream.on('error', () => { res.writeHead(500); res.end('public/index.html is missing'); });
  stream.once('open', () => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    stream.pipe(res);
  });
});

/* ---------- minimal WebSocket ---------- */
function frame(opcode, data) {
  const n = data.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]);
  return Buffer.concat([head, data]);
}
function send(client, obj) {
  if (client.closed || client.socket.writableLength > 1e6) return;
  const data = Buffer.from(JSON.stringify(obj));
  if (data.length < 65536) client.socket.write(frame(1, data));
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (req.url.split('?')[0] !== '/ws' || !key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);

  const client = { socket, room: null, id: -1, name: 'Player', color: '#4f8cff', closed: false, alive: true };
  clients.add(client);
  let buf = Buffer.alloc(0), parts = [], size = 0;
  const drop = () => { if (client.closed) return; client.closed = true; clients.delete(client); leave(client); socket.destroy(); };

  socket.on('data', chunk => {
    client.alive = true;
    buf = Buffer.concat([buf, chunk]);
    while (!client.closed && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) return drop();
      if (!masked || len > MAX_MSG * 4) return drop();
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + len);
      if (op === 8) return drop();
      if (op === 9) { if (len < 126) socket.write(frame(10, data)); continue; }
      if (op === 10) continue;
      parts.push(data); size += data.length;
      if (size > MAX_MSG * 4) return drop();
      if (fin) {
        const text = Buffer.concat(parts).toString('utf8');
        parts = []; size = 0;
        try { onMessage(client, text); } catch (e) { console.error('bad message:', e.message); }
      }
    }
  });
  socket.on('error', drop);
  socket.on('close', drop);
  socket.on('end', drop);
});

const clients = new Set();
setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.socket.destroy(); continue; }
    c.alive = false;
    c.socket.write(frame(9, Buffer.alloc(0)));
  }
}, 30000);

/* ---------- rooms ---------- */
const clean = (s, max) => String(s || '').replace(/[<>]/g, '').slice(0, max);
const others = (room, me) => [...room.players.values()].filter(c => c !== me);
function roster(room) {
  const list = [...room.players.values()].map(c => ({ id: c.id, n: c.name, c: c.color }));
  for (const c of room.players.values()) send(c, { t: 'roster', list });
}
function enter(client, room, code, reply) {
  client.room = code;
  client.id = room.next++;
  room.players.set(client.id, client);
  send(client, { t: reply, code, id: client.id });
  roster(room);
}
function leave(client) {
  const code = client.room, room = rooms.get(code);
  client.room = null;
  if (!room) return;
  room.players.delete(client.id);
  if (client.id === room.host) {
    for (const c of room.players.values()) { c.room = null; send(c, { t: 'closed' }); }
    rooms.delete(code);
    return;
  }
  if (room.started && room.mode === 'team') for (const c of room.players.values()) send(c, { t: 'ev', e: 'dead', id: client.id });
  roster(room);
}

function onMessage(client, text) {
  if (text.length > MAX_MSG) return;
  const m = JSON.parse(text);
  if (!m || typeof m.t !== 'string') return;

  if (m.t === 'host' || m.t === 'join') {
    if (client.room) return;
    client.name = clean(m.n, 16) || 'Player';
    client.color = clean(m.c, 9) || '#4f8cff';
    if (m.t === 'host') {
      if (rooms.size >= MAX_ROOMS) return send(client, { t: 'err', m: 'The server is full. Try again later.' });
      let code;
      do { code = String(crypto.randomInt(1000, 10000)); } while (rooms.has(code));
      const room = { players: new Map(), next: 0, host: 0, mode: 'coop', started: false };
      rooms.set(code, room);
      return enter(client, room, code, 'hosted');
    }
    const code = String(m.code), room = rooms.get(code);
    if (!room) return send(client, { t: 'err', m: 'No room with that code.' });
    if (room.players.size >= MAX_PLAYERS) return send(client, { t: 'err', m: 'That room is full.' });
    return enter(client, room, code, 'joined');
  }

  const room = rooms.get(client.room);
  if (!room) return;
  const relay = msg => { for (const c of others(room, client)) send(c, msg); };
  switch (m.t) {
    case 'start':
      if (client.id !== room.host) return;
      room.started = true; room.mode = m.mode;
      return relay({ t: 'start', seed: m.seed, cfg: m.cfg });
    case 'p': case 'shot': case 'ev':
      return relay({ ...m, id: client.id });
    case 'ms':
      return relay({ ...m, f: client.id });
    case 'mh': {
      const to = room.players.get(m.to | 0);
      if (to) send(to, { ...m, f: client.id });
      return;
    }
    case 'chat':
      return relay({ t: 'chat', id: client.id, m: String(m.m || '').slice(0, 200) });
    case 'admin': case 'agive': {
      const to = room.players.get(m.to | 0);
      if (!to || !ADMIN_PASSWORD || m.pw !== ADMIN_PASSWORD) return;
      const { pw, ...safe } = m;
      return send(to, { ...safe, name: m.t === 'admin' ? clean(m.name, 16) : undefined, from: client.name });
    }
  }
}

server.listen(PORT, () => {
  console.log('Game server running.');
  console.log('  On this computer:  http://localhost:' + PORT);
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log('  Same Wi-Fi:        http://' + a.address + ':' + PORT);
});

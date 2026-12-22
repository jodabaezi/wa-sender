import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DisconnectReason } from '@whiskeysockets/baileys';
import {
  formatPairingCode,
  extractPhoneFromJid,
  WhatsAppManager
} from '../src/whatsapp.js';

function createTempAuthDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-auth-'));
}

function createMockSocket(overrides = {}) {
  const ev = new EventEmitter();
  const calls = {
    requestPairingCode: [],
    onWhatsApp: [],
    sendPresenceUpdate: [],
    sendMessage: [],
    end: 0
  };

  const sock = {
    ev,
    user: { id: '595981123456:12@s.whatsapp.net' },
    async requestPairingCode(digits) {
      calls.requestPairingCode.push(digits);
      return overrides.pairingCode ?? 'abcd1234';
    },
    async onWhatsApp(jid) {
      calls.onWhatsApp.push(jid);
      if (overrides.onWhatsApp) {
        return overrides.onWhatsApp(jid);
      }
      return [{ exists: true, jid }];
    },
    async sendPresenceUpdate(type, jid) {
      calls.sendPresenceUpdate.push({ type, jid });
      if (overrides.sendPresenceUpdate) {
        return overrides.sendPresenceUpdate(type, jid);
      }
    },
    async sendMessage(jid, content) {
      calls.sendMessage.push({ jid, content });
      if (overrides.sendMessage) {
        return overrides.sendMessage(jid, content);
      }
    },
    end() {
      calls.end += 1;
    },
    calls
  };

  return sock;
}

test('formatPairingCode and extractPhoneFromJid format values correctly', () => {
  assert.equal(formatPairingCode('abcd1234'), 'ABCD-1234');
  assert.equal(formatPairingCode('ab-cd 1234'), 'ABCD-1234');
  assert.equal(formatPairingCode('abc123'), 'ABC123');
  assert.equal(extractPhoneFromJid('595981123456:12@s.whatsapp.net'), '595981123456');
  assert.equal(extractPhoneFromJid('595981123456@s.whatsapp.net'), '595981123456');
  assert.equal(extractPhoneFromJid(null), null);
  assert.equal(extractPhoneFromJid(''), null);
});

test('hasSavedSession reflects presence of creds.json in authDir', () => {
  const authDir = createTempAuthDir();
  const manager = new WhatsAppManager({ authDir, createSocketFn: () => createMockSocket() });

  assert.equal(manager.hasSavedSession(), false);
  fs.writeFileSync(path.join(authDir, 'creds.json'), '{}', 'utf8');
  assert.equal(manager.hasSavedSession(), true);
});

test('requestPairingCode cleans phone, requests code, emits pairing status, and rejects invalid numbers', async () => {
  const authDir = createTempAuthDir();
  const mockSock = createMockSocket({ pairingCode: 'abcd1234' });
  const manager = new WhatsAppManager({
    authDir,
    createSocketFn: () => mockSock,
    reconnectDelayMs: 20
  });

  const statuses = [];
  manager.on('status', (s) => statuses.push(s));

  await assert.rejects(() => manager.requestPairingCode('12345'), /inválido/i);
  await assert.rejects(() => manager.requestPairingCode('1234567890123456'), /inválido/i);

  const code = await manager.requestPairingCode('+595 981 123 456');
  assert.equal(code, 'ABCD-1234');
  assert.deepEqual(mockSock.calls.requestPairingCode, ['595981123456']);

  const latest = manager.getStatus();
  assert.equal(latest.state, 'pairing');
  assert.equal(latest.pairingCode, 'ABCD-1234');
  assert.equal(latest.phone, '595981123456');
  assert.ok(statuses.some((s) => s.state === 'pairing' && s.pairingCode === 'ABCD-1234'));

  await manager.disconnect();
});

test('requestPairingCode throws if session is already registered', async () => {
  const authDir = createTempAuthDir();
  const mockSock = createMockSocket();
  const manager = new WhatsAppManager({
    authDir,
    createSocketFn: (opts) => {
      opts.auth.creds.registered = true;
      return mockSock;
    }
  });

  await assert.rejects(
    () => manager.requestPairingCode('595981123456'),
    /Ya hay una sesión activa\. Desvinculá primero para conectar otro número\./
  );

  await manager.disconnect();
});

test('connection.update open transitions to connected, extracts phone, and clears pairingCode', async () => {
  const authDir = createTempAuthDir();
  const mockSock = createMockSocket({ pairingCode: 'wxyz5678' });
  const manager = new WhatsAppManager({
    authDir,
    createSocketFn: () => mockSock
  });

  await manager.requestPairingCode('595981123456');
  assert.equal(manager.getStatus().pairingCode, 'WXYZ-5678');

  mockSock.ev.emit('connection.update', { connection: 'open' });

  const status = manager.getStatus();
  assert.equal(status.state, 'connected');
  assert.equal(status.phone, '595981123456');
  assert.equal(status.pairingCode, null);
  assert.equal(status.lastError, null);

  await manager.disconnect();
});

test('connection.update close (transient error) while connected emits disconnected_unexpected and schedules reconnect', async () => {
  const authDir = createTempAuthDir();
  const createdSockets = [];
  const manager = new WhatsAppManager({
    authDir,
    reconnectDelayMs: 25,
    createSocketFn: () => {
      const s = createMockSocket();
      createdSockets.push(s);
      return s;
    }
  });

  const unexpectedEvents = [];
  manager.on('disconnected_unexpected', (evt) => unexpectedEvents.push(evt));

  await manager.connect();
  createdSockets[0].ev.emit('connection.update', { connection: 'open' });
  assert.equal(manager.getStatus().state, 'connected');

  createdSockets[0].ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: Object.assign(new Error('Stream Errored'), {
        output: { statusCode: DisconnectReason.restartRequired }
      })
    }
  });

  assert.equal(manager.getStatus().state, 'connecting');
  assert.equal(unexpectedEvents.length, 1);
  assert.equal(unexpectedEvents[0].statusCode, DisconnectReason.restartRequired);

  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(createdSockets.length, 2);

  await manager.disconnect();
});

test('connection.update close with loggedOut clears authDir, sets disconnected, and emits disconnected_unexpected if connected', async () => {
  const authDir = createTempAuthDir();
  fs.writeFileSync(path.join(authDir, 'creds.json'), '{}', 'utf8');
  const createdSockets = [];
  const manager = new WhatsAppManager({
    authDir,
    reconnectDelayMs: 20,
    createSocketFn: () => {
      const s = createMockSocket();
      createdSockets.push(s);
      return s;
    }
  });

  const unexpectedEvents = [];
  manager.on('disconnected_unexpected', (evt) => unexpectedEvents.push(evt));

  await manager.connect();
  createdSockets[0].ev.emit('connection.update', { connection: 'open' });

  createdSockets[0].ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: Object.assign(new Error('Logged Out'), {
        output: { statusCode: DisconnectReason.loggedOut }
      })
    }
  });

  const status = manager.getStatus();
  assert.equal(status.state, 'disconnected');
  assert.equal(status.phone, null);
  assert.equal(status.pairingCode, null);
  assert.equal(status.lastError, 'Sesión cerrada desde WhatsApp. Volvé a vincular.');
  assert.equal(fs.existsSync(authDir), false);
  assert.equal(unexpectedEvents.length, 1);
  assert.equal(unexpectedEvents[0].statusCode, DisconnectReason.loggedOut);

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(createdSockets.length, 1);
});

test('disconnect({ clearAuth: true }) closes socket cleanly, removes authDir, does not auto-reconnect, sets disconnected', async () => {
  const authDir = createTempAuthDir();
  fs.writeFileSync(path.join(authDir, 'creds.json'), '{}', 'utf8');
  const createdSockets = [];
  const manager = new WhatsAppManager({
    authDir,
    reconnectDelayMs: 20,
    createSocketFn: () => {
      const s = createMockSocket();
      createdSockets.push(s);
      return s;
    }
  });

  await manager.connect();
  createdSockets[0].ev.emit('connection.update', { connection: 'open' });

  await manager.disconnect({ clearAuth: true });

  // Simulate late close event after manual disconnect
  createdSockets[0].ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: Object.assign(new Error('Connection Closed'), {
        output: { statusCode: DisconnectReason.connectionClosed }
      })
    }
  });

  assert.equal(createdSockets[0].calls.end, 1);
  assert.equal(fs.existsSync(authDir), false);
  assert.equal(manager.getStatus().state, 'disconnected');

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(createdSockets.length, 1);
});

test('checkNumberExists handles existing and non-existing numbers', async () => {
  const authDir = createTempAuthDir();
  let nextResponse = [];
  const mockSock = createMockSocket({
    onWhatsApp: () => nextResponse
  });
  const manager = new WhatsAppManager({
    authDir,
    createSocketFn: () => mockSock
  });

  await assert.rejects(() => manager.checkNumberExists('595981123456'), /conectado/i);

  await manager.connect();
  mockSock.ev.emit('connection.update', { connection: 'open' });

  nextResponse = [{ exists: true, jid: '595981123456@s.whatsapp.net' }];
  const found = await manager.checkNumberExists('595981123456');
  assert.deepEqual(found, { exists: true, jid: '595981123456@s.whatsapp.net' });
  assert.equal(mockSock.calls.onWhatsApp[0], '595981123456@s.whatsapp.net');

  nextResponse = [];
  const emptyRes = await manager.checkNumberExists('595981000000');
  assert.deepEqual(emptyRes, { exists: false, jid: null });

  nextResponse = [{ exists: false }];
  const falseRes = await manager.checkNumberExists('595981000001');
  assert.deepEqual(falseRes, { exists: false, jid: null });

  await manager.disconnect();
});

test('sendText with simulateTyping sends composing -> paused -> sendMessage and tolerates presence errors', async () => {
  const authDir = createTempAuthDir();
  const order = [];
  let failPresence = false;
  const mockSock = createMockSocket({
    sendPresenceUpdate: (type, jid) => {
      order.push(`presence:${type}:${jid}`);
      if (failPresence) {
        throw new Error('presence failed');
      }
    },
    sendMessage: (jid, content) => {
      order.push(`message:${jid}:${content.text}`);
    }
  });
  const manager = new WhatsAppManager({
    authDir,
    createSocketFn: () => mockSock
  });

  await assert.rejects(() => manager.sendText('595981123456@s.whatsapp.net', 'Hola'), /conectado/i);

  await manager.connect();
  mockSock.ev.emit('connection.update', { connection: 'open' });

  await manager.sendText('595981123456@s.whatsapp.net', 'Hola mundo', {
    simulateTyping: true,
    typingMs: 5
  });

  assert.deepEqual(order, [
    'presence:composing:595981123456@s.whatsapp.net',
    'presence:paused:595981123456@s.whatsapp.net',
    'message:595981123456@s.whatsapp.net:Hola mundo'
  ]);

  failPresence = true;
  await manager.sendText('595981123456@s.whatsapp.net', 'Segundo mensaje', {
    simulateTyping: true,
    typingMs: 1
  });
  assert.equal(mockSock.calls.sendMessage.length, 2);
  assert.equal(mockSock.calls.sendMessage[1].content.text, 'Segundo mensaje');

  await manager.disconnect();
});

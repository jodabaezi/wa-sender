import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CampaignRunner } from '../src/campaign.js';
import { createApp } from '../src/server.js';

class MockWhatsAppManager extends EventEmitter {
  constructor() {
    super();
    this._status = {
      state: 'disconnected',
      phone: null,
      pairingCode: null,
      lastError: null
    };
    this.calls = [];
    this.pairHandler = async (phone) => {
      const digits = String(phone ?? '').replace(/\D/g, '');
      if (digits.length < 8) {
        throw new Error('Número de teléfono inválido');
      }
      const code = 'ABCD-1234';
      this.setStatus({ state: 'pairing', pairingCode: code, phone: digits, lastError: null });
      return code;
    };
    this.connectHandler = async () => {
      this.setStatus({ state: 'connected', phone: '595981000000', pairingCode: null, lastError: null });
    };
    this.disconnectHandler = async ({ clearAuth = false } = {}) => {
      this.calls.push({ method: 'disconnect', clearAuth });
      this.setStatus({ state: 'disconnected', phone: null, pairingCode: null, lastError: null });
    };
    this.checkNumberHandler = async (phone) => ({
      exists: true,
      jid: `${phone}@s.whatsapp.net`
    });
    this.sendTextHandler = async () => {};
  }

  getStatus() {
    return { ...this._status };
  }

  setStatus(patch) {
    this._status = { ...this._status, ...patch };
    this.emit('status', this.getStatus());
  }

  async requestPairingCode(phone) {
    this.calls.push({ method: 'requestPairingCode', phone });
    return this.pairHandler(phone);
  }

  async connect() {
    this.calls.push({ method: 'connect' });
    return this.connectHandler();
  }

  async disconnect(opts) {
    return this.disconnectHandler(opts);
  }

  async checkNumberExists(phone) {
    this.calls.push({ method: 'checkNumberExists', phone });
    return this.checkNumberHandler(phone);
  }

  async sendText(jid, text, opts) {
    this.calls.push({ method: 'sendText', jid, text, opts });
    return this.sendTextHandler(jid, text, opts);
  }
}

function createBlockingSleep() {
  const pending = [];
  const sleepFn = (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const entry = { ms, resolve };
      const onAbort = () => {
        const idx = pending.indexOf(entry);
        if (idx >= 0) pending.splice(idx, 1);
        resolve();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      pending.push(entry);
    });
  return {
    sleepFn,
    pending,
    releaseAll() {
      while (pending.length > 0) {
        pending.shift().resolve();
      }
    }
  };
}

function parseSseChunks(buffer) {
  const events = [];
  const parts = buffer.split('\n\n');
  const remainder = parts.pop() ?? '';

  for (const rawBlock of parts) {
    const lines = rawBlock.split('\n');
    let eventName = 'message';
    const dataLines = [];
    for (const line of lines) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      const rawData = dataLines.join('\n');
      events.push({ event: eventName, data: JSON.parse(rawData) });
    }
  }

  return { events, remainder };
}

describe('HTTP + SSE server', () => {
  let tmpDir;
  let configPath;
  let waManager;
  let campaignRunner;
  let server;
  let closeSseClients;
  let baseUrl;
  let blocker;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sender-server-'));
    configPath = path.join(tmpDir, 'config.json');
    waManager = new MockWhatsAppManager();
    blocker = createBlockingSleep();
    campaignRunner = new CampaignRunner({
      waClient: waManager,
      sleepFn: blocker.sleepFn,
      randomFn: () => 0
    });

    const created = createApp({
      waManager,
      campaignRunner,
      configPath,
      heartbeatMs: 0
    });
    closeSseClients = created.closeSseClients;

    server = await new Promise((resolve) => {
      const srv = created.app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    campaignRunner.cancel();
    blocker.releaseAll();
    closeSseClients();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/status returns 200 with { wa, campaign, config }', async () => {
    const res = await fetch(`${baseUrl}/api/status`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.wa.state, 'disconnected');
    assert.equal(body.campaign.state, 'idle');
    assert.equal(body.config.defaultCountryCode, '595');
    assert.equal(body.config.splitByParagraph, true);
  });

  it('POST /api/sheets/parse parses TSV using saved defaultCountryCode when omitted', async () => {
    // Save custom defaultCountryCode first
    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultCountryCode: '54' })
    });
    assert.equal(cfgRes.status, 200);

    const tsv = 'Nombre\tTelefono\nAna\t0911223344\nLuis\t123';
    const res = await fetch(`${baseUrl}/api/sheets/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: tsv })
    });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.deepEqual(body.headers, ['Nombre', 'Telefono']);
    assert.equal(body.phoneColumn, 'Telefono');
    assert.equal(body.stats.total, 2);
    assert.equal(body.stats.valid, 1);
    assert.equal(body.stats.invalid, 1);
    assert.equal(body.contacts[0].normalizedPhone, '54911223344');
    assert.equal(body.contacts[1].valid, false);
  });

  it('POST /api/config persists partial settings and GET /api/status reflects them', async () => {
    const res = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        batchSize: 25,
        simulateTyping: false,
        template: 'Hola *{{Nombre}}*'
      })
    });
    assert.equal(res.status, 200);
    const saved = await res.json();
    assert.equal(saved.config.batchSize, 25);
    assert.equal(saved.config.simulateTyping, false);
    assert.equal(saved.config.template, 'Hola *{{Nombre}}*');
    assert.equal(saved.config.defaultCountryCode, '595');

    const statusRes = await fetch(`${baseUrl}/api/status`);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.config.batchSize, 25);
    assert.equal(statusBody.config.simulateTyping, false);
    assert.equal(statusBody.config.template, 'Hola *{{Nombre}}*');
  });

  it('POST /api/config rejects non-object payloads with 400 JSON error', async () => {
    const res = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(['not', 'an', 'object'])
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(typeof body.error === 'string' && body.error.length > 0);
  });

  it('POST /api/wa/pair returns { pairingCode, wa } for valid phone and 400 { error } on error', async () => {
    const okRes = await fetch(`${baseUrl}/api/wa/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+595 981 123 456' })
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.pairingCode, 'ABCD-1234');
    assert.equal(okBody.wa.state, 'pairing');

    const badRes = await fetch(`${baseUrl}/api/wa/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '123' })
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.match(badBody.error, /inválido/i);
  });

  it('POST /api/wa/reconnect and POST /api/wa/logout update WhatsApp state', async () => {
    const recRes = await fetch(`${baseUrl}/api/wa/reconnect`, { method: 'POST' });
    assert.equal(recRes.status, 200);
    const recBody = await recRes.json();
    assert.equal(recBody.wa.state, 'connected');

    const outRes = await fetch(`${baseUrl}/api/wa/logout`, { method: 'POST' });
    assert.equal(outRes.status, 200);
    const outBody = await outRes.json();
    assert.equal(outBody.wa.state, 'disconnected');
    assert.ok(waManager.calls.some((c) => c.method === 'disconnect' && c.clearAuth === true));
  });

  it('GET /shared/template.js returns 200 application/javascript containing insertVariableAtCursor', async () => {
    const res = await fetch(`${baseUrl}/shared/template.js`);
    assert.equal(res.status, 200);
    const contentType = res.headers.get('content-type') || '';
    assert.match(contentType, /application\/javascript/);
    const source = await res.text();
    assert.ok(source.includes('insertVariableAtCursor'));
  });

  it('GET /api/events opens SSE stream, receives initial state and subsequent wa_status and campaign events', async () => {
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const received = [];

    async function readUntil(predicate) {
      while (!predicate(received)) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseChunks(buffer);
        buffer = parsed.remainder;
        received.push(...parsed.events);
      }
    }

    await readUntil((evts) => evts.some((e) => e.event === 'state'));
    const initial = received.find((e) => e.event === 'state');
    assert.equal(initial.data.wa.state, 'disconnected');
    assert.equal(initial.data.campaign.state, 'idle');

    waManager.setStatus({ state: 'connected', phone: '595981111222' });
    await readUntil((evts) => evts.some((e) => e.event === 'wa_status'));
    const waEvt = received.find((e) => e.event === 'wa_status');
    assert.equal(waEvt.data.state, 'connected');
    assert.equal(waEvt.data.phone, '595981111222');

    // Also verify campaign update event flows over SSE
    const startRes = await fetch(`${baseUrl}/api/campaign/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contacts: [
          { id: 'c-1', normalizedPhone: '595981111111', valid: true, selected: true, variables: { Nombre: 'Ana' } },
          { id: 'c-2', normalizedPhone: '595981222222', valid: true, selected: true, variables: { Nombre: 'Luis' } }
        ],
        template: 'Hola {{Nombre}}'
      })
    });
    assert.equal(startRes.status, 200);

    await readUntil((evts) => evts.some((e) => e.event === 'campaign' && e.data.state === 'running'));
    const campEvt = received.find((e) => e.event === 'campaign' && e.data.state === 'running');
    assert.equal(campEvt.data.total, 2);

    controller.abort();
    await reader.cancel().catch(() => {});
  });

  it('waManager emitting disconnected_unexpected triggers campaignRunner.handleConnectionLost()', async () => {
    waManager.setStatus({ state: 'connected', phone: '595981000000' });

    const startRes = await fetch(`${baseUrl}/api/campaign/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contacts: [
          { id: 'c-1', normalizedPhone: '595981111111', valid: true, selected: true, variables: { Nombre: 'Ana' } },
          { id: 'c-2', normalizedPhone: '595981222222', valid: true, selected: true, variables: { Nombre: 'Luis' } }
        ],
        template: 'Hola {{Nombre}}',
        settings: { contactDelayMinSec: 10, contactDelayMaxSec: 10, simulateTyping: false }
      })
    });
    assert.equal(startRes.status, 200);

    // Emit unexpected disconnection while campaign is running
    waManager.setStatus({ state: 'connecting', lastError: 'Connection lost' });
    waManager.emit('disconnected_unexpected', { statusCode: 428, reason: 'Connection lost' });

    const statusRes = await fetch(`${baseUrl}/api/status`);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.campaign.state, 'paused');
    assert.match(statusBody.campaign.pauseReason, /conexión/i);
  });

  it('campaign control endpoints (start/pause/resume/cancel/retry-failed) return JSON and 400 on invalid state', async () => {
    // Starting while disconnected -> 400 JSON
    const badStart = await fetch(`${baseUrl}/api/campaign/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contacts: [{ id: 'c-1', normalizedPhone: '595981111111', valid: true, selected: true }],
        template: 'Hola'
      })
    });
    assert.equal(badStart.status, 400);
    const badStartBody = await badStart.json();
    assert.match(badStartBody.error, /conectado/i);

    // Retry failed when idle -> 400 JSON
    const badRetry = await fetch(`${baseUrl}/api/campaign/retry-failed`, { method: 'POST' });
    assert.equal(badRetry.status, 400);

    // Connect and start
    waManager.setStatus({ state: 'connected', phone: '595981000000' });
    const startRes = await fetch(`${baseUrl}/api/campaign/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contacts: [
          { id: 'c-1', normalizedPhone: '595981111111', valid: true, selected: true },
          { id: 'c-2', normalizedPhone: '595981222222', valid: true, selected: true },
          { id: 'c-3', normalizedPhone: '595981333333', valid: true, selected: true }
        ],
        template: 'Hola',
        settings: { contactDelayMinSec: 5, contactDelayMaxSec: 5, simulateTyping: false }
      })
    });
    assert.equal(startRes.status, 200);

    // Pause
    const pauseRes = await fetch(`${baseUrl}/api/campaign/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Pausa manual' })
    });
    assert.equal(pauseRes.status, 200);
    const pauseBody = await pauseRes.json();
    assert.equal(pauseBody.campaign.state, 'paused');
    assert.equal(pauseBody.campaign.pauseReason, 'Pausa manual');

    // Resume while disconnected -> 400
    waManager.setStatus({ state: 'disconnected' });
    const badResume = await fetch(`${baseUrl}/api/campaign/resume`, { method: 'POST' });
    assert.equal(badResume.status, 400);

    // Reconnect and resume
    waManager.setStatus({ state: 'connected', phone: '595981000000' });
    const resumeRes = await fetch(`${baseUrl}/api/campaign/resume`, { method: 'POST' });
    assert.equal(resumeRes.status, 200);
    const resumeBody = await resumeRes.json();
    assert.equal(resumeBody.campaign.state, 'running');

    // Cancel
    const cancelRes = await fetch(`${baseUrl}/api/campaign/cancel`, { method: 'POST' });
    assert.equal(cancelRes.status, 200);
    const cancelBody = await cancelRes.json();
    assert.equal(cancelBody.campaign.state, 'cancelled');
  });

  it('returns JSON 400 (never HTML) for malformed JSON body on /api/*', async () => {
    const res = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json'
    });
    assert.equal(res.status, 400);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const body = await res.json();
    assert.ok(typeof body.error === 'string' && body.error.length > 0);
  });

  it('clean teardown closes active SSE clients and heartbeat intervals without hanging', async () => {
    // Spin up a second server instance with a short heartbeat interval to verify cleanup
    const created = createApp({
      waManager,
      campaignRunner,
      configPath,
      heartbeatMs: 50
    });
    const srv = await new Promise((resolve) => {
      const s = created.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = srv.address();

    const sseRes = await fetch(`http://127.0.0.1:${port}/api/events`);
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    await reader.read(); // read initial state

    // Close SSE clients & server
    created.closeSseClients();
    await new Promise((resolve) => srv.close(resolve));

    // Stream should reach EOF cleanly
    const next = await reader.read();
    assert.equal(next.done, true);
  });
});

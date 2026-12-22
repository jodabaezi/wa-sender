import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CampaignRunner } from '../src/campaign.js';

function createMockWaClient(overrides = {}) {
  let state = overrides.state ?? 'connected';
  const calls = [];

  return {
    calls,
    setState(nextState) {
      state = nextState;
    },
    getStatus() {
      return { state, phone: '595981000000', pairingCode: null, lastError: null };
    },
    async checkNumberExists(phone) {
      calls.push({ type: 'check', phone });
      if (overrides.checkNumberExists) {
        return overrides.checkNumberExists(phone);
      }
      return { exists: true, jid: `${phone}@s.whatsapp.net` };
    },
    async sendText(jid, text, opts) {
      calls.push({ type: 'send', jid, text, opts });
      if (overrides.sendText) {
        return overrides.sendText(jid, text, opts);
      }
    }
  };
}

function waitForState(runner, targetStates, timeoutMs = 2000) {
  const targets = Array.isArray(targetStates) ? targetStates : [targetStates];
  const current = runner.getSnapshot();
  if (targets.includes(current.state)) {
    return Promise.resolve(current);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      runner.off('update', onUpdate);
      reject(
        new Error(
          `Timeout waiting for state ${targets.join('|')}; current=${runner.getSnapshot().state}`
        )
      );
    }, timeoutMs);
    const onUpdate = (snap) => {
      if (targets.includes(snap.state)) {
        clearTimeout(timer);
        runner.off('update', onUpdate);
        resolve(snap);
      }
    };
    runner.on('update', onUpdate);
  });
}

function makeContacts(list) {
  return list.map((c, idx) => ({
    id: c.id ?? `c-${idx + 1}`,
    rawPhone: c.rawPhone ?? c.normalizedPhone,
    normalizedPhone: c.normalizedPhone,
    valid: c.valid ?? true,
    selected: c.selected ?? true,
    variables: c.variables ?? { Nombre: c.name ?? `User ${idx + 1}`, Telefono: c.normalizedPhone }
  }));
}

describe('CampaignRunner', () => {
  it('sends a 3-part paragraph-split message to 2 contacts with exact part and contact delays', async () => {
    const waClient = createMockWaClient();
    const sleepEvents = [];

    const sleepFn = async (ms, signal) => {
      if (signal?.aborted) return;
      sleepEvents.push({ ms, activity: runner.getSnapshot().activity, countdownSec: runner.getSnapshot().countdownSec });
    };

    // randomFn returns 0 -> always picks minimum of range
    const runner = new CampaignRunner({
      waClient,
      sleepFn,
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981111111', name: 'Juan' },
      { normalizedPhone: '595981222222', name: 'María' }
    ]);

    const template = 'Hola *{{Nombre}}*\n\nTe escribimos por tu consulta.\n\nSaludos!';
    const initial = runner.start({
      contacts,
      template,
      settings: {
        splitByParagraph: true,
        splitMode: 'paragraph',
        partDelayMinSec: 2,
        partDelayMaxSec: 4,
        contactDelayMinSec: 5,
        contactDelayMaxSec: 10,
        batchPauseEnabled: false,
        simulateTyping: true
      }
    });

    assert.equal(initial.state, 'running');
    assert.equal(initial.total, 2);

    const done = await waitForState(runner, 'completed');
    assert.equal(done.state, 'completed');
    assert.equal(done.sent, 2);
    assert.equal(done.failed, 0);
    assert.equal(done.noWhatsapp, 0);
    assert.equal(done.pending, 0);
    assert.equal(done.currentIndex, -1);
    assert.ok(done.startedAt);
    assert.ok(done.finishedAt);

    const sends = waClient.calls.filter((c) => c.type === 'send');
    assert.equal(sends.length, 6);
    assert.deepEqual(
      sends.map((s) => [s.jid, s.text]),
      [
        ['595981111111@s.whatsapp.net', 'Hola *Juan*'],
        ['595981111111@s.whatsapp.net', 'Te escribimos por tu consulta.'],
        ['595981111111@s.whatsapp.net', 'Saludos!'],
        ['595981222222@s.whatsapp.net', 'Hola *María*'],
        ['595981222222@s.whatsapp.net', 'Te escribimos por tu consulta.'],
        ['595981222222@s.whatsapp.net', 'Saludos!']
      ]
    );

    // Every sendText call received simulateTyping=true and typingMs=800 (since randomFn()=0)
    for (const s of sends) {
      assert.equal(s.opts.simulateTyping, true);
      assert.equal(s.opts.typingMs, 800);
    }

    // Delays:
    // Contact 1: part 1->2 (2s), part 2->3 (2s) = 4 ticks
    // Contact 1->2 delay: 5s = 5 ticks
    // Contact 2: part 1->2 (2s), part 2->3 (2s) = 4 ticks
    // No delay after last contact!
    // Total = 13 one-second ticks
    assert.equal(sleepEvents.length, 13);
    assert.ok(sleepEvents.every((e) => e.ms === 1000));

    // Verify displayName was extracted from non-phone variable
    assert.equal(done.items[0].displayName, 'Juan');
    assert.equal(done.items[0].partsSent, 3);
    assert.equal(done.items[0].partsTotal, 3);
    assert.equal(done.items[1].displayName, 'María');
  });

  it('triggers batch pause right after batchSize sent contacts and not after the last contact', async () => {
    const waClient = createMockWaClient();
    const waitLog = [];

    const sleepFn = async (ms, signal) => {
      if (signal?.aborted) return;
      const snap = runner.getSnapshot();
      waitLog.push({ activity: snap.activity, countdownSec: snap.countdownSec, sent: snap.sent });
    };

    const runner = new CampaignRunner({
      waClient,
      sleepFn,
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'Uno' },
      { normalizedPhone: '595981000002', name: 'Dos' },
      { normalizedPhone: '595981000003', name: 'Tres' }
    ]);

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: {
        splitByParagraph: false,
        contactDelayMinSec: 3,
        contactDelayMaxSec: 3,
        batchPauseEnabled: true,
        batchSize: 2,
        batchPauseSec: 10,
        simulateTyping: false
      }
    });

    const done = await waitForState(runner, 'completed');
    assert.equal(done.sent, 3);

    // After contact 1 (sent=1): normal contact delay of 3s
    const afterFirst = waitLog.filter((w) => w.sent === 1);
    assert.equal(afterFirst.length, 3);
    assert.ok(afterFirst[0].activity.includes('Esperando'));

    // After contact 2 (sent=2): batch pause of 10s (instead of normal contact delay)
    const afterSecond = waitLog.filter((w) => w.sent === 2);
    assert.equal(afterSecond.length, 10);
    assert.ok(afterSecond[0].activity.includes('Pausa de lote'));
    assert.equal(afterSecond[0].countdownSec, 10);
    assert.equal(afterSecond[9].countdownSec, 1);

    // After contact 3 (sent=3): no pause at all
    const afterThird = waitLog.filter((w) => w.sent === 3);
    assert.equal(afterThird.length, 0);
  });

  it('marks no_whatsapp when checkNumberExists returns exists=false and continues immediately', async () => {
    const waClient = createMockWaClient({
      async checkNumberExists(phone) {
        if (phone === '595981000001') {
          return { exists: false, jid: null };
        }
        return { exists: true, jid: `${phone}@s.whatsapp.net` };
      }
    });

    const sleepCalls = [];
    const runner = new CampaignRunner({
      waClient,
      sleepFn: async (ms, signal) => {
        if (!signal?.aborted) sleepCalls.push(ms);
      },
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'SinWA' },
      { normalizedPhone: '595981000002', name: 'ConWA' }
    ]);

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: {
        splitByParagraph: false,
        contactDelayMinSec: 30,
        contactDelayMaxSec: 30,
        batchPauseEnabled: false,
        simulateTyping: false
      }
    });

    const done = await waitForState(runner, 'completed');
    assert.equal(done.sent, 1);
    assert.equal(done.noWhatsapp, 1);
    assert.equal(done.failed, 0);
    assert.equal(done.items[0].status, 'no_whatsapp');
    assert.match(done.items[0].error, /no registrado/i);
    assert.equal(done.items[1].status, 'sent');

    // No contact delay after no_whatsapp, and no delay after last contact -> 0 sleeps
    assert.equal(sleepCalls.length, 0);
    assert.equal(waClient.calls.filter((c) => c.type === 'send').length, 1);
  });

  it('aborts a long wait immediately on pause() (< 50ms) and finishes cleanly on resume()', async () => {
    const waClient = createMockWaClient();
    // Use real defaultSleep (no custom sleepFn!) to prove real AbortSignal timer cancellation
    const runner = new CampaignRunner({
      waClient,
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'Primero' },
      { normalizedPhone: '595981000002', name: 'Segundo' }
    ]);

    let enteredWait;
    const waitStarted = new Promise((resolve) => {
      enteredWait = resolve;
    });

    runner.on('update', (snap) => {
      if (snap.state === 'running' && snap.countdownSec === 120) {
        enteredWait();
      }
    });

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: {
        splitByParagraph: false,
        contactDelayMinSec: 30,
        contactDelayMaxSec: 30,
        batchPauseEnabled: true,
        batchSize: 1,
        batchPauseSec: 120,
        simulateTyping: false
      }
    });

    await waitStarted;

    const t0 = Date.now();
    const pausedSnap = runner.pause('Pausa manual de prueba');
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 50, `Expected immediate pause, took ${elapsed}ms`);
    assert.equal(pausedSnap.state, 'paused');
    assert.equal(pausedSnap.pauseReason, 'Pausa manual de prueba');
    assert.equal(pausedSnap.countdownSec, 0);
    assert.equal(pausedSnap.sent, 1);
    assert.equal(pausedSnap.pending, 1);

    // Wait briefly to confirm zero additional messages are sent while paused
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(waClient.calls.filter((c) => c.type === 'send').length, 1);

    // Now resume and verify remaining contact is sent
    runner.resume();
    const done = await waitForState(runner, 'completed');
    assert.equal(done.sent, 2);
    assert.equal(done.pending, 0);
    assert.equal(waClient.calls.filter((c) => c.type === 'send').length, 2);
  });

  it('aborts a long wait immediately on cancel() (< 50ms) and sends zero additional messages', async () => {
    const waClient = createMockWaClient();
    const runner = new CampaignRunner({
      waClient,
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'Primero' },
      { normalizedPhone: '595981000002', name: 'Segundo' }
    ]);

    let enteredWait;
    const waitStarted = new Promise((resolve) => {
      enteredWait = resolve;
    });

    runner.on('update', (snap) => {
      if (snap.state === 'running' && snap.countdownSec === 30) {
        enteredWait();
      }
    });

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: {
        splitByParagraph: false,
        contactDelayMinSec: 30,
        contactDelayMaxSec: 30,
        batchPauseEnabled: false,
        simulateTyping: false
      }
    });

    await waitStarted;

    const t0 = Date.now();
    const cancelledSnap = runner.cancel();
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 50, `Expected immediate cancel, took ${elapsed}ms`);
    assert.equal(cancelledSnap.state, 'cancelled');
    assert.equal(cancelledSnap.countdownSec, 0);
    assert.ok(cancelledSnap.finishedAt);
    assert.equal(cancelledSnap.sent, 1);
    assert.equal(cancelledSnap.pending, 1);

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(waClient.calls.filter((c) => c.type === 'send').length, 1);
  });

  it('auto-pauses on handleConnectionLost() with a clear reason and keeps remaining contacts pending', async () => {
    const waClient = createMockWaClient();
    const runner = new CampaignRunner({
      waClient,
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'Ana' },
      { normalizedPhone: '595981000002', name: 'Beto' },
      { normalizedPhone: '595981000003', name: 'Carla' }
    ]);

    let enteredWait;
    const waitStarted = new Promise((resolve) => {
      enteredWait = resolve;
    });

    runner.on('update', (snap) => {
      if (snap.state === 'running' && snap.countdownSec === 20) {
        enteredWait();
      }
    });

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: {
        splitByParagraph: false,
        contactDelayMinSec: 20,
        contactDelayMaxSec: 20,
        batchPauseEnabled: false,
        simulateTyping: false
      }
    });

    await waitStarted;

    waClient.setState('connecting');
    runner.handleConnectionLost();

    const snap = runner.getSnapshot();
    assert.equal(snap.state, 'paused');
    assert.match(snap.pauseReason, /Conexión con WhatsApp perdida/i);
    assert.equal(snap.sent, 1);
    assert.equal(snap.failed, 0);
    assert.equal(snap.pending, 2);
    assert.equal(snap.items[1].status, 'pending');
    assert.equal(snap.items[2].status, 'pending');

    // Trying to resume while still disconnected throws
    assert.throws(() => runner.resume(), /conectado/i);

    // Reconnect and resume
    waClient.setState('connected');
    runner.cancel(); // clean exit without waiting 20s
  });

  it('retryFailed() re-runs only failed items while leaving sent and no_whatsapp untouched', async () => {
    let failSecond = true;
    const waClient = createMockWaClient({
      async checkNumberExists(phone) {
        if (phone === '595981000003') {
          return { exists: false, jid: null };
        }
        return { exists: true, jid: `${phone}@s.whatsapp.net` };
      },
      async sendText(jid) {
        if (jid === '595981000002@s.whatsapp.net' && failSecond) {
          throw new Error('Timeout de red');
        }
      }
    });

    const runner = new CampaignRunner({
      waClient,
      sleepFn: async () => {},
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'Ok' },
      { normalizedPhone: '595981000002', name: 'Falla' },
      { normalizedPhone: '595981000003', name: 'SinWA' }
    ]);

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: {
        splitByParagraph: false,
        contactDelayMinSec: 1,
        contactDelayMaxSec: 1,
        batchPauseEnabled: false,
        simulateTyping: false
      }
    });

    const firstDone = await waitForState(runner, 'completed');
    assert.equal(firstDone.sent, 1);
    assert.equal(firstDone.failed, 1);
    assert.equal(firstDone.noWhatsapp, 1);
    assert.equal(firstDone.items[1].error, 'Timeout de red');

    // Clear recorded calls and fix the failure
    waClient.calls.length = 0;
    failSecond = false;

    const retryStart = runner.retryFailed();
    assert.equal(retryStart.state, 'running');
    assert.equal(retryStart.items[0].status, 'sent');
    assert.equal(retryStart.items[1].status, 'pending');
    assert.equal(retryStart.items[2].status, 'no_whatsapp');

    const secondDone = await waitForState(runner, 'completed');
    assert.equal(secondDone.sent, 2);
    assert.equal(secondDone.failed, 0);
    assert.equal(secondDone.noWhatsapp, 1);
    assert.equal(secondDone.items[1].status, 'sent');
    assert.equal(secondDone.items[1].error, null);

    // Only contact 2 was checked and sent during retry
    const retriedChecks = waClient.calls.filter((c) => c.type === 'check').map((c) => c.phone);
    const retriedSends = waClient.calls.filter((c) => c.type === 'send').map((c) => c.jid);
    assert.deepEqual(retriedChecks, ['595981000002']);
    assert.deepEqual(retriedSends, ['595981000002@s.whatsapp.net']);
  });

  it('validates start preconditions (disconnected, empty template, no valid contacts, already running)', () => {
    const waClient = createMockWaClient({ state: 'disconnected' });
    const runner = new CampaignRunner({ waClient, sleepFn: async () => {} });
    const validContacts = makeContacts([{ normalizedPhone: '595981000001', name: 'Juan' }]);

    assert.throws(
      () => runner.start({ contacts: validContacts, template: 'Hola', settings: {} }),
      /conectado/i
    );

    waClient.setState('connected');
    assert.throws(
      () => runner.start({ contacts: validContacts, template: '   ', settings: {} }),
      /plantilla|vací/i
    );

    assert.throws(
      () =>
        runner.start({
          contacts: [
            { id: 'c-1', normalizedPhone: '595981000001', valid: false, selected: true, variables: {} },
            { id: 'c-2', normalizedPhone: '595981000002', valid: true, selected: false, variables: {} }
          ],
          template: 'Hola',
          settings: {}
        }),
      /contactos/i
    );
  });

  it('resumes mid-contact without duplicating already-sent parts', async () => {
    const waClient = createMockWaClient();
    const runner = new CampaignRunner({
      waClient,
      randomFn: () => 0
    });

    const contacts = makeContacts([{ normalizedPhone: '595981000001', name: 'Juan' }]);

    let pausedOnce = false;
    const pausedPromise = new Promise((resolve) => {
      runner.on('update', (snap) => {
        if (!pausedOnce && snap.state === 'running' && snap.items[0].partsSent === 1 && snap.countdownSec > 0) {
          pausedOnce = true;
          runner.pause('Pausa entre partes');
          resolve();
        }
      });
    });

    runner.start({
      contacts,
      template: 'Parte 1\n\nParte 2\n\nParte 3',
      settings: {
        splitByParagraph: true,
        splitMode: 'paragraph',
        partDelayMinSec: 15,
        partDelayMaxSec: 15,
        simulateTyping: false
      }
    });

    await pausedPromise;
    assert.equal(runner.getSnapshot().state, 'paused');
    assert.equal(runner.getSnapshot().items[0].partsSent, 1);

    // Swap sleepFn to fast for the remainder of the test
    runner._sleepFn = async () => {};
    runner.resume();

    const done = await waitForState(runner, 'completed');
    assert.equal(done.sent, 1);
    assert.equal(done.items[0].partsSent, 3);
    assert.deepEqual(
      waClient.calls.filter((c) => c.type === 'send').map((c) => c.text),
      ['Parte 1', 'Parte 2', 'Parte 3']
    );
  });

  it('auto-pauses and reverts item to pending when connection drops during sendText', async () => {
    const waClient = createMockWaClient({
      async sendText() {
        waClient.setState('disconnected');
        throw new Error('Socket closed');
      }
    });

    const runner = new CampaignRunner({ waClient, sleepFn: async () => {} });
    const contacts = makeContacts([{ normalizedPhone: '595981000001', name: 'Juan' }]);

    runner.start({
      contacts,
      template: 'Hola {{Nombre}}',
      settings: { splitByParagraph: false, simulateTyping: false }
    });

    const paused = await waitForState(runner, 'paused');
    assert.equal(paused.state, 'paused');
    assert.match(paused.pauseReason, /Conexión con WhatsApp perdida/i);
    assert.equal(paused.failed, 0);
    assert.equal(paused.pending, 1);
    assert.equal(paused.items[0].status, 'pending');

    // Cannot start a new campaign while paused
    assert.throws(
      () => runner.start({ contacts, template: 'Hola', settings: {} }),
      /en curso/i
    );
  });

  it('marks item failed when rendered message is empty after variable substitution', async () => {
    const waClient = createMockWaClient();
    const runner = new CampaignRunner({ waClient, sleepFn: async () => {} });
    const contacts = makeContacts([
      { normalizedPhone: '595981000001', variables: { Nombre: '', Telefono: '595981000001' } }
    ]);

    runner.start({
      contacts,
      template: '*{{Nombre}}*',
      settings: { splitByParagraph: true, simulateTyping: false }
    });

    const done = await waitForState(runner, 'completed');
    assert.equal(done.failed, 1);
    assert.equal(done.items[0].status, 'failed');
    assert.equal(done.items[0].error, 'Mensaje vacío tras reemplazar variables');
  });

  it('does not duplicate the just-sent part on rapid pause() + resume() while sendText() is in flight', async () => {
    let releaseFirstSend;
    let releaseFinalSend;
    let firstSendStarted;
    let finalSendStarted;

    const firstSendEntered = new Promise((resolve) => {
      firstSendStarted = resolve;
    });
    const finalSendEntered = new Promise((resolve) => {
      finalSendStarted = resolve;
    });

    const waClient = createMockWaClient({
      async sendText(jid, text) {
        if (jid === '595981000001@s.whatsapp.net' && text === 'Parte 1') {
          firstSendStarted();
          await new Promise((resolve) => {
            releaseFirstSend = resolve;
          });
        } else if (jid === '595981000001@s.whatsapp.net' && text === 'Parte 2') {
          finalSendStarted();
          await new Promise((resolve) => {
            releaseFinalSend = resolve;
          });
        }
      }
    });

    const runner = new CampaignRunner({
      waClient,
      sleepFn: async () => {},
      randomFn: () => 0
    });

    const contacts = makeContacts([
      { normalizedPhone: '595981000001', name: 'Juan' },
      { normalizedPhone: '595981000002', name: 'Ana' }
    ]);

    runner.start({
      contacts,
      template: 'Parte 1\n\nParte 2',
      settings: {
        splitByParagraph: true,
        splitMode: 'paragraph',
        partDelayMinSec: 0,
        partDelayMaxSec: 0,
        contactDelayMinSec: 0,
        contactDelayMaxSec: 0,
        batchPauseEnabled: false,
        simulateTyping: true
      }
    });

    // Rapid pause + resume while Part 1 of contact 1 is in flight
    await firstSendEntered;
    runner.pause('Pausa rápida en parte 1');
    runner.resume();
    releaseFirstSend();

    // Rapid pause + resume while final Part 2 of contact 1 is in flight
    await finalSendEntered;
    runner.pause('Pausa rápida en parte 2');
    runner.resume();
    releaseFinalSend();

    const done = await waitForState(runner, 'completed');
    assert.equal(done.sent, 2);
    assert.equal(done.failed, 0);
    assert.equal(done.items[0].status, 'sent');
    assert.equal(done.items[0].partsSent, 2);
    assert.equal(done.items[1].status, 'sent');
    assert.equal(done.items[1].partsSent, 2);

    const sends = waClient.calls.filter((c) => c.type === 'send');
    assert.deepEqual(
      sends.map((s) => [s.jid, s.text]),
      [
        ['595981000001@s.whatsapp.net', 'Parte 1'],
        ['595981000001@s.whatsapp.net', 'Parte 2'],
        ['595981000002@s.whatsapp.net', 'Parte 1'],
        ['595981000002@s.whatsapp.net', 'Parte 2']
      ]
    );
  });
});

import { EventEmitter } from 'node:events';
import { renderMessageParts } from './template.js';

const DEFAULT_SETTINGS = Object.freeze({
  splitByParagraph: true,
  splitMode: 'paragraph',
  partDelayMinSec: 2,
  partDelayMaxSec: 4,
  contactDelayMinSec: 15,
  contactDelayMaxSec: 35,
  batchPauseEnabled: true,
  batchSize: 15,
  batchPauseSec: 120,
  simulateTyping: true
});

const PHONE_KEY_PATTERN =
  /whatsapp|\bwsp\b|telefono|teléfono|celular|phone|movil|móvil|mobile|fono|\btel\b|\bcel\b|\bnumero\b|\bnum\b|\bnro\b/i;

function defaultSleep(ms, signal) {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function formatCountdown(seconds) {
  const total = Math.max(0, Math.round(seconds));
  if (total >= 60) {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${total}s`;
}

function resolveDisplayName(contact, normalizedPhone) {
  const vars = contact?.variables;
  const rawPhoneTrimmed = String(contact?.rawPhone ?? '').trim();
  if (vars && typeof vars === 'object') {
    for (const [key, rawVal] of Object.entries(vars)) {
      const val = String(rawVal ?? '').trim();
      if (!val) continue;
      if (PHONE_KEY_PATTERN.test(key)) continue;
      if (rawPhoneTrimmed && val === rawPhoneTrimmed) continue;
      const digits = val.replace(/\D/g, '');
      if (digits && digits === normalizedPhone) continue;
      return val;
    }
  }
  return String(contact?.displayName || normalizedPhone);
}

export class CampaignRunner extends EventEmitter {
  constructor({ waClient, sleepFn, randomFn } = {}) {
    super();
    this._waClient = waClient;
    this._sleepFn = typeof sleepFn === 'function' ? sleepFn : defaultSleep;
    this._randomFn = typeof randomFn === 'function' ? randomFn : Math.random;

    this._state = 'idle';
    this._activity = 'Listo para enviar';
    this._pauseReason = null;
    this._countdownSec = 0;
    this._currentIndex = -1;
    this._startedAt = null;
    this._finishedAt = null;
    this._items = [];

    this._template = '';
    this._settings = { ...DEFAULT_SETTINGS };
    this._sentInBatch = 0;
    this._waitAbort = null;
    this._runId = 0;
    this._loopPromise = Promise.resolve();
  }

  getSnapshot() {
    let sent = 0;
    let failed = 0;
    let noWhatsapp = 0;
    let pending = 0;

    const items = this._items.map((item) => {
      if (item.status === 'sent') sent += 1;
      else if (item.status === 'failed') failed += 1;
      else if (item.status === 'no_whatsapp') noWhatsapp += 1;
      else if (item.status === 'pending') pending += 1;

      return {
        id: item.id,
        normalizedPhone: item.normalizedPhone,
        displayName: item.displayName,
        status: item.status,
        partsSent: item.partsSent,
        partsTotal: item.partsTotal,
        error: item.error,
        sentAt: item.sentAt
      };
    });

    return {
      state: this._state,
      activity: this._activity,
      pauseReason: this._pauseReason,
      countdownSec: this._countdownSec,
      total: items.length,
      sent,
      failed,
      noWhatsapp,
      pending,
      currentIndex: this._currentIndex,
      startedAt: this._startedAt,
      finishedAt: this._finishedAt,
      items
    };
  }

  _emitUpdate() {
    this.emit('update', this.getSnapshot());
  }

  _randomInt(min, max) {
    const a = Number(min) || 0;
    const b = Number(max) || 0;
    const lo = Math.ceil(Math.min(a, b));
    const hi = Math.floor(Math.max(a, b));
    if (hi <= lo) return lo;
    const r = Math.min(0.9999999999, Math.max(0, Number(this._randomFn())));
    return lo + Math.floor(r * (hi - lo + 1));
  }

  _abortWait() {
    if (this._waitAbort) {
      const controller = this._waitAbort;
      this._waitAbort = null;
      controller.abort();
    }
  }

  _revertSendingItems() {
    for (const item of this._items) {
      if (item.status === 'sending') {
        item.status = 'pending';
      }
    }
  }

  _kickoffLoop() {
    this._runId += 1;
    const runId = this._runId;
    const prev = this._loopPromise;
    this._loopPromise = prev
      .catch(() => {})
      .then(() => this._runLoop(runId))
      .catch((err) => {
        if (runId === this._runId && this._state === 'running') {
          this.pause(err?.message || 'Error inesperado en la campaña');
        }
      });
  }

  start({ contacts, template, settings = {} } = {}) {
    if (this._state === 'running' || this._state === 'paused') {
      throw new Error('Ya hay una campaña en curso. Cancelala antes de iniciar una nueva.');
    }
    if (!this._waClient || this._waClient.getStatus().state !== 'connected') {
      throw new Error('WhatsApp no está conectado.');
    }
    if (typeof template !== 'string' || template.trim() === '') {
      throw new Error('La plantilla del mensaje no puede estar vacía.');
    }

    const validContacts = Array.isArray(contacts)
      ? contacts.filter(
          (c) => c && c.valid !== false && c.selected !== false && Boolean(c.normalizedPhone)
        )
      : [];

    if (validContacts.length === 0) {
      throw new Error('No hay contactos válidos seleccionados para enviar.');
    }

    this._template = template;
    this._settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    this._items = validContacts.map((c, idx) => {
      const normalizedPhone = String(c.normalizedPhone).trim();
      return {
        id: c.id != null ? String(c.id) : `c-${idx + 1}`,
        normalizedPhone,
        displayName: resolveDisplayName(c, normalizedPhone),
        status: 'pending',
        partsSent: 0,
        partsTotal: 0,
        error: null,
        sentAt: null,
        _variables: c.variables && typeof c.variables === 'object' ? { ...c.variables } : {},
        _jid: null
      };
    });

    this._sentInBatch = 0;
    this._state = 'running';
    this._pauseReason = null;
    this._countdownSec = 0;
    this._currentIndex = -1;
    this._startedAt = new Date().toISOString();
    this._finishedAt = null;
    this._activity = 'Iniciando campaña...';

    this._emitUpdate();
    this._kickoffLoop();
    return this.getSnapshot();
  }

  pause(reason) {
    if (this._state !== 'running') {
      return this.getSnapshot();
    }
    this._state = 'paused';
    this._pauseReason = reason || 'Pausado por el usuario';
    this._activity = `Pausado: ${this._pauseReason}`;
    this._countdownSec = 0;
    this._revertSendingItems();
    this._abortWait();
    this._emitUpdate();
    return this.getSnapshot();
  }

  resume() {
    if (this._state !== 'paused') {
      return this.getSnapshot();
    }
    if (!this._waClient || this._waClient.getStatus().state !== 'connected') {
      throw new Error('WhatsApp no está conectado. Reconectá para reanudar.');
    }
    this._state = 'running';
    this._pauseReason = null;
    this._activity = 'Reanudando campaña...';
    this._emitUpdate();
    this._kickoffLoop();
    return this.getSnapshot();
  }

  cancel() {
    if (this._state !== 'running' && this._state !== 'paused') {
      return this.getSnapshot();
    }
    this._state = 'cancelled';
    this._activity = 'Campaña cancelada';
    this._countdownSec = 0;
    this._currentIndex = -1;
    this._finishedAt = new Date().toISOString();
    this._revertSendingItems();
    this._abortWait();
    this._emitUpdate();
    return this.getSnapshot();
  }

  handleConnectionLost() {
    if (this._state === 'running') {
      this.pause('Conexión con WhatsApp perdida. Reconectá para reanudar.');
    }
  }

  retryFailed() {
    if (
      this._state !== 'completed' &&
      this._state !== 'cancelled' &&
      this._state !== 'paused'
    ) {
      throw new Error('No se pueden reintentar los fallidos mientras la campaña está activa.');
    }
    if (!this._waClient || this._waClient.getStatus().state !== 'connected') {
      throw new Error('WhatsApp no está conectado.');
    }

    const failedItems = this._items.filter((item) => item.status === 'failed');
    if (failedItems.length === 0) {
      throw new Error('No hay contactos fallidos para reintentar.');
    }

    for (const item of failedItems) {
      item.status = 'pending';
      item.error = null;
      item.partsSent = 0;
      item.partsTotal = 0;
      item._jid = null;
    }

    this._state = 'running';
    this._pauseReason = null;
    this._countdownSec = 0;
    this._finishedAt = null;
    this._sentInBatch = 0;
    this._activity = 'Reintentando envíos fallidos...';
    this._emitUpdate();
    this._kickoffLoop();
    return this.getSnapshot();
  }

  async _waitSeconds(totalSec, label, runId) {
    const seconds = Math.max(0, Math.round(Number(totalSec) || 0));
    if (seconds <= 0) {
      return true;
    }

    const controller = new AbortController();
    this._waitAbort = controller;

    try {
      for (let remaining = seconds; remaining > 0; remaining -= 1) {
        if (controller.signal.aborted || runId !== this._runId || this._state !== 'running') {
          return false;
        }

        this._countdownSec = remaining;
        this._activity = `${label}: faltan ${formatCountdown(remaining)}...`;
        this._emitUpdate();

        try {
          await this._sleepFn(1000, controller.signal);
        } catch (err) {
          if (controller.signal.aborted) {
            return false;
          }
          throw err;
        }

        if (controller.signal.aborted || runId !== this._runId || this._state !== 'running') {
          return false;
        }
      }

      this._countdownSec = 0;
      return true;
    } finally {
      if (this._waitAbort === controller) {
        this._waitAbort = null;
      }
      if (this._state !== 'running') {
        this._countdownSec = 0;
      }
    }
  }

  async _runLoop(runId) {
    while (runId === this._runId && this._state === 'running') {
      const idx = this._items.findIndex((item) => item.status === 'pending');
      if (idx === -1) {
        this._state = 'completed';
        this._activity = 'Campaña finalizada';
        this._countdownSec = 0;
        this._currentIndex = -1;
        this._finishedAt = new Date().toISOString();
        this._emitUpdate();
        return;
      }

      const item = this._items[idx];
      this._currentIndex = idx;

      const parts = renderMessageParts(this._template, item._variables, {
        splitByParagraph: this._settings.splitByParagraph,
        splitMode: this._settings.splitMode
      });

      if (parts.length === 0) {
        item.status = 'failed';
        item.error = 'Mensaje vacío tras reemplazar variables';
        this._emitUpdate();
        continue;
      }

      item.status = 'sending';
      item.partsTotal = parts.length;
      if (item.partsSent > parts.length) {
        item.partsSent = 0;
      }
      this._emitUpdate();

      try {
        let jid = item._jid;
        if (!jid) {
          this._activity = `Verificando número de ${item.displayName}...`;
          this._emitUpdate();

          const check = await this._waClient.checkNumberExists(item.normalizedPhone);
          if (runId !== this._runId) {
            return;
          }
          if (this._state !== 'running') {
            if (item.status === 'sending') {
              item.status = 'pending';
              this._emitUpdate();
            }
            return;
          }

          if (!check?.exists) {
            item.status = 'no_whatsapp';
            item.error = 'Número no registrado en WhatsApp';
            this._emitUpdate();
            continue;
          }

          jid = check.jid || `${item.normalizedPhone}@s.whatsapp.net`;
          item._jid = jid;
        }

        for (let i = item.partsSent; i < parts.length; i += 1) {
          if (runId !== this._runId) {
            return;
          }
          if (this._state !== 'running') {
            if (item.status === 'sending') {
              item.status = 'pending';
              this._emitUpdate();
            }
            return;
          }

          this._activity =
            parts.length > 1
              ? `Enviando parte ${i + 1}/${parts.length} a ${item.displayName}...`
              : `Enviando a ${item.displayName}...`;
          this._emitUpdate();

          const simulateTyping = Boolean(this._settings.simulateTyping);
          const typingMs = simulateTyping ? this._randomInt(800, 1800) : 0;

          await this._waClient.sendText(jid, parts[i], { simulateTyping, typingMs });

          item.partsSent = i + 1;
          const completedItem = item.partsSent >= parts.length;

          if (runId !== this._runId) {
            if (completedItem) {
              item.status = 'sent';
              item.error = null;
              item.sentAt = new Date().toISOString();
            }
            return;
          }

          if (this._state !== 'running') {
            if (completedItem) {
              item.status = 'sent';
              item.error = null;
              item.sentAt = new Date().toISOString();
              this._sentInBatch += 1;
            } else {
              item.status = 'pending';
            }
            this._emitUpdate();
            return;
          }

          this._emitUpdate();

          if (i < parts.length - 1) {
            const delaySec = this._randomInt(
              this._settings.partDelayMinSec,
              this._settings.partDelayMaxSec
            );
            const ok = await this._waitSeconds(
              delaySec,
              `Esperando entre partes para ${item.displayName}`,
              runId
            );
            if (runId !== this._runId) {
              return;
            }
            if (!ok) {
              if (item.status === 'sending') {
                item.status = 'pending';
                this._emitUpdate();
              }
              return;
            }
          }
        }

        item.status = 'sent';
        item.error = null;
        item.sentAt = new Date().toISOString();
        this._sentInBatch += 1;
        this._emitUpdate();
      } catch (err) {
        if (runId !== this._runId) {
          return;
        }
        if (this._waClient.getStatus().state !== 'connected') {
          item.status = 'pending';
          if (this._state === 'running') {
            this.pause('Conexión con WhatsApp perdida');
          } else {
            this._emitUpdate();
          }
          return;
        }
        item.status = 'failed';
        item.error = err?.message || 'Error al enviar';
        this._emitUpdate();
        continue;
      }

      const hasMorePending = this._items.some((it) => it.status === 'pending');
      if (!hasMorePending) {
        continue;
      }

      if (
        this._settings.batchPauseEnabled &&
        this._settings.batchSize > 0 &&
        this._sentInBatch >= this._settings.batchSize
      ) {
        this._sentInBatch = 0;
        const ok = await this._waitSeconds(this._settings.batchPauseSec, 'Pausa de lote', runId);
        if (!ok) {
          return;
        }
      } else {
        const delaySec = this._randomInt(
          this._settings.contactDelayMinSec,
          this._settings.contactDelayMaxSec
        );
        const ok = await this._waitSeconds(delaySec, 'Esperando próximo contacto', runId);
        if (!ok) {
          return;
        }
      }
    }
  }
}

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import pino from 'pino';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatPairingCode(code) {
  const clean = String(code ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

export function extractPhoneFromJid(jid) {
  if (!jid || typeof jid !== 'string') {
    return null;
  }
  const userPart = jid.split('@')[0] ?? '';
  const base = userPart.split(':')[0] ?? '';
  const digits = base.replace(/\D/g, '');
  return digits.length > 0 ? digits : null;
}

export class WhatsAppManager extends EventEmitter {
  constructor({
    authDir = path.resolve('data/auth'),
    createSocketFn,
    logger,
    reconnectDelayMs = 3000
  } = {}) {
    super();
    this.authDir = authDir;
    this._isCustomSocketFn = typeof createSocketFn === 'function';
    this._createSocketFn = this._isCustomSocketFn ? createSocketFn : makeWASocket;
    this.logger = logger ?? pino({ level: 'silent' });
    this.reconnectDelayMs = reconnectDelayMs;

    this._sock = null;
    this._authState = null;
    this._connectPromise = null;
    this._reconnectTimer = null;
    this._manualDisconnect = false;
    this._status = {
      state: 'disconnected',
      phone: null,
      pairingCode: null,
      lastError: null
    };
  }

  getStatus() {
    return { ...this._status };
  }

  hasSavedSession() {
    return fs.existsSync(path.join(this.authDir, 'creds.json'));
  }

  _updateStatus(patch) {
    this._status = { ...this._status, ...patch };
    this.emit('status', this.getStatus());
  }

  _clearReconnectTimer() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _requireConnected() {
    if (!this._sock || this._status.state !== 'connected') {
      throw new Error('WhatsApp no está conectado.');
    }
  }

  async connect() {
    if (this._connectPromise) {
      return this._connectPromise;
    }
    if (this._sock && this._status.state !== 'disconnected') {
      return;
    }

    this._clearReconnectTimer();
    this._manualDisconnect = false;

    this._connectPromise = this._doConnect().finally(() => {
      this._connectPromise = null;
    });
    return this._connectPromise;
  }

  async _doConnect() {
    fs.mkdirSync(this.authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    if (this._manualDisconnect) {
      return;
    }
    this._authState = state;

    let version;
    if (!this._isCustomSocketFn) {
      try {
        const latest = await fetchLatestBaileysVersion();
        if (latest?.version) {
          version = latest.version;
        }
      } catch {
        // Offline or fetch error: let Baileys use its bundled default version.
      }
      if (this._manualDisconnect) {
        return;
      }
    }

    this._updateStatus({ state: 'connecting', lastError: null });

    const socketOptions = {
      auth: state,
      logger: this.logger,
      browser: Browsers.ubuntu('Chrome'),
      ...(version ? { version } : {})
    };

    const sock = await this._createSocketFn(socketOptions);
    if (this._manualDisconnect) {
      try {
        sock?.end?.(undefined);
      } catch {
        // Ignore close error on aborted socket.
      }
      return;
    }

    this._sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (update) => {
      this._handleConnectionUpdate(sock, update);
    });
  }

  _handleConnectionUpdate(sock, update) {
    if (sock !== this._sock) {
      return;
    }

    const { connection, lastDisconnect } = update || {};

    if (connection === 'open') {
      this._clearReconnectTimer();
      this._updateStatus({
        state: 'connected',
        phone: extractPhoneFromJid(sock.user?.id),
        pairingCode: null,
        lastError: null
      });
      return;
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode ?? null;
      const reason =
        lastDisconnect?.error?.message ||
        (statusCode != null ? `Código ${statusCode}` : 'Conexión cerrada');
      const wasConnected = this._status.state === 'connected';

      this._sock = null;

      if (this._manualDisconnect) {
        this._updateStatus({ state: 'disconnected', pairingCode: null });
        return;
      }

      if (statusCode === DisconnectReason.loggedOut) {
        this._clearReconnectTimer();
        this._authState = null;
        fs.rmSync(this.authDir, { recursive: true, force: true });
        this._updateStatus({
          state: 'disconnected',
          phone: null,
          pairingCode: null,
          lastError: 'Sesión cerrada desde WhatsApp. Volvé a vincular.'
        });
        if (wasConnected) {
          this.emit('disconnected_unexpected', { statusCode, reason });
        }
        return;
      }

      this._updateStatus({
        state: 'connecting',
        lastError: reason
      });
      if (wasConnected) {
        this.emit('disconnected_unexpected', { statusCode, reason });
      }
      this._scheduleReconnect();
    }
  }

  _scheduleReconnect() {
    this._clearReconnectTimer();
    if (this._manualDisconnect) {
      return;
    }

    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (this._manualDisconnect) {
        return;
      }
      this.connect().catch((err) => {
        if (this._manualDisconnect) {
          return;
        }
        this._updateStatus({
          state: 'connecting',
          lastError: err?.message || 'Error al reconectar'
        });
        this._scheduleReconnect();
      });
    }, this.reconnectDelayMs);
  }

  async requestPairingCode(phoneNumber) {
    const digits = String(phoneNumber ?? '').replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      throw new Error(
        'Número de teléfono inválido. Ingresá código de país y número (8 a 15 dígitos).'
      );
    }

    if (!this._sock || this._status.state === 'disconnected') {
      await this.connect();
    }

    if (this._authState?.creds?.registered || this._status.state === 'connected') {
      throw new Error(
        'Ya hay una sesión activa. Desvinculá primero para conectar otro número.'
      );
    }

    if (!this._sock) {
      throw new Error('No se pudo inicializar la conexión de WhatsApp.');
    }

    const rawCode = await this._sock.requestPairingCode(digits);
    const formatted = formatPairingCode(rawCode);
    this._updateStatus({
      state: 'pairing',
      pairingCode: formatted,
      phone: digits,
      lastError: null
    });
    return formatted;
  }

  async disconnect({ clearAuth = false } = {}) {
    this._manualDisconnect = true;
    this._clearReconnectTimer();

    const sock = this._sock;
    this._sock = null;
    this._authState = null;

    if (sock) {
      try {
        sock.end?.(undefined);
      } catch {
        // Ignore close errors during manual disconnect.
      }
    }

    if (clearAuth) {
      fs.rmSync(this.authDir, { recursive: true, force: true });
    }

    this._updateStatus({
      state: 'disconnected',
      phone: null,
      pairingCode: null,
      lastError: null
    });
  }

  async checkNumberExists(normalizedPhone) {
    this._requireConnected();
    const results = await this._sock.onWhatsApp(`${normalizedPhone}@s.whatsapp.net`);
    const entry = Array.isArray(results) ? results[0] : results;
    return {
      exists: Boolean(entry?.exists),
      jid: entry?.jid || null
    };
  }

  async sendText(jid, text, { simulateTyping = false, typingMs = 0 } = {}) {
    this._requireConnected();

    if (simulateTyping) {
      try {
        await this._sock.sendPresenceUpdate?.('composing', jid);
      } catch {
        // Non-fatal presence error.
      }
      if (typingMs > 0) {
        await sleep(typingMs);
      }
      try {
        await this._sock.sendPresenceUpdate?.('paused', jid);
      } catch {
        // Non-fatal presence error.
      }
    }

    await this._sock.sendMessage(jid, { text });
  }
}

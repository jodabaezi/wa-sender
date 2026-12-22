import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { loadConfig, saveConfig } from './config.js';
import { parseContacts } from './sheets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function createApp({
  waManager,
  campaignRunner,
  configPath,
  publicDir = path.resolve(__dirname, '../public'),
  templatePath = path.resolve(__dirname, './template.js'),
  heartbeatMs = 25000
} = {}) {
  if (!waManager) {
    throw new Error('createApp requiere waManager.');
  }
  if (!campaignRunner) {
    throw new Error('createApp requiere campaignRunner.');
  }
  if (!configPath) {
    throw new Error('createApp requiere configPath.');
  }

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const activeClients = new Set();

  const onDisconnectedUnexpected = () => {
    campaignRunner.handleConnectionLost();
  };
  waManager.on('disconnected_unexpected', onDisconnectedUnexpected);

  function closeSseClients() {
    waManager.off('disconnected_unexpected', onDisconnectedUnexpected);
    for (const client of Array.from(activeClients)) {
      client.cleanup();
    }
    activeClients.clear();
  }

  // --- REST API ---

  app.get('/api/status', (_req, res) => {
    res.json({
      wa: waManager.getStatus(),
      campaign: campaignRunner.getSnapshot(),
      config: loadConfig(configPath)
    });
  });

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    let heartbeatTimer = null;

    const writeEvent = (eventName, payload) => {
      if (closed || res.writableEnded) {
        return;
      }
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const onWaStatus = (status) => {
      writeEvent('wa_status', status);
    };

    const onCampaignUpdate = (snapshot) => {
      writeEvent('campaign', snapshot);
    };

    const client = {
      cleanup() {
        if (closed) {
          return;
        }
        closed = true;
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        waManager.off('status', onWaStatus);
        campaignRunner.off('update', onCampaignUpdate);
        activeClients.delete(client);
        if (!res.writableEnded) {
          res.end();
        }
      }
    };

    activeClients.add(client);
    waManager.on('status', onWaStatus);
    campaignRunner.on('update', onCampaignUpdate);
    req.on('close', client.cleanup);
    res.on('close', client.cleanup);

    writeEvent('state', {
      wa: waManager.getStatus(),
      campaign: campaignRunner.getSnapshot()
    });

    if (Number(heartbeatMs) > 0) {
      heartbeatTimer = setInterval(() => {
        if (closed || res.writableEnded) {
          client.cleanup();
          return;
        }
        res.write(': ping\n\n');
      }, Number(heartbeatMs));
    }
  });

  app.post('/api/wa/pair', async (req, res) => {
    try {
      const phone = isPlainObject(req.body) ? req.body.phone : undefined;
      const pairingCode = await waManager.requestPairingCode(phone);
      res.json({
        pairingCode,
        wa: waManager.getStatus()
      });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'No se pudo generar el código de vinculación.' });
    }
  });

  app.post('/api/wa/reconnect', async (_req, res) => {
    try {
      await waManager.connect();
      res.json({ wa: waManager.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'No se pudo reconectar WhatsApp.' });
    }
  });

  app.post('/api/wa/logout', async (_req, res) => {
    await waManager.disconnect({ clearAuth: true });
    res.json({ wa: waManager.getStatus() });
  });

  app.post('/api/sheets/parse', (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const rawText = typeof body.rawText === 'string' ? body.rawText : '';
    const phoneColumn = body.phoneColumn;
    const defaultCountryCode =
      body.defaultCountryCode ?? loadConfig(configPath).defaultCountryCode;

    const result = parseContacts(rawText, {
      phoneColumn,
      defaultCountryCode
    });
    res.json(result);
  });

  app.post('/api/config', (req, res) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'La configuración debe ser un objeto JSON válido.' });
      return;
    }
    const config = saveConfig(configPath, req.body);
    res.json({ config });
  });

  app.post('/api/campaign/start', (req, res) => {
    try {
      const body = isPlainObject(req.body) ? req.body : {};
      const savedConfig = loadConfig(configPath);
      const settings = {
        ...savedConfig,
        ...(isPlainObject(body.settings) ? body.settings : {})
      };
      const campaign = campaignRunner.start({
        contacts: body.contacts,
        template: body.template,
        settings
      });
      res.json({ campaign });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'No se pudo iniciar la campaña.' });
    }
  });

  app.post('/api/campaign/pause', (req, res) => {
    const reason = isPlainObject(req.body) ? req.body.reason : undefined;
    const campaign = campaignRunner.pause(reason);
    res.json({ campaign });
  });

  app.post('/api/campaign/resume', (_req, res) => {
    try {
      const campaign = campaignRunner.resume();
      res.json({ campaign });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'No se pudo reanudar la campaña.' });
    }
  });

  app.post('/api/campaign/cancel', (_req, res) => {
    const campaign = campaignRunner.cancel();
    res.json({ campaign });
  });

  app.post('/api/campaign/retry-failed', (_req, res) => {
    try {
      const campaign = campaignRunner.retryFailed();
      res.json({ campaign });
    } catch (err) {
      res.status(400).json({ error: err?.message || 'No se pudieron reintentar los fallidos.' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Ruta de API no encontrada.' });
  });

  // --- Shared frontend module & static assets ---

  const resolvedTemplatePath = path.resolve(templatePath);
  app.get('/shared/template.js', (_req, res, next) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.sendFile(resolvedTemplatePath, (err) => {
      if (err) {
        next(err);
      }
    });
  });

  app.use(express.static(path.resolve(publicDir)));

  // --- Central JSON error handler ---

  app.use((err, _req, res, _next) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    const message =
      status === 400 && err?.type === 'entity.parse.failed'
        ? 'JSON inválido en el cuerpo de la solicitud.'
        : err?.message || 'Error interno del servidor.';
    res.status(status).json({ error: message });
  });

  return { app, closeSseClients };
}

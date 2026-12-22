import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WhatsAppManager } from './whatsapp.js';
import { CampaignRunner } from './campaign.js';
import { createApp } from './server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '../data');
const authDir = path.join(dataDir, 'auth');
const configPath = path.join(dataDir, 'config.json');

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '127.0.0.1';

const waManager = new WhatsAppManager({ authDir });
const campaignRunner = new CampaignRunner({ waClient: waManager });
const { app, closeSseClients } = createApp({
  waManager,
  campaignRunner,
  configPath
});

const server = app.listen(port, host, () => {
  console.log(`WA Sender disponible en http://${host}:${port}`);
});

if (waManager.hasSavedSession()) {
  waManager.connect().catch((err) => {
    console.error('Error al reconectar sesión guardada de WhatsApp:', err?.message || err);
  });
}

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Recibida señal ${signal}, cerrando servidor...`);

  campaignRunner.cancel();
  closeSseClients();

  const closeServer = new Promise((resolve) => {
    server.close(() => resolve());
  });

  try {
    await waManager.disconnect({ clearAuth: false });
  } catch (err) {
    console.error('Error al desconectar WhatsApp:', err?.message || err);
  }

  await closeServer;
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONFIG = Object.freeze({
  defaultCountryCode: '595',
  splitByParagraph: true,
  splitMode: 'paragraph',
  partDelayMinSec: 2,
  partDelayMaxSec: 4,
  contactDelayMinSec: 15,
  contactDelayMaxSec: 35,
  batchPauseEnabled: true,
  batchSize: 15,
  batchPauseSec: 120,
  simulateTyping: true,
  template: ''
});

export function loadConfig(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return { ...DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_CONFIG };
    }
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(filePath, partial = {}) {
  const current = loadConfig(filePath);
  const updates = partial && typeof partial === 'object' && !Array.isArray(partial) ? partial : {};
  const next = { ...DEFAULT_CONFIG, ...current, ...updates };

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

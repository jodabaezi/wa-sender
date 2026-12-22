import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CONFIG, loadConfig, saveConfig } from '../src/config.js';

test('loadConfig returns defaults when file does not exist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-cfg-'));
  const cfg = loadConfig(path.join(dir, 'config.json'));
  assert.deepEqual(cfg, DEFAULT_CONFIG);
  assert.notEqual(cfg, DEFAULT_CONFIG);
});

test('loadConfig falls back to defaults when config file contains invalid JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-cfg-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ invalid json', 'utf8');
  const cfg = loadConfig(file);
  assert.deepEqual(cfg, DEFAULT_CONFIG);
  assert.notEqual(cfg, DEFAULT_CONFIG);
});

test('saveConfig persists partial updates and merges with defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-cfg-'));
  const file = path.join(dir, 'nested', 'config.json');
  const updated = saveConfig(file, { defaultCountryCode: '54', batchSize: 20 });
  assert.equal(updated.defaultCountryCode, '54');
  assert.equal(updated.batchSize, 20);
  assert.equal(updated.splitByParagraph, true);
  assert.deepEqual(loadConfig(file), updated);

  const secondUpdate = saveConfig(file, { template: 'Hola *{{Nombre}}*' });
  assert.equal(secondUpdate.defaultCountryCode, '54');
  assert.equal(secondUpdate.batchSize, 20);
  assert.equal(secondUpdate.template, 'Hola *{{Nombre}}*');
  assert.deepEqual(loadConfig(file), secondUpdate);
});

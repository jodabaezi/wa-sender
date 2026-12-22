import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSheetsTSV,
  detectPhoneColumn,
  normalizePhone,
  parseContacts
} from '../src/sheets.js';

test('parseSheetsTSV parses standard TSV with headers and rows', () => {
  const tsv = [
    'Nombre\tTelefono\tMonto',
    'Juan Pérez\t0981 123 456\t150.000',
    'María López\t+595 971 555 111\t250.000',
    ''
  ].join('\n');

  const result = parseSheetsTSV(tsv);
  assert.deepEqual(result.headers, ['Nombre', 'Telefono', 'Monto']);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows[0], {
    Nombre: 'Juan Pérez',
    Telefono: '0981 123 456',
    Monto: '150.000'
  });
  assert.deepEqual(result.rows[1], {
    Nombre: 'María López',
    Telefono: '+595 971 555 111',
    Monto: '250.000'
  });
});

test('parseSheetsTSV handles quoted multiline cells, tabs, and escaped double quotes', () => {
  const tsv = [
    'Nombre\tNota\tTelefono',
    'Ana\t"Linea 1\nLinea 2 con ""comillas""\ty tab"\t0981111222',
    'Luis\t"Otra\r\nmultilinea"\t0981333444'
  ].join('\r\n');

  const result = parseSheetsTSV(tsv);
  assert.deepEqual(result.headers, ['Nombre', 'Nota', 'Telefono']);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows[0], {
    Nombre: 'Ana',
    Nota: 'Linea 1\nLinea 2 con "comillas"\ty tab',
    Telefono: '0981111222'
  });
  assert.deepEqual(result.rows[1], {
    Nombre: 'Luis',
    Nota: 'Otra\nmultilinea',
    Telefono: '0981333444'
  });
});

test('parseSheetsTSV handles empty input, missing trailing cells, and duplicate/empty headers', () => {
  assert.deepEqual(parseSheetsTSV(''), { headers: [], rows: [] });
  assert.deepEqual(parseSheetsTSV('   \n\t\n'), { headers: [], rows: [] });

  const tsv = '\n\nNombre\tNombre\t\nCarlos\tExtra';
  const result = parseSheetsTSV(tsv);
  assert.equal(result.headers.length, 3);
  assert.equal(result.headers[0], 'Nombre');
  assert.notEqual(result.headers[1], 'Nombre');
  assert.ok(result.headers[2].length > 0);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0][result.headers[0]], 'Carlos');
  assert.equal(result.rows[0][result.headers[1]], 'Extra');
  assert.equal(result.rows[0][result.headers[2]], '');
});

test('detectPhoneColumn detects by header name case- and accent-insensitively', () => {
  assert.equal(detectPhoneColumn(['Nombre', 'Celular', 'Monto'], []), 'Celular');
  assert.equal(detectPhoneColumn(['Nombre', 'WhatsApp', 'Ciudad'], []), 'WhatsApp');
  assert.equal(detectPhoneColumn(['Cliente', 'Teléfono', 'Email'], []), 'Teléfono');
  assert.equal(detectPhoneColumn(['ID', 'Numero', 'Estado'], []), 'Numero');
  assert.equal(detectPhoneColumn(['Name', 'Phone', 'Notes'], []), 'Phone');
  assert.equal(detectPhoneColumn(['Nombre', 'Número', 'Teléfono'], []), 'Teléfono');
});

test('detectPhoneColumn falls back to column with highest ratio of phone-like values', () => {
  const headers = ['ColA', 'ColB', 'ColC'];
  const rows = [
    { ColA: 'Juan', ColB: '0981 123 456', ColC: 'Asunción' },
    { ColA: 'María', ColB: '+595 971 222 333', ColC: 'Luque' },
    { ColA: 'Pedro', ColB: '982444555', ColC: '2026-12-22' }
  ];
  assert.equal(detectPhoneColumn(headers, rows), 'ColB');
  assert.equal(detectPhoneColumn(['ColA', 'ColB'], [{ ColA: 'Hola', ColB: 'Mundo' }]), null);
});

test('normalizePhone follows Spec 5.2 rules accurately', () => {
  assert.deepEqual(normalizePhone('+595 981 123-456', '595'), {
    valid: true,
    normalized: '595981123456',
    reason: null
  });

  assert.deepEqual(normalizePhone('0981 123 456', '595'), {
    valid: true,
    normalized: '595981123456',
    reason: null
  });

  assert.deepEqual(normalizePhone('981123456', '595'), {
    valid: true,
    normalized: '595981123456',
    reason: null
  });

  assert.deepEqual(normalizePhone('595981123456', '595'), {
    valid: true,
    normalized: '595981123456',
    reason: null
  });

  assert.deepEqual(normalizePhone('5491112345678', '595'), {
    valid: true,
    normalized: '5491112345678',
    reason: null
  });

  assert.deepEqual(normalizePhone('123', '595'), {
    valid: false,
    normalized: null,
    reason: 'Demasiado corto'
  });

  assert.deepEqual(normalizePhone('', '595'), {
    valid: false,
    normalized: null,
    reason: 'Número vacío'
  });

  assert.deepEqual(normalizePhone('   ', '595'), {
    valid: false,
    normalized: null,
    reason: 'Número vacío'
  });

  assert.deepEqual(normalizePhone('abc-def', '595'), {
    valid: false,
    normalized: null,
    reason: 'Sin dígitos'
  });

  assert.deepEqual(normalizePhone('+1234567890123456', '595'), {
    valid: false,
    normalized: null,
    reason: 'Demasiado largo'
  });
});

test('parseContacts builds ContactItems, stats, and respects explicit phoneColumn override', () => {
  const tsv = [
    'Nombre\tTelefono\tAlternativo\tMonto',
    'Juan\t0981 123 456\t+54 911 5555 6666\t100.000',
    'Ana\t123\t0971 999 888\t200.000',
    'Luis\t\t0982 777 666\t300.000'
  ].join('\n');

  const auto = parseContacts(tsv, { defaultCountryCode: '595' });
  assert.deepEqual(auto.headers, ['Nombre', 'Telefono', 'Alternativo', 'Monto']);
  assert.equal(auto.phoneColumn, 'Telefono');
  assert.deepEqual(auto.stats, { total: 3, valid: 1, invalid: 2 });
  assert.deepEqual(auto.contacts[0], {
    id: 'c-1',
    rowIndex: 1,
    rawPhone: '0981 123 456',
    normalizedPhone: '595981123456',
    valid: true,
    reason: null,
    selected: true,
    variables: {
      Nombre: 'Juan',
      Telefono: '0981 123 456',
      Alternativo: '+54 911 5555 6666',
      Monto: '100.000'
    }
  });
  assert.equal(auto.contacts[1].id, 'c-2');
  assert.equal(auto.contacts[1].rowIndex, 2);
  assert.equal(auto.contacts[1].valid, false);
  assert.equal(auto.contacts[1].selected, false);
  assert.equal(auto.contacts[1].reason, 'Demasiado corto');
  assert.equal(auto.contacts[2].id, 'c-3');
  assert.equal(auto.contacts[2].rowIndex, 3);
  assert.equal(auto.contacts[2].valid, false);
  assert.equal(auto.contacts[2].selected, false);
  assert.equal(auto.contacts[2].reason, 'Número vacío');

  const overridden = parseContacts(tsv, {
    phoneColumn: 'Alternativo',
    defaultCountryCode: '595'
  });
  assert.equal(overridden.phoneColumn, 'Alternativo');
  assert.deepEqual(overridden.stats, { total: 3, valid: 3, invalid: 0 });
  assert.equal(overridden.contacts[0].normalizedPhone, '5491155556666');
  assert.equal(overridden.contacts[1].normalizedPhone, '595971999888');
  assert.equal(overridden.contacts[2].normalizedPhone, '595982777666');
});

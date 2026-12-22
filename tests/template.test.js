import test from 'node:test';
import assert from 'node:assert/strict';
import {
  insertVariableAtCursor,
  splitTemplate,
  renderPart,
  renderMessageParts,
} from '../src/template.js';

test('insertVariableAtCursor inserts bold variable in empty text with trailing space', () => {
  assert.deepEqual(insertVariableAtCursor('', 0, 0, 'Nombre'), {
    text: '*{{Nombre}}* ',
    cursor: 13,
  });
});

test('insertVariableAtCursor adds space before and after when inserted after a word', () => {
  assert.deepEqual(insertVariableAtCursor('Hola', 4, 4, 'Nombre'), {
    text: 'Hola *{{Nombre}}* ',
    cursor: 18,
  });
});

test('insertVariableAtCursor does not double-space after trailing space', () => {
  assert.deepEqual(insertVariableAtCursor('Hola ', 5, 5, 'Nombre'), {
    text: 'Hola *{{Nombre}}* ',
    cursor: 18,
  });
});

test('insertVariableAtCursor does not add space after opening punctuation', () => {
  assert.deepEqual(insertVariableAtCursor('¡', 1, 1, 'Nombre'), {
    text: '¡*{{Nombre}}* ',
    cursor: 14,
  });
});

test('insertVariableAtCursor does not add space before closing punctuation', () => {
  assert.deepEqual(insertVariableAtCursor('Hola,', 4, 4, 'Nombre'), {
    text: 'Hola *{{Nombre}}*,',
    cursor: 17,
  });
});

test('insertVariableAtCursor does not add trailing space before existing whitespace', () => {
  assert.deepEqual(insertVariableAtCursor('Hola mundo', 4, 4, 'Nombre'), {
    text: 'Hola *{{Nombre}}* mundo',
    cursor: 17,
  });
});

test('insertVariableAtCursor adds spaces on both sides when inserted between words', () => {
  assert.deepEqual(insertVariableAtCursor('HolaMundo', 4, 4, 'Nombre'), {
    text: 'Hola *{{Nombre}}* Mundo',
    cursor: 18,
  });
});

test('insertVariableAtCursor replaces selected text cleanly before punctuation', () => {
  assert.deepEqual(insertVariableAtCursor('Hola fulano!', 5, 11, 'Nombre'), {
    text: 'Hola *{{Nombre}}*!',
    cursor: 17,
  });
});

test('insertVariableAtCursor adds trailing space before newline so user can keep typing', () => {
  assert.deepEqual(insertVariableAtCursor('Hola\nChau', 4, 4, 'Nombre'), {
    text: 'Hola *{{Nombre}}* \nChau',
    cursor: 18,
  });
});

test('insertVariableAtCursor clamps out-of-range and reversed selection indices safely', () => {
  assert.deepEqual(insertVariableAtCursor('Hola', -5, 100, 'Nombre'), {
    text: '*{{Nombre}}* ',
    cursor: 13,
  });
  assert.deepEqual(insertVariableAtCursor('Hola fulano!', 11, 5, 'Nombre'), {
    text: 'Hola *{{Nombre}}*!',
    cursor: 17,
  });
});

test('renderPart trims bold variables and formats cleanly', () => {
  assert.deepEqual(
    renderMessageParts('Hola *{{Nombre}}*, tu monto es *{{Monto}}*.', {
      Nombre: ' Juan ',
      Monto: '150.000',
    }),
    ['Hola *Juan*, tu monto es *150.000*.'],
  );
});

test('renderPart strips empty bold variables and cleans up stray space before punctuation', () => {
  assert.deepEqual(
    renderMessageParts('Hola *{{Nombre}}* de *{{Empresa}}*, bienvenido', {
      Nombre: 'Ana',
      Empresa: '   ',
    }),
    ['Hola *Ana* de, bienvenido'],
  );
});

test('renderPart removes stray space before punctuation after bold variable', () => {
  assert.deepEqual(
    renderMessageParts('Hola *{{Nombre}}* , gracias', { Nombre: 'Ana' }),
    ['Hola *Ana*, gracias'],
  );
});

test('renderPart replaces bare non-bold variables and handles missing keys', () => {
  assert.equal(
    renderPart('Hola {{Nombre}} ({{Rol}})', { Nombre: ' Sol ' }),
    'Hola Sol ()',
  );
});

test('renderMessageParts splits before substitution and wraps multiline bold variable lines individually', () => {
  const parts = renderMessageParts(
    'Hola *{{Nombre}}*\n\nDetalle:\n*{{Detalle}}*',
    { Nombre: 'Luis', Detalle: 'Item 1\nItem 2' },
    { splitByParagraph: true },
  );
  assert.deepEqual(parts, ['Hola *Luis*', 'Detalle:\n*Item 1*\n*Item 2*']);
});

test('splitTemplate supports paragraph, line, and disabled splitting modes', () => {
  const tpl = 'Linea 1\r\nLinea 2\r\n\r\nParrafo 2\r\n   \r\nParrafo 3';

  assert.deepEqual(splitTemplate(tpl, { splitByParagraph: true, splitMode: 'paragraph' }), [
    'Linea 1\nLinea 2',
    'Parrafo 2',
    'Parrafo 3',
  ]);

  assert.deepEqual(splitTemplate(tpl, { splitByParagraph: true, splitMode: 'line' }), [
    'Linea 1',
    'Linea 2',
    'Parrafo 2',
    'Parrafo 3',
  ]);

  assert.deepEqual(splitTemplate(tpl, { splitByParagraph: false }), [
    'Linea 1\nLinea 2\n\nParrafo 2\n   \nParrafo 3',
  ]);

  assert.deepEqual(splitTemplate('   \n\n  ', { splitByParagraph: false }), []);
});

test('renderMessageParts omits parts that become empty after variable substitution', () => {
  const parts = renderMessageParts(
    'Hola *{{Nombre}}*\n\n*{{Nota}}*\n\nGracias',
    { Nombre: 'Maria', Nota: '   ' },
    { splitByParagraph: true },
  );
  assert.deepEqual(parts, ['Hola *Maria*', 'Gracias']);
});

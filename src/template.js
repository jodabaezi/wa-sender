const OPENING_CHARS = new Set(['(', '[', '{', '"', "'", '¿', '¡']);
const CLOSING_PUNCT = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '"', "'"]);

function normalizeNewlines(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n');
}

function getVarValue(variables, rawKey) {
  if (!variables || typeof variables !== 'object') return '';
  const raw = Object.prototype.hasOwnProperty.call(variables, rawKey)
    ? variables[rawKey]
    : variables[rawKey.trim()];
  if (raw == null) return '';
  return normalizeNewlines(raw).trim();
}

export function insertVariableAtCursor(text, selectionStart, selectionEnd, varName) {
  const safeText = String(text ?? '');
  const len = safeText.length;

  let start = Number.isFinite(selectionStart) ? Math.max(0, Math.min(selectionStart, len)) : len;
  let end = Number.isFinite(selectionEnd) ? Math.max(0, Math.min(selectionEnd, len)) : start;
  if (start > end) {
    [start, end] = [end, start];
  }

  const before = safeText.slice(0, start);
  const after = safeText.slice(end);
  const token = `*{{${varName}}}*`;

  const lastBefore = before.length > 0 ? before[before.length - 1] : '';
  const needsSpaceBefore =
    before.length > 0 && !/\s/.test(lastBefore) && !OPENING_CHARS.has(lastBefore);

  const firstAfter = after.length > 0 ? after[0] : '';
  let needsSpaceAfter = false;
  if (after.length === 0 || firstAfter === '\n' || firstAfter === '\r') {
    needsSpaceAfter = true;
  } else if (!/\s/.test(firstAfter) && !CLOSING_PUNCT.has(firstAfter)) {
    needsSpaceAfter = true;
  }

  const inserted = `${needsSpaceBefore ? ' ' : ''}${token}${needsSpaceAfter ? ' ' : ''}`;
  return {
    text: before + inserted + after,
    cursor: before.length + inserted.length,
  };
}

export function splitTemplate(
  template,
  { splitByParagraph = true, splitMode = 'paragraph' } = {},
) {
  const normalized = normalizeNewlines(template);
  if (!splitByParagraph) {
    return normalized.trim() ? [normalized] : [];
  }

  if (splitMode === 'line') {
    return normalized
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  return normalized
    .split(/\n[ \t]*\n+/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
}

export function renderPart(partTemplate, variables = {}) {
  let rendered = normalizeNewlines(partTemplate);

  rendered = rendered.replace(/\*\{\{([^}]+)\}\}\*/g, (_, rawKey) => {
    const val = getVarValue(variables, rawKey);
    if (!val) return '';
    if (val.includes('\n')) {
      return val
        .split('\n')
        .map((line) => {
          const trimmed = line.trim();
          return trimmed ? `*${trimmed}*` : '';
        })
        .join('\n');
    }
    return `*${val}*`;
  });

  rendered = rendered.replace(/\{\{([^}]+)\}\}/g, (_, rawKey) =>
    getVarValue(variables, rawKey),
  );

  return rendered
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+([,.;:!?])/g, '$1')
        .replace(/^[ \t]+|[ \t]+$/g, ''),
    )
    .join('\n')
    .trim();
}

export function renderMessageParts(template, variables = {}, options = {}) {
  return splitTemplate(template, options)
    .map((part) => renderPart(part, variables))
    .filter((part) => part.length > 0);
}

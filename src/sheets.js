const PHONE_HEADER_PRIMARY = /whatsapp|\bwsp\b|telefono|celular|phone|movil|mobile|fono|\btel\b|\bcel\b/;
const PHONE_HEADER_SECONDARY = /\bnumero\b|\bnum\b|\bnro\b/;
const PHONE_VALUE_CHARS = /^[+\d\s().-]+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseRawTSV(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return [];
  }

  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let atCellStart = true;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else if (ch === '\r') {
        cell += '\n';
        if (text[i + 1] === '\n') {
          i += 1;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && atCellStart) {
      inQuotes = true;
      atCellStart = false;
    } else if (ch === '\t') {
      row.push(cell);
      cell = '';
      atCellStart = true;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
    } else {
      cell += ch;
      atCellStart = false;
    }
  }

  if (row.length > 0 || cell.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

function normalizeHeaders(rawHeaders) {
  const used = new Set();
  const headers = [];

  for (let i = 0; i < rawHeaders.length; i += 1) {
    const base = rawHeaders[i].trim() || `Columna ${i + 1}`;
    let name = base;
    let suffix = 2;
    while (used.has(name)) {
      name = `${base} ${suffix}`;
      suffix += 1;
    }
    used.add(name);
    headers.push(name);
  }

  return headers;
}

export function parseSheetsTSV(rawText) {
  const parsedRows = parseRawTSV(rawText);
  if (parsedRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = normalizeHeaders(parsedRows[0]);
  const rows = parsedRows.slice(1).map((cells) => {
    const record = {};
    for (let i = 0; i < headers.length; i += 1) {
      record[headers[i]] = cells[i] ?? '';
    }
    return record;
  });

  return { headers, rows };
}

function normalizeHeaderKey(header) {
  return String(header ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isPhoneLike(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || ISO_DATE_PATTERN.test(trimmed) || !PHONE_VALUE_CHARS.test(trimmed)) {
    return false;
  }
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

export function detectPhoneColumn(headers, rows = []) {
  if (!Array.isArray(headers) || headers.length === 0) {
    return null;
  }

  for (const header of headers) {
    if (PHONE_HEADER_PRIMARY.test(normalizeHeaderKey(header))) {
      return header;
    }
  }

  for (const header of headers) {
    if (PHONE_HEADER_SECONDARY.test(normalizeHeaderKey(header))) {
      return header;
    }
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }

  let bestHeader = null;
  let bestRatio = 0;
  let bestCount = 0;

  for (const header of headers) {
    let nonEmpty = 0;
    let phoneLike = 0;

    for (const row of rows) {
      const value = row?.[header];
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        nonEmpty += 1;
        if (isPhoneLike(value)) {
          phoneLike += 1;
        }
      }
    }

    if (nonEmpty === 0 || phoneLike === 0) {
      continue;
    }

    const ratio = phoneLike / nonEmpty;
    if (ratio >= 0.5 && (ratio > bestRatio || (ratio === bestRatio && phoneLike > bestCount))) {
      bestHeader = header;
      bestRatio = ratio;
      bestCount = phoneLike;
    }
  }

  return bestHeader;
}

export function normalizePhone(raw, defaultCountryCode = '') {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') {
    return { valid: false, normalized: null, reason: 'Número vacío' };
  }

  const startsWithPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');

  if (digits === '') {
    return { valid: false, normalized: null, reason: 'Sin dígitos' };
  }

  let normalized;
  if (startsWithPlus) {
    normalized = digits;
  } else {
    const cc = String(defaultCountryCode ?? '').replace(/\D/g, '');
    if (digits.startsWith('0')) {
      const withoutZeros = digits.replace(/^0+/, '');
      normalized = cc ? `${cc}${withoutZeros}` : withoutZeros;
    } else if (cc && digits.startsWith(cc) && digits.length >= cc.length + 7) {
      normalized = digits;
    } else if (digits.length <= 10) {
      normalized = cc ? `${cc}${digits}` : digits;
    } else {
      normalized = digits;
    }
  }

  if (normalized.length < 8) {
    return { valid: false, normalized: null, reason: 'Demasiado corto' };
  }
  if (normalized.length > 15) {
    return { valid: false, normalized: null, reason: 'Demasiado largo' };
  }

  return { valid: true, normalized, reason: null };
}

export function parseContacts(rawText, options = {}) {
  const { headers, rows } = parseSheetsTSV(rawText);
  const explicitColumn =
    typeof options?.phoneColumn === 'string' && options.phoneColumn.trim() !== ''
      ? options.phoneColumn
      : null;

  const phoneColumn =
    explicitColumn && headers.includes(explicitColumn)
      ? explicitColumn
      : detectPhoneColumn(headers, rows);

  const defaultCountryCode = options?.defaultCountryCode ?? '';
  let validCount = 0;

  const contacts = rows.map((row, index) => {
    const rawPhone = phoneColumn ? row[phoneColumn] ?? '' : '';
    const result = phoneColumn
      ? normalizePhone(rawPhone, defaultCountryCode)
      : { valid: false, normalized: null, reason: 'Columna de teléfono no detectada' };

    if (result.valid) {
      validCount += 1;
    }

    return {
      id: `c-${index + 1}`,
      rowIndex: index + 1,
      rawPhone,
      normalizedPhone: result.normalized,
      valid: result.valid,
      reason: result.reason,
      selected: result.valid,
      variables: { ...row }
    };
  });

  return {
    headers,
    phoneColumn,
    contacts,
    stats: {
      total: contacts.length,
      valid: validCount,
      invalid: contacts.length - validCount
    }
  };
}

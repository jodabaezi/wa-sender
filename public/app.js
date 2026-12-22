import { insertVariableAtCursor, renderMessageParts } from '/shared/template.js';

const DEFAULT_CONFIG = {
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
};

const state = {
  activeTab: 'conexion',
  wa: {
    state: 'disconnected',
    phone: null,
    pairingCode: null,
    lastError: null
  },
  localWaError: null,
  campaign: {
    state: 'idle',
    activity: 'Listo para enviar',
    pauseReason: null,
    countdownSec: 0,
    total: 0,
    sent: 0,
    failed: 0,
    noWhatsapp: 0,
    pending: 0,
    currentIndex: -1,
    items: []
  },
  config: { ...DEFAULT_CONFIG },
  sheets: {
    rawText: '',
    headers: [],
    phoneColumn: null,
    contacts: [],
    stats: { total: 0, valid: 0, invalid: 0 }
  },
  previewIndex: 0,
  cursor: { start: 0, end: 0 },
  busy: {
    pair: false,
    reconnect: false,
    logout: false,
    campaign: false
  }
};

const el = {
  // Topbar
  headerWaBadge: document.getElementById('headerWaBadge'),
  headerWaText: document.getElementById('headerWaText'),
  headerCampaignPill: document.getElementById('headerCampaignPill'),
  headerCampaignText: document.getElementById('headerCampaignText'),

  // Tabs
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  tabPanels: {
    conexion: document.getElementById('panel-conexion'),
    contactos: document.getElementById('panel-contactos'),
    mensaje: document.getElementById('panel-mensaje'),
    enviar: document.getElementById('panel-enviar')
  },
  contactsTabBadge: document.getElementById('contactsTabBadge'),
  sendTabDot: document.getElementById('sendTabDot'),

  // Tab 1: Conexión
  waErrorAlert: document.getElementById('waErrorAlert'),
  waErrorText: document.getElementById('waErrorText'),
  waConnectedCard: document.getElementById('waConnectedCard'),
  waConnectedPhone: document.getElementById('waConnectedPhone'),
  pairingCodeCard: document.getElementById('pairingCodeCard'),
  pairingCodeValue: document.getElementById('pairingCodeValue'),
  copyPairingCodeBtn: document.getElementById('copyPairingCodeBtn'),
  pairForm: document.getElementById('pairForm'),
  pairPhoneInput: document.getElementById('pairPhoneInput'),
  pairSubmitBtn: document.getElementById('pairSubmitBtn'),
  reconnectBtn: document.getElementById('reconnectBtn'),
  logoutBtn: document.getElementById('logoutBtn'),

  // Tab 2: Contactos
  sheetsInput: document.getElementById('sheetsInput'),
  clearSheetsBtn: document.getElementById('clearSheetsBtn'),
  phoneColumnSelect: document.getElementById('phoneColumnSelect'),
  countryCodeInput: document.getElementById('countryCodeInput'),
  statTotal: document.getElementById('statTotal'),
  statValid: document.getElementById('statValid'),
  statInvalid: document.getElementById('statInvalid'),
  statSelected: document.getElementById('statSelected'),
  toggleSelectAllBtn: document.getElementById('toggleSelectAllBtn'),
  contactsList: document.getElementById('contactsList'),

  // Tab 3: Mensaje
  variableChips: document.getElementById('variableChips'),
  templateTextarea: document.getElementById('templateTextarea'),
  splitByParagraphInput: document.getElementById('splitByParagraphInput'),
  splitModeRow: document.getElementById('splitModeRow'),
  splitModeSelect: document.getElementById('splitModeSelect'),
  previewRecipient: document.getElementById('previewRecipient'),
  previewPrevBtn: document.getElementById('previewPrevBtn'),
  previewNextBtn: document.getElementById('previewNextBtn'),
  previewCounter: document.getElementById('previewCounter'),
  previewParts: document.getElementById('previewParts'),

  // Tab 4: Enviar
  partDelayMinInput: document.getElementById('partDelayMinInput'),
  partDelayMaxInput: document.getElementById('partDelayMaxInput'),
  simulateTypingInput: document.getElementById('simulateTypingInput'),
  contactDelayMinInput: document.getElementById('contactDelayMinInput'),
  contactDelayMaxInput: document.getElementById('contactDelayMaxInput'),
  batchPauseEnabledInput: document.getElementById('batchPauseEnabledInput'),
  batchSettingsRow: document.getElementById('batchSettingsRow'),
  batchSizeInput: document.getElementById('batchSizeInput'),
  batchPauseSecInput: document.getElementById('batchPauseSecInput'),
  pauseBanner: document.getElementById('pauseBanner'),
  pauseBannerText: document.getElementById('pauseBannerText'),
  startHint: document.getElementById('startHint'),
  startCampaignBtn: document.getElementById('startCampaignBtn'),
  runningActions: document.getElementById('runningActions'),
  pauseCampaignBtn: document.getElementById('pauseCampaignBtn'),
  cancelCampaignBtn: document.getElementById('cancelCampaignBtn'),
  pausedActions: document.getElementById('pausedActions'),
  resumeCampaignBtn: document.getElementById('resumeCampaignBtn'),
  cancelPausedBtn: document.getElementById('cancelPausedBtn'),
  retryFailedBtn: document.getElementById('retryFailedBtn'),
  campaignStateBadge: document.getElementById('campaignStateBadge'),
  progressText: document.getElementById('progressText'),
  progressPercent: document.getElementById('progressPercent'),
  progressBar: document.getElementById('progressBar'),
  progressFill: document.getElementById('progressFill'),
  monSent: document.getElementById('monSent'),
  monPending: document.getElementById('monPending'),
  monNoWa: document.getElementById('monNoWa'),
  monFailed: document.getElementById('monFailed'),
  activityText: document.getElementById('activityText'),
  countdownPill: document.getElementById('countdownPill'),
  campaignItemsList: document.getElementById('campaignItemsList'),

  toast: document.getElementById('toast')
};

// --- Utilities ---

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatWhatsAppPreviewHtml(text) {
  const escaped = escapeHtml(text);
  const withBold = escaped.replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, '<strong>$1</strong>');
  return withBold.replace(/\n/g, '<br>');
}

function formatCountdown(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total >= 60) {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${total}s`;
}

function formatPhoneDisplay(phone) {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  return digits ? `+${digits}` : String(phone);
}

function getContactDisplayName(contact) {
  const vars = contact?.variables;
  if (vars && typeof vars === 'object') {
    for (const header of state.sheets.headers) {
      if (header === state.sheets.phoneColumn) continue;
      const val = String(vars[header] ?? '').trim();
      if (val) return val;
    }
  }
  return `Contacto #${contact?.rowIndex ?? ''}`;
}

function getSelectedValidContacts() {
  return state.sheets.contacts.filter((c) => c.valid && c.selected);
}

function getPreviewContacts() {
  const selected = getSelectedValidContacts();
  if (selected.length > 0) return selected;
  return state.sheets.contacts.filter((c) => c.valid);
}

function debounce(fn, waitMs) {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };
}

let toastTimer = null;
function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2600);
}

async function apiJson(url, { method = 'GET', body } = {}) {
  const opts = {
    method,
    headers: {}
  };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data;
}

let pendingConfigPatch = {};
const flushConfigSave = debounce(async () => {
  const patch = { ...pendingConfigPatch };
  pendingConfigPatch = {};
  if (Object.keys(patch).length === 0) return;
  try {
    const data = await apiJson('/api/config', { method: 'POST', body: patch });
    if (data?.config) {
      state.config = { ...state.config, ...data.config };
    }
  } catch (err) {
    showToast(`No se pudo guardar: ${err.message}`);
  }
}, 350);

function queueConfigUpdate(patch) {
  state.config = { ...state.config, ...patch };
  pendingConfigPatch = { ...pendingConfigPatch, ...patch };
  flushConfigSave();
}

// --- Navigation ---

function setActiveTab(tabName) {
  if (!el.tabPanels[tabName]) return;
  state.activeTab = tabName;

  for (const btn of el.tabButtons) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  for (const [name, panel] of Object.entries(el.tabPanels)) {
    panel.classList.toggle('active', name === tabName);
  }

  if (tabName === 'mensaje') {
    renderPreview();
  } else if (tabName === 'enviar') {
    renderCampaignControls();
  }
}

// --- Renderers ---

function renderHeader() {
  const wa = state.wa;
  el.headerWaBadge.className = 'status-pill';

  if (wa.state === 'connected') {
    el.headerWaBadge.classList.add('status-pill--connected');
    el.headerWaText.textContent = wa.phone
      ? `Conectado · ${formatPhoneDisplay(wa.phone)}`
      : 'Conectado';
  } else if (wa.state === 'pairing') {
    el.headerWaBadge.classList.add('status-pill--pairing');
    el.headerWaText.textContent = 'Esperando código';
  } else if (wa.state === 'connecting') {
    el.headerWaBadge.classList.add('status-pill--connecting');
    el.headerWaText.textContent = 'Conectando...';
  } else {
    el.headerWaBadge.classList.add('status-pill--disconnected');
    el.headerWaText.textContent = 'Desconectado';
  }

  const c = state.campaign;
  const isActive = c.state === 'running' || c.state === 'paused';
  el.headerCampaignPill.classList.toggle('hidden', !isActive);
  el.headerCampaignPill.classList.toggle('is-paused', c.state === 'paused');
  el.sendTabDot.classList.toggle('hidden', c.state !== 'running');

  if (isActive) {
    const done = (c.sent || 0) + (c.failed || 0) + (c.noWhatsapp || 0);
    const prefix = c.state === 'paused' ? 'Pausado' : 'Enviando';
    el.headerCampaignText.textContent = `${prefix} ${done}/${c.total || 0}`;
  }
}

function renderWaTab() {
  const wa = state.wa;
  const errorMsg = state.localWaError || wa.lastError;
  if (errorMsg) {
    el.waErrorText.textContent = errorMsg;
    el.waErrorAlert.classList.remove('hidden');
  } else {
    el.waErrorAlert.classList.add('hidden');
  }

  const isConnected = wa.state === 'connected';
  el.waConnectedCard.classList.toggle('hidden', !isConnected);
  if (isConnected) {
    el.waConnectedPhone.textContent = wa.phone
      ? formatPhoneDisplay(wa.phone)
      : 'WhatsApp vinculado';
  }

  const hasCode = Boolean(wa.pairingCode) && !isConnected;
  el.pairingCodeCard.classList.toggle('hidden', !hasCode);
  if (hasCode) {
    el.pairingCodeValue.textContent = wa.pairingCode;
  }

  el.pairSubmitBtn.disabled = state.busy.pair || isConnected;
  el.pairSubmitBtn.textContent = state.busy.pair
    ? 'Generando código...'
    : 'Obtener código de 8 dígitos';

  el.reconnectBtn.disabled = state.busy.reconnect || isConnected;
  el.reconnectBtn.textContent = state.busy.reconnect
    ? 'Reconectando...'
    : 'Reconectar sesión guardada';

  el.logoutBtn.disabled = state.busy.logout;
  el.logoutBtn.textContent = state.busy.logout
    ? 'Cerrando sesión...'
    : 'Desvincular / Cerrar sesión';
}

function renderContactsSummary() {
  const { contacts, stats } = state.sheets;
  const selectedValid = getSelectedValidContacts();

  // Tab badge
  if (selectedValid.length > 0) {
    el.contactsTabBadge.textContent = String(selectedValid.length);
    el.contactsTabBadge.classList.remove('hidden');
  } else {
    el.contactsTabBadge.classList.add('hidden');
  }

  // Summary chips
  el.statTotal.textContent = String(stats.total || 0);
  el.statValid.textContent = String(stats.valid || 0);
  el.statInvalid.textContent = String(stats.invalid || 0);
  el.statSelected.textContent = String(selectedValid.length);

  // Select all / none toggle
  const validContacts = contacts.filter((c) => c.valid);
  el.toggleSelectAllBtn.disabled = validContacts.length === 0;
  const allValidSelected =
    validContacts.length > 0 && selectedValid.length === validContacts.length;
  el.toggleSelectAllBtn.textContent = allValidSelected ? 'Ninguno' : 'Seleccionar todos';

  renderPreview();
  renderCampaignControls();
}

function renderContactsTab() {
  const { headers, phoneColumn, contacts } = state.sheets;

  // Phone column selector
  if (headers.length === 0) {
    el.phoneColumnSelect.innerHTML = '<option value="">Sin columnas aún</option>';
    el.phoneColumnSelect.disabled = true;
  } else {
    el.phoneColumnSelect.disabled = false;
    el.phoneColumnSelect.innerHTML = headers
      .map((h) => {
        const selectedAttr = h === phoneColumn ? ' selected' : '';
        return `<option value="${escapeHtml(h)}"${selectedAttr}>${escapeHtml(h)}</option>`;
      })
      .join('');
  }

  // Contact rows
  if (contacts.length === 0) {
    el.contactsList.innerHTML =
      '<div class="empty-state">Pegá filas de Google Sheets arriba para ver los contactos detectados.</div>';
  } else {
    el.contactsList.innerHTML = contacts
      .map((contact) => {
        const displayName = getContactDisplayName(contact);
        const rowClass = [
          'contact-row',
          contact.valid && contact.selected ? 'is-selected' : '',
          !contact.valid ? 'is-invalid' : ''
        ]
          .filter(Boolean)
          .join(' ');

        const phoneHtml = contact.valid
          ? `<span class="contact-phone mono">${escapeHtml(formatPhoneDisplay(contact.normalizedPhone))}</span>`
          : `<span class="contact-phone mono">${escapeHtml(contact.rawPhone || '—')}</span>
             <span class="badge badge--err">${escapeHtml(contact.reason || 'Inválido')}</span>`;

        return `
          <label class="${rowClass}" role="listitem">
            <input
              type="checkbox"
              class="contact-checkbox"
              data-contact-id="${escapeHtml(contact.id)}"
              ${contact.selected ? 'checked' : ''}
              ${contact.valid ? '' : 'disabled'}
            />
            <span class="contact-info">
              <span class="contact-name">${escapeHtml(displayName)}</span>
              <span class="contact-phone-row">${phoneHtml}</span>
            </span>
          </label>
        `;
      })
      .join('');
  }

  renderVariableChips();
  renderContactsSummary();
}

function renderVariableChips() {
  const { headers } = state.sheets;
  if (headers.length === 0) {
    el.variableChips.innerHTML =
      '<span class="chips-empty">Cargá contactos en la pestaña Contactos para ver sus columnas acá.</span>';
    return;
  }

  el.variableChips.innerHTML = headers
    .map(
      (header) =>
        `<button type="button" class="var-chip" data-var="${escapeHtml(header)}">+ ${escapeHtml(header)}</button>`
    )
    .join('');
}

function renderPreview() {
  const previewContacts = getPreviewContacts();
  const total = previewContacts.length;

  if (total === 0) {
    state.previewIndex = 0;
    el.previewRecipient.textContent = 'Sin contactos válidos cargados';
    el.previewCounter.textContent = '0 / 0';
    el.previewPrevBtn.disabled = true;
    el.previewNextBtn.disabled = true;
  } else {
    if (state.previewIndex >= total) state.previewIndex = total - 1;
    if (state.previewIndex < 0) state.previewIndex = 0;

    const contact = previewContacts[state.previewIndex];
    const displayName = getContactDisplayName(contact);
    el.previewRecipient.textContent = `${displayName} · ${formatPhoneDisplay(contact.normalizedPhone)}`;
    el.previewCounter.textContent = `${state.previewIndex + 1} / ${total}`;
    el.previewPrevBtn.disabled = total <= 1;
    el.previewNextBtn.disabled = total <= 1;
  }

  const template = state.config.template || '';
  if (!template.trim()) {
    el.previewParts.innerHTML =
      '<div class="empty-state">Escribí tu mensaje arriba para ver las partes y las negritas en tiempo real.</div>';
    return;
  }

  const sampleVars = total > 0 ? previewContacts[state.previewIndex].variables : {};
  const parts = renderMessageParts(template, sampleVars, {
    splitByParagraph: state.config.splitByParagraph,
    splitMode: state.config.splitMode
  });

  if (parts.length === 0) {
    el.previewParts.innerHTML =
      '<div class="empty-state">El mensaje queda vacío para este contacto.</div>';
    return;
  }

  el.previewParts.innerHTML = parts
    .map(
      (part, idx) => `
      <div class="preview-part-card">
        <div class="preview-part-label">Parte ${idx + 1} de ${parts.length}</div>
        <div class="preview-part-body">${formatWhatsAppPreviewHtml(part)}</div>
      </div>
    `
    )
    .join('');
}

function renderConfigInputs() {
  const cfg = state.config;
  el.countryCodeInput.value = cfg.defaultCountryCode ?? '595';
  el.templateTextarea.value = cfg.template ?? '';
  el.splitByParagraphInput.checked = Boolean(cfg.splitByParagraph);
  el.splitModeSelect.value = cfg.splitMode === 'line' ? 'line' : 'paragraph';
  el.splitModeRow.classList.toggle('hidden', !cfg.splitByParagraph);

  el.partDelayMinInput.value = String(cfg.partDelayMinSec ?? 2);
  el.partDelayMaxInput.value = String(cfg.partDelayMaxSec ?? 4);
  el.simulateTypingInput.checked = Boolean(cfg.simulateTyping);
  el.contactDelayMinInput.value = String(cfg.contactDelayMinSec ?? 15);
  el.contactDelayMaxInput.value = String(cfg.contactDelayMaxSec ?? 35);
  el.batchPauseEnabledInput.checked = Boolean(cfg.batchPauseEnabled);
  el.batchSettingsRow.classList.toggle('hidden', !cfg.batchPauseEnabled);
  el.batchSizeInput.value = String(cfg.batchSize ?? 15);
  el.batchPauseSecInput.value = String(cfg.batchPauseSec ?? 120);
}

function renderCampaignControls() {
  const c = state.campaign;
  const selectedValid = getSelectedValidContacts();
  const hasTemplate = Boolean((state.config.template || '').trim());
  const waConnected = state.wa.state === 'connected';
  const isRunning = c.state === 'running';
  const isPaused = c.state === 'paused';
  const isActive = isRunning || isPaused;

  // Pause banner
  if (isPaused) {
    el.pauseBannerText.textContent =
      c.pauseReason || 'El envío está pausado. Podés reanudarlo cuando quieras.';
    el.pauseBanner.classList.remove('hidden');
  } else {
    el.pauseBanner.classList.add('hidden');
  }

  // Start button
  el.startCampaignBtn.classList.toggle('hidden', isActive);
  el.startCampaignBtn.textContent = `Iniciar envío (${selectedValid.length} contactos)`;
  const canStart =
    waConnected && hasTemplate && selectedValid.length > 0 && !isActive && !state.busy.campaign;
  el.startCampaignBtn.disabled = !canStart;

  // Readiness hint
  if (isActive) {
    el.startHint.textContent = '';
    el.startHint.classList.add('hidden');
  } else {
    const missing = [];
    if (!waConnected) missing.push('conectá WhatsApp en la pestaña Conexión');
    if (selectedValid.length === 0) missing.push('seleccioná al menos 1 contacto válido');
    if (!hasTemplate) missing.push('escribí la plantilla del mensaje');

    if (missing.length > 0) {
      el.startHint.textContent = `Para iniciar: ${missing.join(', ')}.`;
      el.startHint.classList.remove('hidden');
    } else {
      el.startHint.textContent = 'Todo listo para comenzar el envío.';
      el.startHint.classList.remove('hidden');
    }
  }

  // Running / Paused buttons
  el.runningActions.classList.toggle('hidden', !isRunning);
  el.pausedActions.classList.toggle('hidden', !isPaused);
  el.pauseCampaignBtn.disabled = state.busy.campaign;
  el.cancelCampaignBtn.disabled = state.busy.campaign;
  el.resumeCampaignBtn.disabled = state.busy.campaign || !waConnected;
  el.cancelPausedBtn.disabled = state.busy.campaign;

  // Retry failed button
  const canRetry =
    (c.state === 'completed' || c.state === 'cancelled') && (c.failed || 0) > 0;
  el.retryFailedBtn.classList.toggle('hidden', !canRetry);
  el.retryFailedBtn.disabled = state.busy.campaign || !waConnected;
  if (canRetry) {
    el.retryFailedBtn.textContent = `Reintentar fallidos (${c.failed})`;
  }
}

function getCampaignStateBadgeMeta(campaignState) {
  switch (campaignState) {
    case 'running':
      return { text: 'Enviando', cls: 'badge--info' };
    case 'paused':
      return { text: 'En pausa', cls: 'badge--warn' };
    case 'completed':
      return { text: 'Finalizada', cls: 'badge--ok' };
    case 'cancelled':
      return { text: 'Cancelada', cls: 'badge--err' };
    default:
      return { text: 'En espera', cls: 'badge--neutral' };
  }
}

function getItemBadgeMeta(item) {
  switch (item.status) {
    case 'sending': {
      const partLabel =
        item.partsTotal > 0 ? ` ${item.partsSent}/${item.partsTotal}` : '';
      return { text: `Enviando${partLabel}`, cls: 'badge--info' };
    }
    case 'sent':
      return { text: 'Enviado', cls: 'badge--ok' };
    case 'no_whatsapp':
      return { text: 'Sin WhatsApp', cls: 'badge--warn' };
    case 'failed':
      return { text: 'Error', cls: 'badge--err' };
    default:
      return { text: 'Pendiente', cls: 'badge--neutral' };
  }
}

let lastCampaignItemsSignature = null;

function renderCampaignMonitor() {
  const c = state.campaign;
  const total = c.total || 0;
  const processed = (c.sent || 0) + (c.failed || 0) + (c.noWhatsapp || 0);
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  const badgeMeta = getCampaignStateBadgeMeta(c.state);
  el.campaignStateBadge.className = `badge ${badgeMeta.cls}`;
  el.campaignStateBadge.textContent = badgeMeta.text;

  el.progressText.textContent = `${processed} de ${total} procesados`;
  el.progressPercent.textContent = `${pct}%`;
  el.progressBar.setAttribute('aria-valuenow', String(pct));
  el.progressFill.style.width = `${pct}%`;

  el.monSent.textContent = String(c.sent || 0);
  el.monPending.textContent = String(c.pending || 0);
  el.monNoWa.textContent = String(c.noWhatsapp || 0);
  el.monFailed.textContent = String(c.failed || 0);

  el.activityText.textContent = c.activity || 'Listo para enviar';

  if (Number(c.countdownSec) > 0) {
    el.countdownPill.textContent = formatCountdown(c.countdownSec);
    el.countdownPill.classList.remove('hidden');
  } else {
    el.countdownPill.classList.add('hidden');
  }

  const items = Array.isArray(c.items) ? c.items : [];
  const itemsSignature = items
    .map(
      (i) =>
        `${i.id}:${i.displayName || ''}:${i.normalizedPhone || ''}:${i.status}:${i.partsSent}/${i.partsTotal}:${i.error || ''}`
    )
    .join('|');
  if (itemsSignature === lastCampaignItemsSignature) {
    return;
  }
  lastCampaignItemsSignature = itemsSignature;

  if (items.length === 0) {
    el.campaignItemsList.innerHTML =
      '<div class="empty-state">Cuando inicies una campaña, acá vas a ver el estado de cada contacto.</div>';
    return;
  }

  el.campaignItemsList.innerHTML = items
    .map((item) => {
      const meta = getItemBadgeMeta(item);
      const errorHtml = item.error
        ? `<div class="campaign-item-error">${escapeHtml(item.error)}</div>`
        : '';
      return `
        <div class="campaign-item" role="listitem">
          <div class="campaign-item-main">
            <div class="campaign-item-name">${escapeHtml(item.displayName || item.normalizedPhone)}</div>
            <div class="campaign-item-phone mono">${escapeHtml(formatPhoneDisplay(item.normalizedPhone))}</div>
            ${errorHtml}
          </div>
          <span class="badge ${meta.cls}">${escapeHtml(meta.text)}</span>
        </div>
      `;
    })
    .join('');
}

function renderAll() {
  renderHeader();
  renderWaTab();
  renderContactsTab();
  renderCampaignControls();
  renderCampaignMonitor();
}

// --- Actions ---

async function parseCurrentSheets({ explicitPhoneColumn } = {}) {
  const rawText = el.sheetsInput.value;
  state.sheets.rawText = rawText;

  if (!rawText.trim()) {
    state.sheets = {
      rawText: '',
      headers: [],
      phoneColumn: null,
      contacts: [],
      stats: { total: 0, valid: 0, invalid: 0 }
    };
    renderContactsTab();
    return;
  }

  try {
    const payload = {
      rawText,
      defaultCountryCode: state.config.defaultCountryCode
    };
    if (explicitPhoneColumn) {
      payload.phoneColumn = explicitPhoneColumn;
    }
    const result = await apiJson('/api/sheets/parse', {
      method: 'POST',
      body: payload
    });

    state.sheets = {
      rawText,
      headers: Array.isArray(result.headers) ? result.headers : [],
      phoneColumn: result.phoneColumn ?? null,
      contacts: Array.isArray(result.contacts) ? result.contacts : [],
      stats: result.stats ?? { total: 0, valid: 0, invalid: 0 }
    };
    state.previewIndex = 0;
    renderContactsTab();
  } catch (err) {
    showToast(`Error al leer tabla: ${err.message}`);
  }
}

const debouncedParseSheets = debounce(() => {
  void parseCurrentSheets();
}, 250);

async function copyPairingCode() {
  const code = state.wa.pairingCode;
  if (!code) return;

  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied) {
    const temp = document.createElement('textarea');
    temp.value = code;
    temp.setAttribute('readonly', '');
    temp.style.position = 'fixed';
    temp.style.top = '-9999px';
    document.body.appendChild(temp);
    temp.select();
    temp.setSelectionRange(0, code.length);
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    document.body.removeChild(temp);
  }

  if (copied) {
    el.copyPairingCodeBtn.textContent = '¡Código copiado!';
    showToast('Código copiado al portapapeles');
    setTimeout(() => {
      el.copyPairingCodeBtn.textContent = 'Copiar código';
    }, 2000);
  } else {
    showToast('No se pudo copiar automáticamente; copialo manualmente');
  }
}

function syncCursorFromTextarea() {
  const ta = el.templateTextarea;
  if (!ta) return;
  state.cursor.start = Number.isFinite(ta.selectionStart) ? ta.selectionStart : ta.value.length;
  state.cursor.end = Number.isFinite(ta.selectionEnd) ? ta.selectionEnd : state.cursor.start;
}

function handleInsertVariable(varName) {
  const ta = el.templateTextarea;
  const isFocused = document.activeElement === ta;
  const start = isFocused && Number.isFinite(ta.selectionStart)
    ? ta.selectionStart
    : state.cursor.start;
  const end = isFocused && Number.isFinite(ta.selectionEnd)
    ? ta.selectionEnd
    : state.cursor.end;

  const { text, cursor } = insertVariableAtCursor(ta.value, start, end, varName);
  ta.value = text;
  state.cursor.start = cursor;
  state.cursor.end = cursor;

  ta.focus();
  try {
    ta.setSelectionRange(cursor, cursor);
  } catch {
    // Some mobile browsers ignore selection range when keyboard is hidden.
  }

  queueConfigUpdate({ template: text });
  renderPreview();
  renderCampaignControls();
}

function readNumericInput(inputEl, fallback, min = 0) {
  const n = Number(inputEl.value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.round(n));
}

// --- Event Listeners ---

function bindEvents() {
  // Tabs & header badges
  for (const btn of el.tabButtons) {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  }
  el.headerWaBadge.addEventListener('click', () => setActiveTab('conexion'));
  el.headerCampaignPill.addEventListener('click', () => setActiveTab('enviar'));

  // Tab 1: Conexión
  el.pairForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = el.pairPhoneInput.value.trim();
    if (!phone) {
      state.localWaError = 'Ingresá tu número de WhatsApp con código de país (ej. 595981123456).';
      renderWaTab();
      el.pairPhoneInput.focus();
      return;
    }

    state.localWaError = null;
    state.busy.pair = true;
    renderWaTab();

    try {
      const data = await apiJson('/api/wa/pair', {
        method: 'POST',
        body: { phone }
      });
      if (data?.wa) {
        state.wa = data.wa;
      }
      showToast('Código generado. Pegalo en WhatsApp.');
    } catch (err) {
      state.localWaError = err.message;
    } finally {
      state.busy.pair = false;
      renderHeader();
      renderWaTab();
    }
  });

  el.copyPairingCodeBtn.addEventListener('click', () => {
    void copyPairingCode();
  });

  el.reconnectBtn.addEventListener('click', async () => {
    state.localWaError = null;
    state.busy.reconnect = true;
    renderWaTab();
    try {
      const data = await apiJson('/api/wa/reconnect', { method: 'POST' });
      if (data?.wa) state.wa = data.wa;
      showToast('Reconectando sesión guardada...');
    } catch (err) {
      state.localWaError = err.message;
    } finally {
      state.busy.reconnect = false;
      renderHeader();
      renderWaTab();
    }
  });

  el.logoutBtn.addEventListener('click', async () => {
    const ok = window.confirm(
      '¿Seguro que querés desvincular y cerrar la sesión de WhatsApp? Vas a tener que volver a vincular con código.'
    );
    if (!ok) return;

    state.localWaError = null;
    state.busy.logout = true;
    renderWaTab();
    try {
      const data = await apiJson('/api/wa/logout', { method: 'POST' });
      if (data?.wa) state.wa = data.wa;
      showToast('Sesión cerrada correctamente.');
    } catch (err) {
      state.localWaError = err.message;
    } finally {
      state.busy.logout = false;
      renderHeader();
      renderWaTab();
      renderCampaignControls();
    }
  });

  // Tab 2: Contactos
  el.sheetsInput.addEventListener('input', debouncedParseSheets);
  el.sheetsInput.addEventListener('paste', debouncedParseSheets);

  el.clearSheetsBtn.addEventListener('click', () => {
    el.sheetsInput.value = '';
    void parseCurrentSheets();
    showToast('Lista limpiada');
  });

  el.phoneColumnSelect.addEventListener('change', () => {
    void parseCurrentSheets({ explicitPhoneColumn: el.phoneColumnSelect.value });
  });

  const handleCountryCodeChange = debounce(() => {
    const clean = el.countryCodeInput.value.replace(/\D/g, '');
    el.countryCodeInput.value = clean;
    queueConfigUpdate({ defaultCountryCode: clean });
    if (el.sheetsInput.value.trim()) {
      void parseCurrentSheets({ explicitPhoneColumn: state.sheets.phoneColumn });
    }
  }, 300);
  el.countryCodeInput.addEventListener('input', handleCountryCodeChange);

  el.toggleSelectAllBtn.addEventListener('click', () => {
    const validContacts = state.sheets.contacts.filter((c) => c.valid);
    if (validContacts.length === 0) return;
    const allSelected = validContacts.every((c) => c.selected);
    const nextValue = !allSelected;
    for (const c of validContacts) {
      c.selected = nextValue;
    }
    const checkboxes = el.contactsList.querySelectorAll('input.contact-checkbox:not(:disabled)');
    for (const checkbox of checkboxes) {
      checkbox.checked = nextValue;
      const row = checkbox.closest('.contact-row');
      if (row) {
        row.classList.toggle('is-selected', nextValue);
      }
    }
    renderContactsSummary();
  });

  el.contactsList.addEventListener('change', (e) => {
    const checkbox = e.target.closest('input.contact-checkbox');
    if (!checkbox) return;
    const id = checkbox.dataset.contactId;
    const contact = state.sheets.contacts.find((c) => c.id === id);
    if (!contact || !contact.valid) return;
    contact.selected = checkbox.checked;
    const row = checkbox.closest('.contact-row');
    if (row) {
      row.classList.toggle('is-selected', contact.selected);
    }
    renderContactsSummary();
  });

  // Tab 3: Mensaje
  for (const evt of ['keyup', 'mouseup', 'select', 'click', 'blur', 'input']) {
    el.templateTextarea.addEventListener(evt, syncCursorFromTextarea);
  }

  el.templateTextarea.addEventListener('input', () => {
    queueConfigUpdate({ template: el.templateTextarea.value });
    renderPreview();
    renderCampaignControls();
  });

  // Prevent focus loss on desktop & mobile before chip click
  el.variableChips.addEventListener('mousedown', (e) => {
    if (e.target.closest('.var-chip')) {
      e.preventDefault();
    }
  });

  el.variableChips.addEventListener('click', (e) => {
    const chip = e.target.closest('.var-chip');
    if (!chip) return;
    const varName = chip.dataset.var;
    if (varName) {
      handleInsertVariable(varName);
    }
  });

  el.splitByParagraphInput.addEventListener('change', () => {
    const enabled = el.splitByParagraphInput.checked;
    el.splitModeRow.classList.toggle('hidden', !enabled);
    queueConfigUpdate({ splitByParagraph: enabled });
    renderPreview();
  });

  el.splitModeSelect.addEventListener('change', () => {
    queueConfigUpdate({ splitMode: el.splitModeSelect.value });
    renderPreview();
  });

  el.previewPrevBtn.addEventListener('click', () => {
    const total = getPreviewContacts().length;
    if (total <= 1) return;
    state.previewIndex = (state.previewIndex - 1 + total) % total;
    renderPreview();
  });

  el.previewNextBtn.addEventListener('click', () => {
    const total = getPreviewContacts().length;
    if (total <= 1) return;
    state.previewIndex = (state.previewIndex + 1) % total;
    renderPreview();
  });

  // Tab 4: Tiempos y Pausas
  const bindNumberConfig = (inputEl, key, min) => {
    inputEl.addEventListener('input', () => {
      const val = readNumericInput(inputEl, state.config[key], min);
      queueConfigUpdate({ [key]: val });
    });
  };

  bindNumberConfig(el.partDelayMinInput, 'partDelayMinSec', 0);
  bindNumberConfig(el.partDelayMaxInput, 'partDelayMaxSec', 0);
  bindNumberConfig(el.contactDelayMinInput, 'contactDelayMinSec', 0);
  bindNumberConfig(el.contactDelayMaxInput, 'contactDelayMaxSec', 0);
  bindNumberConfig(el.batchSizeInput, 'batchSize', 1);
  bindNumberConfig(el.batchPauseSecInput, 'batchPauseSec', 1);

  el.simulateTypingInput.addEventListener('change', () => {
    queueConfigUpdate({ simulateTyping: el.simulateTypingInput.checked });
  });

  el.batchPauseEnabledInput.addEventListener('change', () => {
    const enabled = el.batchPauseEnabledInput.checked;
    el.batchSettingsRow.classList.toggle('hidden', !enabled);
    queueConfigUpdate({ batchPauseEnabled: enabled });
  });

  // Tab 4: Campaign Controls
  el.startCampaignBtn.addEventListener('click', async () => {
    const selectedContacts = getSelectedValidContacts().map((c) => ({
      ...c,
      displayName: getContactDisplayName(c)
    }));
    if (selectedContacts.length === 0) {
      showToast('Seleccioná al menos un contacto válido.');
      return;
    }

    state.busy.campaign = true;
    renderCampaignControls();

    try {
      const data = await apiJson('/api/campaign/start', {
        method: 'POST',
        body: {
          contacts: selectedContacts,
          template: state.config.template,
          settings: {
            splitByParagraph: state.config.splitByParagraph,
            splitMode: state.config.splitMode,
            partDelayMinSec: state.config.partDelayMinSec,
            partDelayMaxSec: state.config.partDelayMaxSec,
            contactDelayMinSec: state.config.contactDelayMinSec,
            contactDelayMaxSec: state.config.contactDelayMaxSec,
            batchPauseEnabled: state.config.batchPauseEnabled,
            batchSize: state.config.batchSize,
            batchPauseSec: state.config.batchPauseSec,
            simulateTyping: state.config.simulateTyping
          }
        }
      });
      if (data?.campaign) {
        state.campaign = data.campaign;
      }
      showToast('Campaña iniciada');
    } catch (err) {
      showToast(err.message);
    } finally {
      state.busy.campaign = false;
      renderHeader();
      renderCampaignControls();
      renderCampaignMonitor();
    }
  });

  el.pauseCampaignBtn.addEventListener('click', async () => {
    state.busy.campaign = true;
    renderCampaignControls();
    try {
      const data = await apiJson('/api/campaign/pause', { method: 'POST', body: {} });
      if (data?.campaign) state.campaign = data.campaign;
      showToast('Campaña pausada');
    } catch (err) {
      showToast(err.message);
    } finally {
      state.busy.campaign = false;
      renderHeader();
      renderCampaignControls();
      renderCampaignMonitor();
    }
  });

  el.resumeCampaignBtn.addEventListener('click', async () => {
    state.busy.campaign = true;
    renderCampaignControls();
    try {
      const data = await apiJson('/api/campaign/resume', { method: 'POST' });
      if (data?.campaign) state.campaign = data.campaign;
      showToast('Campaña reanudada');
    } catch (err) {
      showToast(err.message);
    } finally {
      state.busy.campaign = false;
      renderHeader();
      renderCampaignControls();
      renderCampaignMonitor();
    }
  });

  const handleCancelCampaign = async () => {
    const ok = window.confirm('¿Seguro que querés cancelar la campaña en curso?');
    if (!ok) return;

    state.busy.campaign = true;
    renderCampaignControls();
    try {
      const data = await apiJson('/api/campaign/cancel', { method: 'POST' });
      if (data?.campaign) state.campaign = data.campaign;
      showToast('Campaña cancelada');
    } catch (err) {
      showToast(err.message);
    } finally {
      state.busy.campaign = false;
      renderHeader();
      renderCampaignControls();
      renderCampaignMonitor();
    }
  };

  el.cancelCampaignBtn.addEventListener('click', handleCancelCampaign);
  el.cancelPausedBtn.addEventListener('click', handleCancelCampaign);

  el.retryFailedBtn.addEventListener('click', async () => {
    state.busy.campaign = true;
    renderCampaignControls();
    try {
      const data = await apiJson('/api/campaign/retry-failed', { method: 'POST' });
      if (data?.campaign) state.campaign = data.campaign;
      showToast('Reintentando contactos fallidos...');
    } catch (err) {
      showToast(err.message);
    } finally {
      state.busy.campaign = false;
      renderHeader();
      renderCampaignControls();
      renderCampaignMonitor();
    }
  });
}

// --- Real-time SSE & Bootstrap ---

function connectSse() {
  const es = new EventSource('/api/events');

  es.addEventListener('state', (evt) => {
    try {
      const data = JSON.parse(evt.data);
      if (data.wa) {
        state.wa = data.wa;
        state.localWaError = null;
      }
      if (data.campaign) state.campaign = data.campaign;
      renderHeader();
      renderWaTab();
      renderCampaignControls();
      renderCampaignMonitor();
    } catch {
      // Ignore malformed SSE payload
    }
  });

  es.addEventListener('wa_status', (evt) => {
    try {
      state.wa = JSON.parse(evt.data);
      state.localWaError = null;
      renderHeader();
      renderWaTab();
      renderCampaignControls();
    } catch {
      // Ignore malformed SSE payload
    }
  });

  es.addEventListener('campaign', (evt) => {
    try {
      state.campaign = JSON.parse(evt.data);
      renderHeader();
      renderCampaignControls();
      renderCampaignMonitor();
    } catch {
      // Ignore malformed SSE payload
    }
  });
}

async function init() {
  bindEvents();
  try {
    const data = await apiJson('/api/status');
    if (data.wa) state.wa = data.wa;
    if (data.campaign) state.campaign = data.campaign;
    if (data.config) state.config = { ...DEFAULT_CONFIG, ...data.config };
  } catch (err) {
    showToast(`No se pudo cargar el estado inicial: ${err.message}`);
  }

  renderConfigInputs();
  syncCursorFromTextarea();
  renderAll();
  connectSse();
}

void init();

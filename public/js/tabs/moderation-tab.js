import { state } from '../state.js?v=7.6';
import { formatDiscordMarkdown, refreshIcons, showToast } from '../utils.js?v=7.6';

let modConfig = {
  prefix: '!',
  moderatorRoleIds: [],
  modLogChannelId: '',
  autoDeleteTrigger: true,
  mentionOffender: true,
  templates: []
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^[/!?.]+/, '')
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
}

export function renderModerationDropdowns() {
  const channels = state.serverState?.guild?.channels || [];
  const roles = (state.serverState?.guild?.roles || [])
    .filter(r => r.name !== '@everyone' && !r.managed)
    .sort((a, b) => b.position - a.position);

  const logSel = document.getElementById('select-mod-log-channel');
  if (logSel) {
    const saved = modConfig.modLogChannelId || '';
    logSel.innerHTML = '<option value="">-- Disabled (WebUI Log Only) --</option>';
    channels.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `#${c.name}`;
      logSel.appendChild(opt);
    });
    logSel.value = saved;
  }

  const rolesGrid = document.getElementById('mod-roles-checklist');
  if (rolesGrid) {
    const selectedSet = new Set(modConfig.moderatorRoleIds || []);
    rolesGrid.innerHTML = roles.map(r => `
      <label class="role-checkbox-item">
        <input type="checkbox" name="mod-role-cb" value="${escapeHtml(r.id)}" ${selectedSet.has(r.id) ? 'checked' : ''}>
        <span style="color: ${escapeHtml(r.color && r.color !== '#000000' ? r.color : '#eef0f5')};">@${escapeHtml(r.name)}</span>
      </label>
    `).join('') || '<span class="text-muted" style="font-size: 0.82rem;">No roles loaded yet.</span>';
  }
}

function renderTemplatesList() {
  const container = document.getElementById('mod-templates-list');
  if (!container) return;

  const prefix = modConfig.prefix || '!';
  const templates = modConfig.templates || [];
  if (templates.length === 0) {
    container.innerHTML = '<p class="text-muted" style="font-size: 0.85rem;">No warning templates yet. Click <strong>New Warning</strong> to create one.</p>';
    return;
  }

  container.innerHTML = templates.map(t => `
    <div class="mod-template-row" data-tpl-key="${escapeHtml(t.key)}">
      <div class="mod-template-main">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <span class="discord-role-dot" style="background: ${escapeHtml(t.color || '#F59E0B')}; width: 10px; height: 10px;"></span>
          <code class="mod-cmd-pill">${escapeHtml(prefix + t.key)}</code>
          <strong style="color: #fff; font-size: 0.9rem;">${escapeHtml(t.title)}</strong>
          ${t.countAsStrike ? '<span class="badge badge-warning" style="font-size: 0.65rem;">Strike</span>' : '<span class="badge badge-accent" style="font-size: 0.65rem;">Reminder</span>'}
        </div>
        <p class="mod-template-snippet">${escapeHtml(t.message)}</p>
      </div>
      <div class="mod-template-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-edit-tpl="${escapeHtml(t.key)}" title="Edit Template">
          <i data-lucide="pencil"></i> Edit
        </button>
        <button type="button" class="btn btn-danger btn-sm" data-delete-tpl="${escapeHtml(t.key)}" title="Delete Template">
          <i data-lucide="trash-2"></i>
        </button>
      </div>
    </div>
  `).join('');

  refreshIcons();
}

export function updateModerationPreview() {
  const prefix = (document.getElementById('mod-prefix-input')?.value || modConfig.prefix || '!').trim() || '!';
  const rawKey = document.getElementById('mod-tpl-key')?.value || 'en-warning';
  const key = sanitizeSlug(rawKey) || 'en-warning';
  const title = document.getElementById('mod-tpl-title')?.value || 'English Only Reminder';
  const message = document.getElementById('mod-tpl-message')?.value || "Let's strictly communicate in English to include everyone in the conversation.";
  const color = document.getElementById('mod-tpl-color')?.value || '#F59E0B';
  const footer = document.getElementById('mod-tpl-footer')?.value || 'Maiev Moderation';
  const mentionOn = document.getElementById('check-mod-mention')?.checked !== false;

  const hintEl = document.getElementById('mod-tpl-trigger-hint');
  if (hintEl) hintEl.textContent = `${prefix}${key}`;

  const badgeEl = document.getElementById('mod-preview-cmd-badge');
  if (badgeEl) badgeEl.textContent = `${prefix}${key}`;

  const mentionEl = document.getElementById('mod-preview-mention');
  if (mentionEl) mentionEl.style.display = mentionOn ? 'block' : 'none';

  const embedEl = document.getElementById('mod-preview-embed');
  if (embedEl) embedEl.style.borderLeftColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#F59E0B';

  const titleEl = document.getElementById('mod-preview-title');
  if (titleEl) titleEl.textContent = title;

  const descEl = document.getElementById('mod-preview-desc');
  if (descEl) {
    const rendered = formatDiscordMarkdown(message.replace(/\{user\}/gi, '@Member'));
    descEl.innerHTML = rendered;
  }

  const footerEl = document.getElementById('mod-preview-footer');
  if (footerEl) {
    footerEl.textContent = footer;
    footerEl.style.display = footer ? 'block' : 'none';
  }
}

function loadTemplateIntoEditor(tpl) {
  const prevKeyEl = document.getElementById('mod-tpl-prev-key');
  const keyEl = document.getElementById('mod-tpl-key');
  const titleEl = document.getElementById('mod-tpl-title');
  const msgEl = document.getElementById('mod-tpl-message');
  const colorEl = document.getElementById('mod-tpl-color');
  const pickerEl = document.getElementById('mod-tpl-color-picker');
  const footerEl = document.getElementById('mod-tpl-footer');
  const strikeEl = document.getElementById('mod-tpl-strike');
  const heading = document.getElementById('mod-editor-heading');
  const cancelBtn = document.getElementById('btn-cancel-edit-template');

  if (!tpl) {
    if (prevKeyEl) prevKeyEl.value = '';
    if (keyEl) keyEl.value = '';
    if (titleEl) titleEl.value = '';
    if (msgEl) msgEl.value = '';
    if (colorEl) colorEl.value = '#F59E0B';
    if (pickerEl) pickerEl.value = '#F59E0B';
    if (footerEl) footerEl.value = 'Maiev Moderation • Please follow server rules';
    if (strikeEl) strikeEl.checked = true;
    if (heading) heading.textContent = 'Create Warning Template';
    if (cancelBtn) cancelBtn.classList.add('hidden');
  } else {
    if (prevKeyEl) prevKeyEl.value = tpl.key;
    if (keyEl) keyEl.value = tpl.key;
    if (titleEl) titleEl.value = tpl.title || '';
    if (msgEl) msgEl.value = tpl.message || '';
    if (colorEl) colorEl.value = tpl.color || '#F59E0B';
    if (pickerEl) pickerEl.value = tpl.color || '#F59E0B';
    if (footerEl) footerEl.value = tpl.footer || '';
    if (strikeEl) strikeEl.checked = Boolean(tpl.countAsStrike);
    if (heading) heading.textContent = `Edit Warning: ${modConfig.prefix || '!'}${tpl.key}`;
    if (cancelBtn) cancelBtn.classList.remove('hidden');
  }
  updateModerationPreview();
}

export async function fetchModerationLogs() {
  const listEl = document.getElementById('mod-audit-log-list');
  if (!listEl) return;

  try {
    const res = await fetch('/api/moderation/logs?limit=25', { cache: 'no-store' });
    const data = await res.json();
    const logs = data.logs || [];
    if (logs.length === 0) {
      listEl.innerHTML = '<p class="text-muted" style="font-size: 0.84rem;">No moderation actions logged yet.</p>';
      return;
    }

    listEl.innerHTML = logs.map(l => {
      const dt = new Date(l.timestamp).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      return `
        <div class="mod-log-item">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
            <span style="font-size: 0.76rem; font-weight: 700; text-transform: uppercase; color: var(--accent-gold);">
              ${escapeHtml(l.action)}${l.templateKey ? ` · ${escapeHtml(l.templateKey)}` : ''}
            </span>
            <span class="text-muted" style="font-size: 0.74rem;">${escapeHtml(dt)}</span>
          </div>
          <div style="font-size: 0.83rem; color: #fff; margin-top: 2px;">
            <strong>${escapeHtml(l.targetTag)}</strong> — ${escapeHtml(l.reason || '—')}
          </div>
          <div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 2px;">
            By ${escapeHtml(l.moderatorTag)}${l.channelName ? ` in #${escapeHtml(l.channelName)}` : ''}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Error loading moderation logs:', err);
  }
}

export async function fetchModerationState() {
  try {
    const res = await fetch('/api/moderation/config', { cache: 'no-store' });
    if (!res.ok) return;
    modConfig = await res.json();

    const prefixEl = document.getElementById('mod-prefix-input');
    if (prefixEl) prefixEl.value = modConfig.prefix || '!';

    const autoDel = document.getElementById('check-mod-autodelete');
    if (autoDel) autoDel.checked = modConfig.autoDeleteTrigger !== false;

    const mentionEl = document.getElementById('check-mod-mention');
    if (mentionEl) mentionEl.checked = modConfig.mentionOffender !== false;

    renderModerationDropdowns();
    renderTemplatesList();

    if (modConfig.templates?.length > 0 && !document.getElementById('mod-tpl-key')?.value) {
      loadTemplateIntoEditor(modConfig.templates[0]);
    } else {
      updateModerationPreview();
    }

    fetchModerationLogs();
  } catch (err) {
    console.error('Error loading moderation config:', err);
  }
}

export function setupModerationTabListeners() {
  // Save Mod Settings
  document.getElementById('btn-save-mod-config')?.addEventListener('click', async () => {
    const prefix = (document.getElementById('mod-prefix-input')?.value || '!').trim() || '!';
    const modLogChannelId = document.getElementById('select-mod-log-channel')?.value || '';
    const autoDeleteTrigger = document.getElementById('check-mod-autodelete')?.checked !== false;
    const mentionOffender = document.getElementById('check-mod-mention')?.checked !== false;
    const moderatorRoleIds = Array.from(document.querySelectorAll('input[name="mod-role-cb"]:checked'))
      .map(el => el.value);

    try {
      const res = await fetch('/api/moderation/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, modLogChannelId, autoDeleteTrigger, mentionOffender, moderatorRoleIds })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save moderation settings');
      modConfig = data.config;
      renderTemplatesList();
      updateModerationPreview();
      showToast('Moderation & reply-command settings saved!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // New Warning button
  document.getElementById('btn-new-warning-template')?.addEventListener('click', () => {
    loadTemplateIntoEditor(null);
    document.getElementById('mod-tpl-key')?.focus();
    document.getElementById('mod-template-editor-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  document.getElementById('btn-cancel-edit-template')?.addEventListener('click', () => {
    loadTemplateIntoEditor(null);
  });

  // Color sync
  document.getElementById('mod-tpl-color-picker')?.addEventListener('input', (e) => {
    const hexEl = document.getElementById('mod-tpl-color');
    if (hexEl) hexEl.value = e.target.value.toUpperCase();
    updateModerationPreview();
  });
  document.getElementById('mod-tpl-color')?.addEventListener('input', (e) => {
    const v = e.target.value.trim();
    const picker = document.getElementById('mod-tpl-color-picker');
    if (picker && /^#[0-9a-fA-F]{6}$/.test(v)) picker.value = v;
    updateModerationPreview();
  });

  // Live preview inputs
  ['mod-prefix-input', 'mod-tpl-key', 'mod-tpl-title', 'mod-tpl-message', 'mod-tpl-footer', 'check-mod-mention'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', updateModerationPreview);
    document.getElementById(id)?.addEventListener('change', updateModerationPreview);
  });

  // Save Template
  document.getElementById('btn-save-warning-template')?.addEventListener('click', async () => {
    const previousKey = document.getElementById('mod-tpl-prev-key')?.value || '';
    const key = sanitizeSlug(document.getElementById('mod-tpl-key')?.value || '');
    const title = (document.getElementById('mod-tpl-title')?.value || '').trim();
    const message = (document.getElementById('mod-tpl-message')?.value || '').trim();
    const color = (document.getElementById('mod-tpl-color')?.value || '#F59E0B').trim();
    const footer = (document.getElementById('mod-tpl-footer')?.value || '').trim();
    const countAsStrike = Boolean(document.getElementById('mod-tpl-strike')?.checked);

    if (!key) return showToast('Please enter a command key (e.g. en-warning).', 'error');
    if (!message) return showToast('Please enter the warning message text.', 'error');

    try {
      const res = await fetch('/api/moderation/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previousKey, key, title: title || key, message, color, footer, countAsStrike })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save template');
      modConfig = data.config;
      renderTemplatesList();
      loadTemplateIntoEditor(data.template);
      showToast(`Saved warning template "${modConfig.prefix}${data.template.key}"!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Template list Edit / Delete
  document.getElementById('mod-templates-list')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-tpl]');
    if (editBtn) {
      const key = editBtn.getAttribute('data-edit-tpl');
      const tpl = (modConfig.templates || []).find(t => t.key === key);
      if (tpl) {
        loadTemplateIntoEditor(tpl);
        document.getElementById('mod-template-editor-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-tpl]');
    if (delBtn) {
      const key = delBtn.getAttribute('data-delete-tpl');
      if (!window.confirm(`Delete warning template "${modConfig.prefix || '!'}${key}"?`)) return;
      try {
        const res = await fetch(`/api/moderation/templates/${encodeURIComponent(key)}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Delete failed');
        modConfig = data.config;
        renderTemplatesList();
        if (document.getElementById('mod-tpl-prev-key')?.value === key) {
          loadTemplateIntoEditor(null);
        }
        showToast(`Deleted warning template "${key}".`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('btn-refresh-mod-logs')?.addEventListener('click', () => {
    fetchModerationLogs();
    showToast('Moderation audit log refreshed.', 'success');
  });
}

import { DEFAULT_USER_VERIFY_TEMPLATE } from '../presets.js?v=8.2';
import { state, getActiveServerName, syncCachedConfig } from '../state.js?v=7.6';
import { formatDiscordMarkdown, refreshIcons, showToast } from '../utils.js?v=7.6';

let currentUploadedVideoPath = '';
let videoExplicitlyCleared = false;
let userVerifySaveTimer = null;
let verifiedRegistryCache = [];

const SAMPLE_CHARACTER = {
  ign: 'Kikuno',
  legion: 'CRASHOUT',
  cp: 199486,
  className: 'Cleric',
  classShort: 'CLR',
  level: 45
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatKilo(cp, decimals = 0) {
  const n = Math.max(0, Number(cp) || 0);
  if (n < 1000) return String(n);
  const k = n / 1000;
  return decimals <= 0 ? `${Math.round(k)}k` : `${k.toFixed(decimals).replace(/\.0$/, '')}k`;
}

function renderNicknameSample(tpl, withLegion) {
  const legionVal = withLegion ? SAMPLE_CHARACTER.legion : '';
  const apply = (leg) => String(tpl || '')
    .replace(/\{ign\}/gi, SAMPLE_CHARACTER.ign)
    .replace(/\{user\}/gi, SAMPLE_CHARACTER.ign)
    .replace(/\{legion\}/gi, leg)
    .replace(/\{cp_k1\}/gi, formatKilo(SAMPLE_CHARACTER.cp, 1))
    .replace(/\{cp_k\}/gi, formatKilo(SAMPLE_CHARACTER.cp, 0))
    .replace(/\{cp\}/gi, SAMPLE_CHARACTER.cp.toLocaleString('en-US'))
    .replace(/\{class_short\}/gi, SAMPLE_CHARACTER.classShort)
    .replace(/\{class\}/gi, SAMPLE_CHARACTER.className)
    .replace(/\{level\}/gi, String(SAMPLE_CHARACTER.level))
    .replace(/\s{2,}/g, ' ')
    .trim();

  let out = apply(legionVal);
  if (out.length > 32 && withLegion && /\{legion\}/i.test(tpl || '')) {
    const maxLeg = 32 - apply('').length;
    if (maxLeg >= 3) {
      out = apply(`${SAMPLE_CHARACTER.legion.slice(0, maxLeg - 1)}…`);
    }
  }
  return out.slice(0, 32).trim() || SAMPLE_CHARACTER.ign;
}

export function getUploadedUserVerifyVideoPath() {
  return currentUploadedVideoPath;
}

function readCheckedBoxIds(name, fallback = []) {
  const boxes = document.querySelectorAll(`input[name="${name}"]`);
  if (!boxes || boxes.length === 0) return Array.isArray(fallback) ? fallback : [];
  return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map(el => el.value);
}

export function collectUserVerifyFormValues() {
  const cfg = state.serverState?.config || {};

  const readVal = (id, fallback) => {
    const el = document.getElementById(id);
    return el ? el.value : fallback;
  };
  const readSelect = (id, fallback) => {
    const el = document.getElementById(id);
    if (!el || el.options.length === 0) return fallback || '';
    if (!el.value && fallback && !Array.from(el.options).some(o => o.value === fallback)) {
      return fallback;
    }
    return el.value;
  };

  const uploadedVideo = videoExplicitlyCleared
    ? ''
    : (currentUploadedVideoPath || cfg.userVerifyUploadedVideo || '');

  return {
    userVerifyChannelId: readSelect('select-user-verify-channel', cfg.userVerifyChannelId || ''),
    userVerifyStaffChannelId: readSelect('select-user-verify-staff-channel', cfg.userVerifyStaffChannelId || ''),
    userVerifyReviewerRoleIds: readCheckedBoxIds('user-verify-reviewer-role', cfg.userVerifyReviewerRoleIds || []),
    userVerifyRolesToAdd: readCheckedBoxIds('user-verify-add-role', cfg.userVerifyRolesToAdd || []),
    userVerifyRolesToRemove: readCheckedBoxIds('user-verify-remove-role', cfg.userVerifyRolesToRemove || []),
    verifyNewbieRoleId: readSelect('select-verify-newbie-role', cfg.verifyNewbieRoleId || ''),
    verifyTargetRegion: readVal('verify-target-region', cfg.verifyTargetRegion || 'as'),
    verifyTargetServer: readVal('verify-target-server', cfg.verifyTargetServer || 'Fregion').trim() || 'Fregion',
    verifyTargetFaction: readVal('verify-target-faction', cfg.verifyTargetFaction || 'Elyos'),
    verifyMinCombatPower: Math.max(0, Number(readVal('verify-min-cp', cfg.verifyMinCombatPower ?? 120000)) || 0),
    verifyThreadExpiryValue: Math.max(1, Number(readVal('verify-expiry-value', cfg.verifyThreadExpiryValue ?? 30)) || 30),
    verifyThreadExpiryUnit: readVal('verify-expiry-unit', cfg.verifyThreadExpiryUnit || 'minutes'),
    verifySwitchCooldownHours: Math.max(0, Number(readVal('verify-switch-cooldown-hours', cfg.verifySwitchCooldownHours ?? 24)) || 0),
    verifyNicknameWithLegion: readVal('verify-nick-with-legion', cfg.verifyNicknameWithLegion || '{ign} [{legion}]'),
    verifyNicknameNoLegion: readVal('verify-nick-no-legion', cfg.verifyNicknameNoLegion || '{ign}'),
    verifyAutoAssignClassRole: document.getElementById('check-verify-auto-class')?.checked !== false,
    verifyAutoResync24h: document.getElementById('check-verify-auto-resync')?.checked !== false,
    userVerifyButtonLabel: readVal('user-verify-button-label-input', cfg.userVerifyButtonLabel || DEFAULT_USER_VERIFY_TEMPLATE.buttonLabel),
    userVerifySyncButtonLabel: readVal('user-verify-sync-label-input', cfg.userVerifySyncButtonLabel || DEFAULT_USER_VERIFY_TEMPLATE.syncButtonLabel),
    userVerifyTitle: readVal('user-verify-title-input', cfg.userVerifyTitle || DEFAULT_USER_VERIFY_TEMPLATE.title),
    userVerifyContent: readVal('user-verify-content-input', cfg.userVerifyContent || DEFAULT_USER_VERIFY_TEMPLATE.content),
    userVerifyFooter: readVal('user-verify-footer-input', cfg.userVerifyFooter || DEFAULT_USER_VERIFY_TEMPLATE.footer),
    userVerifyVideoUrl: readVal('user-verify-video-url-input', cfg.userVerifyVideoUrl || '').trim(),
    userVerifyUploadedVideo: uploadedVideo,
    userVerifyThreadTitle: readVal('user-verify-thread-title-input', cfg.userVerifyThreadTitle || DEFAULT_USER_VERIFY_TEMPLATE.threadTitle),
    userVerifyThreadContent: readVal('user-verify-thread-content-input', cfg.userVerifyThreadContent || DEFAULT_USER_VERIFY_TEMPLATE.threadContent),
    userVerifySuccessTitle: readVal('user-verify-success-title-input', cfg.userVerifySuccessTitle || DEFAULT_USER_VERIFY_TEMPLATE.successTitle),
    userVerifySuccessContent: readVal('user-verify-success-content-input', cfg.userVerifySuccessContent || DEFAULT_USER_VERIFY_TEMPLATE.successContent),
    userVerifyBelowCpTitle: readVal('user-verify-belowcp-title-input', cfg.userVerifyBelowCpTitle || DEFAULT_USER_VERIFY_TEMPLATE.belowCpTitle),
    userVerifyBelowCpContent: readVal('user-verify-belowcp-content-input', cfg.userVerifyBelowCpContent || DEFAULT_USER_VERIFY_TEMPLATE.belowCpContent),
    userVerifyFailTitle: readVal('user-verify-fail-title-input', cfg.userVerifyFailTitle || DEFAULT_USER_VERIFY_TEMPLATE.failTitle),
    userVerifyFailContent: readVal('user-verify-fail-content-input', cfg.userVerifyFailContent || DEFAULT_USER_VERIFY_TEMPLATE.failContent)
  };
}

async function persistUserVerifyValuesNow(keepalive = false) {
  const payload = collectUserVerifyFormValues();
  syncCachedConfig(payload);
  state.pendingConfigSave = true;
  try {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.config) {
      syncCachedConfig(data.config, true);
    }
  } catch (err) {
    console.warn('[CharacterVerify] Auto-save failed:', err.message);
  } finally {
    state.pendingConfigSave = false;
  }
}

function scheduleUserVerifyAutoSave() {
  if (!state.initialLoadComplete) return;
  if (userVerifySaveTimer) clearTimeout(userVerifySaveTimer);
  userVerifySaveTimer = setTimeout(() => {
    userVerifySaveTimer = null;
    persistUserVerifyValuesNow(false);
  }, 450);
}

export function renderUserVerifyRoleCheckboxes(data) {
  const roles = (data?.guild?.roles || [])
    .filter(r => r.name !== '@everyone' && !r.managed)
    .sort((a, b) => b.position - a.position);
  const cfg = data?.config || state.serverState?.config || {};

  const renderChecklist = (containerId, inputName, selectedIds) => {
    const el = document.getElementById(containerId);
    if (!el) return;
    const set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
    el.innerHTML = roles.map(r => `
      <label class="role-checkbox-item">
        <input type="checkbox" name="${inputName}" value="${escapeHtml(r.id)}" ${set.has(r.id) ? 'checked' : ''}>
        <span style="color: ${escapeHtml(r.color && r.color !== '#000000' ? r.color : '#eef0f5')};">@${escapeHtml(r.name)}</span>
      </label>
    `).join('') || '<span class="text-muted" style="font-size: 0.82rem;">No roles loaded.</span>';

    el.querySelectorAll('input[type="checkbox"]').forEach(cb => {
      cb.addEventListener('change', scheduleUserVerifyAutoSave);
    });
  };

  renderChecklist('user-verify-reviewers-checklist', 'user-verify-reviewer-role', cfg.userVerifyReviewerRoleIds || []);
  renderChecklist('user-verify-add-roles-checklist', 'user-verify-add-role', cfg.userVerifyRolesToAdd || []);
  renderChecklist('user-verify-remove-roles-checklist', 'user-verify-remove-role', cfg.userVerifyRolesToRemove || []);

  // Tier 1 Newbie Role Dropdown
  const newbieSel = document.getElementById('select-verify-newbie-role');
  if (newbieSel) {
    newbieSel.innerHTML = '<option value="">-- None (Keep Current Roles Until Min CP) --</option>';
    roles.forEach(r => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `@${r.name}`;
      newbieSel.appendChild(opt);
    });
    newbieSel.value = cfg.verifyNewbieRoleId || '';
  }
}

function updateVideoStatusUI(videoPath) {
  const statusEl = document.getElementById('user-verify-video-status');
  const removeBtn = document.getElementById('btn-remove-verify-video');
  const wrap = document.getElementById('uverify-preview-video-wrap');
  const player = document.getElementById('uverify-preview-video-player');

  if (videoPath) {
    const fileName = videoPath.split('/').pop();
    if (statusEl) statusEl.innerHTML = `<span style="color: var(--accent-green); font-weight: 600;">Uploaded: ${escapeHtml(fileName)}</span>`;
    if (removeBtn) removeBtn.classList.remove('hidden');
    if (player && player.getAttribute('data-src') !== videoPath) {
      player.src = videoPath;
      player.setAttribute('data-src', videoPath);
    }
    if (wrap) wrap.classList.remove('hidden');
  } else {
    if (statusEl) statusEl.textContent = 'No uploaded video yet.';
    if (removeBtn) removeBtn.classList.add('hidden');
    if (player) {
      player.removeAttribute('src');
      player.removeAttribute('data-src');
    }
    if (wrap) wrap.classList.add('hidden');
  }
}

export function renderUserVerifyEditor(cfg = {}) {
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined && val !== null) el.value = val;
  };
  const setCheck = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  };

  setVal('verify-target-region', cfg.verifyTargetRegion || 'as');
  setVal('verify-target-server', cfg.verifyTargetServer || 'Fregion');
  setVal('verify-target-faction', cfg.verifyTargetFaction || 'Elyos');
  setVal('verify-min-cp', cfg.verifyMinCombatPower ?? 120000);
  setVal('verify-expiry-value', cfg.verifyThreadExpiryValue ?? 30);
  setVal('verify-expiry-unit', cfg.verifyThreadExpiryUnit || 'minutes');
  setVal('verify-switch-cooldown-hours', cfg.verifySwitchCooldownHours ?? 24);
  setCheck('check-verify-auto-class', cfg.verifyAutoAssignClassRole !== false);
  setCheck('check-verify-auto-resync', cfg.verifyAutoResync24h !== false);

  setVal('verify-nick-with-legion', cfg.verifyNicknameWithLegion || '{ign} [{legion}]');
  setVal('verify-nick-no-legion', cfg.verifyNicknameNoLegion || '{ign}');

  setVal('user-verify-button-label-input', cfg.userVerifyButtonLabel || DEFAULT_USER_VERIFY_TEMPLATE.buttonLabel);
  setVal('user-verify-sync-label-input', cfg.userVerifySyncButtonLabel || DEFAULT_USER_VERIFY_TEMPLATE.syncButtonLabel);
  setVal('user-verify-title-input', cfg.userVerifyTitle || DEFAULT_USER_VERIFY_TEMPLATE.title);
  setVal('user-verify-content-input', cfg.userVerifyContent || DEFAULT_USER_VERIFY_TEMPLATE.content);
  setVal('user-verify-footer-input', cfg.userVerifyFooter || DEFAULT_USER_VERIFY_TEMPLATE.footer);
  setVal('user-verify-video-url-input', cfg.userVerifyVideoUrl || '');

  setVal('user-verify-thread-title-input', cfg.userVerifyThreadTitle || DEFAULT_USER_VERIFY_TEMPLATE.threadTitle);
  setVal('user-verify-thread-content-input', cfg.userVerifyThreadContent || DEFAULT_USER_VERIFY_TEMPLATE.threadContent);
  setVal('user-verify-success-title-input', cfg.userVerifySuccessTitle || DEFAULT_USER_VERIFY_TEMPLATE.successTitle);
  setVal('user-verify-success-content-input', cfg.userVerifySuccessContent || DEFAULT_USER_VERIFY_TEMPLATE.successContent);
  setVal('user-verify-belowcp-title-input', cfg.userVerifyBelowCpTitle || DEFAULT_USER_VERIFY_TEMPLATE.belowCpTitle);
  setVal('user-verify-belowcp-content-input', cfg.userVerifyBelowCpContent || DEFAULT_USER_VERIFY_TEMPLATE.belowCpContent);
  setVal('user-verify-fail-title-input', cfg.userVerifyFailTitle || DEFAULT_USER_VERIFY_TEMPLATE.failTitle);
  setVal('user-verify-fail-content-input', cfg.userVerifyFailContent || DEFAULT_USER_VERIFY_TEMPLATE.failContent);

  if (!videoExplicitlyCleared && cfg.userVerifyUploadedVideo) {
    currentUploadedVideoPath = cfg.userVerifyUploadedVideo;
  }
  updateVideoStatusUI(currentUploadedVideoPath);

  const badge = document.getElementById('uverify-deploy-badge');
  if (badge) {
    if (cfg.userVerifyMessageId) {
      badge.className = 'badge badge-success';
      badge.textContent = `Deployed (...${String(cfg.userVerifyMessageId).slice(-5)})`;
    } else {
      badge.className = 'badge';
      badge.textContent = 'Not Posted Yet';
    }
  }

  updateUserVerifyPreview();
}

export function updateUserVerifyPreview() {
  const vals = collectUserVerifyFormValues();
  const server = getActiveServerName();

  // 1. Live Nickname Previews
  const nickWith = renderNicknameSample(vals.verifyNicknameWithLegion, true);
  const nickNo = renderNicknameSample(vals.verifyNicknameNoLegion, false);

  const elWith = document.getElementById('preview-nick-with-legion');
  const elWithLen = document.getElementById('preview-nick-with-legion-len');
  if (elWith) elWith.textContent = nickWith;
  if (elWithLen) {
    elWithLen.textContent = `${nickWith.length} / 32`;
    elWithLen.style.color = nickWith.length >= 30 ? 'var(--accent-gold)' : '';
  }

  const elNo = document.getElementById('preview-nick-no-legion');
  const elNoLen = document.getElementById('preview-nick-no-legion-len');
  if (elNo) elNo.textContent = nickNo;
  if (elNoLen) elNoLen.textContent = `${nickNo.length} / 32`;

  // 2. Live Discord Embed Preview
  const mode = document.getElementById('uverify-preview-mode')?.value || 'main';
  const minCpNum = Number(vals.verifyMinCombatPower ?? 120000);
  const replaceVars = (txt) => String(txt || '')
    .replace(/\{server\}/gi, server)
    .replace(/\{targetServer\}/gi, vals.verifyTargetServer || 'Fregion')
    .replace(/\{faction\}/gi, vals.verifyTargetFaction || 'Elyos')
    .replace(/\{minCp\}/gi, minCpNum.toLocaleString('en-US'))
    .replace(/\{minCp_k\}/gi, formatKilo(minCpNum, 0))
    .replace(/\{user\}/gi, '@Kikuno')
    .replace(/\{case\}/gi, '0001')
    .replace(/\{code\}/gi, 'MAIEV-7391')
    .replace(/\{expiry\}/gi, `in ${vals.verifyThreadExpiryValue} ${vals.verifyThreadExpiryUnit}`)
    .replace(/\{channel\}/gi, 'user-verify')
    .replace(/\{ign\}/gi, SAMPLE_CHARACTER.ign)
    .replace(/\{legion\}/gi, SAMPLE_CHARACTER.legion)
    .replace(/\{class\}/gi, SAMPLE_CHARACTER.className)
    .replace(/\{level\}/gi, String(SAMPLE_CHARACTER.level))
    .replace(/\{cp\}/gi, mode === 'belowcp' ? '88,450' : SAMPLE_CHARACTER.cp.toLocaleString('en-US'))
    .replace(/\{nickname\}/gi, nickWith)
    .replace(/\{reason\}/gi, 'Your 1-time verification code `MAIEV-7391` was not found in the Style Shop post title.');

  const embedEl = document.getElementById('uverify-preview-embed');
  const titleEl = document.getElementById('uverify-preview-title');
  const descEl = document.getElementById('uverify-preview-desc');
  const footerEl = document.getElementById('uverify-preview-footer');
  const btnsEl = document.getElementById('uverify-preview-buttons');
  const videoWrap = document.getElementById('uverify-preview-video-wrap');

  let title = '';
  let content = '';
  let footer = '';
  let color = '#337FD5';

  if (mode === 'main') {
    title = replaceVars(vals.userVerifyTitle);
    content = replaceVars(vals.userVerifyContent);
    footer = replaceVars(vals.userVerifyFooter);
    color = '#337FD5';
  } else if (mode === 'thread') {
    title = replaceVars(vals.userVerifyThreadTitle);
    content = replaceVars(vals.userVerifyThreadContent);
    footer = `Code valid for ${vals.verifyThreadExpiryValue} ${vals.verifyThreadExpiryUnit} • Thread auto-closes on expiration`;
    color = '#00D2FF';
  } else if (mode === 'success') {
    title = replaceVars(vals.userVerifySuccessTitle);
    content = replaceVars(vals.userVerifySuccessContent);
    footer = 'Verification complete';
    color = '#2ECC71';
  } else if (mode === 'belowcp') {
    title = replaceVars(vals.userVerifyBelowCpTitle);
    content = replaceVars(vals.userVerifyBelowCpContent);
    footer = 'Click Sync Profile once you reach the required Combat Power';
    color = '#F59E0B';
  } else if (mode === 'fail') {
    title = replaceVars(vals.userVerifyFailTitle);
    content = replaceVars(vals.userVerifyFailContent);
    footer = 'Paste a corrected Style Shop link in your thread';
    color = '#EF4444';
  }

  if (embedEl) embedEl.style.borderLeftColor = color;
  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.innerHTML = formatDiscordMarkdown(content);
  if (footerEl) {
    footerEl.textContent = footer;
    footerEl.style.display = footer ? 'block' : 'none';
  }

  if (btnsEl) btnsEl.style.display = mode === 'main' ? 'flex' : 'none';
  if (videoWrap) videoWrap.classList.toggle('hidden', mode !== 'main' || !currentUploadedVideoPath);

  const btnV = document.getElementById('uverify-preview-btn-verify');
  const btnS = document.getElementById('uverify-preview-btn-sync');
  if (btnV) btnV.textContent = vals.userVerifyButtonLabel || 'Verify Character';
  if (btnS) btnS.textContent = vals.userVerifySyncButtonLabel || 'Sync Profile';
}

async function deployUserVerifyCard(forceNew) {
  const payload = { ...collectUserVerifyFormValues(), forceNew };
  if (!payload.userVerifyChannelId) {
    showToast('Please select a Target Verification Channel first.', 'error');
    return;
  }

  const btn = document.getElementById(forceNew ? 'btn-post-user-verify-channel' : 'btn-update-user-verify-channel');
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/post-user-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, channelId: payload.userVerifyChannelId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Deployment failed');

    syncCachedConfig({ userVerifyMessageId: data.messageId });
    const badge = document.getElementById('uverify-deploy-badge');
    if (badge && data.messageId) {
      badge.className = 'badge badge-success';
      badge.textContent = `Deployed (...${String(data.messageId).slice(-5)})`;
    }

    showToast(
      data.updatedExisting
        ? `Updated active Verification card in #${data.channelName}!`
        : `Posted new Verification card in #${data.channelName}!`,
      'success'
    );
  } catch (err) {
    showToast(`Error: ${err.message}`, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ============================================================================
// Verified Characters Registry Table
// ============================================================================
function renderVerifiedRegistryTable() {
  const tbody = document.getElementById('verified-registry-tbody');
  const countEl = document.getElementById('verified-registry-count');
  const q = (document.getElementById('verified-registry-search')?.value || '').trim().toLowerCase();
  if (!tbody) return;

  if (countEl) countEl.textContent = String(verifiedRegistryCache.length);

  const filtered = verifiedRegistryCache.filter(r => {
    if (!q) return true;
    return (r.ign || '').toLowerCase().includes(q)
      || (r.legion || '').toLowerCase().includes(q)
      || (r.className || '').toLowerCase().includes(q)
      || (r.discordTag || '').toLowerCase().includes(q)
      || (r.userId || '').includes(q);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">No matching verified characters found.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(r => {
    const statusBadge = r.status === 'below_cp'
      ? '<span class="badge badge-warning">Below CP</span>'
      : (r.method === 'override'
        ? '<span class="badge badge-accent">Override</span>'
        : '<span class="badge badge-success">Verified</span>');

    return `
      <tr>
        <td>
          <div style="font-weight: 700; color: #fff;">${escapeHtml(r.ign || 'Unknown')} <span class="text-muted" style="font-weight: 500; font-size: 0.76rem;">${escapeHtml(r.className || '')}</span></div>
          <div class="text-muted" style="font-size: 0.75rem;">@${escapeHtml(r.discordTag || r.userId)}</div>
        </td>
        <td>
          <div style="font-size: 0.82rem; color: #eef0f5;">${r.legion ? `[${escapeHtml(r.legion)}]` : '<span class="text-muted">No Legion</span>'}</div>
          <div style="font-size: 0.75rem; color: #5da3f0; font-family: var(--font-mono);">${Number(r.combatPower || 0).toLocaleString('en-US')} CP</div>
        </td>
        <td>${statusBadge}</td>
        <td style="text-align: right; white-space: nowrap;">
          <button type="button" class="btn btn-secondary btn-sm" data-resync-user="${escapeHtml(r.userId)}" title="Sync live Legion & CP from NCSoft">
            <i data-lucide="refresh-cw"></i>
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-unlink-user="${escapeHtml(r.userId)}" data-unlink-ign="${escapeHtml(r.ign)}" title="Unlink character">
            <i data-lucide="unlink"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  refreshIcons();
}

export async function fetchVerifiedRegistry() {
  try {
    const res = await fetch('/api/verified-characters', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    verifiedRegistryCache = Array.isArray(data.records) ? data.records : [];

    const lastEl = document.getElementById('verified-registry-last-sync');
    if (lastEl) {
      if (data.lastAutoSyncAt) {
        const dt = new Date(data.lastAutoSyncAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        lastEl.textContent = `Last 24h auto-sync: ${dt} (never demotes verified members).`;
      } else {
        lastEl.textContent = 'Auto-sync runs every 24 hours (never demotes verified members).';
      }
    }

    renderVerifiedRegistryTable();
  } catch (err) {
    console.warn('Error fetching verified characters registry:', err);
  }
}

export function setupUserVerifyTabListeners() {
  // Deploy buttons
  document.getElementById('btn-post-user-verify-channel')?.addEventListener('click', () => deployUserVerifyCard(true));
  document.getElementById('btn-update-user-verify-channel')?.addEventListener('click', () => deployUserVerifyCard(false));

  // Reset main + outcome defaults
  document.getElementById('btn-reset-user-verify-template')?.addEventListener('click', () => {
    if (!window.confirm('Reset Verification instructions & outcome embed texts back to default templates?')) return;
    renderUserVerifyEditor({
      ...collectUserVerifyFormValues(),
      userVerifyTitle: DEFAULT_USER_VERIFY_TEMPLATE.title,
      userVerifyContent: DEFAULT_USER_VERIFY_TEMPLATE.content,
      userVerifyFooter: DEFAULT_USER_VERIFY_TEMPLATE.footer,
      userVerifyButtonLabel: DEFAULT_USER_VERIFY_TEMPLATE.buttonLabel,
      userVerifySyncButtonLabel: DEFAULT_USER_VERIFY_TEMPLATE.syncButtonLabel,
      userVerifyThreadTitle: DEFAULT_USER_VERIFY_TEMPLATE.threadTitle,
      userVerifyThreadContent: DEFAULT_USER_VERIFY_TEMPLATE.threadContent,
      userVerifySuccessTitle: DEFAULT_USER_VERIFY_TEMPLATE.successTitle,
      userVerifySuccessContent: DEFAULT_USER_VERIFY_TEMPLATE.successContent,
      userVerifyBelowCpTitle: DEFAULT_USER_VERIFY_TEMPLATE.belowCpTitle,
      userVerifyBelowCpContent: DEFAULT_USER_VERIFY_TEMPLATE.belowCpContent,
      userVerifyFailTitle: DEFAULT_USER_VERIFY_TEMPLATE.failTitle,
      userVerifyFailContent: DEFAULT_USER_VERIFY_TEMPLATE.failContent
    });
    scheduleUserVerifyAutoSave();
    showToast('Reset verification embeds to default templates!', 'success');
  });

  // Nickname placeholder quick-insert chips
  document.getElementById('nick-placeholder-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('.nick-chip');
    if (!chip) return;
    const token = chip.getAttribute('data-token');
    const input = document.getElementById('verify-nick-with-legion');
    if (!input || !token) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    updateUserVerifyPreview();
    scheduleUserVerifyAutoSave();
  });

  // Outcome sub-tabs
  document.querySelectorAll('.uverify-subtab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-subtab');
      document.querySelectorAll('.uverify-subtab-btn').forEach(b => {
        const active = b.getAttribute('data-subtab') === target;
        b.classList.toggle('btn-primary', active);
        b.classList.toggle('btn-secondary', !active);
        b.classList.toggle('active', active);
      });
      document.querySelectorAll('.uverify-subtab-pane').forEach(p => {
        p.classList.toggle('hidden', p.getAttribute('data-subpane') !== target);
      });
      const previewSel = document.getElementById('uverify-preview-mode');
      if (previewSel && ['thread', 'success', 'belowcp', 'fail'].includes(target)) {
        previewSel.value = target;
        updateUserVerifyPreview();
      }
    });
  });

  document.getElementById('uverify-preview-mode')?.addEventListener('change', updateUserVerifyPreview);

  // Auto-save & live preview on all form inputs
  const trackedIds = [
    'select-user-verify-channel', 'select-user-verify-staff-channel', 'select-verify-newbie-role',
    'verify-target-region', 'verify-target-server', 'verify-target-faction',
    'verify-min-cp', 'verify-expiry-value', 'verify-expiry-unit', 'verify-switch-cooldown-hours',
    'check-verify-auto-class', 'check-verify-auto-resync',
    'verify-nick-with-legion', 'verify-nick-no-legion',
    'user-verify-button-label-input', 'user-verify-sync-label-input',
    'user-verify-title-input', 'user-verify-content-input', 'user-verify-footer-input',
    'user-verify-video-url-input',
    'user-verify-thread-title-input', 'user-verify-thread-content-input',
    'user-verify-success-title-input', 'user-verify-success-content-input',
    'user-verify-belowcp-title-input', 'user-verify-belowcp-content-input',
    'user-verify-fail-title-input', 'user-verify-fail-content-input'
  ];
  trackedIds.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
      updateUserVerifyPreview();
      scheduleUserVerifyAutoSave();
    });
    el.addEventListener('change', () => {
      updateUserVerifyPreview();
      scheduleUserVerifyAutoSave();
    });
  });

  // Tutorial Video Upload
  const fileInput = document.getElementById('user-verify-video-file');
  document.getElementById('btn-upload-verify-video')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById('user-verify-video-status');
    if (statusEl) statusEl.textContent = `Uploading ${file.name}...`;
    try {
      const res = await fetch('/api/upload-verify-video', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name)
        },
        body: file
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      videoExplicitlyCleared = false;
      currentUploadedVideoPath = data.videoPath;
      if (data.config) syncCachedConfig(data.config, true);
      updateVideoStatusUI(currentUploadedVideoPath);
      updateUserVerifyPreview();
      showToast(`Uploaded tutorial video: ${data.fileName}`, 'success');
    } catch (err) {
      showToast(`Upload failed: ${err.message}`, 'error');
      updateVideoStatusUI(currentUploadedVideoPath);
    } finally {
      fileInput.value = '';
    }
  });

  document.getElementById('btn-remove-verify-video')?.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/upload-verify-video', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      currentUploadedVideoPath = '';
      videoExplicitlyCleared = true;
      if (data.config) syncCachedConfig(data.config, true);
      updateVideoStatusUI('');
      updateUserVerifyPreview();
      showToast('Removed tutorial video.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Registry table listeners
  document.getElementById('verified-registry-search')?.addEventListener('input', renderVerifiedRegistryTable);

  document.getElementById('btn-sync-all-verified')?.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/verified-characters/sync-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');
      showToast(data.message || 'Started gentle background sync!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('verified-registry-tbody')?.addEventListener('click', async (e) => {
    const syncBtn = e.target.closest('[data-resync-user]');
    if (syncBtn) {
      const uid = syncBtn.getAttribute('data-resync-user');
      syncBtn.disabled = true;
      try {
        const res = await fetch(`/api/verified-characters/${encodeURIComponent(uid)}/sync`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Sync failed');
        showToast(`Synced ${data.record?.ign || 'member'} (${Number(data.record?.combatPower || 0).toLocaleString('en-US')} CP)!`, 'success');
        await fetchVerifiedRegistry();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        syncBtn.disabled = false;
      }
      return;
    }

    const unlinkBtn = e.target.closest('[data-unlink-user]');
    if (unlinkBtn) {
      const uid = unlinkBtn.getAttribute('data-unlink-user');
      const ign = unlinkBtn.getAttribute('data-unlink-ign');
      if (!window.confirm(`Unlink "${ign}" from this Discord account? They will need to verify again.`)) return;
      try {
        const res = await fetch(`/api/verified-characters/${encodeURIComponent(uid)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to unlink character');
        showToast(`Unlinked ${ign}.`, 'success');
        await fetchVerifiedRegistry();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });
}

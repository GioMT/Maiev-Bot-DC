/**
 * Maiev Bot Control Center — Modular ES Entry Point
 */
import { state, syncCachedConfig } from './state.js?v=7.6';
import { refreshIcons, showToast } from './utils.js?v=7.6';
import { saveAllConfiguration, flushPendingAutoSaveOnUnload } from './api.js?v=8.2';
import {
  setupTabs,
  renderHeaderTelemetry,
  renderRoleDropdowns,
  renderChannelDropdowns,
  setupServerNameEditing
} from './tabs/header-telemetry.js?v=8.2';
import { renderRulesEditor, setupRulesTabListeners } from './tabs/rules-tab.js?v=7.6';
import {
  renderVerifyEditor,
  renderWelcomeEditor,
  setupVerifyTabListeners
} from './tabs/verify-tab.js?v=7.6';
import {
  renderUserVerifyEditor,
  fetchVerifiedRegistry,
  setupUserVerifyTabListeners
} from './tabs/user-verify-tab.js?v=8.2';
import {
  renderWelcomeAnnouncementEditor,
  setupWelcomeTabListeners
} from './tabs/welcome-tab.js?v=7.6';
import {
  renderNationalityRolesManager,
  setupReactionRolesTabListeners,
  applyRemoteNationalitySync
} from './tabs/reaction-roles-tab.js?v=7.6';
import {
  renderDiagnostics,
  setupDiagnosticsTabListeners
} from './tabs/diagnostics-tab.js?v=8.0';
import {
  fetchMembers,
  setupRosterTabListeners
} from './tabs/roster-tab.js?v=8.0';
import {
  fetchModerationState,
  renderModerationDropdowns,
  setupModerationTabListeners
} from './tabs/moderation-tab.js?v=8.0';
import {
  fetchBossTimerState,
  setupBossTimerTabListeners
} from './tabs/boss-timer-tab.js?v=7.6';
import {
  fetchAlertsState,
  setupAlertsTabListeners
} from './tabs/alerts-tab.js?v=7.6';
import { setupAnnouncerTabListeners } from './tabs/announcer-tab.js?v=7.6';

export async function fetchServerState() {
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    if (res.status === 401) {
      window.location.replace('/login');
      return;
    }
    if (!res.ok) throw new Error('API request failed');
    const data = await res.json();
    state.serverState = data;

    if (data.config) {
      syncCachedConfig(data.config, true);
    }

    renderHeaderTelemetry(data);
    renderRoleDropdowns(data);
    renderChannelDropdowns(data);
    renderRulesEditor(data.config || {});
    renderVerifyEditor(data.config || {});
    renderUserVerifyEditor(data.config || {});
    renderWelcomeEditor(data.config || {});
    renderWelcomeAnnouncementEditor(data.config || {});
    renderNationalityRolesManager(data);
    renderDiagnostics(data);
    renderModerationDropdowns();
    state.initialLoadComplete = true;

    fetchMembers();
    fetchModerationState();
    fetchVerifiedRegistry();
    fetchBossTimerState();
    fetchAlertsState();
    refreshIcons();
  } catch (err) {
    console.error('Failed to load status:', err);
    showToast('Could not connect to bot API. Please check server logs.', 'error');
  }
}

function setupGlobalListeners() {
  setupServerNameEditing();

  const saveButtons = [
    document.getElementById('btn-global-save'),
    ...document.querySelectorAll('.btn-save-section')
  ].filter(Boolean);

  saveButtons.forEach(btn => {
    btn.addEventListener('click', saveAllConfiguration);
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    fetchServerState();
    showToast('Refreshed live data from Discord Gateway!', 'success');
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (_) {}
    window.location.replace('/login');
  });

  // Show Logout button whenever WebUI login protection is enabled
  fetch('/api/auth/me', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(info => {
      const logoutBtn = document.getElementById('btn-logout');
      if (logoutBtn && info?.authEnabled) {
        logoutBtn.classList.remove('hidden');
        if (info.username) logoutBtn.title = `Signed in as ${info.username} — Click to Logout`;
      }
    })
    .catch(() => {});

  window.addEventListener('beforeunload', flushPendingAutoSaveOnUnload);

  setupRulesTabListeners();
  setupVerifyTabListeners();
  setupUserVerifyTabListeners();
  setupWelcomeTabListeners();
  setupReactionRolesTabListeners();
  setupBossTimerTabListeners();
  setupAlertsTabListeners();
  setupAnnouncerTabListeners();
  setupRosterTabListeners();
  setupModerationTabListeners();
  setupDiagnosticsTabListeners(fetchServerState);
}

function setupRealtimeSync() {
  if (typeof EventSource !== 'undefined') {
    const eventSource = new EventSource('/api/events');
    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'config_updated' && data.config && !state.pendingConfigSave) {
          syncCachedConfig(data.config, true);
          applyRemoteNationalitySync(data.config);
        }
      } catch (_) { }
    };
  }

  setInterval(async () => {
    if (state.pendingConfigSave) return;
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      if (res.ok && !state.pendingConfigSave) {
        const data = await res.json();
        state.serverState = data;
        if (data.config) {
          syncCachedConfig(data.config, true);
          applyRemoteNationalitySync(data.config);
        }
      }
    } catch (_) { }
  }, 5000);
}

function bootstrap() {
  let initialCfg = {};
  try {
    const cached = localStorage.getItem('maiev_config_cache');
    if (cached) initialCfg = JSON.parse(cached);
  } catch (_) { }

  state.serverState = { config: initialCfg, guildReady: false };

  setupTabs();
  renderRulesEditor(initialCfg);
  renderVerifyEditor(initialCfg);
  renderUserVerifyEditor(initialCfg);
  renderWelcomeEditor(initialCfg);
  renderWelcomeAnnouncementEditor(initialCfg);
  fetchServerState();
  setupGlobalListeners();
  setupRealtimeSync();
  refreshIcons();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}


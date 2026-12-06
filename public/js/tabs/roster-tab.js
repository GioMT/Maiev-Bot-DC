import { state } from '../state.js?v=7.6';
import { refreshIcons, showToast } from '../utils.js?v=7.6';

let allMembers = [];
let botHighestRolePos = 999;
let selectedIds = new Set();
let currentPage = 1;
let pageSize = 50;
let sortKey = 'joined_desc';
let searchQuery = '';
let roleFilter = '';
let signalFilter = '';
let showingBans = false;
let activeMenuMemberId = null;
let activeModalSubmit = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatDurationOnServer(ts) {
  if (!ts) return '';
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d on server`;
  const months = Math.floor(days / 30);
  const remDays = days % 30;
  if (months < 12) return remDays > 0 ? `${months}mo ${remDays}d` : `${months}mo`;
  const years = Math.floor(months / 12);
  const remMonths = months % 12;
  return remMonths > 0 ? `${years}yr ${remMonths}mo` : `${years}yr`;
}

function formatRemaining(ts) {
  if (!ts) return '';
  const diffMs = Math.max(0, ts - Date.now());
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h left`;
  return `${Math.floor(hrs / 24)}d left`;
}

function getAssignableRoles() {
  const roles = state.serverState?.guild?.roles || [];
  return roles
    .filter(r => r.name !== '@everyone' && !r.managed && r.position < botHighestRolePos)
    .sort((a, b) => b.position - a.position);
}

function populateRosterRoleDropdowns() {
  const roles = (state.serverState?.guild?.roles || [])
    .filter(r => r.name !== '@everyone')
    .sort((a, b) => b.position - a.position);

  const filterSelect = document.getElementById('roster-role-filter');
  if (filterSelect) {
    const prev = filterSelect.value;
    filterSelect.innerHTML = '<option value="">All Roles</option><option value="__none__">No Roles</option>';
    roles.forEach(r => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `@${r.name}`;
      filterSelect.appendChild(opt);
    });
    filterSelect.value = prev;
  }

  const bulkSelect = document.getElementById('roster-bulk-role-select');
  if (bulkSelect) {
    const prev = bulkSelect.value;
    bulkSelect.innerHTML = '<option value="">Select Role...</option>';
    getAssignableRoles().forEach(r => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `@${r.name}`;
      bulkSelect.appendChild(opt);
    });
    bulkSelect.value = prev;
  }
}

export async function fetchMembers(forceRefresh = false) {
  const tbody = document.getElementById('members-table-body');
  const badge = document.getElementById('roster-total-badge');
  if (forceRefresh && badge) badge.textContent = 'Syncing...';

  try {
    const url = forceRefresh ? '/api/members?refresh=1' : '/api/members';
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load server members');
    const data = await res.json();

    if (Array.isArray(data)) {
      allMembers = data;
    } else {
      allMembers = Array.isArray(data.members) ? data.members : [];
      if (typeof data.botHighestRolePosition === 'number') {
        botHighestRolePos = data.botHighestRolePosition;
      }
    }

    state.cachedMembers = allMembers;
    populateRosterRoleDropdowns();
    renderRosterTable();
  } catch (err) {
    console.error('Error fetching members:', err);
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-muted">Could not load members: ${escapeHtml(err.message)}</td></tr>`;
    }
  }
}

function getFilteredSortedMembers() {
  const now = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  let list = allMembers.filter(m => {
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const hitName = (m.username || '').toLowerCase().includes(q)
        || (m.displayName || '').toLowerCase().includes(q)
        || (m.nickname || '').toLowerCase().includes(q)
        || (m.id || '').includes(q)
        || (m.roles || []).some(r => (r.name || '').toLowerCase().includes(q));
      if (!hitName) return false;
    }

    if (roleFilter === '__none__') {
      if ((m.roles || []).length > 0) return false;
    } else if (roleFilter) {
      if (!(m.roles || []).some(r => r.id === roleFilter)) return false;
    }

    if (signalFilter === 'muted') {
      if (!m.isTimedOut) return false;
    } else if (signalFilter === 'warned') {
      if (!m.warningCount || m.warningCount <= 0) return false;
    } else if (signalFilter === 'new') {
      if (!m.createdTimestamp || (now - m.createdTimestamp) > sevenDaysMs) return false;
    }

    return true;
  });

  list = [...list].sort((a, b) => {
    switch (sortKey) {
      case 'joined_asc': return (a.joinedTimestamp || 0) - (b.joinedTimestamp || 0);
      case 'created_desc': return (b.createdTimestamp || 0) - (a.createdTimestamp || 0);
      case 'created_asc': return (a.createdTimestamp || 0) - (b.createdTimestamp || 0);
      case 'name_asc': return (a.displayName || a.username || '').localeCompare(b.displayName || b.username || '');
      case 'warnings_desc': return (b.warningCount || 0) - (a.warningCount || 0);
      case 'joined_desc':
      default:
        return (b.joinedTimestamp || 0) - (a.joinedTimestamp || 0);
    }
  });

  return list;
}

function updateBulkBar() {
  const bar = document.getElementById('roster-bulk-bar');
  const countEl = document.getElementById('roster-bulk-count');
  if (!bar || !countEl) return;

  if (selectedIds.size > 0 && !showingBans) {
    bar.classList.remove('hidden');
    countEl.textContent = String(selectedIds.size);
  } else {
    bar.classList.add('hidden');
  }
}

export function renderRosterTable() {
  const tbody = document.getElementById('members-table-body');
  const badge = document.getElementById('roster-total-badge');
  const infoEl = document.getElementById('roster-pagination-info');
  const pageInd = document.getElementById('roster-page-indicator');
  const prevBtn = document.getElementById('btn-roster-prev');
  const nextBtn = document.getElementById('btn-roster-next');
  const selectAllCb = document.getElementById('roster-select-all');
  if (!tbody) return;

  const filtered = getFilteredSortedMembers();
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;

  if (badge) {
    badge.textContent = total === allMembers.length
      ? `${allMembers.length} Members`
      : `${total} / ${allMembers.length} Members`;
  }

  const startIdx = (currentPage - 1) * pageSize;
  const pageSlice = filtered.slice(startIdx, startIdx + pageSize);

  if (infoEl) {
    infoEl.textContent = total === 0
      ? 'Showing 0 members'
      : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, total)} of ${total} members`;
  }
  if (pageInd) pageInd.textContent = `Page ${currentPage} / ${totalPages}`;
  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

  if (selectAllCb) {
    selectAllCb.checked = pageSlice.length > 0 && pageSlice.every(m => selectedIds.has(m.id));
  }

  if (pageSlice.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted">No members match your current filter.</td></tr>';
    updateBulkBar();
    return;
  }

  const now = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  tbody.innerHTML = pageSlice.map(m => {
    const checked = selectedIds.has(m.id) ? 'checked' : '';
    const visibleRoles = (m.roles || []).slice(0, 3);
    const extraCount = Math.max(0, (m.roles || []).length - 3);

    const rolesHtml = visibleRoles.map(r => `
      <span class="discord-role-pill" title="@${escapeHtml(r.name)}">
        <span class="discord-role-dot" style="background: ${escapeHtml(r.color || '#99aab5')};"></span>
        <span>${escapeHtml(r.name)}</span>
        ${m.manageable && !r.managed && r.position < botHighestRolePos
          ? `<button type="button" class="role-pill-remove" data-remove-role="${escapeHtml(r.id)}" data-member-id="${escapeHtml(m.id)}" title="Remove @${escapeHtml(r.name)}">&times;</button>`
          : ''}
      </span>
    `).join('');

    const extraRolesHtml = extraCount > 0
      ? `<button type="button" class="discord-role-more" data-manage-roles="${escapeHtml(m.id)}" title="View / manage all roles">+${extraCount}</button>`
      : '';

    const addRoleBtn = m.manageable
      ? `<button type="button" class="discord-role-add-btn" data-manage-roles="${escapeHtml(m.id)}" title="Add or Remove Roles">+</button>`
      : '';

    // Signals column
    const signals = [];
    if (m.isOwner) {
      signals.push('<span class="signal-pill signal-owner" title="Server Owner">Owner</span>');
    }
    if (m.isTimedOut) {
      signals.push(`<span class="signal-pill signal-muted" title="Timed out (${escapeHtml(formatRemaining(m.communicationDisabledUntilTimestamp))})">Muted · ${escapeHtml(formatRemaining(m.communicationDisabledUntilTimestamp))}</span>`);
    }
    if (m.warningCount > 0) {
      signals.push(`<span class="signal-pill signal-warn" title="${m.warningCount} warning strike(s)">${m.warningCount} Warn${m.warningCount > 1 ? 's' : ''}</span>`);
    }
    if (m.createdTimestamp && (now - m.createdTimestamp) < sevenDaysMs) {
      signals.push('<span class="signal-pill signal-new" title="Discord account created less than 7 days ago">New Acct</span>');
    }

    return `
      <tr data-member-row="${escapeHtml(m.id)}">
        <td style="text-align: center;">
          <input type="checkbox" class="roster-row-cb" data-member-id="${escapeHtml(m.id)}" ${checked}>
        </td>
        <td>
          <div class="roster-member-cell">
            <img src="${escapeHtml(m.avatarUrl)}" alt="" class="roster-avatar" loading="lazy">
            <div class="roster-name-stack">
              <span class="roster-display-name" style="color: ${escapeHtml(m.highestRoleColor || '#eef0f5')};">${escapeHtml(m.displayName || m.username)}</span>
              <span class="roster-username">@${escapeHtml(m.username)}</span>
            </div>
          </div>
        </td>
        <td>
          <div class="roster-date-cell">
            <span class="roster-date-main">${escapeHtml(formatDate(m.joinedTimestamp))}</span>
            <span class="roster-date-sub">${escapeHtml(formatDurationOnServer(m.joinedTimestamp))}</span>
          </div>
        </td>
        <td>
          <div class="roster-date-cell">
            <span class="roster-date-main">${escapeHtml(formatDate(m.createdTimestamp))}</span>
          </div>
        </td>
        <td>
          <div class="roster-roles-cell">
            ${rolesHtml || '<span class="text-muted" style="font-size: 0.78rem;">No roles</span>'}
            ${extraRolesHtml}
            ${addRoleBtn}
          </div>
        </td>
        <td>
          <div class="roster-signals-cell">
            ${signals.length > 0 ? signals.join('') : '<span class="text-muted" style="font-size: 0.76rem;">—</span>'}
          </div>
        </td>
        <td style="text-align: right; white-space: nowrap;">
          <button type="button" class="roster-icon-btn" data-inspect-member="${escapeHtml(m.id)}" title="Inspect Member & History">
            <i data-lucide="user-cog"></i>
          </button>
          <button type="button" class="roster-icon-btn" data-open-menu="${escapeHtml(m.id)}" title="Moderation Actions (Mute, Kick, Ban, Roles)">
            <i data-lucide="more-vertical"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  updateBulkBar();
  refreshIcons();
}

// ============================================================================
// Floating 3-Dot Row Action Menu
// ============================================================================
function closeActionMenu() {
  const menu = document.getElementById('roster-action-menu');
  if (menu) menu.classList.add('hidden');
  activeMenuMemberId = null;
}

function openActionMenu(memberId, anchorBtn) {
  const member = allMembers.find(m => m.id === memberId);
  const menu = document.getElementById('roster-action-menu');
  if (!member || !menu) return;

  if (activeMenuMemberId === memberId && !menu.classList.contains('hidden')) {
    closeActionMenu();
    return;
  }
  activeMenuMemberId = memberId;

  menu.innerHTML = `
    <div class="roster-menu-header">${escapeHtml(member.displayName)}</div>
    <button type="button" class="roster-menu-item" data-menu-action="roles" ${!member.manageable ? 'disabled title="Higher than Maiev role hierarchy"' : ''}>
      <i data-lucide="tags"></i> Manage Roles
    </button>
    <button type="button" class="roster-menu-item" data-menu-action="nickname" ${!member.manageable ? 'disabled title="Higher than Maiev role hierarchy"' : ''}>
      <i data-lucide="pencil"></i> Change Nickname
    </button>
    <button type="button" class="roster-menu-item" data-menu-action="warn">
      <i data-lucide="alert-triangle"></i> Send Warning
    </button>
    <button type="button" class="roster-menu-item" data-menu-action="timeout" ${!member.moderatable ? 'disabled title="Higher than Maiev role hierarchy"' : ''}>
      <i data-lucide="clock"></i> ${member.isTimedOut ? 'Manage / Remove Mute' : 'Mute / Timeout'}
    </button>
    <div class="roster-menu-divider"></div>
    <button type="button" class="roster-menu-item danger" data-menu-action="kick" ${!member.kickable ? 'disabled title="Higher than Maiev role hierarchy"' : ''}>
      <i data-lucide="user-x"></i> Kick ${escapeHtml(member.username)}
    </button>
    <button type="button" class="roster-menu-item danger" data-menu-action="ban" ${!member.bannable ? 'disabled title="Higher than Maiev role hierarchy"' : ''}>
      <i data-lucide="ban"></i> Ban ${escapeHtml(member.username)}
    </button>
    <div class="roster-menu-divider"></div>
    <button type="button" class="roster-menu-item" data-menu-action="copy-id">
      <i data-lucide="copy"></i> Copy User ID
    </button>
  `;

  menu.classList.remove('hidden');
  refreshIcons();

  const rect = anchorBtn.getBoundingClientRect();
  const menuW = 215;
  const menuH = menu.offsetHeight || 280;
  let left = rect.right - menuW;
  let top = rect.bottom + 6;
  if (left < 12) left = 12;
  if (top + menuH > window.innerHeight - 12) {
    top = Math.max(12, rect.top - menuH - 6);
  }
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

// ============================================================================
// Reusable Roster Moderation Modal
// ============================================================================
function closeRosterModal() {
  document.getElementById('modal-roster-action')?.classList.add('hidden');
  activeModalSubmit = null;
}

function openRosterModal({ title, bodyHtml, submitLabel = 'Confirm', submitClass = 'btn-primary', hideSubmit = false, onSubmit = null }) {
  const modal = document.getElementById('modal-roster-action');
  const titleEl = document.getElementById('roster-modal-title');
  const bodyEl = document.getElementById('roster-modal-body');
  const submitBtn = document.getElementById('roster-modal-submit');
  if (!modal || !titleEl || !bodyEl || !submitBtn) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  submitBtn.textContent = submitLabel;
  submitBtn.className = `btn ${submitClass}`;
  submitBtn.classList.toggle('hidden', hideSubmit);
  activeModalSubmit = onSubmit;

  modal.classList.remove('hidden');
  refreshIcons();
}

function updateCachedMember(updated) {
  if (!updated || !updated.id) return;
  const idx = allMembers.findIndex(m => m.id === updated.id);
  if (idx >= 0) {
    allMembers[idx] = updated;
    state.cachedMembers = allMembers;
    renderRosterTable();
  }
}

async function quickRemoveRole(memberId, roleId) {
  try {
    const res = await fetch(`/api/moderation/members/${encodeURIComponent(memberId)}/roles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove', roleId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove role');
    updateCachedMember(data.member);
    showToast('Role removed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openManageRolesModal(member) {
  const assignable = getAssignableRoles();
  const memberRoleIds = new Set((member.roles || []).map(r => r.id));

  const bodyHtml = `
    <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 12px;">
      Toggle roles for <strong style="color: #fff;">${escapeHtml(member.displayName)}</strong> (@${escapeHtml(member.username)}). Changes apply immediately in Discord.
    </p>
    <div class="roster-modal-roles-list">
      ${assignable.length === 0 ? '<p class="text-muted">No assignable roles below Maiev’s highest role.</p>' : assignable.map(r => `
        <label class="roster-modal-role-item">
          <input type="checkbox" class="modal-role-toggle" data-role-id="${escapeHtml(r.id)}" ${memberRoleIds.has(r.id) ? 'checked' : ''}>
          <span class="discord-role-dot" style="background: ${escapeHtml(r.color && r.color !== '#000000' ? r.color : '#99aab5')};"></span>
          <span>@${escapeHtml(r.name)}</span>
        </label>
      `).join('')}
    </div>
  `;

  openRosterModal({
    title: `Manage Roles — ${member.displayName}`,
    bodyHtml,
    hideSubmit: true
  });

  document.querySelectorAll('.modal-role-toggle').forEach(cb => {
    cb.addEventListener('change', async (e) => {
      const roleId = e.target.getAttribute('data-role-id');
      const action = e.target.checked ? 'add' : 'remove';
      e.target.disabled = true;
      try {
        const res = await fetch(`/api/moderation/members/${encodeURIComponent(member.id)}/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, roleId })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to update role');
        updateCachedMember(data.member);
        showToast(action === 'add' ? 'Role added!' : 'Role removed!', 'success');
      } catch (err) {
        e.target.checked = !e.target.checked;
        showToast(err.message, 'error');
      } finally {
        e.target.disabled = false;
      }
    });
  });
}

function openTimeoutModal(member) {
  const bodyHtml = `
    <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 12px;">
      Timeout (mute) <strong style="color: #fff;">${escapeHtml(member.displayName)}</strong> in Discord. They will not be able to send messages, react, or join voice.
    </p>
    <div class="form-group">
      <label class="form-label">Duration</label>
      <select id="modal-timeout-duration" class="form-select">
        ${member.isTimedOut ? '<option value="0">Remove Active Timeout (Unmute)</option>' : ''}
        <option value="5">5 Minutes</option>
        <option value="10" ${!member.isTimedOut ? 'selected' : ''}>10 Minutes</option>
        <option value="60">1 Hour</option>
        <option value="360">6 Hours</option>
        <option value="1440">1 Day</option>
        <option value="10080">7 Days</option>
      </select>
    </div>
    <div class="form-group">
      <label class="form-label">Reason (Optional)</label>
      <input type="text" id="modal-timeout-reason" class="form-input" placeholder="e.g. Repeated trash talk after warning">
    </div>
  `;

  openRosterModal({
    title: `Mute / Timeout — ${member.displayName}`,
    bodyHtml,
    submitLabel: 'Apply Timeout',
    submitClass: 'btn-warning',
    onSubmit: async () => {
      const durationMinutes = Number(document.getElementById('modal-timeout-duration')?.value || 0);
      const reason = document.getElementById('modal-timeout-reason')?.value || '';
      const res = await fetch(`/api/moderation/members/${encodeURIComponent(member.id)}/timeout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationMinutes, reason })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Timeout failed');
      updateCachedMember(data.member);
      showToast(durationMinutes > 0 ? `Muted ${member.displayName} for ${durationMinutes}m.` : `Removed mute for ${member.displayName}.`, 'success');
      closeRosterModal();
    }
  });
}

function openNicknameModal(member) {
  const bodyHtml = `
    <div class="form-group">
      <label class="form-label">New Server Nickname <span class="text-muted">(leave blank to reset)</span></label>
      <input type="text" id="modal-nickname-input" class="form-input" maxlength="32" value="${escapeHtml(member.nickname || '')}" placeholder="${escapeHtml(member.username)}">
    </div>
  `;
  openRosterModal({
    title: `Change Nickname — ${member.displayName}`,
    bodyHtml,
    submitLabel: 'Save Nickname',
    onSubmit: async () => {
      const nickname = document.getElementById('modal-nickname-input')?.value || '';
      const res = await fetch(`/api/moderation/members/${encodeURIComponent(member.id)}/nickname`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update nickname');
      updateCachedMember(data.member);
      showToast('Nickname updated!', 'success');
      closeRosterModal();
    }
  });
}

function openKickModal(member) {
  const bodyHtml = `
    <p style="font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 14px;">
      Are you sure you want to kick <strong style="color: #fff;">${escapeHtml(member.displayName)}</strong> (@${escapeHtml(member.username)}) from the server?
    </p>
    <div class="form-group">
      <label class="form-label">Reason (Optional)</label>
      <input type="text" id="modal-kick-reason" class="form-input" placeholder="e.g. Violated community rules">
    </div>
  `;
  openRosterModal({
    title: `Kick Member — ${member.displayName}`,
    bodyHtml,
    submitLabel: 'Kick Member',
    submitClass: 'btn-danger',
    onSubmit: async () => {
      const reason = document.getElementById('modal-kick-reason')?.value || '';
      const res = await fetch(`/api/moderation/members/${encodeURIComponent(member.id)}/kick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Kick failed');
      allMembers = allMembers.filter(m => m.id !== member.id);
      selectedIds.delete(member.id);
      renderRosterTable();
      showToast(`Kicked ${member.displayName}.`, 'success');
      closeRosterModal();
    }
  });
}

function openBanModal(member) {
  const bodyHtml = `
    <p style="font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 14px;">
      Ban <strong style="color: #fff;">${escapeHtml(member.displayName)}</strong> (@${escapeHtml(member.username)}) from the server. You can unban them later in <strong>Banned Users</strong>.
    </p>
    <div class="form-group">
      <label class="form-label">Ban Reason</label>
      <input type="text" id="modal-ban-reason" class="form-input" placeholder="e.g. Hate speech / scamming">
    </div>
    <div class="form-group">
      <label class="form-label">Delete Recent Messages</label>
      <select id="modal-ban-purge" class="form-select">
        <option value="0">Don't delete any messages</option>
        <option value="3600">Previous 1 Hour</option>
        <option value="86400">Previous 24 Hours</option>
        <option value="604800">Previous 7 Days</option>
      </select>
    </div>
  `;
  openRosterModal({
    title: `Ban Member — ${member.displayName}`,
    bodyHtml,
    submitLabel: 'Ban Member',
    submitClass: 'btn-danger',
    onSubmit: async () => {
      const reason = document.getElementById('modal-ban-reason')?.value || '';
      const deleteMessageSeconds = Number(document.getElementById('modal-ban-purge')?.value || 0);
      const res = await fetch(`/api/moderation/members/${encodeURIComponent(member.id)}/ban`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, deleteMessageSeconds })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ban failed');
      allMembers = allMembers.filter(m => m.id !== member.id);
      selectedIds.delete(member.id);
      renderRosterTable();
      showToast(`Banned ${member.displayName}.`, 'success');
      closeRosterModal();
    }
  });
}

async function openSendWarningModal(member) {
  let templates = [];
  try {
    const cfgRes = await fetch('/api/moderation/config', { cache: 'no-store' });
    const cfg = await cfgRes.json();
    templates = cfg.templates || [];
  } catch (_) {}

  const channels = state.serverState?.guild?.channels || [];
  const bodyHtml = `
    <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 12px;">
      Send a Maiev warning embed to <strong style="color: #fff;">${escapeHtml(member.displayName)}</strong>.
    </p>
    <div class="form-group">
      <label class="form-label">Warning Template</label>
      <select id="modal-warn-template" class="form-select">
        ${templates.map(t => `<option value="${escapeHtml(t.key)}">${escapeHtml(t.title)} (!${escapeHtml(t.key)})</option>`).join('')}
      </select>
    </div>
    <div class="form-group">
      <label class="form-label">Deliver In Channel <span class="text-muted">(leave blank to send via DM only)</span></label>
      <select id="modal-warn-channel" class="form-select">
        <option value="">-- Direct Message (DM) Only --</option>
        ${channels.map(c => `<option value="${escapeHtml(c.id)}">#${escapeHtml(c.name)}</option>`).join('')}
      </select>
    </div>
    <div class="form-group">
      <label class="form-label">Moderator Note (Optional)</label>
      <input type="text" id="modal-warn-note" class="form-input" placeholder="Extra context for the user...">
    </div>
  `;

  openRosterModal({
    title: `Send Warning — ${member.displayName}`,
    bodyHtml,
    submitLabel: 'Send Warning',
    submitClass: 'btn-warning',
    onSubmit: async () => {
      const templateKey = document.getElementById('modal-warn-template')?.value;
      const channelId = document.getElementById('modal-warn-channel')?.value || '';
      const customNote = document.getElementById('modal-warn-note')?.value || '';
      const res = await fetch(`/api/moderation/members/${encodeURIComponent(member.id)}/warn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateKey, channelId, sendDm: !channelId, customNote })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send warning');
      member.warningCount = data.warningCount;
      renderRosterTable();
      showToast(`Warning sent to ${member.displayName}!`, 'success');
      closeRosterModal();
    }
  });
}

async function openInspectModal(member) {
  let logs = [];
  try {
    const res = await fetch(`/api/moderation/logs?userId=${encodeURIComponent(member.id)}&limit=20`, { cache: 'no-store' });
    const data = await res.json();
    logs = data.logs || [];
  } catch (_) {}

  const bodyHtml = `
    <div style="display: flex; align-items: center; gap: 14px; margin-bottom: 16px;">
      <img src="${escapeHtml(member.avatarUrl)}" alt="" style="width: 52px; height: 52px; border-radius: 50%; border: 2px solid var(--border-subtle);">
      <div>
        <div style="font-size: 1.05rem; font-weight: 700; color: ${escapeHtml(member.highestRoleColor || '#fff')};">${escapeHtml(member.displayName)}</div>
        <div style="font-size: 0.82rem; color: var(--text-secondary);">@${escapeHtml(member.username)} • ID: <code>${escapeHtml(member.id)}</code></div>
      </div>
    </div>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px;">
      <div class="inspect-stat-box">
        <span class="inspect-stat-label">Member Since</span>
        <strong>${escapeHtml(formatDate(member.joinedTimestamp))}</strong>
        <span style="font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(formatDurationOnServer(member.joinedTimestamp))}</span>
      </div>
      <div class="inspect-stat-box">
        <span class="inspect-stat-label">Joined Discord</span>
        <strong>${escapeHtml(formatDate(member.createdTimestamp))}</strong>
        <span style="font-size: 0.75rem; color: var(--text-muted);">Warnings: ${member.warningCount || 0}</span>
      </div>
    </div>
    <div style="margin-bottom: 12px;">
      <div class="inspect-stat-label" style="margin-bottom: 6px;">Moderation History (${logs.length})</div>
      <div style="max-height: 200px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px;">
        ${logs.length === 0
          ? '<p class="text-muted" style="font-size: 0.82rem;">Clean record — no moderation actions logged.</p>'
          : logs.map(l => `
            <div class="mod-log-item">
              <div style="display: flex; justify-content: space-between; font-size: 0.78rem;">
                <strong style="text-transform: uppercase; color: var(--accent-gold);">${escapeHtml(l.action)} ${l.templateKey ? `(${escapeHtml(l.templateKey)})` : ''}</strong>
                <span class="text-muted">${escapeHtml(formatDate(l.timestamp))}</span>
              </div>
              <div style="font-size: 0.82rem; color: var(--text-primary); margin-top: 2px;">${escapeHtml(l.reason || '—')}</div>
              <div style="font-size: 0.74rem; color: var(--text-muted);">By ${escapeHtml(l.moderatorTag)}</div>
            </div>
          `).join('')}
      </div>
    </div>
  `;

  openRosterModal({
    title: `Member Details — ${member.displayName}`,
    bodyHtml,
    hideSubmit: true
  });
}

// ============================================================================
// Banned Users View
// ============================================================================
async function fetchAndRenderBans() {
  const tbody = document.getElementById('bans-table-body');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">Fetching ban list from Discord...</td></tr>';

  try {
    const res = await fetch('/api/moderation/bans', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load bans');

    const bans = data.bans || [];
    if (bans.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">No banned users in this server.</td></tr>';
      return;
    }

    tbody.innerHTML = bans.map(b => `
      <tr>
        <td>
          <div class="roster-member-cell">
            <img src="${escapeHtml(b.avatarUrl)}" alt="" class="roster-avatar">
            <div class="roster-name-stack">
              <span class="roster-display-name">${escapeHtml(b.tag)}</span>
            </div>
          </div>
        </td>
        <td><code>${escapeHtml(b.id)}</code></td>
        <td>${escapeHtml(b.reason)}</td>
        <td style="text-align: right;">
          <button type="button" class="btn btn-secondary btn-sm" data-unban-id="${escapeHtml(b.id)}" data-unban-tag="${escapeHtml(b.tag)}">
            Unban
          </button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4 text-muted">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function runBulkAction(action) {
  const userIds = Array.from(selectedIds);
  if (userIds.length === 0) return;

  const roleId = document.getElementById('roster-bulk-role-select')?.value || '';
  if ((action === 'add_role' || action === 'remove_role') && !roleId) {
    showToast('Select a role from the bulk dropdown first.', 'error');
    return;
  }
  if (action === 'kick' && !window.confirm(`Kick ${userIds.length} selected member(s) from the server?`)) {
    return;
  }

  try {
    const res = await fetch('/api/moderation/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, userIds, roleId, durationMinutes: 10 })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Bulk action failed');
    showToast(`Bulk action complete: ${data.succeeded} succeeded, ${data.failed} failed.`, data.failed > 0 ? 'error' : 'success');
    selectedIds.clear();
    await fetchMembers(true);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export function setupRosterTabListeners() {
  document.getElementById('btn-refresh-roster')?.addEventListener('click', () => {
    if (showingBans) {
      fetchAndRenderBans();
    } else {
      fetchMembers(true);
    }
    showToast('Syncing full server roster from Discord...', 'success');
  });

  document.getElementById('member-search-input')?.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    currentPage = 1;
    renderRosterTable();
  });

  document.getElementById('roster-sort-select')?.addEventListener('change', (e) => {
    sortKey = e.target.value;
    currentPage = 1;
    renderRosterTable();
  });

  document.getElementById('roster-role-filter')?.addEventListener('change', (e) => {
    roleFilter = e.target.value;
    currentPage = 1;
    renderRosterTable();
  });

  document.getElementById('roster-signal-filter')?.addEventListener('change', (e) => {
    signalFilter = e.target.value;
    currentPage = 1;
    renderRosterTable();
  });

  document.getElementById('roster-page-size')?.addEventListener('change', (e) => {
    pageSize = Number(e.target.value) || 50;
    currentPage = 1;
    renderRosterTable();
  });

  document.getElementById('btn-roster-prev')?.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      renderRosterTable();
    }
  });

  document.getElementById('btn-roster-next')?.addEventListener('click', () => {
    currentPage++;
    renderRosterTable();
  });

  // Sortable table headers
  document.querySelectorAll('.sortable-th').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.getAttribute('data-sort-col');
      if (col === 'joined') {
        sortKey = sortKey === 'joined_desc' ? 'joined_asc' : 'joined_desc';
      } else if (col === 'created') {
        sortKey = sortKey === 'created_desc' ? 'created_asc' : 'created_desc';
      }
      const sortSel = document.getElementById('roster-sort-select');
      if (sortSel) sortSel.value = sortKey;
      renderRosterTable();
    });
  });

  // Select all on page
  document.getElementById('roster-select-all')?.addEventListener('change', (e) => {
    const checked = e.target.checked;
    document.querySelectorAll('.roster-row-cb').forEach(cb => {
      const id = cb.getAttribute('data-member-id');
      cb.checked = checked;
      if (checked) selectedIds.add(id);
      else selectedIds.delete(id);
    });
    updateBulkBar();
  });

  // Bulk buttons
  document.getElementById('btn-bulk-add-role')?.addEventListener('click', () => runBulkAction('add_role'));
  document.getElementById('btn-bulk-remove-role')?.addEventListener('click', () => runBulkAction('remove_role'));
  document.getElementById('btn-bulk-timeout')?.addEventListener('click', () => runBulkAction('timeout'));
  document.getElementById('btn-bulk-kick')?.addEventListener('click', () => runBulkAction('kick'));
  document.getElementById('btn-bulk-clear')?.addEventListener('click', () => {
    selectedIds.clear();
    renderRosterTable();
  });

  // Toggle Banned Users view
  document.getElementById('btn-toggle-bans-view')?.addEventListener('click', () => {
    showingBans = !showingBans;
    const membersView = document.getElementById('roster-members-view');
    const bansView = document.getElementById('roster-bans-view');
    const heading = document.getElementById('roster-heading-title');
    const btn = document.getElementById('btn-toggle-bans-view');
    if (membersView) membersView.classList.toggle('hidden', showingBans);
    if (bansView) bansView.classList.toggle('hidden', !showingBans);
    if (heading) heading.textContent = showingBans ? 'Banned Users' : 'Recent Members';
    if (btn) btn.innerHTML = showingBans
      ? '<i data-lucide="users"></i> Back to Members'
      : '<i data-lucide="ban"></i> Banned Users';
    updateBulkBar();
    refreshIcons();
    if (showingBans) fetchAndRenderBans();
  });

  // Table delegated events
  document.getElementById('members-table-body')?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-role]');
    if (removeBtn) {
      quickRemoveRole(removeBtn.getAttribute('data-member-id'), removeBtn.getAttribute('data-remove-role'));
      return;
    }

    const manageRolesBtn = e.target.closest('[data-manage-roles]');
    if (manageRolesBtn) {
      const m = allMembers.find(x => x.id === manageRolesBtn.getAttribute('data-manage-roles'));
      if (m) openManageRolesModal(m);
      return;
    }

    const inspectBtn = e.target.closest('[data-inspect-member]');
    if (inspectBtn) {
      const m = allMembers.find(x => x.id === inspectBtn.getAttribute('data-inspect-member'));
      if (m) openInspectModal(m);
      return;
    }

    const menuBtn = e.target.closest('[data-open-menu]');
    if (menuBtn) {
      e.stopPropagation();
      openActionMenu(menuBtn.getAttribute('data-open-menu'), menuBtn);
      return;
    }
  });

  document.getElementById('members-table-body')?.addEventListener('change', (e) => {
    if (e.target.classList.contains('roster-row-cb')) {
      const id = e.target.getAttribute('data-member-id');
      if (e.target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      updateBulkBar();
    }
  });

  // Unban click
  document.getElementById('bans-table-body')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-unban-id]');
    if (!btn) return;
    const uid = btn.getAttribute('data-unban-id');
    const tag = btn.getAttribute('data-unban-tag');
    if (!window.confirm(`Unban ${tag}?`)) return;
    try {
      const res = await fetch(`/api/moderation/bans/${encodeURIComponent(uid)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unban failed');
      showToast(`Unbanned ${tag}!`, 'success');
      fetchAndRenderBans();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Floating Action Menu clicks
  document.getElementById('roster-action-menu')?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-menu-action]');
    if (!item || item.disabled) return;
    const action = item.getAttribute('data-menu-action');
    const member = allMembers.find(m => m.id === activeMenuMemberId);
    closeActionMenu();
    if (!member) return;

    if (action === 'roles') openManageRolesModal(member);
    else if (action === 'nickname') openNicknameModal(member);
    else if (action === 'warn') openSendWarningModal(member);
    else if (action === 'timeout') openTimeoutModal(member);
    else if (action === 'kick') openKickModal(member);
    else if (action === 'ban') openBanModal(member);
    else if (action === 'copy-id') {
      navigator.clipboard?.writeText(member.id);
      showToast(`Copied ID: ${member.id}`, 'success');
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#roster-action-menu') && !e.target.closest('[data-open-menu]')) {
      closeActionMenu();
    }
  });

  // Modal controls
  document.getElementById('roster-modal-close')?.addEventListener('click', closeRosterModal);
  document.getElementById('roster-modal-cancel')?.addEventListener('click', closeRosterModal);
  document.getElementById('roster-modal-submit')?.addEventListener('click', async () => {
    if (!activeModalSubmit) return;
    const btn = document.getElementById('roster-modal-submit');
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Working...';
    try {
      await activeModalSubmit();
    } catch (err) {
      showToast(err.message || 'Action failed', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });
}

import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../../core/storage/config-store.js';
import { JsonStore } from '../../core/storage/json-store.js';

const DATA_DIR = path.join(ROOT_DIR, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const VERIFIED_FILE = path.join(DATA_DIR, 'verified-characters.json');

const store = new JsonStore(VERIFIED_FILE, {
  members: {},
  lastAutoSyncAt: null
});

export const verifiedCharactersStore = {
  getAllMap() {
    return store.get().members || {};
  },

  getAllList() {
    const map = this.getAllMap();
    return Object.values(map).sort((a, b) => (b.verifiedAt || 0) - (a.verifiedAt || 0));
  },

  getByUserId(userId) {
    if (!userId) return null;
    const map = this.getAllMap();
    return map[String(userId)] || null;
  },

  /**
   * Enforces 1 Character = 1 Discord Account.
   * Returns an existing record belonging to a DIFFERENT Discord user, if any.
   */
  findOwnerByCharacterId(characterId, excludeUserId = '') {
    if (!characterId) return null;
    const target = String(characterId).trim();
    const exclude = String(excludeUserId || '');
    for (const rec of Object.values(this.getAllMap())) {
      if (!rec || rec.userId === exclude) continue;
      if (rec.characterId && String(rec.characterId).trim() === target) {
        return rec;
      }
    }
    return null;
  },

  findOwnerByIgn(ign, serverName = '', excludeUserId = '') {
    if (!ign) return null;
    const targetIgn = String(ign).trim().toLowerCase();
    const targetSrv = String(serverName || '').trim().toLowerCase();
    const exclude = String(excludeUserId || '');
    for (const rec of Object.values(this.getAllMap())) {
      if (!rec || rec.userId === exclude) continue;
      if (String(rec.ign || '').trim().toLowerCase() !== targetIgn) continue;
      if (targetSrv && rec.serverName && String(rec.serverName).trim().toLowerCase() !== targetSrv) continue;
      return rec;
    }
    return null;
  },

  upsert(userId, partial) {
    const uid = String(userId);
    const current = store.get();
    const members = { ...(current.members || {}) };
    const existing = members[uid] || {};

    members[uid] = {
      userId: uid,
      discordTag: existing.discordTag || '',
      characterId: existing.characterId || '',
      serverId: existing.serverId || '',
      region: existing.region || 'as',
      ign: existing.ign || '',
      serverName: existing.serverName || '',
      raceName: existing.raceName || '',
      className: existing.className || '',
      level: existing.level || 0,
      combatPower: existing.combatPower || 0,
      legion: existing.legion || '',
      status: existing.status || 'verified', // 'verified' | 'below_cp'
      method: existing.method || 'auto',     // 'auto' | 'override'
      overriddenBy: existing.overriddenBy || '',
      verifiedAt: existing.verifiedAt || Date.now(),
      lastSyncedAt: Date.now(),
      lastSwitchedAt: existing.lastSwitchedAt || null,
      ...partial
    };

    store.update({ members });
    return members[uid];
  },

  remove(userId) {
    const uid = String(userId || '');
    const current = store.get();
    const members = { ...(current.members || {}) };
    if (!members[uid]) return false;
    const removed = members[uid];
    delete members[uid];
    store.update({ members });
    return removed;
  },

  getLastAutoSyncAt() {
    return store.get().lastAutoSyncAt || null;
  },

  setLastAutoSyncAt(ts = Date.now()) {
    store.update({ lastAutoSyncAt: ts });
  }
};

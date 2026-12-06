import fs from 'node:fs';
import path from 'node:path';
import { JsonStore } from '../../core/storage/json-store.js';

const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DEFAULT_WARNING_TEMPLATES = [
  {
    key: 'en-warning',
    title: 'English Only Reminder',
    message: "Let's strictly communicate in English to include everyone in the conversation.",
    color: '#F59E0B',
    footer: 'Maiev Moderation • Please keep chat accessible to all members',
    countAsStrike: false
  },
  {
    key: 'hate-speech',
    title: 'Hate Speech Warning',
    message: 'Hate speech, slurs, harassment, or discrimination of any kind is strictly prohibited in this server. Continued violations will result in a mute or ban.',
    color: '#EF4444',
    footer: 'Maiev Moderation • Zero tolerance for harassment & hate speech',
    countAsStrike: true
  },
  {
    key: 'trashtalk',
    title: 'Toxicity & Trash Talk Warning',
    message: 'Please keep discussions civil and respectful. Excessive trash talk, personal attacks, or toxic behavior will not be tolerated.',
    color: '#F97316',
    footer: 'Maiev Moderation • Respect fellow community members',
    countAsStrike: true
  },
  {
    key: 'spam',
    title: 'Spam & Off-Topic Warning',
    message: 'Please avoid spamming or flooding channels and keep messages relevant to the channel topic.',
    color: '#3B82F6',
    footer: 'Maiev Moderation • Keep channels clean and organized',
    countAsStrike: true
  }
];

export const DEFAULT_MODERATION_CONFIG = {
  prefix: '!',
  moderatorRoleIds: [],
  modLogChannelId: '',
  autoDeleteTrigger: true,
  mentionOffender: true,
  templates: DEFAULT_WARNING_TEMPLATES
};

const DEFAULT_MODERATION_LOGS = {
  logs: []
};

export function normalizeTemplateKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^[/!?.]+/, '')
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
}

export function normalizeHexColor(raw, fallback = '#F59E0B') {
  const cleaned = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toUpperCase()}`;
  return fallback;
}

class ModerationStore {
  constructor() {
    this.configStore = new JsonStore(
      path.join(DATA_DIR, 'moderation-config.json'),
      DEFAULT_MODERATION_CONFIG
    );
    this.logsStore = new JsonStore(
      path.join(DATA_DIR, 'moderation-logs.json'),
      DEFAULT_MODERATION_LOGS
    );
  }

  getConfig() {
    const cfg = this.configStore.get();
    return {
      prefix: (typeof cfg.prefix === 'string' && cfg.prefix.trim()) ? cfg.prefix.trim().slice(0, 3) : '!',
      moderatorRoleIds: Array.isArray(cfg.moderatorRoleIds) ? cfg.moderatorRoleIds.filter(Boolean) : [],
      modLogChannelId: typeof cfg.modLogChannelId === 'string' ? cfg.modLogChannelId : '',
      autoDeleteTrigger: cfg.autoDeleteTrigger !== false,
      mentionOffender: cfg.mentionOffender !== false,
      templates: Array.isArray(cfg.templates) && cfg.templates.length > 0
        ? cfg.templates
        : structuredClone(DEFAULT_WARNING_TEMPLATES)
    };
  }

  saveConfig(partial = {}) {
    const current = this.getConfig();
    const next = {
      prefix: partial.prefix !== undefined
        ? ((String(partial.prefix).trim() || '!').slice(0, 3))
        : current.prefix,
      moderatorRoleIds: Array.isArray(partial.moderatorRoleIds)
        ? [...new Set(partial.moderatorRoleIds.map(String).filter(Boolean))]
        : current.moderatorRoleIds,
      modLogChannelId: partial.modLogChannelId !== undefined
        ? String(partial.modLogChannelId || '').trim()
        : current.modLogChannelId,
      autoDeleteTrigger: partial.autoDeleteTrigger !== undefined
        ? Boolean(partial.autoDeleteTrigger)
        : current.autoDeleteTrigger,
      mentionOffender: partial.mentionOffender !== undefined
        ? Boolean(partial.mentionOffender)
        : current.mentionOffender,
      templates: Array.isArray(partial.templates)
        ? partial.templates.map(t => ({
            key: normalizeTemplateKey(t.key),
            title: String(t.title || 'Moderation Warning').trim().slice(0, 120),
            message: String(t.message || '').trim().slice(0, 2000),
            color: normalizeHexColor(t.color, '#F59E0B'),
            footer: String(t.footer || '').trim().slice(0, 160),
            countAsStrike: Boolean(t.countAsStrike)
          })).filter(t => t.key && t.message)
        : current.templates
    };
    return this.configStore.set(next);
  }

  findTemplate(rawKey) {
    const key = normalizeTemplateKey(rawKey);
    if (!key) return null;
    const { templates } = this.getConfig();
    return templates.find(t => t.key === key) || null;
  }

  upsertTemplate(input = {}, previousKey = '') {
    const key = normalizeTemplateKey(input.key);
    if (!key) throw new Error('Command key is required (letters, numbers, hyphens).');
    const message = String(input.message || '').trim();
    if (!message) throw new Error('Warning message text cannot be empty.');

    const template = {
      key,
      title: String(input.title || key).trim().slice(0, 120),
      message: message.slice(0, 2000),
      color: normalizeHexColor(input.color, '#F59E0B'),
      footer: String(input.footer || 'Maiev Moderation').trim().slice(0, 160),
      countAsStrike: Boolean(input.countAsStrike)
    };

    const current = this.getConfig();
    const prevNorm = normalizeTemplateKey(previousKey);
    const list = [...current.templates];

    const matchKey = prevNorm || key;
    const idx = list.findIndex(t => t.key === matchKey);
    if (idx >= 0) {
      // Prevent duplicate key if renaming onto another existing key
      if (prevNorm && prevNorm !== key && list.some((t, i) => i !== idx && t.key === key)) {
        throw new Error(`A warning template with key "${key}" already exists.`);
      }
      list[idx] = template;
    } else {
      list.push(template);
    }

    this.saveConfig({ templates: list });
    return template;
  }

  deleteTemplate(rawKey) {
    const key = normalizeTemplateKey(rawKey);
    const current = this.getConfig();
    const filtered = current.templates.filter(t => t.key !== key);
    if (filtered.length === current.templates.length) {
      throw new Error(`Warning template "${key}" not found.`);
    }
    this.saveConfig({ templates: filtered });
    return filtered;
  }

  addLog(entry) {
    const state = this.logsStore.get();
    const logs = Array.isArray(state.logs) ? [...state.logs] : [];
    const record = {
      id: `mod_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      action: entry.action || 'warn', // warn | timeout | untimeout | kick | ban | unban | role_add | role_remove | nickname
      targetId: String(entry.targetId || ''),
      targetTag: String(entry.targetTag || 'Unknown User'),
      moderatorId: String(entry.moderatorId || 'webui'),
      moderatorTag: String(entry.moderatorTag || 'Web Control Center'),
      templateKey: entry.templateKey || '',
      reason: String(entry.reason || '').slice(0, 500),
      channelId: entry.channelId || '',
      channelName: entry.channelName || '',
      countAsStrike: Boolean(entry.countAsStrike),
      meta: entry.meta || {}
    };
    logs.unshift(record);
    // Keep up to 1,500 most recent moderation records
    if (logs.length > 1500) logs.length = 1500;
    this.logsStore.set({ logs });
    return record;
  }

  getLogs({ userId = '', limit = 50 } = {}) {
    const state = this.logsStore.get();
    let logs = Array.isArray(state.logs) ? state.logs : [];
    if (userId) {
      logs = logs.filter(l => l.targetId === String(userId));
    }
    const max = Math.min(Math.max(Number(limit) || 50, 1), 250);
    return logs.slice(0, max);
  }

  getWarningCountsMap() {
    const state = this.logsStore.get();
    const logs = Array.isArray(state.logs) ? state.logs : [];
    const counts = new Map();
    for (const log of logs) {
      if (log.action === 'warn' && log.countAsStrike && log.targetId) {
        counts.set(log.targetId, (counts.get(log.targetId) || 0) + 1);
      }
    }
    return counts;
  }
}

export const moderationStore = new ModerationStore();

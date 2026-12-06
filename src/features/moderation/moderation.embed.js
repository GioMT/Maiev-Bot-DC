import { EmbedBuilder } from 'discord.js';

function parseEmbedColor(hex, fallback = 0xF59E0B) {
  if (typeof hex === 'number') return hex;
  const cleaned = String(hex || '').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return parseInt(cleaned, 16);
  }
  return fallback;
}

export function buildWarningEmbed(template, {
  targetUser = null,
  customNote = '',
  strikeCount = 0
} = {}) {
  const mention = targetUser ? `<@${targetUser.id}>` : '';
  const formattedMessage = String(template.message || '')
    .replace(/\{user\}/gi, mention || 'member');

  const embed = new EmbedBuilder()
    .setColor(parseEmbedColor(template.color, 0xF59E0B))
    .setTitle(template.title || 'Moderation Warning')
    .setDescription(formattedMessage)
    .setTimestamp();

  if (customNote && customNote.trim()) {
    embed.addFields({ name: 'Moderator Note', value: customNote.trim().slice(0, 1000) });
  }

  const footerParts = [];
  if (template.footer) footerParts.push(template.footer);
  if (template.countAsStrike && strikeCount > 0) {
    footerParts.push(`Warning #${strikeCount}`);
  }
  if (footerParts.length > 0) {
    embed.setFooter({ text: footerParts.join(' • ') });
  }

  return embed;
}

const ACTION_COLORS = {
  warn: 0xF59E0B,
  timeout: 0xF97316,
  untimeout: 0x2ECC71,
  kick: 0xE67E22,
  ban: 0xEF4444,
  unban: 0x2ECC71,
  role_add: 0x337FD5,
  role_remove: 0x6C7383,
  nickname: 0x3B82F6
};

const ACTION_LABELS = {
  warn: 'Warning Issued',
  timeout: 'Member Timed Out (Muted)',
  untimeout: 'Timeout Removed',
  kick: 'Member Kicked',
  ban: 'Member Banned',
  unban: 'Member Unbanned',
  role_add: 'Role Added',
  role_remove: 'Role Removed',
  nickname: 'Nickname Updated'
};

export function buildModLogEmbed(entry) {
  const color = ACTION_COLORS[entry.action] || 0x337FD5;
  const label = ACTION_LABELS[entry.action] || entry.action;

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`Moderation Log — ${label}`)
    .addFields(
      { name: 'Member', value: entry.targetId ? `<@${entry.targetId}> (${entry.targetTag})` : entry.targetTag, inline: true },
      { name: 'Moderator', value: entry.moderatorId && entry.moderatorId !== 'webui' ? `<@${entry.moderatorId}>` : entry.moderatorTag, inline: true }
    )
    .setTimestamp(entry.timestamp || Date.now());

  if (entry.templateKey) {
    embed.addFields({ name: 'Template', value: `\`${entry.templateKey}\``, inline: true });
  }
  if (entry.channelId) {
    embed.addFields({ name: 'Channel', value: `<#${entry.channelId}>`, inline: true });
  }
  if (entry.reason) {
    embed.addFields({ name: 'Reason / Details', value: entry.reason.slice(0, 1024), inline: false });
  }

  return embed;
}

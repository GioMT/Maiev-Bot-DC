import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder
} from 'discord.js';
import { DEFAULT_CONFIG, ROOT_DIR } from '../../core/storage/config-store.js';
import { formatCombatPowerKilo } from './ncsoft.client.js';

export const BTN_START_VERIFY_ID = 'btn_start_video_verify';
export const BTN_SYNC_PROFILE_ID = 'btn_sync_aion2_profile';
export const BTN_OVERRIDE_PREFIX = 'btn_voverride:';

export function resolveUploadedVideoDiskPath(publicPath) {
  if (!publicPath || typeof publicPath !== 'string') return null;
  const cleaned = publicPath.replace(/^\/+/, '');
  if (!cleaned.startsWith('uploads/')) return null;
  const fullPath = path.join(ROOT_DIR, 'public', cleaned);
  return fs.existsSync(fullPath) ? fullPath : null;
}

export function getExpiryMs(config = {}) {
  const val = Math.max(1, Number(config.verifyThreadExpiryValue) || 30);
  const unit = config.verifyThreadExpiryUnit === 'hours' ? 'hours' : 'minutes';
  return unit === 'hours' ? val * 60 * 60 * 1000 : val * 60 * 1000;
}

export function formatExpiryLabel(config = {}) {
  const val = Math.max(1, Number(config.verifyThreadExpiryValue) || 30);
  const unit = config.verifyThreadExpiryUnit === 'hours' ? 'hours' : 'minutes';
  const singular = unit === 'hours' ? 'hour' : 'minute';
  return `${val} ${val === 1 ? singular : unit}`;
}

export function applyVerifyPlaceholders(template, vars = {}) {
  const cpNum = Number(vars.cp || 0);
  const minCpNum = Number(vars.minCp || 120000);
  return String(template || '')
    .replace(/\{server\}/gi, vars.server || 'Asia Fregion')
    .replace(/\{targetServer\}/gi, vars.targetServer || 'Fregion')
    .replace(/\{faction\}/gi, vars.faction || 'Elyos')
    .replace(/\{minCp\}/gi, minCpNum.toLocaleString('en-US'))
    .replace(/\{minCp_k\}/gi, formatCombatPowerKilo(minCpNum, 0))
    .replace(/\{user\}/gi, vars.user || 'Member')
    .replace(/\{case\}/gi, vars.caseCode || '0001')
    .replace(/\{code\}/gi, vars.code || 'MAIEV-0000')
    .replace(/\{expiry\}/gi, vars.expiry || '')
    .replace(/\{expiryDuration\}/gi, vars.expiryDuration || '30 minutes')
    .replace(/\{channel\}/gi, vars.channel || 'user-verify')
    .replace(/\{ign\}/gi, vars.ign || '')
    .replace(/\{legion\}/gi, vars.legion || 'None')
    .replace(/\{class\}/gi, vars.className || 'Unknown')
    .replace(/\{level\}/gi, vars.level ? String(vars.level) : '?')
    .replace(/\{cp\}/gi, cpNum.toLocaleString('en-US'))
    .replace(/\{cp_k\}/gi, formatCombatPowerKilo(cpNum, 0))
    .replace(/\{nickname\}/gi, vars.nickname || '')
    .replace(/\{reason\}/gi, vars.reason || 'Verification check failed.');
}

/**
 * Main #user-verify persistent card payload (with uploaded tutorial video + Verify & Sync buttons).
 */
export function buildUserVerifyPanelPayload(config = {}, serverName = 'Asia Fregion') {
  const targetServer = config.verifyTargetServer || 'Fregion';
  const faction = config.verifyTargetFaction || 'Elyos';
  const minCp = Number(config.verifyMinCombatPower ?? 120000);

  const vars = {
    server: serverName,
    targetServer,
    faction,
    minCp
  };

  const title = applyVerifyPlaceholders(
    config.userVerifyTitle || 'AION 2 Character Verification — Asia / Fregion',
    vars
  );

  let description = applyVerifyPlaceholders(config.userVerifyContent || DEFAULT_CONFIG.userVerifyContent, vars).trim();
  const videoUrl = (config.userVerifyVideoUrl || '').trim();
  const uploadedDiskPath = resolveUploadedVideoDiskPath(config.userVerifyUploadedVideo);

  if (videoUrl && !uploadedDiskPath) {
    description += `\n\n**Tutorial Video:** [Watch Verification Guide](${videoUrl})`;
  }
  if (!description) description = 'Click **Verify Character** below to begin AION 2 verification.';

  const footer = applyVerifyPlaceholders(
    config.userVerifyFooter || 'Automated NCSoft Verification • One character per Discord account',
    vars
  );

  const embed = new EmbedBuilder()
    .setColor(0x337FD5)
    .setTitle(title.slice(0, 256))
    .setDescription(description.slice(0, 4096))
    .setFooter({ text: footer.slice(0, 2048) });

  const verifyBtn = new ButtonBuilder()
    .setCustomId(BTN_START_VERIFY_ID)
    .setLabel((config.userVerifyButtonLabel || 'Verify Character').slice(0, 80))
    .setStyle(ButtonStyle.Primary);

  const syncBtn = new ButtonBuilder()
    .setCustomId(BTN_SYNC_PROFILE_ID)
    .setLabel((config.userVerifySyncButtonLabel || 'Sync Profile').slice(0, 80))
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(verifyBtn, syncBtn);

  const payload = {
    embeds: [embed],
    components: [row]
  };

  if (uploadedDiskPath) {
    const fileName = path.basename(uploadedDiskPath);
    payload.files = [new AttachmentBuilder(uploadedDiskPath, { name: fileName })];
  }

  return payload;
}

/**
 * Private thread welcome embed displaying the 1-time code & expiry timer.
 */
export function buildThreadWelcomeEmbed({ member, caseCode, code, expiresAt, channelName, config }) {
  const expiryEpoch = Math.floor((expiresAt || Date.now() + getExpiryMs(config)) / 1000);
  const vars = {
    server: config.serverName || 'Asia Fregion',
    targetServer: config.verifyTargetServer || 'Fregion',
    faction: config.verifyTargetFaction || 'Elyos',
    minCp: Number(config.verifyMinCombatPower ?? 120000),
    user: `<@${member.id}>`,
    caseCode,
    code,
    expiry: `<t:${expiryEpoch}:R> (<t:${expiryEpoch}:t>)`,
    expiryDuration: formatExpiryLabel(config),
    channel: channelName || 'user-verify'
  };

  const title = applyVerifyPlaceholders(
    config.userVerifyThreadTitle || 'Case #{case} — Character Verification ({user})',
    { ...vars, user: member.displayName || member.user.username }
  );

  const description = applyVerifyPlaceholders(config.userVerifyThreadContent || DEFAULT_CONFIG.userVerifyThreadContent, vars).trim()
    || `Your 1-time code is \`${code}\`. Paste your official Style Shop link in this thread.`;

  return new EmbedBuilder()
    .setColor(0x00D2FF)
    .setTitle(title.slice(0, 256))
    .setDescription(description.slice(0, 4096))
    .addFields(
      { name: 'Case ID', value: `\`#${caseCode}\``, inline: true },
      { name: '1-Time Code', value: `\`${code}\``, inline: true },
      { name: 'Expires', value: `<t:${expiryEpoch}:R>`, inline: true }
    )
    .setFooter({ text: `Code valid for ${vars.expiryDuration} • Thread auto-closes on expiration` })
    .setTimestamp();
}

/**
 * Completion (Approved) embed posted in the private thread.
 */
export function buildVerificationApprovedEmbed({ member, profile, formattedNickname, assignedClassRole, channelName, config }) {
  const vars = {
    server: config.serverName || 'Asia Fregion',
    targetServer: profile.serverName || config.verifyTargetServer || 'Fregion',
    faction: profile.raceName || config.verifyTargetFaction || 'Elyos',
    minCp: Number(config.verifyMinCombatPower ?? 120000),
    user: `<@${member.id}>`,
    ign: profile.characterName,
    legion: profile.legionName || 'None',
    className: profile.className || 'Unknown',
    level: profile.level || 0,
    cp: profile.combatPower || 0,
    nickname: formattedNickname || profile.characterName,
    channel: channelName || 'user-verify'
  };

  const title = applyVerifyPlaceholders(config.userVerifySuccessTitle || 'Verification Approved', vars);
  let desc = applyVerifyPlaceholders(config.userVerifySuccessContent || DEFAULT_CONFIG.userVerifySuccessContent, vars).trim()
    || `Character \`${profile.characterName}\` verified!`;
  if (assignedClassRole) {
    desc += `\n\n**Class Role Assigned:** <@&${assignedClassRole.id}>`;
  }

  const embed = new EmbedBuilder()
    .setColor(0x2ECC71)
    .setTitle(title.slice(0, 256))
    .setDescription(desc.slice(0, 4096))
    .setTimestamp();

  if (profile.profileImage) {
    embed.setThumbnail(profile.profileImage);
  }
  return embed;
}

/**
 * Below-CP (Friendly Newbie Hold) embed posted in the private thread.
 */
export function buildBelowCpHoldEmbed({ member, profile, channelName, newbieRole, config }) {
  const vars = {
    server: config.serverName || 'Asia Fregion',
    targetServer: profile.serverName || config.verifyTargetServer || 'Fregion',
    faction: profile.raceName || config.verifyTargetFaction || 'Elyos',
    minCp: Number(config.verifyMinCombatPower ?? 120000),
    user: `<@${member.id}>`,
    ign: profile.characterName,
    legion: profile.legionName || 'None',
    className: profile.className || 'Unknown',
    level: profile.level || 0,
    cp: profile.combatPower || 0,
    channel: channelName || 'user-verify'
  };

  const title = applyVerifyPlaceholders(
    config.userVerifyBelowCpTitle || 'Character Confirmed — Combat Power Below Requirement',
    vars
  );
  let desc = applyVerifyPlaceholders(config.userVerifyBelowCpContent || DEFAULT_CONFIG.userVerifyBelowCpContent, vars).trim()
    || `Character \`${profile.characterName}\` confirmed on ${vars.targetServer}, currently below required Combat Power.`;
  if (newbieRole) {
    desc += `\n\n**Starter Role Granted:** <@&${newbieRole.id}>`;
  }

  return new EmbedBuilder()
    .setColor(0xF59E0B)
    .setTitle(title.slice(0, 256))
    .setDescription(desc.slice(0, 4096))
    .setTimestamp();
}

/**
 * Failure / Retry embed posted in the private thread.
 */
export function buildVerificationFailedEmbed({ reason, code, config }) {
  const vars = {
    server: config.serverName || 'Asia Fregion',
    targetServer: config.verifyTargetServer || 'Fregion',
    faction: config.verifyTargetFaction || 'Elyos',
    minCp: Number(config.verifyMinCombatPower ?? 120000),
    code: code || '',
    reason: reason || 'Verification could not be completed.'
  };

  const title = applyVerifyPlaceholders(
    config.userVerifyFailTitle || 'Verification Could Not Be Completed',
    vars
  );
  const desc = applyVerifyPlaceholders(config.userVerifyFailContent || DEFAULT_CONFIG.userVerifyFailContent, vars).trim()
    || `Verification failed: ${vars.reason}`;

  return new EmbedBuilder()
    .setColor(0xEF4444)
    .setTitle(title.slice(0, 256))
    .setDescription(desc.slice(0, 4096))
    .setTimestamp();
}

/**
 * Staff Channel Audit / Manual Override Embed.
 */
export function buildStaffAuditPayload({
  caseCode = '0000',
  member,
  profile = null,
  status = 'approved', // 'approved' | 'override' | 'below_cp' | 'failed' | 'switched' | 'promoted'
  formattedNickname = '',
  overriddenBy = null,
  reason = '',
  previousIgn = '',
  threadId = '',
  guildId = ''
}) {
  const colorMap = {
    approved: 0x2ECC71,
    promoted: 0x2ECC71,
    override: 0x337FD5,
    switched: 0x00D2FF,
    below_cp: 0xF59E0B,
    failed: 0xEF4444
  };
  const titleMap = {
    approved: `Case #${caseCode} — Auto-Approved`,
    promoted: `Auto-Promoted via Sync Profile`,
    override: `Manual Override Approved`,
    switched: `Case #${caseCode} — Main Character Switched`,
    below_cp: `Case #${caseCode} — Below CP (Newbie Hold)`,
    failed: `Case #${caseCode} — Verification Failed`
  };

  const embed = new EmbedBuilder()
    .setColor(colorMap[status] || 0x337FD5)
    .setTitle(titleMap[status] || `Verification Log — #${caseCode}`)
    .addFields(
      { name: 'Discord Member', value: `<@${member.id}> (${member.user?.tag || member.id})`, inline: true }
    )
    .setTimestamp();

  if (profile?.characterName) {
    embed.addFields(
      { name: 'Character', value: `\`${profile.characterName}\` (Lv. ${profile.level || '?'} ${profile.className || '?'})`, inline: true },
      { name: 'Combat Power', value: `\`${Number(profile.combatPower || 0).toLocaleString('en-US')}\``, inline: true },
      { name: 'Server / Faction', value: `${profile.serverName || '?'} (${profile.raceName || '?'})`, inline: true },
      { name: 'Legion', value: profile.legionName ? `\`${profile.legionName}\`` : 'None', inline: true }
    );
  }

  if (previousIgn) {
    embed.addFields({ name: 'Character Switch', value: `\`${previousIgn}\` → \`${profile?.characterName || '?'}\``, inline: true });
  }
  if (formattedNickname) {
    embed.addFields({ name: 'Nickname Applied', value: `\`${formattedNickname}\``, inline: true });
  }
  if (overriddenBy) {
    embed.addFields({ name: 'Overridden By', value: `<@${overriddenBy.id}> (${overriddenBy.tag})`, inline: true });
  }
  if (reason) {
    embed.addFields({ name: 'Details / Reason', value: String(reason).slice(0, 1000), inline: false });
  }
  if (threadId && guildId) {
    embed.addFields({ name: 'Thread', value: `https://discord.com/channels/${guildId}/${threadId}`, inline: false });
  }

  const components = [];
  if (status === 'below_cp' || status === 'failed') {
    const overrideBtn = new ButtonBuilder()
      .setCustomId(`${BTN_OVERRIDE_PREFIX}${member.id}:${threadId || 'none'}`)
      .setLabel('Manual Override Approve')
      .setStyle(ButtonStyle.Success);
    components.push(new ActionRowBuilder().addComponents(overrideBtn));
  }

  return { embeds: [embed], components };
}

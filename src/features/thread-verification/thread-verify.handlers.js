import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits
} from 'discord.js';
import { configStore, ROOT_DIR } from '../../core/storage/config-store.js';
import {
  diagnoseChannelPermissions,
  findBotCardMessage,
  formatChannelPermissionError,
  getActiveGuild,
  resolveChannel
} from '../../shared/discord-resolvers.js';
import {
  BTN_OVERRIDE_PREFIX,
  BTN_START_VERIFY_ID,
  buildBelowCpHoldEmbed,
  buildStaffAuditPayload,
  buildThreadWelcomeEmbed,
  buildUserVerifyPanelPayload,
  buildVerificationApprovedEmbed,
  buildVerificationFailedEmbed,
  getExpiryMs,
  resolveUploadedVideoDiskPath
} from './thread-verify.embed.js';
import {
  fetchCharacterProfile,
  fetchStyleShopPreset,
  formatMemberNickname,
  getNcsoftQueueLength,
  parseStyleShopUrl,
  searchCharacterByIgn
} from './ncsoft.client.js';
import { threadVerifyStore } from './thread-verify.store.js';
import { verifiedCharactersStore } from './verified-characters.store.js';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v']);
const KNOWN_AION2_CLASSES = new Set([
  'gladiator', 'templar', 'assassin', 'ranger', 'sorcerer',
  'spiritmaster', 'cleric', 'chanter', 'elementalist', 'bard',
  'painter', 'gunner', 'aethertech', 'executor'
]);

const submitCooldowns = new Map(); // userId -> ts
const syncCooldowns = new Map();   // userId -> ts
let expiryIntervalHandle = null;
let autoSyncIntervalHandle = null;
let autoSyncRunning = false;

export function isServerAdmin(member, guild) {
  if (!member) return false;
  if (guild && member.id === guild.ownerId) return true;
  return Boolean(member.permissions?.has(PermissionFlagsBits.Administrator));
}

export function isAuthorizedOverride(member, guild, config) {
  if (!member) return false;
  if (isServerAdmin(member, guild)) return true;
  const allowedRoleIds = Array.isArray(config?.userVerifyReviewerRoleIds)
    ? config.userVerifyReviewerRoleIds
    : [];
  if (allowedRoleIds.length === 0) return false;
  return member.roles?.cache?.some(r => allowedRoleIds.includes(r.id)) || false;
}

function generateVerificationCode() {
  const num = crypto.randomInt(1000, 9999);
  return `MAIEV-${num}`;
}

async function postStaffLog(guild, config, payload) {
  try {
    if (!config.userVerifyStaffChannelId || !guild) return null;
    const staffChannel = guild.channels.cache.get(config.userVerifyStaffChannelId)
      || await guild.channels.fetch(config.userVerifyStaffChannelId).catch(() => null);
    if (!staffChannel || !staffChannel.isTextBased()) return null;
    return await staffChannel.send(payload);
  } catch (err) {
    console.warn('[CharacterVerify] Failed to post Staff Audit log:', err.message);
    return null;
  }
}

/**
 * Matches NCSoft className (e.g. "Cleric") to an assignable Discord role on the guild.
 * Removes previous AION 2 class roles if switching classes.
 */
async function syncMemberClassRole(member, guild, className, config) {
  if (config.verifyAutoAssignClassRole === false || !className || !member || !guild) return null;
  const targetLower = String(className).trim().toLowerCase();
  const botMember = guild.members.me;
  const botHighest = botMember?.roles?.highest?.position || 0;

  const targetRole = guild.roles.cache.find(
    r => !r.managed && r.position < botHighest && r.name.trim().toLowerCase() === targetLower
  );

  // Remove old AION 2 class roles if member switched class
  const oldClassRoles = member.roles.cache.filter(
    r => !r.managed && r.position < botHighest && KNOWN_AION2_CLASSES.has(r.name.trim().toLowerCase()) && r.id !== targetRole?.id
  );
  for (const oldRole of oldClassRoles.values()) {
    await member.roles.remove(oldRole, 'AION 2 main character class switched').catch(() => null);
  }

  if (targetRole && !member.roles.cache.has(targetRole.id)) {
    await member.roles.add(targetRole, `AION 2 verified class: ${className}`).catch(err => {
      console.warn(`[CharacterVerify] Could not assign class role @${targetRole.name}:`, err.message);
    });
  }

  return targetRole || null;
}

/**
 * Applies Verified roles, removes Unverified & Newbie roles, assigns Class role, and updates Nickname.
 */
async function applyVerifiedApprovalToMember(member, guild, profile, config, { reason = 'AION 2 Verification Approved' } = {}) {
  const botHighest = guild.members.me?.roles?.highest?.position || 0;
  const rolesToAdd = Array.isArray(config.userVerifyRolesToAdd) ? config.userVerifyRolesToAdd : [];
  const rolesToRemove = new Set(Array.isArray(config.userVerifyRolesToRemove) ? config.userVerifyRolesToRemove : []);
  if (config.verifyNewbieRoleId) rolesToRemove.add(config.verifyNewbieRoleId);

  for (const rid of rolesToAdd) {
    const role = guild.roles.cache.get(rid);
    if (role && !role.managed && role.position < botHighest && !member.roles.cache.has(rid)) {
      await member.roles.add(role, reason).catch(err => {
        console.warn(`[CharacterVerify] Could not add role ${rid}:`, err.message);
      });
    }
  }

  for (const rid of rolesToRemove) {
    if (rolesToAdd.includes(rid)) continue;
    const role = guild.roles.cache.get(rid);
    if (role && !role.managed && role.position < botHighest && member.roles.cache.has(rid)) {
      await member.roles.remove(role, reason).catch(err => {
        console.warn(`[CharacterVerify] Could not remove role ${rid}:`, err.message);
      });
    }
  }

  const assignedClassRole = await syncMemberClassRole(member, guild, profile.className, config);

  const formattedNickname = formatMemberNickname(profile, {
    withLegionTemplate: config.verifyNicknameWithLegion || '{ign} [{legion}]',
    noLegionTemplate: config.verifyNicknameNoLegion || '{ign}'
  });

  let nicknameUpdated = false;
  if (formattedNickname && member.manageable && member.id !== guild.ownerId) {
    if (member.nickname !== formattedNickname) {
      await member.setNickname(formattedNickname, reason).then(() => {
        nicknameUpdated = true;
      }).catch(err => {
        console.warn(`[CharacterVerify] Could not update nickname for ${member.user.tag}:`, err.message);
      });
    }
  }

  return { assignedClassRole, formattedNickname, nicknameUpdated };
}

/**
 * Shared live profile sync helper (used by Sync Profile button, 24h Auto-Resync, and WebUI).
 * Never auto-demotes already-verified members!
 */
export async function syncVerifiedMemberRecord(guild, userId, { forceBypassCache = false } = {}) {
  const config = configStore.get();
  const record = verifiedCharactersStore.getByUserId(userId);
  if (!record) throw new Error('No verified character linked to this Discord account.');

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    verifiedCharactersStore.remove(userId);
    return { skipped: true, reason: 'Member left the server (unlinked).' };
  }

  let profile = null;
  if (record.serverId && record.characterId) {
    profile = await fetchCharacterProfile(record.serverId, record.characterId, record.region || config.verifyTargetRegion || 'as', {
      bypassCache: forceBypassCache
    });
  } else if (record.ign) {
    profile = await searchCharacterByIgn(record.ign, {
      serverName: config.verifyTargetServer || 'Fregion',
      regionCode: config.verifyTargetRegion || 'as'
    });
  }

  if (!profile) {
    throw new Error('Could not fetch live character data from NCSoft (profile may be Private or NCSoft is under maintenance).');
  }

  const minCp = Number(config.verifyMinCombatPower ?? 120000);
  const wasBelowCp = record.status === 'below_cp';
  const promoted = wasBelowCp && profile.combatPower >= minCp;
  const nextStatus = promoted ? 'verified' : record.status;

  const formattedNickname = formatMemberNickname(profile, {
    withLegionTemplate: config.verifyNicknameWithLegion || '{ign} [{legion}]',
    noLegionTemplate: config.verifyNicknameNoLegion || '{ign}'
  });

  let nicknameChanged = false;
  let assignedClassRole = null;

  if (promoted) {
    const res = await applyVerifiedApprovalToMember(member, guild, profile, config, {
      reason: `Auto-promoted via Sync Profile (${profile.combatPower.toLocaleString('en-US')} CP)`
    });
    nicknameChanged = res.nicknameUpdated;
    assignedClassRole = res.assignedClassRole;

    await postStaffLog(guild, config, buildStaffAuditPayload({
      member,
      profile,
      status: 'promoted',
      formattedNickname: res.formattedNickname,
      reason: `Reached ${profile.combatPower.toLocaleString('en-US')} CP (>= ${minCp.toLocaleString('en-US')} CP)`
    }));
  } else if (nextStatus === 'verified') {
    // Change-only Discord writes: only call setNickname if nickname actually changed!
    if (formattedNickname && member.manageable && member.id !== guild.ownerId && member.nickname !== formattedNickname) {
      await member.setNickname(formattedNickname, 'AION 2 Profile Sync (Legion / CP update)').then(() => {
        nicknameChanged = true;
      }).catch(() => null);
    }
    if (profile.className && profile.className !== record.className) {
      assignedClassRole = await syncMemberClassRole(member, guild, profile.className, config);
    }
  }

  const prevLegion = record.legion || '';
  const updated = verifiedCharactersStore.upsert(userId, {
    discordTag: member.user.tag,
    characterId: profile.characterId,
    serverId: profile.serverId,
    region: profile.region,
    ign: profile.characterName,
    serverName: profile.serverName,
    raceName: profile.raceName,
    className: profile.className,
    level: profile.level,
    combatPower: profile.combatPower,
    legion: profile.legionName,
    status: nextStatus,
    lastSyncedAt: Date.now()
  });

  return {
    record: updated,
    profile,
    promoted,
    nicknameChanged,
    formattedNickname,
    prevLegion,
    assignedClassRole
  };
}

// ============================================================================
// 1. Button: "Verify Character" — Opens Private Thread + 1-Time Code
// ============================================================================
export async function handleStartVideoVerifyButton(interaction) {
  const guild = interaction.guild;
  const member = interaction.member;
  const channel = interaction.channel;
  const config = configStore.get();

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // Main-character switch cooldown check for already-verified users
  const existingVerified = verifiedCharactersStore.getByUserId(member.id);
  const switchCooldownHrs = Number(config.verifySwitchCooldownHours ?? 24);
  if (existingVerified && existingVerified.status === 'verified' && switchCooldownHrs > 0) {
    const lastSwitch = existingVerified.lastSwitchedAt || existingVerified.verifiedAt || 0;
    const waitMs = switchCooldownHrs * 60 * 60 * 1000 - (Date.now() - lastSwitch);
    if (waitMs > 0) {
      const hrsLeft = Math.ceil(waitMs / (60 * 60 * 1000));
      return interaction.editReply({
        content: `You are already verified as **${existingVerified.ign}**. To switch your linked main character, please wait **${hrsLeft} hour(s)** — or click **Sync Profile** to refresh your Legion and Combat Power right now.`
      });
    }
  }

  // Reuse an active unexpired thread if one already exists
  const activeThreads = threadVerifyStore.findActiveThreadsForUser(member.id, channel.id);
  for (const item of activeThreads) {
    if (item.expiresAt && Date.now() > item.expiresAt) continue;
    const existingThread = await guild.channels.fetch(item.threadId).catch(() => null);
    if (existingThread && !existingThread.archived && !existingThread.locked) {
      return interaction.editReply({
        content: `You already have an active verification thread: <#${existingThread.id}>\nYour 1-time code is \`${item.code}\` — paste your official Style Shop link inside that thread.`
      });
    }
  }

  const missingPerms = diagnoseChannelPermissions(channel, [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.CreatePrivateThreads,
    PermissionFlagsBits.SendMessagesInThreads,
    PermissionFlagsBits.ManageThreads
  ]);
  if (missingPerms.length > 0) {
    return interaction.editReply({
      content: `Cannot create a private verification thread: Maiev is missing **${missingPerms.join(', ')}** in <#${channel.id}>.`
    });
  }

  const { caseNumber, caseCode } = threadVerifyStore.allocateNextCaseNumber();
  const safeName = (member.displayName || member.user.username)
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 24) || 'member';
  const threadName = `verify-${caseCode}-${safeName}`;

  const thread = await channel.threads.create({
    name: threadName,
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: 1440,
    reason: `AION 2 Character Verification Case #${caseCode} for ${member.user.tag}`
  });

  await thread.members.add(member.id).catch(() => null);

  const code = generateVerificationCode();
  const expiresAt = Date.now() + getExpiryMs(config);

  threadVerifyStore.saveThread(thread.id, {
    threadId: thread.id,
    channelId: channel.id,
    guildId: guild.id,
    userId: member.id,
    userTag: member.user.tag,
    caseNumber,
    caseCode,
    code,
    expiresAt,
    status: 'pending',
    createdAt: Date.now()
  });

  const welcomeEmbed = buildThreadWelcomeEmbed({
    member,
    caseCode,
    code,
    expiresAt,
    channelName: channel.name,
    config
  });

  await thread.send({
    content: `<@${member.id}>`,
    embeds: [welcomeEmbed],
    allowedMentions: { users: [member.id] }
  });

  return interaction.editReply({
    content: `Private verification thread created: <#${thread.id}>\nYour 1-time code is **\`${code}\`** — follow the steps inside to complete verification.`
  });
}

// ============================================================================
// 2. Button: "Sync Profile" — Instant Live Legion / CP / Class Refresh
// ============================================================================
export async function handleSyncProfileButton(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const userId = interaction.user.id;
  const now = Date.now();
  const lastSync = syncCooldowns.get(userId) || 0;
  const cooldownMs = 5 * 60 * 1000;
  if (now - lastSync < cooldownMs) {
    const secs = Math.ceil((cooldownMs - (now - lastSync)) / 1000);
    return interaction.editReply({
      content: `Please wait **${secs} seconds** before syncing your profile again.`
    });
  }

  const existing = verifiedCharactersStore.getByUserId(userId);
  if (!existing) {
    return interaction.editReply({
      content: 'You do not have a linked AION 2 character yet. Click **Verify Character** first to verify your character.'
    });
  }

  syncCooldowns.set(userId, now);

  try {
    const res = await syncVerifiedMemberRecord(interaction.guild, userId, { forceBypassCache: true });
    const p = res.profile;
    const minCp = Number(configStore.get().verifyMinCombatPower ?? 120000);

    if (res.promoted) {
      return interaction.editReply({
        content:
          `**Congratulations! You have been promoted to Verified!**\n` +
          `• **Character:** \`${p.characterName}\` (Lv. ${p.level} ${p.className})\n` +
          `• **Combat Power:** \`${p.combatPower.toLocaleString('en-US')}\` (Passes \`${minCp.toLocaleString('en-US')}\`)\n` +
          `• **Legion:** \`${p.legionName || 'None'}\`\n` +
          `• **Nickname:** \`${res.formattedNickname}\``
      });
    }

    if (res.record.status === 'below_cp') {
      return interaction.editReply({
        content:
          `Profile refreshed for **\`${p.characterName}\`** on **${p.serverName}**.\n` +
          `• **Current Combat Power:** \`${p.combatPower.toLocaleString('en-US')}\` / \`${minCp.toLocaleString('en-US')}\` required\n` +
          `• **Legion:** \`${p.legionName || 'None'}\`\n\n` +
          `Keep gearing up and click **Sync Profile** again once you reach \`${minCp.toLocaleString('en-US')} CP\`!`
      });
    }

    return interaction.editReply({
      content:
        `**Profile Synced!**\n` +
        `• **Character:** \`${p.characterName}\` (Lv. ${p.level} ${p.className})\n` +
        `• **Combat Power:** \`${p.combatPower.toLocaleString('en-US')}\`\n` +
        `• **Legion:** \`${p.legionName || 'None'}\`\n` +
        `• **Discord Nickname:** \`${res.formattedNickname}\`${res.nicknameChanged ? ' *(Updated)*' : ' *(Up to date)*'}`
    });
  } catch (err) {
    return interaction.editReply({
      content: `Could not sync your profile right now: **${err.message}**\nIf NCSoft is under maintenance or your profile is set to Private, please try again shortly.`
    });
  }
}

// ============================================================================
// 3. Thread Message Listener — Automatic Style Shop + NCSoft Verification
// ============================================================================
export async function handleVerifyThreadMessage(message) {
  try {
    if (!message.guild || message.author?.bot) return;
    if (!message.channel?.isThread?.()) return;

    const rec = threadVerifyStore.getThread(message.channel.id);
    if (!rec || rec.status !== 'pending') return;
    if (message.author.id !== rec.userId) return; // Only process the applicant's own messages

    const config = configStore.get();

    // Check expiration
    if (rec.expiresAt && Date.now() > rec.expiresAt) {
      await expireVerificationThread(message.guild, message.channel, rec);
      return;
    }

    const parsed = parseStyleShopUrl(message.content);
    if (!parsed.foundUrl) return; // Ignore normal chat messages without URLs

    if (!parsed.valid) {
      await message.reply({
        embeds: [buildVerificationFailedEmbed({ reason: parsed.error, code: rec.code, config })]
      });
      return;
    }

    // 30-second per-user submission cooldown
    const lastSub = submitCooldowns.get(message.author.id) || 0;
    if (Date.now() - lastSub < 25 * 1000) {
      const wait = Math.ceil((25 * 1000 - (Date.now() - lastSub)) / 1000);
      await message.reply({ content: `Please wait **${wait}s** before submitting another link.` });
      return;
    }
    submitCooldowns.set(message.author.id, Date.now());

    const qLen = getNcsoftQueueLength();
    const statusMsg = await message.reply({
      content: qLen > 0
        ? `Checking your Style Shop link and live NCSoft profile (queue position #${qLen + 1})...`
        : 'Checking your Style Shop link and live NCSoft character profile...'
    });

    const targetRegion = (config.verifyTargetRegion || 'as').toLowerCase();
    const targetServer = (config.verifyTargetServer || 'Fregion').trim();
    const targetFaction = (config.verifyTargetFaction || 'Elyos').trim();
    const minCp = Number(config.verifyMinCombatPower ?? 120000);

    // 1. Validate region in URL if present
    if (parsed.viewRegion && parsed.viewRegion !== targetRegion) {
      const reason = `This Style Shop link is from region \`${parsed.viewRegion}\`, but this server requires region \`${targetRegion}\` (Asia).`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      return;
    }

    // 2. Fetch official Style Shop preset directly from NCSoft
    let preset;
    try {
      preset = await fetchStyleShopPreset(parsed.viewId, parsed.viewRegion || targetRegion, { bypassCache: true });
    } catch (err) {
      const reason = `Could not fetch your Style Shop post from NCSoft: ${err.message}`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      return;
    }

    if (preset.region && preset.region !== targetRegion) {
      const reason = `Preset region is \`${preset.region}\`, but this server requires \`${targetRegion}\` (Asia).`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      return;
    }

    // 3. Verify the 1-time code in title (or summary)
    const haystack = `${preset.title || ''}\n${preset.summary || ''}`.toUpperCase();
    const expectedCode = String(rec.code || '').toUpperCase();
    if (!expectedCode || !haystack.includes(expectedCode)) {
      const reason = `Your 1-time verification code \`${expectedCode}\` was not found in the Style Shop post title (\`${preset.title || 'Untitled'}\`). Please edit or upload a Style Shop post with \`${expectedCode}\` in the title and paste the link again.`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      return;
    }

    // 4. Fetch live Character Profile directly from NCSoft
    let profile;
    try {
      profile = await fetchCharacterProfile(preset.serverId, preset.characterId, preset.region || targetRegion, { bypassCache: true });
    } catch (err) {
      const reason = err.code === 'PROFILE_PRIVATE_OR_MISSING'
        ? 'Your NCSoft character profile appears to be **Private** or unavailable. Please set your AION 2 character profile to **Public** temporarily and paste your link again.'
        : `NCSoft character lookup failed (${err.message}). NCSoft may be temporarily busy or in maintenance — please try again in 1 minute.`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      await postStaffLog(message.guild, config, buildStaffAuditPayload({
        caseCode: rec.caseCode,
        member: message.member,
        status: 'failed',
        reason,
        threadId: message.channel.id,
        guildId: message.guild.id
      }));
      return;
    }

    // 5. Verify Server & Faction
    if (profile.serverName.toLowerCase() !== targetServer.toLowerCase()) {
      const reason = `Character \`${profile.characterName}\` is on server **${profile.serverName}**, but this Discord is strictly for **${targetServer}**.`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      await postStaffLog(message.guild, config, buildStaffAuditPayload({
        caseCode: rec.caseCode,
        member: message.member,
        profile,
        status: 'failed',
        reason,
        threadId: message.channel.id,
        guildId: message.guild.id
      }));
      return;
    }

    if (profile.raceName.toLowerCase() !== targetFaction.toLowerCase()) {
      const reason = `Character \`${profile.characterName}\` belongs to **${profile.raceName}**, but this Discord is strictly for **${targetFaction}**.`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      await postStaffLog(message.guild, config, buildStaffAuditPayload({
        caseCode: rec.caseCode,
        member: message.member,
        profile,
        status: 'failed',
        reason,
        threadId: message.channel.id,
        guildId: message.guild.id
      }));
      return;
    }

    // 6. Enforce 1 Character = 1 Discord Account
    const existingOwner = verifiedCharactersStore.findOwnerByCharacterId(profile.characterId, message.author.id)
      || verifiedCharactersStore.findOwnerByIgn(profile.characterName, profile.serverName, message.author.id);
    if (existingOwner) {
      const reason = `Character \`${profile.characterName}\` on **${profile.serverName}** is already verified and linked to another Discord account (<@${existingOwner.userId}>).`;
      await statusMsg.edit({ content: '', embeds: [buildVerificationFailedEmbed({ reason, code: rec.code, config })] });
      await postStaffLog(message.guild, config, buildStaffAuditPayload({
        caseCode: rec.caseCode,
        member: message.member,
        profile,
        status: 'failed',
        reason,
        threadId: message.channel.id,
        guildId: message.guild.id
      }));
      return;
    }

    const parentChannelName = message.channel.parent?.name || 'user-verify';

    // 7. Check Combat Power Threshold
    if (profile.combatPower < minCp) {
      // Friendly Newbie Hold: save ownership link so Sync Profile auto-promotes once >= minCp!
      verifiedCharactersStore.upsert(message.author.id, {
        discordTag: message.author.tag,
        characterId: profile.characterId,
        serverId: profile.serverId,
        region: profile.region,
        ign: profile.characterName,
        serverName: profile.serverName,
        raceName: profile.raceName,
        className: profile.className,
        level: profile.level,
        combatPower: profile.combatPower,
        legion: profile.legionName,
        status: 'below_cp',
        method: 'auto',
        lastSyncedAt: Date.now()
      });

      let newbieRole = null;
      if (config.verifyNewbieRoleId) {
        const botHighest = message.guild.members.me?.roles?.highest?.position || 0;
        const r = message.guild.roles.cache.get(config.verifyNewbieRoleId);
        if (r && !r.managed && r.position < botHighest && !message.member.roles.cache.has(r.id)) {
          await message.member.roles.add(r, 'AION 2 Fregion character confirmed (< min CP)').catch(() => null);
          newbieRole = r;
        }
      }

      threadVerifyStore.saveThread(message.channel.id, {
        status: 'below_cp',
        ign: profile.characterName,
        combatPower: profile.combatPower
      });

      await statusMsg.edit({
        content: '',
        embeds: [buildBelowCpHoldEmbed({ member: message.member, profile, channelName: parentChannelName, newbieRole, config })]
      });

      await postStaffLog(message.guild, config, buildStaffAuditPayload({
        caseCode: rec.caseCode,
        member: message.member,
        profile,
        status: 'below_cp',
        reason: `Combat Power ${profile.combatPower.toLocaleString('en-US')} < ${minCp.toLocaleString('en-US')} required`,
        threadId: message.channel.id,
        guildId: message.guild.id
      }));

      setTimeout(async () => {
        await message.channel.setLocked(true).catch(() => null);
        await message.channel.setArchived(true).catch(() => null);
      }, 4000);
      return;
    }

    // 8. PASSED ALL CHECKS — AUTO-APPROVE!
    const prevRecord = verifiedCharactersStore.getByUserId(message.author.id);
    const isSwitch = Boolean(prevRecord && prevRecord.ign && prevRecord.ign.toLowerCase() !== profile.characterName.toLowerCase());

    const { assignedClassRole, formattedNickname } = await applyVerifiedApprovalToMember(
      message.member,
      message.guild,
      profile,
      config,
      { reason: `AION 2 Auto-Verified: ${profile.characterName} (${profile.combatPower} CP)` }
    );

    verifiedCharactersStore.upsert(message.author.id, {
      discordTag: message.author.tag,
      characterId: profile.characterId,
      serverId: profile.serverId,
      region: profile.region,
      ign: profile.characterName,
      serverName: profile.serverName,
      raceName: profile.raceName,
      className: profile.className,
      level: profile.level,
      combatPower: profile.combatPower,
      legion: profile.legionName,
      status: 'verified',
      method: 'auto',
      overriddenBy: '',
      verifiedAt: prevRecord?.verifiedAt || Date.now(),
      lastSyncedAt: Date.now(),
      lastSwitchedAt: isSwitch ? Date.now() : (prevRecord?.lastSwitchedAt || null)
    });

    threadVerifyStore.saveThread(message.channel.id, {
      status: 'approved',
      ign: profile.characterName,
      combatPower: profile.combatPower,
      approvedAt: Date.now()
    });

    await statusMsg.edit({
      content: '',
      embeds: [buildVerificationApprovedEmbed({
        member: message.member,
        profile,
        formattedNickname,
        assignedClassRole,
        channelName: parentChannelName,
        config
      })]
    });

    await postStaffLog(message.guild, config, buildStaffAuditPayload({
      caseCode: rec.caseCode,
      member: message.member,
      profile,
      status: isSwitch ? 'switched' : 'approved',
      formattedNickname,
      previousIgn: isSwitch ? prevRecord.ign : '',
      threadId: message.channel.id,
      guildId: message.guild.id
    }));

    setTimeout(async () => {
      await message.channel.setLocked(true).catch(() => null);
      await message.channel.setArchived(true).catch(() => null);
    }, 3500);
  } catch (err) {
    console.error('[CharacterVerify] Unhandled thread message error:', err);
  }
}

// ============================================================================
// 4. Commander Manual Override (Staff Channel Button + /override-verify)
// ============================================================================
export async function handleManualOverrideButton(interaction) {
  const config = configStore.get();
  if (!isAuthorizedOverride(interaction.member, interaction.guild, config)) {
    return interaction.reply({
      content: 'Only Server Administrators and appointed Manual Override Roles can approve overrides.',
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const parts = interaction.customId.slice(BTN_OVERRIDE_PREFIX.length).split(':');
  const [targetUserId, threadId] = parts;

  const targetMember = await interaction.guild.members.fetch(targetUserId).catch(() => null);
  if (!targetMember) {
    return interaction.editReply({ content: 'Target member is no longer in this server.' });
  }

  const saved = verifiedCharactersStore.getByUserId(targetUserId);
  const fallbackIgn = (saved?.ign || targetMember.nickname || targetMember.user.username)
    .replace(/\s*\[.*\]\s*$/, '')
    .trim();

  let profile = null;
  if (saved?.serverId && saved?.characterId) {
    profile = await fetchCharacterProfile(saved.serverId, saved.characterId, saved.region || config.verifyTargetRegion || 'as').catch(() => null);
  }
  if (!profile && fallbackIgn) {
    profile = await searchCharacterByIgn(fallbackIgn, {
      serverName: config.verifyTargetServer || 'Fregion',
      regionCode: config.verifyTargetRegion || 'as'
    }).catch(() => null);
  }

  const effectiveProfile = profile || {
    characterId: saved?.characterId || '',
    serverId: saved?.serverId || '',
    region: config.verifyTargetRegion || 'as',
    characterName: fallbackIgn,
    serverName: config.verifyTargetServer || 'Fregion',
    raceName: config.verifyTargetFaction || 'Elyos',
    className: saved?.className || '',
    level: saved?.level || 0,
    combatPower: saved?.combatPower || 0,
    legionName: saved?.legion || ''
  };

  const { formattedNickname } = await applyVerifiedApprovalToMember(
    targetMember,
    interaction.guild,
    effectiveProfile,
    config,
    { reason: `Manual Override Approved by ${interaction.user.tag}` }
  );

  verifiedCharactersStore.upsert(targetUserId, {
    discordTag: targetMember.user.tag,
    characterId: effectiveProfile.characterId,
    serverId: effectiveProfile.serverId,
    region: effectiveProfile.region,
    ign: effectiveProfile.characterName,
    serverName: effectiveProfile.serverName,
    raceName: effectiveProfile.raceName,
    className: effectiveProfile.className,
    level: effectiveProfile.level,
    combatPower: effectiveProfile.combatPower,
    legion: effectiveProfile.legionName,
    status: 'verified',
    method: 'override',
    overriddenBy: `${interaction.user.tag} (${interaction.user.id})`,
    verifiedAt: Date.now(),
    lastSyncedAt: Date.now()
  });

  // Close thread if still open
  if (threadId && threadId !== 'none') {
    const th = await interaction.guild.channels.fetch(threadId).catch(() => null);
    if (th?.isThread?.()) {
      threadVerifyStore.saveThread(th.id, { status: 'approved', approvedBy: interaction.user.id });
      if (!th.archived) {
        await th.send({
          content: `<@${targetMember.id}> Your verification has been **manually approved** by <@${interaction.user.id}>! Your nickname has been updated to \`${formattedNickname}\`.`
        }).catch(() => null);
        await th.setLocked(true).catch(() => null);
        await th.setArchived(true).catch(() => null);
      }
    }
  }

  // Disable override button on staff message
  await interaction.message.edit({
    ...buildStaffAuditPayload({
      member: targetMember,
      profile: effectiveProfile,
      status: 'override',
      formattedNickname,
      overriddenBy: interaction.user,
      reason: 'Manually overridden from Staff Channel'
    }),
    components: []
  }).catch(() => null);

  return interaction.editReply({
    content: `Manual override complete! <@${targetMember.id}> is now **Verified** as \`${formattedNickname}\`.`
  });
}

export async function handleOverrideVerifyCommand(interaction) {
  const config = configStore.get();
  if (!isAuthorizedOverride(interaction.member, interaction.guild, config)) {
    return interaction.reply({
      content: 'Only Server Administrators and appointed Manual Override Roles can use `/override-verify`.',
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const targetUser = interaction.options.getUser('user', true);
  const providedIgn = (interaction.options.getString('ign', false) || '').trim();
  const providedLegion = (interaction.options.getString('legion', false) || '').trim();
  const reason = (interaction.options.getString('reason', false) || '').trim() || 'Vouched / Manual Override';

  const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
  if (!targetMember) {
    return interaction.editReply({ content: 'That user is not a member of this server.' });
  }

  const saved = verifiedCharactersStore.getByUserId(targetUser.id);
  const cleanNick = (targetMember.nickname || targetMember.user.username).replace(/\s*\[.*\]\s*$/, '').trim();
  const lookupIgn = providedIgn || saved?.ign || cleanNick;

  // Priority: 1) saved live ID, 2) NCSoft search on Fregion by IGN, 3) immediate manual fallback
  let profile = null;
  if (!providedIgn && saved?.serverId && saved?.characterId) {
    profile = await fetchCharacterProfile(saved.serverId, saved.characterId, saved.region || config.verifyTargetRegion || 'as').catch(() => null);
  }
  if (!profile && lookupIgn) {
    profile = await searchCharacterByIgn(lookupIgn, {
      serverName: config.verifyTargetServer || 'Fregion',
      regionCode: config.verifyTargetRegion || 'as'
    }).catch(() => null);
  }

  const effectiveProfile = profile
    ? {
        ...profile,
        legionName: providedLegion || profile.legionName
      }
    : {
        characterId: '',
        serverId: '',
        region: config.verifyTargetRegion || 'as',
        characterName: lookupIgn,
        serverName: config.verifyTargetServer || 'Fregion',
        raceName: config.verifyTargetFaction || 'Elyos',
        className: '',
        level: 0,
        combatPower: 0,
        legionName: providedLegion
      };

  const { assignedClassRole, formattedNickname } = await applyVerifiedApprovalToMember(
    targetMember,
    interaction.guild,
    effectiveProfile,
    config,
    { reason: `Manual Override by ${interaction.user.tag}: ${reason}` }
  );

  verifiedCharactersStore.upsert(targetUser.id, {
    discordTag: targetMember.user.tag,
    characterId: effectiveProfile.characterId,
    serverId: effectiveProfile.serverId,
    region: effectiveProfile.region,
    ign: effectiveProfile.characterName,
    serverName: effectiveProfile.serverName,
    raceName: effectiveProfile.raceName,
    className: effectiveProfile.className,
    level: effectiveProfile.level,
    combatPower: effectiveProfile.combatPower,
    legion: effectiveProfile.legionName,
    status: 'verified',
    method: 'override',
    overriddenBy: `${interaction.user.tag} (${interaction.user.id})`,
    verifiedAt: Date.now(),
    lastSyncedAt: Date.now()
  });

  await postStaffLog(interaction.guild, config, buildStaffAuditPayload({
    member: targetMember,
    profile: effectiveProfile,
    status: 'override',
    formattedNickname,
    overriddenBy: interaction.user,
    reason
  }));

  return interaction.editReply({
    content:
      `**Manual Override Approved!**\n` +
      `• **Member:** <@${targetMember.id}>\n` +
      `• **Nickname Set:** \`${formattedNickname}\`\n` +
      `• **Live NCSoft Link:** ${effectiveProfile.characterId ? `Linked (${effectiveProfile.combatPower.toLocaleString('en-US')} CP, ${effectiveProfile.className})` : 'Manual Override (unlinked — will link when Sync Profile is used)'}` +
      (assignedClassRole ? `\n• **Class Role:** <@&${assignedClassRole.id}>` : '')
  });
}

// ============================================================================
// 5. Thread Expiration Sweeper + 24-Hour Forced Auto-Resync + Member Leave Cleanup
// ============================================================================
async function expireVerificationThread(guild, threadChannel, rec) {
  threadVerifyStore.saveThread(rec.threadId, { status: 'expired', expiredAt: Date.now() });
  if (threadChannel && !threadChannel.archived) {
    await threadChannel.send({
      content: `<@${rec.userId}> This verification session has expired. Click **Verify Character** in <#${rec.channelId}> anytime to start a fresh verification session!`
    }).catch(() => null);
    await threadChannel.setLocked(true).catch(() => null);
    await threadChannel.setArchived(true).catch(() => null);
  }
}

export async function run24hAutoResync(client) {
  if (autoSyncRunning) return { started: false, reason: 'Sync already in progress.' };
  const guild = getActiveGuild(client);
  if (!guild) return { started: false, reason: 'Bot is not connected to Discord.' };

  const records = verifiedCharactersStore.getAllList();
  autoSyncRunning = true;

  const summary = { total: records.length, updated: 0, promoted: 0, unlinked: 0, skipped: 0 };
  console.log(`🔄 [CharacterVerify] Starting gentle background sync for ${records.length} linked member(s)...`);

  try {
    for (const rec of records) {
      try {
        const res = await syncVerifiedMemberRecord(guild, rec.userId, { forceBypassCache: true });
        if (res.skipped) summary.unlinked++;
        else {
          if (res.promoted) summary.promoted++;
          if (res.nicknameChanged || res.promoted) summary.updated++;
        }
      } catch (_) {
        summary.skipped++;
      }
      // Gentle 2-second trickle between members so CPU/RAM/rate limits stay near 0%
      await new Promise(r => setTimeout(r, 2000));
    }
    verifiedCharactersStore.setLastAutoSyncAt(Date.now());
    console.log(`✅ [CharacterVerify] Auto-sync complete:`, summary);
  } finally {
    autoSyncRunning = false;
  }
  return { started: true, ...summary };
}

export function startVerificationSchedulers(client) {
  if (!expiryIntervalHandle) {
    expiryIntervalHandle = setInterval(async () => {
      try {
        const guild = getActiveGuild(client);
        if (!guild) return;
        const all = threadVerifyStore.getAll();
        const now = Date.now();
        for (const [threadId, rec] of Object.entries(all)) {
          if (!rec || rec.status !== 'pending' || !rec.expiresAt) continue;
          if (now > rec.expiresAt) {
            const th = await guild.channels.fetch(threadId).catch(() => null);
            await expireVerificationThread(guild, th, { ...rec, threadId });
          }
        }
      } catch (err) {
        console.warn('[CharacterVerify] Thread expiry sweep warning:', err.message);
      }
    }, 60 * 1000);
  }

  if (!autoSyncIntervalHandle) {
    // Check every 30 minutes whether 24 hours have passed since last auto-sync
    autoSyncIntervalHandle = setInterval(async () => {
      try {
        const config = configStore.get();
        if (config.verifyAutoResync24h === false) return;
        const last = verifiedCharactersStore.getLastAutoSyncAt() || 0;
        if (Date.now() - last >= 24 * 60 * 60 * 1000) {
          await run24hAutoResync(client);
        }
      } catch (err) {
        console.warn('[CharacterVerify] 24h auto-resync warning:', err.message);
      }
    }, 30 * 60 * 1000);
  }
}

export function handleMemberLeaveCleanup(member) {
  if (!member?.id) return;
  const removed = verifiedCharactersStore.remove(member.id);
  if (removed) {
    console.log(`👋 [CharacterVerify] Unlinked departing member ${member.user?.tag || member.id} (IGN: ${removed.ign}) — must re-verify on rejoin.`);
  }
}

// ============================================================================
// 6. Slash Command: /post-user-verify & WebUI REST APIs (Video Upload + Post/Update Card + Registry)
// ============================================================================
export async function handlePostUserVerifyCommand(interaction) {
  const config = configStore.get();
  const payload = buildUserVerifyPanelPayload(config, config.serverName || interaction.guild.name);
  const sent = await interaction.channel.send(payload);
  configStore.save({
    userVerifyChannelId: interaction.channel.id,
    userVerifyMessageId: sent.id
  });
  return interaction.reply({
    content: `AION 2 Character Verification card posted in <#${interaction.channel.id}>.`,
    flags: MessageFlags.Ephemeral
  });
}

export function handleUploadVerifyVideoApi(req, res) {
  try {
    const rawFileName = decodeURIComponent(req.headers['x-file-name'] || 'reference-video.mp4');
    const ext = path.extname(rawFileName).toLowerCase() || '.mp4';

    if (!ALLOWED_VIDEO_EXTS.has(ext)) {
      res.status(400).json({
        error: `Unsupported video format "${ext}". Please upload .mp4, .mov, .webm, or .m4v.`
      });
      req.resume();
      return;
    }

    const uploadsDir = path.join(ROOT_DIR, 'public', 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });

    const baseSafe = path
      .basename(rawFileName, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 40) || 'verify-reference';
    const finalFileName = `${baseSafe}-${Date.now()}${ext}`;
    const destPath = path.join(uploadsDir, finalFileName);

    let receivedBytes = 0;
    let aborted = false;
    const writeStream = fs.createWriteStream(destPath);

    req.on('data', (chunk) => {
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_UPLOAD_BYTES && !aborted) {
        aborted = true;
        writeStream.destroy();
        fs.unlink(destPath, () => {});
        res.status(413).json({
          error: 'Video file exceeds 50 MB limit. Please compress the clip or use a Video URL.'
        });
        req.destroy();
      }
    });

    req.pipe(writeStream);

    writeStream.on('finish', () => {
      if (aborted) return;
      const prevConfig = configStore.get();
      if (prevConfig.userVerifyUploadedVideo) {
        const oldDisk = resolveUploadedVideoDiskPath(prevConfig.userVerifyUploadedVideo);
        if (oldDisk && oldDisk !== destPath) fs.unlink(oldDisk, () => {});
      }

      const publicVideoPath = `/uploads/${finalFileName}`;
      const updatedConfig = configStore.save({ userVerifyUploadedVideo: publicVideoPath });
      console.log(`[CharacterVerify] Tutorial video uploaded: ${finalFileName} (${(receivedBytes / (1024 * 1024)).toFixed(2)} MB)`);
      res.json({
        success: true,
        videoPath: publicVideoPath,
        fileName: finalFileName,
        size: receivedBytes,
        config: updatedConfig
      });
    });

    writeStream.on('error', (err) => {
      if (aborted) return;
      aborted = true;
      fs.unlink(destPath, () => {});
      res.status(500).json({ error: `Failed to write video file: ${err.message}` });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export function handleDeleteVerifyVideoApi(req, res) {
  try {
    const config = configStore.get();
    if (config.userVerifyUploadedVideo) {
      const oldDisk = resolveUploadedVideoDiskPath(config.userVerifyUploadedVideo);
      if (oldDisk) fs.unlink(oldDisk, () => {});
    }
    const updatedConfig = configStore.save({ userVerifyUploadedVideo: '' });
    res.json({ success: true, config: updatedConfig });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function handlePostUserVerifyApi(req, res, { client }) {
  let channel = null;
  try {
    const guild = getActiveGuild(client);
    if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

    const { channelId, forceNew = false, ...overrides } = req.body || {};
    const savedConfig = configStore.save({
      ...overrides,
      ...(channelId ? { userVerifyChannelId: channelId } : {})
    });

    channel = await resolveChannel(guild, savedConfig.userVerifyChannelId, /user-verif/i);
    if (!channel) return res.status(400).json({ error: 'Please select a valid Verification Panel Channel first.' });

    const payload = buildUserVerifyPanelPayload(savedConfig, savedConfig.serverName || guild.name);
    const hasFile = Array.isArray(payload.files) && payload.files.length > 0;
    const expectedVideoFileName = hasFile ? payload.files[0].name : '';

    if (!forceNew) {
      const targetMsg = await findBotCardMessage(
        channel,
        savedConfig.userVerifyMessageId,
        (msg) => msg.components?.some(row => row.components?.some(c => c.customId === BTN_START_VERIFY_ID))
      );

      if (targetMsg) {
        const alreadyHasExpectedVideo = !hasFile || targetMsg.attachments?.some(a => a.name === expectedVideoFileName);
        const editPayload = alreadyHasExpectedVideo
          ? { embeds: payload.embeds, components: payload.components }
          : payload;

        await targetMsg.edit(editPayload);
        configStore.save({ userVerifyChannelId: channel.id, userVerifyMessageId: targetMsg.id });
        return res.json({
          success: true,
          updatedExisting: true,
          messageId: targetMsg.id,
          channelName: channel.name
        });
      }
    }

    const reqFlags = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
    if (hasFile) reqFlags.push(PermissionFlagsBits.AttachFiles);
    const missing = diagnoseChannelPermissions(channel, reqFlags);
    if (missing.length > 0) {
      return res.status(403).json({ error: `Maiev is missing [${missing.join(', ')}] in #${channel.name}.` });
    }

    const sent = await channel.send(payload);
    configStore.save({ userVerifyChannelId: channel.id, userVerifyMessageId: sent.id });
    return res.json({
      success: true,
      updatedExisting: false,
      messageId: sent.id,
      channelName: channel.name
    });
  } catch (err) {
    return res.status(500).json({ error: formatChannelPermissionError(channel, err) });
  }
}

export function registerVerifiedRegistryRoutes(app, { client }) {
  app.get('/api/verified-characters', (req, res) => {
    res.json({
      records: verifiedCharactersStore.getAllList(),
      lastAutoSyncAt: verifiedCharactersStore.getLastAutoSyncAt(),
      syncRunning: autoSyncRunning
    });
  });

  app.post('/api/verified-characters/:userId/sync', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });
      const result = await syncVerifiedMemberRecord(guild, req.params.userId, { forceBypassCache: true });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/verified-characters/:userId', (req, res) => {
    const removed = verifiedCharactersStore.remove(req.params.userId);
    if (!removed) return res.status(404).json({ error: 'Record not found.' });
    res.json({ success: true, removed });
  });

  app.post('/api/verified-characters/sync-all', (req, res) => {
    if (autoSyncRunning) {
      return res.json({ success: true, alreadyRunning: true, message: 'A background sync is already running.' });
    }
    run24hAutoResync(client).catch(err => console.error('[CharacterVerify] Manual sync-all error:', err));
    res.json({ success: true, started: true, message: 'Started gentle background sync for all verified members!' });
  });
}

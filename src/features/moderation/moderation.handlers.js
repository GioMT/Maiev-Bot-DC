import {
  ActionRowBuilder,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder
} from 'discord.js';
import { getActiveGuild } from '../../shared/discord-resolvers.js';
import { moderationStore } from './moderation.store.js';
import { buildModLogEmbed, buildWarningEmbed } from './moderation.embed.js';

export const MOD_WARN_SELECT_PREFIX = 'mod_warn_select:';

// Smart in-memory member fetch tracker so we pull all 573+ members without spamming Discord Gateway
let lastFullMemberFetchAt = 0;
let pendingMemberFetch = null;

export function invalidateMemberFetchCache() {
  lastFullMemberFetchAt = 0;
}

export async function ensureFullMemberCache(guild, forceRefresh = false) {
  if (!guild) return null;
  const now = Date.now();
  const nonBotCached = guild.members.cache.filter(m => !m.user?.bot).size;
  const needsFetch = forceRefresh
    || lastFullMemberFetchAt === 0
    || nonBotCached < Math.max(1, (guild.memberCount || 1) - 10)
    || (now - lastFullMemberFetchAt > 30000);

  if (!needsFetch) return guild.members.cache;

  if (!pendingMemberFetch) {
    pendingMemberFetch = guild.members.fetch()
      .then((fetched) => {
        lastFullMemberFetchAt = Date.now();
        return fetched;
      })
      .catch((err) => {
        console.warn('[Moderation] guild.members.fetch() failed, falling back to cache:', err.message);
        return guild.members.cache;
      })
      .finally(() => {
        pendingMemberFetch = null;
      });
  }

  return pendingMemberFetch;
}

export function canUseModeration(member, modConfig) {
  if (!member) return false;
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  if (member.permissions?.has(PermissionFlagsBits.ModerateMembers)) return true;
  if (member.permissions?.has(PermissionFlagsBits.KickMembers)) return true;
  if (member.permissions?.has(PermissionFlagsBits.BanMembers)) return true;

  const allowedRoles = modConfig?.moderatorRoleIds || [];
  if (allowedRoles.length > 0) {
    return member.roles?.cache?.some(r => allowedRoles.includes(r.id)) || false;
  }
  return false;
}

async function postModLogToDiscord(guild, logEntry) {
  try {
    const modConfig = moderationStore.getConfig();
    if (!modConfig.modLogChannelId || !guild) return;
    const logChannel = guild.channels.cache.get(modConfig.modLogChannelId)
      || await guild.channels.fetch(modConfig.modLogChannelId).catch(() => null);
    if (!logChannel || !logChannel.isTextBased()) return;

    const embed = buildModLogEmbed(logEntry);
    await logChannel.send({ embeds: [embed] });
  } catch (err) {
    console.warn('[Moderation] Failed to post mod log embed:', err.message);
  }
}

function serializeMember(m, botMember, warningCounts, ownerId) {
  const roles = m.roles.cache
    .filter(r => r.id !== m.guild.id)
    .sort((a, b) => b.position - a.position)
    .map(r => ({
      id: r.id,
      name: r.name,
      color: r.hexColor && r.hexColor !== '#000000' ? r.hexColor : '#99aab5',
      position: r.position,
      managed: Boolean(r.managed)
    }));

  const highestColoredRole = roles.find(r => r.color && r.color !== '#99aab5');
  const isOwner = m.id === ownerId;
  const timeoutUntil = m.communicationDisabledUntilTimestamp || null;
  const isTimedOut = Boolean(timeoutUntil && timeoutUntil > Date.now());

  return {
    id: m.id,
    username: m.user.username,
    tag: m.user.tag,
    globalName: m.user.globalName || '',
    displayName: m.displayName || m.user.globalName || m.user.username,
    nickname: m.nickname || '',
    avatarUrl: m.displayAvatarURL({ size: 64 }),
    joinedTimestamp: m.joinedTimestamp || null,
    createdTimestamp: m.user.createdTimestamp || null,
    highestRoleColor: highestColoredRole ? highestColoredRole.color : '#eef0f5',
    highestRolePosition: m.roles.highest?.position || 0,
    roles,
    isTimedOut,
    communicationDisabledUntilTimestamp: isTimedOut ? timeoutUntil : null,
    warningCount: warningCounts.get(m.id) || 0,
    isOwner,
    manageable: Boolean(!isOwner && m.manageable),
    kickable: Boolean(!isOwner && m.kickable),
    bannable: Boolean(!isOwner && m.bannable),
    moderatable: Boolean(!isOwner && m.moderatable)
  };
}

// ============================================================================
// 1. Discord Event: Reply + Prefix Warning Command (e.g. Reply + "!en-warning")
// ============================================================================
export function registerMessageWarningListener({ client }) {
  client.on('messageCreate', async (message) => {
    try {
      if (!message.guild || !message.member || message.author?.bot) return;
      const content = String(message.content || '').trim();
      if (!content) return;

      const modConfig = moderationStore.getConfig();
      const prefix = modConfig.prefix || '!';
      if (!content.startsWith(prefix)) return;

      const withoutPrefix = content.slice(prefix.length).trim();
      if (!withoutPrefix) return;

      const [rawCmd, ...restParts] = withoutPrefix.split(/\s+/);
      const template = moderationStore.findTemplate(rawCmd);
      if (!template) return; // Ignore unrelated prefix commands silently

      if (!canUseModeration(message.member, modConfig)) {
        return;
      }

      // Check if moderator replied to an offending message
      let targetMessage = null;
      let targetUser = null;
      if (message.reference?.messageId) {
        targetMessage = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (targetMessage?.author) {
          targetUser = targetMessage.author;
        }
      }

      // Fallback: check first user mention if not replying
      if (!targetUser && message.mentions?.users?.size > 0) {
        targetUser = message.mentions.users.first();
      }

      // Strip leading mention from custom note if user mentioned someone directly
      let customNote = restParts.join(' ').trim();
      if (targetUser && customNote.startsWith(`<@${targetUser.id}>`)) {
        customNote = customNote.replace(`<@${targetUser.id}>`, '').trim();
      } else if (targetUser && customNote.startsWith(`<@!${targetUser.id}>`)) {
        customNote = customNote.replace(`<@!${targetUser.id}>`, '').trim();
      }

      const warningCounts = moderationStore.getWarningCountsMap();
      const currentStrikes = targetUser ? (warningCounts.get(targetUser.id) || 0) : 0;
      const nextStrikes = template.countAsStrike ? currentStrikes + 1 : currentStrikes;

      const embed = buildWarningEmbed(template, {
        targetUser,
        customNote,
        strikeCount: nextStrikes
      });

      const payload = {
        content: (modConfig.mentionOffender && targetUser) ? `<@${targetUser.id}>` : undefined,
        embeds: [embed],
        allowedMentions: targetUser ? { users: [targetUser.id], repliedUser: modConfig.mentionOffender } : { parse: [] }
      };

      if (targetMessage) {
        await targetMessage.reply(payload);
      } else {
        await message.channel.send(payload);
      }

      if (modConfig.autoDeleteTrigger) {
        await message.delete().catch(() => null);
      }

      const logEntry = moderationStore.addLog({
        action: 'warn',
        targetId: targetUser?.id || '',
        targetTag: targetUser ? targetUser.tag : 'Channel Reminder',
        moderatorId: message.author.id,
        moderatorTag: message.author.tag,
        templateKey: template.key,
        reason: customNote || template.title,
        channelId: message.channel.id,
        channelName: message.channel.name || '',
        countAsStrike: Boolean(template.countAsStrike && targetUser)
      });

      await postModLogToDiscord(message.guild, logEntry);
    } catch (err) {
      console.error('[Moderation] Error handling prefix warning command:', err);
    }
  });

  // Warm up member cache on startup so all 573+ members are ready immediately
  client.once('ready', async () => {
    const guild = getActiveGuild(client);
    if (guild) {
      const fetched = await ensureFullMemberCache(guild, true);
      console.log(`👥 [Moderation] Preloaded ${fetched?.size || 0} server members for live roster.`);
    }
  });
}

// ============================================================================
// 2. Discord Context Menu: Right-Click Message -> Apps -> Send Maiev Warning
// ============================================================================
export async function handleSendWarningContextMenu(interaction) {
  const modConfig = moderationStore.getConfig();
  if (!canUseModeration(interaction.member, modConfig)) {
    return interaction.reply({
      content: '❌ You do not have permission to send Maiev moderation warnings.',
      flags: MessageFlags.Ephemeral
    });
  }

  const targetMessage = interaction.targetMessage;
  const templates = modConfig.templates || [];
  if (templates.length === 0) {
    return interaction.reply({
      content: '⚠️ No warning templates are configured yet. Add one in the Web Control Center → Moderation & Warnings tab.',
      flags: MessageFlags.Ephemeral
    });
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(`${MOD_WARN_SELECT_PREFIX}${interaction.channelId}:${targetMessage.id}`)
    .setPlaceholder('Choose a warning template to reply with...')
    .addOptions(
      templates.slice(0, 25).map(t => ({
        label: t.title.slice(0, 100),
        value: t.key,
        description: `${modConfig.prefix}${t.key} — ${t.message.slice(0, 75)}`
      }))
    );

  const row = new ActionRowBuilder().addComponents(select);
  return interaction.reply({
    content: `Select which warning to send as a direct reply to **${targetMessage.author?.tag || 'this message'}**:`,
    components: [row],
    flags: MessageFlags.Ephemeral
  });
}

export async function handleWarningSelectMenu(interaction) {
  const modConfig = moderationStore.getConfig();
  if (!canUseModeration(interaction.member, modConfig)) {
    return interaction.update({
      content: '❌ You do not have permission to send Maiev moderation warnings.',
      components: []
    });
  }

  const parts = interaction.customId.slice(MOD_WARN_SELECT_PREFIX.length).split(':');
  const [channelId, messageId] = parts;
  const selectedKey = interaction.values?.[0];
  const template = moderationStore.findTemplate(selectedKey);

  if (!template) {
    return interaction.update({
      content: `❌ Warning template \`${selectedKey}\` no longer exists.`,
      components: []
    });
  }

  const channel = interaction.guild.channels.cache.get(channelId)
    || await interaction.guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    return interaction.update({ content: '❌ Could not find target channel.', components: [] });
  }

  const targetMessage = await channel.messages.fetch(messageId).catch(() => null);
  const targetUser = targetMessage?.author || null;

  const warningCounts = moderationStore.getWarningCountsMap();
  const currentStrikes = targetUser ? (warningCounts.get(targetUser.id) || 0) : 0;
  const nextStrikes = template.countAsStrike ? currentStrikes + 1 : currentStrikes;

  const embed = buildWarningEmbed(template, {
    targetUser,
    strikeCount: nextStrikes
  });

  const payload = {
    content: (modConfig.mentionOffender && targetUser) ? `<@${targetUser.id}>` : undefined,
    embeds: [embed],
    allowedMentions: targetUser ? { users: [targetUser.id], repliedUser: modConfig.mentionOffender } : { parse: [] }
  };

  if (targetMessage) {
    await targetMessage.reply(payload);
  } else {
    await channel.send(payload);
  }

  const logEntry = moderationStore.addLog({
    action: 'warn',
    targetId: targetUser?.id || '',
    targetTag: targetUser ? targetUser.tag : 'Channel Reminder',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    templateKey: template.key,
    reason: template.title,
    channelId: channel.id,
    channelName: channel.name || '',
    countAsStrike: Boolean(template.countAsStrike && targetUser)
  });

  await postModLogToDiscord(interaction.guild, logEntry);

  return interaction.update({
    content: `✅ Sent **${template.title}** (\`${template.key}\`) replying directly to ${targetUser ? `<@${targetUser.id}>` : 'the message'}.`,
    components: []
  });
}

// ============================================================================
// 3. Slash Command: /warn (with Dynamic Template Autocomplete)
// ============================================================================
export async function handleWarnAutocomplete(interaction) {
  const focused = String(interaction.options.getFocused() || '').toLowerCase();
  const { templates } = moderationStore.getConfig();
  const matches = templates
    .filter(t => t.key.toLowerCase().includes(focused) || t.title.toLowerCase().includes(focused))
    .slice(0, 25)
    .map(t => ({
      name: `${t.key} — ${t.title}`.slice(0, 100),
      value: t.key
    }));
  await interaction.respond(matches).catch(() => null);
}

export async function handleWarnSlashCommand(interaction) {
  const modConfig = moderationStore.getConfig();
  if (!canUseModeration(interaction.member, modConfig)) {
    return interaction.reply({
      content: '❌ You do not have permission to use `/warn`.',
      flags: MessageFlags.Ephemeral
    });
  }

  const templateKey = interaction.options.getString('template', true);
  const targetUser = interaction.options.getUser('user', false);
  const customNote = interaction.options.getString('note', false) || '';

  const template = moderationStore.findTemplate(templateKey);
  if (!template) {
    return interaction.reply({
      content: `❌ Warning template \`${templateKey}\` was not found. Check your templates in the WebUI.`,
      flags: MessageFlags.Ephemeral
    });
  }

  const warningCounts = moderationStore.getWarningCountsMap();
  const currentStrikes = targetUser ? (warningCounts.get(targetUser.id) || 0) : 0;
  const nextStrikes = template.countAsStrike ? currentStrikes + 1 : currentStrikes;

  const embed = buildWarningEmbed(template, {
    targetUser,
    customNote,
    strikeCount: nextStrikes
  });

  await interaction.channel.send({
    content: (modConfig.mentionOffender && targetUser) ? `<@${targetUser.id}>` : undefined,
    embeds: [embed],
    allowedMentions: targetUser ? { users: [targetUser.id] } : { parse: [] }
  });

  const logEntry = moderationStore.addLog({
    action: 'warn',
    targetId: targetUser?.id || '',
    targetTag: targetUser ? targetUser.tag : 'Channel Reminder',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    templateKey: template.key,
    reason: customNote || template.title,
    channelId: interaction.channelId,
    channelName: interaction.channel?.name || '',
    countAsStrike: Boolean(template.countAsStrike && targetUser)
  });

  await postModLogToDiscord(interaction.guild, logEntry);

  return interaction.reply({
    content: `✅ Warning **${template.title}** posted in <#${interaction.channelId}>.`,
    flags: MessageFlags.Ephemeral
  });
}

// ============================================================================
// 4. WebUI REST API: Full Member Roster + Member Moderation + Warning Templates
// ============================================================================
export function registerModerationRoutes(app, { client }) {
  // GET /api/members - Full Live Server Member Roster (loads all 573+ members)
  app.get('/api/members', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const warningCounts = moderationStore.getWarningCountsMap();

      if (!guild) {
        const now = Date.now();
        return res.json({
          totalMembers: 3,
          fetchedAt: now,
          botHighestRolePosition: 99,
          members: [
            {
              id: '1',
              username: 'daevaplayer',
              tag: 'daevaplayer',
              globalName: 'DaevaPlayer',
              displayName: 'DaevaLegend',
              nickname: 'DaevaLegend',
              avatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png',
              joinedTimestamp: now - 1000 * 60 * 60 * 24 * 45,
              createdTimestamp: now - 1000 * 60 * 60 * 24 * 1200,
              highestRoleColor: '#2ecc71',
              highestRolePosition: 5,
              roles: [
                { id: '1559207325011677186', name: 'Elyos Fregion', color: '#337fd5', position: 5 },
                { id: '1559242680561569842', name: 'Compliant', color: '#2ecc71', position: 4 }
              ],
              isTimedOut: false,
              communicationDisabledUntilTimestamp: null,
              warningCount: 0,
              isOwner: false,
              manageable: true,
              kickable: true,
              bannable: true,
              moderatable: true
            },
            {
              id: '2',
              username: 'shadowwing',
              tag: 'shadowwing',
              globalName: 'ShadowWing',
              displayName: 'ShadowWing',
              nickname: 'ShadowWing',
              avatarUrl: 'https://cdn.discordapp.com/embed/avatars/1.png',
              joinedTimestamp: now - 1000 * 60 * 60 * 5,
              createdTimestamp: now - 1000 * 60 * 60 * 24 * 3,
              highestRoleColor: '#f59e0b',
              highestRolePosition: 3,
              roles: [
                { id: '1559238369089683567', name: 'Unverified', color: '#f59e0b', position: 3 }
              ],
              isTimedOut: false,
              communicationDisabledUntilTimestamp: null,
              warningCount: 1,
              isOwner: false,
              manageable: true,
              kickable: true,
              bannable: true,
              moderatable: true
            }
          ]
        });
      }

      const collection = await ensureFullMemberCache(guild, forceRefresh);
      const botMember = guild.members.me;
      const ownerId = guild.ownerId;

      const members = Array.from(collection.values())
        .filter(m => !m.user?.bot)
        .map(m => serializeMember(m, botMember, warningCounts, ownerId))
        .sort((a, b) => (b.joinedTimestamp || 0) - (a.joinedTimestamp || 0));

      return res.json({
        totalMembers: members.length,
        fetchedAt: Date.now(),
        botHighestRolePosition: botMember?.roles?.highest?.position || 0,
        members
      });
    } catch (err) {
      console.error('[Moderation] GET /api/members failed:', err);
      return res.status(500).json({ error: err.message || 'Failed to fetch server members.' });
    }
  });

  // GET /api/moderation/config
  app.get('/api/moderation/config', (req, res) => {
    res.json(moderationStore.getConfig());
  });

  // POST /api/moderation/config
  app.post('/api/moderation/config', (req, res) => {
    try {
      const updated = moderationStore.saveConfig(req.body || {});
      res.json({ success: true, config: updated });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/templates - Create or update a warning template
  app.post('/api/moderation/templates', (req, res) => {
    try {
      const { previousKey, ...tpl } = req.body || {};
      const saved = moderationStore.upsertTemplate(tpl, previousKey);
      res.json({ success: true, template: saved, config: moderationStore.getConfig() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // DELETE /api/moderation/templates/:key
  app.delete('/api/moderation/templates/:key', (req, res) => {
    try {
      moderationStore.deleteTemplate(req.params.key);
      res.json({ success: true, config: moderationStore.getConfig() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // GET /api/moderation/logs
  app.get('/api/moderation/logs', (req, res) => {
    const userId = req.query.userId ? String(req.query.userId) : '';
    const limit = req.query.limit ? Number(req.query.limit) : 60;
    res.json({ logs: moderationStore.getLogs({ userId, limit }) });
  });

  // GET /api/moderation/bans
  app.get('/api/moderation/bans', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.json({ bans: [] });

      const bans = await guild.bans.fetch({ limit: 100 });
      const list = Array.from(bans.values()).map(b => ({
        id: b.user.id,
        username: b.user.username,
        tag: b.user.tag,
        avatarUrl: b.user.displayAvatarURL({ size: 64 }),
        reason: b.reason || 'No reason provided'
      }));
      res.json({ bans: list });
    } catch (err) {
      res.status(400).json({ error: `Could not fetch bans: ${err.message}` });
    }
  });

  // DELETE /api/moderation/bans/:userId (Unban)
  app.delete('/api/moderation/bans/:userId', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const userId = req.params.userId;
      const reason = String(req.body?.reason || 'Unbanned via Maiev Web Control Center');
      const user = await guild.bans.remove(userId, reason);

      const logEntry = moderationStore.addLog({
        action: 'unban',
        targetId: userId,
        targetTag: user?.tag || userId,
        reason
      });
      await postModLogToDiscord(guild, logEntry);

      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/members/:userId/roles (Add or Remove Role)
  app.post('/api/moderation/members/:userId/roles', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const { action, roleId } = req.body || {};
      if (!roleId || !['add', 'remove'].includes(action)) {
        return res.status(400).json({ error: 'Specify action ("add" or "remove") and roleId.' });
      }

      const member = await guild.members.fetch(req.params.userId);
      const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId);
      if (!role) return res.status(404).json({ error: 'Role not found.' });

      if (action === 'add') {
        await member.roles.add(role, 'Added via Maiev Web Control Center');
      } else {
        await member.roles.remove(role, 'Removed via Maiev Web Control Center');
      }

      const logEntry = moderationStore.addLog({
        action: action === 'add' ? 'role_add' : 'role_remove',
        targetId: member.id,
        targetTag: member.user.tag,
        reason: `${action === 'add' ? 'Added' : 'Removed'} role @${role.name}`
      });
      await postModLogToDiscord(guild, logEntry);

      const warningCounts = moderationStore.getWarningCountsMap();
      const updatedMember = serializeMember(member, guild.members.me, warningCounts, guild.ownerId);
      res.json({ success: true, member: updatedMember });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/members/:userId/timeout (Mute / Unmute)
  app.post('/api/moderation/members/:userId/timeout', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const durationMinutes = Number(req.body?.durationMinutes || 0);
      const reason = String(req.body?.reason || '').trim() || 'Timed out via Maiev Web Control Center';
      const member = await guild.members.fetch(req.params.userId);

      if (durationMinutes <= 0) {
        await member.timeout(null, reason);
      } else {
        const ms = Math.min(durationMinutes * 60 * 1000, 28 * 24 * 60 * 60 * 1000);
        await member.timeout(ms, reason);
      }

      const logEntry = moderationStore.addLog({
        action: durationMinutes > 0 ? 'timeout' : 'untimeout',
        targetId: member.id,
        targetTag: member.user.tag,
        reason: durationMinutes > 0 ? `${durationMinutes}m — ${reason}` : reason
      });
      await postModLogToDiscord(guild, logEntry);

      const warningCounts = moderationStore.getWarningCountsMap();
      const updatedMember = serializeMember(member, guild.members.me, warningCounts, guild.ownerId);
      res.json({ success: true, member: updatedMember });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/members/:userId/nickname
  app.post('/api/moderation/members/:userId/nickname', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const nickname = req.body?.nickname ? String(req.body.nickname).trim().slice(0, 32) : null;
      const member = await guild.members.fetch(req.params.userId);
      await member.setNickname(nickname, 'Updated via Maiev Web Control Center');

      const logEntry = moderationStore.addLog({
        action: 'nickname',
        targetId: member.id,
        targetTag: member.user.tag,
        reason: nickname ? `Changed nickname to "${nickname}"` : 'Cleared server nickname'
      });
      await postModLogToDiscord(guild, logEntry);

      const warningCounts = moderationStore.getWarningCountsMap();
      const updatedMember = serializeMember(member, guild.members.me, warningCounts, guild.ownerId);
      res.json({ success: true, member: updatedMember });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/members/:userId/kick
  app.post('/api/moderation/members/:userId/kick', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const reason = String(req.body?.reason || '').trim() || 'Kicked via Maiev Web Control Center';
      const member = await guild.members.fetch(req.params.userId);
      const tag = member.user.tag;
      await member.kick(reason);
      invalidateMemberFetchCache();

      const logEntry = moderationStore.addLog({
        action: 'kick',
        targetId: req.params.userId,
        targetTag: tag,
        reason
      });
      await postModLogToDiscord(guild, logEntry);

      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/members/:userId/ban
  app.post('/api/moderation/members/:userId/ban', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const reason = String(req.body?.reason || '').trim() || 'Banned via Maiev Web Control Center';
      const deleteMessageSeconds = Math.min(Math.max(Number(req.body?.deleteMessageSeconds || 0), 0), 604800);
      const member = await guild.members.fetch(req.params.userId).catch(() => null);
      const tag = member?.user?.tag || req.params.userId;

      await guild.members.ban(req.params.userId, { reason, deleteMessageSeconds });
      invalidateMemberFetchCache();

      const logEntry = moderationStore.addLog({
        action: 'ban',
        targetId: req.params.userId,
        targetTag: tag,
        reason
      });
      await postModLogToDiscord(guild, logEntry);

      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/members/:userId/warn (Send warning from WebUI)
  app.post('/api/moderation/members/:userId/warn', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const { templateKey, channelId, sendDm, customNote } = req.body || {};
      const template = moderationStore.findTemplate(templateKey);
      if (!template) return res.status(404).json({ error: `Warning template "${templateKey}" not found.` });

      const member = await guild.members.fetch(req.params.userId);
      const warningCounts = moderationStore.getWarningCountsMap();
      const currentStrikes = warningCounts.get(member.id) || 0;
      const nextStrikes = template.countAsStrike ? currentStrikes + 1 : currentStrikes;

      const embed = buildWarningEmbed(template, {
        targetUser: member.user,
        customNote: String(customNote || '').trim(),
        strikeCount: nextStrikes
      });

      let deliveredChannel = null;
      if (channelId) {
        const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
        if (!ch || !ch.isTextBased()) return res.status(400).json({ error: 'Selected channel is invalid.' });
        await ch.send({
          content: `<@${member.id}>`,
          embeds: [embed],
          allowedMentions: { users: [member.id] }
        });
        deliveredChannel = ch;
      }

      let dmSent = false;
      if (sendDm || !channelId) {
        try {
          await member.send({ embeds: [embed] });
          dmSent = true;
        } catch (dmErr) {
          if (!channelId) {
            return res.status(400).json({ error: `Could not DM member (their DMs may be closed). Choose a channel instead.` });
          }
        }
      }

      const logEntry = moderationStore.addLog({
        action: 'warn',
        targetId: member.id,
        targetTag: member.user.tag,
        templateKey: template.key,
        reason: String(customNote || '').trim() || template.title,
        channelId: deliveredChannel?.id || '',
        channelName: deliveredChannel?.name || (dmSent ? 'Direct Message' : ''),
        countAsStrike: Boolean(template.countAsStrike)
      });
      await postModLogToDiscord(guild, logEntry);

      res.json({ success: true, dmSent, warningCount: nextStrikes });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // POST /api/moderation/bulk (Bulk Add Role / Remove Role / Timeout / Kick)
  app.post('/api/moderation/bulk', async (req, res) => {
    try {
      const guild = getActiveGuild(client);
      if (!guild) return res.status(503).json({ error: 'Bot is not connected to Discord.' });

      const { action, userIds, roleId, durationMinutes, reason } = req.body || {};
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'Select at least one member.' });
      }
      const cappedIds = userIds.slice(0, 50);
      const results = { succeeded: 0, failed: 0, errors: [] };

      for (const uid of cappedIds) {
        try {
          const member = await guild.members.fetch(uid);
          if (action === 'add_role' && roleId) {
            await member.roles.add(roleId, reason || 'Bulk role add via WebUI');
          } else if (action === 'remove_role' && roleId) {
            await member.roles.remove(roleId, reason || 'Bulk role remove via WebUI');
          } else if (action === 'timeout') {
            const ms = Math.min(Number(durationMinutes || 10) * 60 * 1000, 28 * 24 * 60 * 60 * 1000);
            await member.timeout(ms, reason || 'Bulk timeout via WebUI');
          } else if (action === 'kick') {
            await member.kick(reason || 'Bulk kick via WebUI');
          } else {
            throw new Error('Unsupported bulk action');
          }
          results.succeeded++;
        } catch (err) {
          results.failed++;
          results.errors.push(`${uid}: ${err.message}`);
        }
      }

      invalidateMemberFetchCache();
      res.json({ success: true, ...results });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
}

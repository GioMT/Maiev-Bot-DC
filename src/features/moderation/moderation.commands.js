import {
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder
} from 'discord.js';

export const MOD_CONTEXT_MENU_NAME = 'Send Maiev Warning';

export function buildModerationCommands() {
  const warnSlashCommand = new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Send a Maiev moderation warning embed using a configured template')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addStringOption(opt =>
      opt
        .setName('template')
        .setDescription('Warning template key (e.g. en-warning, hate-speech, trashtalk)')
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Optional member to mention in the warning')
        .setRequired(false)
    )
    .addStringOption(opt =>
      opt
        .setName('note')
        .setDescription('Optional extra note from the moderator')
        .setRequired(false)
    );

  const sendWarningContextMenu = new ContextMenuCommandBuilder()
    .setName(MOD_CONTEXT_MENU_NAME)
    .setType(ApplicationCommandType.Message)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers);

  return [warnSlashCommand, sendWarningContextMenu];
}

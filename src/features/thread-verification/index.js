import {
  PermissionFlagsBits,
  SlashCommandBuilder
} from 'discord.js';
import {
  BTN_OVERRIDE_PREFIX,
  BTN_START_VERIFY_ID,
  BTN_SYNC_PROFILE_ID
} from './thread-verify.embed.js';
import {
  handleDeleteVerifyVideoApi,
  handleManualOverrideButton,
  handleMemberLeaveCleanup,
  handleOverrideVerifyCommand,
  handlePostUserVerifyApi,
  handlePostUserVerifyCommand,
  handleStartVideoVerifyButton,
  handleSyncProfileButton,
  handleUploadVerifyVideoApi,
  handleVerifyThreadMessage,
  registerVerifiedRegistryRoutes,
  startVerificationSchedulers
} from './thread-verify.handlers.js';

export const threadVerificationFeature = {
  id: 'thread-verification',
  name: 'AION 2 Automated Character Verification',

  commands: [
    new SlashCommandBuilder()
      .setName('post-user-verify')
      .setDescription('Post the AION 2 Character Verification & Sync Profile card in this channel (Admin only)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder()
      .setName('override-verify')
      .setDescription('Manually verify a member (Admins & appointed Manual Override Roles)')
      .addUserOption(opt =>
        opt
          .setName('user')
          .setDescription('Discord member to verify')
          .setRequired(true)
      )
      .addStringOption(opt =>
        opt
          .setName('ign')
          .setDescription('In-game character name (leave blank to use their current Discord nickname)')
          .setRequired(false)
      )
      .addStringOption(opt =>
        opt
          .setName('legion')
          .setDescription('Optional Legion name override (auto-fetched from NCSoft if left blank)')
          .setRequired(false)
      )
      .addStringOption(opt =>
        opt
          .setName('reason')
          .setDescription('Optional reason or vouch note for staff audit log')
          .setRequired(false)
      )
  ],

  commandHandlers: {
    'post-user-verify': handlePostUserVerifyCommand,
    'override-verify': handleOverrideVerifyCommand
  },

  buttons: {
    [BTN_START_VERIFY_ID]: handleStartVideoVerifyButton,
    [BTN_SYNC_PROFILE_ID]: handleSyncProfileButton
  },

  buttonPrefixes: {
    [BTN_OVERRIDE_PREFIX]: handleManualOverrideButton
  },

  registerEvents({ client }) {
    client.on('messageCreate', handleVerifyThreadMessage);
    client.on('guildMemberRemove', handleMemberLeaveCleanup);
    client.once('ready', () => {
      startVerificationSchedulers(client);
    });
  },

  registerRoutes(app, context) {
    app.post('/api/upload-verify-video', handleUploadVerifyVideoApi);
    app.delete('/api/upload-verify-video', handleDeleteVerifyVideoApi);
    app.post('/api/post-user-verify', (req, res) => handlePostUserVerifyApi(req, res, context));
    registerVerifiedRegistryRoutes(app, context);
  }
};

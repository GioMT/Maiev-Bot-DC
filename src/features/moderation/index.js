import { buildModerationCommands, MOD_CONTEXT_MENU_NAME } from './moderation.commands.js';
import {
  handleSendWarningContextMenu,
  handleWarnAutocomplete,
  handleWarningSelectMenu,
  handleWarnSlashCommand,
  MOD_WARN_SELECT_PREFIX,
  registerMessageWarningListener,
  registerModerationRoutes
} from './moderation.handlers.js';

export const moderationFeature = {
  id: 'moderation',
  name: 'Member Moderation & Warning Commands',

  commands: buildModerationCommands(),

  commandHandlers: {
    warn: handleWarnSlashCommand,
    [MOD_CONTEXT_MENU_NAME]: handleSendWarningContextMenu
  },

  autocompletes: {
    warn: handleWarnAutocomplete
  },

  selectMenuPrefixes: {
    [MOD_WARN_SELECT_PREFIX]: handleWarningSelectMenu
  },

  registerEvents(context) {
    registerMessageWarningListener(context);
  },

  registerRoutes(app, context) {
    registerModerationRoutes(app, context);
  }
};

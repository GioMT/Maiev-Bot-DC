/**
 * Centralized Discord Interaction Router for Slash Commands, Buttons, and Modals.
 */
export class InteractionRouter {
  constructor() {
    this.commands = new Map();
    this.autocompletes = new Map();
    this.buttons = new Map();
    this.buttonPrefixes = [];
    this.selectMenus = new Map();
    this.selectMenuPrefixes = [];
    this.modals = new Map();
    this.modalPrefixes = [];
  }

  registerCommand(name, handler) {
    this.commands.set(name, handler);
  }

  registerAutocomplete(name, handler) {
    this.autocompletes.set(name, handler);
  }

  registerButton(customId, handler) {
    this.buttons.set(customId, handler);
  }

  registerButtonPrefix(prefix, handler) {
    this.buttonPrefixes.push({ prefix, handler });
  }

  registerSelectMenu(customId, handler) {
    this.selectMenus.set(customId, handler);
  }

  registerSelectMenuPrefix(prefix, handler) {
    this.selectMenuPrefixes.push({ prefix, handler });
  }

  registerModal(customId, handler) {
    this.modals.set(customId, handler);
  }

  registerModalPrefix(prefix, handler) {
    this.modalPrefixes.push({ prefix, handler });
  }

  mount(client, context) {
    client.on('interactionCreate', async (interaction) => {
      try {
        if (!interaction.guild || !interaction.member) return;

        // 1. Button Interactions
        if (interaction.isButton()) {
          const exactHandler = this.buttons.get(interaction.customId);
          if (exactHandler) {
            await exactHandler(interaction, context);
            return;
          }

          for (const { prefix, handler } of this.buttonPrefixes) {
            if (interaction.customId.startsWith(prefix)) {
              await handler(interaction, context);
              return;
            }
          }
          return;
        }

        // 1b. String Select Menu Interactions
        if (interaction.isStringSelectMenu()) {
          const exactSelect = this.selectMenus.get(interaction.customId);
          if (exactSelect) {
            await exactSelect(interaction, context);
            return;
          }

          for (const { prefix, handler } of this.selectMenuPrefixes) {
            if (interaction.customId.startsWith(prefix)) {
              await handler(interaction, context);
              return;
            }
          }
          return;
        }

        // 2. Modal Submissions
        if (interaction.isModalSubmit()) {
          const modalHandler = this.modals.get(interaction.customId);
          if (modalHandler) {
            await modalHandler(interaction, context);
            return;
          }

          for (const { prefix, handler } of this.modalPrefixes) {
            if (interaction.customId.startsWith(prefix)) {
              await handler(interaction, context);
              return;
            }
          }
          return;
        }

        // 3a. Autocomplete Interactions
        if (interaction.isAutocomplete()) {
          const autoHandler = this.autocompletes.get(interaction.commandName);
          if (autoHandler) {
            await autoHandler(interaction, context);
          }
          return;
        }

        // 3b. Slash Commands & Context Menu Commands (Apps -> Review Verification / Send Maiev Warning)
        if (interaction.isChatInputCommand() || interaction.isContextMenuCommand()) {
          const cmdHandler = this.commands.get(interaction.commandName);
          if (cmdHandler) {
            await cmdHandler(interaction, context);
          }
          return;
        }
      } catch (err) {
        console.error('Unhandled interaction error:', err);
      }
    });
  }
}


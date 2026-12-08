import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonStore } from './json-store.js';
import { eventBus } from '../event-bus.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
export const CONFIG_FILE = path.join(ROOT_DIR, 'config.json');
export const RUNTIME_CONFIG_FILE = path.join(ROOT_DIR, 'config.runtime.json');

export const DEFAULT_CONFIG = {
  autoJoinRoleIds: [],
  onboardedRoleId: process.env.ONBOARDED_ROLE_ID || '',
  ignRolesToAdd: [],
  ignRolesToRemove: [],
  rulesChannelId: process.env.RULES_CHANNEL_ID || '',
  rulesMessageId: '',
  verifyChannelId: process.env.VERIFY_CHANNEL_ID || '',
  verifyMessageId: '',
  rulesTitle: process.env.RULES_TITLE || '📜 Server Rules & Guidelines',
  rulesContent: process.env.RULES_CONTENT || (
    'Welcome to the community! Before proceeding, please review our core server rules:\n\n' +
    '**1. Respect Everyone** — Treat all members with courtesy and kindness. Zero tolerance for harassment, bullying, trolling, or starting unnecessary drama.\n' +
    '**2. No Discrimination or Hate Speech** — Do not use slurs, defamatory, or abusive language. Any discrimination based on race, sex, gender, or identity will lead to an immediate ban.\n' +
    '**3. No Threats or Intimidation** — Do not threaten, blackmail, or intimidate anyone on this server. Personal safety is strictly enforced.\n' +
    '**4. Keep Content Appropriate** — Keep discussions in the relevant channels. No NSFW, sexually explicit, graphic, or offensive content.\n' +
    '**5. No Illegal Content** — Sharing pirated materials, malicious links, malware, or any illegal content is strictly prohibited.\n' +
    '**6. No Advertisements or Spam** — Self-promotion, unsolicited advertising, and referral links are prohibited. Streamers may promote themselves in the designated promotion channel as long as it is related to the game. Offenders will be muted.\n' +
    '**7. Server Language Policy** — Speak in English as much as possible since we have international guild mate for community inclusivity and moderation.\n' +
    '**8. No Political or Religious Debates** — Political and religious discussions or arguments are prohibited on this server.\n' +
    '**9. Follow Game Terms of Service** — Respect game rules at all times. No exploits, account selling, botting, or unapproved third-party software.\n' +
    '**10. Listen to Staff** — Follow moderator instructions at all times and remain respectful to all staff and team members.\n\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    '**Next Step:** Click the button below to acknowledge the rules. You will receive the **[Compliant]** role, unlocking the **#identity-verification** channel where you can set your AION 2 In-Game Name with **Maiev**!'
  ),
  rulesFooter: process.env.RULES_FOOTER || 'Acknowledge the rules below to proceed',
  verifyTitle: process.env.VERIFY_TITLE || 'AION 2 IGN Setup',
  verifyContent: process.env.VERIFY_CONTENT || (
    'Welcome to **{server}**!\n\n' +
    'To proceed, please register your **AION 2 In-Game Name (IGN)**:\n\n' +
    '**How it works:**\n' +
    '1. Click the **"Set AION 2 IGN"** button below.\n' +
    '2. Enter your exact in-game character name.\n' +
    '3. Maiev will update your server nickname to your IGN, grant you access to more channels so you can interact with Fregion community.'
  ),
  verifyFooter: process.env.VERIFY_FOOTER || 'Maiev  • AION 2',
  welcomeTitle: process.env.WELCOME_TITLE || 'Welcome to {server}, {ign}!',
  welcomeContent: process.env.WELCOME_CONTENT || (
    'Your AION 2 IGN has been successfully registered as **{ign}**!\n\n' +
    'The exclusive community channels are now unlocked! You can now interact with the community.'
  ),
  welcomeFooter: process.env.WELCOME_FOOTER || '{server} • AION 2',
  welcomeAnnouncementChannelId: '',
  enableWelcomeAnnouncement: true,
  welcomeAnnouncementMessage: 'Welcome to **{server}**, {user}! Glad to have you here, Daeva!',
  serverName: process.env.SERVER_NAME || 'Asia Fregion',
  nationalityChannelId: process.env.NATIONALITY_CHANNEL_ID || '',
  nationalityTitle: '✨ Reaction Roles — Choose Your Roles',
  nationalityContent: '',
  nationalityFooter: 'React with an emoji below to toggle your role',
  nationalityMessageIds: [],
  nationalityRoles: [
    { code: 'ph', name: 'Philippines', emoji: '🇵🇭', roleId: '', category: 'Region' }
  ],
  userVerifyChannelId: '',
  userVerifyStaffChannelId: '',
  userVerifyMessageId: '',
  userVerifyReviewerRoleIds: [],
  userVerifyRolesToAdd: [],
  userVerifyRolesToRemove: [],
  verifyNewbieRoleId: '',
  verifyTargetRegion: 'as',
  verifyTargetServer: 'Fregion',
  verifyTargetFaction: 'Elyos',
  verifyMinCombatPower: 120000,
  verifyThreadExpiryValue: 30,
  verifyThreadExpiryUnit: 'minutes',
  verifyNicknameWithLegion: '{ign} [{legion}]',
  verifyNicknameNoLegion: '{ign}',
  verifyAutoAssignClassRole: true,
  verifyAutoResync24h: true,
  verifySwitchCooldownHours: 24,
  userVerifyButtonLabel: 'Verify Character',
  userVerifySyncButtonLabel: 'Sync Profile',
  userVerifyTitle: 'AION 2 Character Verification — Asia / Fregion',
  userVerifyContent: (
    'Welcome to **{server}**. To protect our faction\'s discussions and strategy channels, all members must verify ownership of an active **{faction} — {targetServer}** character.\n\n' +
    '**Requirements**\n' +
    '• Server: **Asia — {targetServer} ({faction})**\n' +
    '• Minimum Combat Power: **{minCp} CP**\n' +
    '• Your NCSoft character profile must be set to **Public** during verification.\n\n' +
    '**How to Verify**\n' +
    '1. Watch the short tutorial video attached above.\n' +
    '2. Click **Verify Character** below to open a private verification thread and receive your unique 1-time code (e.g. `MAIEV-7391`).\n' +
    '3. In AION 2, open **Snapshot Mode** on your **{targetServer} ({faction})** character and make sure **Customization Info is ENABLED** *(crucial — Style Shop upload will not work without this enabled)*.\n' +
    '4. Take a snapshot and upload it to the Style Shop — `aion2.plaync.com/en-us/styleshop/mine` -> **"Register My Style"** with your 1-time code (e.g. `MAIEV-7391`) in the **title**.\n' +
    '5. Open your uploaded post on `aion2.plaync.com/en-us/styleshop/mine`, select the style you registered, copy the **Style Shop link**, and paste it into your private thread before the timer expires.\n\n' +
    '**What to Expect**\n' +
    '• **On Approval:** Verification completes automatically in a few seconds. You will receive your **Verified** role and matching **Class** role, your Discord nickname will be updated to match your character and Legion, and you may delete your temporary Style Shop post immediately.\n' +
    '• **If Below {minCp} CP (New Players):** You will **not** be punished or blocked. Your character ownership is saved, and once you reach **{minCp} CP** you can simply click **Sync Profile** below to upgrade automatically—no need to repeat the Style Shop step.\n' +
    '• **If Verification Fails:** Maiev will explain the exact reason (missing code, private profile, wrong server, or wrong faction) so you can fix it and try again.\n' +
    '• **Already Verified?** Click **Sync Profile** anytime if you join, leave, or switch Legions to update your server nickname immediately. Your profile also auto-syncs every 24 hours.'
  ),
  userVerifyFooter: 'Automated NCSoft Verification • One character per Discord account',
  userVerifyVideoUrl: '',
  userVerifyUploadedVideo: '',
  userVerifyThreadTitle: 'Case #{case} — Character Verification ({user})',
  userVerifyThreadContent: (
    'Hello {user}, this private thread is only visible to you and Server Staff.\n\n' +
    '**Your 1-Time Verification Code:** `{code}`\n' +
    '**Session Expires:** {expiry}\n\n' +
    '**Next Steps:**\n' +
    '1. In AION 2, open **Snapshot Mode** on your **{targetServer} ({faction})** character and make sure **Customization Info is ENABLED** *(crucial — Style Shop upload will not work without this enabled)*.\n' +
    '2. Take a snapshot and upload it to the Style Shop — `aion2.plaync.com/en-us/styleshop/mine` -> **"Register My Style"** with **`{code}`** in the **title**.\n' +
    '3. Open your uploaded post on `aion2.plaync.com/en-us/styleshop/mine`, select the style you registered, copy the **Style Shop link**, and paste it directly into this thread before the timer expires.\n\n' +
    '*If you are already verified and switching main characters, completing this verification will automatically replace your previously linked character.*'
  ),
  userVerifySuccessTitle: 'Verification Approved',
  userVerifySuccessContent: (
    'Welcome to **{server}**, {user}! Your character has been verified directly via NCSoft.\n\n' +
    '• **Character:** `{ign}` (Lv. {level} {class})\n' +
    '• **Server / Faction:** {targetServer} ({faction})\n' +
    '• **Legion:** `{legion}`\n' +
    '• **Combat Power:** `{cp}`\n' +
    '• **Discord Nickname:** `{nickname}`\n\n' +
    'You may now delete your temporary Style Shop preset. Click **Sync Profile** in **#{channel}** anytime if your Legion changes. This thread will now be archived.'
  ),
  userVerifyBelowCpTitle: 'Character Confirmed — Combat Power Below Requirement',
  userVerifyBelowCpContent: (
    'Your character **`{ign}`** has been confirmed on **Asia — {targetServer} ({faction})**, but your current Combat Power (**`{cp}`**) is below the **`{minCp}`** requirement for full Verified access.\n\n' +
    '**What Happens Next:**\n' +
    '• Your character ownership is now saved to your Discord account.\n' +
    '• Keep leveling and gearing up — once you reach **`{minCp} CP`**, return to **#{channel}** and click **Sync Profile** to unlock full Verified access automatically (no need to repeat the Style Shop step).\n' +
    '• If an appointed Commander or Officer vouches for you, Staff may manually approve your verification.'
  ),
  userVerifyFailTitle: 'Verification Could Not Be Completed',
  userVerifyFailContent: (
    'We could not verify your submission for the following reason:\n' +
    '> **{reason}**\n\n' +
    '**How to Fix:**\n' +
    '• Make sure **`{code}`** is in the **title** of your Style Shop post.\n' +
    '• Ensure **Customization Info** was enabled in Snapshot Mode before uploading.\n' +
    '• Confirm you pasted an official `aion2.plaync.com` Style Shop link from **Asia — {targetServer} ({faction})**.\n' +
    '• Ensure your NCSoft character profile is set to **Public** temporarily.\n\n' +
    'You can paste a corrected link directly in this thread before it expires.'
  )
};

function buildSeedConfig() {
  let baseFromGitConfig = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
      if (raw.trim()) {
        baseFromGitConfig = JSON.parse(raw);
      }
    }
  } catch (err) {
    console.warn('⚠️ [ConfigStore] Could not parse baseline config.json:', err.message);
  }

  const seeded = {
    ...structuredClone(DEFAULT_CONFIG),
    ...baseFromGitConfig
  };

  // Self-heal on first runtime migration if a reference video already exists in public/uploads/
  if (!fs.existsSync(RUNTIME_CONFIG_FILE) && !seeded.userVerifyUploadedVideo) {
    try {
      const uploadsDir = path.join(ROOT_DIR, 'public', 'uploads');
      if (fs.existsSync(uploadsDir)) {
        const videoFiles = fs.readdirSync(uploadsDir)
          .filter(f => /\.(mp4|mov|webm|m4v)$/i.test(f))
          .map(f => ({
            name: f,
            mtimeMs: fs.statSync(path.join(uploadsDir, f)).mtimeMs
          }))
          .sort((a, b) => b.mtimeMs - a.mtimeMs);

        if (videoFiles.length > 0) {
          seeded.userVerifyUploadedVideo = `/uploads/${videoFiles[0].name}`;
        }
      }
    } catch (_) {}
  }

  return seeded;
}

const seedConfig = buildSeedConfig();
const store = new JsonStore(RUNTIME_CONFIG_FILE, seedConfig);

// One-time auto-migration: replace legacy "screen recording" video-verify instructions
// in config.runtime.json with the new AION 2 Style Shop + Snapshot Mode defaults,
// while preserving all saved channels, roles, and uploaded tutorial video.
(() => {
  const current = store.get();
  if (Number(current.verifyTemplateVersion || 0) >= 2) return;

  const mainText = String(current.userVerifyContent || '');
  const threadText = String(current.userVerifyThreadContent || '');
  const looksLegacyVideoVerify = (
    /screen recording/i.test(mainText) ||
    /screen recording/i.test(threadText) ||
    /^video verification/i.test(String(current.userVerifyTitle || '').trim())
  ) && !/styleshop/i.test(mainText);

  if (looksLegacyVideoVerify) {
    store.update({
      verifyTemplateVersion: 2,
      userVerifyTitle: DEFAULT_CONFIG.userVerifyTitle,
      userVerifyContent: DEFAULT_CONFIG.userVerifyContent,
      userVerifyFooter: DEFAULT_CONFIG.userVerifyFooter,
      userVerifyButtonLabel: DEFAULT_CONFIG.userVerifyButtonLabel,
      userVerifySyncButtonLabel: DEFAULT_CONFIG.userVerifySyncButtonLabel,
      userVerifyThreadTitle: DEFAULT_CONFIG.userVerifyThreadTitle,
      userVerifyThreadContent: DEFAULT_CONFIG.userVerifyThreadContent,
      userVerifySuccessTitle: DEFAULT_CONFIG.userVerifySuccessTitle,
      userVerifySuccessContent: DEFAULT_CONFIG.userVerifySuccessContent,
      userVerifyBelowCpTitle: DEFAULT_CONFIG.userVerifyBelowCpTitle,
      userVerifyBelowCpContent: DEFAULT_CONFIG.userVerifyBelowCpContent,
      userVerifyFailTitle: DEFAULT_CONFIG.userVerifyFailTitle,
      userVerifyFailContent: DEFAULT_CONFIG.userVerifyFailContent
    });
    console.log('🔄 [ConfigStore] Migrated legacy Video Verification embed texts to AION 2 Style Shop verification defaults.');
  } else {
    store.update({ verifyTemplateVersion: 2 });
  }
})();

// Persist initial runtime snapshot if existing Video Verify settings or uploaded video were found on disk
const hasExistingUserVerifySettings = Boolean(
  seedConfig.userVerifyUploadedVideo ||
  seedConfig.userVerifyChannelId ||
  seedConfig.userVerifyStaffChannelId ||
  (Array.isArray(seedConfig.userVerifyReviewerRoleIds) && seedConfig.userVerifyReviewerRoleIds.length > 0) ||
  (Array.isArray(seedConfig.userVerifyRolesToAdd) && seedConfig.userVerifyRolesToAdd.length > 0) ||
  (Array.isArray(seedConfig.userVerifyRolesToRemove) && seedConfig.userVerifyRolesToRemove.length > 0)
);
if (!fs.existsSync(RUNTIME_CONFIG_FILE) && hasExistingUserVerifySettings) {
  store.persist();
}

export const configStore = {
  get() {
    return store.get();
  },

  save(partialConfig) {
    const updated = store.update(partialConfig);
    eventBus.emit('config:updated', updated);
    return updated;
  }
};


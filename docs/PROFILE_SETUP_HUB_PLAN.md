# Plan: Gaming Hub Transformation — 3-Path `Profile Setup` (`#profile-setup`)

> [!NOTE]
> **Status:** Planning & Design Draft Only (No code modified yet).
> **Scope:** Upgrades **Tab 2 (`IGN Setup`)** into **`Profile Setup`** (`#profile-setup`), supporting **AION 2 Fregion Players**, **AION 2 Guests from other servers/regions**, and **Non-AION 2 Community / Other Games** members — while keeping Fregion War/Strategy channels 100% locked behind `@Fregion Verified`.

---

## 1. New `#profile-setup` Discord Embed & 3 Buttons

### Default Embed Text *(100% editable in WebUI)*
- **Title:** `Profile Setup — Choose Your Path`
- **Description:**
  > Welcome to **{server}**! Choose the option below that best fits you to unlock the right channels:
  >
  > **1. Fregion Player (Set AION 2 IGN)**
  > • Enter your exact Fregion character name to set your nickname and unlock public channels + **`#user-verify`** for full Fregion verification.
  >
  > **2. AION 2 Guest (Other Server / Region)**
  > • Playing AION 2 on another server or region? Enter your **Region**, **Server**, and **IGN** so Maiev can tag your profile (e.g., `MapleSyrup [NAE-FRE]`) and unlock public AION 2 & Gaming Hub channels.
  >
  > **3. Community / Other Games**
  > • Here to hang out or play other games? Click for instant access to public lounges, voice channels, and game role channels.
- **Footer:** `Maiev • Profile Setup — You can switch to Fregion Player anytime`

### Action Row (3 Buttons)
1. **`Fregion Player (Set IGN)`** *(Primary Blue — `btn_open_ign_modal`)*
2. **`AION 2 Guest`** *(Secondary Gray — `btn_open_guest_modal`)*
3. **`Community / Other Games`** *(Secondary Gray — `btn_join_community_hub`)*

---

## 2. Detailed Behavior for Each Path

```mermaid
flowchart TD
    A["Member clicks a button in #profile-setup"] --> B{"Which button?"}
    B -->|"1. Fregion Player (Set IGN)"| C1["Opens 1-Field Modal: IGN"]
    C1 --> D1["Sets nickname -> '{IGN}'<br/>Adds Fregion Unverified role(s)<br/>Removes Configured Role(s) (e.g. @Compliant)"]

    B -->|"2. AION 2 Guest"| C2["Opens 3-Field Modal:<br/>1) Region (LATAM, NAE, NAW, EU, ASIA)<br/>2) Server (FREGION, SIEL, AZPHEL...)<br/>3) IGN (e.g. MapleSyrup)"]
    C2 --> D2["Normalizes Region + First 3 Letters of Server<br/>Sets nickname -> 'MapleSyrup [NAE-FRE]'<br/>Adds Guest role(s) & Removes Configured Role(s)"]

    B -->|"3. Community / Other Games"| C3["Instant 1-Click (No Modal)"]
    C3 --> D3["Keeps existing Discord Display Name<br/>Adds Community role(s)<br/>Removes Configured Role(s) (e.g. @Compliant)"]
```

### Button 1: `Fregion Player (Set IGN)` *(Existing Flow — Preserved)*
- **Modal:** 1 text field (`AION 2 In-Game Name`).
- **Nickname:** `{IGN}` (until full Style Shop + NCSoft verification updates it to `{IGN} [{LEGION}]`).
- **Role Controls (WebUI):** Independent **Roles to Add** + **Roles to Remove** checklists (preserves your existing `ignRolesToAdd` & `ignRolesToRemove`).

### Button 2: `AION 2 Guest` *(New 3-Field Modal)*
- **Modal Inputs:**
  1. **Region** — `LATAM`, `NAE`, `NAW`, `EU`, `ASIA` *(smart normalizer also handles full names automatically: e.g., `NA East` → `NAE`, `NA West` → `NAW`, `Europe` → `EU`, `South America` / `SA` → `LATAM`, `Asia` → `ASIA`, `Korea` → `KR`, `Taiwan` → `TW`)*.
  2. **Server Name** — e.g., `FREGION`, `SIEL`, `AZPHEL`, `NEZEKAN`, `TRINIEL`, etc.
  3. **In-Game Name (IGN)** — e.g., `MapleSyrup`.
- **Automatic Nickname Formatter:**
  - Format: **`{IGN} [{Region}-{Server3}]`**
  - Extracts the **first 3 uppercase letters** of the Server Name (`FREGION` → `FRE`, `SIEL` → `SIE`, `AZPHEL` → `AZP`).
  - Examples:
    - Region `NAE`, Server `Fregion`, IGN `MapleSyrup` → **`MapleSyrup [NAE-FRE]`**
    - Region `EU`, Server `Siel`, IGN `ShadowWing` → **`ShadowWing [EU-SIE]`**
    - Region `LATAM`, Server `Azphel`, IGN `Kael` → **`Kael [LATAM-AZP]`**
  - **Discord 32-Character Safeguard:** If `{IGN} [{Region}-{Server3}]` exceeds 32 characters, Maiev cleanly trims the IGN portion so `[{Region}-{Server3}]` always remains intact and `member.setNickname()` never throws an error.
- **Role Controls (WebUI):** Independent **Roles to Add** + **Roles to Remove** checklists (`guestRolesToAdd`, `guestRolesToRemove`).

### Button 3: `Community / Other Games` *(New Instant 1-Click Entry)*
- **Interaction:** No modal required — instant ephemeral welcome message (pointing them to `#roles` / Game Picker channels).
- **Nickname:** Leaves their current Discord display name untouched.
- **Role Controls (WebUI):** Independent **Roles to Add** + **Roles to Remove** checklists (`communityRolesToAdd`, `communityRolesToRemove`).

---

## 3. Built-In Safeguards & Edge Cases

1. **Protect Already-Verified Fregion Members:**
   - If a member already has `@Fregion Verified` (from Tab 3 Character Verify) and accidentally clicks `AION 2 Guest` or `Community / Other Games`, Maiev will **not** overwrite their verified `IGN [LEGION]` nickname or strip their `@Fregion Verified` role — instead replying ephemerally that they are already verified on Fregion.
2. **Easy Upgrade Path:**
   - If an `@AION 2 Guest` or `@Community Member` later decides to join Fregion, clicking **`Fregion Player (Set IGN)`** seamlessly moves them onto the Fregion path (and if you include `@AION 2 Guest` / `@Community Member` in Button 1's *Roles to Remove*, Maiev cleans up their old guest role automatically).
3. **Optional Public Welcome Broadcast:**
   - Configurable toggle per button on whether completing `AION 2 Guest` or `Community / Other Games` should also trigger the Tab 4 Public Welcome announcement (or only trigger on first-time completion so switching paths doesn't double-welcome!).

---

## 4. WebUI Upgrades (**Tab 2: Profile Setup**)

Rename sidebar & Modules Hub tab from **IGN Setup** → **Profile Setup** and organize the left column cleanly:
- **Card 1: Target Channel & Main Panel Embed**
  - Target Channel (`#profile-setup`) + **Post Card** & **Update Active Card** buttons + `Deployed` badge.
  - Editable Main Embed Title, Description, and Footer.
- **Card 2: Path Buttons & Per-Button Role Rules** *(clean 3-subtab selector so the page stays uncluttered!)*
  - **Sub-tab 1 — `Button 1: Fregion Player`**
    - Editable Button Label (default: `Fregion Player (Set IGN)`)
    - **Roles to Add** checklist + **Roles to Remove** checklist
    - Editable Welcome / Completion Embed
  - **Sub-tab 2 — `Button 2: AION 2 Guest`**
    - Enable/Disable toggle + Editable Button Label (default: `AION 2 Guest`)
    - Live Nickname Format Preview (`MapleSyrup [NAE-FRE]`)
    - **Roles to Add** checklist + **Roles to Remove** checklist
    - Editable Ephemeral Completion Message
  - **Sub-tab 3 — `Button 3: Community / Other Games`**
    - Enable/Disable toggle + Editable Button Label (default: `Community / Other Games`)
    - **Roles to Add** checklist + **Roles to Remove** checklist
    - Editable Ephemeral Completion Message
- **Right Column: Live Discord Preview**
  - Shows the `#profile-setup` embed with all enabled buttons side-by-side in real time!

---

## 5. Files to Update (When Ready to Build)

- **Backend:**
  - `src/core/storage/config-store.js` & `src/features/status/index.js` — add `ignButtonLabel`, `enableGuestButton`, `guestButtonLabel`, `guestRolesToAdd`, `guestRolesToRemove`, `guestWelcomeMessage`, `enableCommunityButton`, `communityButtonLabel`, `communityRolesToAdd`, `communityRolesToRemove`, `communityWelcomeMessage`.
  - `src/features/verification/verify.embed.js` — render 1–3 buttons dynamically in the action row + format `{IGN} [{Region}-{Server3}]` helper.
  - `src/features/verification/verify.handlers.js` & `src/features/verification/index.js` — handle `btn_open_guest_modal`, `modal_guest_profile`, and `btn_join_community_hub` with per-button Add/Remove role logic and Verified-member protection.
- **Frontend:**
  - `public/index.html`, `public/js/tabs/verify-tab.js`, `public/js/tabs/header-telemetry.js`, `public/js/api.js`, `public/js/presets.js` — rename tab to **Profile Setup**, add 3-button sub-tab editors (each with Roles to Add & Roles to Remove checklists), and update live Discord preview.

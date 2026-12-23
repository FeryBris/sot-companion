<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  GAME_NAMES,
  confirmGameFolder,
  store,
  saveCloseToTray,
  saveGamePath,
  signInWithDiscord,
  signOutDiscord,
  ENABLED_GAMES,
  isRosterUploader,
  setAutoUpload,
  supports,
  sotAddonNames,
  findGameFolder,
} from '../store';
import { isWindows } from '../platform';
import * as api from '../api';
import { getVersion } from '@tauri-apps/api/app';
import PageHelp from '../components/PageHelp.vue';
import { availableUpdate, checkUpdate, installUpdate, updater } from '../updater';

const appVersion = ref('');
void getVersion().then((v) => (appVersion.value = v));

/** Time of the last update check ("14:05") - a clock time doesn't go stale
 *  while the page stays open, unlike "5 min ago". */
const checkedAt = computed(() =>
  updater.checkedAt
    ? new Date(updater.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : ''
);

const platformTab = ref<'windows' | 'linux'>(isWindows() ? 'windows' : 'linux');

/** The folder path for whichever tab is currently selected — not
 *  necessarily the OS actually running this build, since both tabs stay
 *  browsable/editable for reference either way. */
const currentTabGamePath = computed(() =>
  platformTab.value === 'windows' ? store.settings.gamePathWindows : store.settings.gamePathLinux
);

const gameName = computed(() => GAME_NAMES[store.settings.activeClient]);

const notFound = ref(false);
const finding = ref(false);

async function findFolder() {
  finding.value = true;
  try {
    notFound.value = !(await findGameFolder(true));
  } finally {
    finding.value = false;
  }
}

async function browseGameFolder() {
  let path = await api.pickGameFolder();
  if (!path) return;
  // Only checkable for this OS's own folder - a Linux path picked on
  // Windows (or the reverse) can't be inspected from here.
  const isThisOs = platformTab.value === (isWindows() ? 'windows' : 'linux');
  if (isThisOs) {
    const detected = await api.detectGameClient(path);
    if (detected?.client !== store.settings.activeClient &&
        !(await confirmGameFolder(path, detected?.client ?? null))) {
      return;
    }
    // Save the folder that holds Wow.exe (e.g. _forever_ when its parent
    // was picked) - addons install into that folder's Interface/AddOns.
    if (detected) path = detected.folder;
  }
  await saveGamePath(path, platformTab.value);
}

async function onCloseToTrayChange(e: Event) {
  await saveCloseToTray((e.target as HTMLInputElement).checked);
}

async function onNotificationsChange(e: Event) {
  store.settings = await api.setNotificationsOff(!(e.target as HTMLInputElement).checked);
}

</script>

<template>
  <div class="settings page">
    <div class="page-title">
      <h1>Settings</h1>
      <PageHelp title="Settings">
        <h3>Game folder</h3>
        <p>
          The {{ gameName }} folder that contains <code>Wow.exe</code>, <code>Interface</code> and
          <code>WTF</code>; SoT addons install into its <code>Interface/AddOns</code>. The folder
          window shows only folders, not <code>Wow.exe</code>: open the folder and select it.<template v-if="ENABLED_GAMES.length > 1"> Each game has
          its own folder: switch games at the top of the sidebar.</template>
        </p>
        <ul>
          <li>
            Forever on Windows: the <code>_forever_</code> folder inside your Battle.net install,
            usually <code>C:\Program Files (x86)\World of Warcraft\_forever_</code>.
          </li>
          <li v-if="ENABLED_GAMES.includes('wotlk')">
            WotLK on Windows: usually <code>C:\Program Files (x86)\World of Warcraft</code>.
          </li>
          <li>
            Linux: the folder inside your Wine prefix or Lutris install, e.g.
            <code>~/Games/world-of-warcraft/drive_c/Program Files (x86)/World of Warcraft</code>.
          </li>
        </ul>
        <h3>Discord account</h3>
        <p>
          Links your Discord identity, so your characters and logs go to your account on
          the guild website.
        </p>
        <h3>SoT Companion</h3>
        <p>Checks for its own updates every 30 minutes while it runs.</p>
      </PageHelp>
    </div>

    <section class="field">
      <label>{{ gameName }} game folder</label>

      <div class="platform-tabs">
        <button
          class="platform-tab"
          :class="{ active: platformTab === 'windows' }"
          @click="platformTab = 'windows'"
        >
          Windows
        </button>
        <button
          class="platform-tab"
          :class="{ active: platformTab === 'linux' }"
          @click="platformTab = 'linux'"
        >
          Linux
        </button>
      </div>

      <div class="platform-panel">
        <div class="row">
          <input class="path" type="text" readonly :value="currentTabGamePath ?? 'Not set'" />
          <button
            v-if="platformTab === (isWindows() ? 'windows' : 'linux')"
            class="btn"
            :disabled="finding"
            @click="findFolder"
          >
            Find
          </button>
          <button class="btn" @click="browseGameFolder">Browse...</button>
        </div>
        <p v-if="notFound" class="hint error">
          {{ gameName }} wasn't found in the usual places. Use Browse... to choose its folder.
        </p>
        <p class="hint">
          Find looks for {{ gameName }} where Battle.net and Steam usually install it. Or use
          Browse...: open the <code>_forever_</code> folder (the one with <code>Interface</code> and
          <code>WTF</code> in it) and click Select Folder. The window shows only folders, so you
          won't see <code>Wow.exe</code> there; that's fine. Picking
          <code>World of Warcraft</code> above it works too.
        </p>
      </div>
    </section>

    <section class="field">
      <label>Behavior</label>
      <label class="checkbox-row">
        <input
          type="checkbox"
          :checked="store.settings.closeToTray"
          @change="onCloseToTrayChange"
        />
        Hide to the system tray when closing the SoT Companion window
      </label>
      <label class="checkbox-row">
        <input
          type="checkbox"
          :checked="!store.settings.notificationsOff"
          @change="onNotificationsChange"
        />
        Desktop notifications: a raid I signed up for starts in 30 minutes, loot for my
        characters, EP changes
      </label>
    </section>

    <!-- Every automatic upload in one place (also on each Sync tab). -->
    <section v-if="supports('characterSync')" class="field">
      <label>Automatic uploads</label>
      <label class="checkbox-row">
        <input
          type="checkbox"
          :checked="!store.settings.autoUploadCharactersOff"
          @change="setAutoUpload('characters', ($event.target as HTMLInputElement).checked)"
        />
        Upload my characters when {{ sotAddonNames().characters }} saves them
      </label>
      <label v-if="isRosterUploader()" class="checkbox-row">
        <input
          type="checkbox"
          :checked="!store.settings.autoUploadRosterOff"
          @change="setAutoUpload('roster', ($event.target as HTMLInputElement).checked)"
        />
        Upload the guild roster when {{ sotAddonNames().roster }} saves it
      </label>
    </section>

    <section class="field">
      <label>Discord Account</label>
      <div v-if="store.settings.discordSignedIn" class="row discord-row">
        <img
          v-if="store.settings.discordAvatar"
          class="avatar"
          :src="store.settings.discordAvatar"
          alt=""
        />
        <span class="discord-name">Connected as {{ store.settings.discordUsername }}</span>
        <button class="btn" @click="signOutDiscord">Disconnect</button>
      </div>
      <div v-else class="row">
        <button class="btn accent" @click="signInWithDiscord">Sign in with Discord</button>
      </div>
      <p v-if="store.discordError" class="hint error">{{ store.discordError }}</p>
    </section>

    <section class="field">
      <label>SoT Companion</label>
      <div class="row">
        <span class="version-line">
          Version {{ appVersion }}
          <template v-if="updater.state === 'checking'"> · checking for updates…</template>
          <template v-else-if="availableUpdate"> · update {{ availableUpdate.version }} available</template>
          <template v-else-if="updater.checkError"> · couldn't check for updates</template>
          <template v-else-if="updater.checkedAt"> · up to date (checked at {{ checkedAt }})</template>
        </span>
        <button
          v-if="availableUpdate"
          class="btn accent"
          :disabled="updater.state === 'downloading'"
          @click="installUpdate"
        >
          {{ updater.state === 'downloading' ? `Updating ${updater.progress}%` : 'Update & Restart' }}
        </button>
        <button v-else class="btn" :disabled="updater.state === 'checking'" @click="checkUpdate">
          Check for updates
        </button>
      </div>
      <p v-if="updater.checkError" class="hint error">{{ updater.checkError }}</p>
      <p v-if="updater.installError" class="hint error">{{ updater.installError }}</p>
    </section>
  </div>
</template>

<style scoped>
/* Layout, fields, buttons, hints and checkboxes: page.css. */
.version-line {
  flex: 1;
  font-size: 13px;
  color: var(--text-dim);
}

.path {
  flex: 1;
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 9px 12px;
  color: var(--text);
  font-size: 13px;
  min-width: 0;
}

.path[readonly] {
  color: var(--text-dim);
}

.platform-tabs {
  display: flex;
  gap: 2px;
  margin-top: 10px;
}

.platform-tab {
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-bottom: none;
  color: var(--text-dim);
  border-radius: 6px 6px 0 0;
  padding: 6px 14px;
  font-size: 12px;
  font-weight: 500;
  position: relative;
  top: 1px;
}

.platform-tab:hover {
  color: var(--text);
}

.platform-tab.active {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-panel));
  border-color: var(--accent-dim);
  color: var(--accent-strong);
}

/* Sits flush under the tabs, sharing a subtle accent tint with whichever
 * tab is active so the two visually read as one connected piece. */
.platform-panel {
  background: color-mix(in srgb, var(--accent) 6%, transparent);
  border: 1px solid var(--accent-dim);
  border-radius: 0 8px 8px 8px;
  padding: 14px;
}

.platform-panel .row:first-child {
  margin-top: 0;
}








.discord-row {
  align-items: center;
}

.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  flex-shrink: 0;
}

.discord-name {
  flex: 1;
  font-size: 13px;
  color: var(--text);
}
</style>

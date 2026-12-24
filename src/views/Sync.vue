<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  GAME_NAMES,
  askToSignIn,
  goTo,
  guildSyncSnapshot,
  isRosterUploader,
  navigation,
  refreshInspectedGear,
  refreshMe,
  setAutoUpload,
  sotAddonStatus,
  store,
  logsAddonActive,
  supports,
  syncCharactersNow,
  syncRosterNow,
  withSignIn,
  sotAddonNames,
} from '../store';
import SyncLogsDialog from '../components/SyncLogsDialog.vue';
import RaidsSync from '../components/sync/RaidsSync.vue';
import LogsSync from '../components/sync/LogsSync.vue';
import type { SyncTab } from '../store';
import type { TalentsExport } from '../types';
import PageHelp from '../components/PageHelp.vue';
import { legacyByAccount } from '../legacy';

// Everything SoT Companion uploads to the website, one tab each with its
// upload state and progress: characters, the guild roster, raids (and EPGP)
// and boss fights. The other pages only show the data; their "Sync" button
// opens the tab here (owner, 2026-12-11).

// Characters: for an addon this PC actually has (installed, or data it has
// already saved).
const hasCharacterAddon = computed(
  () => sotAddonStatus(sotAddonNames().characters) === 'installed' || store.guildSyncData.length > 0
);
const hasLocalRoster = computed(() => (store.guildRoster?.members.length ?? 0) > 0);
const hasRosterAddon = computed(() => sotAddonStatus(sotAddonNames().roster) === 'installed' || hasLocalRoster.value);
// Guild roster: the council's (the site says who, GET /me). The guild master
// uploads it; other council members see its state on the site. A PC with a
// roster saved also gets it, so a guild master the site doesn't know yet
// learns why nothing is uploaded.
const hasRosterTab = computed(
  () =>
    store.settings.discordSignedIn &&
    (store.settings.isCouncil || store.settings.isGuildMaster || hasLocalRoster.value)
);
// Raids: officers (as the Raids page). Logs: Forever's boss fights.
const hasRaidsTab = computed(() => store.settings.isOfficer && supports('raids'));
// Only with SoT Logs switched on, like the Logs page itself.
const hasLogsTab = computed(
  () => supports('combatLogs') && store.settings.activeClient === 'forever' && logsAddonActive()
);
// Gear: other members' gear SoT_Guild (the guild master's) read by inspecting them (Forever).
const hasGearTab = computed(
  () => store.settings.activeClient === 'forever' && (store.inspectedGear?.members.length ?? 0) > 0
);
const visibleTabs = computed<SyncTab[]>(() => [
  ...(hasCharacterAddon.value ? (['characters'] as const) : []),
  ...(hasGearTab.value ? (['gear'] as const) : []),
  ...(hasRosterTab.value ? (['roster'] as const) : []),
  ...(hasRaidsTab.value ? (['raids'] as const) : []),
  ...(hasLogsTab.value ? (['logs'] as const) : []),
]);

const selectedTab = ref<SyncTab>('characters');
// The selected tab, or the first one there is when it went away.
const tab = computed<SyncTab | null>(() =>
  visibleTabs.value.includes(selectedTab.value) ? selectedTab.value : (visibleTabs.value[0] ?? null)
);
// Another page's "Sync" button asked for a tab (goTo('sync', tab)).
watch(
  () => navigation.syncTab,
  (asked) => {
    if (!asked) return;
    selectedTab.value = asked;
    navigation.syncTab = null;
  },
  { immediate: true }
);
const showSyncLogs = ref(false);
const gameName = computed(() => GAME_NAMES[store.settings.activeClient]);
const isForever = computed(() => store.settings.activeClient === 'forever');

// Re-render "5 min ago" labels once a minute.
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 60_000)));
onUnmounted(() => clearInterval(timer));

function ago(ms: number | null | undefined): string {
  if (!ms) return 'not yet';
  const minutes = Math.floor((now.value - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(ms).toLocaleString();
}

/** The addons save Lua time() - seconds, not milliseconds. */
function savedAgo(seconds: number | null | undefined): string {
  return seconds ? ago(seconds * 1000) : 'unknown';
}

const characters = computed(() =>
  [...store.guildSyncData].sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.name.localeCompare(b.name))
);
/** "Arms (tank) · 31 talents" from the addon's talents, or "—". */
const ROLES: Record<string, string> = { TANK: 'tank', HEALER: 'healer', DAMAGER: 'damage' };
function specLabel(talents: TalentsExport | null | undefined): string {
  if (!talents) return '—';
  const role = talents.role ? ROLES[talents.role] ?? talents.role.toLowerCase() : null;
  const spec = talents.first_tree ? (role ? `${talents.first_tree} (${role})` : talents.first_tree) : role;
  return spec ?? '—';
}
function talentCount(talents: TalentsExport | null | undefined): string {
  const selected = talents?.first_points?.selected;
  return selected?.length ? String(selected.length) : '—';
}
async function copyTalents(talents: TalentsExport | null | undefined) {
  const text = talents?.first_points?.importString;
  if (text) await navigator.clipboard.writeText(text);
}

const showAccounts = computed(() => new Set(store.guildSyncData.map((c) => c.account)).size > 1);
// Forever: one Legacy line per WoW account (legacy.ts), not a column.
const accountLegacies = computed(() => (isForever.value ? legacyByAccount(store.guildSyncData) : []));

// Gear tab: newest first, with what the site did with each on the last upload.
const inspected = computed(() =>
  [...(store.inspectedGear?.members ?? [])].sort((a, b) => b.inspectedAt - a.inspectedAt)
);
const lastGearUpload = computed(() => store.inspectedGear?.lastUpload ?? null);
function gearOnSite(name: string): { label: string; tone: string } {
  const upload = lastGearUpload.value;
  if (!upload || upload.error) return { label: '—', tone: 'dim' };
  if (upload.stored?.includes(name)) return { label: 'Uploaded', tone: 'done' };
  if (upload.kept?.includes(name)) return { label: 'Own gear is newer', tone: 'dim' };
  if (upload.unknown?.includes(name)) return { label: 'Not on the website', tone: 'failed' };
  return { label: '—', tone: 'dim' };
}
onMounted(() => void refreshInspectedGear());

const roster = computed(() => store.guildRoster);
const rosterOnline = computed(() => roster.value?.members.filter((m) => m.isOnline).length ?? 0);

// "Upload automatically" off: what the addon saved and isn't on the site yet.
const charactersPendingSince = computed(() => {
  if (!store.guildSyncData.length) return null;
  if (guildSyncSnapshot(store.guildSyncData) === store.charactersUploadedSnapshot) return null;
  return Math.max(...store.guildSyncData.map((c) => c.updatedAt ?? 0)) || null;
});
const rosterPendingSince = computed(() =>
  hasLocalRoster.value && roster.value!.updatedAt !== store.rosterUploadedUpdatedAt
    ? roster.value!.updatedAt || null
    : null
);

/** ISO time from the site, as "5 min ago". */
function isoAgo(iso: string | null | undefined): string {
  return iso ? ago(Date.parse(iso)) : 'unknown';
}
</script>

<template>
  <div class="sync page sync-panel">
    <div class="page-title">
      <h1>Sync</h1>
      <PageHelp title="Sync">
        <h3>What it does</h3>
        <p>
          SoT Companion reads what the SoT addons saved in your {{ gameName }} folder and uploads
          it to the guild website on its own whenever it changes, usually when you log in or out
          of a character. You don't need to do anything; <strong>Sync now</strong> uploads
          straight away.
        </p>
        <h3>Characters ({{ sotAddonNames().characters }})</h3>
        <p>
          Every guild character you play on this PC: level, class, rank and gear. The table shows
          what the addon saved last; the status line shows when it last reached the website.
        </p>
        <h3>Gear (inspected members)</h3>
        <p>
          Guild master: the guild members SoT_Guild inspected near you, with their spec, talents and gear, when
          and by whom. It's uploaded with your characters; the last column says what the website did
          with the gear. Click a talent count to copy the talent string.
        </p>
        <h3>Guild roster ({{ sotAddonNames().roster }})</h3>
        <p>
          The council's tab. Only the guild master's roster is uploaded - the website accepts it
          from them alone, and knows who that is from their character upload. Other council
          members see when the roster last reached the website. Raid roles and talent trees come
          from members' public notes ("tank", "heal", "prot", "resto", …).
        </p>
        <h3>Raids (SoT, SoT_EPGP)</h3>
        <p>
          Officers: the raids SoT recorded, one by one or <strong>Upload all</strong> with its
          progress, the dungeon groups it recorded (the website files them as dungeon runs), and
          SoT_EPGP's ledger. The Raids page shows them; its <strong>Sync</strong> opens this tab.
        </p>
        <h3>Logs (boss fights)</h3>
        <p>
          Forever's boss fights from your combat log: what's waiting or uploading and how far it
          got, <strong>Fetch older logs</strong> and <strong>Clean up</strong>. The Logs page
          shows the runs; its <strong>Sync</strong> opens this tab.
        </p>
        <h3>Upload automatically</h3>
        <p>
          On by default for each tab. Turned off, nothing is uploaded on its own: the tab shows
          what's waiting, and <strong>Sync now</strong> sends it.
        </p>
        <h3>Sync logs</h3>
        <p>Every upload attempt, including the ones that failed and why.</p>
        <p>You need to be signed in with Discord; nothing is uploaded before that.</p>
      </PageHelp>
    </div>

    <section v-if="!store.settings.discordSignedIn" class="field">
      <label>Not signed in</label>
      <p class="hint">Nothing is uploaded until you sign in with Discord.</p>
      <div class="row">
        <button
          class="btn accent"
          @click="askToSignIn('Sign in with Discord so your characters and the guild roster reach the website.')"
        >
          Sign in with Discord
        </button>
      </div>
    </section>

    <!-- Neither sync addon on this PC: nothing to show but the way to get them. -->
    <div v-if="!tab" class="empty">
      <p>
        No SoT sync addon is installed in your {{ gameName }} folder yet. {{ sotAddonNames().characters }} uploads
        your characters; the guild master also uses {{ sotAddonNames().roster }} for the roster.
      </p>
      <button class="btn accent" @click="goTo('addons')">Install SoT addons</button>
    </div>

    <div v-else class="tabs" role="tablist">
      <button
        v-if="hasCharacterAddon"
        class="tab"
        :class="{ active: tab === 'characters' }"
        role="tab"
        :aria-selected="tab === 'characters'"
        @click="selectedTab = 'characters'"
      >
        Characters
        <span class="tab-addon">{{ sotAddonNames().characters }}</span>
      </button>
      <button
        v-if="hasGearTab"
        class="tab"
        :class="{ active: tab === 'gear' }"
        role="tab"
        :aria-selected="tab === 'gear'"
        @click="selectedTab = 'gear'"
      >
        Gear
        <span class="tab-addon">Inspected members</span>
      </button>
      <button
        v-if="hasRosterTab"
        class="tab"
        :class="{ active: tab === 'roster' }"
        role="tab"
        :aria-selected="tab === 'roster'"
        @click="selectedTab = 'roster'"
      >
        Guild roster
        <span class="tab-addon">{{ sotAddonNames().roster }}</span>
      </button>
      <button
        v-if="hasRaidsTab"
        class="tab"
        :class="{ active: tab === 'raids' }"
        role="tab"
        :aria-selected="tab === 'raids'"
        @click="selectedTab = 'raids'"
      >
        Raids
        <span class="tab-addon">SoT · SoT_EPGP</span>
      </button>
      <button
        v-if="hasLogsTab"
        class="tab"
        :class="{ active: tab === 'logs' }"
        role="tab"
        :aria-selected="tab === 'logs'"
        @click="selectedTab = 'logs'"
      >
        Logs
        <span class="tab-addon">Boss fights</span>
      </button>
    </div>

    <RaidsSync v-if="tab === 'raids'" />
    <LogsSync v-else-if="tab === 'logs'" />

    <!-- Characters: SoT -->
    <div v-if="tab === 'characters'" class="tab-panel">
      <div class="status">
        <span v-if="store.guildSyncing" class="state busy">Uploading…</span>
        <span v-else-if="store.guildSyncError" class="state failed">Upload failed</span>
        <span v-else-if="store.guildLastSyncedAt" class="state done">Uploaded</span>
        <span v-else class="state idle">Waiting</span>
        <span class="detail">
          {{ store.guildSyncData.length }} character(s) · last upload {{ ago(store.guildLastSyncedAt) }}
        </span>
        <button
          :disabled="store.guildSyncing"
          class="btn sync-btn"
          @click="withSignIn('Sign in with Discord to upload your characters.', syncCharactersNow)"
        >
          {{ store.guildSyncError ? 'Retry' : 'Sync now' }}
        </button>
      </div>
      <p v-if="store.guildSyncError" class="hint error">{{ store.guildSyncError }}</p>
      <label class="checkbox-row">
        <input
          type="checkbox"
          :checked="!store.settings.autoUploadCharactersOff"
          @change="setAutoUpload('characters', ($event.target as HTMLInputElement).checked)"
        />
        Upload automatically when the addon saves
      </label>
      <p v-if="store.settings.autoUploadCharactersOff && charactersPendingSince" class="hint">
        Not uploaded yet: changed {{ savedAgo(charactersPendingSince) }}.
      </p>

      <p v-if="!characters.length" class="empty">
        No character data yet — log in to a guild character with {{ sotAddonNames().characters }} enabled. Each
        character you play on this PC appears here.
      </p>
      <!-- Legacy is per WoW account: one line each, not a column per character. -->
      <div v-if="characters.length && accountLegacies.length" class="legacy-lines">
        <p v-for="legacy in accountLegacies" :key="legacy.account" class="legacy-line">
          <span v-if="accountLegacies.length > 1" class="dim">{{ legacy.label }}: </span>
          Legacy: <strong>{{ legacy.points ?? '—' }}</strong> points
          <template v-if="legacy.trackLevel !== null">
            · Track {{ legacy.trackLevel }} / {{ legacy.trackMax ?? '?' }}</template>
          <template v-if="legacy.completed !== null">
            · {{ legacy.completed }} / {{ legacy.total ?? '?' }} achievements</template>
        </p>
      </div>
      <table v-if="characters.length" class="table">
        <thead>
          <tr>
            <th>Character</th>
            <th class="num">Level</th>
            <th>Class</th>
            <th>Guild rank</th>
            <th v-if="isForever">Spec</th>
            <th v-if="isForever" class="num" title="Talents chosen">Talents</th>
            <th v-if="isForever" class="num">Item level</th>
            <th v-if="isForever" class="num">Honor rank</th>
            <th v-if="isForever" class="num" title="Completed quests">Quests</th>
            <th v-if="showAccounts">Account</th>
            <th>Saved by the addon</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in characters" :key="`${c.account}:${c.name}`">
            <td class="name">{{ c.name }}</td>
            <td class="num">{{ c.level }}</td>
            <td>{{ c.class }}</td>
            <td>{{ c.guildRank ?? '—' }}</td>
            <td v-if="isForever">{{ specLabel(c.talents) }}</td>
            <td v-if="isForever" class="num">
              <button
                v-if="c.talents?.first_points?.importString"
                class="link-btn"
                title="Copy the talent string (paste it into the game's talent import)"
                @click="copyTalents(c.talents)"
              >
                {{ talentCount(c.talents) }}
              </button>
              <template v-else>{{ talentCount(c.talents) }}</template>
            </td>
            <td v-if="isForever" class="num">{{ c.averageItemLevel ?? '—' }}</td>
            <td v-if="isForever" class="num">
              {{ c.pvp?.rank != null ? `${c.pvp.rank} / ${c.pvp.rankMax ?? 14}` : '—' }}
            </td>
            <td v-if="isForever" class="num">{{ c.quests?.completed?.length ?? '—' }}</td>
            <td v-if="showAccounts">{{ c.account }}</td>
            <td class="dim">{{ savedAgo(c.updatedAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Gear: other guild members SoT inspected; uploaded with the characters. -->
    <div v-else-if="tab === 'gear'" class="tab-panel">
      <div class="status">
        <span v-if="store.guildSyncing" class="state busy">Uploading…</span>
        <span v-else-if="lastGearUpload?.error" class="state failed">Upload failed</span>
        <span v-else-if="lastGearUpload" class="state done">Uploaded</span>
        <span v-else class="state idle">Waiting</span>
        <span class="detail">
          {{ inspected.length }} member(s) · last upload {{ ago(lastGearUpload?.at) }}
          <template v-if="lastGearUpload && !lastGearUpload.error">
            · {{ lastGearUpload.stored?.length ?? 0 }} updated on the website</template>
        </span>
        <button
          :disabled="store.guildSyncing"
          class="btn sync-btn"
          @click="withSignIn('Sign in with Discord to upload gear.', syncCharactersNow)"
        >
          {{ lastGearUpload?.error ? 'Retry' : 'Sync now' }}
        </button>
      </div>
      <p v-if="lastGearUpload?.error" class="hint error">{{ lastGearUpload.error }}</p>
      <p class="hint">
        SoT_Guild inspects guild members near you (in your group, your target, the one under your mouse)
        once a day, out of combat, and saves their gear when you log out. It's uploaded with your
        characters, so the website also shows the gear of members who don't use SoT Companion. A
        member's own upload always wins. In game: <code>/sot inspect on</code> or <code>off</code>.
      </p>
      <p class="hint">
        Spec and talents are saved too when the game answers with them; click a talent count to copy
        the talent string. For now the website stores only the gear - talents follow once we know
        they're read correctly.
      </p>
      <p v-if="!inspected.length" class="empty">
        No members inspected yet - stand near a few guild members out of combat, then log out or
        /reload.
      </p>
      <table v-else class="table">
        <thead>
          <tr>
            <th>Member</th>
            <th class="num">Level</th>
            <th>Class</th>
            <th>Spec</th>
            <th class="num" title="Talents chosen">Talents</th>
            <th class="num">Item level</th>
            <th class="num">Items</th>
            <th>Seen</th>
            <th>Seen by</th>
            <th>Website</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in inspected" :key="m.name">
            <td class="name">{{ m.name }}</td>
            <td class="num">{{ m.level ?? '—' }}</td>
            <td>{{ m.class ?? '—' }}</td>
            <td>{{ specLabel(m.talents) }}</td>
            <td class="num">
              <button
                v-if="m.talents?.first_points?.importString"
                class="link-btn"
                title="Copy the talent string (paste it into the game's talent import)"
                @click="copyTalents(m.talents)"
              >
                {{ talentCount(m.talents) }}
              </button>
              <template v-else>{{ talentCount(m.talents) }}</template>
            </td>
            <td class="num">{{ m.averageItemLevel ?? '—' }}</td>
            <td class="num">{{ m.items.length }}</td>
            <td class="dim">{{ savedAgo(m.inspectedAt) }}</td>
            <td>{{ m.by ?? '—' }}</td>
            <td :class="gearOnSite(m.name).tone">{{ gearOnSite(m.name).label }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Guild roster: SoT_Guild. The guild master uploads it; other council
         members see its state on the site. -->
    <div v-else-if="tab === 'roster'" class="tab-panel">
      <!-- The guild master: uploads the roster this PC saved. -->
      <template v-if="isRosterUploader()">
        <div v-if="!hasRosterAddon" class="empty">
          <p>
            {{ sotAddonNames().roster }} isn't installed in your {{ gameName }} folder. It saves the guild roster on
            the guild master's client, and SoT Companion uploads it from there.
          </p>
          <button class="btn accent" @click="goTo('addons')">Install {{ sotAddonNames().roster }}</button>
        </div>
        <template v-else>
          <div class="status">
            <span v-if="store.guildRosterSyncing" class="state busy">Uploading…</span>
            <span v-else-if="store.guildRosterSyncError" class="state failed">Upload failed</span>
            <span v-else-if="store.guildRosterLastSyncedAt" class="state done">Uploaded</span>
            <span v-else class="state idle">Waiting</span>
            <span v-if="!hasLocalRoster" class="detail">No roster saved yet</span>
            <span v-else class="detail">
              {{ roster!.members.length }} member(s) · last upload
              {{ ago(store.guildRosterLastSyncedAt) }}
            </span>
            <button
              :disabled="store.guildRosterSyncing"
              class="btn sync-btn"
              @click="withSignIn('Sign in with Discord to upload the guild roster.', syncRosterNow)"
            >
              {{ !hasLocalRoster ? 'Check again' : store.guildRosterSyncError ? 'Retry' : 'Sync now' }}
            </button>
          </div>
          <p v-if="store.guildRosterSyncError" class="hint error">{{ store.guildRosterSyncError }}</p>
          <p v-else-if="store.guildRosterReadError" class="hint error">{{ store.guildRosterReadError }}</p>
          <label class="checkbox-row">
            <input
              type="checkbox"
              :checked="!store.settings.autoUploadRosterOff"
              @change="setAutoUpload('roster', ($event.target as HTMLInputElement).checked)"
            />
            Upload automatically when the addon saves
          </label>
          <p v-if="store.settings.autoUploadRosterOff && rosterPendingSince" class="hint">
            Not uploaded yet: changed {{ savedAgo(rosterPendingSince) }}.
          </p>

          <p v-if="!hasLocalRoster" class="empty">
            No guild roster yet. Log in as the guild master with {{ sotAddonNames().roster }} enabled - it saves the
            roster, and it's uploaded from here.
          </p>
          <dl v-else class="facts">
            <dt>Guild</dt>
            <dd>{{ roster!.guildName ?? '—' }}<span v-if="roster!.realm" class="dim"> · {{ roster!.realm }}</span></dd>
            <dt>Members</dt>
            <dd>{{ roster!.members.length }} <span class="dim">({{ rosterOnline }} online when saved)</span></dd>
            <dt>Saved by the addon</dt>
            <dd>{{ savedAgo(roster!.updatedAt) }}</dd>
          </dl>
        </template>
      </template>

      <!-- A roster on this PC, but the site doesn't know this account as the
           guild master: it learns that from the character upload. -->
      <template v-else-if="hasLocalRoster">
        <p class="hint error">
          The website only accepts the roster from the guild master, and it doesn't know this
          account is the guild master yet. Upload your characters first - the guild master's
          character tells it.
        </p>
        <div class="row">
          <button
            class="btn accent"
            :disabled="store.guildSyncing"
            @click="withSignIn('Sign in with Discord to upload your characters.', syncCharactersNow)"
          >
            Upload characters
          </button>
        </div>
      </template>

      <!-- Other council members: the roster's state on the site. -->
      <template v-else>
        <div class="status">
          <span v-if="store.siteRoster?.uploadedAt" class="state done">On the website</span>
          <span v-else class="state idle">Not uploaded yet</span>
          <span class="detail">
            <template v-if="store.siteRoster?.uploadedAt">
              Uploaded by the guild master<template v-if="store.siteRoster.uploadedBy">
                ({{ store.siteRoster.uploadedBy }})</template>
              {{ isoAgo(store.siteRoster.uploadedAt) }}
            </template>
            <template v-else>The guild master hasn't uploaded the roster yet</template>
          </span>
          <button class="btn sync-btn" @click="refreshMe(true)">Check again</button>
        </div>
        <p v-if="store.siteRoster?.readAt" class="hint">
          Read in the game {{ isoAgo(store.siteRoster.readAt) }}. Only the guild master uploads the
          roster; nothing to do here.
        </p>
        <div v-if="!hasRosterAddon" class="row">
          <button class="btn" @click="goTo('addons')">Install {{ sotAddonNames().roster }}</button>
        </div>
      </template>
    </div>

    <section class="field history">
      <label>History</label>
      <div class="row">
        <button class="btn" @click="showSyncLogs = true">View Sync Logs</button>
      </div>
    </section>

    <SyncLogsDialog v-if="showSyncLogs" @close="showSyncLogs = false" />
  </div>
</template>

<style scoped>
.intro {
  margin: -12px 0 18px;
  font-size: 13px;
  color: var(--text-dim);
  line-height: 1.5;
}

.tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 14px;
}

.tab {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: var(--text-dim);
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 600;
  margin-bottom: -1px;
}

.tab:hover {
  color: var(--text);
}

.tab.active {
  color: var(--text);
  border-bottom-color: var(--accent);
}

.tab-addon {
  font-size: 10px;
  font-weight: 500;
  color: var(--text-dim);
  letter-spacing: 0.02em;
}

.tab-panel {
  display: grid;
  gap: 10px;
  margin-bottom: 26px;
}

.legacy-lines {
  margin-bottom: 10px;
}

.legacy-line {
  font-size: 13px;
  margin: 0 0 4px;
}
</style>

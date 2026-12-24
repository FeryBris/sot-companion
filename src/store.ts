import { reactive } from 'vue'
import * as api from './api'
import { checkHomeNotifications, notifyReload, resetNotifications } from './notifications'
import { isWindows } from './platform'
import type {
  AddonEntry,
  AddonStateEntry,
  GameClient,
  GuildRosterData,
  SyncedCharacter,
  InspectedGear,
  InstalledState,
  Manifest,
  MyLootResponse,
  HomeOverview,
  Settings,
  SiteGuildRoster,
  SyncProgress,
} from './types'

export interface ConfirmRequest {
  title: string
  message: string
  confirmLabel: string
  danger: boolean
}

interface Store {
  settings: Settings
  /** The guild site's base URL, baked in at build time (see src-tauri/.env)
   *  and fetched once via get_api_base_url — not part of Settings since
   *  it's not player-editable. */
  apiBaseUrl: string
  manifest: Manifest | null
  installed: InstalledState | null
  /** Set when the last refreshInstalledState() call failed - installed
   *  itself is left at whatever it was before (not reset to null), same
   *  "don't flash to empty on a transient failure" reasoning as
   *  guildSyncData/guildRoster below. */
  installedError: string
  /** Explicit user overrides only; absence falls back to the category default. */
  addonEnabled: Record<string, boolean>
  loadingManifest: boolean
  manifestError: string
  /** When the manifest last came back from the site (ms) - "Updated 5 min
   *  ago" on Addons, and whether refreshStaleSiteData re-fetches it. */
  manifestFetchedAt: number | null
  syncing: boolean
  syncProgress: SyncProgress | null
  syncError: string
  discordError: string
  loaded: boolean
  guildSyncData: SyncedCharacter[]
  /** Other guild members' gear SoT read by inspecting them (Sync > Gear). */
  inspectedGear: InspectedGear | null
  guildSyncing: boolean
  guildSyncError: string
  guildLastSyncedAt: number | null
  /** Full guild roster from the SoT_Guild addon — unlike guildSyncData,
   *  not scoped to characters logged into on this WoW account. */
  guildRoster: GuildRosterData | null
  /** Set when the last refreshGuildRoster() call failed to read/parse the
   *  addon's SavedVariables file - guildRoster is left at whatever was last
   *  successfully read (see refreshGuildRoster's own comment for why:
   *  almost always a mid-write race, not a real "no data" state). */
  guildRosterReadError: string
  guildRosterSyncing: boolean
  guildRosterSyncError: string
  guildRosterLastSyncedAt: number | null
  /** What was last uploaded (auto or Sync now) - the Sync page says "Not
   *  uploaded yet" while the addon's data differs from it. */
  charactersUploadedSnapshot: string
  rosterUploadedUpdatedAt: number
  /** The site's latest roster upload (GET /me, refreshMe) - what council
   *  members who aren't the guild master see on the Guild roster tab. */
  siteRoster: SiteGuildRoster | null
  meFetchedAt: number | null
  /** GET /me answered this session. Until it has (an older site, offline),
   *  the roster works as before: a PC with a saved roster uploads it and the
   *  site decides. */
  meKnown: boolean
  /** The signed-in user's own characters' loot, grouped by raid. Not
   *  polled: re-fetched when Home is opened or the window comes back, once
   *  it's older than SITE_DATA_STALE_MS (refreshStaleSiteData). */
  myLoot: MyLootResponse | null
  /** Home's website overview (EPGP, latest awards, next / last raids) -
   *  refreshed like myLoot (refreshStaleSiteData). */
  homeOverview: HomeOverview | null
  homeOverviewLoading: boolean
  homeOverviewError: string
  /** New website data was written while the game ran: it shows after a /reload. */
  reloadHint: boolean
  homeOverviewFetchedAt: number | null
  myLootLoading: boolean
  myLootError: string
  myLootFetchedAt: number | null
}

export const store = reactive<Store>({
  settings: {
    gamePathWindows: null,
    gamePathLinux: null,
    closeToTray: true,
    addonEnabled: {},
    discordSignedIn: false,
    discordUsername: null,
    discordAvatar: null,
    isOfficer: false,
    isCouncil: false,
    isGuildMaster: false,
    notGuildMember: false,
    autoUploadCharactersOff: false,
    autoUploadFightsOff: false,
    notificationsOff: false,
    autoUploadRosterOff: false,
    verboseLogging: false,
    activeClient: 'forever',
    storedProfiles: {},
    clientChosen: false,
  },
  apiBaseUrl: '',
  manifest: null,
  installed: null,
  installedError: '',
  addonEnabled: {},
  loadingManifest: false,
  manifestError: '',
  manifestFetchedAt: null,
  syncing: false,
  syncProgress: null,
  syncError: '',
  discordError: '',
  loaded: false,
  guildSyncData: [],
  inspectedGear: null,
  guildSyncing: false,
  guildSyncError: '',
  guildLastSyncedAt: null,
  guildRoster: null,
  guildRosterReadError: '',
  guildRosterSyncing: false,
  guildRosterSyncError: '',
  guildRosterLastSyncedAt: null,
  charactersUploadedSnapshot: '',
  rosterUploadedUpdatedAt: 0,
  siteRoster: null,
  meFetchedAt: null,
  meKnown: false,
  myLoot: null,
  homeOverview: null,
  homeOverviewLoading: false,
  homeOverviewError: '',
  reloadHint: false,
  homeOverviewFetchedAt: null,
  myLootLoading: false,
  myLootError: '',
  myLootFetchedAt: null,
})

/** Active confirm-dialog request, rendered by <ConfirmDialog> mounted once at the app root. */
export const confirmState = reactive<{ request: ConfirmRequest | null }>({ request: null })
let pendingConfirmResolve: ((value: boolean) => void) | null = null

/** Shows the themed confirm modal and resolves once the user picks an option. */
function requestConfirm(request: ConfirmRequest): Promise<boolean> {
  // Only one confirm dialog can be active at a time; resolve any stale one as cancelled.
  pendingConfirmResolve?.(false)
  return new Promise((resolve) => {
    pendingConfirmResolve = resolve
    confirmState.request = request
  })
}

export function answerConfirm(value: boolean) {
  confirmState.request = null
  pendingConfirmResolve?.(value)
  pendingConfirmResolve = null
}

/** The app's pages (sidebar order). */
export type AppPage = 'home' | 'sync' | 'logs' | 'raids' | 'loot' | 'addons' | 'settings'

/** Which page is shown - here rather than in App.vue so an empty state on
 *  any page can send the user where the fix is (goTo). */
export const navigation = reactive<{ page: AppPage; syncTab: SyncTab | null }>({
  page: 'home',
  syncTab: null,
})

/** The Sync page's tabs: everything SoT Companion uploads is synced there;
 *  the other pages show the data (owner, 2026-12-11). */
export type SyncTab = 'characters' | 'gear' | 'roster' | 'raids' | 'logs'

/** Opens a page; `syncTab` picks the Sync page's tab ("Sync" on Raids opens
 *  Sync > Raids). */
export function goTo(page: AppPage, syncTab: SyncTab | null = null) {
  if (syncTab) navigation.syncTab = syncTab
  navigation.page = page
}

/** Whether the active game's SoT addon `name` is installed and current. */
/** The SoT addons' folder names in the active game: Forever's are SoT and
 *  SoT_Guild (they were SoTCharacterSync and SoTGuildSync, still WotLK's). */
export function sotAddonNames(): { characters: string; roster: string } {
  return store.settings.activeClient === 'forever'
    ? { characters: 'SoT', roster: 'SoT_Guild' }
    : { characters: 'SoTCharacterSync', roster: 'SoTGuildSync' }
}

/** An addon by its name in the list or by its folder (sotAddonNames). */
export function sotAddonStatus(name: string): 'missing' | 'installed' | 'unknown' {
  if (!store.installed) return 'unknown'
  const entry =
    store.installed.addons[name] ??
    Object.values(store.installed.addons).find((e) => e.files.includes(name))
  return entry && entry.filesPresent && !entry.disabled && !entry.deleted ? 'installed' : 'missing'
}

/** The "Sign in with Discord" modal, rendered by <SignInDialog> at the app
 *  root. Opened by an action that needs a sign-in, and when the site says the
 *  stored sign-in no longer works (docs/FOREVER_PLAN.md, SoT Companion, step 4). */
export const signInPrompt = reactive({ open: false, reason: '' })

export function askToSignIn(reason: string) {
  signInPrompt.reason = reason
  signInPrompt.open = true
}

export function closeSignInPrompt() {
  signInPrompt.open = false
}

/** An action that needs Discord: runs it when signed in, otherwise asks to
 *  sign in first (with `reason` saying what for) instead of doing nothing. */
export function withSignIn(reason: string, action: () => unknown) {
  if (store.settings.discordSignedIn) {
    action()
  } else {
    askToSignIn(reason)
  }
}

/** Matches api_error::SIGNED_OUT_PREFIX in the Rust side. */
const SIGNED_OUT_PREFIX = 'signed-out: '

/** Technical errors (the HTTP client's, the server's status lines) as a
 *  sentence a player can act on; null for the app's own readable messages,
 *  shown as they are. */
function plainError(text: string): string | null {
  const lower = text.toLowerCase()
  if (/error sending request|timed out|dns error|connection (refused|reset|closed)|tcp connect|certificate|error trying to connect/.test(lower)) {
    return "Couldn't reach the website - check your internet connection. It tries again on its own."
  }
  if (/error decoding|expected value at|eof while parsing|invalid type:/.test(lower)) {
    return 'The website sent an answer this app could not read. Try again later; if it keeps failing, update SoT Companion.'
  }
  const status = /^HTTP (\d{3}) while /.exec(text)
  if (status) {
    return Number(status[1]) >= 500
      ? 'The website had a problem. Try again in a while.'
      : 'The website refused it. The details are in the logs - tell an officer if it keeps happening.'
  }
  return null
}

/** A command's error as text for the UI: technical ones as a plain sentence,
 *  the raw text in the debug log (uploads are in Sync Logs too). When the
 *  site refused the stored Discord sign-in (Rust already forgot the token),
 *  the app is marked signed out and the sign-in modal opens - once, not for
 *  every failed request. */
export function errorText(e: unknown, context = 'ui'): string {
  const text = String(e).replace(/^Error: /, '')
  const plain = plainError(text)
  if (plain) {
    api.logClientEvent('error', context, text).catch(() => {})
    return plain
  }
  if (!text.startsWith(SIGNED_OUT_PREFIX)) return text
  const message = text.slice(SIGNED_OUT_PREFIX.length)
  if (store.settings.discordSignedIn) {
    store.settings.discordSignedIn = false
    askToSignIn(message.charAt(0).toUpperCase() + message.slice(1) + '.')
  }
  return message
}

let progressUnlisten: (() => void) | null = null
let discordPairedUnlisten: (() => void) | null = null
let discordPairErrorUnlisten: (() => void) | null = null
let guildDataChangedUnlisten: (() => void) | null = null
/** Home re-read every few minutes, so raid reminders come on time. */
let homeTimer: ReturnType<typeof setInterval> | null = null
const HOME_REFRESH_MS = 5 * 60 * 1000

const AUTO_SYNC_DEBOUNCE_MS = 60_000
let lastAutoSyncSnapshot = ''
let lastAutoSyncAt = 0

/** name:updatedAt pairs, sorted so member order never causes a spurious
 *  "changed" result — only real per-character data changes should. */
export function guildSyncSnapshot(data: typeof store.guildSyncData): string {
  return data
    .map((c) => `${c.name}:${c.updatedAt}`)
    .sort()
    .join('|')
}

/** Auto-syncs to the website when the local data actually changed since
 *  the last successful sync, debounced so a burst of gold/gear changes
 *  (e.g. vendoring during a raid) doesn't fire a request every poll tick.
 *  A failed attempt doesn't update the snapshot, so it's retried on the
 *  next poll once the debounce window passes. */
async function maybeAutoSyncGuildData() {
  if (!supports('characterSync')) return
  if (!store.settings.discordSignedIn) return
  if (store.settings.autoUploadCharactersOff) return
  if (store.guildSyncing) return

  const snapshot = guildSyncSnapshot(store.guildSyncData)
  if (snapshot === lastAutoSyncSnapshot) return
  if (Date.now() - lastAutoSyncAt < AUTO_SYNC_DEBOUNCE_MS) return

  lastAutoSyncAt = Date.now()
  await syncGuildDataToWeb()
  if (!store.guildSyncError) {
    lastAutoSyncSnapshot = snapshot
    store.charactersUploadedSnapshot = snapshot
    store.guildLastSyncedAt = Date.now()
  }
}

/** What each game supports so far - the one place that decides which parts
 *  of SoT Companion run for the active game (docs/FOREVER_PLAN.md, SoT Companion).
 *  Forever has its own addon list (the manifest is fetched per game) and
 *  character + roster sync (the Forever addons' own JSON). Still off for
 *  Forever: My Loot (no Forever raid loot yet).
 *  Forever's combat logs are its own view (ForeverLogs: fights cut by the
 *  ENCOUNTER markers, uploaded as they end). Raids (and EPGP) on Forever
 *  come from the SoT and SoT_EPGP addons. */
export const CLIENT_FEATURES = {
  wotlk: { addons: true, characterSync: true, myLoot: true, combatLogs: true, raids: true, loot: false, siteOverview: false },
  forever: { addons: true, characterSync: true, myLoot: false, combatLogs: true, raids: true, loot: true, siteOverview: true },
} as const satisfies Record<GameClient, Record<string, boolean>>

export type ClientFeature = keyof (typeof CLIENT_FEATURES)['wotlk']

/** The games the app offers (owner, 2026-12-05: WotLK hidden for now - its
 *  code stays for the merge of both games into one site). Rust's
 *  config::WOTLK_ENABLED matches it: it moves a WotLK setup to Forever and
 *  refuses switching back. One game = no game switch and no first-open picker. */
export const ENABLED_GAMES: GameClient[] = ['forever']

export const GAME_NAMES: Record<GameClient, string> = {
  wotlk: 'WotLK',
  forever: 'Forever',
}

export function supports(feature: ClientFeature): boolean {
  return CLIENT_FEATURES[store.settings.activeClient][feature]
}

/** Switches the whole Companion to the other game: the Rust side swaps the
 *  per-game settings and re-points its file watchers; everything read from
 *  the old game's folder or site is dropped and re-read for the new one. */
export async function switchClient(client: GameClient) {
  if (client === store.settings.activeClient || store.syncing) return
  store.settings = await api.setActiveClient(client)
  store.addonEnabled = { ...store.settings.addonEnabled }
  // Each game has its own guild site (Rust: config.rs).
  store.apiBaseUrl = await api.getApiBaseUrl()

  store.manifest = null
  store.installed = null
  store.installedError = ''
  store.manifestError = ''
  store.syncError = ''
  store.guildSyncData = []
  store.guildSyncError = ''
  store.guildRoster = null
  store.guildRosterReadError = ''
  store.guildRosterSyncError = ''
  store.myLoot = null
  store.myLootError = ''
  // Auto-sync bookkeeping belongs to the previous game's data.
  lastAutoSyncSnapshot = ''
  lastAutoRosterSyncedAt = 0
  store.charactersUploadedSnapshot = ''
  store.rosterUploadedUpdatedAt = 0
  store.siteRoster = null
  store.meFetchedAt = null
  store.meKnown = false

  await refreshManifest()
  void refreshAndAutoSyncGuild()
  void refreshMyLoot()
  void refreshHomeOverview()
}

/** The first-open picker's choice: the game SoT Companion opens with from
 *  now on (the sidebar switcher changes it later). Picking the game that is
 *  already active only records the choice. */
export async function chooseClient(client: GameClient) {
  // switchClient refuses mid-sync; the picker stays up until it can go through.
  if (store.syncing) return
  if (client !== store.settings.activeClient) {
    await switchClient(client)
  }
  if (!store.settings.clientChosen) {
    store.settings = await api.setActiveClient(client)
  }
  void findGameFolder()
}

/** The game path for whichever OS this is actually running on — same
 *  Windows/Linux split as the Rust side (Settings.game_path()), just
 *  determined client-side since the webview already knows its own OS. */
export function currentGamePath(): string | null {
  return isWindows() ? store.settings.gamePathWindows : store.settings.gamePathLinux
}

export async function init() {
  if (store.loaded) return
  store.settings = await api.getSettings()
  store.apiBaseUrl = await api.getApiBaseUrl()
  store.addonEnabled = { ...store.settings.addonEnabled }
  store.loaded = true

  progressUnlisten = await api.onSyncProgress((p) => {
    store.syncProgress = p
  })

  // The OS hands sot-companion://pair?code=... to the Rust side, not directly
  // to this webview, so the exchanged result arrives here as an event
  // instead of a normal invoke() response.
  discordPairedUnlisten = await api.onDiscordPaired((s) => {
    store.settings = s
    store.discordError = ''
    void refreshMe()
    void autoSyncGuild()
    void refreshMyLoot()
  void refreshHomeOverview()
    // The addon list depends on the player's rank (officer / GM addons).
    void refreshManifest()
  })
  discordPairErrorUnlisten = await api.onDiscordPairError((message) => {
    store.discordError = message
  })

  // Rust watches SoT.lua/SoT_Guild.lua directly (see
  // src-tauri/src/watcher.rs) and emits this the moment either actually
  // changes — no need to poll on a timer for something that only ever
  // changes on real WoW-side events.
  guildDataChangedUnlisten = await api.onGuildDataChanged(() => {
    void refreshAndAutoSyncGuild()
  })

  void findGameFolder()
  await refreshManifest()
  // Guild status first, so the roster auto-upload knows who's guild master.
  void refreshMe().then(() => refreshAndAutoSyncGuild())
  void refreshMyLoot()
  void refreshHomeOverview()
  homeTimer ??= setInterval(() => void refreshHomeOverview(), HOME_REFRESH_MS)
}

/** Fetches the signed-in user's own loot, grouped by raid — not polled
 *  (raid loot only changes after a raid night): refreshStaleSiteData
 *  re-fetches it when Home is shown, and My Loot has a Refresh link. */
export async function refreshMyLoot() {
  if (!supports('myLoot') || !store.settings.discordSignedIn) {
    store.myLoot = null
    store.myLootFetchedAt = null
    return
  }
  store.myLootLoading = true
  store.myLootError = ''
  try {
    store.myLoot = await api.getMyLoot()
    store.myLootFetchedAt = Date.now()
  } catch (e) {
    store.myLootError = errorText(e)
  } finally {
    store.myLootLoading = false
  }
}

/** Fetches Home's website overview (GET /home) - not polled, re-fetched
 *  when Home is shown once it's stale (refreshStaleSiteData). */
export async function refreshHomeOverview() {
  if (!supports('siteOverview') || !store.settings.discordSignedIn) {
    store.homeOverview = null
    store.homeOverviewFetchedAt = null
    return
  }
  store.homeOverviewLoading = true
  store.homeOverviewError = ''
  try {
    store.homeOverview = await api.getHomeOverview()
    store.homeOverviewFetchedAt = Date.now()
    checkHomeNotifications(store.homeOverview)
    void refreshAddonData()
  } catch (e) {
    store.homeOverviewError = errorText(e)
  } finally {
    store.homeOverviewLoading = false
  }
}

/** The website's data for the SoT addon (wishlists, tonight's signups):
 *  with every Home refresh. Quiet on failure -
 *  the game keeps the last file. */
export async function refreshAddonData() {
  if (!supports('siteOverview') || !store.settings.discordSignedIn || !currentGamePath()) return
  try {
    const written = await api.refreshAddonData()
    // The game reads the file at login and /reload only. Gone with the game.
    const running = await api.isGameRunning()
    if (written && running && !store.reloadHint) {
      store.reloadHint = true
      notifyReload()
    } else if (!running) {
      store.reloadHint = false
    }
  } catch (e) {
    console.warn('addon data:', errorText(e))
  }
}

/** Re-reads the SoT addon's SavedVariables snapshot, if any. */
export async function refreshGuildSyncData() {
  if (!supports('characterSync') || !currentGamePath()) {
    store.guildSyncData = []
    return
  }
  try {
    store.guildSyncData = await api.getGuildSyncData()
    void refreshInspectedGear()
  } catch (e) {
    // A parse failure here almost always means the file watcher fired
    // while WoW was still mid-write to SoT.lua (e.g. the big
    // flush on logout) and caught a truncated file — not a real "no data"
    // state. Keep whatever was last successfully read rather than
    // flashing the UI back to empty; the next file-changed event (or app
    // restart) will pick up the completed write.
    console.warn('Failed to read guild sync data, keeping last known data', e)
  }
}

/** Sync > Gear: the members SoT inspected and the site's last answer. */
export async function refreshInspectedGear() {
  if (store.settings.activeClient !== 'forever' || !currentGamePath()) {
    store.inspectedGear = null
    return
  }
  try {
    store.inspectedGear = await api.getInspectedGear()
  } catch (e) {
    console.warn('inspected gear:', errorText(e))
  }
}

async function syncGuildDataToWeb() {
  store.guildSyncing = true
  store.guildSyncError = ''
  try {
    await api.syncGuildDataToWeb()
    // A synced character links to the account: a guild character lets its
    // fights upload (GET /me clears notGuildMember, the queue starts).
    if (store.settings.notGuildMember) void refreshMe()
  } catch (e) {
    store.guildSyncError = errorText(e, 'sync_characters')
  } finally {
    store.guildSyncing = false
    void refreshInspectedGear()
  }
}

/** Re-reads the SoT_Guild addon's SavedVariables snapshot, if any. */
export async function refreshGuildRoster() {
  if (!supports('characterSync') || !currentGamePath()) {
    store.guildRoster = null
    store.guildRosterReadError = ''
    return
  }
  try {
    store.guildRoster = await api.getGuildRoster()
    store.guildRosterReadError = ''
  } catch (e) {
    // Same reasoning as refreshGuildSyncData above: a parse failure here
    // almost always means the file watcher caught SoT_Guild.lua
    // mid-write (e.g. the logout flush), not a real "no roster" state -
    // keep whatever was last successfully read rather than flashing the
    // whole roster to empty; the next file-changed event (or app restart)
    // will pick up the completed write.
    console.warn('Failed to read guild roster, keeping last known data', e)
    api.logClientEvent('warn', 'read_guild_roster', String(e)).catch(() => {})
    store.guildRosterReadError =
      `Couldn't read the roster ${sotAddonNames().roster} saved. It's read again the next time the addon saves.`
  }
}

let lastAutoRosterSyncAt = 0
let lastAutoRosterSyncedAt = 0

/** Characters before the roster, never both at once: the site accepts a
 *  roster only from the guild master's account, and which account that is
 *  comes from the character upload. On a fresh site (or a new sign-in) a
 *  roster sent first is refused. */
async function autoSyncGuild() {
  await maybeAutoSyncGuildData()
  // The site learns who the guild master is from the character upload: ask
  // again before giving up on a roster this PC has.
  if (store.settings.discordSignedIn && store.meKnown && !store.settings.isGuildMaster && (store.guildRoster?.members.length ?? 0) > 0) {
    await refreshMe(true)
  }
  await maybeAutoSyncGuildRoster()
}

/** Re-reads both addons' SavedVariables, then autoSyncGuild. */
async function refreshAndAutoSyncGuild() {
  await refreshGuildSyncData()
  await refreshGuildRoster()
  await autoSyncGuild()
}

/** Same debounced-auto-sync shape as maybeAutoSyncGuildData, but keyed off
 *  the roster snapshot's own `updatedAt` (a single timestamp for the whole
 *  roster, set whenever SoT_Guild re-saves) rather than a per-character
 *  join — there's no per-member identity to track here, just "has the
 *  addon written a newer snapshot than what we last sent". */
async function maybeAutoSyncGuildRoster() {
  if (!supports('characterSync')) return
  if (!store.settings.discordSignedIn) return
  if (store.settings.autoUploadRosterOff) return
  // Only the guild master's upload is accepted (the Guild roster tab says
  // "Upload your characters first" when the site doesn't know it yet).
  if (!isRosterUploader()) return
  if (store.guildRosterSyncing) return
  if (!store.guildRoster || store.guildRoster.members.length === 0) return

  if (store.guildRoster.updatedAt === lastAutoRosterSyncedAt) return
  if (Date.now() - lastAutoRosterSyncAt < AUTO_SYNC_DEBOUNCE_MS) return

  lastAutoRosterSyncAt = Date.now()
  const syncedUpdatedAt = store.guildRoster.updatedAt
  await syncGuildRosterToWeb()
  if (!store.guildRosterSyncError) {
    lastAutoRosterSyncedAt = syncedUpdatedAt
    store.rosterUploadedUpdatedAt = syncedUpdatedAt
    store.guildRosterLastSyncedAt = Date.now()
    void refreshMe()
  }
}

async function syncGuildRosterToWeb() {
  store.guildRosterSyncing = true
  store.guildRosterSyncError = ''
  try {
    await api.syncGuildRosterToWeb()
  } catch (e) {
    store.guildRosterSyncError = errorText(e, 'sync_guild_roster')
  } finally {
    store.guildRosterSyncing = false
  }
}

/** Sync page's "Sync now": re-read SoT's data and upload it
 *  right away, without the auto-sync debounce. A successful upload counts
 *  for auto-sync too, so the same snapshot isn't sent again a minute later. */
export async function syncCharactersNow() {
  if (store.guildSyncing) return
  await refreshGuildSyncData()
  await syncGuildDataToWeb()
  if (!store.guildSyncError) {
    lastAutoSyncSnapshot = guildSyncSnapshot(store.guildSyncData)
    store.charactersUploadedSnapshot = lastAutoSyncSnapshot
    store.guildLastSyncedAt = Date.now()
    // A first character upload can make this account the guild master.
    if (!store.settings.isGuildMaster) void refreshMe()
  }
}

/** Same as syncCharactersNow, for SoT_Guild's roster. */
export async function syncRosterNow() {
  if (store.guildRosterSyncing) return
  await refreshGuildRoster()
  // No roster on this PC is the normal case for everyone but the guild
  // master - not an error (it would flag the Sync page with a red dot).
  // The Sync page says "Waiting for the guild master's upload".
  if (!store.guildRoster || store.guildRoster.members.length === 0) {
    store.guildRosterSyncError = ''
    return
  }
  const updatedAt = store.guildRoster.updatedAt
  await syncGuildRosterToWeb()
  if (!store.guildRosterSyncError) {
    lastAutoRosterSyncedAt = updatedAt
    store.rosterUploadedUpdatedAt = updatedAt
    store.guildRosterLastSyncedAt = Date.now()
    void refreshMe()
  }
}

/** Who is signed in on the site (officer, council, guild master) and its
 *  latest roster upload. On sign-in, with the other site data once it's
 *  stale (refreshStaleSiteData) and after uploads that may change it. A
 *  failure keeps what was known (the next refresh tries again). */
let meRequest: Promise<void> | null = null
let meFailedAt = 0

export function refreshMe(force = false): Promise<void> {
  if (!store.settings.discordSignedIn) {
    store.siteRoster = null
    return Promise.resolve()
  }
  // One request at a time - sign-in, auto-sync and page refreshes often ask
  // at once. After a failure, wait as long as for stale data before the next
  // try (an older site without GET /me would otherwise be asked constantly).
  if (meRequest) return meRequest
  if (!force && meFailedAt && Date.now() - meFailedAt < SITE_DATA_STALE_MS) return Promise.resolve()

  meRequest = (async () => {
    try {
      const me = await api.fetchCompanionMe()
      store.settings = me.settings
      store.siteRoster = me.guildRoster
      store.meFetchedAt = Date.now()
      store.meKnown = true
      meFailedAt = 0
    } catch (e) {
      meFailedAt = Date.now()
      console.warn('Failed to read guild status from the site', e)
    } finally {
      meRequest = null
    }
  })()
  return meRequest
}

/** Whether this PC uploads the guild roster: the guild master's (GET /me),
 *  or - before the site has answered - any PC with a roster saved, as before. */
export function isRosterUploader(): boolean {
  return store.settings.isGuildMaster || (!store.meKnown && (store.guildRoster?.members.length ?? 0) > 0)
}

/** The Sync page's "Upload automatically" switch for a section; turning it
 *  on uploads what's waiting straight away. */
export async function setAutoUpload(section: 'characters' | 'roster' | 'fights', enabled: boolean) {
  store.settings = await api.setAutoUpload(section, enabled)
  if (enabled && section !== 'fights') void autoSyncGuild()
  // Fights waiting for the player go up too: on = everything syncs.
  if (enabled && section === 'fights') void api.uploadForeverFights().catch(() => {})
}

/** Opens the guild site's Discord sign-in in the system browser; the result
 *  comes back asynchronously via the discord-paired event, not this call. */
export async function signInWithDiscord() {
  store.discordError = ''
  try {
    await api.startDiscordLogin(store.apiBaseUrl)
  } catch (e) {
    store.discordError = String(e)
  }
}

export async function signOutDiscord() {
  try {
    store.settings = await api.clearDiscordLogin()
    resetNotifications()
    store.siteRoster = null
    store.meFetchedAt = null
    store.meKnown = false
    void refreshManifest()
  } catch (e) {
    store.discordError = String(e)
  }
}

/** Asks before saving a game folder that doesn't look like the active game's
 *  (detectGameClient) - picking the Forever folder for WotLK would install
 *  the wrong addons into it. */
export function confirmGameFolder(path: string, detected: GameClient | null): Promise<boolean> {
  const active = GAME_NAMES[store.settings.activeClient]
  const message =
    detected === null
      ? `No Wow.exe was found in\n${path}\n\nPick the _forever_ folder (the one with Interface and WTF in it), or World of Warcraft above it. The folder window doesn't show Wow.exe itself.`
      : `This looks like a ${GAME_NAMES[detected]} folder, but you are setting up ${active}:\n${path}`
  return requestConfirm({
    title: `${active} game folder`,
    message: `${message}\n\nUse it anyway?`,
    confirmLabel: 'Use Anyway',
    danger: true,
  })
}

/** Asks before the Forever Logs view's Clean up deletes the fights. */
export function confirmCleanUpFights(count: number): Promise<boolean> {
  return requestConfirm({
    title: 'Clean up fights',
    message: `Deletes the ${count} fight(s) not uploaded (waiting and ignored) from this PC. Fetch older logs can read your older log files again afterwards; fights already uploaded stay in the Uploaded list and aren't fetched again.`,
    confirmLabel: 'Delete',
    danger: true,
  })
}

export async function refreshManifest() {
  if (!supports('addons')) {
    // Without a manifest, sync does nothing - so
    // WotLK's addon list can never be installed into another game's folder.
    store.manifest = null
    store.installed = null
    store.manifestError = ''
    return
  }
  store.loadingManifest = true
  store.manifestError = ''
  try {
    store.manifest = await api.fetchManifest()
    store.manifestFetchedAt = Date.now()
    await refreshInstalledState()
  } catch (e) {
    store.manifestError = errorText(e)
  } finally {
    store.loadingManifest = false
  }
}

/** How old data from the website may get before it's fetched again on its
 *  own - often enough to never look stale, rarely enough that switching
 *  pages back and forth doesn't hammer the site. */
export const SITE_DATA_STALE_MS = 5 * 60 * 1000

function isStale(fetchedAt: number | null): boolean {
  return !fetchedAt || Date.now() - fetchedAt > SITE_DATA_STALE_MS
}

/**
 * Re-fetches the website data `page` shows, if it's older than
 * SITE_DATA_STALE_MS. Called when a page is opened and when the window
 * comes back (from the tray, or focus), so data from the site is never
 * days old just because the app sat in the tray. Each box still has its
 * own "Updated 5 min ago · Refresh" for an immediate one.
 */
export function refreshStaleSiteData(page: AppPage) {
  if (!store.loaded) return
  if (store.settings.discordSignedIn && isStale(store.meFetchedAt)) {
    void refreshMe()
  }
  if (page === 'home' && !store.myLootLoading && isStale(store.myLootFetchedAt)) {
    void refreshMyLoot()
  void refreshHomeOverview()
  }
  if (page === 'addons' && !store.loadingManifest && !store.syncing && isStale(store.manifestFetchedAt)) {
    void refreshManifest()
  }
}

/** Re-reads on-disk state (addon markers + WTF file hashes) against the current manifest. */
export async function refreshInstalledState() {
  if (!store.manifest || !currentGamePath()) {
    store.installed = null
    store.installedError = ''
    return
  }
  try {
    store.installed = await api.getInstalledState(store.manifest)
    store.installedError = ''
  } catch (e) {
    // Keep whatever was last successfully read rather than flashing the
    // whole addon list to "not installed" on a transient failure - the
    // error is still surfaced via installedError so it's not silent.
    store.installedError = errorText(e)
  }
}

/** Looks for the active game's folder in the usual install places and asks
 *  to use it (the folder window shows no files, so members got lost there).
 *  Returns false when none was found. On start it asks once per app run and
 *  only while no folder is set; Settings' Find button asks every time. */
export async function findGameFolder(fromSettings = false): Promise<boolean> {
  if (!fromSettings && (autoFindAsked || currentGamePath() || !store.settings.clientChosen)) return true
  autoFindAsked = true
  const client = store.settings.activeClient
  const found = (await api.findGameFolders()).filter((g) => g.client === client)
  if (!found.length) return false
  const game = GAME_NAMES[client]
  for (const { folder } of found) {
    const ok = await requestConfirm({
      title: `${game} game folder`,
      message: `${game} is installed here:\n${folder}\n\nUse this folder? SoT addons install into its Interface/AddOns.`,
      confirmLabel: 'Use This Folder',
      danger: false,
    })
    if (ok) {
      await saveGamePath(folder, isWindows() ? 'windows' : 'linux')
      return true
    }
  }
  return true
}
let autoFindAsked = false

export async function saveGamePath(path: string, platform: 'windows' | 'linux') {
  store.settings = platform === 'windows' ? await api.setGamePathWindows(path) : await api.setGamePathLinux(path)
  await refreshInstalledState()
  await refreshGuildSyncData()
}

export async function saveCloseToTray(enabled: boolean) {
  store.settings = await api.setCloseToTray(enabled)
}

export async function saveVerboseLogging(enabled: boolean) {
  store.settings = await api.setVerboseLogging(enabled)
}

/** Whether an addon should be active, applying category defaults when the user hasn't overridden it. */
export function isAddonWanted(addon: AddonEntry): boolean {
  if (addon.category === 'mandatory') return true
  const override = store.addonEnabled[addon.name]
  if (override !== undefined) return override
  return addon.category === 'recommended'
}

/** Whether a Forever SoT addon is switched on on the Addons page (or a dev
 *  copy); true when not known yet (no manifest, or the guild hasn't
 *  published it). WotLK: always. */
function foreverAddonActive(name: string, folder: string): boolean {
  if (store.settings.activeClient !== 'forever') return true
  const addon = store.manifest?.addons.find(
    (a) => a.name === name || !!store.installed?.addons[a.name]?.files.includes(folder),
  )
  if (!addon) return true
  return isAddonWanted(addon) || isDevCheckout(addon)
}

/** The Logs tab only makes sense with SoT Logs on: it turns the combat log on. */
export function logsAddonActive(): boolean {
  return foreverAddonActive('SoT Logs', 'SoT_Logs')
}

/** The Loot tab (standings, history, drops) reads SoT_EPGP's saved data,
 *  which only the council's officers have: only with SoT EPGP on. */
export function epgpAddonActive(): boolean {
  return foreverAddonActive('SoT EPGP', 'SoT_EPGP')
}

export function setAddonEnabled(name: string, enabled: boolean) {
  store.addonEnabled[name] = enabled
}

/** Names of other currently-enabled tracked addons that require `name` to function. */
export function getDependents(name: string): string[] {
  const target = store.installed?.addons[name]
  if (!target) return []
  const targetFolders = new Set(target.files.map((f) => f.toLowerCase()))
  const dependents: string[] = []
  for (const entry of Object.values(store.installed?.addons ?? {})) {
    if (entry.name === name || entry.disabled || entry.deleted) continue
    if (entry.dependencies.some((dep) => targetFolders.has(dep.toLowerCase()))) {
      dependents.push(entry.name)
    }
  }
  return dependents
}

function dependentWarning(name: string, verb: string): string {
  const dependents = getDependents(name)
  if (dependents.length === 0) return ''
  const plural = dependents.length === 1 ? 'requires' : 'require'
  const those = dependents.length === 1 ? 'that addon' : 'those addons'
  return `\n\n${dependents.join(', ')} ${plural} "${name}" to work. ${verb} it will likely break ${those} in-game.`
}

/** One themed confirm dialog for a disable action: always asks, and folds in
 *  a dependents warning when relevant instead of showing a second popup. */
export function confirmDisable(name: string): Promise<boolean> {
  const message = `Disable ${name}?${dependentWarning(name, 'Disabling')}\n\nIt will move to Interface/.DisabledAddons - you can re-enable it later.`
  return requestConfirm({ title: 'Disable addon', message, confirmLabel: 'Disable', danger: false })
}

/** One themed confirm dialog for moving an addon to Trash. */
export function confirmDelete(name: string): Promise<boolean> {
  const message = `Delete ${name}?${dependentWarning(name, 'Deleting')}\n\nIt will move to Interface/.DeletedAddons - restore it from Trash later, or delete it forever from there.`
  return requestConfirm({ title: 'Delete addon', message, confirmLabel: 'Delete', danger: true })
}

/** One themed confirm dialog for permanently purging a trashed addon — the actual point of no return. */
export function confirmDeleteForever(name: string): Promise<boolean> {
  const message = `Permanently delete ${name}?\n\nThis can't be undone - you'd need to sync it again (or reinstall it by hand, for a custom addon) to get it back.`
  return requestConfirm({ title: 'Delete forever', message, confirmLabel: 'Delete Forever', danger: true })
}

/** One themed confirm dialog for restoring a trashed addon when doing so
 *  requires permanently deleting whatever currently occupies its folder.
 *  `reason` is the raw message from a blocked restoreAddonNow call (already
 *  names the occupant) - shown as-is rather than re-parsed on this end. */
export function confirmRestoreEviction(reason: string): Promise<boolean> {
  const message = `${reason} - this can't be undone.\n\nContinue anyway?`
  return requestConfirm({ title: 'Restore addon', message, confirmLabel: 'Restore anyway', danger: true })
}

/** Immediate disable/enable for one addon (managed or custom) - moves its folder
 *  to/from Interface/.DisabledAddons right away, no Sync click needed. */
export async function setAddonDisabledNow(name: string, disabled: boolean) {
  if (!store.manifest) return
  try {
    store.installed = await api.setAddonDisabled(store.manifest, name, disabled)
  } catch (e) {
    store.syncError = errorText(e)
  }
}

/** Immediate move-to-Trash for one addon (managed or custom) - recoverable via restoreAddonNow. */
export async function deleteAddonNow(name: string) {
  if (!store.manifest) return
  try {
    store.installed = await api.deleteAddon(store.manifest, name)
  } catch (e) {
    store.syncError = errorText(e)
  }
}

/** Permanently purges a trashed addon - the actual point of no return. */
export async function deleteAddonForeverNow(name: string) {
  if (!store.manifest) return
  try {
    store.installed = await api.deleteAddonForever(store.manifest, name)
  } catch (e) {
    store.syncError = errorText(e)
  }
}

/** Moves a trashed addon back to Interface/AddOns. Rejects with the
 *  occupant's name (not a generic Error) if `force` is false and something
 *  else currently owns its folder, so the caller can show
 *  confirmRestoreEviction and retry with force: true. */
export async function restoreAddonNow(name: string, force = false) {
  if (!store.manifest) return
  try {
    store.installed = await api.restoreAddon(store.manifest, name, force)
  } catch (e) {
    store.syncError = errorText(e)
    throw e
  }
}

export async function syncNow() {
  if (!store.manifest) return
  store.syncing = true
  store.syncError = ''
  store.syncProgress = null
  try {
    const result = await api.runSync(store.manifest, store.addonEnabled)
    // run_sync only rejects on a whole-command failure (e.g. can't create
    // a directory) — a single addon/WTF file failing (bad checksum, a
    // dead download URL) is reported per-item in these `failed` arrays
    // instead, so it has to be checked explicitly or it's silently lost.
    const failed = [...result.addons.failed, ...result.wtfFiles.failed]
    if (failed.length > 0) {
      store.syncError = failed.map(([name, reason]) => `${name}: ${reason}`).join('; ')
    }
    await refreshInstalledState()
  } catch (e) {
    store.syncError = errorText(e)
  } finally {
    store.syncing = false
    store.syncProgress = null
  }
}

/** Compares dotted versions ("0.9.0" vs "0.4.1") part by part as numbers;
 *  null when either has a part that isn't a number (can't tell). */
export function compareVersions(a: string, b: string): number | null {
  const pa = a.trim().replace(/^v/i, '').split('.')
  const pb = b.trim().replace(/^v/i, '').split('.')
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number(pa[i] ?? '0')
    const y = Number(pb[i] ?? '0')
    if (Number.isNaN(x) || Number.isNaN(y)) return null
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/** The installed (or last installed) version is newer than the site's: a
 *  sync leaves it alone rather than "updating" to an older one (sync.rs
 *  does the same) - e.g. an addon replaced by a newer one the site doesn't
 *  offer yet. */
export function isNewerInstalled(addon: AddonEntry, installed: AddonStateEntry | undefined): boolean {
  return !!installed && compareVersions(installed.version, addon.version) === 1
}

/** A sync would download this addon. */
/** The addon's folder is a git checkout - the developer's working copy, never installed over. */
export function isDevCheckout(addon: AddonEntry): boolean {
  return !!store.installed?.devCheckouts?.includes(addon.name)
}

function needsDownload(addon: AddonEntry, installed: AddonStateEntry | undefined): boolean {
  if (isDevCheckout(addon) || isNewerInstalled(addon, installed)) return false
  return !installed || installed.disabled || !installed.filesPresent || installed.sha256 !== addon.sha256
}

/** Total items a sync would touch — downloads AND addons just waiting to be
 *  moved to .DisabledAddons after being unchecked. Drives whether the bar
 *  offers its update button; not what the "Update (N)" button label should show,
 *  since "update" is misleading for an addon the user asked to turn off
 *  (see pendingUpdateCount). */
export function pendingCount(): number {
  if (!store.manifest || !store.installed) return 0
  let count = 0
  for (const addon of store.manifest.addons) {
    const installed = store.installed.addons[addon.name]
    if (isAddonWanted(addon)) {
      if (needsDownload(addon, installed)) {
        count++
      }
    } else if (installed && !installed.disabled) {
      count++
    }
  }
  for (const wtf of store.manifest.wtfFiles) {
    const hash = store.installed.wtfFiles[wtf.name]
    if (!hash || hash !== wtf.sha256) {
      count++
    }
  }
  return count
}

/** Same as pendingCount, but only items that actually need downloading —
 *  excludes unchecked addons pending a disable, which aren't an "update"
 *  even though a sync is still needed to move their files. */
export function pendingUpdateCount(): number {
  if (!store.manifest || !store.installed) return 0
  let count = 0
  for (const addon of store.manifest.addons) {
    if (!isAddonWanted(addon)) continue
    const installed = store.installed.addons[addon.name]
    if (needsDownload(addon, installed)) {
      count++
    }
  }
  for (const wtf of store.manifest.wtfFiles) {
    const hash = store.installed.wtfFiles[wtf.name]
    if (!hash || hash !== wtf.sha256) {
      count++
    }
  }
  return count
}

export function disposeStore() {
  progressUnlisten?.()
  discordPairedUnlisten?.()
  discordPairErrorUnlisten?.()
  guildDataChangedUnlisten?.()
  if (homeTimer) clearInterval(homeTimer)
  homeTimer = null
}

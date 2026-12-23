<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { getRaiderItems, openSitePage } from '../api'
import { store } from '../store'
import type { RaiderItems } from '../types'

/**
 * The website Rules page's raider part (Admin > Pages > Raiders): the other
 * mandatory addons, each with its CurseForge link, and for raiders the
 * WeakAuras with a button to copy the import string. SoT Companion doesn't
 * install these: CurseForge's own app or a manual download does.
 */
const data = ref<RaiderItems | null>(null)
const error = ref<string | null>(null)
const copiedId = ref<number | null>(null)

async function load() {
  if (!store.settings.discordSignedIn) {
    data.value = null
    return
  }
  try {
    data.value = await getRaiderItems()
    error.value = null
  } catch (e) {
    // A site without the endpoint yet, or offline: the section just stays away.
    error.value = String(e)
  }
}

async function copy(id: number, text: string | null | undefined) {
  if (!text) return
  await navigator.clipboard.writeText(text)
  copiedId.value = id
  setTimeout(() => {
    if (copiedId.value === id) copiedId.value = null
  }, 2000)
}

onMounted(load)
watch(() => store.settings.discordSignedIn, load)
</script>

<template>
  <template v-if="data">
    <section v-if="data.addons.length" class="group">
      <h2>Also required, from CurseForge ({{ data.addons.length }})</h2>
      <p class="hint">The guild rules ask every raider to have these. SoT Companion doesn't install them: use CurseForge.</p>
      <div class="list">
        <div v-for="a in data.addons" :key="a.id" class="item">
          <div class="item-main">
            <div class="name">{{ a.name }}</div>
            <div v-if="a.description" class="description">{{ a.description }}</div>
          </div>
          <button v-if="a.url" class="btn small" @click="openSitePage(a.url)">CurseForge</button>
        </div>
      </div>
    </section>

    <section v-if="data.weakAuras.length" class="group">
      <h2>WeakAuras ({{ data.weakAuras.length }})</h2>
      <p class="hint">Copy the import string, then in the game: /wa › Import, paste it and click Import.</p>
      <div class="list">
        <div v-for="w in data.weakAuras" :key="w.id" class="item">
          <div class="item-main">
            <div class="name">{{ w.name }}</div>
            <div v-if="w.description" class="description">{{ w.description }}</div>
          </div>
          <div class="item-actions">
            <button v-if="w.url" class="btn small" @click="openSitePage(w.url)">Open</button>
            <button class="btn small accent" @click="copy(w.id, w.importString)">
              {{ copiedId === w.id ? 'Copied ✓' : 'Copy import string' }}
            </button>
          </div>
        </div>
      </div>
    </section>
    <p v-else-if="!data.isRaider" class="hint other">
      The guild's WeakAuras are for raiders only. You'll find them on our Discord in the #addons channel.
    </p>
  </template>
</template>

<style scoped>
.group {
  margin: 18px 0 0;
}

.group h2 {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-dim);
  margin: 0 0 8px;
}

.hint {
  font-size: 11px;
  color: var(--text-dim);
  margin: -4px 0 8px;
}

.hint.other {
  margin: 18px 0 0;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 10px 14px;
}

.item-main {
  min-width: 0;
}

.item-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.name {
  font-size: 13px;
  font-weight: 500;
}

.description {
  font-size: 11px;
  color: var(--text-dim);
  margin-top: 2px;
  line-height: 1.4;
}

/* As on the SoT addon rows (Addons.vue's .btn.small and AddonRow's badge). */
.btn.small {
  padding: 5px 10px;
  font-size: 11px;
  flex-shrink: 0;
}
</style>

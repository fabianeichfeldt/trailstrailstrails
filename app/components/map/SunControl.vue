<template>
  <div class="sun" :class="{ 'is-on': on, 'is-small': small }">
    <button type="button" class="sun-toggle" data-testid="sun-toggle" :aria-pressed="on" aria-label="Sonne" title="Sonne und Schatten" @click="emit('toggle')">
      <IconSun aria-hidden="true" />
    </button>
    <!-- While the map itself matters, only a narrow pill, opened by a tap. -->
    <button v-if="small" type="button" class="sun-brief" data-testid="sun-open" aria-label="Datum und Uhrzeit ändern" @click="open">
      <span class="sun-time" data-testid="sun-time">{{ clockText(minutes) }}</span>
      <span class="sun-note">ohne Bäume/Wolken</span>
    </button>
    <div v-else-if="on" class="sun-card">
      <div class="sun-row">
        <input
          type="date" class="sun-date" data-testid="sun-date" aria-label="Datum" :value="date"
          @change="pickDate($event.target as HTMLInputElement)"
        >
        <output class="sun-time" data-testid="sun-time">{{ clockText(minutes) }}</output>
      </div>
      <input
        type="range" class="sun-slider" data-testid="sun-slider" aria-label="Uhrzeit" step="5"
        :min="day.min" :max="day.max" :value="minutes" :aria-valuetext="`${clockText(minutes)} Uhr`"
        @input="emit('minutes', Number(($event.target as HTMLInputElement).value))"
      >
      <p v-if="status === 'error'" class="sun-error" role="alert" data-testid="sun-error">
        Geländedaten konnten nicht geladen werden.
        <button type="button" data-testid="sun-retry" @click="emit('retry')">Erneut versuchen</button>
      </p>
      <p v-else-if="status === 'loading'" class="sun-note" role="status">Schatten wird berechnet …</p>
      <p v-else-if="status === 'far'" class="sun-note" role="status" data-testid="sun-far">
        Zoome näher an einen Spot heran, um Sonne und Schatten zu sehen.
      </p>
      <p v-else class="sun-note">
        <span class="sun-key is-lit" aria-hidden="true" />Sonne
        <span class="sun-key is-shade" aria-hidden="true" />Schatten ·
        Aus dem Gelände berechnet: ohne Baumschatten, ohne Wolken.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { clockText, type SunDay } from '~/map/sunlight'
import { SHADE_COLOR, SUN_COLOR } from '~/map/sunLayer'
import type { SunStatus } from '~/composables/useSunMode'
import IconSun from '~/assets/icons/sun.svg'

const props = defineProps<{ compact: boolean; on: boolean; status: SunStatus; date: string; minutes: number; day: SunDay }>()
const emit = defineEmits<{ toggle: []; date: [value: string]; minutes: [value: number]; retry: []; open: [] }>()

/** A calculation needs a date: an emptied field gets the last one back. */
function pickDate(field: HTMLInputElement) {
  if (field.value) emit('date', field.value)
  else field.value = props.date
}
const opened = ref(false)
function open() {
  opened.value = true
  emit('open')
}
watch(() => props.compact, () => { opened.value = false })
// The retry button and the call to zoom in are never squeezed away.
const small = computed(() => props.on && props.compact && !opened.value && props.status !== 'error' && props.status !== 'far')
</script>

<style scoped>
.sun { display: flex; align-items: flex-start; gap: 8px; width: fit-content; margin-bottom: 8px; color: #fff; }
.sun.is-on:not(.is-small) { width: auto; }
/* In a wide row the panel centres its children; the small form stays at the side. */
.sun:not(.is-on), .sun.is-small { margin-inline: 0 auto; }
.sun-toggle { display: grid; flex: none; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 12px; background: var(--sun-button, #0d1512d9); color: var(--sun-icon, inherit); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3); cursor: pointer; }
.sun-toggle[aria-pressed='true'] { background: v-bind(SUN_COLOR); color: #0d1512; }
.sun-toggle svg { width: 20px; height: 20px; }
.sun-card { flex: 1; min-width: 0; box-sizing: border-box; padding: 6px 10px; border-radius: 14px; background: #0d1512d9; }
.sun-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sun-brief { display: flex; flex-direction: column; justify-content: center; min-height: 44px; padding: 0 12px; border: 0; border-radius: 12px; background: #0d1512d9; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.sun-brief .sun-time { min-width: 0; font-size: 16px; line-height: 1.2; text-align: left; }
.sun-brief .sun-note { font-size: 10px; }
/* 16px keeps iOS from zooming into the field. */
.sun-date { flex: 1; min-width: 0; max-width: 11em; min-height: 44px; padding: 0 8px; border: 1px solid #fff6; border-radius: 10px; background: #0d1512; color: #fff; color-scheme: dark; font: inherit; font-size: 16px; }
.sun-time { flex: none; min-width: 2.9em; text-align: right; font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; }
.sun-slider { display: block; width: 100%; height: 36px; margin: 0; accent-color: v-bind(SUN_COLOR); cursor: pointer; touch-action: none; }
.sun-brief:focus-visible, .sun-toggle:focus-visible, .sun-date:focus-visible, .sun-slider:focus-visible, .sun-error button:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }
.sun-note, .sun-error { margin: 0; font-size: 11px; line-height: 1.35; }
/* Two lines in every state, so nothing below it jumps. */
p.sun-note { min-height: 2.7em; }
.sun-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 10px; font-size: 13px; }
.sun-error button { min-height: 44px; padding: 0 14px; border: 0; border-radius: 10px; background: #fff; color: #0d1512; font: inherit; font-weight: 700; cursor: pointer; }
.sun-key { display: inline-block; width: 16px; height: 0; margin: 0 4px 0 0; vertical-align: middle; border-top: 4px solid v-bind(SUN_COLOR); }
.sun-key.is-shade { margin-left: 6px; border-top: 4px dashed v-bind(SHADE_COLOR); }
</style>

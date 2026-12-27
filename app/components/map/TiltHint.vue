<template>
  <p v-if="shown && !tilted" class="tilt-hint" role="status" data-testid="tilt-hint">
    <span><strong>Neigen:</strong> zwei Finger hoch oder runter</span>
    <span><strong>Drehen:</strong> zwei Finger im Kreis</span>
  </p>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineProps<{ tilted: boolean }>()

const SEEN_KEY = 'tilt-hint-seen'
const SHOW_MS = 8000
const shown = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

onMounted(() => {
  if (!window.matchMedia('(pointer: coarse)').matches) return
  try {
    if (localStorage.getItem(SEEN_KEY)) return
    localStorage.setItem(SEEN_KEY, '1')
  } catch { /* storage blocked: the hint just comes back next time */ }
  shown.value = true
  timer = setTimeout(() => { shown.value = false }, SHOW_MS)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<style scoped>
/* Lies over the map without catching touches. */
.tilt-hint {
  position: absolute;
  top: 45%;
  left: 50%;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: max-content;
  max-width: calc(100% - 48px);
  margin: 0;
  padding: 12px 18px;
  border-radius: 14px;
  background: #0d1512d9;
  color: #fff;
  font-size: 15px;
  line-height: 1.4;
  transform: translateX(-50%);
  pointer-events: none;
}
</style>

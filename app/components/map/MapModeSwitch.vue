<template>
  <div class="mode-switch" role="group" aria-label="Kartenansicht">
    <button type="button" :aria-pressed="!is3d" data-testid="map-2d" @click="emit('flat')">2D</button>
    <button type="button" :aria-pressed="is3d" data-testid="map-3d" @click="emit('terrain')">
      <IconMountain aria-hidden="true" />3D
    </button>
  </div>
</template>

<script setup lang="ts">
import IconMountain from '~/assets/icons/mountain.svg'

defineProps<{ is3d: boolean }>()
const emit = defineEmits<{ flat: []; terrain: [] }>()
</script>

<style scoped>
.mode-switch {
  display: flex;
  padding: 3px;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
}
.mode-switch button {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 44px;
  min-height: 44px;
  justify-content: center;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: #1a2035;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}
.mode-switch button[aria-pressed='true'] { background: #1b4332; color: #fff; }
.mode-switch button:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }
.mode-switch svg { width: 18px; height: 18px; }
</style>

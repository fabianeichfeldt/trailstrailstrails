<template>
  <button
    type="button" class="mode-switch" data-testid="map-3d" aria-label="3D-Ansicht" :aria-pressed="is3d"
    :title="is3d ? 'Zurück zur 2D-Karte' : 'In 3D ansehen'" @click="is3d ? emit('flat') : emit('terrain')"
  >
    <IconMountain aria-hidden="true" />3D
  </button>
</template>

<script setup lang="ts">
import IconMountain from '~/assets/icons/mountain.svg'

defineProps<{ is3d: boolean }>()
const emit = defineEmits<{ flat: []; terrain: [] }>()
</script>

<style scoped>
.mode-switch {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: #fff;
  color: #1a2035;
  font: inherit;
  font-size: 12px;
  font-weight: 800;
  line-height: 1.1;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
  cursor: pointer;
}
.mode-switch[aria-pressed='true'] { background: #1b4332; color: #fff; }
.mode-switch:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }
.mode-switch svg { width: 20px; height: 20px; }
</style>

<template>
  <slot name="hero" />
  <slot v-if="photosFirst" name="photos" />
  <slot />
  <slot v-if="!photosFirst" name="photos" />
</template>

<script setup lang="ts">
// Orders hero / photos / status block; one photos slot, so one instance and one upload state.
defineProps<{ photosFirst: boolean }>()
</script>

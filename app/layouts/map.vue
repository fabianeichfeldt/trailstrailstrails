<template>
  <div class="map-layout">
    <slot />
    <ClientOnly>
      <PwaBanner />
      <AndroidBetaHint />
    </ClientOnly>
  </div>
</template>

<script setup lang="ts">
useHead({
  htmlAttrs: { class: 'map-layout-page' },
})
</script>

<style>
.map-layout {
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.map-layout-page body {
  background-color: var(--color-bg);
  color: var(--color-text);
  font-size: var(--font-size-base);
}
</style>

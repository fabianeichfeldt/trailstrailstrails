<template>
  <section class="region-tiles-section" aria-labelledby="home-region-tiles-title" data-testid="home-region-tiles">
    <div class="region-tiles-inner">
      <h2 id="home-region-tiles-title" class="region-tiles-heading">Trails in deiner Region</h2>
      <div class="region-tiles-grid">
        <NuxtLink
          v-for="region in HOME_REGIONS"
          :key="region.key"
          :to="canonicalPath(`/trails/${region.key}`)"
          class="region-tile"
        >
          <span class="region-tile-icon" aria-hidden="true">
            <IconMountain />
          </span>
          <span class="region-tile-label">{{ region.label }}</span>
          <span class="region-tile-arrow" aria-hidden="true">→</span>
        </NuxtLink>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import IconMountain from '~/assets/icons/mountain.svg'
import { canonicalPath } from '~/utils/seo'

// Local subset of build/region.ts so the home bundle does not pull all 41 long HTML region descriptions.
const HOME_REGIONS = [
  { key: 'pfalz', label: 'Pfalz' },
  { key: 'schwarzwald', label: 'Schwarzwald' },
  { key: 'allgaeu', label: 'Allgäu' },
  { key: 'taunus', label: 'Taunus' },
  { key: 'odenwald', label: 'Odenwald' },
  { key: 'fraenkische-schweiz', label: 'Fränkische Schweiz' },
  { key: 'schwaebische-alb', label: 'Schwäbische Alb' },
  { key: 'tirol', label: 'Tirol' },
] as const
</script>

<style scoped>
.region-tiles-section {
  background: var(--color-page-bg, #0e0f10);
  padding: 0.25rem 1rem 2rem;
}

.region-tiles-inner {
  max-width: 860px;
  margin: 0 auto;
}

.region-tiles-heading {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--color-page-muted, #939393);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin: 0 0 0.9rem;
}

.region-tiles-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.6rem;
}

@media (min-width: 720px) {
  .region-tiles-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.8rem;
  }
}

.region-tile {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  min-height: 52px;
  padding: 0.65rem 0.65rem;
  background: var(--color-page-bg-light, #16181a);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: var(--radius-lg, 12px);
  color: var(--color-page-text, #ffffff);
  text-decoration: none;
  transition: transform 0.16s, border-color 0.16s, background 0.16s;
}

.region-tile:hover {
  transform: translateY(-2px);
  background: #1c2220;
  border-color: rgba(88, 194, 125, 0.55);
  text-decoration: none;
}

.region-tile:active {
  transform: translateY(0);
}

.region-tile:focus-visible {
  outline: 2px solid var(--color-page-accent, #58c27d);
  outline-offset: 2px;
  border-color: var(--color-page-accent, #58c27d);
  text-decoration: none;
}

.region-tile-icon {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border-radius: var(--radius-sm, 8px);
  background: rgba(88, 194, 125, 0.13);
  color: var(--color-page-accent, #58c27d);
  display: flex;
  align-items: center;
  justify-content: center;
}

.region-tile-icon :deep(svg) {
  width: 15px;
  height: 15px;
}

.region-tile-label {
  flex: 1;
  min-width: 0;
  font-size: 0.85rem;
  font-weight: 700;
  line-height: 1.25;
  color: var(--color-page-text, #ffffff);
  overflow-wrap: break-word;
}

.region-tile-arrow {
  flex-shrink: 0;
  font-size: 0.8rem;
  color: var(--color-page-muted, #939393);
  transition: transform 0.16s, color 0.16s;
}

.region-tile:hover .region-tile-arrow,
.region-tile:focus-visible .region-tile-arrow {
  color: var(--color-page-accent, #58c27d);
  transform: translateX(2px);
}

@media (min-width: 720px) {
  .region-tile {
    gap: 0.55rem;
    padding: 0.7rem 0.8rem;
  }
  .region-tile-icon {
    width: 28px;
    height: 28px;
  }
  .region-tile-icon :deep(svg) {
    width: 16px;
    height: 16px;
  }
  .region-tile-label {
    font-size: 0.88rem;
  }
}

@media (max-width: 360px) {
  .region-tiles-section {
    padding: 0.25rem 0.75rem 1.8rem;
  }
  .region-tiles-grid {
    gap: 0.5rem;
  }
  .region-tile {
    gap: 0.35rem;
    padding: 0.6rem 0.5rem;
  }
  .region-tile-icon {
    width: 18px;
    height: 18px;
    background: transparent;
  }
  .region-tile-icon :deep(svg) {
    width: 15px;
    height: 15px;
  }
  .region-tile-label {
    font-size: 0.78rem;
  }
  .region-tile-arrow {
    font-size: 0.72rem;
  }
}
</style>

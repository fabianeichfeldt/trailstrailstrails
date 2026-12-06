<template>
  <div>
    <PageHero>
      <h1>Aus Leidenschaft gebaut.<br>Für die MTB-Community.</h1>
      <p>Warum ich Trailradar betreibe – und warum es von uns allen lebt.</p>
    </PageHero>

    <main class="container">
      <NuxtLink to="/map" class="back-link">← Zurück zur Karte</NuxtLink>

      <section class="split">
        <img :src="'/assets/aletsch.webp'" alt="MTB Stoneman Glaciera - Aletsch Gletscher" />
        <div>
          <p class="lead">Ich bin Fabian, lebe in Bayreuth und fahre Mountainbike aus Leidenschaft –
            schon seit meiner Kindheit.</p>
          <p>Wie bei vielen begann alles ziemlich unspektakulär: mit einem günstigen Baumarkt-Fahrrad.
            Aber genau dort hat es angefangen – draußen sein, Trails suchen, Grenzen austesten.</p>
          <p>Mein erstes „richtiges" Mountainbike, ein komplett starres Scott Hardtail, habe ich mir selbst
            gekauft. Zwei Wochen Sommerferienjob, das ganze Ersparte auf den Tisch gelegt – ein prägender Moment.</p>
        </div>
      </section>

      <section class="split">
        <div>
          <h2>Vom Rennsport zur bewussten Leidenschaft</h2>
          <p>In den folgenden Jahren wurde das Fahren intensiver. Ich bin zahlreiche Mountainbike- und
            Rennradrennen gefahren – von Cross-Country über Marathon bis hin zur Transalp.</p>
          <p>Ein Crash im Jahr 2016 bedeutete dann einen abrupten Einschnitt.</p>
          <p>Heute fahre ich deutlich weniger als „früher". Aber die Leidenschaft ist geblieben.
            Vielleicht sogar bewusster als zuvor.</p>
        </div>
        <img :src="'/assets/singen_marathon.webp'" alt="MTB Rennen / Singen" />
      </section>

      <section>
        <blockquote>
          Wie schön wäre es, wenn das bei uns auch so funktionieren würde.
        </blockquote>
        <p>Diese Frage hat sich bei mir während einer längeren Zeit in Kanada festgesetzt. Egal ob an der Ost-
          oder Westküste – überall gibt es Communities, die ihre Trails pflegen, weiterentwickeln und
          verantwortungsvoll nutzen.</p>
      </section>

      <section class="split">
        <img :src="'/assets/trailbau.webp'" alt="Trailbau Ehrenamt" />
        <div>
          <h2>Trailradar – nicht von irgendwem, sondern aus der Community</h2>
          <p>Seitdem ist viel passiert. In ganz Deutschland entstehen immer mehr offiziell angelegte
            Mountainbike-Trails – in Zusammenarbeit mit Kommunen, Vereinen, Forst und Behörden.</p>
          <p>Trailradar ist aus genau diesem Gedanken heraus entstanden: legale, gepflegte Trails sichtbar
            zu machen und das Engagement dahinter zu würdigen.</p>
          <p>Ich selbst bin Teil dieser Community. Hier in Bayreuth packe ich unter anderem bei den
            Bärenleite Trails mit an.</p>
        </div>
      </section>

      <section class="built-with" aria-labelledby="built-with-title">
        <h2 id="built-with-title">Gebaut mit</h2>
        <p>Trailradar entsteht nach Feierabend – mit diesen Werkzeugen und Diensten.</p>
        <ul class="built-with__grid">
          <li v-for="t in builtWith" :key="t.name">
            <a :href="t.href" target="_blank" rel="noopener noreferrer" class="built-with__tile">
              <component :is="t.icon" v-if="t.icon" class="built-with__logo" aria-hidden="true" />
              <img v-else-if="t.img" :src="t.img" alt="" class="built-with__logo built-with__img" />
              <span class="built-with__name">{{ t.name }}</span>
              <span class="built-with__use">{{ t.use }}</span>
            </a>
          </li>
        </ul>
      </section>
    </main>

    <footer class="cta">
      <h2>Trailradar lebt von euch</h2>
      <p>Wenn ein Trail fehlt, sich etwas geändert hat oder dir ein Fehler auffällt – melde dich.
        Trailradar wächst mit der Community, nicht neben ihr.</p>
      <p style="margin-top:2rem;">In diesem Sinne: <strong>Happy Trails.</strong></p>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { canonicalUrl } from '~/utils/seo'
import IconClaude from '~/assets/icons/brand-claude.svg'
import IconWebstorm from '~/assets/icons/brand-webstorm.svg'
import IconSupabase from '~/assets/icons/brand-supabase.svg'
import IconHetzner from '~/assets/icons/brand-hetzner.svg'
import IconNuxt from '~/assets/icons/brand-nuxt.svg'
import IconCloudflare from '~/assets/icons/brand-cloudflare.svg'
import IconGithub from '~/assets/icons/brand-github.svg'
import IconOsm from '~/assets/icons/brand-openstreetmap.svg'
import IconLeaflet from '~/assets/icons/brand-leaflet.svg'

// icon/img omitted = text-only tile (no usable official asset)
const builtWith = [
  { name: 'Claude', href: 'https://claude.ai', use: 'Coding-Agent', icon: IconClaude },
  { name: 'WebStorm', href: 'https://www.jetbrains.com/webstorm/', use: 'Editor', icon: IconWebstorm },
  { name: 'Orca', href: 'https://onorca.dev', use: 'Agent-Workspaces' },
  { name: 'BranchEagle', href: 'https://brancheagle.com/', use: 'Pull Requests geprüft mit BranchEagle', img: '/assets/brancheagle.png' },
  { name: 'Nuxt', href: 'https://nuxt.com', use: 'Web-Framework', icon: IconNuxt },
  { name: 'Supabase', href: 'https://supabase.com', use: 'Datenbank & Login', icon: IconSupabase },
  { name: 'Cloudflare', href: 'https://www.cloudflare.com', use: 'Hosting', icon: IconCloudflare },
  { name: 'GitHub', href: 'https://github.com', use: 'Hosting', icon: IconGithub },
  { name: 'Hetzner', href: 'https://www.hetzner.com', use: 'Server für Statistik', icon: IconHetzner },
  { name: 'OpenStreetMap', href: 'https://www.openstreetmap.org', use: 'Kartendaten', icon: IconOsm },
  { name: 'Leaflet', href: 'https://leafletjs.com', use: 'Karte', icon: IconLeaflet },
]
useSeoMeta({
  title: 'Über uns – Aus der Community, für die Community',
  description: 'Warum Trailradar existiert: persönliche MTB-Geschichte, Community-Gedanke und legale Trails sichtbar machen.',
  ogUrl: canonicalUrl('/about'),
  ogSiteName: 'Trailradar.org',
  ogLocale: 'de_DE',
})
useHead({
  link: [{ rel: 'canonical', href: canonicalUrl('/about') }],
})
</script>

<style scoped>
section { margin-bottom: 2em; }

.lead {
  font-size: 1.2rem;
  color: #444;
}

.split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3rem;
  align-items: center;
}

.split img {
  width: 100%;
  border-radius: 16px;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.4);
}

blockquote {
  border-left: 4px solid var(--color-page-accent);
  padding-left: 1.5rem;
  margin: 3rem 0;
  font-style: italic;
  color: #555;
}

.built-with__grid {
  list-style: none;
  padding: 0;
  margin: 1.5rem 0 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 0.75rem;
}

.built-with__tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  min-height: 44px;
  height: 100%;
  padding: 1rem 0.5rem;
  text-align: center;
  text-decoration: none;
  color: var(--color-text-light);
  background: var(--color-bg-card-solid);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  transition: color 0.15s, border-color 0.15s;
}

.built-with__tile:hover,
.built-with__tile:focus-visible {
  color: var(--color-text);
  border-color: var(--color-page-accent);
}

.built-with__logo { width: 32px; height: 32px; }
.built-with__img { object-fit: contain; filter: grayscale(1); opacity: 0.6; transition: filter 0.15s, opacity 0.15s; }
.built-with__tile:hover .built-with__img,
.built-with__tile:focus-visible .built-with__img { filter: none; opacity: 1; }
.built-with__name { font-weight: 600; color: var(--color-text); }
.built-with__use { font-size: 0.85rem; }

@media (max-width: 900px) {
  .split { grid-template-columns: 1fr; }
}
</style>

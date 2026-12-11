<template>
  <section class="content-section spot-detail-photos">
    <div v-if="details.photos.length === 0" class="photo-container no-photos-visual">
      <img src="/assets/hero-mobile.webp" alt="" class="no-photos-bg" />
      <div class="no-photos-overlay">
        <p class="no-photos-text"><strong>Leider gibt es noch keine Fotos zu diesem Spot.</strong><br>Sei der Erste und lade ein Foto hoch.</p>
        <!-- auth state is unknown during SSG prerender — render the login
             prompt as the stable server/fallback markup and only swap in the
             upload button on the client once the session is restored, so
             hydration sees identical DOM. -->
        <ClientOnly>
          <button v-if="authStore.isLoggedIn" class="photo-upload-btn" @click="triggerUpload">➕ Foto hochladen</button>
          <span v-else class="photo-login-link" @click="mapStore.authModalOpen = true">Einloggen zum Hochladen</span>
          <template #fallback>
            <span class="photo-login-link" @click="mapStore.authModalOpen = true">Einloggen zum Hochladen</span>
          </template>
        </ClientOnly>
      </div>
    </div>
    <div v-else-if="strip" class="photo-strip" ref="photosContainer">
      <div v-for="p in details.photos" :key="p.id" class="photo-wrap strip-thumb" @click="track('photo_open')">
        <img alt="offizieller MTB Trail" :src="p.url" :data-src="p.url" loading="lazy" />
        <span v-if="p.copyright" class="photo-copyright">© {{ p.copyright }}</span>
        <span class="photo-uploader" hidden>von {{ authorName(p.profiles) }}</span>
        <span class="photo-date" hidden>{{ formatPhotoDate(p.created_at) }}</span>
        <ClientOnly>
          <button
            v-if="canDeletePhoto(p, permissionCtx)"
            class="strip-delete"
            aria-label="Foto löschen"
            @click.stop="removePhoto(p)"
          >
            <i class="fa-solid fa-trash"></i>
          </button>
        </ClientOnly>
      </div>
      <ClientOnly>
        <button v-if="authStore.isLoggedIn" class="strip-add" aria-label="Foto hinzufügen" @click="triggerUpload">➕</button>
      </ClientOnly>
    </div>
    <div v-else class="photo-container" ref="photosContainer">
      <div class="photo-carousel">
        <div
          v-for="(p, i) in details.photos"
          :key="p.id"
          class="photo-wrap"
          @click="track('photo_open')"
          :class="{ active: i === activePhoto }"
          :style="{ '--img': `url('${p.url}')` }"
        >
          <img alt="offizieller MTB Trail" :src="loadedPhotos.has(i) ? p.url : undefined" :data-src="p.url" :class="{ active: i === activePhoto }" />
          <span v-if="p.copyright" class="photo-copyright">© {{ p.copyright }}</span>
          <div class="photo-meta">
            <span class="photo-uploader">von {{ authorName(p.profiles) }}</span>
            <span class="photo-date">{{ formatPhotoDate(p.created_at) }}</span>
          </div>
        </div>
      </div>
      <ClientOnly>
        <button
          v-if="activePhotoObj && canDeletePhoto(activePhotoObj, permissionCtx)"
          class="photo-delete-btn"
          aria-label="Foto löschen"
          @click="removePhoto(activePhotoObj)"
        >
          <i class="fa-solid fa-trash"></i>
        </button>
        <button v-if="authStore.isLoggedIn" class="photo-fab" title="Foto hinzufügen" @click="triggerUpload">➕</button>
      </ClientOnly>
      <div class="carousel-dots">
        <span v-for="(p, i) in details.photos" :key="p.id" class="dot" :class="{ active: i === activePhoto }"></span>
      </div>
    </div>
    <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileChosen" />
    <PhotoCopyrightDialog
      v-if="pendingFile && pendingPreview"
      :src="pendingPreview"
      title="Foto hochladen"
      submit-label="Hochladen"
      :initial-copyright="lastCopyright()"
      @confirm="onUploadConfirmed"
      @cancel="pendingFile = null"
    >
      <template #hint>
        Wird dauerhaft auf dem Foto eingeblendet. Du kannst es später in deinem Profil ergänzen oder ändern.
      </template>
    </PhotoCopyrightDialog>
  </section>
</template>

<script setup lang="ts">
import { track } from '~/analytics/track'
import '~/css/photo_caroussel.css'
import '~/map/detail_popup/details_popup.css'
import { showToast } from '~/utils/toast'
import { bindPhotoLightbox } from '~/map/lightbox'
import { confirmDialog } from '~/map/confirmDialog'
import { canDeletePhoto } from '~/utils/canDeletePhoto'
import { authorName } from '~/utils/authorName'
import type { Trail } from '~/types/Trail'
import type { TrailDetails } from '~/types/TrailDetails'
import type { Photo } from '~/types/Photo'
import PhotoCopyrightDialog from './PhotoCopyrightDialog.vue'

// Split out of the former monolithic SpotDetailInfo.vue: photos are now
// their own top-level page section, positioned right under the hero/status
// (before Touren/Trails/Map), per the drastic-redesign request. When there
// are no photos yet, shows a desaturated sample image with an overlay CTA
// instead of a bare icon — keeps the section from looking empty/broken and
// nudges the first upload.
// strip: compact fixed-height thumbnail row (photos-first-panel variant b)
const props = defineProps<{ trail: Trail; details: TrailDetails; strip?: boolean }>()
const emit = defineEmits<{ uploaded: []; 'photo-deleted': [id: string] }>()

const authStore = useAuthStore()
const mapStore = useMapStore()
const spotPanelStore = useSpotPanelStore()

const permissionCtx = computed(() => ({
  userId: authStore.userId,
  isAdmin: authStore.isAdmin,
  photosCanModerate: spotPanelStore.photosCanModerate,
}))

const activePhoto = ref(0)
// The delete button now sits next to the upload FAB (one pair of controls
// per carousel, not one delete button per photo), so it always targets
// whichever photo is currently showing.
const activePhotoObj = computed<Photo | undefined>(() => props.details.photos[activePhoto.value])
const photosContainer = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const pendingFile = ref<File | null>(null)
const pendingPreview = ref<string | null>(null)
watch(pendingFile, (file) => {
  if (pendingPreview.value) URL.revokeObjectURL(pendingPreview.value)
  pendingPreview.value = file ? URL.createObjectURL(file) : null
})
let carouselTimer: ReturnType<typeof setInterval> | null = null

// Slides get a src only once shown or next up, so opening a spot doesn't download every photo.
const loadedPhotos = ref(new Set<number>([0, 1]))
watch(activePhoto, (i) => {
  loadedPhotos.value = new Set([...loadedPhotos.value, i, (i + 1) % props.details.photos.length])
})

let carouselInView = true
let viewObserver: IntersectionObserver | null = null

function observeCarouselVisibility() {
  viewObserver?.disconnect()
  viewObserver = null
  carouselInView = true
  if (!photosContainer.value || typeof IntersectionObserver === 'undefined') return
  viewObserver = new IntersectionObserver(([entry]) => { carouselInView = !!entry?.isIntersecting })
  viewObserver.observe(photosContainer.value)
}

function formatPhotoDate(iso: string): string {
  return new Date(iso).toLocaleDateString('de-DE', { year: 'numeric', month: 'short', day: 'numeric' })
}

function stopCarousel() {
  if (carouselTimer) clearInterval(carouselTimer)
  carouselTimer = null
}

function startCarousel() {
  stopCarousel()
  if (props.strip || props.details.photos.length < 2) return
  carouselTimer = setInterval(() => {
    // Each advance loads another photo; don't spend egress on a carousel nobody sees.
    if (document.hidden || !carouselInView) return
    activePhoto.value = (activePhoto.value + 1) % props.details.photos.length
  }, 4000)
}

async function initPhotoUi(photos: TrailDetails['photos']) {
  startCarousel()
  if (!photos || photos.length === 0) return
  await nextTick()
  observeCarouselVisibility()
  if (photosContainer.value) bindPhotoLightbox(photosContainer.value)
}

// onMounted (not an immediate watcher) so this never runs during SSR —
// setInterval/DOM binding would throw there. Runs once on first client
// paint so the baked-in photos already get a working carousel/lightbox
// immediately, without waiting for refreshDetails() to resolve.
onMounted(() => initPhotoUi(props.details.photos))

watch(() => props.details.photos, async (photos) => {
  activePhoto.value = 0
  loadedPhotos.value = new Set([0, 1])
  await initPhotoUi(photos)
}, { deep: false })

onUnmounted(() => {
  stopCarousel()
  viewObserver?.disconnect()
  if (pendingPreview.value) URL.revokeObjectURL(pendingPreview.value)
})

const MAX_FILE_SIZE_MB = 8
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

function triggerUpload() {
  fileInput.value?.click()
}

async function onFileChosen(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  if (!ALLOWED_TYPES.includes(file.type)) {
    alert('Bitte lade nur JPG, PNG oder WebP hoch.')
    return
  }
  const sizeMB = file.size / 1024 / 1024
  if (sizeMB > MAX_FILE_SIZE_MB) {
    alert(`Datei ist zu groß (max ${MAX_FILE_SIZE_MB} MB).`)
    return
  }

  pendingFile.value = file
}

// Pre-fills the next upload's credit: riders usually credit the same photographer every time.
const LAST_COPYRIGHT_KEY = 'trailradar:lastPhotoCopyright'
function lastCopyright(): string {
  try { return localStorage.getItem(LAST_COPYRIGHT_KEY) ?? '' } catch { return '' }
}

async function onUploadConfirmed(copyright: string) {
  const file = pendingFile.value
  pendingFile.value = null
  if (!file) return
  try { localStorage.setItem(LAST_COPYRIGHT_KEY, copyright.trim()) } catch { /* storage unavailable */ }

  try {
    showToast('📤 Upload läuft...')
    await authStore.uploadTrailPhoto(file, props.trail.id, copyright)
    showToast('✅ Upload erfolgreich!')
    emit('uploaded')
  } catch (err) {
    console.error(err)
    alert('Upload fehlgeschlagen 😢')
  }
}

async function removePhoto(photo: Photo) {
  const confirmed = await confirmDialog('Foto wirklich löschen?')
  if (!confirmed) return
  try {
    await authStore.deleteTrailPhoto(photo)
    emit('photo-deleted', photo.id)
    showToast('🗑️ Foto gelöscht')
  } catch (err) {
    console.error('Failed to delete photo:', err)
    showToast('Löschen fehlgeschlagen 😢')
  }
}
</script>

<style scoped>
.spot-detail-photos {
  margin-left: -1em;
  margin-right: -1em;
}

.no-photos-visual {
  background: #111;
}

.no-photos-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: grayscale(1) brightness(0.55);
}

.no-photos-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1em;
  padding: 2em;
  text-align: center;
  background: linear-gradient(180deg, rgba(0,0,0,0.15), rgba(0,0,0,0.6));
}

.no-photos-text {
  color: #fff;
  font-size: 0.95em;
  line-height: 1.5;
  margin: 0;
  text-shadow: 0 1px 6px rgba(0,0,0,0.5);
}

/* Paired with .photo-fab (photo_caroussel.css: bottom/right 8px, 34x34) —
   sits immediately to its left so both controls read as one action group
   in the corner of the currently active photo. */
.photo-delete-btn {
  position: absolute;
  bottom: 8px;
  right: 50px;
  z-index: 20;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 0.85em;
  cursor: pointer;
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.4);
  transition: background 0.15s, transform 0.15s;
}
/* Fixed height + fixed-width thumbs: no layout shift while images load. */
.photo-strip {
  display: flex;
  gap: 8px;
  height: 128px;
  padding: 0 1em;
  overflow-x: auto;
  overflow-y: hidden;
  scroll-snap-type: x proximity;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
}
.photo-strip .strip-thumb {
  position: relative;
  flex: 0 0 auto;
  width: 170px;
  height: 128px;
  opacity: 1;
  pointer-events: auto;
  border-radius: 10px;
  overflow: hidden;
  background: #111;
  scroll-snap-align: start;
}
.photo-strip .strip-thumb img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 1;
}
.photo-strip .photo-copyright { z-index: 3; }
.strip-delete {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 4;
  width: 44px;
  height: 44px;
  border: none;
  background: transparent;
  color: #fff;
  font-size: 0.85em;
  cursor: pointer;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.8);
}
.strip-add {
  flex: 0 0 auto;
  width: 64px;
  height: 128px;
  border: 2px dashed rgba(128, 128, 128, 0.6);
  border-radius: 10px;
  background: transparent;
  font-size: 1.2em;
  cursor: pointer;
}
.photo-delete-btn:hover { background: rgba(220, 38, 38, 0.85); transform: scale(1.08); }
.photo-delete-btn:active { transform: scale(0.95); opacity: 0.85; }

@media (min-width: 600px) {
  .spot-detail-photos {
    margin-left: 0;
    margin-right: 0;
  }
  .photo-strip { padding: 0; }
  .photo-container {
    border-radius: 14px;
    /* 4/5 (from photo_caroussel.css) is a mobile portrait ratio — at the
       page's desktop width that renders taller than the viewport. 16/9
       plus a viewport-relative cap keeps it a landscape hero shot that
       fits on screen regardless of how wide the page gets. */
    aspect-ratio: 16 / 9;
    max-height: 70vh;
  }
}
</style>

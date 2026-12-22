import { track } from '~/analytics/track'
import { hasGpx, type Trail } from '~/types/Trail'
import { fetchMultipleSpotParking, getSpotGpxData, type SpotParkingLot } from '~/communication/trails'
import {
  getComments,
  getOlderComments,
  postComment as postCommentApi,
  deleteComment as deleteCommentApi,
  COMMENTS_PAGE_SIZE,
} from '~/communication/comments'
import { isSpotAssignedToTrailcrew } from '~/communication/photos'
import type { Comment } from '~/types/Comment'
import type { IAuthService } from '~/auth/auth_service'
import type { SpotMtbData } from '~/types/MtbTypes'

const AUTO_EXPAND_MAX_COMMENTS = 3

/**
 * Deliberately not a full IAuthService: keeps the store testable by mocking
 * only communication/comments.ts, not the whole auth store → Supabase
 * client chain. Callers derive this from whichever auth source they have.
 */
export interface CommentsAuthInfo {
  userId: string
  isAdmin: boolean
  isTrailcrew: boolean
}

export const useSpotPanelStore = defineStore('spotPanel', () => {
  const currentItem = ref<Trail | null>(null)

  const parkingLots = ref<SpotParkingLot[]>([])

  async function loadParking(spotId: string) {
    try {
      const byId = await fetchMultipleSpotParking([spotId])
      if (currentItem.value?.id !== spotId) return
      parkingLots.value = byId.get(spotId) ?? []
    } catch (err) {
      console.warn('Failed to fetch spot parking data:', err)
    }
  }

  // ── Comments ─────────────────────────────────────────────────────────────
  // The store doesn't own an auth source itself — postComment()/
  // deleteComment() take an IAuthService, loadComments() takes
  // CommentsAuthInfo; callers pass one in.
  const comments = ref<Comment[]>([])
  const commentsExpanded = ref(false)
  const commentsHasMore = ref(false)
  const commentsLoaded = ref(false)
  const commentsCurrentUserId = ref('')
  const commentsCanModerate = ref(false)

  async function loadComments(spotId: string, authInfo: CommentsAuthInfo) {
    try {
      const result = await getComments(spotId)
      if (currentItem.value?.id !== spotId) return
      comments.value = result
      commentsHasMore.value = result.length === COMMENTS_PAGE_SIZE
      // A handful of comments are worth showing right away rather than
      // hiding behind an extra click; once there are enough to feel like a
      // "section" rather than a couple of remarks, default to collapsed.
      commentsExpanded.value = commentsExpanded.value || result.length <= AUTO_EXPAND_MAX_COMMENTS
      commentsCurrentUserId.value = authInfo.userId
      commentsCanModerate.value = authInfo.isAdmin || authInfo.isTrailcrew
      commentsLoaded.value = true
    } catch (err) {
      console.warn('Failed to fetch spot comments:', err)
    }
  }

  async function loadMoreComments() {
    if (!currentItem.value || !comments.value.length) return
    const spotId = currentItem.value.id
    const oldest = comments.value[comments.value.length - 1].created_at
    try {
      const older = await getOlderComments(spotId, oldest)
      if (currentItem.value?.id !== spotId) return
      comments.value = [...comments.value, ...older]
      commentsHasMore.value = older.length === COMMENTS_PAGE_SIZE
    } catch (err) {
      console.warn('Failed to fetch older comments:', err)
    }
  }

  async function postComment(text: string, authService: IAuthService): Promise<Comment> {
    if (!currentItem.value) throw new Error('No spot open')
    const comment = await postCommentApi(currentItem.value.id, text, authService)
    comments.value = [comment, ...comments.value]
    return comment
  }

  async function deleteComment(id: number, authService: IAuthService): Promise<void> {
    await deleteCommentApi(id, authService)
    comments.value = comments.value.filter(c => c.id !== id)
  }

  function toggleCommentsExpanded() {
    commentsExpanded.value = !commentsExpanded.value
  }

  // ── Photo moderation ─────────────────────────────────────────────────
  // Precise trailcrew visibility for the photo-delete control (unlike
  // commentsCanModerate above, which is coarse — true for any trailcrew
  // member on any spot). Admin skips the query entirely; a plain user is
  // never trailcrew so also skips it; only a trailcrew user triggers the
  // trailcrew_spots assignment check.
  const photosCanModerate = ref(false)

  async function loadPhotoModeration(spotId: string, authInfo: CommentsAuthInfo, authService: IAuthService) {
    if (authInfo.isAdmin) {
      photosCanModerate.value = true
      return
    }
    if (!authInfo.isTrailcrew) {
      photosCanModerate.value = false
      return
    }
    try {
      photosCanModerate.value = await isSpotAssignedToTrailcrew(spotId, authService)
    } catch (err) {
      console.warn('Failed to check trailcrew spot assignment:', err)
      photosCanModerate.value = false
    }
  }

  // `data` is the spot's tours+trails list (GPX-derived). `selectedItemId`/
  // `selectedItemKind` is which row is selected — drives which section
  // (Touren/Trails) renders <SpotPanelElevation> inline on the spot-detail
  // page (app/pages/trails/[slug].vue).
  const data = ref<SpotMtbData | null>(null)
  const selectedItemId = ref<string | null>(null)
  const selectedItemKind = ref<'tour' | 'trail' | null>(null)
  // 3D flight ↔ list profile, both 0–1 along the selected item: where the rider is,
  // and where the pointer is on the profile. null = no 3D view / no pointer.
  const ridePosition = ref<number | null>(null)
  const rideSeek = ref<number | null>(null)

  async function loadSpotData(spotId: string) {
    try {
      const result = await getSpotGpxData(spotId)
      if (currentItem.value?.id !== spotId) return // page moved to another spot mid-fetch
      data.value = result
    } catch (err) {
      console.warn('Failed to fetch spot GPX data:', err)
    }
  }

  function selectItem(id: string, kind: 'tour' | 'trail') {
    selectedItemId.value = id
    selectedItemKind.value = kind
    track('item_select', { kind })
  }

  // Closes the elevation panel — its visibility on the spot-detail page
  // derives reactively from selectedItemId/selectedItemKind being non-null
  // (see the Touren/Trails sections in app/pages/trails/[slug].vue).
  function clearSelection() {
    selectedItemId.value = null
    selectedItemKind.value = null
  }

  // isLiked/likeVisible back the hero's like button (SpotDetailHero.vue).
  // Set by useSpotDetail's live-details refresh via applyLikes() — the like
  // button stays hidden until that resolves.
  const isLiked = ref(false)
  const likeVisible = ref(false)

  function applyLikes(likes: { user_id: string }[] | undefined, userId: string) {
    isLiked.value = !!userId && !!likes?.some(l => l.user_id === userId)
    likeVisible.value = true
  }

  /**
   * Loads `item` for the routed spot-detail page
   * (app/pages/trails/[slug].vue) — every section on that page is always
   * present in its long scroll, just populated once the per-spot fetches
   * this kicks off resolve. loadSpotData() only runs for spot types
   * with GPX sections (SPOT_GPX_SECTIONS); loadParking() runs for every
   * spot type.
   */
  function load(item: Trail) {
    currentItem.value = item
    parkingLots.value = []
    comments.value = []
    commentsExpanded.value = false
    commentsHasMore.value = false
    commentsLoaded.value = false
    photosCanModerate.value = false
    isLiked.value = false
    likeVisible.value = false
    data.value = null
    clearSelection()
    if (hasGpx(item.type)) {
      loadSpotData(item.id)
    }
    loadParking(item.id)
  }

  return {
    currentItem,
    parkingLots,
    loadParking,
    comments,
    commentsExpanded,
    commentsHasMore,
    commentsLoaded,
    commentsCurrentUserId,
    commentsCanModerate,
    loadComments,
    loadMoreComments,
    postComment,
    deleteComment,
    toggleCommentsExpanded,
    photosCanModerate,
    loadPhotoModeration,
    data,
    selectedItemId,
    selectedItemKind,
    ridePosition,
    rideSeek,
    loadSpotData,
    selectItem,
    clearSelection,
    isLiked,
    likeVisible,
    applyLikes,
    load,
  }
})

import type { ActiveJourney, Journey } from '../types'
import { sanitizeActiveJourney, sanitizeJourney, sanitizeJourneyList } from './validation'

export const STORAGE_KEY = 'michilog:journeys:v1'
export const DRAFT_STORAGE_KEY = 'michilog:active:v1'
const STORAGE_VERSION = 1

interface JourneyStore {
  version: typeof STORAGE_VERSION
  journeys: Journey[]
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 検証して組み立て直した記録だけを通す型ガード */
export const isJourney = (value: unknown): value is Journey => sanitizeJourney(value) !== null

/** 検証して組み立て直した記録中データだけを通す型ガード */
export const isActiveJourney = (value: unknown): value is ActiveJourney => sanitizeActiveJourney(value) !== null

function getBrowserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/**
 * 保存済みの記録を読み込む。
 * 一度も保存されていない（またはストレージを使えない）場合は null を返し、
 * 全件削除などで空になった場合は [] を返す。
 */
export function loadJourneys(storage: StorageLike | null = getBrowserStorage()): Journey[] | null {
  if (!storage) return null
  let raw: string | null
  try {
    raw = storage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<JourneyStore>
    if (parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.journeys)) return []
    return sanitizeJourneyList(parsed.journeys)
  } catch {
    return []
  }
}

export function saveJourneys(
  journeys: Journey[],
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage) return false
  try {
    const payload: JourneyStore = { version: STORAGE_VERSION, journeys }
    storage.setItem(STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function clearJourneys(storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) return false
  try {
    storage.removeItem(STORAGE_KEY)
    return true
  } catch {
    return false
  }
}

interface DraftStore {
  version: typeof STORAGE_VERSION
  active: ActiveJourney
}

/** 記録中のデータを一時保存する。タブの再読み込みや強制終了から復元するため。 */
export function saveDraft(active: ActiveJourney, storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) return false
  try {
    const payload: DraftStore = { version: STORAGE_VERSION, active }
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function loadDraft(storage: StorageLike | null = getBrowserStorage()): ActiveJourney | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DraftStore>
    if (parsed.version !== STORAGE_VERSION) return null
    return sanitizeActiveJourney(parsed.active)
  } catch {
    return null
  }
}

export function clearDraft(storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) return false
  try {
    storage.removeItem(DRAFT_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}

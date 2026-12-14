import type { ActiveJourney, Journey, JourneyMode, JourneySource, TrackPoint } from '../types'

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

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isMode = (value: unknown): value is JourneyMode => value === 'road' || value === 'walk' || value === 'rail'
const isSource = (value: unknown): value is JourneySource => value === 'gps' || value === 'demo'

function isTrackPoint(value: unknown): value is TrackPoint {
  if (!value || typeof value !== 'object') return false
  const point = value as Record<string, unknown>
  return (
    isFiniteNumber(point.latitude) &&
    point.latitude >= -90 &&
    point.latitude <= 90 &&
    isFiniteNumber(point.longitude) &&
    point.longitude >= -180 &&
    point.longitude <= 180 &&
    isFiniteNumber(point.timestamp)
  )
}

export function isJourney(value: unknown): value is Journey {
  if (!value || typeof value !== 'object') return false
  const journey = value as Record<string, unknown>
  return (
    typeof journey.id === 'string' &&
    journey.id.length > 0 &&
    typeof journey.name === 'string' &&
    journey.name.length > 0 &&
    isMode(journey.mode) &&
    isSource(journey.source) &&
    typeof journey.startedAt === 'string' &&
    !Number.isNaN(Date.parse(journey.startedAt)) &&
    typeof journey.endedAt === 'string' &&
    !Number.isNaN(Date.parse(journey.endedAt)) &&
    isFiniteNumber(journey.distanceMeters) &&
    journey.distanceMeters >= 0 &&
    isFiniteNumber(journey.durationSeconds) &&
    journey.durationSeconds >= 0 &&
    Array.isArray(journey.points) &&
    journey.points.every(isTrackPoint)
  )
}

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
    return parsed.journeys.filter(isJourney)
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

export function isActiveJourney(value: unknown): value is ActiveJourney {
  if (!value || typeof value !== 'object') return false
  const active = value as Record<string, unknown>
  return (
    typeof active.id === 'string' &&
    active.id.length > 0 &&
    isMode(active.mode) &&
    isSource(active.source) &&
    isFiniteNumber(active.startedAt) &&
    isFiniteNumber(active.distanceMeters) &&
    active.distanceMeters >= 0 &&
    isFiniteNumber(active.durationSeconds) &&
    active.durationSeconds >= 0 &&
    Array.isArray(active.points) &&
    active.points.every(isTrackPoint)
  )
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
    if (parsed.version !== STORAGE_VERSION || !isActiveJourney(parsed.active)) return null
    return { ...parsed.active, currentSpeedKmh: 0 }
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

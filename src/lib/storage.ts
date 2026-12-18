import type { ActiveJourney, Journey } from '../types'
import { MAX_JOURNEYS, sanitizeActiveJourney, sanitizeJourney, sanitizeJourneyList } from './validation'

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

/** サンプル経路のIDは `sample-` で始まる。記録のIDはUUIDなので重ならない。 */
export const isSampleJourneyId = (id: string) => id.startsWith('sample-')

/** 読み込めるバックアップファイルの上限。数年分の記録でも十分収まる大きさにしている。 */
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024

export interface ParsedBackup {
  journeys: Journey[]
  /** 形式が正しくなかったため読み飛ばした記録の数 */
  invalidCount: number
}

export class BackupFormatError extends Error {}

/**
 * みちログのバックアップJSON（書き出し形式・端末保存形式・記録の配列）を読み、
 * 検証して組み立て直した記録を返す。サンプル経路は取り込まない。
 */
export function parseBackup(text: string): ParsedBackup {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new BackupFormatError('JSONとして読み込めませんでした。みちログで書き出したファイルか確認してください。')
  }

  const candidates = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { journeys?: unknown }).journeys)
      ? (parsed as { journeys: unknown[] }).journeys
      : null
  if (!candidates) {
    throw new BackupFormatError('みちログのバックアップ形式ではありません。')
  }

  const journeys: Journey[] = []
  let invalidCount = 0
  for (const candidate of candidates) {
    // 読み込んだオブジェクトはそのまま使わず、既知の項目だけで組み立て直したものを使う
    const journey = sanitizeJourney(candidate)
    if (!journey) {
      invalidCount += 1
      continue
    }
    if (isSampleJourneyId(journey.id)) continue
    journeys.push(journey)
  }
  return { journeys, invalidCount }
}

export interface MergeResult {
  journeys: Journey[]
  added: number
  duplicates: number
  /** 保存できる件数の上限を超えたため追加しなかった数 */
  overLimit: number
}

/** 既存の記録を残したまま、まだない記録だけを追加する。新しい順に並べる。 */
export function mergeJourneys(existing: Journey[], incoming: Journey[]): MergeResult {
  const knownIds = new Set(existing.map((journey) => journey.id))
  const room = Math.max(0, MAX_JOURNEYS - existing.length)
  const additions: Journey[] = []
  let duplicates = 0
  let overLimit = 0
  for (const journey of incoming) {
    if (knownIds.has(journey.id)) {
      duplicates += 1
      continue
    }
    if (additions.length >= room) {
      overLimit += 1
      continue
    }
    knownIds.add(journey.id)
    additions.push(journey)
  }
  const journeys = [...existing, ...additions].sort(
    (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
  )
  return { journeys, added: additions.length, duplicates, overLimit }
}

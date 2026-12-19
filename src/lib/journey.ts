import { FILTER_PROFILES, simplifyTrack } from './trackFilter'
import type { ActiveJourney, Journey, JourneyMode, JourneySource } from '../types'

export const createId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `journey-${Date.now()}-${Math.random().toString(16).slice(2)}`

export const createActiveJourney = (mode: JourneyMode, source: JourneySource, now = Date.now()): ActiveJourney => ({
  id: createId(),
  mode,
  source,
  startedAt: now,
  points: [],
  distanceMeters: 0,
  durationSeconds: 0,
  currentSpeedKmh: 0,
  latestAccuracyMeters: null,
  waitingForAccuracy: false,
})

const MODE_LABELS: Record<JourneyMode, string> = {
  road: '車',
  walk: '徒歩',
  rail: '電車',
}

/** 線として残せる最小の地点数 */
export const MIN_SAVED_POINTS = 2

/**
 * 記録中のデータを保存用の Journey に変換する。線にならない（地点が2つ未満）なら null。
 * GPS記録は線の形を保ったまま点を間引いて保存する。距離は間引く前の値を使う。
 */
export function toJourney(active: ActiveJourney, endedAt: number): Journey | null {
  if (active.points.length < MIN_SAVED_POINTS) return null
  const safeEnd = Math.max(endedAt, active.startedAt)
  const dateLabel = new Intl.DateTimeFormat('ja-JP', {
    month: 'numeric',
    day: 'numeric',
  }).format(active.startedAt)
  return {
    id: active.id,
    name: `${MODE_LABELS[active.mode]}の記録 · ${dateLabel}`,
    mode: active.mode,
    source: active.source,
    startedAt: new Date(active.startedAt).toISOString(),
    endedAt: new Date(safeEnd).toISOString(),
    distanceMeters: active.distanceMeters,
    durationSeconds: Math.max(active.durationSeconds, Math.floor((safeEnd - active.startedAt) / 1000)),
    points: active.source === 'gps'
      ? simplifyTrack(active.points, FILTER_PROFILES[active.mode].simplifyToleranceMeters)
      : active.points,
  }
}

/**
 * 前回のセッションで終了できなかった記録を、保存済みの一覧へ戻す。
 * 同じIDの記録がすでにあれば何もしない。
 */
export function mergeRecoveredDraft(journeys: Journey[], draft: ActiveJourney | null): Journey[] | null {
  if (!draft) return null
  const lastPoint = draft.points.at(-1)
  if (!lastPoint) return null
  if (journeys.some((journey) => journey.id === draft.id)) return null
  const recovered = toJourney(draft, lastPoint.timestamp)
  return recovered ? [recovered, ...journeys] : null
}

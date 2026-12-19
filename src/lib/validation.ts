import type { ActiveJourney, Journey, JourneyMode, JourneySource, TrackPoint } from '../types'

/**
 * 端末保存（や将来のバックアップ取り込み）から読んだデータを検証し、
 * 既知のキーだけを持つ新しいオブジェクトとして組み立て直す。
 * 読み込んだオブジェクトをそのまま返さないので、未知のキー（`__proto__` など）は残らない。
 */

/** 記録名の最大文字数（コードポイント単位） */
export const MAX_NAME_LENGTH = 100
/** 1件の記録に含められる地点の最大数。1秒ごとの記録でも50時間以上に相当する。 */
export const MAX_POINTS_PER_JOURNEY = 200_000
/** 読み込む記録の最大件数。超えた分（一覧の末尾＝古い記録）は読み込まない。 */
export const MAX_JOURNEYS = 10_000
/** 1件の距離の上限（地球を1周以上する値は不正とみなす） */
export const MAX_DISTANCE_METERS = 100_000_000
/** 1件の所要時間の上限 */
export const MAX_DURATION_SECONDS = 366 * 24 * 60 * 60
/** 受け付ける時刻の範囲 */
export const MIN_TIMESTAMP = Date.UTC(2000, 0, 1)
export const MAX_TIMESTAMP = Date.UTC(2100, 0, 1)

const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/
const MODE_LABELS: Record<JourneyMode, string> = { road: '車', walk: '徒歩', rail: '電車' }

// 制御文字（改行・タブを含む）は空白に置き換える
const CONTROL_CHARS = /\p{Cc}/gu
// 文字の向きを変える制御文字・幅のない文字は表示を偽装できるため取り除く
const INVISIBLE_CHARS = /[\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isInRange = (value: unknown, min: number, max: number): value is number =>
  isFiniteNumber(value) && value >= min && value <= max

const isTimestamp = (value: unknown): value is number => isInRange(value, MIN_TIMESTAMP, MAX_TIMESTAMP)

const isMode = (value: unknown): value is JourneyMode => value === 'road' || value === 'walk' || value === 'rail'
const isSource = (value: unknown): value is JourneySource => value === 'gps' || value === 'demo'

export const isValidId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value)

/** 記録名から制御文字と見えない文字を除き、空白をまとめて長さを制限する。 */
export function sanitizeName(value: string): string {
  const cleaned = value
    .replace(CONTROL_CHARS, ' ')
    .replace(INVISIBLE_CHARS, '')
    .replace(/\s+/gu, ' ')
    .trim()
  return Array.from(cleaned).slice(0, MAX_NAME_LENGTH).join('').trim()
}

/** ISO形式などの日時文字列を検証し、ミリ秒の時刻にする。範囲外・解釈できなければ null。 */
function parseDate(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > 64) return null
  const time = Date.parse(value)
  return isTimestamp(time) ? time : null
}

export function sanitizeTrackPoint(value: unknown): TrackPoint | null {
  if (!isRecord(value)) return null
  const { latitude, longitude, timestamp, accuracy, speed } = value
  if (!isInRange(latitude, -90, 90) || !isInRange(longitude, -180, 180) || !isTimestamp(timestamp)) {
    return null
  }
  const point: TrackPoint = { latitude, longitude, timestamp }
  // 任意項目は、不正な値なら地点ごと捨てずに項目だけ落とす
  if (isFiniteNumber(accuracy) && accuracy >= 0) point.accuracy = accuracy
  if (speed === null) point.speed = null
  else if (isFiniteNumber(speed) && speed >= 0) point.speed = speed
  return point
}

function sanitizePoints(value: unknown): TrackPoint[] | null {
  if (!Array.isArray(value) || value.length > MAX_POINTS_PER_JOURNEY) return null
  const points: TrackPoint[] = []
  for (const item of value) {
    const point = sanitizeTrackPoint(item)
    if (!point) return null
    points.push(point)
  }
  return points
}

export function sanitizeJourney(value: unknown): Journey | null {
  if (!isRecord(value)) return null
  const { id, name, mode, source, distanceMeters, durationSeconds } = value
  if (!isValidId(id) || typeof name !== 'string' || !isMode(mode) || !isSource(source)) return null
  if (!isInRange(distanceMeters, 0, MAX_DISTANCE_METERS)) return null
  if (!isInRange(durationSeconds, 0, MAX_DURATION_SECONDS)) return null

  const startedAt = parseDate(value.startedAt)
  const endedAt = parseDate(value.endedAt)
  if (startedAt === null || endedAt === null || startedAt > endedAt) return null

  const points = sanitizePoints(value.points)
  if (!points) return null

  return {
    id,
    name: sanitizeName(name) || `${MODE_LABELS[mode]}の記録`,
    mode,
    source,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    distanceMeters,
    durationSeconds,
    points,
  }
}

/** 記録の一覧を検証する。不正な記録と、重複したIDの2件目以降は取り除く。 */
export function sanitizeJourneyList(value: unknown): Journey[] {
  if (!Array.isArray(value)) return []
  const journeys: Journey[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (journeys.length >= MAX_JOURNEYS) break
    const journey = sanitizeJourney(item)
    if (!journey || seen.has(journey.id)) continue
    seen.add(journey.id)
    journeys.push(journey)
  }
  return journeys
}

export function sanitizeActiveJourney(value: unknown): ActiveJourney | null {
  if (!isRecord(value)) return null
  const { id, mode, source, startedAt, distanceMeters, durationSeconds } = value
  if (!isValidId(id) || !isMode(mode) || !isSource(source) || !isTimestamp(startedAt)) return null
  if (!isInRange(distanceMeters, 0, MAX_DISTANCE_METERS)) return null
  if (!isInRange(durationSeconds, 0, MAX_DURATION_SECONDS)) return null
  const points = sanitizePoints(value.points)
  if (!points) return null
  return {
    id,
    mode,
    source,
    startedAt,
    points,
    distanceMeters,
    durationSeconds,
    currentSpeedKmh: 0,
    latestAccuracyMeters: null,
    waitingForAccuracy: false,
  }
}

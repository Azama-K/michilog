import { describe, expect, it } from 'vitest'
import { STARTER_JOURNEYS } from '../data/demo'
import {
  MAX_JOURNEYS,
  MAX_NAME_LENGTH,
  MAX_POINTS_PER_JOURNEY,
  sanitizeActiveJourney,
  sanitizeJourney,
  sanitizeJourneyList,
  sanitizeName,
  sanitizeTrackPoint,
} from './validation'

const point = { latitude: 35.68, longitude: 139.76, timestamp: Date.UTC(2026, 0, 1) }
const base = {
  id: 'journey-1',
  name: '車の記録 · 1/1',
  mode: 'road',
  source: 'gps',
  startedAt: '2026-01-01T00:00:00.000Z',
  endedAt: '2026-01-01T01:00:00.000Z',
  distanceMeters: 1000,
  durationSeconds: 3600,
  points: [point],
}

describe('sanitizeJourney', () => {
  it('keeps valid journeys unchanged', () => {
    for (const journey of STARTER_JOURNEYS) expect(sanitizeJourney(journey)).toEqual(journey)
    expect(sanitizeJourney(base)).toEqual(base)
  })

  it('returns a fresh object with only known keys', () => {
    const parsed = JSON.parse(
      JSON.stringify(base).replace(/}$/, ',"__proto__":{"polluted":true},"extra":"x","constructor":{"prototype":{"p":1}}}'),
    )
    const journey = sanitizeJourney(parsed)!

    expect(journey).not.toBe(parsed)
    expect(Object.keys(journey).sort()).toEqual(Object.keys(base).sort())
    expect(Object.getPrototypeOf(journey)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('rejects an end time before the start time', () => {
    expect(sanitizeJourney({ ...base, endedAt: '2025-12-31T00:00:00.000Z' })).toBeNull()
  })

  it('rejects out-of-range dates and timestamps', () => {
    expect(sanitizeJourney({ ...base, startedAt: '1970-01-01T00:00:00.000Z' })).toBeNull()
    expect(sanitizeJourney({ ...base, endedAt: '2200-01-01T00:00:00.000Z' })).toBeNull()
    expect(sanitizeJourney({ ...base, startedAt: 'not a date' })).toBeNull()
    expect(sanitizeJourney({ ...base, points: [{ ...point, timestamp: -1e15 }] })).toBeNull()
    expect(sanitizeJourney({ ...base, points: [{ ...point, timestamp: 1e15 }] })).toBeNull()
  })

  it('rejects unusable ids, distances and durations', () => {
    expect(sanitizeJourney({ ...base, id: '' })).toBeNull()
    expect(sanitizeJourney({ ...base, id: 'a b<script>' })).toBeNull()
    expect(sanitizeJourney({ ...base, id: 'x'.repeat(101) })).toBeNull()
    expect(sanitizeJourney({ ...base, distanceMeters: -1 })).toBeNull()
    expect(sanitizeJourney({ ...base, distanceMeters: 1e12 })).toBeNull()
    expect(sanitizeJourney({ ...base, durationSeconds: 1e12 })).toBeNull()
  })

  it('rejects journeys with too many points', () => {
    const points = Array.from({ length: MAX_POINTS_PER_JOURNEY + 1 }, () => point)
    expect(sanitizeJourney({ ...base, points })).toBeNull()
  })

  it('normalizes huge and deceptive names', () => {
    const huge = sanitizeJourney({ ...base, name: 'x'.repeat(5_000_000) })!
    expect(Array.from(huge.name)).toHaveLength(MAX_NAME_LENGTH)

    const spoofed = sanitizeJourney({ ...base, name: '記録\n\nOKを押すと全データを送信します\u202e\u200b\t' })!
    expect(spoofed.name).toBe('記録 OKを押すと全データを送信します')

    expect(sanitizeJourney({ ...base, name: '\u202e\n ' })!.name).toBe('車の記録')
    expect(sanitizeJourney({ ...base, name: 42 })).toBeNull()
  })
})

describe('sanitizeTrackPoint', () => {
  it('drops invalid optional fields but keeps the point', () => {
    expect(sanitizeTrackPoint({ ...point, accuracy: 'x', speed: {} })).toEqual(point)
    expect(sanitizeTrackPoint({ ...point, accuracy: -1, speed: -3 })).toEqual(point)
    expect(sanitizeTrackPoint({ ...point, accuracy: 5, speed: null })).toEqual({ ...point, accuracy: 5, speed: null })
    expect(sanitizeTrackPoint({ ...point, speed: 12.5 })).toEqual({ ...point, speed: 12.5 })
  })

  it('rejects points without a valid position', () => {
    expect(sanitizeTrackPoint({ ...point, latitude: 91 })).toBeNull()
    expect(sanitizeTrackPoint({ ...point, longitude: '139' })).toBeNull()
    expect(sanitizeTrackPoint([35, 139])).toBeNull()
    expect(sanitizeTrackPoint(null)).toBeNull()
  })
})

describe('sanitizeJourneyList', () => {
  it('drops invalid entries and later duplicates of an id', () => {
    const duplicate = { ...base, name: '同じIDの別記録' }
    const list = sanitizeJourneyList([base, { id: 'bad', mode: 'plane' }, duplicate, 'text'])

    expect(list).toHaveLength(1)
    expect(list[0].name).toBe(base.name)
  })

  it('caps the number of journeys', () => {
    const many = Array.from({ length: MAX_JOURNEYS + 5 }, (_, index) => ({ ...base, id: `j-${index}`, points: [] }))
    expect(sanitizeJourneyList(many)).toHaveLength(MAX_JOURNEYS)
  })

  it('returns an empty list for non-arrays', () => {
    expect(sanitizeJourneyList({ length: 3 })).toEqual([])
    expect(sanitizeJourneyList(null)).toEqual([])
  })
})

describe('sanitizeActiveJourney', () => {
  const active = {
    id: 'draft-1',
    mode: 'walk',
    source: 'gps',
    startedAt: Date.UTC(2026, 0, 1),
    points: [point],
    distanceMeters: 0,
    durationSeconds: 10,
    currentSpeedKmh: 99,
  }

  it('keeps known fields and resets the live speed', () => {
    const parsed = { ...active, extra: true }
    expect(sanitizeActiveJourney(parsed)).toEqual({ ...active, currentSpeedKmh: 0, latestAccuracyMeters: null, waitingForAccuracy: false })
  })

  it('rejects invalid drafts', () => {
    expect(sanitizeActiveJourney({ ...active, startedAt: -1 })).toBeNull()
    expect(sanitizeActiveJourney({ ...active, id: 'bad id' })).toBeNull()
    expect(sanitizeActiveJourney({ ...active, points: [{ latitude: 'x' }] })).toBeNull()
  })
})

describe('sanitizeName', () => {
  it('collapses whitespace and strips invisible characters', () => {
    expect(sanitizeName('  外苑\u2066通り\u2069\r\nの一部  ')).toBe('外苑通り の一部')
  })
})

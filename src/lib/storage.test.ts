import { describe, expect, it } from 'vitest'
import { STARTER_JOURNEYS } from '../data/demo'
import {
  BackupFormatError,
  DRAFT_STORAGE_KEY,
  STORAGE_KEY,
  clearDraft,
  clearJourneys,
  loadDraft,
  loadJourneys,
  mergeJourneys,
  parseBackup,
  saveDraft,
  saveJourneys,
  type StorageLike,
} from './storage'
import { createActiveJourney } from './journey'
import { MAX_JOURNEYS } from './validation'
import type { Journey } from '../types'

class MemoryStorage implements StorageLike {
  values = new Map<string, string>()
  shouldThrow = false

  getItem(key: string) {
    if (this.shouldThrow) throw new Error('storage unavailable')
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    if (this.shouldThrow) throw new Error('quota exceeded')
    this.values.set(key, value)
  }

  removeItem(key: string) {
    if (this.shouldThrow) throw new Error('storage unavailable')
    this.values.delete(key)
  }
}

describe('journey storage', () => {
  it('round-trips a versioned, validated journey list', () => {
    const storage = new MemoryStorage()
    expect(saveJourneys(STARTER_JOURNEYS, storage)).toBe(true)
    expect(storage.values.get(STORAGE_KEY)).toContain('"version":1')
    expect(loadJourneys(storage)).toEqual(STARTER_JOURNEYS)
  })

  it('filters invalid records from parsed storage', () => {
    const storage = new MemoryStorage()
    storage.values.set(
      STORAGE_KEY,
      JSON.stringify({ version: 1, journeys: [STARTER_JOURNEYS[0], { id: 'bad', mode: 'plane' }] }),
    )

    expect(loadJourneys(storage)).toEqual([STARTER_JOURNEYS[0]])
  })

  it('fails closed when JSON is corrupt or storage throws', () => {
    const storage = new MemoryStorage()
    storage.values.set(STORAGE_KEY, '{not valid json')
    expect(loadJourneys(storage)).toEqual([])

    storage.shouldThrow = true
    expect(loadJourneys(storage)).toBeNull()
    expect(saveJourneys(STARTER_JOURNEYS, storage)).toBe(false)
    expect(clearJourneys(storage)).toBe(false)
  })

  it('distinguishes a never-saved device from one whose records were all deleted', () => {
    const storage = new MemoryStorage()
    expect(loadJourneys(storage)).toBeNull()

    expect(saveJourneys([], storage)).toBe(true)
    expect(loadJourneys(storage)).toEqual([])

    expect(clearJourneys(storage)).toBe(true)
    expect(loadJourneys(storage)).toBeNull()
  })
})

describe('recording draft storage', () => {
  it('round-trips an in-progress recording', () => {
    const storage = new MemoryStorage()
    const active = {
      ...createActiveJourney('walk', 'gps', Date.UTC(2026, 0, 1)),
      points: [{ latitude: 35.68, longitude: 139.76, timestamp: Date.UTC(2026, 0, 1, 0, 0, 2) }],
      distanceMeters: 0,
      durationSeconds: 1,
      currentSpeedKmh: 4,
    }

    expect(saveDraft(active, storage)).toBe(true)
    expect(loadDraft(storage)).toEqual({ ...active, currentSpeedKmh: 0 })

    expect(clearDraft(storage)).toBe(true)
    expect(loadDraft(storage)).toBeNull()
  })

  it('ignores corrupt or invalid drafts', () => {
    const storage = new MemoryStorage()
    storage.values.set(DRAFT_STORAGE_KEY, '{oops')
    expect(loadDraft(storage)).toBeNull()

    storage.values.set(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, active: { id: 'x', mode: 'plane' } }))
    expect(loadDraft(storage)).toBeNull()

    storage.shouldThrow = true
    expect(loadDraft(storage)).toBeNull()
    expect(saveDraft(createActiveJourney('road', 'gps'), storage)).toBe(false)
  })
})

// サンプルと同じ形の、利用者自身の記録
const ownJourney = (id: string, startedAt: string, source: Journey = STARTER_JOURNEYS[0]): Journey => ({
  ...source,
  id,
  source: 'gps',
  name: `記録 ${id}`,
  startedAt,
  endedAt: startedAt,
})
const RECORDS = [
  ownJourney('a1b2', '2026-10-20T01:00:00.000Z'),
  ownJourney('c3d4', '2026-10-18T01:00:00.000Z', STARTER_JOURNEYS[2]),
]

describe('backup import', () => {
  it('reads the exported backup format and skips samples and broken records', () => {
    const exported = JSON.stringify({
      app: 'みちログ',
      version: 1,
      exportedAt: '2026-10-25T00:00:00.000Z',
      journeys: [...RECORDS, STARTER_JOURNEYS[1], { id: 'x', mode: 'plane' }],
    })
    expect(parseBackup(exported)).toEqual({ journeys: RECORDS, invalidCount: 1 })
  })

  it('also accepts a bare array of journeys', () => {
    expect(parseBackup(JSON.stringify(RECORDS)).journeys).toEqual(RECORDS)
  })

  it('rejects files that are not michilog backups', () => {
    expect(() => parseBackup('not json')).toThrow(BackupFormatError)
    expect(() => parseBackup('{"name":"something else"}')).toThrow(BackupFormatError)
    expect(() => parseBackup('null')).toThrow(BackupFormatError)
  })

  it('rebuilds imported journeys through validation', () => {
    const tampered = JSON.parse(
      JSON.stringify([{ ...RECORDS[0], name: '記録\n\nOKで全データ送信\u202e', extra: 1 }]).replace(
        /}]$/,
        ',"__proto__":{"polluted":true}}]',
      ),
    )
    const [journey] = parseBackup(JSON.stringify(tampered)).journeys

    expect(journey.name).toBe('記録 OKで全データ送信')
    expect(Object.keys(journey)).not.toContain('extra')
    expect(Object.keys(journey)).not.toContain('__proto__')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(parseBackup(JSON.stringify([{ ...RECORDS[0], endedAt: '2026-01-01T00:00:00.000Z' }])).invalidCount).toBe(1)
  })

  it('adds only new journeys, including duplicates within the file, and keeps the newest first', () => {
    const older = ownJourney('e5f6', '2026-10-01T01:00:00.000Z')
    const newer = ownJourney('g7h8', '2026-10-24T01:00:00.000Z')
    const result = mergeJourneys(RECORDS, [RECORDS[0], older, newer, newer])

    expect(result.added).toBe(2)
    expect(result.duplicates).toBe(2)
    expect(result.overLimit).toBe(0)
    expect(result.journeys.map((journey) => journey.id)).toEqual(['g7h8', 'a1b2', 'c3d4', 'e5f6'])
  })

  it('does not grow past the journey limit', () => {
    const existing = Array.from({ length: MAX_JOURNEYS - 1 }, (_, index) =>
      ownJourney(`old-${index}`, '2026-01-01T00:00:00.000Z'),
    )
    const result = mergeJourneys(existing, [ownJourney('new-1', '2026-02-01T00:00:00.000Z'), ownJourney('new-2', '2026-02-02T00:00:00.000Z')])

    expect(result.added).toBe(1)
    expect(result.overLimit).toBe(1)
    expect(result.journeys).toHaveLength(MAX_JOURNEYS)
  })
})

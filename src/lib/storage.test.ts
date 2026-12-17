import { describe, expect, it } from 'vitest'
import { STARTER_JOURNEYS } from '../data/demo'
import {
  DRAFT_STORAGE_KEY,
  STORAGE_KEY,
  clearDraft,
  clearJourneys,
  loadDraft,
  loadJourneys,
  saveDraft,
  saveJourneys,
  type StorageLike,
} from './storage'
import { createActiveJourney } from './journey'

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

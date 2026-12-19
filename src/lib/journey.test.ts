import { describe, expect, it } from 'vitest'
import { STARTER_JOURNEYS } from '../data/demo'
import { createActiveJourney, mergeRecoveredDraft, toJourney } from './journey'
import type { ActiveJourney } from '../types'

const draftWithPoints = (): ActiveJourney => ({
  ...createActiveJourney('rail', 'gps', Date.UTC(2026, 11, 1, 0, 0)),
  points: [
    { latitude: 35.68, longitude: 139.76, timestamp: Date.UTC(2026, 11, 1, 0, 1) },
    { latitude: 35.69, longitude: 139.70, timestamp: Date.UTC(2026, 11, 1, 0, 9) },
  ],
  distanceMeters: 6_000,
  durationSeconds: 300,
})

describe('journey conversion', () => {
  it('does not create a journey without points', () => {
    expect(toJourney(createActiveJourney('road', 'gps'), Date.now())).toBeNull()
  })

  it('keeps the recording id and uses the elapsed time', () => {
    const draft = draftWithPoints()
    const journey = toJourney(draft, Date.UTC(2026, 11, 1, 0, 10))

    expect(journey?.id).toBe(draft.id)
    expect(journey?.name).toContain('電車の記録')
    expect(journey?.durationSeconds).toBe(600)
    expect(journey?.points).toEqual(draft.points)
  })
})

describe('draft recovery', () => {
  it('restores an unfinished recording ending at its last point', () => {
    const draft = draftWithPoints()
    const merged = mergeRecoveredDraft(STARTER_JOURNEYS, draft)

    expect(merged).toHaveLength(STARTER_JOURNEYS.length + 1)
    expect(merged?.[0].id).toBe(draft.id)
    expect(merged?.[0].endedAt).toBe(new Date(Date.UTC(2026, 11, 1, 0, 9)).toISOString())
    expect(merged?.[0].durationSeconds).toBe(540)
  })

  it('skips drafts that are empty, missing, or already saved', () => {
    const draft = draftWithPoints()
    const saved = toJourney(draft, Date.now())!

    expect(mergeRecoveredDraft([], null)).toBeNull()
    expect(mergeRecoveredDraft([], createActiveJourney('walk', 'gps'))).toBeNull()
    expect(mergeRecoveredDraft([saved], draft)).toBeNull()
  })
})

describe('saving with GPS cleanup', () => {
  // 北へ10mずつまっすぐ進む21点
  const straight = Array.from({ length: 21 }, (_, index) => ({
    latitude: 35.68 + (index * 10) / 111_320,
    longitude: 139.76,
    timestamp: Date.UTC(2026, 11, 1, 0, 0, index * 2),
    accuracy: 5,
  }))
  const recording = (source: 'gps' | 'demo') => ({
    ...createActiveJourney('road', source, Date.UTC(2026, 11, 1)),
    points: straight,
    distanceMeters: 200,
    durationSeconds: 40,
  })

  it('does not save a single point, which cannot form a line', () => {
    const single = { ...recording('gps'), points: straight.slice(0, 1) }
    expect(toJourney(single, Date.UTC(2026, 11, 1, 0, 1))).toBeNull()
  })

  it('thins a straight GPS track to its ends but keeps the measured distance', () => {
    const journey = toJourney(recording('gps'), Date.UTC(2026, 11, 1, 0, 1))!
    expect(journey.points).toEqual([straight[0], straight[20]])
    expect(journey.distanceMeters).toBe(200)
  })

  it('keeps demo tracks as they are', () => {
    expect(toJourney(recording('demo'), Date.UTC(2026, 11, 1, 0, 1))!.points).toHaveLength(21)
  })
})

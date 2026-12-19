import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO_TRACKS } from '../data/demo'
import { calculateSpeedKmh, distanceBetween } from '../lib/geo'
import { MIN_SAVED_POINTS, createActiveJourney, toJourney } from '../lib/journey'
import { FILTER_PROFILES, evaluatePoint } from '../lib/trackFilter'
import { clearDraft, saveDraft } from '../lib/storage'
import type { ActiveJourney, Journey, JourneyMode, RecorderStatus, TrackPoint } from '../types'

interface UseJourneyRecorderOptions {
  mode: JourneyMode
  onSave: (journey: Journey) => void
}

/** 記録中データを端末へ一時保存する最短間隔 */
const DRAFT_SAVE_INTERVAL_MS = 5_000

const SIGNAL_LOST_MESSAGE = '現在地を取得できていません。電波が戻ると自動で記録を続けます。'

export function useJourneyRecorder({ mode, onSave }: UseJourneyRecorderOptions) {
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const [active, setActive] = useState<ActiveJourney | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [warningMessage, setWarningMessage] = useState('')
  const activeRef = useRef<ActiveJourney | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const demoTimerRef = useRef<number | null>(null)
  const lastDraftSaveRef = useRef(0)

  const persistDraft = useCallback((force = false) => {
    const current = activeRef.current
    if (!current) return
    const now = Date.now()
    if (!force && now - lastDraftSaveRef.current < DRAFT_SAVE_INTERVAL_MS) return
    lastDraftSaveRef.current = now
    saveDraft(current)
  }, [])

  const updateActive = useCallback((updater: (current: ActiveJourney) => ActiveJourney) => {
    const current = activeRef.current
    if (!current) return
    const next = updater(current)
    activeRef.current = next
    setActive(next)
  }, [])

  const stopResources = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (demoTimerRef.current !== null) {
      window.clearInterval(demoTimerRef.current)
      demoTimerRef.current = null
    }
  }, [])

  const begin = useCallback((source: 'gps' | 'demo') => {
    const journey = createActiveJourney(mode, source)
    activeRef.current = journey
    setActive(journey)
    setErrorMessage('')
    setWarningMessage('')
    lastDraftSaveRef.current = 0
    timerRef.current = window.setInterval(() => {
      updateActive((current) => ({
        ...current,
        durationSeconds: Math.max(0, Math.floor((Date.now() - current.startedAt) / 1000)),
      }))
    }, 1000)
    return journey
  }, [mode, updateActive])

  const finish = useCallback(() => {
    const current = activeRef.current
    stopResources()
    activeRef.current = null
    setActive(null)
    setWarningMessage('')
    const journey = current ? toJourney(current, Date.now()) : null
    if (!journey) {
      clearDraft()
      setStatus('error')
      setErrorMessage(
        current && current.points.length > 0 && current.points.length < MIN_SAVED_POINTS
          ? '移動がほとんど記録されなかったため、保存しませんでした。'
          : current?.latestAccuracyMeters != null
            ? 'GPSの精度が低い状態が続いたため、記録は保存しませんでした。空が開けた場所でお試しください。'
            : '位置を取得できなかったため、記録は保存しませんでした。',
      )
      return
    }

    onSave(journey)
    // 本保存の後に一時保存を消す。順序が逆だと、間で落ちた場合に記録が失われる。
    clearDraft()
    setStatus('idle')
  }, [onSave, stopResources])

  const appendPoint = useCallback((point: TrackPoint) => {
    const countBefore = activeRef.current?.points.length ?? 0
    updateActive((current) => {
      const previous = current.points.at(-1)
      const accuracy = typeof point.accuracy === 'number' ? point.accuracy : null
      // デモ記録は既知の経路なので、GPS用のノイズ除去を通さない
      const decision = current.source === 'gps'
        ? evaluatePoint(previous, point, FILTER_PROFILES[current.mode])
        : 'accepted'
      if (decision !== 'accepted') {
        return {
          ...current,
          latestAccuracyMeters: accuracy,
          waitingForAccuracy: decision === 'low-accuracy',
          // 停止中のふらつきは「止まっている」とみなす
          currentSpeedKmh: decision === 'too-close' ? 0 : current.currentSpeedKmh,
        }
      }
      const addedDistance = previous ? distanceBetween(previous, point) : 0
      return {
        ...current,
        points: [...current.points, point],
        distanceMeters: current.distanceMeters + addedDistance,
        currentSpeedKmh: calculateSpeedKmh(previous, point),
        latestAccuracyMeters: accuracy,
        waitingForAccuracy: false,
      }
    })
    const countAfter = activeRef.current?.points.length ?? 0
    // 採用した点があるときだけ一時保存する。最初の点はすぐに保存する。
    if (countAfter > countBefore) persistDraft(countAfter === 1)
  }, [persistDraft, updateActive])

  const startGps = useCallback(() => {
    if (status === 'recording' || status === 'requesting') return
    if (!('geolocation' in navigator)) {
      setStatus('error')
      setErrorMessage('このブラウザでは位置情報を利用できません。デモ記録をお試しください。')
      return
    }

    begin('gps')
    setStatus('requesting')
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        setStatus('recording')
        setWarningMessage('')
        appendPoint({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          timestamp: position.timestamp,
          accuracy: position.coords.accuracy,
          speed: position.coords.speed,
        })
      },
      (error) => {
        if (error.code !== error.PERMISSION_DENIED) {
          // トンネルや地下などで一時的に取れないだけなので、監視は続ける。
          // ここまでの地点は失わない。
          setWarningMessage(SIGNAL_LOST_MESSAGE)
          persistDraft(true)
          return
        }

        const current = activeRef.current
        if (current && current.points.length > 0) {
          // 記録の途中で許可が取り消された場合は、取得済みの区間を保存して終える。
          stopResources()
          activeRef.current = null
          setActive(null)
          setWarningMessage('')
          const journey = toJourney(current, Date.now())
          if (journey) onSave(journey)
          clearDraft()
          setStatus('error')
          setErrorMessage('位置情報の許可が取り消されたため、ここまでの区間を保存して記録を終了しました。')
          return
        }

        stopResources()
        activeRef.current = null
        setActive(null)
        setWarningMessage('')
        clearDraft()
        setStatus('error')
        setErrorMessage('位置情報が許可されていません。ブラウザの設定を確認するか、デモ記録をお試しください。')
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    )
  }, [appendPoint, begin, onSave, persistDraft, status, stopResources])

  const startDemo = useCallback(() => {
    if (status === 'recording' || status === 'requesting') return
    const started = begin('demo')
    setStatus('recording')
    const sourcePoints = DEMO_TRACKS[mode]
    let index = 0
    const addNextPoint = () => {
      const source = sourcePoints[index]
      appendPoint({ ...source, timestamp: started.startedAt + index * 20_000 })
      index += 1
      if (index >= sourcePoints.length) {
        if (demoTimerRef.current !== null) window.clearInterval(demoTimerRef.current)
        demoTimerRef.current = null
      }
    }
    addNextPoint()
    demoTimerRef.current = window.setInterval(addNextPoint, 700)
  }, [appendPoint, begin, mode, status])

  const dismissError = useCallback(() => {
    setErrorMessage('')
    setStatus('idle')
  }, [])

  const isActive = status === 'recording' || status === 'requesting'

  // タブを隠す・閉じる直前に、記録中データを必ず一時保存する。
  useEffect(() => {
    if (!isActive) return
    const flush = () => persistDraft(true)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [isActive, persistDraft])

  // 記録中は画面の自動消灯を防ぐ。消灯するとブラウザが位置取得を止めるため。
  useEffect(() => {
    if (!isActive || !('wakeLock' in navigator)) return
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (cancelled) {
          void next.release()
          return
        }
        sentinel = next
      } catch {
        // 省電力モードなどで拒否されることがある。記録自体は続ける。
      }
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (sentinel && !sentinel.released) void sentinel.release()
    }
  }, [isActive])

  useEffect(() => stopResources, [stopResources])

  return {
    status,
    active,
    errorMessage,
    warningMessage,
    startGps,
    startDemo,
    finish,
    dismissError,
  }
}

import { useEffect, useMemo, useRef, useState } from 'react'
import type { LatLngExpression, LatLngTuple } from 'leaflet'
import {
  AttributionControl,
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  ZoomControl,
  useMap,
  useMapEvent,
} from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { MODE_COLORS, RECORDING_COLOR } from '../lib/modeColors'
import type { Journey, JourneyMode, TrackPoint } from '../types'
import { Icon } from './Icon'
import { ModeSwitch } from './ModeSwitch'

interface MapCanvasProps {
  mode: JourneyMode
  onModeChange: (mode: JourneyMode) => void
  isRecording: boolean
  activePoints: TrackPoint[]
  journeys: Journey[]
  focusJourneyId?: string
}

const DEFAULT_CENTER: LatLngExpression = [35.6812, 139.7671]

function toLatLngs(points: TrackPoint[]): LatLngTuple[] {
  return points.map((point) => [point.latitude, point.longitude])
}

/** 記録中に追従するときの最低ズーム */
const FOLLOW_MIN_ZOOM = 15

interface ViewportControllerProps {
  activePoints: TrackPoint[]
  overviewPoints: TrackPoint[]
  focusRequest: number
  following: boolean
  onUserDrag: () => void
}

function ViewportController({
  activePoints,
  overviewPoints,
  focusRequest,
  following,
  onUserDrag,
}: ViewportControllerProps) {
  const map = useMap()
  const hasActive = activePoints.length > 0
  const latest = activePoints.at(-1)
  // 追従を始めた直後だけズームを合わせ、その後は利用者のズームを保つ
  const needsZoomRef = useRef(true)

  // dragstart は利用者の操作でだけ発生する（プログラムによる移動では発生しない）
  useMapEvent('dragstart', onUserDrag)

  // 記録していないとき: 選択中の記録、または通った道全体を収める
  useEffect(() => {
    if (hasActive) return
    needsZoomRef.current = true
    if (overviewPoints.length === 0) {
      map.setView(DEFAULT_CENTER, 12, { animate: true })
      return
    }
    if (overviewPoints.length === 1) {
      map.setView([overviewPoints[0].latitude, overviewPoints[0].longitude], 16, { animate: true })
      return
    }
    map.fitBounds(toLatLngs(overviewPoints), { animate: true, maxZoom: 16, padding: [56, 56] })
  }, [focusRequest, hasActive, map, overviewPoints])

  useEffect(() => {
    if (!following) needsZoomRef.current = true
  }, [following])

  // 記録中: 追従している間だけ現在地へ移動する。ドラッグ後は地図を動かさない
  useEffect(() => {
    if (!latest || !following) return
    const target: LatLngTuple = [latest.latitude, latest.longitude]
    if (needsZoomRef.current) {
      needsZoomRef.current = false
      map.setView(target, Math.max(map.getZoom(), FOLLOW_MIN_ZOOM), { animate: true })
      return
    }
    map.panTo(target, { animate: true })
  }, [focusRequest, following, latest, map])

  return null
}

export function MapCanvas({
  mode,
  onModeChange,
  isRecording,
  activePoints,
  journeys,
  focusJourneyId,
}: MapCanvasProps) {
  const [focusRequest, setFocusRequest] = useState(0)
  const [tileStatus, setTileStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const focusJourney = useMemo(
    () => journeys.find((journey) => journey.id === focusJourneyId),
    [focusJourneyId, journeys],
  )
  const allCoveragePoints = useMemo(() => journeys.flatMap((journey) => journey.points), [journeys])
  const overviewPoints = focusJourney?.points ?? allCoveragePoints
  const [following, setFollowing] = useState(true)
  const isFollowPaused = isRecording && activePoints.length > 0 && !following

  // 記録を始めるたびに現在地への追従を再開する
  useEffect(() => {
    if (isRecording) setFollowing(true)
  }, [isRecording])
  const activeLatLngs = useMemo(() => toLatLngs(activePoints), [activePoints])

  return (
    <section className="map-canvas" aria-label="これまでに通った道の地図">
      <ModeSwitch
        mode={mode}
        onChange={onModeChange}
        disabled={isRecording}
        className="mobile-mode-switch"
      />

      <MapContainer
        center={DEFAULT_CENTER}
        zoom={12}
        zoomControl={false}
        attributionControl={false}
        preferCanvas
        className="leaflet-map"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          eventHandlers={{
            load: () => setTileStatus('ready'),
            tileerror: () => setTileStatus('error'),
          }}
        />
        <ZoomControl position="topright" />
        <AttributionControl position="bottomright" prefix={false} />
        <ViewportController
          activePoints={activePoints}
          overviewPoints={overviewPoints}
          focusRequest={focusRequest}
          following={following}
          onUserDrag={() => {
            if (isRecording) setFollowing(false)
          }}
        />

        {journeys.map((journey) => {
          const positions = toLatLngs(journey.points)
          if (positions.length < 2) return null
          return (
            <Polyline
              key={journey.id}
              positions={positions}
              pathOptions={{
                color: MODE_COLORS[journey.mode],
                lineCap: 'round',
                lineJoin: 'round',
                opacity: 0.9,
                weight: 6,
              }}
            />
          )
        })}

        {activeLatLngs.length > 1 ? (
          <Polyline
            positions={activeLatLngs}
            pathOptions={{
              color: RECORDING_COLOR,
              lineCap: 'round',
              lineJoin: 'round',
              opacity: 1,
              weight: 7,
            }}
          />
        ) : null}

        {activePoints.length > 0 ? (
          <>
            <CircleMarker
              center={[activePoints[0].latitude, activePoints[0].longitude]}
              radius={6}
              pathOptions={{ color: '#ffffff', fillColor: RECORDING_COLOR, fillOpacity: 1, weight: 3 }}
            />
            <CircleMarker
              center={[activePoints.at(-1)!.latitude, activePoints.at(-1)!.longitude]}
              radius={9}
              pathOptions={{ color: '#ffffff', fillColor: '#246bfd', fillOpacity: 1, weight: 3 }}
            />
          </>
        ) : null}
      </MapContainer>

      <div className="map-legend" aria-label="地図の凡例">
        <span><i className="legend-road" />車</span>
        <span><i className="legend-walk" />徒歩</span>
        <span><i className="legend-rail" />電車</span>
        <span><i className="legend-recording" />記録中</span>
      </div>
      <button
        className="map-recenter-control"
        type="button"
        onClick={() => {
          if (isRecording) setFollowing(true)
          setFocusRequest((current) => current + 1)
        }}
        aria-label={isRecording ? '現在地を地図の中心に戻す' : '通った道を地図に収める'}
        title={isRecording ? '現在地に戻る' : '通った道をすべて表示'}
      >
        <Icon name="location" />
      </button>
      {isFollowPaused ? (
        <button
          className="map-follow-button"
          type="button"
          onClick={() => {
            setFollowing(true)
            setFocusRequest((current) => current + 1)
          }}
        >
          <Icon name="location" size={17} />
          現在地に戻る
        </button>
      ) : null}
      {tileStatus === 'error' ? (
        <p className="map-tile-error" role="status">背景地図を読み込めません。インターネット接続をご確認ください。</p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {tileStatus === 'loading' ? '背景地図を読み込んでいます' : tileStatus === 'ready' ? '背景地図を表示しました' : '背景地図を読み込めませんでした'}
      </p>
    </section>
  )
}

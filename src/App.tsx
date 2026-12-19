import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppHeader, MobileNav } from './components/AppHeader'
import { HistoryView } from './components/HistoryView'
import { MapCanvas } from './components/MapCanvas'
import { RecordingPanel } from './components/RecordingPanel'
import { STARTER_JOURNEYS } from './data/demo'
import { useJourneyRecorder } from './hooks/useJourneyRecorder'
import { mergeRecoveredDraft } from './lib/journey'
import {
  BackupFormatError,
  MAX_BACKUP_BYTES,
  clearDraft,
  isSampleJourneyId,
  loadDraft,
  loadJourneys,
  mergeJourneys,
  parseBackup,
  saveJourneys,
} from './lib/storage'
import type { AppView, Journey, JourneyMode } from './types'

interface InitialState {
  journeys: Journey[]
  recovered: boolean
}

// 副作用を持たない初期化。StrictMode で二重に呼ばれても結果は同じになる。
function readInitialState(): InitialState {
  const saved = loadJourneys()
  const merged = mergeRecoveredDraft(saved ?? [], loadDraft())
  if (merged) return { journeys: merged, recovered: true }
  // 一度も保存していない端末だけサンプルを表示する。全件削除後は空のまま。
  return { journeys: saved ?? STARTER_JOURNEYS, recovered: false }
}

function App() {
  const [activeView, setActiveView] = useState<AppView>('map')
  const [mode, setMode] = useState<JourneyMode>('road')
  const [initialState] = useState(readInitialState)
  const [journeys, setJourneys] = useState<Journey[]>(initialState.journeys)
  // ファイルの読み込みを待つ間に記録が増えても取りこぼさないよう、最新の一覧を参照できるようにする
  const journeysRef = useRef(journeys)
  useEffect(() => {
    journeysRef.current = journeys
  }, [journeys])
  const [focusJourneyId, setFocusJourneyId] = useState('')
  const [notice, setNotice] = useState('')

  // 通知は読み終える程度の時間で自動的に消す（長い文ほど長く表示する）
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), Math.min(12_000, 4_000 + notice.length * 60))
    return () => window.clearTimeout(timer)
  }, [notice])

  // 前回終了できなかった記録を本保存へ移し、一時保存を消す（何度実行しても同じ結果）。
  useEffect(() => {
    if (!initialState.recovered) {
      clearDraft()
      return
    }
    if (saveJourneys(initialState.journeys)) {
      clearDraft()
      setNotice('前回終了できなかった記録を復元して保存しました。')
    } else {
      setNotice('前回の記録を復元しましたが、端末へ保存できませんでした。空き容量やブラウザ設定をご確認ください。')
    }
  }, [initialState])
  const [menuOpen, setMenuOpen] = useState(false)

  const persist = useCallback((nextJourneys: Journey[]) => {
    setJourneys(nextJourneys)
    const stored = saveJourneys(nextJourneys)
    if (!stored) setNotice('ブラウザの保存領域を利用できません。記録はこの画面を閉じると失われます。')
  }, [])

  const handleJourneySaved = useCallback((journey: Journey) => {
    setJourneys((current) => {
      const next = [journey, ...current]
      if (!saveJourneys(next)) {
        setNotice('記録は作成しましたが、端末へ保存できませんでした。空き容量やブラウザ設定をご確認ください。')
      } else {
        setNotice('記録をこの端末に保存しました。')
      }
      return next
    })
    setFocusJourneyId(journey.id)
  }, [])

  const recorder = useJourneyRecorder({ mode, onSave: handleJourneySaved })
  const isRecording = recorder.status === 'recording' || recorder.status === 'requesting'
  const coverageDistance = useMemo(
    () => journeys.reduce((total, journey) => total + journey.distanceMeters, 0),
    [journeys],
  )

  const changeView = (view: AppView) => {
    setMenuOpen(false)
    setActiveView(view)
  }

  const selectJourney = (journey: Journey) => {
    setFocusJourneyId(journey.id)
    setMode(journey.mode)
    setActiveView('map')
    setNotice(`${journey.name}の区間を中心に表示しました。通った道は車・徒歩・電車の色分けで残ります。`)
  }

  const deleteJourney = (journeyId: string) => {
    const target = journeys.find((journey) => journey.id === journeyId)
    if (!target || !window.confirm(`「${target.name}」をこの端末から削除しますか？`)) return
    const next = journeys.filter((journey) => journey.id !== journeyId)
    persist(next)
    if (focusJourneyId === journeyId) setFocusJourneyId('')
    setNotice('選択した記録を削除しました。')
  }

  const clearAll = () => {
    if (!window.confirm('すべての記録をこの端末から削除します。この操作は元に戻せません。続けますか？')) return
    // キーを消すと次回起動時にサンプルが再表示されるため、空の一覧として保存する。
    const stored = saveJourneys([])
    setJourneys([])
    setFocusJourneyId('')
    setNotice(stored ? 'すべての記録を削除しました。' : 'この画面からは削除しましたが、端末の保存領域を更新できませんでした。')
  }

  const exportJourneys = () => {
    const payload = JSON.stringify({ app: 'みちログ', version: 1, exportedAt: new Date().toISOString(), journeys }, null, 2)
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `michilog-backup-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    setNotice('バックアップを書き出しました。')
  }

  const importJourneys = async (file: File) => {
    setMenuOpen(false)
    if (file.size > MAX_BACKUP_BYTES) {
      setNotice('ファイルが大きすぎるため読み込めませんでした（上限20MB）。')
      return
    }
    try {
      const { journeys: incoming, invalidCount } = parseBackup(await file.text())
      // 一度も保存していない端末では、表示中のサンプル経路を取り込み先に含めない
      const current = journeysRef.current
      const base = loadJourneys() === null ? current.filter((journey) => !isSampleJourneyId(journey.id)) : current
      const result = mergeJourneys(base, incoming)
      if (result.added > 0) {
        if (!saveJourneys(result.journeys)) {
          setNotice('端末の保存領域が足りないため、読み込んだ記録を保存できませんでした。')
          return
        }
        setJourneys(result.journeys)
        setFocusJourneyId('')
        setActiveView('map')
      }
      const details = [
        result.duplicates > 0 ? `既にある${result.duplicates}件は重複のため省略` : '',
        invalidCount > 0 ? `形式が正しくない${invalidCount}件は読み飛ばし` : '',
        result.overLimit > 0 ? `件数の上限を超えた${result.overLimit}件は追加せず` : '',
      ].filter(Boolean).join('、')
      setNotice(`${result.added}件の記録を読み込みました。${details ? `（${details}）` : ''}`)
    } catch (error) {
      setNotice(error instanceof BackupFormatError ? error.message : 'ファイルを読み込めませんでした。')
    }
  }

  return (
    <div className="app-shell">
      <AppHeader
        activeView={activeView}
        mode={mode}
        isRecording={isRecording}
        onModeChange={setMode}
        onViewChange={changeView}
        onExport={exportJourneys}
        onSettings={() => setMenuOpen((current) => !current)}
        settingsOpen={menuOpen}
      />

      {menuOpen ? (
        <aside className="mobile-menu-panel" aria-label="設定とデータ">
          <h2>設定とデータ</h2>
          <p>通った区間はこの端末だけに保存されます。誤差の大きいGPS点や停車中のふらつきは除いていますが、道路や線路への自動吸着はまだ行いません。</p>
          <p className="mobile-menu-note">
            背景地図の画像はOpenStreetMapから取得するため、地図に表示している範囲（記録中は現在地の周辺）が、OpenStreetMapの地図サーバーに通信元のIPアドレスとともに伝わります。GPSの記録データそのものは送信しません。
          </p>
          <dl>
            <div><dt>保存済み</dt><dd>{journeys.length}件</dd></div>
            <div><dt>累計距離</dt><dd>{(coverageDistance / 1000).toFixed(1)}km</dd></div>
          </dl>
          <button type="button" onClick={() => { setMenuOpen(false); recorder.startDemo() }} disabled={isRecording}>動作確認用のデモ記録</button>
          <button type="button" onClick={exportJourneys} disabled={journeys.length === 0}>JSONでバックアップ</button>
          <ImportButton className="menu-secondary-button" onFile={importJourneys} />
          <button type="button" onClick={() => changeView('history')}>履歴を開く</button>
          <button className="mobile-menu-close" type="button" onClick={() => setMenuOpen(false)}>閉じる</button>
        </aside>
      ) : null}

      {activeView === 'history' ? (
        <HistoryView
          journeys={journeys}
          onSelect={selectJourney}
          onDelete={deleteJourney}
          onClear={clearAll}
          onExport={exportJourneys}
          importButton={<ImportButton className="export-button is-secondary" onFile={importJourneys} />}
        />
      ) : (
        <main className="map-view">
          <MapCanvas
            mode={mode}
            onModeChange={setMode}
            isRecording={isRecording}
            activePoints={recorder.active?.points ?? []}
            journeys={journeys}
            focusJourneyId={focusJourneyId}
          />
          <RecordingPanel
            status={recorder.status}
            active={recorder.active}
            errorMessage={recorder.errorMessage}
            warningMessage={recorder.warningMessage}
            onStartGps={recorder.startGps}
            onFinish={recorder.finish}
            onDismissError={recorder.dismissError}
          />
        </main>
      )}

      {notice ? (
        <button className="notice-toast" type="button" onClick={() => setNotice('')} aria-live="polite">
          {notice}
        </button>
      ) : null}
      <MobileNav
        activeView={activeView}
        settingsOpen={menuOpen}
        onViewChange={changeView}
        onSettings={() => setMenuOpen((current) => !current)}
      />
    </div>
  )
}

/** バックアップJSONを選ぶボタン。ファイルは端末内で読むだけで、どこにも送らない。 */
function ImportButton({ className, onFile }: { className: string; onFile: (file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <button className={className} type="button" onClick={() => inputRef.current?.click()}>
        バックアップを読み込む
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          // 同じファイルをもう一度選べるように値を戻す
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
    </>
  )
}

export default App

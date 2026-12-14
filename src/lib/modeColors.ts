import type { JourneyMode } from '../types'

/** 交通手段ごとの経路色。styles.css の --mode-* と同じ値にする。 */
export const MODE_COLORS: Record<JourneyMode, string> = {
  road: '#1769f4',
  walk: '#16a34a',
  rail: '#8b3fd9',
}

export const RECORDING_COLOR = '#ff6248'

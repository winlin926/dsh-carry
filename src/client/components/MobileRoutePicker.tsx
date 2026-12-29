import * as React from 'react'
import { browserMode, saveBrowserMode, type ConnectionMode } from '../../shared/connection-mode.js'
import { getNativeRoutePreference, type DshCarryNativeBridge } from '../../shared/native-bridge.js'
import { latencyTone, type ClientLocale, type RemoteSnapshot } from '../model.js'
import { measureBrowserRoutes, openNativeSettings } from './mobile-control-helpers.js'
import { ChevronDownIcon, RefreshIcon, useText } from './Primitives.js'

export function LatencyReading({ ms }: { ms?: number }) {
  const tone = latencyTone(ms)
  return tone ? (
    <span className="dsrc-m-latency" data-tone={tone} data-width={String(ms).length > 3 ? 'long' : undefined}>
      <strong>{ms}</strong> ms
    </span>
  ) : null
}

interface RoutePickerProps {
  nativeBridge: DshCarryNativeBridge | null
  fingerprint?: string
  entry: 'lan' | 'public'
  activeRoute: RemoteSnapshot['route']
  routeName: (route: RemoteSnapshot['route']) => string | undefined
  locale?: ClientLocale
}

export function MobileRoutePicker({
  nativeBridge,
  fingerprint,
  entry,
  activeRoute,
  routeName,
  locale,
}: RoutePickerProps) {
  const text = useText(locale)
  const routesId = React.useId()
  const [readings, setReadings] = React.useState<
    { route: 'lan' | 'public' | 'direct' | 'current'; ms?: number | null }[]
  >([])
  const [reprobeNote, setReprobeNote] = React.useState('')
  const nativePreference = getNativeRoutePreference(nativeBridge)
  const [routeDetails, setRouteDetails] = React.useState(false)
  const mode = nativePreference ?? browserMode(fingerprint)
  const entryMode: ConnectionMode = entry === 'lan' ? 'lan-only' : 'public-only'
  const modeLabel = (value: typeof mode) =>
    ({
      auto: text('自动选路', 'Automatic'),
      'lan-only': text('仅使用局域网', 'LAN only'),
      'public-only': text('仅使用公网', 'Public only'),
      lan: text('局域网优先', 'Prefer LAN'),
      public: text('公网优先', 'Prefer public'),
    })[value]

  const handleSelectMode = (next: ConnectionMode) => {
    if (!fingerprint || mode === next) return
    if (next !== 'auto' && document.documentElement.hasAttribute('data-dsh-rc-writing')) {
      setReprobeNote(text('请等待传输结束', 'Wait for transfer'))
      return
    }
    if (!saveBrowserMode(fingerprint, next)) setReprobeNote(text('无法保存设置', 'Could not save'))
  }

  const nativeRoutes = !!nativePreference && typeof nativeBridge?.openAppSettings === 'function'
  const openRoutes = () => {
    if (!nativeRoutes) {
      setRouteDetails(!routeDetails)
      return
    }
    setReprobeNote(
      openNativeSettings(nativeBridge, 'routes')
        ? ''
        : text('无法打开连接方式，请从设备列表更改。', 'Could not open connection modes. Try the device list.'),
    )
  }
  const checkingRoute = readings.some(({ ms }) => ms === undefined)
  const checkRoutes = React.useCallback(() => {
    setReprobeNote('')
    const jobs = measureBrowserRoutes(entry, mode !== 'lan-only' && mode !== 'public-only')
    setReadings(jobs)
    for (const job of jobs) {
      void Promise.resolve(job.reading)
        .catch(() => undefined)
        .then((ms) => {
          setReadings((rows) => rows.map((row) => (row === job ? { route: job.route, ms: ms ?? null } : row)))
        })
    }
  }, [entry, mode])
  React.useEffect(() => {
    if (routeDetails && !nativeRoutes) checkRoutes()
  }, [routeDetails, nativeRoutes, checkRoutes])

  return (
    <>
      <button
        type="button"
        className="dsrc-m-row dsrc-m-mode-button"
        data-action={nativeRoutes ? 'choose-native-route' : 'choose-browser-route'}
        aria-expanded={nativeRoutes ? undefined : routeDetails}
        aria-controls={nativeRoutes ? undefined : routesId}
        aria-haspopup={nativeRoutes ? 'dialog' : undefined}
        onClick={openRoutes}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 7h17l-4-4M21 17H4l4 4" />
        </svg>
        <strong>{text('连接方式与测速', 'Mode & latency')}</strong>
        <span className="dsrc-m-mode" aria-live="polite" aria-atomic="true">
          {modeLabel(mode)}
        </span>
        <ChevronDownIcon className="dsrc-m-chevron" />
      </button>
      {nativeRoutes && reprobeNote && (
        <div className="dsrc-m-route-block" role="alert">
          {reprobeNote}
        </div>
      )}
      {!nativeRoutes && (
        <div className="dsrc-m-route-reveal" id={routesId} aria-hidden={!routeDetails} inert={!routeDetails}>
          <div className="dsrc-m-route-block">
            {!nativePreference && (
              <fieldset className="dsrc-m-seg" aria-label={text('连接方式', 'Connection mode')}>
                {(['auto', entryMode] as const).map((value) => (
                  <button
                    type="button"
                    key={value}
                    data-line={value}
                    aria-pressed={mode === value}
                    disabled={!fingerprint}
                    onClick={() => handleSelectMode(value)}
                  >
                    {modeLabel(value)}
                  </button>
                ))}
              </fieldset>
            )}
            <div className="dsrc-m-readings" aria-live="polite">
              {readings.map(({ route, ms }) => (
                <div key={route} data-route={route} data-current={route === activeRoute}>
                  <span>
                    {route === 'current' ? text('本次检测', 'Result') : routeName(route)}
                    {route === activeRoute && text(' · 当前', ' · Active')}
                  </span>
                  {ms == null ? (
                    <span>{ms === undefined ? text('检测中…', 'Checking…') : text('未响应', 'No response')}</span>
                  ) : (
                    <LatencyReading ms={ms} />
                  )}
                </div>
              ))}
            </div>
            <div className="dsrc-m-route-bottom">
              <span role="status">
                {reprobeNote ||
                  (nativePreference && text('请在 App 中更改连接方式。', 'Change the connection mode in the app.'))}
              </span>
              <button
                type="button"
                disabled={checkingRoute}
                className="dsrc-m-link"
                data-action="reprobe-route"
                onClick={checkRoutes}
              >
                <RefreshIcon />
                {checkingRoute ? text('检测中…', 'Checking…') : text('重新检测', 'Check again')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

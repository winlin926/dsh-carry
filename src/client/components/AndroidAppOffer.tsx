import { DSH_CARRY_LOGO_DATA_URL } from './dsh-carry-logo.js'
import type { useMobileAndroidApp } from './useMobileAndroidApp.js'
import { InlineNotice } from './Primitives.js'

export function AndroidAppOffer({
  app,
  text,
}: {
  app: ReturnType<typeof useMobileAndroidApp>
  text: (zh: string, en: string) => string
}) {
  const {
    androidAppInfo,
    androidAppUpdateAvailable,
    androidAppBusy,
    androidAppNotice,
    androidAppFallback,
    handleDismissAndroidApp,
    handleGithubAndroidDownload,
    handleDownloadAndroidApp,
  } = app
  if (!androidAppInfo) return null
  return (
    <section
      className="dsrc-m-section"
      data-section="mobile-android-app"
      aria-label={
        androidAppUpdateAvailable ? text('发现新版 App', 'App update available') : text('获取 App', 'Get the App')
      }
    >
      <div className="dsrc-m-app-card">
        <div className="dsrc-m-app-row">
          <img className="dsrc-m-app-logo" src={DSH_CARRY_LOGO_DATA_URL} alt="" aria-hidden="true" />
          <strong className="dsrc-m-app-copy">
            {androidAppUpdateAvailable ? `Carry v${androidAppInfo.manifest.versionName}` : 'DSH Carry'}
          </strong>
          <button
            type="button"
            className="dsrc-m-app-download"
            data-action="download-android-app"
            disabled={androidAppBusy}
            aria-busy={androidAppBusy}
            onClick={() => void handleDownloadAndroidApp()}
          >
            {androidAppBusy
              ? text('准备中…', 'Preparing…')
              : androidAppUpdateAvailable
                ? text('更新', 'Update')
                : text('下载', 'Download')}
          </button>
          <button
            type="button"
            className="dsrc-m-app-close"
            data-action="dismiss-android-app"
            aria-label={text('关闭 App 下载提示', 'Dismiss App download prompt')}
            onClick={handleDismissAndroidApp}
          >
            ×
          </button>
        </div>
        {androidAppNotice ? (
          <div className="dsrc-m-app-notice">
            <InlineNotice
              tone={androidAppNotice.tone}
              action={
                androidAppFallback && androidAppInfo
                  ? {
                      label: text('改用 GitHub 下载', 'Download from GitHub'),
                      onClick: handleGithubAndroidDownload,
                    }
                  : undefined
              }
            >
              {androidAppNotice.text}
            </InlineNotice>
          </div>
        ) : null}
      </div>
    </section>
  )
}

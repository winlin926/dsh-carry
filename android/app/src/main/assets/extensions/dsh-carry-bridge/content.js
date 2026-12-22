(() => {
  'use strict';

  const DEFAULT_NOTIFY_STATE = '{"enabled":false,"permissionGranted":false}';
  const SHIMMER_FIX_STYLE_ID = 'dsh-carry-android-shimmer-fix';
  // GeckoView composites the upstream shimmer's two opposite translate layers on different
  // frames, leaving ghost glyphs on Android. Keep the decorative copy stationary and sweep a
  // clip window over it instead, so there is no second moving text layer to fall out of sync.
  const SHIMMER_FIX_CSS = `
@keyframes dsh-carry-android-shimmer-clip {
  0% { clip-path: polygon(-25% 0%, 0% 0%, 0% 100%, -25% 100%); }
  66.6667%, 100% { clip-path: polygon(100% 0%, 125% 0%, 125% 100%, 100% 100%); }
}
[data-shimmer="true"] > [aria-hidden="true"] > span {
  transform: none !important;
  animation: dsh-carry-android-shimmer-clip 1.5s linear 0.3s infinite !important;
  -webkit-mask-image: none !important;
  mask-image: none !important;
}
[data-shimmer="true"] > [aria-hidden="true"] > span > span {
  transform: none !important;
  animation: none !important;
}
@media (prefers-reduced-motion: reduce) {
  [data-shimmer="true"] > [aria-hidden="true"] {
    display: none !important;
  }
  [data-shimmer="true"] > [aria-hidden="true"] > span {
    animation: none !important;
  }
}
`;

  let state = {
    expectedOrigin: '',
    bridgeVersion: 1,
    platform: 'android',
    appVersion: '',
    bgNotifyState: DEFAULT_NOTIFY_STATE,
    deviceName: '',
    networkType: 'unknown',
  };
  let installed = false;
  let port = null;

  function dispatchPageEvent(type) {
    try {
      const target = window.wrappedJSObject || window;
      target.dispatchEvent(new target.Event(type));
    } catch (_err) {
      try {
        window.dispatchEvent(new Event(type));
      } catch (_ignored) {
        // Best-effort page notification only.
      }
    }
  }

  function notifyFocus() {
    dispatchPageEvent('focus');
  }

  function isAuthorizedOrigin() {
    return Boolean(state.expectedOrigin) && window.location.origin === state.expectedOrigin;
  }

  function postAction(payload) {
    if (!port || !isAuthorizedOrigin()) return false;
    try {
      port.postMessage(payload);
      return true;
    } catch (_err) {
      return false;
    }
  }

  function installShimmerFix() {
    if (typeof document === 'undefined' || !document) return;
    if (document.getElementById(SHIMMER_FIX_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = SHIMMER_FIX_STYLE_ID;
    style.textContent = SHIMMER_FIX_CSS;
    const host = document.head || document.documentElement;
    if (host) host.appendChild(style);
  }

  function installBridge() {
    if (installed || !isAuthorizedOrigin()) return;
    const pageWin = window.wrappedJSObject;
    if (!pageWin || typeof exportFunction !== 'function') return;
    installShimmerFix();

    const bridge = new pageWin.Object();
    exportFunction(
      function getBridgeVersion() {
        return isAuthorizedOrigin() ? state.bridgeVersion : 0;
      },
      bridge,
      { defineAs: 'getBridgeVersion' },
    );
    exportFunction(
      function getPlatform() {
        return isAuthorizedOrigin() ? state.platform : '';
      },
      bridge,
      { defineAs: 'getPlatform' },
    );
    exportFunction(
      function getAppVersion() {
        return isAuthorizedOrigin() ? state.appVersion : '';
      },
      bridge,
      { defineAs: 'getAppVersion' },
    );
    exportFunction(
      function setKeepScreenOn(enabled) {
        if (!isAuthorizedOrigin()) return false;
        return postAction({ type: 'setKeepScreenOn', enabled: Boolean(enabled) });
      },
      bridge,
      { defineAs: 'setKeepScreenOn' },
    );
    exportFunction(
      function openPreview(url) {
        if (!isAuthorizedOrigin() || typeof url !== 'string') return false;
        const trimmed = url.trim();
        if (!trimmed) return false;
        return postAction({ type: 'openPreview', url: trimmed });
      },
      bridge,
      { defineAs: 'openPreview' },
    );
    exportFunction(
      function openHostList() {
        if (!isAuthorizedOrigin()) return;
        postAction({ type: 'openHostList' });
      },
      bridge,
      { defineAs: 'openHostList' },
    );
    exportFunction(
      function getBackgroundNotifyState() {
        return isAuthorizedOrigin() ? state.bgNotifyState : DEFAULT_NOTIFY_STATE;
      },
      bridge,
      { defineAs: 'getBackgroundNotifyState' },
    );
    exportFunction(
      function setBackgroundNotifyEnabled(enabled) {
        if (!isAuthorizedOrigin()) return false;
        return postAction({ type: 'setBackgroundNotifyEnabled', enabled: Boolean(enabled) });
      },
      bridge,
      { defineAs: 'setBackgroundNotifyEnabled' },
    );
    exportFunction(
      function getDeviceName() {
        return isAuthorizedOrigin() ? state.deviceName : '';
      },
      bridge,
      { defineAs: 'getDeviceName' },
    );
    exportFunction(
      function reportBootState(jsonPayload) {
        if (!isAuthorizedOrigin() || typeof jsonPayload !== 'string') return false;
        return postAction({ type: 'reportBootState', payload: jsonPayload });
      },
      bridge,
      { defineAs: 'reportBootState' },
    );
    exportFunction(
      function reportLaunchTiming(jsonPayload) {
        if (!isAuthorizedOrigin() || typeof jsonPayload !== 'string') return false;
        return postAction({ type: 'reportLaunchTiming', payload: jsonPayload });
      },
      bridge,
      { defineAs: 'reportLaunchTiming' },
    );
    exportFunction(
      function getNetworkType() {
        return isAuthorizedOrigin() ? state.networkType : '';
      },
      bridge,
      { defineAs: 'getNetworkType' },
    );
    exportFunction(
      function replyBack(requestId, consumed) {
        if (!isAuthorizedOrigin() || typeof requestId !== 'string' || !requestId) return;
        postAction({ type: 'backResult', id: requestId, consumed: Boolean(consumed) });
      },
      bridge,
      { defineAs: 'replyBack' },
    );

    try {
      Object.defineProperty(pageWin, 'dshCarryNative', {
        value: bridge,
        configurable: false,
        enumerable: false,
        writable: false,
      });
    } catch (_err) {
      pageWin.dshCarryNative = bridge;
    }
    installed = true;
    notifyFocus();
    dispatchPageEvent('dsh-rc-native-ready');
  }

  // Only sessions that explicitly register the native delegate (SessionWebViewActivity's main
  // session) will answer this connection; PreviewActivity and popups fail silently with no bridge.
  try {
    port = browser.runtime.connectNative('dshCarryNative');
  } catch (_err) {
    return;
  }

  port.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'init') {
      const origin = typeof message.expectedOrigin === 'string' ? message.expectedOrigin : '';
      if (!origin || window.location.origin !== origin) return;
      state = {
        expectedOrigin: origin,
        bridgeVersion: typeof message.bridgeVersion === 'number' ? message.bridgeVersion : 1,
        platform: typeof message.platform === 'string' ? message.platform : 'android',
        appVersion: typeof message.appVersion === 'string' ? message.appVersion : '',
        bgNotifyState: typeof message.bgNotifyState === 'string' ? message.bgNotifyState : DEFAULT_NOTIFY_STATE,
        deviceName: typeof message.deviceName === 'string' ? message.deviceName : '',
        networkType: typeof message.networkType === 'string' && message.networkType ? message.networkType : 'unknown',
      };
      installBridge();
    } else if (message.type === 'state') {
      if (typeof message.bgNotifyState === 'string') {
        state.bgNotifyState = message.bgNotifyState;
      }
      if (installed && isAuthorizedOrigin()) {
        notifyFocus();
      }
    } else if (message.type === 'networkChanged') {
      if (isAuthorizedOrigin()) {
        if (typeof message.networkType === 'string' && message.networkType) {
          state.networkType = message.networkType;
        }
        dispatchPageEvent('dsh-rc-network-changed');
      }
    } else if (message.type === 'backPress') {
      const id = typeof message.id === 'string' ? message.id : '';
      if (!id) return;
      if (!installed || !isAuthorizedOrigin()) {
        postAction({ type: 'backResult', id, consumed: false });
        return;
      }
      let handled = false;
      try {
        const pageWin = window.wrappedJSObject || window;
        // Clone the entire CustomEventInit dict into pageWin; GeckoView Xray blocks
        // page constructors from reading properties off an uncloned content-script object.
        const payload = { detail: { id, handled: false }, cancelable: true };
        const init = typeof cloneInto === 'function' ? cloneInto(payload, pageWin) : payload;
        const ev = new pageWin.CustomEvent('dsh-rc-native-back', init);
        const notCanceled = pageWin.dispatchEvent(ev);
        handled = !notCanceled || Boolean(ev.detail && ev.detail.handled);
      } catch (_err) {
        handled = false;
      }
      if (!handled) {
        postAction({ type: 'backResult', id, consumed: false });
      }
    }
  });

  port.onDisconnect.addListener(() => {
    port = null;
  });
})();

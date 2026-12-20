(() => {
  'use strict';

  const DEFAULT_NOTIFY_STATE = '{"enabled":false,"permissionGranted":false}';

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

  function installBridge() {
    if (installed || !isAuthorizedOrigin()) return;
    const pageWin = window.wrappedJSObject;
    if (!pageWin || typeof exportFunction !== 'function') return;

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
    }
  });

  port.onDisconnect.addListener(() => {
    port = null;
  });
})();

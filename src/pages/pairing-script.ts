import client from '../browser/pairing.ts?carry-inline'

const zh = {
  title: '连接 DeepSeek Harness',
  gateway: '外网',
  service: '自建服务器',
  fingerprint: '安全指纹',
  legacy: '旧版连接',
  confirm: '确认指纹一致',
  retry: '重试',
  compare: '核对安全指纹',
  checking: '正在检查连接',
  sending: '正在请求配对',
  pending: '请在电脑上确认',
  approved: '已连接',
  network: '暂时无法连接',
  busy: '配对请求过多',
  qrInvalid: '二维码已失效',
  expired: '配对请求已失效',
  rejected: '电脑已拒绝配对',
  unknown: '未收到配对结果',
  mismatch: '安全指纹不一致',
  verifyHttps: '需要 HTTPS',
  verifyUnavailable: '无法校验安全指纹',
  authority: '配对后，此设备与电脑权限相同。',
  stay: '请留在此页，网络恢复后再试。',
  later: '请稍后再试。',
  rescan: '请扫描电脑上的新二维码。',
  ask: '请先与电脑使用者确认，再重新扫码。',
  checkRequests: '请在电脑上拒绝待处理的旧申请，再刷新二维码并重新扫码。',
  setup: '请在电脑上配置 HTTPS 后重新扫码。',
  browser: '请更新浏览器后重新扫码。',
}

export const pairingCopy: Record<'zh' | 'en', typeof zh> = {
  zh,
  en: {
    title: 'Connect to DeepSeek Harness',
    gateway: 'Public',
    service: 'Self-hosted',
    fingerprint: 'Security fingerprint',
    legacy: 'Legacy connection',
    confirm: 'Confirm Match',
    retry: 'Retry',
    compare: 'Check the Security Fingerprint',
    checking: 'Checking Connection',
    sending: 'Requesting Access',
    pending: 'Approve on Your Computer',
    approved: 'Connected',
    network: 'Can’t Connect',
    busy: 'Too Many Requests',
    qrInvalid: 'Invalid QR Code',
    expired: 'Pairing Request No Longer Valid',
    rejected: 'Pairing Declined',
    unknown: 'No Pairing Result',
    mismatch: 'Fingerprint Mismatch',
    verifyHttps: 'HTTPS Required',
    verifyUnavailable: 'Can’t Verify Fingerprint',
    authority: 'This device will have the same permissions as your computer.',
    stay: 'Stay on this page and retry when your network returns.',
    later: 'Try again in a moment.',
    rescan: 'Scan a new QR code on your computer.',
    ask: 'Check with the person at the computer before scanning again.',
    checkRequests: 'Decline any pending request on your computer, then refresh the code and scan again.',
    setup: 'Set up HTTPS on your computer, then scan again.',
    browser: 'Update your browser and scan again.',
  },
}

const scriptValue = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

export function pairingScript(language: 'zh' | 'en', fingerprint: string | null, nodePublicKey: string | null) {
  const args = [pairingCopy, language, fingerprint, nodePublicKey].map(scriptValue)
  return `;(${client})(${args.join(',')})`
}

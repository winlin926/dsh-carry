/**
 * "Check for updates" for this plugin inside the remote-control panel.
 *
 * The card talks to the DSH plugin manager's client face and nothing else: it never contacts npm,
 * never runs a shell and never asks the Host for an update endpoint. The manager owns version
 * discovery and installation, so the panel only decides what to show and when to ask the user.
 */
import type { LocalizedText } from '../shared/manage-contract.js'
import { clientText, type ClientLocale } from './model.js'

export interface UpdateBundle {
  name: string
  installed: boolean
  version?: string
  update?: 'registry' | 'git'
}
export interface UpdateVersion {
  version: string
  prerelease: boolean
  bundle: boolean
  deprecated?: boolean
  incompatible?: unknown
}
export type UpdateVersionList =
  | { status: 'listed'; installed?: string; registry?: string; versions: UpdateVersion[] }
  | { status: 'refused'; problem: 'not-updatable' | 'not-found' | 'network' | 'unknown'; reason: string }
interface ManagerError {
  code?: string
  diagnostic?: string
  message?: string
}

function managerReason(error?: ManagerError): string | undefined {
  return error?.diagnostic?.trim() || error?.message?.trim() || error?.code?.trim()
}

function managerFailure(error: ManagerError | undefined, fallback: LocalizedText): LocalizedText {
  const reason = managerReason(error)
  return reason ? explainFailureText(reason) : fallback
}

export interface UpdateChange {
  changed: boolean
  application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  error?: ManagerError
}
export interface UpdateResult {
  from?: string
  to?: string
  result: UpdateChange
}
/** Typert answers every Remote call with this union instead of throwing. */
export type UpdateAnswer<T> = { ok: true; value: T } | { ok: false; error: ManagerError }
/** The three plugin-manager methods this card uses; anything missing means "update it by hand". */
export interface PluginManagerFace {
  listBundles(options?: { names: string[] }): Promise<UpdateAnswer<UpdateBundle[]>>
  listVersions(name: string, options: Record<string, never>): Promise<UpdateAnswer<UpdateVersionList>>
  updateBundle(
    name: string,
    version: string,
    options: { registry?: string; requestId: string },
  ): Promise<UpdateAnswer<UpdateResult>>
}

export type UpdatePhase =
  'idle' | 'checking' | 'current' | 'available' | 'unsupported' | 'error' | 'updating' | 'installed'

export type UpdateStatusCode =
  | 'idle'
  | 'checking'
  | 'current'
  | 'available'
  | 'confirm'
  | 'updating'
  | 'installed'
  | 'installed-restart'
  | 'cancelled'
  | 'manual'
  | 'check-failed'
  | 'update-failed'
  | 'uncertain'

export interface UpdateSnapshot {
  phase: UpdatePhase
  statusCode: UpdateStatusCode
  /** Version the manager reports as installed, or the Host's own version when it reports none. */
  installed: string | null
  latest: string | null
  checkedAt: number | null
  progress: 'checking' | 'removing' | 'installing' | 'restoring' | null
  /** One line the card shows as its status (Chinese default kept for compatibility). */
  message: string
  /** Structured bilingual status line. */
  messageText: LocalizedText
  /** A second line with the reason for an unsupported installation or a failure (Chinese default). */
  detail: string
  /** Structured bilingual detail line. */
  detailText: LocalizedText
  /** The user asked to update and must answer before anything is installed. */
  confirm: boolean
  busy: boolean
}

const t = (zh: string, en: string): LocalizedText => ({ zh, en })
const EMPTY_TEXT = t('', '')
const MANUAL_TEXT = t('请通过 DSH 插件管理器手动更新', 'Update manually through DSH Plugin Manager')
const FALLBACK_MANUAL_TEXT = t('请通过 DSH 插件管理器手动更新。', 'Update manually through DSH Plugin Manager.')
const RPC_TIMEOUT_TEXT = t('插件管理器响应超时，请稍后重试。', 'Plugin Manager timed out. Please try again.')
export const UPDATE_RPC_TIMEOUT_MS = 20_000
const AVAILABLE_DETAIL_TEXT = t('更新由 DSH 插件管理器安装。', 'DSH Plugin Manager will install this update.')

class UpdateTimeoutError extends Error {}

function withDeadline<T>(request: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new UpdateTimeoutError('timeout')), UPDATE_RPC_TIMEOUT_MS)
    request.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (failure) => {
        clearTimeout(timer)
        reject(failure)
      },
    )
  })
}

const STABLE = (item: UpdateVersion): boolean => item.bundle && !item.prerelease && item.incompatible == null
/** The manager lists candidates newest first, so the first stable bundle is the one to offer. */
export function pickUpdate(versions: readonly UpdateVersion[]): UpdateVersion | undefined {
  return versions.find(STABLE)
}

export interface UpdateOptions {
  packageName: string
  /** Resolved on every call: the manager may arrive after the panel mounts, or never at all. */
  manager: () => PluginManagerFace | null
  /** The Host's version, used when the manager does not report one. */
  installed?: () => string | null
  now?: () => number
  cacheMs?: number
  requestId?: () => string
}

/** One check per mount, cached for ten minutes; a manual check always asks the manager again. */
export const UPDATE_CACHE_MS = 10 * 60 * 1000

export class PluginUpdate {
  private state: UpdateSnapshot = {
    phase: 'idle',
    statusCode: 'idle',
    installed: null,
    latest: null,
    checkedAt: null,
    progress: null,
    message: '尚未检查更新',
    messageText: t('尚未检查更新', 'Not checked yet'),
    detail: '',
    detailText: EMPTY_TEXT,
    confirm: false,
    busy: false,
  }
  private readonly listeners = new Set<() => void>()
  private readonly now: () => number
  private readonly cacheMs: number
  private readonly requestId: () => string
  private managerResolver: () => PluginManagerFace | null
  private generation = 0
  /** The registry the version list came from: the manager wants it back when installing. */
  private registry: string | undefined

  constructor(private readonly options: UpdateOptions) {
    this.now = options.now ?? (() => Date.now())
    this.cacheMs = options.cacheMs ?? UPDATE_CACHE_MS
    this.requestId =
      options.requestId ??
      (() => globalThis.crypto?.randomUUID?.() ?? `rc-${Math.random().toString(36).slice(2)}${this.now()}`)
    this.managerResolver = options.manager
    this.patch({ installed: options.installed?.() ?? null })
  }
  /** A mounted panel can receive a newer resolver that starts returning the live manager. */
  setManager(manager: () => PluginManagerFace | null): void {
    this.managerResolver = manager
  }
  snapshot(): UpdateSnapshot {
    return this.state
  }
  /** The Host's version fills in until the plugin manager reports the installed bundle. */
  noteInstalled(version: string | null): void {
    if (!version || this.state.phase === 'updating' || this.state.phase === 'installed') return
    if (version !== this.state.installed) this.patch({ installed: version })
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private patch(change: Partial<UpdateSnapshot>): void {
    const next: UpdateSnapshot = { ...this.state, ...change }
    if (change.messageText) next.message = change.messageText.zh
    if (change.detailText) next.detail = change.detailText.zh
    this.state = next
    for (const listener of this.listeners) listener()
  }
  /** The resolver is user code: a lazy remote member can throw while the Host is still starting. */
  private manager(): PluginManagerFace | null {
    try {
      return this.managerResolver()
    } catch {
      return null
    }
  }
  private fail(detail: string | LocalizedText): void {
    const detailText = typeof detail === 'string' ? explainFailureText(detail) : detail
    this.patch({
      phase: 'error',
      statusCode: 'check-failed',
      busy: false,
      progress: null,
      confirm: false,
      messageText: t('检查更新失败', 'Update check failed'),
      detailText,
      // A failed check must not lock the ten-minute cache: manager arrival or a later auto-check retries.
      checkedAt: null,
    })
  }

  private async installedBundle(manager: PluginManagerFace): Promise<UpdateAnswer<UpdateBundle | undefined>> {
    const { packageName } = this.options
    const answer = await withDeadline(manager.listBundles({ names: [packageName] }))
    if (!answer.ok) return answer
    return { ok: true, value: answer.value.find((item) => item.name === packageName) }
  }

  /** Ask the manager for the newest compatible release. Cached results keep panel polls silent. */
  async check(force = false): Promise<UpdateSnapshot> {
    if (this.state.phase === 'checking' || this.state.phase === 'updating') return this.state
    if (!force && this.state.checkedAt !== null && this.now() - this.state.checkedAt < this.cacheMs) return this.state
    let manager: PluginManagerFace | null
    try {
      manager = this.managerResolver()
    } catch (failure) {
      this.fail(
        failure instanceof Error
          ? explainFailureText(failure.message)
          : t('无法解析 DSH 插件管理器。', 'Could not resolve DSH Plugin Manager.'),
      )
      return this.state
    }
    if (!manager) {
      this.patch({
        phase: 'unsupported',
        statusCode: 'manual',
        busy: false,
        messageText: MANUAL_TEXT,
        detailText: t(
          '当前面板没有连到 DSH 插件管理器，可能是宿主版本较旧或面板在受限环境下打开。',
          'DSH Plugin Manager is unavailable in this panel (older Host or restricted environment).',
        ),
        checkedAt: null,
      })
      return this.state
    }
    const ticket = ++this.generation
    this.patch({
      phase: 'checking',
      statusCode: 'checking',
      busy: true,
      confirm: false,
      progress: null,
      messageText: t('正在检查更新…', 'Checking for updates…'),
      detailText: EMPTY_TEXT,
    })
    let bundle: UpdateBundle | undefined
    try {
      const answer = await this.installedBundle(manager)
      if (!answer.ok) {
        if (ticket === this.generation) {
          this.fail(
            managerFailure(answer.error, t('插件管理器拒绝了本次查询。', 'Plugin Manager rejected the request.')),
          )
        }
        return this.state
      }
      bundle = answer.value
    } catch (failure) {
      if (ticket === this.generation) {
        this.fail(
          failure instanceof UpdateTimeoutError
            ? RPC_TIMEOUT_TEXT
            : failure instanceof Error
              ? explainFailureText(failure.message)
              : t('无法连接插件管理器。', 'Could not connect to Plugin Manager.'),
        )
      }
      return this.state
    }
    if (ticket !== this.generation) return this.state
    const installed = bundle?.version ?? this.options.installed?.() ?? null
    if (!bundle) {
      this.patch({
        installed,
        phase: 'unsupported',
        statusCode: 'manual',
        busy: false,
        messageText: MANUAL_TEXT,
        detailText: t(
          `插件管理器里没有 ${this.options.packageName}，可能不是通过插件源安装的。`,
          `${this.options.packageName} is not registered in Plugin Manager; it may not have been installed from a registry.`,
        ),
        checkedAt: this.now(),
      })
      return this.state
    }
    // A `link:` profile dependency or a Git checkout has no registry version to move to.
    if (bundle.update === undefined) {
      this.patch({
        installed,
        phase: 'unsupported',
        statusCode: 'manual',
        busy: false,
        messageText: MANUAL_TEXT,
        detailText: t(
          '当前安装方式（本地链接或 Git 固定提交）不提供自动更新。',
          'Automatic updates are not available for local link or pinned Git installations.',
        ),
        checkedAt: this.now(),
      })
      return this.state
    }
    let list: UpdateVersionList
    try {
      const answer = await withDeadline(manager.listVersions(this.options.packageName, {}))
      if (!answer.ok) {
        if (ticket === this.generation) {
          this.fail(
            managerFailure(
              answer.error,
              t('插件管理器拒绝了版本查询。', 'Plugin Manager rejected the version lookup.'),
            ),
          )
        }
        return this.state
      }
      list = answer.value
    } catch (failure) {
      if (ticket === this.generation) {
        this.fail(
          failure instanceof UpdateTimeoutError
            ? RPC_TIMEOUT_TEXT
            : failure instanceof Error
              ? explainFailureText(failure.message)
              : t('无法读取可用版本。', 'Could not read available versions.'),
        )
      }
      return this.state
    }
    if (ticket !== this.generation) return this.state
    if (list.status === 'refused') {
      if (list.problem === 'not-updatable') {
        this.patch({
          installed,
          phase: 'unsupported',
          statusCode: 'manual',
          busy: false,
          messageText: MANUAL_TEXT,
          detailText: list.reason
            ? t(
                list.reason,
                /\p{Script=Han}/u.test(list.reason)
                  ? 'Use DSH Plugin Manager to update this installation.'
                  : list.reason,
              )
            : t('当前安装方式不提供自动更新。', 'Automatic updates are not available for this installation method.'),
          checkedAt: this.now(),
        })
      } else if (list.problem === 'network') {
        const suffix = list.reason ? ` ${list.reason}` : ''
        this.fail(
          t(
            `读取版本列表时网络出错。${suffix}`.trim(),
            `Network error while fetching available versions.${/\p{Script=Han}/u.test(suffix) ? '' : suffix}`.trim(),
          ),
        )
      } else {
        this.fail(
          list.reason
            ? explainFailureText(list.reason)
            : t('插件管理器没有找到可用的发行版本。', 'Plugin Manager found no available releases.'),
        )
      }
      return this.state
    }
    const reported = list.installed ?? installed
    this.registry = list.registry
    const next = pickUpdate(list.versions)
    if (!next) {
      this.patch({
        installed: reported,
        phase: 'current',
        statusCode: 'current',
        busy: false,
        latest: reported,
        checkedAt: this.now(),
        messageText: t('已是最新版本', 'Up to date'),
        detailText: EMPTY_TEXT,
      })
      return this.state
    }
    this.patch({
      installed: reported,
      latest: next.version,
      phase: 'available',
      statusCode: 'available',
      busy: false,
      checkedAt: this.now(),
      messageText: t(`可更新到 ${next.version}`, `Update available: ${next.version}`),
      detailText: AVAILABLE_DETAIL_TEXT,
    })
    return this.state
  }
  /** First click on the update button asks; the second installs. */
  ask(): void {
    if (this.state.phase !== 'available' || this.state.busy) return
    this.patch({
      confirm: true,
      statusCode: 'confirm',
      messageText: t(`确认更新到 ${this.state.latest}？`, `Update to ${this.state.latest}?`),
      detailText: t('安装期间请保持 DSH 打开。', 'Keep DSH open during installation.'),
    })
  }
  cancel(): void {
    if (this.state.busy) return
    this.patch({
      confirm: false,
      phase: 'available',
      statusCode: 'available',
      messageText: t(`可更新到 ${this.state.latest}`, `Update available: ${this.state.latest}`),
      detailText: AVAILABLE_DETAIL_TEXT,
    })
  }

  /** Install the offered version. The manager's answer decides what the card reports. */
  async update(): Promise<UpdateSnapshot> {
    if (this.state.phase !== 'available' || !this.state.latest || this.state.busy) return this.state
    const manager = this.manager()
    if (!manager) {
      this.patch({
        phase: 'unsupported',
        statusCode: 'manual',
        confirm: false,
        messageText: MANUAL_TEXT,
        detailText: FALLBACK_MANUAL_TEXT,
      })
      return this.state
    }
    const target = this.state.latest,
      ticket = ++this.generation
    this.patch({
      phase: 'updating',
      statusCode: 'updating',
      busy: true,
      confirm: false,
      progress: 'installing',
      messageText: t(`正在更新到 ${target}…`, `Updating to ${target}…`),
      detailText: t('插件管理器正在安装；请不要关闭 DSH。', 'Plugin Manager is installing the update; keep DSH open.'),
    })
    let answer: UpdateAnswer<UpdateResult>
    try {
      answer = await withDeadline(
        manager.updateBundle(this.options.packageName, target, {
          ...(this.registry ? { registry: this.registry } : {}),
          requestId: this.requestId(),
        }),
      )
    } catch (failure) {
      const timedOut = failure instanceof UpdateTimeoutError
      return this.settle(ticket, target, timedOut ? RPC_TIMEOUT_TEXT : undefined, !timedOut)
    }
    if (ticket !== this.generation) return this.state
    if (!answer.ok) return this.settle(ticket, target, managerReason(answer.error))
    const application = answer.value.result.application
    if (application === 'cancelled') {
      this.patch({
        phase: 'available',
        statusCode: 'cancelled',
        busy: false,
        progress: null,
        messageText: t(
          `已取消更新，仍在 ${this.state.installed ?? '当前版本'}。`,
          `Update cancelled; still on ${this.state.installed ?? 'the current version'}.`,
        ),
        detailText: EMPTY_TEXT,
      })
      return this.state
    }
    if (application === 'failed') {
      this.patch({
        phase: 'error',
        statusCode: 'update-failed',
        busy: false,
        progress: null,
        messageText: t('更新失败', 'Update failed'),
        detailText: managerFailure(
          answer.value.result.error,
          t('插件管理器没有完成安装。', 'Plugin Manager did not complete the installation.'),
        ),
        checkedAt: this.now(),
      })
      return this.state
    }
    // `restart-required` is the normal outcome: the profile already points at the new bytes.
    this.patch({
      phase: 'installed',
      statusCode: application === 'restart-required' ? 'installed-restart' : 'installed',
      busy: false,
      progress: null,
      latest: target,
      installed: target,
      checkedAt: this.now(),
      messageText:
        application === 'restart-required'
          ? t(`已更新到 ${target}，重启 DSH 后生效`, `Updated to ${target} (restart DSH to apply)`)
          : t(`已更新到 ${target}`, `Updated to ${target}`),
      detailText:
        application === 'restart-required'
          ? t(
              '现在可以手动重启 DSH；重启后本面板会显示新版本。',
              'You can restart DSH now; this panel will show the new version after restart.',
            )
          : EMPTY_TEXT,
    })
    return this.state
  }
  /**
   * A transport failure leaves the outcome unknown. Ask the manager what is installed instead of
   * installing again: a second call could race the first one.
   */
  private async settle(
    ticket: number,
    target: string,
    reason?: string | LocalizedText,
    verify = true,
  ): Promise<UpdateSnapshot> {
    const prefixZh = typeof reason === 'string' ? reason : (reason?.zh ?? '')
    const prefixEn = typeof reason === 'string' ? (/\p{Script=Han}/u.test(reason) ? '' : reason) : (reason?.en ?? '')
    const manager = verify ? this.manager() : null
    if (manager) {
      try {
        const answer = await this.installedBundle(manager)
        if (ticket === this.generation && answer.ok) {
          if (answer.value?.version === target) {
            this.patch({
              phase: 'installed',
              statusCode: 'installed-restart',
              busy: false,
              progress: null,
              installed: target,
              latest: target,
              checkedAt: this.now(),
              messageText: t(`已更新到 ${target}，重启 DSH 后生效`, `Updated to ${target} (restart DSH to apply)`),
              detailText: t(
                `${prefixZh ? `${prefixZh} ` : ''}更新请求的结果不确定，但插件管理器已报告新版本安装完成，不需要重复安装；请重启 DSH 后生效。`,
                `${prefixEn ? `${prefixEn} ` : ''}The update request ended uncertain, but Plugin Manager reports the new version installed; no need to install again. Restart DSH to apply it.`,
              ),
            })
            return this.state
          }
        }
      } catch {
        /* the manager is unreachable as well; report the uncertainty below */
      }
    }
    if (ticket === this.generation) {
      this.patch({
        phase: 'error',
        statusCode: 'uncertain',
        busy: false,
        progress: null,
        messageText: t('更新结果不确定', 'Update status uncertain'),
        detailText: t(
          `${prefixZh ? `${prefixZh} ` : ''}请打开 DSH 插件管理器确认已安装版本；确认前不要重复更新。若已安装新版本，请重启 DSH 后生效。`,
          `${prefixEn ? `${prefixEn} ` : ''}Open DSH Plugin Manager to check the installed version before retrying. If the new version is installed, restart DSH to apply it.`,
        ),
        checkedAt: this.now(),
      })
    }
    return this.state
  }
}

interface TypertRegistry {
  remotes: { get(endpoint: string): { parameters: readonly unknown[] } | undefined }
}

export function resolvePluginManager({
  manager,
  typert,
}: {
  manager?: unknown
  typert?: unknown
}): PluginManagerFace | null {
  const fixture = (globalThis as { __DSH_RC_UPDATE_FIXTURE__?: unknown }).__DSH_RC_UPDATE_FIXTURE__
  if (face(fixture)) return fixture
  if (!face(manager)) return null
  // DSH checks argument counts before dispatch. Its generated functions use rest parameters on both versions.
  const descriptor = (typert as TypertRegistry | undefined)?.remotes.get('pluginManager/listBundles')
  if (descriptor?.parameters.length !== 0) return manager
  return {
    listBundles: () => manager.listBundles(),
    listVersions: (name, options) => manager.listVersions(name, options),
    updateBundle: (name, version, options) => manager.updateBundle(name, version, options),
  }
}

function face(value: unknown): value is PluginManagerFace {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.listBundles === 'function' &&
    typeof candidate.listVersions === 'function' &&
    typeof candidate.updateBundle === 'function'
  )
}

export type UpdateTone = 'ok' | 'warn' | 'danger' | 'neutral'
export interface UpdateCard {
  version: string
  status: string
  detail: string
  tone: UpdateTone
  /** Primary button label, or null when the card only reports state. */
  action: string | null
}

/** The manager's failure text can be a whole Node stack; return a structured bilingual single-line reason. */
export function explainFailureText(detail: string): LocalizedText {
  const text = detail.trim()
  if (!text) return t('插件管理器没有返回原因。', 'Plugin Manager did not return a reason.')
  if (/MODULE_NOT_FOUND/.test(text) && /pnpm/.test(text)) {
    return t(
      'DSH 安装缺少内置运行时（找不到 pnpm），请重装或修复 DSH 后重试。',
      'DSH is missing its bundled runtime (pnpm not found). Reinstall or repair DSH and try again.',
    )
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const readable = lines.find((line) => /error|错误|失败|超时|timeout/i.test(line)) ?? lines[0] ?? text
  return t(
    readable,
    /\p{Script=Han}/u.test(readable) ? 'Check the error in DSH Plugin Manager and try again.' : readable,
  )
}

/** Everything the card renders, derived from the snapshot so the component stays dumb and bilingual. */
export function updateCard(snapshot: UpdateSnapshot, locale?: Pick<ClientLocale, 'resolveText'>): UpdateCard {
  const version = snapshot.installed ?? clientText(locale, '未知', 'Unknown')
  const tone: UpdateTone =
    snapshot.phase === 'error'
      ? 'danger'
      : snapshot.phase === 'available' || snapshot.phase === 'installed'
        ? 'warn'
        : snapshot.phase === 'current'
          ? 'ok'
          : 'neutral'
  const action =
    snapshot.phase === 'updating'
      ? null
      : snapshot.phase === 'available'
        ? snapshot.confirm
          ? clientText(locale, '确认更新', 'Confirm update')
          : clientText(locale, `更新到 ${snapshot.latest}`, `Update to ${snapshot.latest}`)
        : snapshot.phase === 'error'
          ? clientText(locale, '重新检查', 'Retry check')
          : clientText(locale, '检查更新', 'Check for updates')
  const status = snapshot.messageText
    ? clientText(locale, snapshot.messageText.zh, snapshot.messageText.en)
    : snapshot.message
  const detail = snapshot.detailText
    ? clientText(locale, snapshot.detailText.zh, snapshot.detailText.en)
    : snapshot.detail
  return { version, status, detail, tone, action }
}

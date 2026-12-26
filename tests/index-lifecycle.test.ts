import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MANAGE_PATH } from '../src/gateway.js'
import { HostController } from '../src/host/controller.js'
import * as Plugin from '../src/index.js'
import { WebPushService } from '../src/push/index.js'

const OWNER = { principal: { kind: 'owner' } } as Connection.PeerScope

async function reserveFreePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

describe('plugin lifecycle and webServer reload safety', () => {
  const cleanups: Array<() => Promise<unknown> | unknown> = []

  afterEach(async () => {
    vi.restoreAllMocks()
    for (const fn of cleanups.splice(0).reverse()) await fn()
  })

  function setupEnv() {
    const home = mkdtempSync(join(tmpdir(), 'dsh-rc-index-'))
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    cleanups.push(() => {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      rmSync(home, { recursive: true, force: true })
    })

    const ctx = new Context()
    let record: unknown
    const removeCreds = ctx.provide('credentials', {
      modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
        const next = await update(record)
        if (next !== undefined) record = next
        return record
      },
    })
    cleanups.push(async () => {
      ctx.registry.delete(Plugin)
      ctx.registry.delete(WebServer)
      ctx.registry.delete(Connection)
      await new Promise((resolve) => setTimeout(resolve, 100))
      await removeCreds()
    })

    const callManage = (payload: Record<string, unknown>) =>
      ctx.connection.createSharedFetchHandler('/api').fetch(
        new Request(`http://desktop.internal${MANAGE_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        OWNER,
      )

    return { ctx, callManage }
  }

  it('stops and disposes the old controller on webServer reload so the same gatewayPort can rebind cleanly', async () => {
    const { ctx, callManage } = setupEnv()
    const gatewayPort = await reserveFreePort()
    const markDisposedSpy = vi.spyOn(HostController.prototype, 'markDisposed')
    const stopSpy = vi.spyOn(HostController.prototype, 'stop')
    const disposeResourcesSpy = vi.spyOn(HostController.prototype, 'disposeResources')

    await ctx.plugin(Connection, {}).await()
    const firstWeb = ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await firstWeb.await()
    ctx.plugin(Plugin, { gatewayPort })

    await vi.waitFor(async () => expect((await callManage({ action: 'status' })).status).toBe(200))
    const started = await callManage({ action: 'start' })
    expect(started.status).toBe(200)
    expect(await started.json()).toMatchObject({ enabled: true, gatewayPort })

    // Simulate a webServer reload while Plugin itself stays installed.
    await firstWeb.dispose()

    expect(markDisposedSpy).toHaveBeenCalled()
    expect(stopSpy).toHaveBeenCalledWith({ persist: false })
    expect(disposeResourcesSpy).toHaveBeenCalled()

    // Re-mounting WebServer must restore on the exact same gatewayPort with no EADDRINUSE orphan.
    const secondWeb = ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await secondWeb.await()
    await vi.waitFor(async () => {
      const res = await callManage({ action: 'status' })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { enabled?: boolean; gatewayPort?: number }
      expect(body.enabled).toBe(true)
      expect(body.gatewayPort).toBe(gatewayPort)
    })
  })

  it('disposes controller and push resources when HostController.init() fails', async () => {
    const { ctx } = setupEnv()
    const initSpy = vi.spyOn(HostController.prototype, 'init').mockRejectedValueOnce(new Error('init boom'))
    const markDisposedSpy = vi.spyOn(HostController.prototype, 'markDisposed')
    const stopSpy = vi.spyOn(HostController.prototype, 'stop')
    const disposeResourcesSpy = vi.spyOn(HostController.prototype, 'disposeResources')
    const pushDisposeSpy = vi.spyOn(WebPushService.prototype, 'dispose')
    const restoreSpy = vi.spyOn(HostController.prototype, 'restoreConnection')

    await ctx.plugin(Connection, {}).await()
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
    const pluginFiber = ctx.plugin(Plugin, {})
    await pluginFiber.await().catch(() => undefined)

    await vi.waitFor(() => expect(initSpy).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(disposeResourcesSpy).toHaveBeenCalledTimes(1))
    expect(markDisposedSpy).toHaveBeenCalled()
    expect(stopSpy).toHaveBeenCalledWith({ persist: false })
    expect(pushDisposeSpy).toHaveBeenCalled()
    expect(restoreSpy).not.toHaveBeenCalled()
  })

  it('cleans up cleanly if webServer disposes while HostController.init() is still in flight', async () => {
    const { ctx } = setupEnv()
    const initEntered = Promise.withResolvers<void>()
    const releaseInit = Promise.withResolvers<void>()
    const originalInit = HostController.prototype.init
    vi.spyOn(HostController.prototype, 'init').mockImplementationOnce(async function (this: HostController) {
      initEntered.resolve()
      await releaseInit.promise
      return originalInit.call(this)
    })
    const markDisposedSpy = vi.spyOn(HostController.prototype, 'markDisposed')
    const stopSpy = vi.spyOn(HostController.prototype, 'stop')
    const disposeResourcesSpy = vi.spyOn(HostController.prototype, 'disposeResources')
    const restoreSpy = vi.spyOn(HostController.prototype, 'restoreConnection')

    await ctx.plugin(Connection, {}).await()
    const webFiber = ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await webFiber.await()
    ctx.plugin(Plugin, {})

    await initEntered.promise
    const disposing = webFiber.dispose()
    releaseInit.resolve()
    await disposing

    expect(markDisposedSpy).toHaveBeenCalled()
    expect(stopSpy).toHaveBeenCalledWith({ persist: false })
    expect(disposeResourcesSpy).toHaveBeenCalled()
    expect(restoreSpy).not.toHaveBeenCalled()
  })
})

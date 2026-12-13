import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { findStateDir, Store } from './store.js'
import type { StateFile } from './types.js'
import { VERSION } from './version.js'

const NO_STATE =
  '还没找到 .carry-preview/state.json。请先在你的项目根目录运行 npx carry-preview <port> 把预览起起来，' +
  '或用环境变量 CARRY_PREVIEW_DIR 指向那个 .carry-preview 目录。'

interface Opened {
  store: Store
  state: StateFile
}

/**
 * Resolved on every call instead of at startup: an editor starts this process with the project, long
 * before (or after) carry-preview runs, and the preview port changes on every restart.
 */
function open(): Opened | string {
  const dir = findStateDir()
  if (!dir) return NO_STATE
  const statePath = join(dir, 'state.json')
  if (!existsSync(statePath)) return NO_STATE
  const store = new Store(dir)
  const state = store.readState()
  if (!state) return '无法读取 ' + statePath + '，请重新启动 carry-preview 后再试。'
  return { store, state }
}

const server = new McpServer({ name: 'carry-preview', version: VERSION })

const DESCRIPTION =
  '读取开发者在真机手机浏览器上做的批注：被指中的元素 CSS 选择器、位置尺寸、视口与安全区，' +
  '以及最近的 console 报错和失败的网络请求。改完代码后用 resolve_feedback 标记已处理。'

server.registerTool(
  'get_mobile_feedback',
  {
    title: '读取手机批注',
    description: DESCRIPTION,
    inputSchema: {
      limit: z.number().int().min(1).max(50).optional(),
      includeResolved: z.boolean().optional(),
    },
  },
  async ({ limit, includeResolved }) => {
    const opened = open()
    if (typeof opened === 'string') return { content: [{ type: 'text' as const, text: opened }] }
    const { store, state } = opened
    const { items, resolved } = store.feedback()
    const open_ = includeResolved ? items : items.filter((item) => !resolved.has(item.id))
    const picked = open_.slice(-(limit ?? 10)).reverse()
    const text = JSON.stringify(
      { port: state.port, upstream: state.upstream, unresolved: open_.length, total: items.length, items: picked },
      null,
      2,
    )
    return { content: [{ type: 'text' as const, text }] }
  },
)

server.registerTool(
  'resolve_feedback',
  {
    title: '标记批注已处理',
    description: '把已经修完的批注标记为已处理，之后的 get_mobile_feedback 不再返回它们。',
    inputSchema: { ids: z.array(z.string()).min(1) },
  },
  async ({ ids }) => {
    const opened = open()
    if (typeof opened === 'string') return { content: [{ type: 'text' as const, text: opened }] }
    const { resolved } = opened.store.feedback()
    const fresh = ids.filter((id) => !resolved.has(id))
    for (const id of fresh) opened.store.ack(id)
    return { content: [{ type: 'text' as const, text: JSON.stringify({ resolved: fresh.length }) }] }
  },
)

await server.connect(new StdioServerTransport())

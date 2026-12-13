import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { findStateDir, Store } from './store.js'
import { VERSION } from './version.js'

function fatal(message: string): never {
  process.stderr.write('carry-preview-mcp: ' + message + '\n')
  process.exit(1)
}

const dir = findStateDir()
if (!dir) {
  fatal(
    '找不到 .carry-preview/state.json。请先在项目根目录运行 npx carry-preview <port>，' +
       '或用 CARRY_PREVIEW_DIR 指定状态目录。',
  )
}
const store = new Store(dir)
const state = store.readState()
if (!state) fatal('无法读取 ' + dir + ' 下的 state.json，请重新启动 carry-preview。')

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
    const { items, resolved } = store.feedback()
    const open = includeResolved ? items : items.filter((item) => !resolved.has(item.id))
    const picked = open.slice(-(limit ?? 10)).reverse()
    const text = JSON.stringify(
      { port: state.port, upstream: state.upstream, unresolved: open.length, total: items.length, items: picked },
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
    const { resolved } = store.feedback()
    const fresh = ids.filter((id) => !resolved.has(id))
    for (const id of fresh) store.ack(id)
    return { content: [{ type: 'text' as const, text: JSON.stringify({ resolved: fresh.length }) }] }
  },
)

await server.connect(new StdioServerTransport())

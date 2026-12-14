import { connect } from './styles/connect.js'
import { desktop } from './styles/desktop.js'
import { layout } from './styles/layout.js'
import { publicSettings, publicToolbar } from './styles/public.js'
import { responsive } from './styles/responsive.js'
import { tokens } from './styles/tokens.js'

export const CSS = [tokens, layout, desktop, connect, publicToolbar, publicSettings, responsive].join('\n')

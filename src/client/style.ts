import { connect } from './styles/connect.js'
import { layout, publicGrid } from './styles/layout.js'
import { publicSettings, publicToolbar } from './styles/public.js'
import { responsive } from './styles/responsive.js'
import { tokens } from './styles/tokens.js'

export const CSS = [tokens, layout, connect, publicToolbar, publicGrid, publicSettings, responsive].join('\n')

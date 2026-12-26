import tokens from './styles/tokens.css?carry-inline'
import layout from './styles/layout.css?carry-inline'
import desktop from './styles/desktop.css?carry-inline'
import connect from './styles/connect.css?carry-inline'
import responsive from './styles/responsive.css?carry-inline'
import publicStyles from './styles/public.css?carry-inline'

export const CSS = [tokens, layout, desktop, connect, publicStyles, responsive].join('\n')

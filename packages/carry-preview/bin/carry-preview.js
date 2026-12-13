#!/usr/bin/env node
// `carry-preview mcp` must never load the CLI: it would print to stdout and corrupt the MCP stream.
if (process.argv[2] === 'mcp') {
  process.argv.splice(2, 1)
  await import('../dist/mcp.js')
} else {
  await import('../dist/cli.js')
}

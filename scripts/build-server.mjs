import { build } from 'esbuild'

await build({ entryPoints: ['server/index.ts'], bundle: true, platform: 'node', target: 'node20', format: 'esm', outfile: 'dist/server.mjs', external: ['better-sqlite3'], logLevel: 'warning' })
console.log('dist/server.mjs built')

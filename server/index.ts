import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AiService } from './ai/service'
import { CodexProvider } from './ai/codex'
import { Db } from './db'
import { buildServer, lanAddresses } from './http'
import { Session } from './session'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const lan = process.argv.includes('--lan')
const port = Number(process.env.TICKETLAB_PORT ?? 8777)
const db = new Db(process.env.TICKETLAB_DB ?? join(root, 'data', 'ticketlab.db'))
const session: Session = new Session(db, new AiService(new CodexProvider(), { onChange: () => session.emit(), onCall: () => session.flush() }))
await session.boot()
const { server, pairingCode } = buildServer({ session, clientDir: join(root, 'dist', 'client'), lan, port })

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. TicketLab may already be running at http://127.0.0.1:${port} (set TICKETLAB_PORT to use another).` : e.message)
  process.exit(1)
})
server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`TicketLab is running at http://127.0.0.1:${port}`)
  if (lan) console.log(`LAN mode: ${lanAddresses().map(a => `http://${a}:${port}`).join('  ')}\nPairing code: ${pairingCode}`)
  process.send?.('ready')
})
const bye = () => { session.stop(); db.close(); process.exit(0) }
process.on('SIGINT', bye)
process.on('SIGTERM', bye)
process.on('SIGHUP', bye)
process.on('disconnect', bye)
process.on('message', m => { if (m === 'stop') bye() })

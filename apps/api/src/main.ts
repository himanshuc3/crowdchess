import 'reflect-metadata'
import { loadConfig } from '@crowdchess/config'
import { createApp } from './create-app.js'

const config = loadConfig()
const app = await createApp({ config })
await app.listen(config.PORT)
console.log(`CrowdChess API listening on http://localhost:${config.PORT} (WebSocket at /ws)`)

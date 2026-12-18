import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export default defineConfig({
  server: {
    port: 5176,
    strictPort: true,
    host: 'localhost',
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'runtime-diagnostics-collector',
      configureServer(server) {
        server.middlewares.use('/__diagnostic_log', (req, res) => {
          if (req.method === 'POST') {
            let body = ''
            req.on('data', chunk => { body += chunk })
            req.on('end', () => {
              try {
                const logFilePath = path.resolve(process.cwd(), 'runtime_diagnostic.log')
                fs.appendFileSync(logFilePath, body + '\n', 'utf8')
              } catch (e) {
                console.error('Failed to write diagnostic log:', e)
              }
              res.setHeader('Access-Control-Allow-Origin', '*')
              res.statusCode = 200
              res.end('ok')
            })
          } else if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Origin', '*')
            res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
            res.statusCode = 204
            res.end()
          } else {
            res.end()
          }
        })
      }
    }
  ],
})

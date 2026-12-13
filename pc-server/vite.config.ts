import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            rolldownOptions: {
              external: ['@nut-tree-fork/nut-js', 'ws', 'bonjour-service'],
              output: {
                format: 'cjs',
              }
            }
          }
        }
      },
      preload: {
        input: 'electron/preload.ts',
        vite: {
          build: {
            rolldownOptions: {
              output: {
                format: 'cjs',
              }
            }
          }
        }
      },
      renderer: {},
    }),
  ],
})

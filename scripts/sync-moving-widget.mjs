import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, watchFile, unwatchFile } from 'node:fs'
import { dirname, join } from 'node:path'

const source = join(process.cwd(), 'widgets', 'moving-booking-widget.html')
const target = join(process.cwd(), 'public', 'widgets', 'moving-booking-widget.html')
const fontFaceCss = `
      @font-face {
        font-family: 'Outfit';
        font-style: normal;
        font-display: swap;
        font-weight: 400;
        src: url('/fonts/outfit-latin-400-normal.woff2') format('woff2');
      }

      @font-face {
        font-family: 'Outfit';
        font-style: normal;
        font-display: swap;
        font-weight: 500;
        src: url('/fonts/outfit-latin-500-normal.woff2') format('woff2');
      }

      @font-face {
        font-family: 'Outfit';
        font-style: normal;
        font-display: swap;
        font-weight: 700;
        src: url('/fonts/outfit-latin-700-normal.woff2') format('woff2');
      }

      @font-face {
        font-family: 'Outfit';
        font-style: normal;
        font-display: swap;
        font-weight: 800;
        src: url('/fonts/outfit-latin-800-normal.woff2') format('woff2');
      }
`.trimEnd()

function ensureTargetDir() {
  mkdirSync(dirname(target), { recursive: true })
}

function renderBrowserWidget(html) {
  return html
    .replace('__OUTFIT_FONT_FACE__', fontFaceCss)
    .replace('__TINGSAPP_MOVING_IMAGE__', '/assets/tingsapp-moving-and-delivery.avif')
}

function syncOnce() {
  if (!existsSync(source)) {
    throw new Error(`Source widget not found: ${source}`)
  }

  ensureTargetDir()
  const html = readFileSync(source, 'utf8')
  writeFileSync(target, renderBrowserWidget(html), 'utf8')
}

const mode = process.argv[2] || 'once'

if (mode === 'watch') {
  syncOnce()
  watchFile(source, { interval: 250 }, () => {
    try {
      syncOnce()
      process.stdout.write('[widget-sync] synced moving-booking-widget.html\n')
    } catch (error) {
      process.stderr.write(`[widget-sync] ${error instanceof Error ? error.message : String(error)}\n`)
    }
  })

  const shutdown = () => {
    unwatchFile(source)
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
} else {
  syncOnce()
}

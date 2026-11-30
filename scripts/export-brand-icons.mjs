// Regenerates every app icon from the master drawing in brand/finance-icon.svg.
//
// Usage: npm run icons
//
// Outputs:
//   public/finance-icon.svg   rounded-square favicon, transparent corners
//   public/finance-icon-192.png, public/finance-icon-512.png
//       full-bleed and opaque, symbol scaled to fit the maskable safe zone;
//       one file serves the manifest "any" and "maskable" entries and the
//       apple-touch-icon
//   ios/Finance/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png
//       full-bleed 1024 px master, no alpha channel (iOS applies its own mask)
//
// The SVG is rendered in headless Chromium (Playwright is already a dev
// dependency), so no extra rasteriser is needed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync, deflateSync, crc32 } from 'node:zlib'
import { chromium } from '@playwright/test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const master = readFileSync(join(root, 'brand/finance-icon.svg'), 'utf8')

const SIZE = 1024
const CORNER_RADIUS = Math.round(SIZE * 0.22)
// The maskable safe zone is a centred circle of radius 40% of the side. The
// dot of the master reaches slightly outside it, so the symbol is scaled down
// around the centre.
const SAFE_ZONE_SCALE = 0.85

function requireMarker(svg, marker) {
  if (!svg.includes(marker)) {
    throw new Error(`brand/finance-icon.svg no longer contains ${marker}`)
  }
}
requireMarker(master, '<g id="symbol">')
requireMarker(master, '</defs>')

/** Same drawing inside a rounded square, transparent outside. */
function roundedSvg() {
  const clip = `<clipPath id="shape"><rect width="${SIZE}" height="${SIZE}" rx="${CORNER_RADIUS}"/></clipPath>`
  return master
    .replace('</defs>', `  ${clip}\n  </defs>\n  <g clip-path="url(#shape)">`)
    .replace('</svg>', '  </g>\n</svg>')
}

/** Full-bleed square with the symbol inside the maskable safe zone. */
function safeZoneSvg() {
  const c = SIZE / 2
  return master.replace(
    '<g id="symbol">',
    `<g id="symbol" transform="translate(${c} ${c}) scale(${SAFE_ZONE_SCALE}) translate(${-c} ${-c})">`,
  )
}

/**
 * Returns an 8-bit RGB PNG with no alpha channel. Chromium may write either
 * RGB or RGBA; an RGBA input must be fully opaque.
 */
function stripAlpha(png) {
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const colorType = png[25]
  if (png[24] !== 8 || (colorType !== 2 && colorType !== 6) || png[28] !== 0) {
    throw new Error('expected a non-interlaced 8-bit RGB or RGBA PNG')
  }
  const bpp = colorType === 6 ? 4 : 3
  const idat = []
  for (let pos = 8; pos < png.length; ) {
    const length = png.readUInt32BE(pos)
    if (png.toString('latin1', pos + 4, pos + 8) === 'IDAT') {
      idat.push(png.subarray(pos + 8, pos + 8 + length))
    }
    pos += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]
      const left = x >= bpp ? pixels[y * stride + x - bpp] : 0
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const upLeft = y > 0 && x >= bpp ? pixels[(y - 1) * stride + x - bpp] : 0
      let predictor = 0
      if (filter === 1) predictor = left
      else if (filter === 2) predictor = up
      else if (filter === 3) predictor = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      }
      pixels[y * stride + x] = (value + predictor) & 255
    }
  }
  const rgb = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const out = y * (width * 3 + 1)
    rgb[out] = 0
    for (let x = 0; x < width; x++) {
      if (colorType === 6 && pixels[y * stride + x * 4 + 3] !== 255) {
        throw new Error('expected an opaque image')
      }
      const from = y * stride + x * bpp
      pixels.copy(rgb, out + 1 + x * 3, from, from + 3)
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rgb, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const browser = await chromium.launch()
const page = await browser.newPage()

/** Renders the SVG at size x size px; the PNG has an alpha channel. */
async function render(svg, size) {
  await page.setViewportSize({ width: size, height: size })
  const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `)
  await page.setContent(
    `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${sized}`,
  )
  return page.screenshot({ type: 'png', omitBackground: true })
}

function write(path, data) {
  const target = join(root, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  console.log(`wrote ${path}`)
}

try {
  write('public/finance-icon.svg', roundedSvg())
  const fullBleed = safeZoneSvg()
  for (const size of [192, 512]) {
    write(`public/finance-icon-${size}.png`, stripAlpha(await render(fullBleed, size)))
  }
  write(
    'ios/Finance/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png',
    stripAlpha(await render(master, 1024)),
  )
} finally {
  await browser.close()
}

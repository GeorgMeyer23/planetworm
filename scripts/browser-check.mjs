// Visual smoke test: join screen render, join flow, in-game HUD + worm.
// Optional — requires: npm i -D playwright && npx playwright install --with-deps chromium
// (not in package.json; needs system libs like libnspr4 that this repo doesn't assume)
import { chromium } from 'playwright'

const URL = process.env.APP_URL ?? 'http://localhost:5174/'
const browser = await chromium.launch({
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()

const errors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text())
})
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))

await page.goto(URL, { waitUntil: 'load' })
await page.waitForSelector('input[placeholder="worm name"]', { timeout: 15000 })
// Give the planet a moment to render + auto-rotate.
await page.waitForTimeout(2500)
await page.screenshot({ path: '/tmp/pw-join.png' })

await page.fill('input[placeholder="worm name"]', 'Captain')
await page.click('button:has-text("SINGLE PLAYER")')
await page.waitForSelector('.pw-roomcode:not(.pw-hidden)', { timeout: 10000 })
const roomCode = await page.textContent('.pw-roomcode')
console.log('joined room:', roomCode)

// Wait until the worm + HUD are live, hold some forward input.
await page.waitForTimeout(1500)
await page.keyboard.down('KeyW')
await page.waitForTimeout(2000)
await page.keyboard.up('KeyW')
await page.screenshot({ path: '/tmp/pw-game.png' })

const players = await page.textContent('.pw-players')
console.log('player list:', players?.trim())
const energyWidth = await page.$eval('.pw-energy-bar', (el) => el.style.width)
console.log('energy bar width:', energyWidth)

const webgl = await page.evaluate(() => {
  const c = document.createElement('canvas')
  return !!c.getContext('webgl2')
})
console.log('webgl2 available:', webgl)

console.log(errors.length ? `CONSOLE ERRORS:\n${errors.join('\n')}` : 'no console errors')
await browser.close()
process.exit(errors.length ? 1 : 0)

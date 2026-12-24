import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { server } from './fixture.mjs'
import { PNG } from 'pngjs'

// Exercise the built SDK, real Worker and scriptless iframe. Only this test
// retains a canvas reference to simulate driver failure on a closed root.
const browser = await chromium.launch({ channel: 'chromium' })
const site = await server()
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 700 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(site.url + '/host')
  const shapes = readFileSync('examples/shapes.md', 'utf8')
  await page.evaluate((text) => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (options) {
      window.root = attach.call(this, options)
      return root
    }
    window.failures = []
    window.start = (pointCloudRenderer) => {
      window.ui?.dispose()
      window.root = null
      window.ui = OpenBlocksUI.mount(document.querySelector('main'), {
        pointCloudRenderer,
        workerURL: '/worker.js',
        locale: 'en',
        reducedMotion: true,
        onError: (e) => failures.push(e),
      })
      ui.update(text)
    }
    start('webgl2')
  }, shapes)
  const frame = page.frameLocator('iframe')
  const slot = frame.locator('svg.ui-cloud')
  await slot.waitFor()
  assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-same-origin')
  const ready = () =>
    page.waitForFunction(() => {
      const canvas = window.root?.querySelector('canvas')
      const slot = document.querySelector('iframe')?.contentDocument.querySelector('svg.ui-cloud')
      if (!canvas || !slot || root.host.hidden || !canvas.isConnected) return false
      const a = canvas.getBoundingClientRect(),
        b = slot.getBoundingClientRect()
      const iframe = document.querySelector('iframe').getBoundingClientRect()
      return (
        a.width > 0 &&
        Math.abs(a.width - b.width) < 1 &&
        Math.abs(a.x - b.x - iframe.x) < 1 &&
        Math.abs(a.y - b.y - iframe.y) < 1
      )
    })
  await ready()
  assert.equal(await page.evaluate(() => root.host.shadowRoot), null)
  assert.equal(await slot.locator('path[d*="M"]').count(), 0)
  const screenshot = async () => {
    const png = await page.screenshot({ clip: await slot.boundingBox() })
    const { data } = PNG.sync.read(png)
    assert.ok(data.filter((n, i) => i % 4 === 1 && n > 95).length > 500)
    return png
  }
  const first = await screenshot()
  await slot.press('ArrowRight')
  await page.waitForTimeout(150)
  assert.ok(!first.equals(await screenshot()))
  await slot.press('Home')
  await page.setViewportSize({ width: 560, height: 700 })
  await ready()
  await frame.getByText('Galaxy', { exact: true }).click()
  await page.waitForTimeout(250)
  await screenshot()
  await page.evaluate(() => {
    window.loss = root.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context')
    loss.loseContext()
  })
  await slot.locator('path[d*="M"]').first().waitFor({ state: 'attached' })
  assert.ok(await page.evaluate(() => root.host.hidden))
  await screenshot()
  await page.evaluate(() => loss.restoreContext())
  await ready()
  await screenshot()
  console.log(
    'PASS WebGL2 with shapes.md, iframe sandbox, resize, keyboard, state changes, context loss and restore',
  )
  await page.evaluate(() => start('canvas2d'))
  await ready()
  assert.ok(await page.evaluate(() => !!root.querySelector('canvas').getContext('2d')))
  await screenshot()
  console.log('PASS Canvas2D with shapes.md')
  await page.evaluate(() => {
    ui.dispose()
    window.root = null
    window.direct = OpenBlocksUI.createFrame(document.querySelector('main'), () => {}, {
      pointCloudRenderer: 'webgl2',
    })
    const points = [
      [NaN, 0, 0],
      null,
      [99, 0, 0, -1, 55, 7, -8, 1, 9000],
      ...Array(16000).fill([0, 0, 0]),
    ]
    direct.update({
      id: 'bounds',
      tree: {
        tag: 'ob-point-cloud',
        key: 'bounds',
        events: {},
        children: [],
        attrs: { points, playing: false, renderer: 'canvas2d', colors: ['red'], bg: 'invalid' },
      },
    })
  })
  await ready()
  await page.waitForFunction(() => {
    const gl = root.querySelector('canvas').getContext('webgl2')
    return gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) > 0
  })
  const sample = await page.evaluate(() => {
    const gl = root.querySelector('canvas').getContext('webgl2')
    const data = new Float32Array(9)
    gl.getBufferSubData(gl.ARRAY_BUFFER, 0, data)
    const bytes = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE)
    direct.dispose()
    return { bytes, first: Array.from(data) }
  })
  assert.deepEqual(sample, { bytes: 15998 * 9 * 4, first: [8, 0, 0, 0, 3, 2, -2, 1, 1000] })
  console.log('PASS point cap, finite positions, parameter clamping, host-only backend')
  await page.evaluate(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (name, ...args) {
      return name === 'webgl2' ? null : get.call(this, name, ...args)
    }
    start('webgl2')
  })
  await slot.locator('path[d*="M"]').first().waitFor({ state: 'attached' })
  assert.ok(await page.evaluate(() => !root.host.isConnected))
  await screenshot()
  assert.deepEqual(await page.evaluate(() => failures), [])
  await page.evaluate(() => ui.dispose())
  assert.equal(await page.locator('iframe').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS unavailable WebGL2 falls back to SVG, disposal, no page errors')
} finally {
  site.stop()
  await browser.close()
}

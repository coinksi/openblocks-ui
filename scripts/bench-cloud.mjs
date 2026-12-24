// Run from the repository root with the pinned baseline commit available in Git.
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { cpus, totalmem, release } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'

const baseline = 'c4baa22ff87bc156271da1227d0a9401bc6c47bc'
const out = process.env.OUT || 'artifacts/cloud-results'
mkdirSync(out, { recursive: true })
const counts = (process.env.COUNTS || '1000,5000,16000,50000,100000,500000').split(',').map(Number)
const rounds = Number(process.env.ROUNDS || 3)
const duration = Number(process.env.DURATION || 5000)
const warmup = Number(process.env.WARMUP || 1500)
const renderers = ['svg', 'canvas2d', 'webgl2']
const css = ['base', 'controls']
  .map((name) => readFileSync('src/components/' + name + '.css', 'utf8'))
  .join('\n')
async function bundle(original, stress) {
  const result = await build({
    entryPoints: ['src/web/frame.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'sdk',
    minify: true,
    define: { __FRAME_CSS__: JSON.stringify(css) },
    plugins: [
      {
        name: 'fixture',
        setup(build) {
          build.onLoad(
            { filter: /src[\/](web[\/]frame|core[\/]policy|components[\/]point-cloud)\.tsx?$/ },
            ({ path }) => {
              const relative = path.slice(process.cwd().length + 1).replaceAll('\\', '/')
              let contents = original
                ? execFileSync('git', ['show', baseline + ':' + relative], { encoding: 'utf8' })
                : readFileSync(path, 'utf8')
              // A local in-memory stress build, never packaged or used with Guest code.
              if (stress) contents = contents.replaceAll('16000', '500000')
              if (relative.endsWith('point-cloud.tsx')) {
                const marker = 'return data.subarray(0, j)'
                assert.ok(contents.includes(marker))
                contents = contents.replace(marker, 'window.sampleCount = j / stride; ' + marker)
              }
              return { contents, loader: path.endsWith('x') ? 'tsx' : 'ts' }
            },
          )
        },
      },
    ],
  })
  return result.outputFiles[0].text
}
const bundles = new Map()
for (const original of [true, false])
  for (const stress of [false, true])
    bundles.set(original + ':' + stress, await bundle(original, stress))
const browser = await chromium.launch({ channel: 'chromium' })
const system = await browser.newBrowserCDPSession()
const viewport = { width: 825, height: 500 }
async function scene(renderer, count, playing) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => console.error(e))
  page.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text())
  })
  await page.setContent('<style>body{margin:0}</style><main></main>')
  await page.addScriptTag({ content: bundles.get((renderer === 'svg') + ':' + (count > 16000)) })
  await page.evaluate(
    ({ renderer, count, playing }) => {
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (options) {
        const root = attach.call(this, options)
        window.surface = root
        return root
      }
      let seed = 7
      const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
      const points = Array.from({ length: count }, (_, i) => {
        const t = (i + 0.5) / count,
          r = 1.32 * Math.sqrt(t),
          q = t * 5 + (i % 3) * ((2 * Math.PI) / 3) + (random() * 0.25) / (0.13 + r)
        const haze = (random() - 0.5) * 0.2
        return [
          r * Math.cos(q) + haze,
          r * Math.sin(q) * 0.53 - haze * 0.4,
          0.54 * r * Math.sin(q) + haze,
          1 - 0.85 * t,
          0.7 + random() * 0.75,
          0,
          0.014,
          0,
          q * 4,
        ]
      })
      window.long = []
      new PerformanceObserver((list) =>
        long.push(...list.getEntries().map((e) => [e.startTime, e.duration])),
      ).observe({ type: 'longtask' })
      const host = document.querySelector('main')
      window.frame = sdk.createFrame(host, () => {}, { pointCloudRenderer: renderer }, console.error)
      frame.update({
        id: 'cloud',
        tree: {
          tag: 'ob-point-cloud',
          key: 'a',
          attrs: {
            points,
            spin: 7,
            period: 5,
            tilt: 13,
            playing,
            bg: '#080e1d',
            colors: ['#6453ff', '#349af9', '#49e6c2', '#fcf4af', '#ff846a'],
          },
          events: {},
          children: [],
        },
      })
    },
    { renderer, count, playing },
  )
  await page.waitForFunction(
    (renderer) => {
      const slot = document.querySelector('iframe').contentDocument.querySelector('.ui-cloud')
      if (!slot || slot.clientHeight < 495) return false
      if (renderer === 'svg') return !!slot.querySelector('path[d*="M"]')
      const canvas = window.surface?.querySelector('canvas')
      return (
        canvas?.isConnected &&
        canvas.width === 825 &&
        !!canvas.getContext(renderer === 'webgl2' ? 'webgl2' : '2d')
      )
    },
    renderer,
    { timeout: 12000 },
  )
  assert.equal(await page.evaluate(() => window.sampleCount), count)
  return page
}
const clock = () => Number(process.hrtime.bigint()) / 1e6
const round = (x) => Math.round(x * 100) / 100
async function snapshot() {
  const { processInfo } = await system.send('SystemInfo.getProcessInfo')
  const time = clock()
  let rssKiB = 0
  for (const p of processInfo) {
    try {
      rssKiB += Number(readFileSync('/proc/' + p.id + '/status', 'utf8').match(/VmRSS:\s+(\d+)/)[1])
    } catch {}
  }
  return { time, processInfo, rssKiB }
}
const json = (file, data) =>
  writeFileSync(out + '/' + file + '.json', JSON.stringify(data, null, 2) + '\n')
async function measure(renderer, count, trial) {
  const page = await scene(renderer, count, true)
  const session = await page.context().newCDPSession(page)
  await session.send('Performance.enable')
  const metrics = async () =>
    Object.fromEntries(
      (await session.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
    )
  const frames = [],
    gc = []
  function collect({ value }) {
    for (const e of value) {
      if (e.name === 'Display::FrameDisplayed') frames.push(e.ts / 1000)
      if (e.ph === 'X' && /^(MinorGC|MajorGC)$/.test(e.name))
        gc.push([e.ts / 1000, e.dur / 1000, e.name])
    }
  }
  system.on('Tracing.dataCollected', collect)
  await system.send('Tracing.start', {
    categories: '-*,disabled-by-default-display.framedisplayed,devtools.timeline',
    transferMode: 'ReportEvents',
  })
  await wait(warmup)
  const m0 = await metrics()
  const a = await snapshot()
  await wait(duration)
  const b = await snapshot()
  const m1 = await metrics()
  const done = new Promise((resolve) => system.once('Tracing.tracingComplete', resolve))
  await system.send('Tracing.end')
  await done
  system.off('Tracing.dataCollected', collect)
  const tasks = await page.evaluate(() => window.long)
  await page.close()
  const times = frames.filter((t) => t >= a.time && t < b.time).sort((a, b) => a - b)
  const gaps = times
    .slice(1)
    .map((t, i) => t - times[i])
    .sort((a, b) => a - b)
  const pct = (q) => (gaps.length ? round(gaps[Math.ceil(gaps.length * q) - 1]) : null)
  const dt = b.time - a.time
  const cpu = (type) =>
    round(
      (100000 *
        b.processInfo.reduce((sum, p) => {
          const start = a.processInfo.find((x) => x.id === p.id)
          return start && (!type || p.type === type) ? sum + p.cpuTime - start.cpuTime : sum
        }, 0)) /
        dt,
    )
  const collections = gc.filter(([time]) => time >= a.time && time < b.time)
  const long = tasks.filter(
    ([t]) => t >= a.time - m0.NavigationStart * 1000 && t < b.time - m0.NavigationStart * 1000,
  )
  const slowest = gaps.slice(-Math.ceil(gaps.length * 0.01))
  const summary = {
    count,
    renderer,
    trial,
    frames: times.length,
    ms: round(dt),
    fps: round((1000 * times.length) / dt),
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    low1: gaps.length >= 100 ? round((1000 * slowest.length) / slowest.reduce((a, b) => a + b)) : null,
    cpu: cpu(),
    rendererCPU: cpu('renderer'),
    gpuCPU: cpu('GPU'),
    mainCPU: round((100 * (m1.ThreadTime - m0.ThreadTime)) / (m1.Timestamp - m0.Timestamp)),
    scriptMs: round(1000 * (m1.ScriptDuration - m0.ScriptDuration)),
    mainBusy: round(
      (1e5 * (m1.TaskDuration - m0.TaskDuration)) / (1000 * (m1.Timestamp - m0.Timestamp)),
    ),
    heapMiB: round(m1.JSHeapUsedSize / 1048576),
    rssMiB: round(b.rssKiB / 1024),
    gc: collections.length,
    longTasks: long.length,
  }
  json([count, renderer, trial].join('-'), {
    summary,
    a,
    b,
    m0,
    m1,
    frameTimesMs: times,
    gc: collections,
    longTasks: long,
  })
  console.log(JSON.stringify(summary))
  assert.ok(times.length > 0, 'No compositor events')
  return summary
}
try {
  const info = await system.send('SystemInfo.getInfo')
  json('environment', {
    baseline,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    date: new Date(),
    cpus: cpus().map((c) => c.model),
    totalmem: totalmem(),
    kernel: release(),
    node: process.version,
    chromium: browser.version(),
    gpu: info.gpu.devices,
    renderer: info.gpu.auxAttributes.glRenderer,
    viewport,
    duration,
    warmup,
    rounds,
    counts,
  })
  let reference
  const visual = []
  for (const renderer of renderers) {
    const page = await scene(renderer, 16000, false)
    await wait(500)
    const png = await page.screenshot({ path: out + '/' + renderer + '.png' })
    const { data } = PNG.sync.read(png)
    reference ??= data
    let lit = 0,
      error = 0
    for (let i = 0; i < data.length; i += 4) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 95) lit++
      for (let j = 0; j < 3; j++) error += Math.abs(data[i + j] - reference[i + j])
    }
    visual.push({ renderer, lit, meanAbsoluteRGB: round((error * 4) / (3 * data.length)) })
    assert.ok(lit > 1000)
    await page.close()
  }
  console.log(visual)
  json('visual', visual)
  const rows = []
  for (const count of counts)
    for (let i = 0; i < rounds; i++)
      for (let j = 0; j < 3; j++) {
        rows.push(await measure(renderers[(i + j) % 3], count, i + 1))
        writeFileSync(
          out + '/runs.csv',
          [Object.keys(rows[0]), ...rows.map(Object.values)].map((row) => row.join(',')).join('\n') +
            '\n',
        )
      }
} finally {
  await browser.close()
}

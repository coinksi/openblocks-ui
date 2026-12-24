/** @jsxImportSource preact */
import { createSurface, type CloudHost } from './cloud-canvas.js'
import * as React from 'preact/hooks'

// The trusted renderer accepts data, never a shader, a drawing callback or a
// resource URL. Y is up. Each sample has XYZ, palette position, relative radius
// and an optional sinusoidal displacement (dx, dy, dz, phase in radians).
type CloudProps = {
  cloudHost?: CloudHost
  points?: unknown
  colors?: unknown
  label?: unknown
  bg?: unknown
  spin?: unknown
  tilt?: unknown
  zoom?: unknown
  playing?: unknown
  ratio?: unknown
  period?: unknown
}
const rad = Math.PI / 180
const limit = (x: unknown, min: number, max: number, fallback: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : fallback
const hex = (c: unknown): c is string => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)
const defaults = ['#4675e6', '#69d8de', '#fff7dc']
const stride = 9
function samples(input: unknown) {
  if (!Array.isArray(input)) return new Float32Array()
  const data = new Float32Array(Math.min(16000, input.length) * stride)
  let j = 0
  for (const p of input.slice(0, 16000)) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2]))
      continue
    data[j++] = limit(p[0], -8, 8, 0)
    data[j++] = limit(p[1], -8, 8, 0)
    data[j++] = limit(p[2], -8, 8, 0)
    data[j++] = limit(p[3], 0, 1, 0.5)
    data[j++] = limit(p[4], 0, 3, 1)
    data[j++] = limit(p[5], -2, 2, 0)
    data[j++] = limit(p[6], -2, 2, 0)
    data[j++] = limit(p[7], -2, 2, 0)
    data[j++] = limit(p[8], -1000, 1000, 0)
  }
  return data.subarray(0, j)
}

// A scriptless frame shows only HTML canvas fallback content. Draw packets
// of round-capped SVG subpaths, bounded independently of the sample count.
const shades = 24,
  sizes = 3
function ramps(input: unknown) {
  const palette = Array.isArray(input) ? input.slice(0, 12).filter(hex) : []
  const colors = (palette.length ? palette : defaults).map((c) => parseInt(c.slice(1), 16))
  return Array.from({ length: shades }, (_, i) => {
    const k = (i / (shades - 1)) * (colors.length - 1)
    const a = colors[Math.floor(k)]!,
      b = colors[Math.ceil(k)]!
    const rgb = [16, 8, 0].map((shift) => {
      const first = (a >> shift) & 255
      return Math.round(first + (((b >> shift) & 255) - first) * (k % 1))
    })
    return rgb
  })
}

export function PointCloud({
  cloudHost,
  points,
  colors,
  label,
  bg,
  spin,
  tilt,
  playing,
  zoom,
  ratio,
  period,
}: CloudProps) {
  const ref = React.useRef<SVGSVGElement>(null)
  const id = React.useId().replace(/:/g, '')
  const aspect = limit(ratio, 1, 3, 1.65)
  const width = aspect * 500,
    height = 500
  const palette = ramps(colors)
  const background = hex(bg) ? bg : '#080f20'
  const settings = React.useRef({ points, palette, background, spin, tilt, playing, zoom, period })
  const redraw = React.useRef<() => void>(() => {})
  React.useLayoutEffect(() => {
    settings.current = { points, palette, background, spin, tilt, playing, zoom, period }
    redraw.current()
  }, [points, colors, background, spin, tilt, playing, zoom, period])
  React.useLayoutEffect(() => {
    const el = ref.current!
    let next = samples(settings.current.points),
      displayed = next.slice(),
      start = displayed.slice()
    const paths = Array.from(el.querySelectorAll('path'))
    let frame = 0,
      previous = 0,
      yaw = 0,
      pitch = 0,
      since = 0,
      phase = 0
    let drag: { id: number; x: number; y: number } | undefined
    let visible = true
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let upload = true
    const surface =
      cloudHost &&
      createSurface(cloudHost, el, () => {
        upload = true
        updatePalette()
        schedule()
      })
    const updatePalette = () =>
      surface?.setPalette(settings.current.palette, settings.current.background)
    updatePalette()
    const paint = (now: number) => {
      frame = 0
      if (!visible || document.hidden) {
        previous = 0
        return
      }
      const cfg = settings.current
      const animate = cfg.playing === true || (cfg.playing !== false && !reduced.matches)
      const speed = animate && !drag ? limit(cfg.spin, -90, 90, 8) : 0
      const period = animate ? limit(cfg.period, 0.4, 60, 0) : 0
      const dt = (previous ? Math.min(now - previous, 64) : 0) / 1000
      yaw += speed * rad * dt
      if (period) phase += (2 * Math.PI * dt) / period
      previous = now
      const t = animate && since ? Math.min(1, Math.max(0, (now - since) / 1050)) : 1
      if (since) {
        upload = true
        const fraction = t * t * (3 - 2 * t)
        for (let j = 0; j < next.length; j++)
          displayed[j] = start[j]! + (next[j]! - start[j]!) * fraction
        if (t === 1) since = 0
      }
      const factor = height * 0.445 * limit(cfg.zoom, 0.25, 3, 1)
      const angle = pitch + limit(cfg.tilt, -180, 180, 0) * rad
      const c = Math.cos(yaw),
        s = Math.sin(yaw),
        ct = Math.cos(angle),
        st = Math.sin(angle)
      const gpu = surface?.gpu
      const dots = surface?.dots
      if (gpu) {
        if (upload) gpu.upload(displayed)
        upload = false
        gpu.draw(displayed.length / stride, c, s, ct, st, width / height, (2 * factor) / height, phase)
        if (speed || period || since) schedule()
        return
      }
      dots?.clear(width)
      const batches = Array<string>(paths.length).fill('')
      for (let i = 0; i < displayed.length; i += stride) {
        const q = Math.sin(phase + displayed[i + 8]!)
        const x = displayed[i]! + q * displayed[i + 5]!,
          y = displayed[i + 1]! + q * displayed[i + 6]!,
          z = displayed[i + 2]! + q * displayed[i + 7]!
        const rz = z * c - x * s
        const depth = y * st + rz * ct
        const perspective = 4 / Math.max(1.6, 4 - depth)
        const u = width / 2 + factor * (x * c + z * s) * perspective
        const v = height / 2 - factor * (y * ct - rz * st) * perspective
        const r = displayed[i + 4]! * perspective
        if (!r || u < 0 || u > width || v < 0 || v > height) continue
        const bin = r < 0.87 ? 0 : r < 1.45 ? 1 : 2
        const color = Math.round(displayed[i + 3]! * (shades - 1))
        if (dots) {
          dots.dot(u, v, bin, color)
          continue
        }
        batches[bin * shades + color] += 'M' + Math.round(u * 2) + ' ' + Math.round(v * 2) + 'h.05'
      }
      if (!dots) for (const [i, path] of paths.entries()) path.setAttribute('d', batches[i]!)
      if (speed || period || since) schedule()
    }
    const schedule = () => {
      if (!frame && visible && !document.hidden) frame = requestAnimationFrame(paint)
    }
    redraw.current = () => {
      const cfg = settings.current
      updatePalette()
      const data = samples(cfg.points)
      if (data.length !== next.length || data.some((n, i) => n !== next[i])) {
        start = data.length === displayed.length ? displayed.slice() : data
        displayed = start.slice()
        next = data
        since = performance.now()
      }
      schedule()
    }
    const down = (e: PointerEvent) => {
      if (drag || e.button !== 0) return
      el.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
    const move = (e: PointerEvent) => {
      if (drag?.id !== e.pointerId) return
      yaw += (e.clientX - drag.x) * 0.01
      pitch += (e.clientY - drag.y) * 0.01
      drag.x = e.clientX
      drag.y = e.clientY
      schedule()
    }
    const end = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) {
        drag = undefined
        schedule()
      }
    }
    const key = (e: KeyboardEvent) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home'].includes(e.key)) return
      e.preventDefault()
      if (e.key === 'Home') yaw = pitch = 0
      if (e.key === 'ArrowLeft') yaw -= 0.16
      if (e.key === 'ArrowRight') yaw += 0.16
      if (e.key === 'ArrowUp') pitch -= 0.16
      if (e.key === 'ArrowDown') pitch += 0.16
      schedule()
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting
      schedule()
    })
    observer.observe(el)
    schedule()
    const events = new AbortController()
    const options = { signal: events.signal }
    el.addEventListener('pointerdown', down, options)
    el.addEventListener('pointermove', move, options)
    el.addEventListener('lostpointercapture', end, options)
    el.addEventListener('keydown', key, options)
    reduced.addEventListener('change', schedule, options)
    document.addEventListener('visibilitychange', schedule, options)
    return () => {
      surface?.dispose()
      events.abort()
      redraw.current = () => {}
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [width, cloudHost])
  return (
    <svg
      role="img"
      aria-label={typeof label === 'string' ? label : undefined}
      tabindex={0}
      ref={ref}
      className="ui-cloud"
      width="100%"
      viewBox={'0 0 ' + width + ' ' + height}
      style={{ display: 'block', height: 'auto', backgroundColor: background }}
    >
      <g id={id} stroke-linecap="round" fill="none" transform="scale(.5)">
        {Array.from({ length: sizes }, (_, i) => (
          <g key={i} stroke-width={[2.2, 3.8, 6.4][i]} opacity={[0.48, 0.78, 1][i]}>
            {palette.map((color, k) => (
              <path key={k} stroke={'rgb(' + color.join(',') + ')'} />
            ))}
          </g>
        ))}
      </g>
      <use href={'#' + id} style={{ filter: 'blur(4px)', mixBlendMode: 'screen' }} opacity={0.92} />
    </svg>
  )
}

import { h, render, type ComponentChildren } from 'preact'
import {
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ArrowLeft,
  Check,
  X,
  Plus,
  Minus,
  Calendar,
  CalendarCheck,
  Clock,
  Info,
  Heart,
  Star,
  Sun,
  Moon,
  Play,
  Pause,
  RotateCcw,
  Copy,
  BookOpen,
  ChevronRight,
  Circle,
  Lightbulb,
  Calculator,
  ListChecks,
  Target,
  Sparkles,
  TrendingUp,
  User,
  MapPin,
  FileText,
} from 'lucide-preact'
import type { Interaction, Tree, View } from '../core/index.js'
import type { CloudHost } from '../components/cloud-canvas.js'
import { PointCloud } from '../components/point-cloud.js'
import { validateTree } from '../core/policy.js'
declare const __FRAME_CSS__: string

const icons = {
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ArrowLeft,
  Check,
  X,
  Plus,
  Minus,
  Calendar,
  CalendarCheck,
  Clock,
  Info,
  Heart,
  Star,
  Sun,
  Moon,
  Play,
  Pause,
  RotateCcw,
  Copy,
  BookOpen,
  ChevronRight,
  Circle,
  Lightbulb,
  Calculator,
  ListChecks,
  Target,
  Sparkles,
  TrendingUp,
  User,
  MapPin,
  FileText,
}
export type Palette = Partial<
  Record<
    | 'bg'
    | 'panel'
    | 'ink'
    | 'line'
    | 'muted'
    | 'accent'
    | 'pill'
    | 'good'
    | 'warn'
    | 'bad'
    | 'brand'
    | 'on-brand',
    string
  >
>
export type Appearance = { theme?: 'light' | 'dark' | 'auto'; palette?: Palette; locale?: string }
const tokens = [
  'bg',
  'panel',
  'ink',
  'line',
  'muted',
  'accent',
  'pill',
  'good',
  'warn',
  'bad',
  'brand',
  'on-brand',
] as const
const markup = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"><style>${__FRAME_CSS__}</style></head><body><div id="ob-root"></div></body></html>`
const voids = new Set(['input', 'img', 'br', 'hr', 'textarea'])
const dash =
  /^(?:stroke[A-Z]|fill[A-Z]|clip[A-Z]|font[A-Z]|textAnchor|dominantBaseline|stop[A-Z]|vectorEffect|paintOrder)/

// Scope the existing text and control colors to distinctly light or dark
// sections. Midtones, transparent colors, gradients and theme vars inherit.
function surfaceScheme(style: Record<string, unknown>) {
  const bg = style.backgroundColor ?? style.background
  if (typeof bg !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(bg)) return
  const rgb = parseInt(bg.length === 4 ? bg.slice(1).replace(/./g, '$&$&') : bg.slice(1), 16)
  const brightness = 0.21 * (rgb >> 16) + 0.72 * ((rgb >> 8) & 255) + 0.07 * (rgb & 255)
  return brightness < 80 ? 'dark' : brightness > 205 ? 'light' : undefined
}

function element(
  tree: Tree,
  dispatch: (e: Interaction) => void,
  cloudHost?: CloudHost,
): ComponentChildren {
  if (!tree || typeof tree === 'string') return tree
  if (Array.isArray(tree)) return tree.map((n) => element(n, dispatch))
  const { attrs, tag, events, key } = tree
  if (tag === 'ob-icon') {
    const name = String(attrs.name)
    return h(Object.hasOwn(icons, name) ? icons[name as keyof typeof icons] : Circle, {
      key,
      size: Math.min(48, Math.max(10, Number(attrs.width) || 16)),
      'aria-hidden': 'true',
    })
  }
  if (tag === 'ob-point-cloud') {
    const { points, colors, label, bg, spin, tilt, period, ratio, playing, zoom } = attrs
    return h(PointCloud, {
      key,
      cloudHost,
      points,
      colors,
      label,
      bg,
      spin,
      tilt,
      period,
      ratio,
      playing,
      zoom,
    })
  }
  if (tag === 'img' && !attrs.src) return String(attrs.alt || '')
  const props: Record<string, unknown> = { key }
  for (const [k, v] of Object.entries(attrs)) {
    const name =
      tag === 'svg' ||
      tag === 'text' ||
      tag === 'tspan' ||
      ['g', 'path', 'rect', 'line', 'polyline', 'polygon', 'stop', 'circle', 'ellipse'].includes(tag)
        ? k === 'className'
          ? 'class'
          : dash.test(k)
            ? k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())
            : k
        : k
    props[name] = v
  }
  if (attrs.style && /^(div|section|article|aside|header|footer|main)$/.test(tag)) {
    const scheme = surfaceScheme(attrs.style as Record<string, unknown>)
    if (scheme) props['data-ob-surface'] = scheme
  }
  for (const [type, handler] of Object.entries(events)) {
    // Range and text edits should be reported on input, before blur.
    const event =
      type === 'onChange' && tag !== 'select' && !['radio', 'checkbox'].includes(String(attrs.type))
        ? 'onInput'
        : type
    props[event] = (e: Event) => {
      const target = e.currentTarget as HTMLInputElement
      const pointer = e as PointerEvent
      if (type === 'onPointerMove' && attrs['data-drag'] && !pointer.buttons) return
      if (type === 'onPointerDown' && attrs['data-drag'] && pointer.isTrusted)
        target.setPointerCapture(pointer.pointerId)
      const rect = target.getBoundingClientRect()
      const value = target.value
      const input = {
        value: typeof value === 'string' ? value.slice(0, 32000) : '',
        checked: !!target.checked,
        valueAsNumber: target.valueAsNumber,
      }
      dispatch({
        handler,
        continuous: attrs.type === 'range' || type === 'onPointerMove',
        payload: {
          target: input,
          key: (e as KeyboardEvent).key,
          buttons: pointer.buttons,
          width: rect.width,
          height: rect.height,
          offsetX: pointer.clientX - rect.left,
          offsetY: pointer.clientY - rect.top,
        },
      })
    }
  }
  if (voids.has(tag)) return h(tag, props)
  // The PoC overlays at most one surface, only at the root or first in a simple Stack.
  const stack =
    tag === 'div' &&
    attrs.className === 'ui-stack' &&
    Object.keys(attrs.style ?? {}).every((k) => k === '--ui-gap')
  return h(
    tag,
    props,
    tree.children.map((n, index) => {
      const firstCloud =
        stack &&
        index === 0 &&
        n &&
        typeof n === 'object' &&
        !Array.isArray(n) &&
        n.tag === 'ob-point-cloud'
      return element(n, dispatch, firstCloud ? cloudHost : undefined)
    }),
  )
}

export type FrameOptions = Appearance & { pointCloudRenderer?: 'svg' | CloudHost['renderer'] }

export function createFrame(
  container: HTMLElement,
  dispatch: (e: Interaction) => void,
  options: FrameOptions = {},
  report?: (message: string) => void,
) {
  const doc = container.ownerDocument
  const frame = doc.createElement('iframe')
  const state = doc.createElement('div')
  const renderer = options.pointCloudRenderer
  let cloudHost: CloudHost | undefined
  let wrapper: HTMLDivElement | undefined
  if (renderer === 'webgl2' || renderer === 'canvas2d') {
    wrapper = doc.createElement('div')
    wrapper.style.cssText = 'position:relative;isolation:isolate;overflow:hidden;min-width:0'
    const layer = doc.createElement('div')
    layer.setAttribute('aria-hidden', 'true')
    layer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none'
    wrapper.append(frame, layer)
    cloudHost = { layer, renderer }
  }
  const dark = matchMedia('(prefers-color-scheme: dark)'),
    reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const zh = () => options.locale?.toLowerCase().startsWith('zh')
  let root: HTMLElement | undefined,
    view: View | undefined,
    observer: ResizeObserver | undefined,
    active = true,
    visible = true
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.referrerPolicy = 'no-referrer'
  frame.style.cssText =
    'display:block;width:100%;height:0;min-width:0;max-width:none;border:none;background:transparent'
  frame.scrolling = 'no'
  state.setAttribute('role', 'status')
  state.style.cssText =
    'font:inherit;font-size:13px;opacity:.78;line-height:1.65;overflow-wrap:anywhere'
  function status(failed: boolean) {
    state.textContent = failed
      ? zh()
        ? '这段交互内容未能运行。'
        : 'This interactive section could not run.'
      : zh()
        ? '正在准备交互内容…'
        : 'Preparing interactive content…'
    state.hidden = false
  }
  function partial() {
    // Fixed UI copy only. Model-provided exception strings belong to the
    // diagnostic callback, never the surrounding chat DOM.
    state.textContent = zh()
      ? '后续内容未能运行，已保留可操作的部分。'
      : 'Part of this answer could not run. The last working controls are still available.'
    state.hidden = false
  }
  function fit() {
    if (!root) return
    const size = Math.min(12000, Math.ceil(root.getBoundingClientRect().height))
    if (frame.style.height !== size + 'px') frame.style.height = size + 'px'
  }
  function motion() {
    root?.querySelectorAll('svg.ui-scene').forEach((s) => {
      const svg = s as SVGSVGElement
      if (
        !visible ||
        doc.hidden ||
        svg.dataset.playing === 'false' ||
        (reduce.matches && svg.dataset.playing !== 'true')
      )
        svg.pauseAnimations?.()
      else svg.unpauseAnimations?.()
    })
  }
  function appearance() {
    frame.title = zh() ? '交互内容' : 'Interactive answer'
    if (!root) return
    const html = root.ownerDocument.documentElement
    html.lang = options.locale || 'en'
    html.dataset.theme =
      options.theme && options.theme !== 'auto' ? options.theme : dark.matches ? 'dark' : 'light'
    for (const k of tokens) {
      const v = options.palette?.[k]
      if (v && CSS.supports('color', v)) html.style.setProperty('--' + k, v)
      else html.style.removeProperty('--' + k)
    }
  }
  function paint() {
    if (!root || !view) return
    try {
      if (view.error || !view.tree) throw Error('empty')
      render(element(validateTree(view.tree), dispatch, cloudHost), root)
      if (view.warning) partial()
      else state.hidden = true
      motion()
    } catch (e) {
      if (!view.error) report?.(e instanceof Error ? e.message : 'Could not render view')
      render(null, root)
      status(true)
    }
    fit()
  }
  const visibility = new IntersectionObserver(([v]) => {
    visible = !!v?.isIntersecting
    motion()
  })
  frame.onload = () => {
    if (!active) return
    root = frame.contentDocument?.getElementById('ob-root') ?? undefined
    if (!root) {
      status(true)
      report?.('The host blocked the answer frame')
      return
    }
    observer?.disconnect()
    observer = new ResizeObserver(fit)
    observer.observe(root)
    visibility.observe(frame)
    appearance()
    paint()
  }
  status(false)
  appearance()
  dark.addEventListener('change', appearance)
  reduce.addEventListener('change', motion)
  doc.addEventListener('visibilitychange', motion)
  frame.srcdoc = markup
  container.replaceChildren(wrapper ?? frame, state)
  return {
    update(next: View) {
      if (next.pending) return
      if (next.warning && view?.tree && (!next.tree || view.tree === next.tree)) {
        view = { ...next, tree: view.tree }
        if (root) partial()
        return
      }
      view = next
      paint()
    },
    appearance(o: Appearance) {
      options = o
      appearance()
      fit()
    },
    dispose() {
      active = false
      observer?.disconnect()
      visibility.disconnect()
      dark.removeEventListener('change', appearance)
      reduce.removeEventListener('change', motion)
      doc.removeEventListener('visibilitychange', motion)
      if (root) render(null, root)
      wrapper?.remove()
      frame.remove()
      state.remove()
    },
  }
}

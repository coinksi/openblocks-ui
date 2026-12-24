import {
  createSession,
  parseMessage,
  limits,
  type BlockInput,
  type SessionOptions,
  type Choices,
  type View,
} from '../core/index.js'
import { createFrame, type Appearance, type FrameOptions } from './frame.js'
import { markdown } from './markdown.js'

export { createFrame } from './frame.js'
export type { Appearance, Palette } from './frame.js'
export type Options = FrameOptions &
  Omit<SessionOptions, 'onUpdate'> & {
    onError?: (message: string, id: string) => void
    onWarning?: (message: string, id: string) => void
    onState?: (state: Choices) => void
  }
export type ContentOptions = Options & {
  streaming?: boolean
  messageId?: string
  renderMarkdown?: (target: HTMLElement, text: string, streaming: boolean) => void
}
export function createRenderer(options: Options = {}) {
  const views = new Map<string, View>()
  const frames = new Map<string, ReturnType<typeof createFrame>>()
  let closed = false,
    broken = false
  const session = createSession({
    ...options,
    onUpdate(result) {
      if (closed) return
      if (result.fatal) {
        broken = true
        for (const [id, frame] of frames) frame.update({ id, error: result.fatal })
        options.onError?.(result.fatal, 'message')
        return
      }
      for (const v of result.views) {
        if (v.pending) continue
        const previous = views.get(v.id)
        const visible = v.warning && !v.tree && previous?.tree ? { ...v, tree: previous.tree } : v
        views.set(v.id, visible)
        frames.get(v.id)?.update(visible)
        if (v.warning && previous?.warning !== v.warning) options.onWarning?.(v.warning, v.id)
        if (v.error) options.onError?.(v.error, v.id)
      }
      if (result.choices && options.onState) options.onState(result.choices)
    },
  })
  const hosts = new Map<string, HTMLElement>()
  const unlink = (id: string) => {
    frames.get(id)?.dispose()
    frames.delete(id)
    hosts.delete(id)
  }
  return {
    update(blocks: BlockInput[], resolve: (id: string) => HTMLElement | null | undefined) {
      if (closed) return
      const keys = new Set(blocks.map((b) => b.id))
      for (const id of hosts.keys())
        if (!keys.has(id)) {
          unlink(id)
          views.delete(id)
        }
      const ready: BlockInput[] = []
      for (const [i, b] of blocks.entries()) {
        const host = resolve(b.id)
        if (!host) continue
        if (i >= limits.blocks) {
          host.textContent = options.locale?.startsWith('zh')
            ? '交互区域过多。'
            : 'Too many interactive sections.'
          continue
        }
        if (hosts.get(b.id) !== host) {
          unlink(b.id)
          hosts.set(b.id, host)
          const frame = createFrame(host, session.dispatch, options, (e) => options.onError?.(e, b.id))
          frames.set(b.id, frame)
          const existing = views.get(b.id)
          if (existing) frame.update(existing)
        }
        if (broken || b.error === 'limit')
          frames.get(b.id)?.update({ id: b.id, error: b.error || 'Stopped' })
        ready.push(b)
      }
      session.render(ready)
    },
    appearance(next: Appearance) {
      options = { ...options, ...next }
      for (const frame of frames.values()) frame.appearance(options)
    },
    dispose() {
      closed = true
      views.clear()
      session.dispose()
      for (const id of hosts.keys()) unlink(id)
    },
  }
}

export function mount(target: HTMLElement, config: ContentOptions = {}) {
  target.replaceChildren()
  let renderer = createRenderer(config),
    text = '',
    streaming = !!config.streaming,
    id = config.messageId
  const nodes = new Map<string, HTMLElement>()
  const content = new Map<string, string>()
  const clear = () => {
    renderer.dispose()
    nodes.clear()
    content.clear()
    target.replaceChildren()
  }
  function update(source: string, opts: { streaming?: boolean; messageId?: string } = {}) {
    if (opts.messageId !== undefined && opts.messageId !== id) {
      clear()
      id = opts.messageId
      renderer = createRenderer(config)
    }
    text = source
    streaming = opts.streaming ?? streaming
    const parts = parseMessage(text, streaming)
    const held = new Set<string>(),
      blocks: BlockInput[] = []
    let prose = 0,
      at = 0
    for (const p of parts) {
      const key = p.kind === 'block' ? p.id : 'm' + prose++
      held.add(key)
      let node = nodes.get(key)
      if (!node) {
        node = target.ownerDocument.createElement('div')
        node.dataset.obPart = key
        nodes.set(key, node)
      }
      if (target.children[at] !== node) target.insertBefore(node, target.children[at] ?? null)
      at++
      if (p.kind === 'block') blocks.push(p)
      else if (content.get(key) !== p.text) {
        if (config.renderMarkdown) config.renderMarkdown(node, p.text, streaming)
        else node.innerHTML = markdown(p.text)
        content.set(key, p.text)
      }
    }
    for (const [key, node] of nodes)
      if (!held.has(key)) {
        node.remove()
        nodes.delete(key)
        content.delete(key)
      }
    renderer.update(blocks, (k) => nodes.get(k))
  }
  return {
    update,
    append(chunk: string) {
      update(text + chunk, { streaming: true })
    },
    finish() {
      update(text, { streaming: false })
    },
    appearance(next: Appearance) {
      config = { ...config, ...next }
      renderer.appearance(next)
    },
    dispose: clear,
  }
}

export function defineElement(name = 'openblocks-message') {
  if (customElements.get(name)) return
  customElements.define(
    name,
    class extends HTMLElement {
      static observedAttributes = ['theme', 'streaming', 'lang', 'message-id']
      private app?: ReturnType<typeof mount>
      private value?: string
      private options() {
        return {
          locale: this.lang || 'en',
          theme: (this.getAttribute('theme') || 'auto') as Appearance['theme'],
          streaming: this.hasAttribute('streaming'),
          messageId: this.getAttribute('message-id') || '',
        }
      }
      connectedCallback() {
        this.value ??= this.textContent || ''
        this.replaceChildren()
        this.app = mount(this, this.options())
        this.app.update(this.value)
      }
      attributeChangedCallback() {
        this.app?.appearance(this.options())
        this.app?.update(this.content, this.options())
      }
      disconnectedCallback() {
        this.app?.dispose()
        this.app = undefined
      }
      get content() {
        return this.value ?? ''
      }
      set content(v: string) {
        this.value = v
        this.app?.update(v, this.options())
      }
    },
  )
}

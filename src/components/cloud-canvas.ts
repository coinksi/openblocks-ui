// Only the host can supply a surface. The frame still owns layout, focus and input.
export type CloudHost = { layer: HTMLElement; renderer: 'webgl2' | 'canvas2d' }

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec2 appearance;
layout(location=2) in vec4 displacement;
uniform vec4 rotation;
uniform vec4 view; // aspect, scale, phase, device pixels per logical pixel
uniform vec3 colors[24];
out vec3 tint;
out vec3 sprite;
void main() {
  vec3 p = position + sin(view.z + displacement.w) * displacement.xyz;
  float rz = p.z * rotation.x - p.x * rotation.y;
  float depth = p.y * rotation.w + rz * rotation.z;
  float perspective = 4.0 / max(1.6, 4.0 - depth);
  vec2 xy = vec2((p.x * rotation.x + p.z * rotation.y) / view.x,
                 p.y * rotation.z - rz * rotation.w);
  gl_Position = vec4(xy * view.y * perspective, 0.0, 1.0);
  float r = appearance.y * perspective;
  if (r <= 0.0 || any(greaterThan(abs(gl_Position.xy), vec2(1.0)))) gl_Position.x = 4.0;
  float radius = r < 0.87 ? 0.55 : (r < 1.45 ? 0.95 : 1.6);
  float alpha = r < 0.87 ? 0.48 : (r < 1.45 ? 0.78 : 1.0);
  // Limit overdraw for dim particles while retaining the brightest halos.
  gl_PointSize = ceil((r < 0.87 ? 6.0 : (r < 1.45 ? 10.0 : 14.0)) * view.w);
  sprite = vec3(radius, alpha, gl_PointSize / view.w);
  tint = colors[int(floor(appearance.x * 23.0 + 0.5))];
}`
const fragment = `#version 300 es
precision highp float;
in vec3 tint;
in vec3 sprite;
out vec4 pixel;
void main() {
  vec2 offset = (gl_PointCoord - 0.5) * sprite.z;
  float d2 = dot(offset, offset);
  float core = clamp(sprite.x + 0.5 - sqrt(d2), 0.0, 1.0);
  float glow = 0.046 * sprite.x * sprite.x * exp(-d2 / 22.0);
  pixel = vec4(tint, min(1.0, (core + glow) * sprite.y));
}`

function webglCloud(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false })
  if (!gl) return
  const program = gl.createProgram()
  if (!program) return
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) {
      gl.deleteProgram(program)
      return
    }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return
  }
  const buffer = gl.createBuffer()
  if (!buffer) {
    gl.deleteProgram(program)
    return
  }
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (const [index, size, offset] of [
    [0, 3, 0],
    [1, 2, 3],
    [2, 4, 5],
  ] as const) {
    gl.enableVertexAttribArray(index)
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, 36, offset * 4)
  }
  gl.enable(gl.BLEND)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const rotation = gl.getUniformLocation(program, 'rotation')
  const view = gl.getUniformLocation(program, 'view')
  const colors = gl.getUniformLocation(program, 'colors[0]')
  return {
    palette(rgb: number[][]) {
      gl.uniform3fv(
        colors,
        rgb.flat().map((x) => x / 255),
      )
    },
    upload(data: Float32Array) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    },
    draw(
      count: number,
      c: number,
      s: number,
      ct: number,
      st: number,
      aspect: number,
      scale: number,
      phase: number,
    ) {
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform4f(rotation, c, s, ct, st)
      gl.uniform4f(view, aspect, scale, phase, canvas.height / 500)
      gl.drawArrays(gl.POINTS, 0, count)
    },
    dispose() {
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    },
  }
}

// Cache the 72 soft dots once per palette. Canvas and SVG share projection and bins.
function canvasCloud(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  const atlas = canvas.ownerDocument.createElement('canvas')
  atlas.width = 24 * 14
  atlas.height = 3 * 14
  const brush = atlas.getContext('2d')
  if (!ctx || !brush) return
  return {
    palette(rgb: number[][]) {
      const image = brush.createImageData(atlas.width, atlas.height)
      for (let y = 0; y < atlas.height; y++) {
        const bin = Math.floor(y / 14)
        const radius = [0.55, 0.95, 1.6][bin]!
        const alpha = [0.48, 0.78, 1][bin]!
        for (let x = 0; x < atlas.width; x++) {
          const d2 = ((x % 14) - 6.5) ** 2 + ((y % 14) - 6.5) ** 2
          const core = Math.max(0, Math.min(1, radius + 0.5 - Math.sqrt(d2)))
          const glow = 0.046 * radius * radius * Math.exp(-d2 / 22)
          const offset = (y * atlas.width + x) * 4
          image.data.set(rgb[Math.floor(x / 14)]!, offset)
          image.data[offset + 3] = 255 * (core + glow) * alpha
        }
      }
      brush.putImageData(image, 0, 0)
    },
    clear(width: number) {
      ctx.setTransform(canvas.width / width, 0, 0, canvas.height / 500, 0, 0)
      ctx.clearRect(0, 0, width, 500)
    },
    dot(u: number, v: number, bin: number, color: number) {
      ctx.drawImage(atlas, color * 14, bin * 14, 14, 14, Math.round(u) - 7, Math.round(v) - 7, 14, 14)
    },
  }
}

export function createSurface(host: CloudHost, slot: SVGSVGElement, redraw: () => void) {
  const doc = host.layer.ownerDocument
  const box = doc.createElement('div')
  box.style.cssText = 'position:absolute;overflow:hidden;border-radius:14px;pointer-events:none'
  const canvas = doc.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  box.attachShadow({ mode: 'closed' }).append(canvas)
  const surface = {
    gpu: host.renderer === 'webgl2' ? webglCloud(canvas) : undefined,
    dots: host.renderer === 'canvas2d' ? canvasCloud(canvas) : undefined,
    dispose() {
      observer.disconnect()
      events.abort()
      surface.gpu?.dispose()
      box.remove()
    },
    setPalette(rgb: number[][], background: string) {
      canvas.style.backgroundColor = background
      surface.gpu?.palette(rgb)
      surface.dots?.palette(rgb)
    },
  }
  if (!surface.gpu && !surface.dots) return
  host.layer.append(box)
  const place = () => {
    const rect = slot.getBoundingClientRect()
    box.style.left = rect.left + 'px'
    box.style.top = rect.top + 'px'
    box.style.width = rect.width + 'px'
    box.style.height = rect.height + 'px'
    const scale = Math.min(
      doc.defaultView?.devicePixelRatio || 1,
      2,
      1000 / rect.height,
      3000 / rect.width,
    )
    const width = Math.max(1, Math.round(rect.width * scale))
    const height = Math.max(1, Math.round(rect.height * scale))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      redraw()
    }
  }
  const observer = new ResizeObserver(place)
  observer.observe(slot)
  observer.observe(host.layer)
  const events = new AbortController()
  const { signal } = events
  slot.ownerDocument.addEventListener('scroll', place, { signal, capture: true })
  const lost = (event: Event) => {
    event.preventDefault()
    box.hidden = true
    surface.gpu = undefined
    surface.dots = undefined
    redraw()
  }
  canvas.addEventListener('webglcontextlost', lost, { signal })
  canvas.addEventListener('contextlost', lost, { signal })
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      surface.gpu = webglCloud(canvas)
      box.hidden = !surface.gpu
      redraw()
    },
    { signal },
  )
  canvas.addEventListener(
    'contextrestored',
    () => {
      surface.dots = canvasCloud(canvas)
      box.hidden = !surface.dots
      redraw()
    },
    { signal },
  )
  return surface
}

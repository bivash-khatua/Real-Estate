import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Data3DTexture, DataTexture, HalfFloatType, DataUtils, LinearFilter, Mesh, NoColorSpace,
  OrthographicCamera, PlaneGeometry, Points, RedFormat, RepeatWrapping, RGBAFormat, Scene, ShaderMaterial, TextureLoader, Vector2, Vector4,
  WebGLRenderTarget, WebGLRenderer,
} from 'three'
import { COUNT, Frames, nearest4k, Stills4k } from './frames.js'
import { cloudShader, filmShader, finishShader, vertexShader } from './shaders.js'
import { grade, WARP_H, WARP_STEP, WARP_W, warps } from './warp.js'

const span = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)))
const ease = (x) => x * x * (3 - 2 * x)

// Where each part of the film sits in the scroll (0 to 1).
const CUT = 0.075 // the sky photo becomes the skyline clip here, hidden inside the clouds
const CLOUD_OUT = 0.15
const DUSK = 0.38 // skyline flight has reached the house
const DAY = 0.45 // dusk has become the main property photo
const LEAVE = 0.53 // camera starts to move out of the photo
const STEP_OFF = 0.575 // the interior clip starts to run, before that move has finished
const WALK = 0.62 // only the interior clip from here on
const STRIDE = 0.635 // full walking pace
const ARRIVE = 0.89 // slowing down in the hall
const HALL = 0.93
const DUSK_KEY = `descent/${COUNT - 1}`
const MAX_PIXELS = 3840 * 2160

// Walk position (0 to 1): gathers pace from standing, keeps it, then comes to rest.
function stroll(p) {
  const pace = 1 / ((STRIDE - STEP_OFF) / 2 + (ARRIVE - STRIDE) + (HALL - ARRIVE) / 2)
  const up = Math.max(0, Math.min(p, STRIDE) - STEP_OFF)
  const down = Math.max(0, Math.min(p, HALL) - ARRIVE)
  const even = Math.max(0, Math.min(p, ARRIVE) - STRIDE)
  return Math.min(1, pace * (up ** 2 / (2 * (STRIDE - STEP_OFF)) + even + down - down ** 2 / (2 * (HALL - ARRIVE))))
}

function warpTexture() {
  // Half floats: unlike full floats, every WebGL2 device can filter them.
  const d = new Uint16Array(WARP_W * WARP_H * 4)
  const t = new DataTexture(d, WARP_W, WARP_H, RGBAFormat, HalfFloatType)
  t.minFilter = t.magFilter = LinearFilter
  let at = -1
  // Sets the match between photo and clip for one walk frame.
  const set = (k) => {
    k = Math.min(warps.length - 1, k / WARP_STEP)
    if (k === at) return
    at = k
    const i = Math.min(warps.length - 2, Math.floor(k))
    for (let n = 0; n < WARP_W * WARP_H * 2; n++)
      d[(n >> 1) * 4 + (n & 1)] = DataUtils.toHalfFloat((warps[i][n] + (warps[i + 1][n] - warps[i][n]) * (k - i)) / 1e4)
    t.needsUpdate = true
  }
  set(0)
  return [t, set]
}

export function createScene(canvas, onFirstFrame) {
  const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' })
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: false, generateMipmaps: false })
  const scene = new Scene()
  const [warp, setWarp] = warpTexture()
  const u = {
    a: { value: null }, b: { value: null }, photo: { value: null }, warp: { value: warp },
    move: { value: 0 }, dissolve: { value: 0 }, warm: { value: 0 }, grade: { value: grade.map((g) => new Vector4(...g)) },
    mode: { value: 0 }, blend: { value: 0 }, push: { value: 1 }, clouds: { value: 0 }, sky: { value: null },
    heaven: { value: null }, title: { value: null }, titleAt: { value: new Vector2(0.5, 0.4) },
    dive: { value: 0 }, ink: { value: 0 }, time: { value: 0 },
    aspect: { value: 1 }, outH: { value: 1 }, tall: { value: 0 }, drift: { value: new Vector2() },
  }
  const plane = new PlaneGeometry(2, 2)
  const full = (uniforms, fragmentShader) => {
    const m = new Mesh(plane, new ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false }))
    m.frustumCulled = false
    return m
  }
  scene.add(full(u, filmShader))
  const finish = new Scene()
  const fu = { pic: { value: target.texture }, radius: { value: 1 } }
  finish.add(full(fu, finishShader))

  let skyReady = false
  let titleReady = false
  // Clouds render at a lower resolution in their own pass, only while in view.
  const skyTarget = new WebGLRenderTarget(1, 1, { depthBuffer: false, generateMipmaps: false })
  u.sky.value = skyTarget.texture
  const cu = {
    shape: { value: null }, fly: { value: 0 }, veil: { value: 0 }, thick: { value: 0 }, low: { value: 0 }, fade: { value: 0 }, time: u.time,
    aspect: u.aspect, drift: u.drift,
  }
  const sky = new Scene()
  sky.add(full(cu, cloudShader))
  fetch(`${import.meta.env.BASE_URL}img/clouds.bin`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
    .then((buf) => {
      const t = new Data3DTexture(new Uint8Array(buf), 64, 64, 64)
      t.format = RedFormat
      t.minFilter = t.magFilter = LinearFilter
      t.wrapS = t.wrapT = t.wrapR = RepeatWrapping
      t.needsUpdate = true
      cu.shape.value = t
    })
    .catch(() => {}) // plain haze still hides the cut
    .finally(() => {
      skyReady = true
      mark()
    })

  // Dust in the hall's sunlight. Scrolling carries the visitor through it.
  const seeds = new Float32Array(90 * 3).map(() => Math.random())
  const geo = new BufferGeometry().setAttribute('position', new BufferAttribute(seeds, 3))
  const du = { time: { value: 0 }, go: { value: 0 }, alpha: { value: 0 }, px: { value: 1 } }
  const dust = new Points(geo, new ShaderMaterial({
    uniforms: du, transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `uniform float time,go,px; varying float v;
      void main(){ float z=fract(position.z-go-time*.008); vec2 p=(position.xy-.5)*2.4;
        p+=vec2(sin(time*.2+position.z*40.),cos(time*.17+position.x*40.))*.05;
        gl_Position=vec4(p/(.35+z),0.,1.); gl_PointSize=px*(1.5+3.5*(1.-z));
        v=smoothstep(0.,.25,z)*smoothstep(1.,.7,z); }`,
    fragmentShader: `uniform float alpha; varying float v;
      void main(){ float d=smoothstep(.5,0.,length(gl_PointCoord-.5)); gl_FragColor=vec4(vec3(1.,.86,.66)*d*v*alpha,1.); }`,
  }))
  dust.frustumCulled = false
  dust.visible = false
  scene.add(dust)

  let dirty = true
  let shown = false
  let on = false
  let progress = 0
  let frame = 0 // exact position in the current clip
  let settle = 0 // eases to a whole frame at rest, so a still picture is never a blend of two
  let movedAt = 0
  let loading = false
  const mark = () => { dirty = true }
  // A freed picture must never reach the GPU again.
  const forget = (t) => {
    if (u.a.value === t) u.a.value = null
    if (u.b.value === t) u.b.value = null
  }
  const pointer = new Vector2()
  let films
  let stills
  let use4k = false // only on screens with enough pixels to show it
  let detail = 0 // fade from the 1080p frame to its 4K version

  function makeFilms(tall) {
    if (films) for (const f of Object.values(films)) f.release()
    const size = tall ? 'tall' : 'wide'
    stills?.want([])
    stills = new Stills4k(size, mark, forget)
    films = { descent: new Frames('descent', size, mark, forget), walk: new Frames('walk', size, mark, forget) }
    u.tall.value = tall ? 1 : 0
    u.a.value = u.b.value = null
    if (loading) load()
  }

  async function load() {
    loading = true
    const set = films
    const first = progress > LEAVE ? 'walk' : 'descent'
    await set[first].load()
    await set[first === 'walk' ? 'descent' : 'walk'].load()
  }

  const loadPhoto = (slot, name, fallback) =>
    new TextureLoader().load(`${import.meta.env.BASE_URL}img/${name}.webp`, (t) => {
      t.flipY = false
      t.generateMipmaps = false
      t.minFilter = LinearFilter
      t.colorSpace = NoColorSpace
      slot.value = t
      mark()
    }, undefined, () => fallback && loadPhoto(slot, fallback))
  const large = Math.max(innerWidth, innerHeight) * devicePixelRatio > 2000
  loadPhoto(u.heaven, large ? 'sky-4k' : 'sky', large && 'sky')
  loadPhoto(u.photo, large ? 'main-property-4k' : 'main-property', large && 'main-property')

  // The page's own heading, redrawn at the same place as a texture so that
  // clouds can pass in front of it. The real heading stays for screen readers.
  const heading = document.querySelector('.hero h1')
  function drawTitle() {
    const k = Math.min(devicePixelRatio, 2, 3840 / cssW)
    const page = document.createElement('canvas')
    page.width = Math.round(cssW * k)
    page.height = Math.round(cssH * k)
    const g = page.getContext('2d')
    const css = getComputedStyle(heading)
    g.scale(k, k)
    g.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`
    g.fillStyle = '#000'
    g.fillRect(0, 0, cssW, cssH)
    const box = heading.offsetParent
    let top = Infinity
    let bottom = 0
    for (const word of heading.children) {
      const f = g.measureText(word.textContent)
      const x = box.offsetLeft + word.offsetLeft
      const y = box.offsetTop + word.offsetTop
      const base = y + (word.offsetHeight - f.fontBoundingBoxAscent - f.fontBoundingBoxDescent) / 2 + f.fontBoundingBoxAscent
      // Red: a wide soft shadow. Green: the letters themselves.
      g.globalCompositeOperation = 'lighter'
      g.fillStyle = g.shadowColor = '#f00'
      g.shadowBlur = parseFloat(css.fontSize) * 0.22 * k
      g.fillText(word.textContent, x, base)
      g.shadowColor = 'transparent'
      g.fillStyle = '#0f0'
      g.fillText(word.textContent, x, base)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + word.offsetHeight)
    }
    u.title.value?.dispose()
    const t = new CanvasTexture(page)
    t.flipY = false
    t.generateMipmaps = false
    t.minFilter = LinearFilter
    t.colorSpace = NoColorSpace
    u.title.value = t
    u.titleAt.value.set(0.5, (top + bottom) / 2 / cssH)
    mark()
  }
  document.fonts.load('500 100px "Jost Variable"').catch(() => {}).then(() => {
    drawTitle()
    titleReady = true
  })

  // Resolution: the screen's own, up to 4K. If a device cannot keep up while
  // scrolling it drops for the movement only and returns to full when it stops.
  let cssW = 1
  let cssH = 1
  let moveScale = matchMedia('(pointer: coarse)').matches ? 0.7 : 1
  let scale = 0
  function setScale(s) {
    if (s === scale) return
    scale = s
    const dpr = Math.min(devicePixelRatio, Math.sqrt(MAX_PIXELS / (cssW * cssH))) * s
    renderer.setPixelRatio(dpr)
    renderer.setSize(cssW, cssH, false)
    target.setSize(canvas.width, canvas.height)
    const skyH = Math.min(540, Math.round(canvas.height / 2))
    skyTarget.setSize(Math.round((skyH * cssW) / cssH), skyH)
    du.px.value = dpr
    u.outH.value = canvas.height
    // Sharpen at the size of the source's detail, not of the screen's pixels.
    fu.radius.value = Math.max(1, Math.round(canvas.height / 1440))
    mark()
  }

  function resize() {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    cssW = w
    cssH = h
    u.aspect.value = w / h
    scale = 0
    setScale(1)
    use4k = canvas.height > 1200 && !navigator.connection?.saveData
    const tall = w / h <= 0.64
    if (!films || tall !== u.tall.value > 0.5) makeFilms(tall)
    if (titleReady) drawTitle()
    if (on) update(progress)
  }
  resize()
  addEventListener('resize', resize)

  if (matchMedia('(hover:hover) and (pointer:fine)').matches)
    addEventListener('pointermove', (e) => pointer.set(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5), { passive: true })

  function update(p) {
    if (p !== progress) movedAt = performance.now()
    on = true
    progress = p
    const { descent, walk } = films
    const last = COUNT - 1

    frame = (p < LEAVE ? span(p, CUT, DUSK) : stroll(p)) * last
    // Both clips stay ready around the hand-over; otherwise only one is in memory.
    if (p < LEAVE) descent.seek(frame)
    else descent.release()
    if (p > DUSK) walk.seek(p < LEAVE ? 0 : frame)
    else walk.release()

    u.mode.value = p < CUT ? 0 : p <= DUSK || p >= WALK ? 1 : p < DAY ? 2 : 3
    u.move.value = ease(span(p, LEAVE, WALK))
    // The photo's light stays with the visitor up the drive and fades before the doors open.
    u.warm.value = p < LEAVE ? 0 : 1 - ease(span(p, 0.63, 0.72))
    u.push.value = 1 - 0.07 * ease(span(p, HALL - 0.02, 1))
    // The page opens on the sky photo with a few wisps low in the frame; they close in towards the cut and
    // part again over the skyline.
    u.dive.value = span(p, 0, CUT) ** 1.25
    u.ink.value = 1 - span(p, 0.045, 0.062)
    cu.low.value = 1 - ease(span(p, 0.01, 0.06))
    cu.fly.value = p < CUT ? 0.12 + 0.34 * (p / CUT) : 0.46 + 0.54 * span(p, CUT, CLOUD_OUT)
    cu.thick.value = p < CUT ? 0.2 + 0.74 * ease(span(p, 0, CUT - 0.008)) : 0.94 - 0.64 * ease(span(p, CUT + 0.01, CLOUD_OUT - 0.02))
    cu.fade.value = 1 - span(p, CLOUD_OUT - 0.02, CLOUD_OUT)
    cu.veil.value = ease(span(p, CUT - 0.02, CUT - 0.003)) * (1 - ease(span(p, CUT + 0.003, CUT + 0.02)))
    u.clouds.value = cu.fade.value
    du.alpha.value = span(p, 0.8, 0.88) * 0.55
    du.go.value = p * 2.4
    dust.visible = du.alpha.value > 0
    mark()
  }

  let restKey = ''

  // Picks the textures for this moment. False when nothing is loaded yet.
  function pick() {
    const mode = u.mode.value
    if (mode === 0) return skyReady && titleReady && !!u.heaven.value
    if (mode === 2) {
      const hi = stills.tex.get(DUSK_KEY)
      const cur = hi ? [hi, hi, 0] : films.descent.at(COUNT - 1)
      if (cur) u.a.value = cur[0]
      u.blend.value = u.photo.value ? span(progress, DUSK, DAY) : 0
      if (cur && !u.photo.value) [u.mode.value, u.b.value] = [1, cur[0]]
      return !!cur
    }
    if (mode === 3) {
      const cur = progress > LEAVE ? films.walk.at(Math.max(0, frame + settle)) : null
      if (cur) [u.a.value, u.b.value, u.blend.value] = cur
      setWarp(cur ? cur[3] : 0)
      u.dissolve.value = cur ? ease(span(progress, 0.555, 0.612)) : 0
      return !!u.photo.value
    }
    const f = Math.min(COUNT - 1, Math.max(0, frame + settle))
    const cur = films[progress < WALK ? 'descent' : 'walk'].at(f)
    const hi = restKey && stills.tex.get(restKey)
    if (hi && detail > 0) {
      u.a.value = detail < 1 && cur ? cur[0] : hi
      u.b.value = hi
      u.blend.value = detail < 1 ? ease(detail) : 0
      return true
    }
    if (cur) [u.a.value, u.b.value, u.blend.value] = cur
    return !!cur
  }

  let prev = 0
  let slow = 0
  // Called every tick; draws only when something on screen changed.
  function tick(time) {
    const now = performance.now()
    const dt = now - prev
    prev = now
    if (!on || document.hidden) return

    const moving = now - movedAt < 140
    if (moving) {
      slow = Math.max(0, slow + (dt > 24 && dt < 250 ? 1 : -0.25))
      if (slow > 8 && moveScale > 0.4) {
        moveScale *= 0.75
        slow = 0
      }
    }
    setScale(moving ? moveScale : 1)

    const rest = use4k ? nearest4k(frame) : Math.round(frame)
    const goal = moving ? 0 : rest - frame
    if (Math.abs(goal - settle) > 0.002) {
      settle += (goal - settle) * 0.14
      dirty = true
    } else settle = goal

    if (use4k) {
      // The last dusk frame is held in 4K: it meets the main photo.
      const keys = []
      if (progress > DUSK - 0.04 && progress < DAY) keys.push(DUSK_KEY)
      restKey = !moving && settle === goal && u.mode.value === 1 ? `${progress < WALK ? 'descent' : 'walk'}/${rest}` : ''
      if (restKey && !keys.includes(restKey)) keys.push(restKey)
      stills.want(keys)
      const ready = restKey && stills.tex.has(restKey)
      if (!ready) {
        if (detail) dirty = true
        detail = 0
      } else if (detail < 1) {
        detail = Math.min(1, detail + dt / 260)
        dirty = true
      }
    }

    const d = u.drift.value
    if (d.distanceToSquared(pointer) > 1e-6) {
      d.lerp(pointer, 0.06)
      dirty = true
    }
    if (dust.visible) {
      du.time.value = time
      dirty = true
    }
    if (u.clouds.value > 0) {
      cu.time.value = time // clouds keep drifting while the visitor is still
      dirty = true
    }
    if (!dirty || !pick()) return // keep the last picture until there is a new one
    dirty = false
    if (u.clouds.value > 0) {
      renderer.setRenderTarget(skyTarget)
      renderer.render(sky, camera)
    }
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.render(finish, camera)
    if (!shown) {
      shown = true
      onFirstFrame()
    }
  }

  function pause() {
    on = false
    films.descent.release()
    films.walk.release()
    stills.want([])
    restKey = ''
    detail = 0
    u.a.value = u.b.value = null
  }

  return { update, tick, load, pause }
}

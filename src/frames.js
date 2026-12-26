import { LinearFilter, NoColorSpace, Texture } from 'three'

export const COUNT = 96
const AHEAD = 5 // decoded frames kept either side of the current one

function toTexture(bmp) {
  const t = new Texture(bmp)
  t.flipY = false
  t.generateMipmaps = false
  t.minFilter = t.magFilter = LinearFilter
  t.colorSpace = NoColorSpace
  t.needsUpdate = true
  return t
}
const file = (i) => `${String(i).padStart(3, '0')}.webp`

// The 4K version of single frames, fetched only where the visitor stops.
// Every second frame exists in 4K, plus the last one.
export const nearest4k = (f) => (f > COUNT - 1.5 ? COUNT - 1 : Math.min(COUNT - 2, Math.round(f / 2) * 2))

export class Stills4k {
  constructor(size, onReady, onDrop) {
    Object.assign(this, { size, onReady, onDrop, tex: new Map(), wanted: new Set(), pending: new Set(), failed: new Set() })
  }

  // keys look like "walk/094". Everything not listed is freed.
  want(keys) {
    this.wanted = new Set(keys)
    for (const [k, t] of this.tex) if (!this.wanted.has(k)) {
      this.tex.delete(k)
      this.onDrop(t)
      t.dispose()
      t.image.close()
    }
    for (const k of this.wanted) if (!this.tex.has(k) && !this.pending.has(k) && !this.failed.has(k)) this.fetch(k)
  }

  async fetch(k) {
    this.pending.add(k)
    try {
      const [clip, i] = k.split('/')
      const r = await fetch(`${import.meta.env.BASE_URL}frames/${clip}/${this.size}4k/${file(+i)}`)
      if (!r.ok) throw new Error(r.status)
      const blob = await r.blob()
      if (!this.wanted.has(k)) return
      const bmp = await createImageBitmap(blob)
      if (!this.wanted.has(k)) return bmp.close()
      this.tex.set(k, toTexture(bmp))
      this.onReady()
    } catch {
      this.failed.add(k) // do not ask again; the 1080p frame stays on screen
    } finally {
      this.pending.delete(k)
    }
  }
}

// Streams one frame sequence. Compressed files stay in memory (a few MB);
// only a small window around the scroll position is decoded and on the GPU.
export class Frames {
  constructor(name, size, onReady, onDrop) {
    this.base = `${import.meta.env.BASE_URL}frames/${name}/${size}/`
    this.blobs = new Array(COUNT)
    this.tex = new Map()
    this.pending = new Set()
    this.onReady = onReady
    this.onDrop = onDrop
    this.want = 0
    this.live = false
  }

  // Every 8th frame first, then 4th, 2nd, all: scrubbing works almost at once
  // and sharpens as the rest arrives.
  load() {
    return (this.loading ??= (async () => {
      const order = []
      const steps = navigator.connection?.saveData ? [8, 4] : [8, 4, 2, 1]
      for (const s of steps) for (let i = 0; i < COUNT; i += s) if (!order.includes(i)) order.push(i)
      if (!order.includes(COUNT - 1)) order.splice(1, 0, COUNT - 1)
      const worker = async () => {
        for (let i; (i = order.shift()) !== undefined; ) {
          try {
            const r = await fetch(this.base + file(i))
            if (!r.ok) continue
            this.blobs[i] = await r.blob()
            if (this.live && (Math.abs(i - this.want) <= 8 || !this.tex.size)) this.seek(this.want)
          } catch {} // a missing frame falls back to its nearest neighbour
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker))
    })())
  }

  nearestBlob(i) {
    for (let d = 0; d < COUNT; d++) {
      if (this.blobs[i - d]) return i - d
      if (this.blobs[i + d]) return i + d
    }
    return -1
  }

  seek(f) {
    this.want = f
    this.live = true
    const c = Math.round(f)
    const keep = new Set([this.nearestBlob(c)])
    for (let d = 0; d <= AHEAD; d++) for (const i of [c + d, c - d]) if (this.blobs[i]) keep.add(i)
    for (const i of keep) if (i >= 0) this.decode(i)
    // Drop far frames, but never the only thing left to show.
    const shown = this.nearestTex(c)
    for (const [i, t] of this.tex) if (!keep.has(i) && i !== shown) this.drop(i, t)
  }

  async decode(i) {
    if (this.tex.has(i) || this.pending.has(i)) return
    this.pending.add(i)
    try {
      const bmp = await createImageBitmap(this.blobs[i])
      if (!this.live || Math.abs(i - this.want) > AHEAD + 1 && this.nearestBlob(Math.round(this.want)) !== i) {
        bmp.close()
        return
      }
      const t = toTexture(bmp)
      this.tex.set(i, t)
      this.onReady()
    } catch {
      this.blobs[i] = undefined
    } finally {
      this.pending.delete(i)
    }
  }

  drop(i, t) {
    this.tex.delete(i)
    this.onDrop(t)
    t.dispose()
    t.image.close()
  }

  nearestTex(c) {
    let best = -1
    for (const i of this.tex.keys()) if (best < 0 || Math.abs(i - c) < Math.abs(best - c)) best = i
    return best
  }

  // Two textures, how far to blend between them, and the frame that really is.
  at(f) {
    const lo = Math.floor(f + 0.001)
    const mix = Math.max(0, f - lo)
    const a = this.tex.get(lo)
    if (a && mix < 0.002) return [a, a, 0, lo]
    const b = this.tex.get(lo + 1)
    if (a && b) return [a, b, mix, f]
    const i = this.nearestTex(Math.round(f))
    const n = this.tex.get(i)
    return n ? [n, n, 0, i] : null
  }

  release() {
    this.live = false
    for (const [i, t] of this.tex) this.drop(i, t)
  }
}

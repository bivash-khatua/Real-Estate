// Bakes the tileable 3D noise that shapes the clouds (public/img/clouds.bin).
// 64 x 64 x 64, one byte per cell. Run: npm run noise
import { writeFileSync } from 'node:fs'
const N = 64
let seed = 7
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
const wrap = (i, n) => ((i % n) + n) % n
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10)

function perlin(freq) {
  const g = Array.from({ length: freq ** 3 }, () => {
    const z = rnd() * 2 - 1, a = rnd() * 6.2832, r = Math.sqrt(1 - z * z)
    return [r * Math.cos(a), r * Math.sin(a), z]
  })
  return (x, y, z) => {
    x *= freq; y *= freq; z *= freq
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
    let s = 0
    for (let c = 0; c < 8; c++) {
      const a = c & 1, b = (c >> 1) & 1, d = c >> 2
      const v = g[(wrap(Z + d, freq) * freq + wrap(Y + b, freq)) * freq + wrap(X + a, freq)]
      const u = x - X - a, w = y - Y - b, q = z - Z - d
      s += (v[0] * u + v[1] * w + v[2] * q) * fade(1 - Math.abs(u)) * fade(1 - Math.abs(w)) * fade(1 - Math.abs(q))
    }
    return s
  }
}
function worley(freq) { // rounded billows: 1 at a cell's centre, 0 far away
  const p = Array.from({ length: freq ** 3 }, () => [rnd(), rnd(), rnd()])
  return (x, y, z) => {
    x *= freq; y *= freq; z *= freq
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
    let m = 9
    for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const c = p[(wrap(Z + k, freq) * freq + wrap(Y + j, freq)) * freq + wrap(X + i, freq)]
      m = Math.min(m, (X + i + c[0] - x) ** 2 + (Y + j + c[1] - y) ** 2 + (Z + k + c[2] - z) ** 2)
    }
    return 1 - Math.min(1, Math.sqrt(m))
  }
}
const P = [[perlin(4), 0.6], [perlin(8), 0.3], [perlin(16), 0.15]]
const W = [[worley(4), 0.55], [worley(8), 0.3], [worley(16), 0.15]]
const sum = (l, x, y, z) => l.reduce((s, [f, k]) => s + f(x, y, z) * k, 0)
const v = new Float32Array(N ** 3)
for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
  const a = (x + 0.5) / N, b = (y + 0.5) / N, c = (z + 0.5) / N
  v[i] = sum(W, a, b, c) * 0.75 + (sum(P, a, b, c) + 0.5) * 0.45
}
// Spread evenly over 0..1 so "coverage" in the shader means a share of the sky.
const order = Array.from(v.keys()).sort((a, b) => v[a] - v[b])
const out = Buffer.alloc(N ** 3)
order.forEach((k, r) => { out[k] = Math.round((r / (N ** 3 - 1)) * 255) })
writeFileSync('public/img/clouds.bin', out)

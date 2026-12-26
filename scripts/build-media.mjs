// Turns the source files in ASSETS/ into web-ready media in public/.
//
//   npm run media
//
// Needs ffmpeg (on PATH, or FFMPEG=/path/to/ffmpeg) and, the first time,
// Real-ESRGAN (REALESRGAN=/path/to/realesrgan-ncnn-vulkan) to rebuild the 720p
// footage in 4K. That step is slow (about 14 s a frame on an RTX 3050), so its
// results are kept in .media-cache and reused.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'

const FFMPEG = process.env.FFMPEG || 'ffmpeg'
const REALESRGAN = process.env.REALESRGAN || 'realesrgan-ncnn-vulkan'
const CACHE = process.env.MEDIA_CACHE || '.media-cache'
const COUNT = 96
const WORKERS = 5

const exec = (cmd, args) =>
  new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] })
    p.on('error', fail)
    p.on('exit', (c) => (c ? fail(new Error(`${cmd} exited ${c}`)) : ok()))
  })
const ff = (...args) => exec(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args])
const webp = (q) => ['-c:v', 'libwebp', '-quality', String(q), '-compression_level', '4']
const count = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.png')).length : 0)

const clips = {
  walk: { src: 'ASSETS/interior to hall.mp4', filter: 'null' },
  // The source clip flies house -> sky, so it is reversed to arrive at the house.
  descent: { src: 'ASSETS/sky to property.mp4', filter: 'reverse' },
}

// 1. AI upscale, one job at a time because they share the GPU
if (!existsSync(`${CACHE}/photo.png`)) {
  mkdirSync(CACHE, { recursive: true })
  await exec(REALESRGAN, ['-i', 'ASSETS/main property.jpg', '-o', `${CACHE}/photo.png`, '-n', 'realesrgan-x4plus'])
}
if (!existsSync(`${CACHE}/sky.png`)) await exec(REALESRGAN, ['-i', 'ASSETS/sky.jpg', '-o', `${CACHE}/sky.png`, '-n', 'realesrgan-x4plus'])
for (const [name, c] of Object.entries(clips)) {
  const out = `${CACHE}/${name}`
  if (count(out) >= COUNT) continue
  mkdirSync(`${CACHE}/${name}-src`, { recursive: true })
  mkdirSync(out, { recursive: true })
  await ff('-i', c.src, '-an', '-vf', c.filter, '-start_number', '0', `${CACHE}/${name}-src/%03d.png`)
  await exec(REALESRGAN, ['-i', `${CACHE}/${name}-src`, '-o', out, '-n', 'realesrgan-x4plus', '-f', 'png'])
}

// 2. Web sizes. "wide" is 16:9, "tall" the centre slice for portrait phones.
const TALL = 'crop=iw*0.375:ih'
const sizes = {
  wide: { vf: 'scale=1920:1080:flags=area', q: 72 },
  tall: { vf: `${TALL},scale=640:960:flags=area`, q: 80 },
  wide4k: { vf: 'scale=3840:2160:flags=area', q: 84, sparse: true },
  tall4k: { vf: `${TALL},scale=1440:2160:flags=area`, q: 82, sparse: true },
}
const jobs = []
for (const name of Object.keys(clips)) {
  for (const size of Object.keys(sizes)) mkdirSync(`public/frames/${name}/${size}`, { recursive: true })
  for (let i = 0; i < COUNT; i++) {
    const id = String(i).padStart(3, '0')
    // 4K stills: every second frame and the last (see nearest4k in src/frames.js)
    const use = Object.entries(sizes).filter(([, z]) => !z.sparse || i % 2 === 0 || i === COUNT - 1)
    // Each large PNG is decoded once and written at every size.
    jobs.push(() => ff('-i', `${CACHE}/${name}/${id}.png`,
      ...use.flatMap(([size, z]) => ['-map', '0:v', '-frames:v', '1', '-vf', z.vf, ...webp(z.q), `public/frames/${name}/${size}/${id}.webp`])))
  }
}

mkdirSync('public/img', { recursive: true })
const still = (src, vf, out, q = 84) => jobs.push(() => ff('-i', `${CACHE}/${src}.png`, '-frames:v', '1', '-vf', vf, ...webp(q), `public/img/${out}.webp`))
still('photo', 'null', 'main-property-4k', 82)
still('photo', 'scale=1600:-2:flags=area', 'main-property', 82)
still('sky', 'null', 'sky-4k', 84)
still('sky', 'scale=1920:-1:flags=area', 'sky', 82)
still('descent/095', 'scale=1920:1080:flags=area', 'dusk')
still('walk/095', 'scale=1920:1080:flags=area', 'hall')
// Crops in the 5120x2880 upscaled frame
still('walk/036', 'crop=2880:2400:1120:0,scale=1440:1200:flags=area', 'entry')
still('walk/095', 'crop=2400:2880:80:0,scale=1200:1440:flags=area', 'stair')
still('walk/095', 'crop=1760:2200:3360:0,scale=880:1100:flags=area', 'gallery-wall')

await Promise.all(Array.from({ length: WORKERS }, async () => { for (let j; (j = jobs.shift()); ) await j() }))

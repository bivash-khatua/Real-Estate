import '@fontsource-variable/jost/index.css'
import 'lenis/dist/lenis.css'
import './style.css'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import { initForms } from './forms.js'

initForms()
gsap.registerPlugin(ScrollTrigger)

const root = document.documentElement
const nav = document.getElementById('nav')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const hasGL = () => {
  try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false }
}

// The header turns white over the page's solid sections.
const navTriggers = () => gsap.utils.toArray('.content').forEach((el) =>
  ScrollTrigger.create({ trigger: el, start: 'top 40px', end: 'bottom 40px', toggleClass: { targets: nav, className: 'solid' } }))

// Without motion or WebGL the page stays a normal document with still images.
if (reduced || !hasGL()) {
  root.classList.add('static')
  navTriggers()
}
else start()

function start() {
  root.classList.add('motion')

  const lenis = new Lenis({ lerp: 0.09, anchors: true })
  lenis.on('scroll', ScrollTrigger.update)
  gsap.ticker.add((t) => lenis.raf(t * 1000))
  gsap.ticker.lagSmoothing(0)

  // One continuous film: captions and picture both follow the same progress.
  let scene = null
  const el = document.querySelector('.film')
  const caps = gsap.timeline({ paused: true, defaults: { ease: 'none', duration: 0.02 } })
  el.querySelectorAll('.cap').forEach((cap) => {
    const a = +cap.dataset.in
    const b = +cap.dataset.out
    if (a > 0) caps.fromTo(cap, { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0 }, a)
    if (b < 1) caps.to(cap, { autoAlpha: 0, y: -50 }, b)
  })
  caps.set({}, {}, 1) // timeline length equals scroll progress 0..1
  const follow = (s) => {
    caps.progress(s.progress)
    // Inside the clouds there is no caption, so its shading steps back.
    el.classList.toggle('in-clouds', s.progress > 0.035 && s.progress < 0.112)
    if (view?.isActive) scene?.update(s.progress)
  }
  let view = null
  const scrub = ScrollTrigger.create({ trigger: el, start: 'top top', end: 'bottom bottom', onUpdate: follow, onRefresh: follow })
  // Off screen, drawing stops and GPU memory is freed.
  view = ScrollTrigger.create({
    trigger: el, start: 'top bottom', end: 'bottom top',
    onToggle: (s) => (s.isActive ? scene?.update(scrub.progress) : scene?.pause()),
  })

  navTriggers()

  gsap.utils.toArray('.shots figure').forEach((fig) => {
    const img = fig.querySelector('img')
    gsap.fromTo(img, { scale: 1.18, yPercent: -5 }, { scale: 1.05, yPercent: 2, ease: 'none', scrollTrigger: { trigger: fig, start: 'top bottom', end: 'bottom top', scrub: true } })
  })

  document.fonts?.ready.then(() => ScrollTrigger.refresh())

  // Three.js arrives after the hero photo has painted, so it never delays it.
  const canvas = document.getElementById('gl')
  import('./scene.js').then(({ createScene }) => {
    scene = createScene(canvas, () => root.classList.add('gl'))
    gsap.ticker.add((t) => scene.tick(t))
    if (view.isActive) scene.update(scrub.progress)
    scene.load()
  }).catch(stills)
  canvas.addEventListener('webglcontextlost', stills)

  function stills() {
    root.classList.remove('gl', 'motion')
    root.classList.add('static')
    el.classList.remove('in-clouds')
    scrub.kill()
    view.kill()
    caps.kill()
    gsap.set(el.querySelectorAll('.cap'), { clearProps: 'all' })
    ScrollTrigger.refresh()
  }
}

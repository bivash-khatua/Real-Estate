import { config } from './config.js'
const $ = (id) => document.getElementById(id)

export function initForms() {
  // Monthly cost
  const money = new Intl.NumberFormat(config.locale, { style: 'currency', currency: config.currency, maximumFractionDigits: 0 })
  const calc = () => {
    const price = Math.max(0, +$('price').value || 0)
    const [dep, rate, years] = ['deposit', 'rate', 'years'].map((i) => +$(i).value)
    const loan = price * (1 - dep / 100)
    const n = years * 12
    const r = rate / 1200
    $('monthly').textContent = money.format(r ? (loan * r) / (1 - (1 + r) ** -n) : loan / n)
    $('depositOut').textContent = `${dep}%, ${money.format(price - loan)}`
    $('rateOut').textContent = `${rate.toFixed(1)}%`
    $('yearsOut').textContent = `${years} years`
    $('loan').textContent = `On a loan of ${money.format(loan)}`
  }
  $('calc').addEventListener('input', calc)
  $('calc').addEventListener('submit', (e) => e.preventDefault())
  calc()

  // Viewing request
  $('tel').textContent = config.phone
  $('tel').href = `tel:${config.phone.replace(/[^+\d]/g, '')}`
  $('mail').textContent = config.email
  $('mail').href = `mailto:${config.email}`
  const d = new Date()
  $('fday').min = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-')

  $('enquiry').addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget
    const status = $('status')
    const data = Object.fromEntries(new FormData(form))
    if (!config.formEndpoint) {
      const body = `Name: ${data.name}\nEmail: ${data.email}\nDay: ${data.day}\nTime: ${data.time}\n\n${data.note}`
      location.href = `mailto:${config.email}?subject=${encodeURIComponent('Viewing request: Palm Court')}&body=${encodeURIComponent(body)}`
      status.textContent = 'Your email app should open with the request ready to send. If it does not, call or email us directly.'
      return
    }
    const btn = form.querySelector('button')
    btn.disabled = true
    status.textContent = 'Sending…'
    try {
      const r = await fetch(config.formEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(data),
      })
      if (!r.ok) throw new Error(r.status)
      form.reset()
      status.textContent = 'Request sent. We will confirm the time by email.'
    } catch {
      status.textContent = 'That did not send. Please try again, or call or email us directly.'
    } finally {
      btn.disabled = false
    }
  })
}

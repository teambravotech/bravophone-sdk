// Ligação que chega ABRE o webphone, e ele se RECOLHE quando ela termina.
// E os eventos de chamada saem mesmo.
//
// POR QUE EXISTE: até a 0.9.0 nenhum evento de chamada chegava ao site. O
// repouso do bundle é `callPhase: "idle"`, e a ponte testava
// `!!(callActive || callPhase)`: "idle" é texto, texto é verdadeiro, e o
// telefone parado contava como "em ligação". Sem transição, nada de
// call:incoming, e a janela ficava fechada com o telefone tocando.
//
// O teste que existia passava porque o estado falso dele nascia sem
// `callPhase` — um repouso que o bundle não tem. Aqui o estado inicial é o do
// bundle, conferido no próprio popup.js, e cada commit notifica o assinante
// separado e na ordem em que o bundle os faz.

import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { naExtensao } from './extensao.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PONTE = await readFile(join(ROOT, 'host/shim/guest-bridge.js'), 'utf8')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + JSON.stringify(extra) : ''}`) }
}
const espera = (ms = 30) => new Promise((r) => setTimeout(r, ms))

// --- o que o bundle faz ---------------------------------------------------------
console.log('\nligação — o estado falso deste teste é o do bundle:')
{
  const bundle = await readFile(naExtensao('popup.js'), 'utf8')
  check('o repouso do bundle é callPhase "idle"', /callMuted:!1,callPhase:"idle"/.test(bundle))
  check('e callActive é gravado ANTES da fase e da direção',
    /commit\("setCallActive",!!t\),this\.syncCallPhase\(\),this\.syncCallDisplay\(\)/.test(bundle))
  check('a direção vem depois da fase',
    /commit\("setCallPhase",t\),this\.\$store\.commit\("setCallIsIncoming"/.test(bundle))
  check('a fase de conversa chama-se "connected"', /isEstablished\(\)\?"connected"/.test(bundle))
}

// --- lado do iframe ---------------------------------------------------------------
function montarPonte() {
  const recebidas = []
  const winLis = {}
  const inscritos = []
  const store = {
    state: {
      isLogged: true, callActive: false, callPhase: 'idle', callIsIncoming: false,
      callDisplay: { name: '', number: '' },
    },
    commit() {},
    subscribe(fn) { inscritos.push(fn) },
    /** Como o Vuex: um commit por campo, e o assinante roda a cada um. */
    commits(...pares) {
      for (const [k, v] of pares) { store.state[k] = v; inscritos.forEach((fn) => fn()) }
    },
  }
  const appEl = { __vue_app__: { config: { globalProperties: { $store: store } } }, style: {} }
  const no = () => ({
    style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, appendChild() {}, remove() {},
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: () => ({ textContent: '', onclick: null }), animate() {},
  })
  const win = {
    document: {
      readyState: 'complete', visibilityState: 'visible', baseURI: 'http://host/',
      head: no(), body: no(), documentElement: { setPointerCapture() {}, releasePointerCapture() {} },
      getElementById: (id) => (id === 'app' ? appEl : null), createElement: no,
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {},
    },
    location: { href: 'http://host/', search: '', origin: 'http://host' },
    navigator: { language: 'pt-BR', mediaDevices: { addEventListener() {} } },
    parent: { postMessage: (m) => recebidas.push(structuredClone(m)) },
    __bpParentOrigin: 'http://cliente',
    console: { log() {}, info() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, setInterval, clearInterval,
    MutationObserver: class { observe() {} disconnect() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, length: 0, key: () => null },
    chrome: {
      i18n: { getMessage: () => '' },
      storage: { local: { set: (o, cb) => cb && cb(), get: (k, cb) => cb && cb({}), remove: (k, cb) => cb && cb() } },
      runtime: {
        id: 'bravophone-embed', onMessage: { addListener() {}, hasListeners: () => true },
        sendMessage: (m, cb) => cb && cb(), getManifest: () => ({ version: '0' }),
      },
    },
    addEventListener: (t, fn) => { (winLis[t] = winLis[t] || []).push(fn) },
    removeEventListener() {},
  }
  win.window = win
  win.self = win
  vm.createContext(win)
  vm.runInContext(PONTE, win)

  const chamadas = () => recebidas
    .filter((m) => m.type === 'event' && m.name.startsWith('call:'))
    .map((m) => `${m.name} ${m.payload.number} ${m.payload.direction}`)
  const status = async () => {
    const id = 's' + recebidas.length
    winLis.message.forEach((fn) => fn({
      origin: 'http://cliente', source: win.parent,
      data: { protocol: 'bravophone/v1', type: 'command', id, command: 'status' },
    }))
    await espera()
    return recebidas.find((m) => m.type === 'reply' && m.id === id)?.payload
  }
  return { store, chamadas, status, inscritos }
}

const NUM = { name: 'Maria', number: '1140041234' }
const comeca = (fase, entrante) => [
  ['callActive', true], ['callPhase', fase], ['callIsIncoming', entrante], ['callDisplay', NUM]]
const termina = [
  ['callActive', false], ['callPhase', 'idle'], ['callIsIncoming', false], ['callDisplay', { name: '', number: '' }]]

console.log('\nligação — recebida e atendida:')
{
  const a = montarPonte()
  await espera(250)
  check('o vigia está de pé', a.inscritos.length > 0)
  check('parado não é "em ligação"', (await a.status())?.inCall === false, await a.status())
  a.store.commits(...comeca('ringing', true))
  await espera()
  check('sai UM evento, e é call:incoming',
    JSON.stringify(a.chamadas()) === '["call:incoming 1140041234 inbound"]', a.chamadas())
  check('tocando é "em ligação"', (await a.status())?.inCall === true)
  a.store.commits(['callPhase', 'connected'])
  await espera()
  a.store.commits(...termina)
  await espera()
  check('depois call:answered e call:ended, uma vez cada',
    JSON.stringify(a.chamadas().slice(1)) ===
      '["call:answered 1140041234 inbound","call:ended 1140041234 inbound"]', a.chamadas())

  a.store.commits(...comeca('ringing', true))
  await espera()
  check('a ligação seguinte avisa de novo', a.chamadas().length === 4, a.chamadas())
}

console.log('\nligação — recebida e perdida:')
{
  const a = montarPonte()
  await espera(250)
  a.store.commits(...comeca('ringing', true))
  await espera()
  a.store.commits(...termina)
  await espera()
  check('call:incoming e call:ended, sem call:answered',
    JSON.stringify(a.chamadas()) ===
      '["call:incoming 1140041234 inbound","call:ended 1140041234 inbound"]', a.chamadas())
}

console.log('\nligação — feita por nós não vira entrante:')
{
  const a = montarPonte()
  await espera(250)
  a.store.commits(...comeca('dialing', false))
  await espera()
  a.store.commits(['callPhase', 'connected'])
  await espera()
  check('call:dialing e call:answered',
    JSON.stringify(a.chamadas()) ===
      '["call:dialing 1140041234 outbound","call:answered 1140041234 outbound"]', a.chamadas())
}

// --- lado do site: a janela ---------------------------------------------------------
function elemento(tag) {
  const lis = {}, classes = new Set(), attrs = {}
  const el = {
    tagName: tag.toUpperCase(), children: [], parent: null, sombra: null, hidden: false,
    textContent: '', innerHTML: '', title: '', style: {}, dataset: {},
    offsetWidth: 48, offsetHeight: 48, contentWindow: { postMessage() {} },
    get className() { return [...classes].join(' ') },
    set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)) },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, on) => { const v = on === undefined ? !classes.has(c) : !!on; v ? classes.add(c) : classes.delete(c); return v },
    },
    setAttribute: (k, v) => { attrs[k] = String(v) }, getAttribute: (k) => attrs[k] ?? null,
    removeAttribute: (k) => { delete attrs[k] },
    appendChild(c) { c.parent = el; el.children.push(c); return c },
    append(...cs) { cs.forEach((c) => el.appendChild(c)) },
    remove() {}, attachShadow() { el.sombra = elemento('#shadow'); return el.sombra },
    addEventListener(t, fn) { (lis[t] = lis[t] || []).push(fn) }, removeEventListener() {},
    setPointerCapture() {}, releasePointerCapture() {}, closest: () => null,
  }
  return el
}

const HOST = 'https://host.exemplo'
const ouvintes = []
Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: { createElement: elemento, body: elemento('body') },
  innerWidth: 1280, innerHeight: 800,
  location: { origin: 'https://cliente.exemplo', protocol: 'https:', hostname: 'cliente.exemplo' },
  matchMedia: () => ({ matches: false }),
  addEventListener: (t, fn) => { if (t === 'message') ouvintes.push(fn) },
  removeEventListener: () => {},
})
globalThis.window = globalThis
const { createWidget } = await import('../src/widget.js')

function montarJanela(opts = {}) {
  ouvintes.length = 0
  const eventos = []
  const w = createWidget({
    version: '0.0.0', mode: 'hosted', hostUrl: HOST + '/index.html',
    // Com barra: é nela que existe "minimizar", e boa parte destes casos é
    // sobre a janela minimizada. O padrão virou 'none' na 0.10.0; o caso sem
    // barra está explícito mais abaixo.
    frame: 'bar',
    emit: (n) => eventos.push(n), ...opts,
  })
  const todos = []
  ;(function andar(n) { n.children.forEach((c) => { todos.push(c); andar(c) }) })(w.el.sombra)
  const achar = (c) => todos.find((x) => x.classList.contains(c))
  const iframe = todos.find((x) => x.tagName === 'IFRAME')
  const chega = (name, payload = {}) => ouvintes.forEach((fn) => fn({
    origin: HOST, source: iframe.contentWindow,
    data: { protocol: 'bravophone/v1', type: 'event', name, payload },
  }))
  const vezes = (n) => eventos.filter((x) => x === n).length
  return { w, raiz: achar('bp-root'), aba: achar('bp-launcher'), chega, vezes }
}

console.log('\nligação — a janela fechada abre:')
{
  const t = montarJanela()
  check('nasce fechada', !t.w.isOpen)
  t.chega('call:incoming', { number: '1140041234' })
  check('abre', t.w.isOpen)
  check('a aba mostra que está tocando', t.aba.dataset.state === 'ringing' && t.aba.dataset.badge === '1')
  check('e o site recebe o evento', t.vezes('call:incoming') === 1)
}

console.log('\nligação — os três avisos da mesma ligação abrem uma vez só:')
{
  // O bundle pede a janela (window:focus e window:create) e a ponte avisa a
  // chamada. O integrador não deve ver três 'open'.
  const t = montarJanela()
  for (const n of ['window:focus', 'window:create', 'call:incoming']) t.chega(n)
  check('um open', t.vezes('open') === 1, t.vezes('open'))
}

console.log('\nligação — minimizada volta ao tamanho normal:')
{
  const t = montarJanela({ open: true })
  t.w.minimize(true)
  check('está minimizada', t.raiz.classList.contains('bp-minimized'))
  t.chega('call:incoming')
  check('restaurou', t.w.isOpen && !t.raiz.classList.contains('bp-minimized'))
  t.w.minimize()
  check('e minimizar de novo funciona', t.raiz.classList.contains('bp-minimized'))
}

console.log('\nligação — sem moldura também abre:')
{
  const t = montarJanela({ frame: 'none', open: true })
  t.w.minimize()
  check('minimizar ali fecha', !t.w.isOpen)
  t.chega('call:incoming')
  check('e a ligação reabre', t.w.isOpen)
}

console.log('\nligação — terminou, a janela volta a ser o que era:')
{
  const est = (t) => (!t.w.isOpen ? 'fechada'
    : t.raiz.classList.contains('bp-minimized') ? 'minimizada' : 'aberta')
  const toca = (t) => ['window:focus', 'window:create', 'call:incoming'].forEach((n) => t.chega(n))

  const a = montarJanela()
  toca(a); a.chega('call:answered'); a.chega('call:ended')
  check('estava fechada: fecha', est(a) === 'fechada', est(a))
  check('e avisa o site uma vez só', a.vezes('close') === 1, a.vezes('close'))
  check('a aba para de tocar', a.aba.dataset.state === 'ready' && !('badge' in a.aba.dataset))
  toca(a)
  check('a ligação seguinte abre de novo', est(a) === 'aberta', est(a))
  a.chega('call:ended')
  check('perdida também fecha', est(a) === 'fechada', est(a))

  const b = montarJanela({ open: true })
  b.w.minimize(true); toca(b); b.chega('call:ended')
  check('estava minimizada: minimiza', est(b) === 'minimizada', est(b))

  const c = montarJanela({ open: true })
  toca(c); c.chega('call:ended')
  check('estava aberta: continua aberta', est(c) === 'aberta', est(c))

  const d = montarJanela()
  toca(d); d.w.minimize(true); d.chega('call:ended')
  check('a pessoa minimizou no meio: fica minimizada', est(d) === 'minimizada', est(d))

  const e = montarJanela()
  toca(e); e.w.hide(); e.w.show(); e.chega('call:ended')
  check('a pessoa fechou e reabriu no meio: fica aberta', est(e) === 'aberta', est(e))

  const f = montarJanela({ open: true })
  f.chega('call:dialing'); f.chega('call:ended')
  check('a ligação que nós fizemos não fecha nada', est(f) === 'aberta', est(f))
}

console.log('\nligação — a que NÓS fazemos não mexe na janela:')
{
  const t = montarJanela()
  t.chega('call:dialing')
  check('continua fechada', !t.w.isOpen)
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

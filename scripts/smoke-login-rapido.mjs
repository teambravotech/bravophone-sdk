// `quickLogin: false`: ninguém entra pelo CRM (src/crm/pagina.js).
//
// POR QUE EXISTE: o login rápido mora no código da extensão, que o SDK roda sem
// mexer. Quem desliga é o SDK, por fora: pelo nome da rota e pelo nome da chave.
// Se a extensão mudar um desses nomes, a opção para de valer SEM ERRO — e a
// pessoa volta a entrar sozinha. Aqui roda o arquivo de verdade de cada CRM
// (host/crm/<id>.js) e se confere o que sai para o servidor.

import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const { criarChromeDaPagina, criarFetchDoCrm, PREFIXO } = await import('../src/crm/pagina.js')
const { ADAPTADORES } = await import('../src/crm/adaptadores.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- uma página sem nada: o núcleo monta, o resto não acha conversa ----
function elemento() {
  return {
    style: {}, children: [], childNodes: [], dataset: {}, isConnected: true, className: '', id: '', textContent: '', innerHTML: '',
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, addEventListener() {}, removeEventListener() {},
    appendChild: (c) => c, insertBefore: (c) => c, remove() {}, contains: () => false, closest: () => null, matches: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  }
}
function armazem() {
  const m = new Map()
  return {
    get length() { return m.size }, key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m,
  }
}
const SESSAO = {
  ok: true, status: 'logado', pabxToken: 'vx-do-crm', login: 'ana', ramal: '101', clienteId: 1,
  extension: { user: '101' }, sip: {}, email: 'ana@exemplo.com.br', expiresIn: 3600,
}

async function pagina(a, loginRapido) {
  const pedidos = []
  const noServidor = async (alvo) => {
    const url = String((alvo && alvo.url) || alvo)
    pedidos.push(url)
    const corpo = /\/login(-jurichat)?$/.test(url) ? SESSAO : /pode-entrar$/.test(url) ? { ok: true, pode: true } : { ok: true, integrada: true }
    return new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const storage = armazem()
  const relogios = []
  const w = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    localStorage: armazem(), sessionStorage: armazem(), fetch: noServidor,
    location: { href: 'https://' + (a.dominios[0] || 'crm.exemplo.com.br') + '/', hostname: a.dominios[0] || 'crm.exemplo.com.br', origin: 'https://' + (a.dominios[0] || 'crm.exemplo.com.br'), pathname: '/', search: '', hash: '', assign() {} },
    navigator: { userAgent: 'smoke', language: 'pt-BR' }, history: { pushState() {}, replaceState() {} },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, postMessage() {}, open() {},
    matchMedia: () => ({ matches: true, addEventListener() {} }), getComputedStyle: () => ({}),
    MutationObserver: class { observe() {} disconnect() {} }, XMLHttpRequest: class { open() {} send() {} setRequestHeader() {} addEventListener() {} },
    setTimeout: (f, ms, ...r) => { const t = setTimeout(f, ms, ...r); relogios.push(t); return t }, clearTimeout,
    setInterval: (f, ms, ...r) => { const t = setInterval(f, ms, ...r); relogios.push(t); return t }, clearInterval,
    URL, URLSearchParams, Headers, Request, Response, TextEncoder, TextDecoder, crypto: globalThis.crypto,
    atob, btoa, Event: class {}, CustomEvent: class {}, requestAnimationFrame: (f) => setTimeout(f, 0),
  }
  w.window = w.self = w.top = w.globalThis = w
  const cookies = a.id === 'jurichat' ? 'chat-user-token=tok-ana; chat-user-id=9' : ''
  w.document = Object.assign(elemento(), {
    cookie: cookies, readyState: 'complete', visibilityState: 'visible', title: '', documentElement: elemento(), head: elemento(), body: elemento(),
    createElement: elemento, createElementNS: elemento, createTextNode: elemento, getElementById: () => null, getElementsByTagName: () => [],
  })
  w.__bcvozChrome = criarChromeDaPagina({
    armazem: storage, janela: w, base: 'https://cdn.x/host/', versao: '0', emit() {}, loginRapido,
    webphone: { rotas: async () => ({ routes: [], selected: null }), escolherRota: async () => {}, ligar: async () => {}, mostrar() {} },
  })
  w.__bcvozFetch = criarFetchDoCrm({ janela: w, loginRapido })
  vm.runInContext(readFileSync(join(ROOT, 'host', 'crm', a.id + '.js'), 'utf8'), vm.createContext(w))
  if (!w.__bpCrm && w.__bpCrmMontar) w.__bpCrmMontar()   // a Z-PRO só monta o núcleo quando se reconhece
  const ler = (k) => { const v = storage.getItem(PREFIXO + 'local.' + k); return v === null ? undefined : JSON.parse(v) }
  return { w, N: w.__bpCrm, chrome: w.__bcvozChrome, pedidos, ler, fechar: () => { relogios.forEach(clearInterval); relogios.forEach(clearTimeout) } }
}

const deLogin = (l) => l.filter((u) => /\/login(-jurichat)?$|pode-entrar$/.test(u))
const nomeDe = (id) => ({ zpro: 'Zpro' })[id] || id[0].toUpperCase() + id.slice(1)

for (const a of ADAPTADORES) {
  console.log(`\n▸ ${a.id}`)
  const quem = { origem: a.id, usuario: '9', nome: 'Ana', chaveDono: 'bravophone' + nomeDe(a.id) + 'Dono', nomeCrm: a.id }
  const codigo = readFileSync(join(ROOT, 'host', 'crm', a.id + '.js'), 'utf8')
  check('os nomes que a opção reconhece são os do adaptador', ['Dono', 'Tentativa'].every((s) => codigo.includes(`'bravophone${nomeDe(a.id)}${s}'`)) &&
    codigo.includes("'bravophoneJurichatConectando'"))

  const lig = await pagina(a, true)
  if (a.id === 'jurichat') {
    await espera(2800)
    check('ligado: o login automático sai sozinho', lig.pedidos.some((u) => u.endsWith('/api/pabx/login-jurichat')), lig.pedidos.join(', '))
  }
  check('ligado (o padrão): o login vai ao servidor e entra', (await lig.N.entrarPeloCrm(a.id, 'tok', quem)).status === 'logado' &&
    deLogin(lig.pedidos).length > 0 && lig.ler('bravophoneVxToken') === 'vx-do-crm')
  lig.fechar()

  const des = await pagina(a, false)
  const r = await des.N.entrarPeloCrm(a.id, 'tok', quem)
  const pode = await des.N.podeEntrarPeloCrm(a.id, 'tok')
  check('desligado: não entra, e diz por quê', r.ok === false && r.status === 'desligado' && /e-mail e senha/.test(r.message), JSON.stringify(r))
  check('desligado: "pode entrar" responde não', pode === false, String(pode))
  if (a.id === 'jurichat') await espera(2800)   // o login automático dele sai 2,5 s depois de abrir
  check('desligado: nenhum pedido de login saiu', deLogin(des.pedidos).length === 0, deLogin(des.pedidos).join(', '))
  check('desligado: nenhuma sessão foi gravada', des.ler('bravophoneVxToken') === undefined)
  await des.chrome.storage.local.set({ bravophoneVxToken: 'da-senha', bravophoneWebphoneLoggedIn: true })   // quem conecta já entrou com a senha
  await des.N.ativarIntegracao(a.id, { token: 'tok' }).catch(() => {})
  await des.w.__bcvozFetch(des.N.rotaDoNucleo(a.id, 'status'))
  check('desligado: status e ativar continuam indo ao servidor', des.pedidos.some((u) => /\/status$/.test(u)) &&
    (des.pedidos.some((u) => /\/ativar$/.test(u))), des.pedidos.join(', '))

  await des.chrome.storage.local.set({
    bravophoneCrmsAbertos: { [a.id]: { nome: 'CRM', em: 1, logado: true, login: { chaves: {} }, admin: true, abas: { x: { em: 1, logado: true, login: { chaves: {} }, admin: true } } } },
    bravophoneJurichatConectando: { em: 1 }, ['bravophone' + nomeDe(a.id) + 'Tentativa']: { em: 1 },
    [quem.chaveDono]: { usuario: '9', sessao: 'x' }, bravophoneVxToken: 'da-senha',
  })
  const an = des.ler('bravophoneCrmsAbertos')[a.id]
  check('desligado: o anúncio vai sem login, e o resto fica', an.login === null && an.abas.x.login === null && an.logado === true && an.admin === true)
  check('desligado: nem "Conectando…", nem a trava da tentativa', des.ler('bravophoneJurichatConectando') === undefined &&
    des.ler('bravophone' + nomeDe(a.id) + 'Tentativa') === undefined)
  const lido = await des.chrome.storage.local.get([quem.chaveDono, 'bravophoneVxToken'])
  check('desligado: sem dono, a troca automática não roda; a sessão da senha vale', !(quem.chaveDono in lido) && lido.bravophoneVxToken === 'da-senha')
  des.fechar()
}

console.log('\n▸ o fetch da página')
{
  const idos = []
  const janela = { fetch: async (u) => { idos.push(u); return 'ok' } }
  const f = criarFetchDoCrm({ janela, loginRapido: false })
  await f('https://api.crm.com/login')
  await f(new Request('https://api.crm.com/api/pabx-outra/login'))
  check('o login do próprio CRM não é tocado', idos.length === 2)
  const antes = criarFetchDoCrm({ janela })
  janela.fetch = async () => 'trocado'
  check('ligado: usa o fetch atual da página, mesmo trocado depois', await antes('x') === 'trocado')
}

console.log('\n▸ o widget')
{
  const src = readFileSync(join(ROOT, 'src', 'widget.js'), 'utf8')
  check('o chrome e o fetch do CRM recebem a opção', /emit,\s+loginRapido,/.test(src) && src.includes('criarFetchDoCrm({ janela: window, loginRapido })'))
  check('esconde o "Entrar" mesmo com logarCom: true', src.includes('botoesCfg.logarCom === false || !loginRapido'))
  check('crm.token não entra nem renova', src.includes("entrar: () => (!loginRapido ? Promise.resolve({ status: 'desligado' })") &&
    src.includes('if (clienteCrm && loginRapido && !sessaoAtual) entrarPeloCrm()') && src.includes('clienteCrm && loginRapido ? renovarPeloCrm'))
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

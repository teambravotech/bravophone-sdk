// O `chrome` DA PÁGINA DO CRM, para o código da extensão rodar fora dela.
//
// O núcleo dos CRMs (js/crm/bp-crm-nucleo.js) e os adaptadores rodam, na
// extensão, num content script. No SDK eles rodam na própria página do CRM
// (host/crm/<id>.js), embrulhados para enxergar ESTE objeto como `chrome`. O
// que eles pedem do Chrome foi medido (21/12/2026) e é pouco:
//
//   storage.local / storage.sync   get, set, remove, onChanged
//   runtime                        id, lastError, getURL, getManifest, sendMessage
//   sendMessage                    addContact (ligar), bravophoneApiQuery
//                                  { getRoutes, getWhatsappStatus }
//
// O ARMAZENAMENTO É O DO WEBPHONE. O webphone do SDK, no iframe, guarda tudo no
// localStorage com o prefixo `bp.<área>.` (host/shim/chrome-shim.js). No modo
// srcdoc o iframe tem a origem da página, então o núcleo, gravando aqui com o
// mesmo prefixo, grava onde o webphone lê: a sessão do login rápido do CRM
// chega ao webphone pelo mesmo caminho da extensão (bravophoneEntradaExterna →
// js/bravophone-entrada-externa.js). O aviso de mudança atravessa os dois
// documentos pelo evento `storage` do navegador, que os dois shims escutam.
//
// O QUE O BACKGROUND DA EXTENSÃO FAZIA, aqui é a ponte com o webphone:
// `addContact` escolhe a rota que o núcleo gravou e liga; `getRoutes` lista os
// números que o webphone tem. O status dos aparelhos na Wavoip é pedido a
// devices.wavoip.com como a extensão pede; se o navegador barrar, a resposta é
// "sem status", e o núcleo segue o caminho dele para quando a consulta falha.

export const PREFIXO = 'bp.'
const WAVOIP = 'https://devices.wavoip.com'

/** host casa com *.wavoip.com (o próprio domínio também conta), como em js/bravophone-route-selector.js. */
export function ehHostWhatsapp(host) {
  if (!host) return false
  const h = String(host).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split('/')[0].split('@').pop().split(':')[0]
  return h === 'wavoip.com' || /\.wavoip\.com$/.test(h)
}

// ---- `quickLogin: false` (22/12/2026) ----
//
// O login rápido do núcleo não tem interruptor: ele tenta entrar ao abrir o CRM,
// oferece "Entrar com <CRM>" no webphone e troca de usuário sozinho. Em vez de
// mexer no código da extensão, o SDK responde por fora, em dois lugares:
//
//   storage   o anúncio do CRM vai sem `login` (é dele que o webphone tira o
//             "Entrar com"), e a tentativa não deixa rastro: nem o "Conectando…",
//             nem a trava de 30 min, que seguraria o login se a opção voltar;
//   fetch     as rotas de login respondem na hora, sem ir ao servidor.
//
// O dono da sessão fica escondido do núcleo: sem dono, a troca automática não roda.
const ABERTOS = 'bravophoneCrmsAbertos'
const RASTRO_DO_LOGIN = /^bravophone[A-Z]\w*(Conectando|Tentativa)$/
const DONO_DA_SESSAO = /^bravophone[A-Z]\w*Dono$/
const ROTA_DE_LOGIN = /\/api\/pabx\/(?:crm\/[^/?#]+\/login|login-jurichat)(?:[?#]|$)/
const ROTA_PODE_ENTRAR = /\/api\/pabx\/(?:crm\/[^/?#]+|jurichat)\/pode-entrar(?:[?#]|$)/

function semLogin(mapa) {
  const limpar = (e) => (e && typeof e === 'object' ? { ...e, login: null } : e)
  const out = {}
  for (const [id, e] of Object.entries(mapa || {})) {
    out[id] = limpar(e)
    if (e && e.abas) out[id].abas = Object.fromEntries(Object.entries(e.abas).map(([k, a]) => [k, limpar(a)]))
  }
  return out
}

/**
 * O `fetch` que o núcleo e os adaptadores enxergam. Com o login rápido ligado é
 * o da página, lido a cada chamada (o CRM pode trocá-lo depois).
 *
 * @param {{ janela: Window, loginRapido?: boolean }} o
 */
export function criarFetchDoCrm({ janela, loginRapido = true }) {
  if (loginRapido) return (...a) => janela.fetch(...a)
  const responder = (corpo) => Promise.resolve(new Response(JSON.stringify(corpo), {
    status: 200, headers: { 'content-type': 'application/json' },
  }))
  return (alvo, ...resto) => {
    const url = String((alvo && alvo.url) || alvo || '')
    if (ROTA_PODE_ENTRAR.test(url)) return responder({ ok: true, pode: false })
    if (ROTA_DE_LOGIN.test(url)) {
      // A frase aparece para quem clicou em ligar sem estar logado, ou acabou de conectar o CRM.
      return responder({ ok: false, status: 'desligado', message: 'O login rápido está desligado aqui. Entre no webphone com e-mail e senha.' })
    }
    return janela.fetch(alvo, ...resto)
  }
}

function lerCru(raw) {
  if (raw === null || raw === undefined) return undefined
  try { return JSON.parse(raw) } catch { return raw }
}

/**
 * @param {object} o
 * @param {Storage} o.armazem              o localStorage da página
 * @param {Window} o.janela                 para o evento `storage`
 * @param {object} o.webphone               { rotas(), escolherRota(id), ligar(numero, meta), mostrar() }
 * @param {string} o.base                   onde estão os assets (o host/ no CDN)
 * @param {string} o.versao                 a versão que getManifest() responde
 * @param {(evento: string, dados: object) => void} [o.emit]
 * @param {typeof fetch} [o.fetch]
 * @param {boolean} [o.loginRapido]         false: ver `quickLogin: false`, acima
 */
export function criarChromeDaPagina({ armazem, janela, webphone, base, versao, emit, fetch: f, loginRapido = true }) {
  const buscar = f || ((...a) => fetch(...a))
  const avisar = emit || (() => {})
  const ouvintes = new Set()
  let vivo = true

  const disparar = (mudou, area) => {
    if (!vivo || !Object.keys(mudou).length) return
    ouvintes.forEach((fn) => { try { fn(mudou, area) } catch (err) { console.error('[BCVoz crm] onChanged:', err) } })
  }

  const responder = (cb, valor) => {
    if (typeof cb === 'function') { try { cb(valor) } catch (err) { console.error('[BCVoz crm]', err) } }
    return Promise.resolve(valor)
  }

  function area(nome) {
    const ns = PREFIXO + nome + '.'
    const ler = (k) => lerCru(armazem.getItem(ns + k))
    const todas = () => {
      const out = []
      for (let i = 0; i < armazem.length; i++) {
        const k = armazem.key(i)
        if (k && k.indexOf(ns) === 0) out.push(k.slice(ns.length))
      }
      return out
    }
    const chaves = (pedido) => (pedido === null || pedido === undefined ? todas()
      : typeof pedido === 'string' ? [pedido]
        : Array.isArray(pedido) ? pedido : Object.keys(pedido))
    return {
      get(pedido, cb) {
        if (typeof pedido === 'function') { cb = pedido; pedido = null }
        const out = {}
        // Objeto = chaves com valor padrão, como na API do Chrome.
        if (pedido && typeof pedido === 'object' && !Array.isArray(pedido)) Object.assign(out, pedido)
        for (const k of chaves(pedido)) {
          if (!loginRapido && DONO_DA_SESSAO.test(k)) continue
          const v = ler(k)
          if (v !== undefined) out[k] = v
        }
        return responder(cb, out)
      },
      set(itens, cb) {
        const mudou = {}
        for (const [k, pedido] of Object.entries(itens || {})) {
          if (!loginRapido && RASTRO_DO_LOGIN.test(k)) continue
          const v = !loginRapido && k === ABERTOS ? semLogin(pedido) : pedido
          const antes = ler(k)
          try { armazem.setItem(ns + k, JSON.stringify(v)) } catch (err) { console.warn('[BCVoz crm] storage cheio:', err.message) }
          mudou[k] = { newValue: v, ...(antes !== undefined ? { oldValue: antes } : {}) }
        }
        disparar(mudou, nome)
        return responder(cb, undefined)
      },
      remove(pedido, cb) {
        const mudou = {}
        for (const k of chaves(pedido)) {
          const antes = ler(k)
          armazem.removeItem(ns + k)
          if (antes !== undefined) mudou[k] = { oldValue: antes }
        }
        disparar(mudou, nome)
        return responder(cb, undefined)
      },
      clear(cb) { return this.remove(todas(), cb) },
    }
  }

  // O webphone (outro documento da mesma origem) gravou: avisa o núcleo.
  const aoStorage = (e) => {
    if (!e || !e.key || e.key.indexOf(PREFIXO) !== 0) return
    const resto = e.key.slice(PREFIXO.length)
    const i = resto.indexOf('.')
    if (i <= 0) return
    const k = resto.slice(i + 1)
    const antes = lerCru(e.oldValue), depois = lerCru(e.newValue)
    disparar({ [k]: { ...(antes !== undefined ? { oldValue: antes } : {}), ...(depois !== undefined ? { newValue: depois } : {}) } },
      resto.slice(0, i))
  }
  janela.addEventListener('storage', aoStorage)

  const local = area('local')
  const sync = area('sync')

  // ---- o que o background da extensão respondia ----

  async function ligar(payload) {
    const dados = (payload && payload.data) || {}
    const telefone = String(dados.phone || (dados.numbers && dados.numbers[0] && dados.numbers[0].number) || '')
    if (!telefone) return { ok: false, error: 'sem telefone' }
    const { bravophoneSelectedRoute: rota } = await local.get(['bravophoneSelectedRoute'])
    // A rota que o núcleo escolheu (match pelo canal, menu, sorteio) entra antes
    // de discar: sem ela a ligação sairia pelo número que estiver selecionado.
    if (rota != null) await webphone.escolherRota(rota).catch(() => {})
    webphone.mostrar()
    await webphone.ligar(telefone, {
      name: dados.name || null,
      crm: dados.company || null,
      gateway: (payload && payload.gateway) || null,
    })
    avisar('crm:ligar', { tipo: (payload && payload.gateway) || null, telefone, rota: rota != null ? String(rota) : null })
    return { ok: true }
  }

  async function rotas() {
    const r = await webphone.rotas()
    const { bravophoneSelectedRoute: sel } = await local.get(['bravophoneSelectedRoute'])
    const escolhida = sel != null ? sel : (r && r.selected ? r.selected.id : null)
    return ((r && r.routes) || []).map((rota) => ({
      id: rota.id,
      name: rota.name,
      host: rota.host,
      prefix: rota.prefix,
      user: rota.user,
      whatsapp: ehHostWhatsapp(rota.host),
      selected: escolhida != null && String(rota.id) === String(escolhida),
    }))
  }

  async function statusWhatsapp(params) {
    const user = params && params.user != null ? String(params.user).trim() : ''
    if (!user) throw new Error('user obrigatorio')
    const resp = await buscar(WAVOIP + '/' + encodeURIComponent(user) + '/whatsapp/all_info', { cache: 'no-store' })
    if (!resp.ok) throw new Error('HTTP ' + resp.status)
    const j = await resp.json()
    const res = j && j.result
    return {
      user,
      status: (res && res.status) || 'unknown',
      connected: !!res && res.status === 'open',
      phone: (res && res.phone) || null,
      name: (res && res.name) || null,
    }
  }

  async function atender(msg) {
    if (!msg || typeof msg !== 'object') return { ok: false, error: 'mensagem vazia' }
    if (msg.method === 'addContact') return ligar(msg.payload)
    if (msg.method === 'bravophoneApiQuery') {
      try {
        if (msg.kind === 'getRoutes') return { ok: true, data: await rotas() }
        if (msg.kind === 'getWhatsappStatus') return { ok: true, data: await statusWhatsapp(msg.params) }
        return { ok: false, error: 'consulta não disponível no SDK: ' + msg.kind }
      } catch (err) {
        return { ok: false, error: (err && err.message) || String(err) }
      }
    }
    return { ok: false, error: 'mensagem não disponível no SDK: ' + msg.method }
  }

  const runtime = {
    // O núcleo pergunta `chrome.runtime.id` para saber se o contexto ainda vale
    // ("a extensão foi atualizada"). Destruído o SDK, ele deixa de valer.
    get id() { return vivo ? 'bcvoz-sdk' : undefined },
    lastError: undefined,
    getURL: (p) => String(base || '') + String(p || '').replace(/^\/+/, ''),
    getManifest: () => ({ name: 'BCVOZ', version: versao, version_name: versao }),
    sendMessage(msg, cb) {
      if (typeof msg === 'string') { msg = cb; cb = arguments[2] }
      const p = atender(msg).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }))
      return p.then((r) => responder(cb, r))
    },
    onMessage: { addListener() {}, removeListener() {}, hasListener: () => false },
  }

  return {
    storage: {
      local, sync, session: area('session'),
      onChanged: {
        addListener: (fn) => { ouvintes.add(fn) },
        removeListener: (fn) => { ouvintes.delete(fn) },
        hasListener: (fn) => ouvintes.has(fn),
      },
    },
    runtime,
    /** Destruído o SDK: o núcleo passa a ver o contexto como morto e para. */
    desligar() {
      vivo = false
      ouvintes.clear()
      janela.removeEventListener('storage', aoStorage)
    },
  }
}

/**
 * Carrega o host/crm/<id>.js uma vez por página. O núcleo da extensão não sabe
 * ser montado duas vezes (os ids do DOM são fixos), então uma segunda chamada
 * devolve a mesma promessa.
 */
const carregados = new Map()
export function carregarCrm({ id, base, doc }) {
  const d = doc || document
  const url = String(base || '') + 'crm/' + id + '.js'
  if (carregados.has(url)) return carregados.get(url)
  const p = new Promise((ok, falha) => {
    const s = d.createElement('script')
    s.src = url
    s.async = true
    s.setAttribute('data-bcvoz-crm', id)
    s.onload = () => ok(id)
    s.onerror = () => { carregados.delete(url); falha(new Error('não carregou ' + url)) }
    ;(d.head || d.documentElement).appendChild(s)
  })
  carregados.set(url, p)
  return p
}

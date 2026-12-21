// OS DOIS BOTÕES DA EXTENSÃO, para o CRM pôr na tela dele: "Ligar pelo
// WhatsApp" e "Ligar convencional".
//
// Na extensão eles nascem no cabeçalho da conversa (js/crm/bp-crm-nucleo.js),
// com as classes do botão vizinho. Aqui quem diz ONDE é o integrador:
// `BCVoz.botoes(elemento, { telefone, canal })`. O resto é o mesmo:
//
//   · cada botão escolhe só entre os números do seu tipo — WhatsApp é tronco da
//     Wavoip, convencional é qualquer outro — e fica apagado quando a empresa
//     não tem número daquele tipo;
//   · o clique escolhe o número pela regra do núcleo (src/rotas.js): o do canal
//     da conversa, a escolha guardada para aquele canal, o único do tipo; no
//     modo 'aleatorio', um sorteio que não repete o número da ligação anterior;
//   · sem decisão possível, abre o menu dos números; a escolha fica guardada
//     para o canal. O clique direito abre o menu sempre — é como se troca.
//
// A escolha guardada mora no localStorage da página, na chave CHAVE_CANAIS: é
// da pessoa naquele navegador, como na extensão (que usa o chrome.storage).

import {
  comTipo, rotasDoTipo, rotaDoClique, estadoDosBotoes, chaveDaEscolha,
  ordemDoMenu, rotuloNoMenu, modoDaRota,
} from './rotas.js'

export const CHAVE_CANAIS = 'bcvoz:crm:canais'

const SVG_WHATSAPP = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#25D366" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="pointer-events:none">' +
  '<path d="M3 21l1.65-4.95A8.5 8.5 0 1 1 7.95 19.35z"/>' +
  '<path d="M9.2 8.6c.2-.5.5-.6.8-.6h.5c.2 0 .4.1.5.4l.6 1.4c.1.2 0 .5-.1.6l-.5.6c.5 1 1.3 1.8 2.3 2.3l.6-.5c.2-.1.4-.2.6-.1l1.4.6c.3.1.4.3.4.5v.5c0 .3-.1.6-.6.8-.6.3-1.5.4-2.4 0-1.9-.8-3.5-2.4-4.3-4.3-.4-.9-.3-1.8 0-2.3z" fill="#25D366" stroke="none"/></svg>'
const SVG_FONE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="pointer-events:none">' +
  '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67' +
  'A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27' +
  'a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>'

const TITULO = {
  whatsapp: 'Ligar pelo WhatsApp (BCVOZ) — clique direito para trocar o número',
  convencional: 'Ligar convencional (BCVOZ) — clique direito para trocar o número',
}
const ROTULO = { whatsapp: 'Ligar pelo WhatsApp', convencional: 'Ligar convencional' }

/** O botão padrão, quando o integrador não dá classe: ícone redondo e neutro. */
const ESTILO_PADRAO = 'display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;' +
  'margin:0 2px;padding:0;border:1px solid rgba(127,127,127,.35);border-radius:999px;background:transparent;' +
  'color:inherit;cursor:pointer;vertical-align:middle'

/** Só dígitos; null quando não há o que discar. */
export function telefoneDiscavel(t) {
  const d = String(t == null ? '' : t).replace(/\D/g, '')
  return d.length >= 8 ? d : null
}

/** O canal como a regra espera: `{ id, nome, telefone }`, ou null. */
export function canalNormalizado(c) {
  if (!c || typeof c !== 'object') return null
  const id = c.id != null && String(c.id).trim() !== '' ? String(c.id) : null
  const nome = c.nome != null ? String(c.nome) : (c.name != null ? String(c.name) : '')
  const telefone = c.telefone != null ? String(c.telefone) : (c.phone != null ? String(c.phone) : '')
  if (!id && !nome && !telefone) return null
  // Sem id a escolha não tem onde ser guardada; o nome serve de chave.
  return { id: id || nome || telefone, nome, telefone }
}

function lerGuardadas(armazem) {
  try { return JSON.parse(armazem.getItem(CHAVE_CANAIS) || '{}') || {} } catch { return {} }
}
function guardar(armazem, chave, rotaId) {
  if (!chave) return
  try {
    const g = lerGuardadas(armazem)
    g[chave] = String(rotaId)
    armazem.setItem(CHAVE_CANAIS, JSON.stringify(g))
  } catch { /* sem persistência: a escolha vale só desta vez */ }
}

/**
 * @param {object} o
 * @param {Element|string} o.alvo     onde os botões entram (ou um seletor)
 * @param {object} o.opcoes           { telefone, nome?, canal?, modo?, classe?, rotulos? }
 * @param {string} o.gateway          o CRM, para o histórico da ligação
 * @param {object} o.webphone         { rotas(), escolherRota(id), ligar(numero, meta), mostrar() }
 * @param {(evento: string, dados: object) => void} o.emit
 * @param {Document} [o.doc]          injetável nos testes
 * @param {Storage} [o.armazem]       injetável nos testes
 * @param {() => number} [o.sortear]  injetável nos testes
 */
export function criarBotoes({ alvo, opcoes, gateway, webphone, emit, doc, armazem, sortear }) {
  const d = doc || document
  const loja = armazem || (typeof localStorage !== 'undefined' ? localStorage : { getItem: () => null, setItem() {} })
  const onde = typeof alvo === 'string' ? d.querySelector(alvo) : alvo
  if (!onde || typeof onde.appendChild !== 'function') {
    throw new Error('BCVoz.botoes: elemento não encontrado' + (typeof alvo === 'string' ? ' (' + alvo + ')' : ''))
  }

  let dados = { ...(opcoes || {}) }
  let lista = null // as rotas do webphone, já com o tipo; null = ainda não sabemos
  let menu = null
  let removido = false

  const caixa = d.createElement('span')
  caixa.setAttribute('data-bcvoz-botoes', '')
  caixa.style.cssText = 'display:inline-flex;align-items:center;gap:4px'

  const criar = (tipo) => {
    const b = d.createElement('button')
    b.type = 'button'
    b.setAttribute('data-bcvoz-tipo', tipo)
    b.setAttribute('aria-label', ROTULO[tipo])
    b.title = TITULO[tipo]
    if (dados.classe) b.className = String(dados.classe)
    else b.style.cssText = ESTILO_PADRAO
    b.innerHTML = (tipo === 'whatsapp' ? SVG_WHATSAPP : SVG_FONE) +
      (dados.rotulos ? '<span style="margin-left:6px">' + ROTULO[tipo] + '</span>' : '')
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); clicar(tipo, false, b) })
    b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); clicar(tipo, true, b) })
    return b
  }
  const botoes = { whatsapp: criar('whatsapp'), convencional: criar('convencional') }
  caixa.appendChild(botoes.whatsapp)
  caixa.appendChild(botoes.convencional)
  onde.appendChild(caixa)

  /** Ativo/apagado pela lista de números e pelo telefone da conversa. */
  function pintar() {
    const estado = estadoDosBotoes(lista)
    const tel = telefoneDiscavel(dados.telefone)
    for (const tipo of ['whatsapp', 'convencional']) {
      const b = botoes[tipo]
      const ativo = estado[tipo].ativo && !!tel
      const motivo = !tel ? 'Sem telefone nesta conversa.' : estado[tipo].motivo || ''
      b.setAttribute('aria-disabled', ativo ? 'false' : 'true')
      b.style.opacity = ativo ? '' : '0.45'
      b.title = ativo ? TITULO[tipo] : motivo
    }
  }

  /** As rotas do webphone. Falhar (webphone ainda sem login) não é erro: fica null. */
  async function carregar() {
    try {
      const r = await webphone.rotas()
      lista = comTipo(r && r.routes)
      return { lista, anterior: r && r.selected ? r.selected.id : null }
    } catch {
      return { lista: null, anterior: null }
    }
  }

  function fecharMenu() {
    if (menu) menu.remove()
    menu = null
    d.removeEventListener('mousedown', foraDoMenu, true)
  }
  function foraDoMenu(ev) { if (menu && !menu.contains(ev.target)) fecharMenu() }

  /** O menu dos números do tipo; `depois(rota)` com o escolhido. */
  function abrirMenu(botao, tipo, doTipo, canal, soDestaVez, depois) {
    fecharMenu()
    const r = botao.getBoundingClientRect ? botao.getBoundingClientRect() : { bottom: 0, right: 260 }
    const m = d.createElement('div')
    m.setAttribute('role', 'menu')
    m.setAttribute('data-bcvoz-menu', tipo)
    m.style.cssText = 'position:fixed;z-index:2147483647;top:' + Math.round(r.bottom + 6) + 'px;left:' +
      Math.round(Math.max(8, r.right - 260)) + 'px;width:260px;background:#111827;color:#f9fafb;' +
      'border:1px solid #374151;border-radius:12px;padding:6px;font:13px/1.4 -apple-system,BlinkMacSystemFont,' +
      '"Segoe UI",sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35)'
    const t = d.createElement('div')
    t.textContent = (tipo === 'whatsapp' ? 'Ligar pelo WhatsApp com qual número?' : 'Ligar convencional com qual número?') +
      (canal && canal.nome ? ' (canal ' + canal.nome + ')' : '')
    t.style.cssText = 'padding:6px 8px 8px;color:#9ca3af;font-size:12px'
    m.appendChild(t)
    for (const rota of ordemDoMenu(doTipo, null)) {
      const b = d.createElement('button')
      b.type = 'button'
      b.setAttribute('role', 'menuitem')
      b.setAttribute('data-bcvoz-rota', String(rota.id))
      b.textContent = rotuloNoMenu(rota, null)
      b.style.cssText = 'display:block;width:100%;text-align:left;background:none;border:0;color:inherit;' +
        'padding:8px;border-radius:8px;cursor:pointer;font:inherit'
      b.addEventListener('click', () => { fecharMenu(); depois(rota) })
      m.appendChild(b)
    }
    if (canal || soDestaVez) {
      const dica = d.createElement('div')
      dica.textContent = soDestaVez ? 'Modo aleatório: a escolha vale só para esta ligação.' : 'A escolha fica salva para este canal.'
      dica.style.cssText = 'padding:6px 8px 4px;color:#6b7280;font-size:11px'
      m.appendChild(dica)
    }
    d.body.appendChild(m)
    menu = m
    setTimeout(() => { if (menu === m) d.addEventListener('mousedown', foraDoMenu, true) }, 0)
  }

  async function discar(rota, tel) {
    try {
      await webphone.escolherRota(rota.id)
      webphone.mostrar()
      await webphone.ligar(tel, { name: dados.nome || null, crm: gateway, gateway })
      emit('crm:ligar', { tipo: gateway, telefone: tel, rota: { id: rota.id, nome: rota.name, whatsapp: !!rota.whatsapp } })
    } catch (err) {
      emit('error', { message: 'não foi possível ligar: ' + ((err && err.message) || err) })
    }
  }

  async function clicar(tipo, trocar, botao) {
    if (removido) return
    const tel = telefoneDiscavel(dados.telefone)
    if (!tel) { emit('error', { message: 'BCVoz.botoes: sem telefone para ligar' }); return }
    const { lista: rotas, anterior } = await carregar()
    pintar()
    if (removido) return
    if (!rotas) { emit('error', { message: 'o webphone ainda não está logado: não há números para ligar' }); return }
    const doTipo = rotasDoTipo(rotas, tipo)
    if (!doTipo.length) {
      emit('error', { message: estadoDosBotoes(rotas)[tipo].motivo || 'sem número deste tipo' })
      return
    }
    const canal = canalNormalizado(dados.canal)
    const guardadas = lerGuardadas(loja)
    const modo = modoDaRota(dados.modo, tipo)
    const rota = rotaDoClique(dados.modo, canal, rotas, guardadas, tipo, anterior, trocar, sortear || Math.random, null)
    if (rota) { await discar(rota, tel); return }
    abrirMenu(botao, tipo, doTipo, canal, modo === 'aleatorio', (escolhida) => {
      // No aleatório a escolha é só desta vez: guardar mudaria o modo dele.
      if (modo !== 'aleatorio') guardar(loja, chaveDaEscolha(canal, tipo), escolhida.id)
      discar(escolhida, tel)
    })
  }

  pintar()
  // A lista vem do webphone; sem login ainda, a primeira tentativa falha e os
  // botões ficam ativos — o clique tenta de novo.
  carregar().then(() => { if (!removido) pintar() })

  return {
    /** Outra conversa no mesmo lugar: telefone, nome e canal novos. */
    atualizar(novos) {
      dados = { ...dados, ...(novos || {}) }
      fecharMenu()
      pintar()
    },
    remover() {
      removido = true
      fecharMenu()
      caixa.remove()
    },
  }
}

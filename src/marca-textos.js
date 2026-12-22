// White-label dos TEXTOS e dos LINKS: tudo que cita o BCVOZ na tela passa a
// citar o cliente.
//
// POR QUE NO DOM. As frases nascem em lugares que o SDK não controla: o bundle
// do webphone, os cards "Conectar", o núcleo e os adaptadores dos CRMs (código
// da extensão, que entra byte a byte) e as mensagens do servidor. O ponto em
// comum é a tela. Um observador troca o texto na mesma tarefa em que ele nasce
// — o MutationObserver roda antes de o navegador pintar —, e guarda o original
// de cada nó: é o que deixa o BCVoz.setBranding() mudar tudo sem recarregar.
//
// O QUE NUNCA É TOCADO. Na página do CRM, só os elementos NOSSOS (o `seletor`):
// uma conversa que diga "BCVOZ" é do cliente. Em lugar nenhum: campo de
// digitação, conteúdo editável, <script> e <style>.
//
// UMA FUNÇÃO FECHADA, de propósito. `motorDaMarca` roda em dois documentos: na
// página, chamada pelo SDK, e dentro do iframe, ANTES do bundle, como texto
// (`motorDaMarca.toString()` em src/srcdoc.js). Por isso não usa nada de fora
// do próprio corpo — nem constante deste arquivo — e é ES5.

/**
 * @param {Window|null} win  null só para usar `texto()` sem DOM (nos testes)
 * @param {object} [op]
 * @param {string} [op.seletor]  só mexe dentro destes elementos; sem ele, no
 *   documento inteiro (o do webphone, que é nosso)
 */
export function motorDaMarca(win, op) {
  op = op || {}
  var marca = null
  var ATRIBUTOS = ['title', 'aria-label', 'alt', 'placeholder']

  // ---- textos ----

  function maiuscula(s) { return s.charAt(0).toUpperCase() + s.slice(1) }

  function comNome(t, nome, artigo) {
    if (artigo === 'a') {
      var fem = { no: 'na', 'do': 'da', ao: 'à', pelo: 'pela', o: 'a', seu: 'sua' }
      // "no seu BCVOZ" tem dois a trocar: a segunda volta pega o que vem antes de "sua".
      var antesDaMarca = function (depois) {
        return new RegExp('(^|[^A-Za-zÀ-ÿ])(no|do|ao|pelo|o|seu)(\\s+)(?=' + depois + 'BCV(?:OZ|oz))', 'gi')
      }
      var flexionar = function (tudo, antes, p, esp) {
        var f = fem[p.toLowerCase()]
        return antes + (p.charAt(0) === p.charAt(0).toUpperCase() ? maiuscula(f) : f) + esp
      }
      t = t.replace(antesDaMarca(''), flexionar).replace(antesDaMarca('sua\\s+'), flexionar)
      t = t.replace(/(BCV(?:OZ|oz)\s+)(conectad|trocad)o(?![A-Za-zÀ-ÿ])/g, '$1$2a')
    }
    return t.replace(/BCV(?:OZ|oz)/g, function () { return nome })
  }

  // Sem marca, a palavra sai — menos onde a frase ficaria sem sujeito: "Entrar
  // no BCVOZ" vira "Entrar no webphone".
  function semNome(t) {
    return t
      .replace(/(webphone)(\s+do)?\s+BCV(?:OZ|oz)/gi, '$1')
      .replace(/\s*\(BCV(?:OZ|oz)\)/g, '')
      .replace(/(["“]|nome\s+)BCV(?:OZ|oz)/g, '$1Webphone')
      .replace(/(^|[^A-Za-zÀ-ÿ])(no|do|ao|pelo|o|seu)(\s+)BCV(?:OZ|oz)/gi, '$1$2$3webphone')
      .replace(/(^\s*|[.!?]\s+)BCV(?:OZ|oz)/g, '$1Webphone')
      .replace(/\s*BCV(?:OZ|oz)/g, '')
  }

  function texto(t, m) {
    if (!m || !t) return t
    var limpo = t.trim()
    if (!limpo) return t
    var proprios = m.textos || {}
    var tem = function (k) { return Object.prototype.hasOwnProperty.call(proprios, k) }
    if (tem(limpo)) return t.replace(limpo, function () { return proprios[limpo] })
    if (m.nome === null || m.nome === undefined || !/BCV(?:OZ|oz)/.test(t)) return t
    // Duas frases dos CRMs apontam o ícone da NOSSA extensão, que aqui não existe.
    var semIcone = t.replace(/ \(ícone da extensão BCVOZ\)/g, '')
    var novo = m.nome ? comNome(semIcone, m.nome, m.artigo) : semNome(semIcone)
    // A frase própria vale escrita dos dois jeitos: com BCVOZ ou já com o nome.
    var n = novo.trim()
    return n !== limpo && tem(n) ? novo.replace(n, function () { return proprios[n] }) : novo
  }

  // ---- links ----

  // O telefone do suporte, o grupo e o portal são nossos: cada endereço, a chave
  // de `branding.links` que manda nele. `null` = não é link nosso.
  function chaveDoLink(url, el) {
    var u = String(url || '')
    if (/^https:\/\/pabx\.teambravotech\.com\/?$/.test(u)) {
      return el && el.closest && el.closest('.login-screen') ? 'signup' : 'portal'
    }
    if (/^https:\/\/bravotech\.teambravotech\.com(\/|$)/.test(u)) return 'portal'
    if (/^https:\/\/chat\.whatsapp\.com\/LjeBNZDl45e36uFDRmmZpK/.test(u) || /^https:\/\/wa\.me\/5511976018569/.test(u)) return 'support'
    if (/^https:\/\/api\.whatsapp\.com\/send\?phone=5548333285\d\d/.test(u)) return 'sales'
    if (/^https:\/\/speedtest\.bravophone\.com/.test(u)) return 'speedtest'
    if (/^https:\/\/status\.bravophone\.com/.test(u)) return 'status'
    if (/^https:\/\/ajuda\.sacflow\.io\/bravophone/.test(u)) return 'help'
    if (/^https:\/\/pabx\.bcvoz\.com\/termos/.test(u)) return 'terms'
    return null
  }

  function destino(chave, m) {
    var l = (m && m.links) || {}
    return chave && Object.prototype.hasOwnProperty.call(l, chave) ? l[chave] : null
  }

  if (!win) return { texto: texto, chaveDoLink: chaveDoLink }

  // ---- o documento ----

  var doc = win.document
  var textos = new win.WeakMap()      // nó de texto → { de, para }
  var atributos = new win.WeakMap()   // elemento → { atributo: { de, para } }
  var hrefs = new win.WeakMap()       // <a> → { de, para }
  var botoes = new win.WeakMap()      // botão sem href → a chave do link dele

  // Botões que abrem um canal nosso por código, reconhecidos pelo rótulo.
  // `linha`: no menu do webphone o rótulo e o botão são irmãos, e o que se
  // esconde é a linha.
  var tabela = null
  function rotulos() {
    if (tabela && tabela.msg === win.__bpMessages) return tabela.r
    var r = {
      'Criar conta no BCVOZ': { chave: 'signup' },
      'Cadastrar minha empresa': { chave: 'signup' },
      'Cadastrar meu escritório': { chave: 'signup' },
      'Recuperar acesso': { chave: 'portal' }
    }
    var msg = win.__bpMessages || {}
    var doMenu = { accessPortal: 'portal', talkToSupportTeam: 'support', talkToCommercialTeam: 'sales' }
    for (var k in doMenu) if (msg[k] && msg[k].message) r[msg[k].message] = { chave: doMenu[k], linha: true }
    tabela = { msg: win.__bpMessages, r: r }
    return r
  }

  function esconder(el, sim) {
    if (!el || !el.style) return
    if (sim) {
      el.setAttribute('data-bp-marca-fora', '')
      el.style.setProperty('display', 'none', 'important')
    } else if (el.hasAttribute('data-bp-marca-fora')) {
      el.removeAttribute('data-bp-marca-fora')
      el.style.removeProperty('display')
    }
  }

  function fora(el) {
    return !el || /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/i.test(el.nodeName) || !!el.isContentEditable
  }

  // O valor de fábrica: o que está lá, a não ser que seja o que nós pusemos.
  function original(guardado, atual) { return guardado && guardado.para === atual ? guardado.de : atual }

  function noTexto(n) {
    var pai = n.parentElement
    if (fora(pai)) return
    var de = original(textos.get(n), n.data)
    var r = rotulos()[de.trim()]
    if (r) {
      var alvo = r.linha ? pai.parentElement : (pai.closest && pai.closest('button'))
      if (alvo && (!r.linha || alvo.querySelector('button'))) {
        if (!r.linha) botoes.set(alvo, r.chave)
        esconder(alvo, destino(r.chave, marca) === false)
      }
    }
    var para = texto(de, marca)
    textos.set(n, { de: de, para: para })
    if (n.data !== para) n.data = para
  }

  function noElemento(el) {
    if (fora(el)) return
    for (var i = 0; i < ATRIBUTOS.length; i++) {
      var a = ATRIBUTOS[i]
      var v = el.getAttribute(a)
      if (!v) continue
      var g = atributos.get(el) || {}
      var de = original(g[a], v)
      var para = texto(de, marca)
      g[a] = { de: de, para: para }
      atributos.set(el, g)
      if (v !== para) el.setAttribute(a, para)
    }
    if (el.nodeName === 'A' && (el.hasAttribute('href') || hrefs.has(el))) noLink(el)
  }

  function noLink(a) {
    var atual = a.getAttribute('href')
    var de = original(hrefs.get(a), atual)
    var chave = chaveDoLink(de, a)
    if (!chave) return
    var d = destino(chave, marca)
    var para = typeof d === 'string' ? d : de
    // Os termos ficam no meio de "Li e aceito os termos de uso": sem endereço,
    // o que sai é o link, e não a palavra.
    if (chave === 'terms' && d === false) para = null
    hrefs.set(a, { de: de, para: para })
    if (para === null) a.removeAttribute('href')
    else if (atual !== para) a.setAttribute('href', para)
    if (chave !== 'terms') esconder(a, d === false)
  }

  function percorrer(raiz) {
    if (raiz.nodeType === 3) { noTexto(raiz); return }
    if (raiz.nodeType !== 1 || fora(raiz)) return
    noElemento(raiz)
    // 5 = elementos + textos (NodeFilter.SHOW_ELEMENT | SHOW_TEXT)
    var w = doc.createTreeWalker(raiz, 5)
    var n
    while ((n = w.nextNode())) { if (n.nodeType === 3) noTexto(n); else noElemento(n) }
  }

  // ---- os observadores ----

  var DENTRO = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS.concat('href') }
  var dentro = new win.MutationObserver(function (lista) {
    for (var i = 0; i < lista.length; i++) {
      var m = lista[i]
      if (m.type === 'childList') for (var j = 0; j < m.addedNodes.length; j++) percorrer(m.addedNodes[j])
      else if (m.type === 'characterData') noTexto(m.target)
      else noElemento(m.target)
    }
  })

  function nossos(no) {
    if (no.nodeType !== 1) return []
    var l = Array.prototype.slice.call(no.querySelectorAll(op.seletor))
    if (no.matches(op.seletor)) l.unshift(no)
    return l
  }
  var vistos = new win.WeakSet()
  function acompanhar(el) {
    if (!vistos.has(el)) { vistos.add(el); dentro.observe(el, DENTRO) }
    percorrer(el)
  }
  // Na página do CRM, de fora só interessa saber quando nasce um elemento nosso:
  // observar texto e atributo da página inteira pesaria no app do cliente.
  var chegada = op.seletor ? new win.MutationObserver(function (lista) {
    for (var i = 0; i < lista.length; i++) {
      for (var j = 0; j < lista[i].addedNodes.length; j++) nossos(lista[i].addedNodes[j]).forEach(acompanhar)
    }
  }) : null

  function aplicar() {
    if (!op.seletor) percorrer(doc.documentElement)
    else nossos(doc.documentElement).forEach(acompanhar)
  }

  // Um botão nosso que abre a página de cadastro ou de acesso, no CRM.
  function aoClicar(ev) {
    var b = ev.target && ev.target.closest && ev.target.closest('button')
    var d = b && botoes.has(b) ? destino(botoes.get(b), marca) : null
    if (typeof d !== 'string') return
    ev.preventDefault()
    ev.stopImmediatePropagation()
    win.open(d, '_blank', 'noopener')
  }

  var ligado = false
  var abrirDeFabrica = null
  function ligar() {
    if (ligado) return
    ligado = true
    if (chegada) {
      chegada.observe(doc.documentElement, { childList: true, subtree: true })
      doc.addEventListener('click', aoClicar, true)
    } else {
      dentro.observe(doc.documentElement, DENTRO)
      // O menu do webphone abre os canais por window.open. Só no documento do
      // webphone, que é nosso: na página do CRM o window é do cliente.
      abrirDeFabrica = win.open
      win.open = function (url) {
        var d = destino(chaveDoLink(url), marca)
        if (d === false) return null
        var args = Array.prototype.slice.call(arguments)
        if (typeof d === 'string') args[0] = d
        return abrirDeFabrica.apply(win, args)
      }
    }
  }

  return {
    texto: texto,
    chaveDoLink: chaveDoLink,
    /** Troca a marca (ou põe a primeira). `null` devolve tudo ao de fábrica. */
    trocar: function (nova) {
      marca = nova || null
      if (marca) ligar()
      if (ligado) aplicar()
    },
    parar: function () {
      marca = null
      if (!ligado) return
      aplicar()
      ligado = false
      dentro.disconnect()
      if (chegada) { chegada.disconnect(); doc.removeEventListener('click', aoClicar, true) }
      if (abrirDeFabrica) { win.open = abrirDeFabrica; abrirDeFabrica = null }
      vistos = new win.WeakSet()
    }
  }
}

const semDom = motorDaMarca(null)

/**
 * Uma frase com a marca do cliente no lugar da nossa.
 * @param {string} texto
 * @param {{nome: string|null, artigo: 'o'|'a', textos?: Record<string,string>}} marca
 */
export const trocarMarca = (texto, marca) => semDom.texto(texto, marca)

/** A chave de `branding.links` que manda num endereço nosso, ou null. */
export const chaveDoLink = (url, el) => semDom.chaveDoLink(url, el)

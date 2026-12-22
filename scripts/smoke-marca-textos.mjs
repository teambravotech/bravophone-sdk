// White-label dos textos e dos links (src/marca-textos.js): nada do que aparece
// na tela pode continuar citando o BCVOZ, e nada do que é do CRM pode mudar.
//
// A VARREDURA é a parte que segura o futuro: toda frase com "BCVOZ" que existir
// no código sincronizado da extensão passa pela troca. Uma frase nova, com uma
// preposição que a troca não conhece, reprova aqui no dia do sync.
//
//   node scripts/smoke-marca-textos.mjs

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { motorDaMarca, trocarMarca, chaveDoLink } from '../src/marca-textos.js'
import { normalizarMarca, marcaNaTela, nomeDaChave, cssDaMarcaNoCrm, cssDaMarca, SELETOR_NO_CRM, soNoSrcdoc } from '../src/marca.js'
import { buildSrcdoc } from '../src/srcdoc.js'
import { comNomeDaChave, PONTOS } from './nome-da-chave.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = join(ROOT, 'host')
let pass = 0, fail = 0
const check = (nome, ok, extra) => {
  if (ok) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}
const marcaDe = (b) => marcaNaTela(normalizarMarca(b))
const O = marcaDe({ name: 'Acme' }), A = marcaDe({ name: 'Acme Voz', article: 'a' }), VAZIA = marcaDe({ name: '' })

console.log('\n▸ a frase com o nome e o artigo do cliente')
for (const [de, o, a, vazia] of [
  ['Entrar no BCVOZ', 'Entrar no Acme', 'Entrar na Acme Voz', 'Entrar no webphone'],
  ['Conectando a DataCrazy ao BCVOZ', 'Conectando a DataCrazy ao Acme', 'Conectando a DataCrazy à Acme Voz', 'Conectando a DataCrazy ao webphone'],
  ['O BCVOZ não respondeu (erro ', 'O Acme não respondeu (erro ', 'A Acme Voz não respondeu (erro ', 'O webphone não respondeu (erro '],
  ['Autorizo o BCVOZ a criar uma chave de API ("BCVOZ")', 'Autorizo o Acme a criar uma chave de API ("Acme")', 'Autorizo a Acme Voz a criar uma chave de API ("Acme Voz")', 'Autorizo o webphone a criar uma chave de API ("Webphone")'],
  ['BCVOZ conectado pelo Juríchat', 'Acme conectado pelo Juríchat', 'Acme Voz conectada pelo Juríchat', 'Webphone conectado pelo Juríchat'],
  ['BCVOZ trocado para o seu usuário', 'Acme trocado para o seu usuário', 'Acme Voz trocada para o seu usuário', 'Webphone trocado para o seu usuário'],
  ['Entre no webphone do BCVOZ primeiro', 'Entre no webphone do Acme primeiro', 'Entre no webphone da Acme Voz primeiro', 'Entre no webphone primeiro'],
  ['Ligar pelo WhatsApp (BCVOZ) — escolher', 'Ligar pelo WhatsApp (Acme) — escolher', 'Ligar pelo WhatsApp (Acme Voz) — escolher', 'Ligar pelo WhatsApp — escolher'],
  ['Acesse seu webphone BCVOZ', 'Acesse seu webphone Acme', 'Acesse seu webphone Acme Voz', 'Acesse seu webphone'],
  ['Acessar Portal BCVoz', 'Acessar Portal Acme', 'Acessar Portal Acme Voz', 'Acessar Portal'],
  ['Estamos entrando no seu BCVOZ.', 'Estamos entrando no seu Acme.', 'Estamos entrando na sua Acme Voz.', 'Estamos entrando no seu webphone.'],
  ['dê o nome BCVOZ e clique', 'dê o nome Acme e clique', 'dê o nome Acme Voz e clique', 'dê o nome Webphone e clique'],
  ['BCVOZ · telefonia da sua equipe', 'Acme · telefonia da sua equipe', 'Acme Voz · telefonia da sua equipe', 'Webphone · telefonia da sua equipe'],
]) {
  check(de, trocarMarca(de, O) === o && trocarMarca(de, A) === a && trocarMarca(de, VAZIA) === vazia,
    [trocarMarca(de, O), trocarMarca(de, A), trocarMarca(de, VAZIA)].join(' | '))
}
check('não manda procurar o ícone de uma extensão que não existe',
  trocarMarca('abra o webphone (ícone da extensão BCVOZ) e entre', O) === 'abra o webphone e entre')
check('sem marca, a frase é a de fábrica', trocarMarca('Entrar no BCVOZ', null) === 'Entrar no BCVOZ')
check('só cor ou só logotipo não mexem em texto', marcaDe({ palette: 'teal', logo: 'https://x.com/a.svg' }) === null)
check('"não" não é o artigo "o"', trocarMarca('Se não BCVOZ', A) === 'Se não Acme Voz')
check('nome com $ entra como está', trocarMarca('Entrar no BCVOZ', marcaDe({ name: 'A$&B' })) === 'Entrar no A$&B')

console.log('\n▸ uma frase escolhida pelo cliente')
{
  const m = marcaDe({ name: 'Acme', texts: { 'Entrar no BCVOZ': 'Ligar pela Acme', 'Portal Acme': 'Minha área', Conectar: 'Ativar' } })
  check('a frase original', trocarMarca('  Entrar no BCVOZ ', m) === '  Ligar pela Acme ')
  check('escrita já com o nome dele', trocarMarca('Portal BCVOZ', m) === 'Minha área')
  check('uma que nem cita a marca', trocarMarca('Conectar', m) === 'Ativar')
  check('sem casar inteira, só a marca troca', trocarMarca('Entrar no BCVOZ agora', m) === 'Entrar no Acme agora')
  check('texts sem name vale sozinho', trocarMarca('Conectar', marcaDe({ texts: { Conectar: 'Ativar' } })) === 'Ativar' &&
    trocarMarca('Portal BCVOZ', marcaDe({ texts: { Conectar: 'Ativar' } })) === 'Portal BCVOZ')
}

console.log('\n▸ varredura: toda frase da extensão que cita a marca')
if (!existsSync(join(HOST, 'crm'))) check('host/ sincronizado', false, 'rode npm run sync')
else {
  const frases = new Map()
  const arquivos = ['popup.js', ...readdirSync(join(HOST, 'js')).filter((f) => /^bravophone-.*\.js$/.test(f)).map((f) => 'js/' + f),
    ...readdirSync(join(HOST, 'crm')).map((f) => 'crm/' + f)]
  for (const rel of arquivos) {
    const js = readFileSync(join(HOST, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const m of js.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*?BCV(?:OZ|oz)(?:\\.|(?!\1)[^\\\n])*?)\1/g)) {
      // Rótulo de console, e código que ficou entre duas aspas de literais vizinhos.
      if (/^\[?BCVOZ [A-Z]|^\[BCVOZ|\bLOGO_BCVOZ|API_BCVOZ|__bcvoz/.test(m[2])) continue
      frases.set(m[2].replace(/\\(["'])/g, '$1').replace(/<[^>]*>/g, ''), rel)
    }
  }
  for (const [k, v] of Object.entries(JSON.parse(readFileSync(join(HOST, '_locales/pt_BR/messages.json'), 'utf8').replace(/^\uFEFF/, '')))) {
    if (/BCV/.test(v.message)) frases.set(v.message, '_locales ' + k)
  }
  check('achou as frases', frases.size > 60, frases.size)
  for (const [nome, m] of [['nome masculino', O], ['nome feminino', A], ['sem nome', VAZIA]]) {
    const ruins = [...frases].filter(([f]) => /BCV/i.test(trocarMarca(f, m)))
    check(`${nome}: nenhuma sobra (${frases.size} frases)`, !ruins.length, ruins.map(([f, r]) => r + ': ' + f).slice(0, 3).join(' | '))
  }
  const errados = [...frases].map(([f]) => trocarMarca(f, A)).filter((t) => /(^|[^A-Za-zÀ-ÿ])(no|do|ao|pelo|o) (sua )?Acme/i.test(t))
  check('nome feminino: nenhum artigo masculino antes dele', !errados.length, errados.slice(0, 3).join(' | '))
  const tortos = [...frases].map(([f]) => trocarMarca(f, VAZIA)).filter((t) => / {2,}\S| [.,;:]|(^|[^A-Za-zÀ-ÿ])(no|do|ao|pelo)([.,;:…]|$)|""|\(\)/i.test(t))
  check('sem nome: nenhuma frase com buraco', !tortos.length, tortos.slice(0, 4).join(' | '))
}

console.log('\n▸ os links: qual chave manda em cada endereço nosso')
{
  const login = { closest: (s) => (s === '.login-screen' ? {} : null) }, outro = { closest: () => null }
  for (const [url, el, chave] of [
    ['https://pabx.teambravotech.com/', login, 'signup'], ['https://pabx.teambravotech.com', outro, 'portal'],
    ['https://bravotech.teambravotech.com/', login, 'portal'], ['https://bravotech.teambravotech.com/integrations/manager', outro, 'portal'],
    ['https://chat.whatsapp.com/LjeBNZDl45e36uFDRmmZpK', login, 'support'], ['https://wa.me/5511976018569', outro, 'support'],
    ['https://api.whatsapp.com/send?phone=554833328511&text=Oi', outro, 'sales'], ['https://speedtest.bravophone.com/', outro, 'speedtest'],
    ['https://pabx.bcvoz.com/termos.html', outro, 'terms'],
    ['https://wa.me/5511999999999', outro, null], ['https://chat.whatsapp.com/OUTRO', outro, null], ['https://crm.x/negocio/1', outro, null],
  ]) check(`${url} → ${chave}`, chaveDoLink(url, el) === chave, chaveDoLink(url, el))
  const comNome = normalizarMarca({ name: 'Acme', links: { support: 'https://wa.me/55' } })
  check('com name, o link nosso não informado sai', comNome.links.portal === false && comNome.links.terms === false && comNome.links.support === 'https://wa.me/55')
  check('sem name, fica', Object.keys(normalizarMarca({ logo: false }).links).length === 0)
  check('links: false tira todos, os novos também', Object.values(normalizarMarca({ links: false }).links).every((v) => v === false) &&
    Object.keys(normalizarMarca({ links: false }).links).length === 8)
  check('o aviso do hospedado não cita link que ninguém pediu', !soNoSrcdoc(normalizarMarca({ name: 'Acme' })).includes('links'))
}

// Um documento pequeno, com o que o motor usa. O de verdade é conferido no
// navegador; aqui se prova a regra: o que troca, o que fica, e a volta.
function documento() {
  const obs = []
  class No { constructor(t) { this.nodeType = t; this.childNodes = []; this.parentElement = null } }
  class Texto extends No {
    constructor(d) { super(3); this._d = d; this.nodeName = '#text' }
    get data() { return this._d }
    set data(v) { this._d = v; avisar({ type: 'characterData', target: this }) }
  }
  class El extends No {
    constructor(nome, attrs = {}, filhos = []) {
      super(1); this.nodeName = nome.toUpperCase(); this.attrs = { ...attrs }
      const st = {}; this.style = { st, setProperty: (k, v) => { st[k] = v }, removeProperty: (k) => { delete st[k] } }
      filhos.forEach((f) => { const n = typeof f === 'string' ? new Texto(f) : f; n.parentElement = this; this.childNodes.push(n) })
    }
    get isContentEditable() { return 'contenteditable' in this.attrs }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null }
    hasAttribute(k) { return k in this.attrs }
    setAttribute(k, v) { this.attrs[k] = String(v); avisar({ type: 'attributes', target: this, attributeName: k }) }
    removeAttribute(k) { delete this.attrs[k]; avisar({ type: 'attributes', target: this, attributeName: k }) }
    matches(s) { return s === '[id^="_bp"]' ? /^_bp/.test(this.attrs.id || '') : s === '.login-screen' ? this.attrs.class === 'login-screen' : this.nodeName === s.toUpperCase() }
    closest(s) { let e = this; while (e && !e.matches(s)) e = e.parentElement; return e }
    todos() { return this.childNodes.flatMap((c) => [c, ...(c.todos ? c.todos() : [])]) }
    querySelectorAll(s) { return this.todos().filter((c) => c.nodeType === 1 && c.matches(s)) }
    querySelector(s) { return this.querySelectorAll(s)[0] || null }
    append(n) { n.parentElement = this; this.childNodes.push(n); avisar({ type: 'childList', target: this, addedNodes: [n] }) }
  }
  const dentroDe = (raiz, n) => { let e = n; while (e) { if (e === raiz) return true; e = e.parentElement } return false }
  let fila = []
  function avisar(m) { fila.push(m) }
  /** Entrega as mudanças, como o navegador faz antes de pintar. Devolve quantas rodadas levou. */
  function assentar() {
    let voltas = 0
    while (fila.length && voltas < 20) {
      voltas++
      const lote = fila; fila = []
      for (const o of obs) {
        const meus = lote.filter((m) => o.alvos.some(([r, op]) => dentroDe(r, m.target) && op[m.type] &&
          (m.type !== 'attributes' || !op.attributeFilter || op.attributeFilter.includes(m.attributeName))))
        if (meus.length) o.cb(meus)
      }
    }
    return voltas
  }
  const html = new El('html', {}, [])
  const ouvintes = {}
  const abertos = []
  const win = {
    WeakMap, WeakSet, abertos,
    MutationObserver: class { constructor(cb) { this.o = { cb, alvos: [] }; obs.push(this.o) } observe(r, op) { this.o.alvos.push([r, op]) } disconnect() { this.o.alvos = [] } },
    open: (...a) => { abertos.push(a); return {} },
    document: {
      documentElement: html,
      addEventListener: (t, f) => { ouvintes[t] = f }, removeEventListener: (t) => { delete ouvintes[t] },
      createTreeWalker: (r) => { const l = r.todos ? r.todos() : []; let i = 0; return { nextNode: () => l[i++] || null } },
    },
  }
  return { win, html, El, assentar, clicar: (el) => { let parou = false; ouvintes.click?.({ target: el, preventDefault() { parou = true }, stopImmediatePropagation() {} }); return parou } }
}
const txt = (el) => el.todos().filter((n) => n.nodeType === 3).map((n) => n.data).join('')

console.log('\n▸ na página do CRM: só os nossos elementos')
{
  const { win, html, El, assentar, clicar } = documento()
  const conversa = new El('p', { title: 'BCVOZ' }, ['O cliente escreveu: BCVOZ'])
  const botao = new El('button', { id: '_bp_zpro_wa', title: 'Ligar pelo WhatsApp (BCVOZ)' }, ['Ligar'])
  html.append(new El('body', {}, [conversa, botao])); assentar()
  const m = motorDaMarca(win, { seletor: SELETOR_NO_CRM })
  m.trocar(A); assentar()
  check('a dica do nosso botão troca', botao.getAttribute('title') === 'Ligar pelo WhatsApp (Acme Voz)', botao.getAttribute('title'))
  check('a conversa do CRM não muda', txt(conversa) === 'O cliente escreveu: BCVOZ' && conversa.getAttribute('title') === 'BCVOZ')
  const criar = new El('button', {}, ['Criar conta no BCVOZ'])
  const aviso = new El('div', { id: '_bpCrmAviso' }, [new El('div', {}, ['BCVOZ conectado pelo Sevix']), criar])
  html.childNodes[0].append(new El('div', {}, [aviso])); assentar()
  check('um aviso que nasce depois já troca', txt(aviso).startsWith('Acme Voz conectada pelo Sevix'), txt(aviso))
  check('sem link de cadastro, o botão que abre o nosso some', criar.style.st.display === 'none')
  m.trocar(marcaDe({ name: 'Nova', links: { signup: 'https://acme.com/criar' } })); assentar()
  check('trocar de novo parte do original', txt(aviso).startsWith('Nova conectado pelo Sevix'), txt(aviso))
  check('com o link, o botão volta e abre o do cliente', !criar.style.st.display && clicar(criar) && win.abertos[0][0] === 'https://acme.com/criar')
  aviso.childNodes[0].childNodes[0].data = 'O BCVOZ não respondeu'
  check('o texto que o núcleo reescreve troca, sem laço', assentar() <= 3 && txt(aviso).startsWith('O Nova não respondeu'), txt(aviso))
  m.trocar(null); assentar()
  check('sem marca, tudo volta ao de fábrica', txt(aviso).startsWith('O BCVOZ não respondeu') && botao.getAttribute('title') === 'Ligar pelo WhatsApp (BCVOZ)')
  check('window.open da página é o dela', win.open('https://wa.me/5511976018569') && win.abertos.at(-1)[0] === 'https://wa.me/5511976018569')
}

console.log('\n▸ dentro do webphone: tudo, menos o que a pessoa digita')
{
  const { win, html, El, assentar } = documento()
  win.__bpMessages = { talkToSupportTeam: { message: 'WhatsApp Suporte' }, accessPortal: { message: 'Acessar Portal BCVoz' } }
  const link = new El('a', { href: 'https://wa.me/5511976018569' }, ['Clique aqui'])
  const termos = new El('a', { href: 'https://pabx.bcvoz.com/termos.html', class: 'bpo-termos' }, ['termos de uso'])
  const deles = new El('a', { href: 'https://crm.x/negocio/1' }, ['Abrir negócio'])
  const linha = new El('div', {}, [new El('div', {}, ['WhatsApp Suporte']), new El('button', {}, [])])
  const area = new El('textarea', { placeholder: 'x' }, ['BCVOZ']), nota = new El('div', { contenteditable: '' }, ['BCVOZ'])
  html.append(new El('body', {}, [new El('p', {}, ['Acesse seu webphone BCVOZ']), link, termos, deles, linha, area, nota])); assentar()
  const m = motorDaMarca(win)
  m.trocar(O); assentar()
  check('o texto troca', txt(html).startsWith('Acesse seu webphone Acme'))
  check('o que a pessoa digita não', txt(area) === 'BCVOZ' && txt(nota) === 'BCVOZ')
  check('sem suporte informado, o link e a linha do menu somem', link.style.st.display === 'none' && linha.style.st.display === 'none')
  check('os termos perdem o endereço e ficam na frase', termos.getAttribute('href') === null && !termos.style.st.display && txt(termos) === 'termos de uso')
  check('link que não é nosso fica', deles.getAttribute('href') === 'https://crm.x/negocio/1' && !deles.style.st.display)
  check('window.open para o nosso suporte não abre', win.open('https://wa.me/5511976018569', '_blank') === null && !win.abertos.length)
  m.trocar(marcaDe({ name: 'Acme', links: { support: 'https://wa.me/55', terms: 'https://acme.com/termos' } })); assentar()
  check('com os endereços dele, voltam apontando para ele', link.getAttribute('href') === 'https://wa.me/55' && !link.style.st.display &&
    !linha.style.st.display && termos.getAttribute('href') === 'https://acme.com/termos')
  win.open('https://wa.me/5511976018569', '_blank')
  check('e o window.open também', win.abertos.at(-1).join() === 'https://wa.me/55,_blank')
  m.parar(); assentar()
  check('parar devolve os endereços e o window.open', link.getAttribute('href') === 'https://wa.me/5511976018569' && !!win.open('https://wa.me/5511976018569') &&
    win.abertos.at(-1)[0] === 'https://wa.me/5511976018569')
}

console.log('\n▸ o motor viaja no srcdoc, antes do bundle')
{
  const html = buildSrcdoc({ version: '0', parentOrigin: 'https://x.com', marca: normalizarMarca({ name: 'Ação', article: 'a' }) })
  const script = html.match(/<script>([\s\S]*?)<\\?\/script>/)[1]
  const doMotor = script.slice(script.indexOf('window.__bcvozMarca = ('), script.indexOf('window.__bcvozMarca.trocar('))
  check('ASCII puro, sem fechar a tag', doMotor.length > 1000 && /^[\x00-\x7f]*$/.test(doMotor) && !doMotor.includes('</'))
  check('instala antes do popup.js', html.indexOf('__bcvozMarca.trocar') > 0 && html.indexOf('__bcvozMarca.trocar') < html.indexOf('popup.js'))
  const { win, html: raiz, El, assentar } = documento()
  Object.assign(win, { addEventListener() {} })
  Object.assign(win.document, { createElement: () => ({}), head: { appendChild() {} }, querySelector: () => null })
  vm.runInNewContext(script, { window: win, document: win.document, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout: () => 0, Date, Number, JSON })
  raiz.append(new El('p', {}, ['Entrar no BCVOZ'])); assentar()
  check('e roda lá, com acento', txt(raiz) === 'Entrar na Ação', txt(raiz))
  check('sem branding, não instala nada', /"marcaNaTela":null/.test(buildSrcdoc({ version: '0', parentOrigin: 'https://x.com' })))
}

console.log('\n▸ símbolo, chave de API e telas novas')
{
  const css = (b) => cssDaMarcaNoCrm(normalizarMarca(b))
  check('icon entra no botão e no aviso', css({ icon: 'https://x.com/i.svg' }).split('https://x.com/i.svg').length === 3)
  check('sem icon, o titleLogo serve', css({ titleLogo: 'https://x.com/t.svg' }).includes('t.svg'))
  check('só o nome: o nosso símbolo some, com o traço', /bp-lc-div/.test(css({ name: 'Acme' })) && /display:none/.test(css({ name: 'Acme' })))
  check('só a cor: o símbolo fica', css({ palette: 'teal' }) === '')
  check('a tela de contas acompanha o login', cssDaMarca(normalizarMarca({ logo: 'https://x.com/a.svg' })).includes('.bpc-logo img{content:url("https://x.com/a.svg")'))
  check('sem canal nenhum, o menu flutuante some', cssDaMarca(normalizarMarca({ name: 'Acme' })).includes('.fab-container{display:none') &&
    !cssDaMarca(normalizarMarca({ name: 'Acme', links: { support: 'https://wa.me/55' } })).includes('.fab-container'))
  check('o nome da chave é o da marca', nomeDaChave(normalizarMarca({ name: 'Acme' })) === 'Acme' && nomeDaChave(normalizarMarca({ name: '' })) === 'Webphone')
  check('sem nome, é o de fábrica', nomeDaChave(null) === null && nomeDaChave(normalizarMarca({ palette: 'teal' })) === null)

  const achar = (nomeNaPagina, nomeDaApi) => vm.runInNewContext(PONTOS['content-script-bravochat.js'][0][1],
    { window: { __bcvozNomeDaChave: nomeNaPagina }, a: { name: nomeDaApi } })
  check('BravoChat: reaproveita a chave dele e a antiga "BCVOZ"', achar('Acme', 'acme ') && achar('Acme', 'BCVOZ') && achar(undefined, 'BCVOZ'))
  check('e não uma de outro', !achar('Acme', 'Outra') && !achar('Acme', '') && !achar(undefined, 'Acme'))
  let erro = ''
  try { comNomeDaChave('content-script-zpro.js', 'var NOME = 1') } catch (e) { erro = e.message }
  check('a extensão mudou a linha: o sync para', /esperava 1/.test(erro))
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

// Os botões "Ligar pelo WhatsApp" e "Ligar convencional" (src/botoes.js).
//
// POR QUE EXISTE: o botão é o que a pessoa clica, e o erro dele é caro e
// calado — ligar pelo número de outro canal, ou não ligar e não dizer nada.
// Este arquivo monta os botões numa página falsa, com um webphone falso, e
// prende: o tipo de cada botão, o apagado sem número/telefone, a escolha pelo
// canal, o menu quando não há decisão, a escolha guardada, o clique direito e
// o remover.

const { criarBotoes, CHAVE_CANAIS, telefoneDiscavel, canalNormalizado } = await import('../src/botoes.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}
const assentar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }

/** O mínimo de DOM que os botões usam. */
function paginaFalsa() {
  const ouvintesDoc = {}
  const el = (tag) => {
    const e = {
      tag, attrs: {}, filhos: [], pai: null, style: { cssText: '' }, ouvintes: {}, textContent: '', innerHTML: '', className: '', title: '', type: '',
      setAttribute(k, v) { this.attrs[k] = String(v) },
      getAttribute(k) { return this.attrs[k] ?? null },
      appendChild(f) { f.pai = this; this.filhos.push(f); return f },
      remove() { if (this.pai) this.pai.filhos = this.pai.filhos.filter((x) => x !== this); this.pai = null },
      contains(x) { for (let n = x; n; n = n.pai) if (n === this) return true; return false },
      addEventListener(t, fn) { (this.ouvintes[t] = this.ouvintes[t] || []).push(fn) },
      getBoundingClientRect() { return { bottom: 100, right: 400 } },
      disparar(t) { const ev = { preventDefault() {}, stopPropagation() {} }; (this.ouvintes[t] || []).forEach((fn) => fn(ev)) },
    }
    return e
  }
  const body = el('body')
  const doc = {
    body,
    createElement: el,
    querySelector: () => null,
    addEventListener(t, fn) { (ouvintesDoc[t] = ouvintesDoc[t] || []).push(fn) },
    removeEventListener(t, fn) { ouvintesDoc[t] = (ouvintesDoc[t] || []).filter((x) => x !== fn) },
  }
  return { doc, body, el }
}
function armazemFalso() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }
}
function webphoneFalso(routes, selecionada = null) {
  const w = { escolhidas: [], ligacoes: [], mostrou: 0, falhaRotas: false }
  w.rotas = async () => { if (w.falhaRotas) throw new Error('sem login'); return { routes, selected: selecionada } }
  w.escolherRota = async (id) => { w.escolhidas.push(String(id)) }
  w.ligar = async (n, meta) => { w.ligacoes.push({ n, meta }) }
  w.mostrar = () => { w.mostrou++ }
  return w
}
const ROTAS = [
  { id: '10', name: 'WAVOIP 1', host: 'sip.wavoip.com' },
  { id: '11', name: 'Numero_final_7183', host: 'sip.wavoip.com' },
  { id: '20', name: 'Bina SP', host: 'sip.operadora.com.br' },
]
const botoesDe = (alvo) => {
  const caixa = alvo.filhos[0]
  const [wa, cv] = caixa.filhos
  return { caixa, wa, cv }
}

console.log('\n▸ as peças puras')
check('telefone: só dígitos, com 8 ou mais', telefoneDiscavel('+55 (11) 99999-0000') === '5511999990000' && telefoneDiscavel('123') === null && telefoneDiscavel(null) === null)
check('canal: aceita nome/name e phone/telefone', JSON.stringify(canalNormalizado({ id: 7, name: 'API', phone: '55' })) === '{"id":"7","nome":"API","telefone":"55"}')
check('canal sem id usa o nome como chave', canalNormalizado({ nome: 'LIA' }).id === 'LIA')
check('canal vazio é null', canalNormalizado({}) === null && canalNormalizado(null) === null)

console.log('\n▸ montar')
{
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  const w = webphoneFalso(ROTAS)
  const eventos = []
  const b = criarBotoes({ alvo, opcoes: { telefone: '5583999990000' }, gateway: 'zpro', webphone: w, emit: (e, d) => eventos.push([e, d]), doc, armazem: armazemFalso() })
  await assentar()
  const { caixa, wa, cv } = botoesDe(alvo)
  check('dois botões dentro do elemento', caixa && wa.attrs['data-bcvoz-tipo'] === 'whatsapp' && cv.attrs['data-bcvoz-tipo'] === 'convencional')
  check('os dois ativos (há número dos dois tipos)', wa.attrs['aria-disabled'] === 'false' && cv.attrs['aria-disabled'] === 'false')
  b.remover()
  check('remover tira os botões', alvo.filhos.length === 0)
}
{
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  criarBotoes({ alvo, opcoes: { telefone: '5583999990000', classe: 'btn-crm', rotulos: true }, gateway: 'x', webphone: webphoneFalso([ROTAS[2]]), emit() {}, doc, armazem: armazemFalso() })
  await assentar()
  const { wa, cv } = botoesDe(alvo)
  check('sem número de WhatsApp, o botão dele apaga com o motivo', wa.attrs['aria-disabled'] === 'true' && /WhatsApp/.test(wa.title) && cv.attrs['aria-disabled'] === 'false')
  check('a classe do CRM entra no lugar do estilo padrão', wa.className === 'btn-crm' && wa.style.cssText === '')
  check('rotulos põe o texto ao lado do ícone', /Ligar pelo WhatsApp/.test(wa.innerHTML))
}
{
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  criarBotoes({ alvo, opcoes: {}, gateway: 'x', webphone: webphoneFalso(ROTAS), emit() {}, doc, armazem: armazemFalso() })
  await assentar()
  const { wa } = botoesDe(alvo)
  check('sem telefone, os dois apagam', wa.attrs['aria-disabled'] === 'true' && /Sem telefone/.test(wa.title))
}
{
  let erro = null
  try { criarBotoes({ alvo: '#nada', opcoes: {}, gateway: 'x', webphone: webphoneFalso([]), emit() {}, doc: paginaFalsa().doc }) } catch (e) { erro = e }
  check('seletor que não acha nada é erro na hora', erro && /#nada/.test(erro.message))
}

console.log('\n▸ clicar')
{
  // O canal "API - 7183": o número terminado em 7183 é o da conversa.
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  const w = webphoneFalso(ROTAS)
  const eventos = []
  criarBotoes({ alvo, opcoes: { telefone: '55 83 99999-0000', nome: 'Maria', canal: { id: 'c1', nome: 'API - 7183' } }, gateway: 'zpro', webphone: w, emit: (e, d) => eventos.push([e, d]), doc, armazem: armazemFalso() })
  await assentar()
  botoesDe(alvo).wa.disparar('click')
  await assentar()
  check('WhatsApp: escolhe o número do canal e liga por ele', w.escolhidas.join() === '11' && w.ligacoes[0] && w.ligacoes[0].n === '5583999990000', w.escolhidas.join())
  check('a ligação leva o nome e o CRM', w.ligacoes[0].meta.name === 'Maria' && w.ligacoes[0].meta.gateway === 'zpro')
  check('mostra o webphone', w.mostrou === 1)
  const lig = eventos.find(([e]) => e === 'crm:ligar')
  check('emite crm:ligar com a rota', lig && lig[1].rota.id === '11' && lig[1].rota.whatsapp === true)
  botoesDe(alvo).cv.disparar('click')
  await assentar()
  check('convencional: o único do tipo', w.escolhidas.at(-1) === '20')
}
{
  // Dois números de WhatsApp e nenhum casa com o canal: quem decide é a pessoa.
  const { doc, body, el } = paginaFalsa()
  const alvo = el('div')
  const w = webphoneFalso(ROTAS)
  const loja = armazemFalso()
  criarBotoes({ alvo, opcoes: { telefone: '5583999990000', canal: { id: 'c9', nome: 'Outro canal' } }, gateway: 'jurichat', webphone: w, emit() {}, doc, armazem: loja })
  await assentar()
  botoesDe(alvo).wa.disparar('click')
  await assentar()
  const menu = body.filhos.find((f) => f.attrs['data-bcvoz-menu'] === 'whatsapp')
  check('sem decisão, abre o menu com os números do tipo', menu && menu.filhos.filter((f) => f.attrs['data-bcvoz-rota']).length === 2 && w.ligacoes.length === 0)
  menu.filhos.find((f) => f.attrs['data-bcvoz-rota'] === '10').disparar('click')
  await assentar()
  check('a escolha liga', w.escolhidas.join() === '10' && w.ligacoes.length === 1)
  check('e fica guardada para o canal', JSON.parse(loja.getItem(CHAVE_CANAIS))['c9|whatsapp'] === '10')
  check('o menu fecha', !body.filhos.includes(menu))
  botoesDe(alvo).wa.disparar('click')
  await assentar()
  check('o próximo clique usa a escolha guardada, sem menu', w.escolhidas.at(-1) === '10' && w.ligacoes.length === 2 && !body.filhos.some((f) => f.attrs['data-bcvoz-menu']))
  botoesDe(alvo).wa.disparar('contextmenu')
  await assentar()
  check('o clique direito abre o menu mesmo com escolha guardada', body.filhos.some((f) => f.attrs['data-bcvoz-menu'] === 'whatsapp'))
}
{
  // Aleatório: sorteia sem repetir o anterior, e não guarda nada.
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  const w = webphoneFalso(ROTAS, { id: '10' })
  const loja = armazemFalso()
  criarBotoes({ alvo, opcoes: { telefone: '5583999990000', modo: 'aleatorio', canal: { id: 'c1' } }, gateway: 'x', webphone: w, emit() {}, doc, armazem: loja, sortear: () => 0 })
  await assentar()
  botoesDe(alvo).wa.disparar('click')
  await assentar()
  check('aleatório não repete o número da ligação anterior', w.escolhidas.join() === '11')
  check('e não guarda escolha', loja.getItem(CHAVE_CANAIS) === null)
}
{
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  const w = webphoneFalso(ROTAS)
  w.falhaRotas = true
  const eventos = []
  criarBotoes({ alvo, opcoes: { telefone: '5583999990000' }, gateway: 'x', webphone: w, emit: (e, d) => eventos.push([e, d]), doc, armazem: armazemFalso() })
  await assentar()
  const { wa } = botoesDe(alvo)
  check('webphone sem login: botões ficam ativos (o clique tenta de novo)', wa.attrs['aria-disabled'] === 'false')
  wa.disparar('click')
  await assentar()
  check('e o clique avisa, sem ligar', w.ligacoes.length === 0 && eventos.some(([e, d]) => e === 'error' && /não está logado/.test(d.message)))
}
{
  const { doc, el } = paginaFalsa()
  const alvo = el('div')
  const w = webphoneFalso(ROTAS)
  const b = criarBotoes({ alvo, opcoes: { telefone: '5583999990000' }, gateway: 'x', webphone: w, emit() {}, doc, armazem: armazemFalso() })
  await assentar()
  b.atualizar({ telefone: '5511988887777', canal: { id: 'c1', nome: 'Bina SP' } })
  botoesDe(alvo).cv.disparar('click')
  await assentar()
  check('atualizar troca a conversa: o próximo clique liga para o novo telefone', w.ligacoes[0] && w.ligacoes[0].n === '5511988887777')
  b.remover()
  botoesDe({ filhos: [{ filhos: [] }] })
  check('depois de remover, nada sobra no elemento', alvo.filhos.length === 0)
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

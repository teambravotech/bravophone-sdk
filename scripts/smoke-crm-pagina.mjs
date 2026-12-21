// O `chrome` da página do CRM (src/crm/pagina.js): o que o núcleo da extensão
// pede ao Chrome, respondido pelo SDK.
//
// POR QUE EXISTE: o núcleo e os adaptadores rodam como vieram da extensão. Se o
// substituto responder diferente do Chrome — um get que não devolve o padrão,
// um onChanged que não dispara, um addContact que liga sem a rota escolhida —
// o defeito aparece longe, como "o botão liga pelo número errado" ou "entrou no
// CRM e o webphone continuou no login". Este arquivo prende cada resposta.

const { criarChromeDaPagina, ehHostWhatsapp, PREFIXO } = await import('../src/crm/pagina.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}
const assentar = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)) }

function armazemFalso() {
  const m = new Map()
  return {
    get length() { return m.size },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    m,
  }
}
function janelaFalsa() {
  const ouv = new Set()
  return {
    addEventListener: (t, fn) => { if (t === 'storage') ouv.add(fn) },
    removeEventListener: (t, fn) => { if (t === 'storage') ouv.delete(fn) },
    disparar: (e) => ouv.forEach((fn) => fn(e)),
    ouvintes: () => ouv.size,
  }
}
function webphoneFalso() {
  const w = { escolhidas: [], ligacoes: [], mostrou: 0 }
  w.rotas = async () => ({
    routes: [
      { id: '10', name: 'WAVOIP 1', host: 'sip.wavoip.com', prefix: '10', user: 'tok-a' },
      { id: '20', name: 'Bina SP', host: 'sip.operadora.com.br', prefix: '20' },
    ],
    selected: { id: '20' },
  })
  w.escolherRota = async (id) => { w.escolhidas.push(String(id)) }
  w.ligar = async (n, meta) => { w.ligacoes.push({ n, meta }) }
  w.mostrar = () => { w.mostrou++ }
  return w
}
function montar(extra = {}) {
  const armazem = armazemFalso(), janela = janelaFalsa(), webphone = webphoneFalso(), eventos = []
  const chrome = criarChromeDaPagina({
    armazem, janela, webphone, base: 'https://cdn.x/host/', versao: '0.10.0',
    emit: (e, d) => eventos.push([e, d]), ...extra,
  })
  return { chrome, armazem, janela, webphone, eventos }
}

console.log('\n▸ storage: o mesmo lugar do webphone')
{
  const { chrome, armazem } = montar()
  await chrome.storage.local.set({ bravophoneVxToken: 'vx1', bravophoneWebphoneLoggedIn: true })
  check('grava com o prefixo do shim do webphone (bp.local.)', armazem.getItem(PREFIXO + 'local.bravophoneVxToken') === '"vx1"')
  const r = await chrome.storage.local.get(['bravophoneVxToken', 'naoExiste'])
  check('get devolve só o que existe', JSON.stringify(r) === '{"bravophoneVxToken":"vx1"}', JSON.stringify(r))
  const comPadrao = await chrome.storage.local.get({ naoExiste: 7, bravophoneVxToken: 'x' })
  check('get com objeto usa os padrões', comPadrao.naoExiste === 7 && comPadrao.bravophoneVxToken === 'vx1')
  let viaCallback = null
  chrome.storage.local.get('bravophoneWebphoneLoggedIn', (x) => { viaCallback = x })
  check('callback, como a API do Chrome', viaCallback && viaCallback.bravophoneWebphoneLoggedIn === true)
  await chrome.storage.sync.set({ bravophoneRememberEmail: 'a@b.c' })
  check('sync tem a área dele', armazem.getItem('bp.sync.bravophoneRememberEmail') === '"a@b.c"')
  await chrome.storage.local.remove(['bravophoneVxToken'])
  check('remove apaga', armazem.getItem('bp.local.bravophoneVxToken') === null)
  const tudo = await chrome.storage.local.get(null)
  check('get(null) traz a área inteira', Object.keys(tudo).join() === 'bravophoneWebphoneLoggedIn')
}

console.log('\n▸ onChanged nos dois sentidos')
{
  const { chrome, janela } = montar()
  const vistos = []
  chrome.storage.onChanged.addListener((mudou, area) => vistos.push([area, mudou]))
  await chrome.storage.local.set({ bravophoneVxToken: 'vx2' })
  check('gravação daqui avisa daqui', vistos.length === 1 && vistos[0][0] === 'local' && vistos[0][1].bravophoneVxToken.newValue === 'vx2')
  // O webphone (iframe, outro documento) gravou: chega pelo evento storage.
  janela.disparar({ key: 'bp.local.bravophoneWebphoneLoggedIn', oldValue: null, newValue: 'false' })
  check('gravação do webphone chega pelo evento storage', vistos.length === 2 &&
    vistos[1][0] === 'local' && vistos[1][1].bravophoneWebphoneLoggedIn.newValue === false &&
    !('oldValue' in vistos[1][1].bravophoneWebphoneLoggedIn))
  janela.disparar({ key: 'outraCoisa', newValue: '1' })
  janela.disparar({ key: null })
  check('chave de fora (ou clear) não avisa', vistos.length === 2)
  chrome.desligar()
  check('desligado: para de ouvir', janela.ouvintes() === 0 && chrome.runtime.id === undefined)
}

console.log('\n▸ runtime')
{
  const { chrome } = montar()
  check('id presente enquanto vivo (o núcleo pergunta)', chrome.runtime.id === 'bcvoz-sdk')
  check('getURL aponta para o host/ do CDN', chrome.runtime.getURL('images/fluxojuridico-logo.svg') === 'https://cdn.x/host/images/fluxojuridico-logo.svg' &&
    chrome.runtime.getURL('/images/a.png') === 'https://cdn.x/host/images/a.png')
  check('getManifest dá a versão', chrome.runtime.getManifest().version === '0.10.0')
}

console.log('\n▸ addContact: liga pela rota que o núcleo escolheu')
{
  const { chrome, webphone, eventos } = montar()
  await chrome.storage.local.set({ bravophoneSelectedRoute: '10' })
  let resp = null
  chrome.runtime.sendMessage({ method: 'addContact', payload: { gateway: 'zpro', data: { name: 'Maria', phone: '5583999990000', numbers: [{ number: '5583999990000' }], company: 'Z-PRO' } } }, (r) => { resp = r })
  await assentar()
  check('escolhe a rota antes de ligar', webphone.escolhidas.join() === '10')
  check('liga para o telefone, com nome e CRM', webphone.ligacoes[0] && webphone.ligacoes[0].n === '5583999990000' &&
    webphone.ligacoes[0].meta.name === 'Maria' && webphone.ligacoes[0].meta.gateway === 'zpro')
  check('mostra o webphone', webphone.mostrou === 1)
  check('responde ok ao núcleo', resp && resp.ok === true)
  check('emite crm:ligar', eventos.some(([e, d]) => e === 'crm:ligar' && d.rota === '10' && d.tipo === 'zpro'))
}
{
  const { chrome, webphone } = montar()
  const r = await chrome.runtime.sendMessage({ method: 'addContact', payload: { data: { name: 'x' } } })
  check('sem telefone não liga', r.ok === false && webphone.ligacoes.length === 0)
}

console.log('\n▸ getRoutes: o formato do background da extensão')
{
  const { chrome } = montar()
  const r = await chrome.runtime.sendMessage({ method: 'bravophoneApiQuery', kind: 'getRoutes', internal: true, params: {} })
  const wa = r.data && r.data.find((x) => x.id === '10')
  const cv = r.data && r.data.find((x) => x.id === '20')
  check('ok com a lista', r.ok === true && r.data.length === 2)
  check('whatsapp pelo host da Wavoip', wa.whatsapp === true && cv.whatsapp === false)
  check('user da Wavoip vai junto (o status do aparelho é por ele)', wa.user === 'tok-a')
  check('sem escolha gravada, a selecionada é a do webphone', cv.selected === true && wa.selected === false)
  await chrome.storage.local.set({ bravophoneSelectedRoute: '10' })
  const r2 = await chrome.runtime.sendMessage({ method: 'bravophoneApiQuery', kind: 'getRoutes' })
  check('com escolha gravada, ela manda', r2.data.find((x) => x.id === '10').selected === true)
}
{
  const { chrome, webphone } = montar()
  webphone.rotas = async () => { throw new Error('sem login') }
  const r = await chrome.runtime.sendMessage({ method: 'bravophoneApiQuery', kind: 'getRoutes' })
  check('webphone sem login: ok false, sem estourar', r.ok === false && /sem login/.test(r.error))
}

console.log('\n▸ getWhatsappStatus')
{
  const pedidos = []
  const { chrome } = montar({ fetch: async (url) => { pedidos.push(url); return { ok: true, json: async () => ({ result: { status: 'open', phone: '5583998737183' } }) } } })
  const r = await chrome.runtime.sendMessage({ method: 'bravophoneApiQuery', kind: 'getWhatsappStatus', params: { user: 'tok a' } })
  check('pede a devices.wavoip.com pelo user', pedidos[0] === 'https://devices.wavoip.com/tok%20a/whatsapp/all_info')
  check('conectado quando open, com o telefone', r.ok && r.data.connected === true && r.data.phone === '5583998737183')
}
{
  const { chrome } = montar({ fetch: async () => { throw new TypeError('Failed to fetch') } })
  const r = await chrome.runtime.sendMessage({ method: 'bravophoneApiQuery', kind: 'getWhatsappStatus', params: { user: 'x' } })
  check('barrado pelo navegador: ok false (o núcleo segue sem status)', r.ok === false && /Failed to fetch/.test(r.error))
}
{
  const { chrome } = montar()
  const r = await chrome.runtime.sendMessage({ method: 'bravophoneApiQuery', kind: 'getHistory' })
  const r2 = await chrome.runtime.sendMessage({ method: 'qualquer' })
  check('consulta que o SDK não tem: ok false, com o nome', r.ok === false && /getHistory/.test(r.error) && r2.ok === false)
}

console.log('\n▸ o host da Wavoip')
check('wavoip.com e subdomínios', ehHostWhatsapp('sip.wavoip.com') && ehHostWhatsapp('wavoip.com:5060') && ehHostWhatsapp('sips://a.wavoip.com/x'))
check('parecido não conta', !ehHostWhatsapp('wavoip.com.evil.net') && !ehHostWhatsapp('notwavoip.com') && !ehHostWhatsapp(''))

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

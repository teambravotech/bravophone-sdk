// Verifica que a sessão é gravada exatamente onde o bundle a procura.
//
// Existe por causa de um bug real: o SDK gravava `vxToken`, e o bundle lê
// `bravophoneVxToken`. Nenhum dos dois lados conhecia a chave do outro, então
// a auto-autenticação nunca funcionou — o RouteSelector avisava "faça login
// pelo webphone", que é justamente o que ela existe para evitar.
//
// As chaves saem do bpSaveSession do popup.js. Se ele mudar, este teste falha
// antes do usuário descobrir.

import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { buildSrcdoc } = await import('../src/srcdoc.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}

/** Nomes exatos que o bpSaveSession do bundle grava. */
const CHAVES = [
  'bravophoneVxToken', 'bravophoneVxTokenExpiresAt', 'bravophoneSip',
  'bravophoneTenant', 'bravophoneRamal', 'bravophoneClienteId',
  'bravophoneRamaisUrl',
]

const SESSAO = {
  vxToken: 'vx-abc', expiresIn: 3600, sip: 'sip.exemplo.com',
  tenant: 'acme', ramal: '1001', clienteId: '42',
  ramaisUrl: 'https://pabx.teambravotech.com/api/ramais',
}

console.log('\nsessão — o srcdoc grava onde o bundle lê:')
{
  const html = buildSrcdoc({ version: '0.0.0', parentOrigin: 'https://x.com', session: SESSAO })
  for (const k of CHAVES) check(`grava ${k}`, html.includes(k))
  // O prefixo é como o chrome-shim mapeia chrome.storage.local: sem ele, o
  // bundle não enxerga nada do que foi gravado.
  check("usa o prefixo 'bp.local.'", html.includes("'bp.local.' + k"))
  check('não grava a chave errada (vxToken solto)',
    !/localStorage\.setItem\('bp\.local\.vxToken'/.test(html))
}

console.log('\nsessão — sem sessão não grava nada:')
{
  const html = buildSrcdoc({ version: '0.0.0', parentOrigin: 'https://x.com' })
  check('cfg.session vem null', /"session":null/.test(html))
}

console.log('\nsessão — o guest-bridge usa as mesmas chaves:')
{
  const bridge = await readFile(join(ROOT, 'host/shim/guest-bridge.js'), 'utf8')
  for (const k of CHAVES) check(`auth grava ${k}`, bridge.includes(k))
  // As chaves que o logout (e o BCVozHost.sair do host standalone) removem
  // moram em chavesSessao() — FUNÇÃO porque a porta standalone roda antes de
  // qualquer atribuição de `var` no arquivo. Todas as sete, e o remove usa ela.
  const corpo = (bridge.match(/function chavesSessao\(\)\s*\{([\s\S]*?)\n  \}/) || [])[1] || ''
  check('logout remove as mesmas chaves',
    CHAVES.every((k) => corpo.includes(`'${k}'`)) &&
    /storage\.local\.remove\(chavesSessao\(\)/.test(bridge),
    corpo ? 'faltou chave ou o remove não usa chavesSessao()' : 'chavesSessao() não encontrada')
  check('o host standalone expõe BCVozHost antes de sair',
    /window\.BCVozHost\s*=\s*\{[\s\S]*?entrarComSessao[\s\S]*?\n    return\n  \}/.test(bridge))
  check('e o BCVozHost NÃO desliga a troca de contas por padrão',
    /donoDaIdentidade === true\) window\.__bpContasDesligadas = true/.test(bridge))
  check('não grava a chave antiga',
    !/storage\.local\.set\(\{\s*vxToken/.test(bridge))
}

console.log('\nsessão — token novo não herda a validade do anterior:')
{
  // O caso que derrubava o login: o storage guarda a validade (já vencida) de
  // uma sessão antiga, e chega um token novo sem expiresIn. Pular o campo nulo
  // deixava a validade velha colada no token novo, e o bundle deslogava.
  const rodarSrcdoc = (session, inicial) => {
    const store = new Map(Object.entries(inicial))
    const localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    }
    const html = buildSrcdoc({ version: '0.0.0', parentOrigin: 'https://x.com', session })
    const script = html.match(/<script>([\s\S]*?)<\\?\/script>/)[1]
    vm.runInNewContext(script, { window: {}, localStorage, Date, Number, JSON })
    return store
  }
  const VELHA = { 'bp.local.bravophoneVxTokenExpiresAt': '1000' }

  const semValidade = rodarSrcdoc({ vxToken: 'novo' }, VELHA)
  check('sem expiresIn, a validade antiga é apagada',
    !semValidade.has('bp.local.bravophoneVxTokenExpiresAt'),
    semValidade.get('bp.local.bravophoneVxTokenExpiresAt'))
  check('e o token novo é gravado', semValidade.get('bp.local.bravophoneVxToken') === '"novo"')

  const comValidade = rodarSrcdoc({ vxToken: 'novo', expiresIn: 3600 }, VELHA)
  check('com expiresIn, a validade é renovada',
    Number(comValidade.get('bp.local.bravophoneVxTokenExpiresAt')) > Date.now())

  const fonteBridge = await readFile(join(ROOT, 'host/shim/guest-bridge.js'), 'utf8')
  check('o auth da ponte também apaga a validade antiga',
    /storage\.local\.remove\('bravophoneVxTokenExpiresAt'\)/.test(fonteBridge))

  // O TOKEN MORTO NÃO RESSUSCITA NO RELOAD. O webphone, ao tomar 401, avisa a
  // pessoa e recarrega para a tela de login — mas em srcdoc a sessão mora
  // dentro do próprio documento, reavaliado a cada carga. Sem esta guarda o
  // reload sobe "logado" com o token recusado, toma 401 de novo e repete o
  // aviso para sempre: a queixa original noutro invólucro.
  const MORTA = { 'bp:sessao:morta': 'vx-morto' }
  const recusado = rodarSrcdoc({ vxToken: 'vx-morto', sip: 'sip.exemplo.com' }, MORTA)
  check('token marcado como morto não é reinjetado',
    !recusado.has('bp.local.bravophoneVxToken'),
    recusado.get('bp.local.bravophoneVxToken'))
  const renovado = rodarSrcdoc({ vxToken: 'vx-novo', sip: 'sip.exemplo.com' }, MORTA)
  check('e a marca não atrapalha uma sessão nova',
    renovado.get('bp.local.bravophoneVxToken') === '"vx-novo"',
    renovado.get('bp.local.bravophoneVxToken'))

  // A outra metade do mesmo loop, no modo hospedado: ali a sessão volta pelo
  // comando `auth` no `ready`, e não pelo documento.
  const fonteWidget = await readFile(join(ROOT, 'src/widget.js'), 'utf8')
  check('o widget esquece a sessão expirada',
    /evento === 'session:expired'\)[\s\S]{0,700}sessaoAtual = null/.test(fonteWidget))
  check('e o aviso vindo do webphone passa pelo mesmo funil',
    /name === 'session:expired'\) \{ emitirSessao\(name, payload\); return \}/.test(fonteWidget))
}

console.log('\nsessão — o bundle do host realmente lê estas chaves:')
{
  // Confere contra a fonte da verdade: se o popup.js mudar os nomes, este
  // teste acusa em vez de deixar a integração quebrar em silêncio.
  const popup = join(ROOT, 'host/popup.js')
  if (!existsSync(popup)) {
    console.log('  · host/popup.js ausente (rode `npm run sync`) — pulando')
  } else {
    const js = await readFile(popup, 'utf8')
    for (const k of CHAVES) check(`popup.js referencia ${k}`, js.includes(k))
    // A ponte depende destes nomes para sair do login (sairDoLogin).
    for (const m of ['setIsLogged', 'clearUser', 'addUser', 'addExtension']) check(`popup.js tem a mutation ${m}`, js.includes(m + ':function(){return'))
    const rs = join(ROOT, 'host/js/bravophone-route-selector.js')
    if (existsSync(rs)) {
      check('o RouteSelector lê bravophoneVxToken',
        (await readFile(rs, 'utf8')).includes('bravophoneVxToken'))
    }
  }
}

console.log('\nsetAuth — com o webphone na tela de login, a pessoa entra:')
{
  // POR QUE EXISTE: o auth gravava a sessão e o ramal e respondia ok, mas a tela
  // continuava pedindo e-mail e senha: ela depende do `isLogged` do store
  // (22/12/2026). Aqui roda a ponte de verdade, com o store fazendo de Vuex.
  const PONTE = await readFile(join(ROOT, 'host/shim/guest-bridge.js'), 'utf8')
  const espera = (ms) => new Promise((r) => setTimeout(r, ms))
  const perfilOk = async () => new Response(JSON.stringify({ ok: true, profile: { name: 'Ana Souza', email: 'ana@exemplo.com.br' } }))

  const montar = ({ isLogged = false, user = null, perfil = perfilOk } = {}) => {
    const guardado = {}, commits = [], respostas = [], ouvintes = {}, pedidos = []
    const muta = {
      setIsLogged: (v) => { store.state.isLogged = v }, addExtension: (v) => { store.state.extension = v },
      addUser: (v) => { store.state.user = v }, clearUser: () => { store.state.user = null },
    }
    const store = {
      state: { isLogged, user, extension: null, callActive: false, callPhase: 'idle', callDisplay: {} },
      commit(tipo, v) { commits.push(tipo); if (muta[tipo]) muta[tipo](v) }, subscribe() {},
    }
    const app = { __vue_app__: { config: { globalProperties: { $store: store } } }, style: {} }
    const no = () => ({
      style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, appendChild() {}, remove() {},
      classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => ({ textContent: '', onclick: null }), animate() {},
    })
    const w = {
      document: {
        readyState: 'complete', visibilityState: 'visible', baseURI: 'http://host/', head: no(), body: no(), documentElement: no(),
        getElementById: (id) => (id === 'app' ? app : null), createElement: no, querySelector: () => null, querySelectorAll: () => [],
        addEventListener() {}, removeEventListener() {},
      },
      location: { href: 'http://host/', search: '', origin: 'http://host' },
      navigator: { language: 'pt-BR', mediaDevices: { addEventListener() {} } },
      parent: { postMessage: (m) => respostas.push(structuredClone(m)) }, __bpParentOrigin: 'http://cliente',
      console: { log() {}, info() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
      MutationObserver: class { observe() {} disconnect() {} },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {}, length: 0, key: () => null },
      fetch: async (url, o) => { pedidos.push({ url, token: o && o.headers && o.headers['X-Vx-Token'] }); return perfil() },
      chrome: {
        i18n: { getMessage: () => '' },
        storage: { local: {
          set: (o, cb) => { Object.assign(guardado, o); if (cb) cb() }, get: (k, cb) => cb({ ...guardado }),
          remove: (k, cb) => { [].concat(k).forEach((x) => delete guardado[x]); if (cb) cb() },
        } },
        runtime: { id: 'x', onMessage: { addListener() {}, hasListeners: () => true }, sendMessage() {}, getManifest: () => ({ version: '0' }) },
      },
      addEventListener: (t, fn) => { (ouvintes[t] = ouvintes[t] || []).push(fn) }, removeEventListener() {},
    }
    w.window = w.self = w
    vm.runInContext(PONTE, vm.createContext(w))
    const auth = async (session) => {
      const id = 'a' + respostas.length
      ouvintes.message.forEach((fn) => fn({ origin: 'http://cliente', source: w.parent,
        data: { protocol: 'bravophone/v1', type: 'command', id, command: 'auth', payload: { session } } }))
      for (let i = 0; i < 40; i++) {
        const r = respostas.find((m) => m.type === 'reply' && m.id === id)
        if (r) return r.payload
        await espera(25)
      }
      return null
    }
    return { store, commits, pedidos, auth, guardado }
  }
  const NOVA = { vxToken: 'vx-ana', ramal: '2001', extension: { username: '393_2001', password: 'x', server: 's' } }

  const a = montar({ user: { name: 'Pessoa anterior' } })
  const r = await a.auth(NOVA)
  await espera(20)
  check('sai do login', a.store.state.isLogged === true)
  check('o ramal entra antes da tela trocar', a.commits.indexOf('addExtension') >= 0 && a.commits.indexOf('addExtension') < a.commits.indexOf('setIsLogged'), a.commits.join())
  check('o nome é o de quem entrou, pedido com o token dela', a.store.state.user && a.store.state.user.name === 'Ana Souza' &&
    a.pedidos.some((p) => p.url.endsWith('/api/voxfree/profile') && p.token === 'vx-ana'))
  check('a resposta do comando é a de sempre', JSON.stringify(r) === '{"ok":true,"extension":true}', JSON.stringify(r))

  const b = montar()
  await b.auth({ vxToken: 'vx-ana' })
  await espera(400)
  check('sem ramal também sai do login', b.store.state.isLogged === true)

  const c = montar({ isLogged: true, user: { name: 'Ana Souza' } })
  await c.auth({ vxToken: 'vx-renovado', expiresIn: 3600 })
  await espera(400)
  check('renovação: quem já está logado não é tocado', c.commits.length === 0 && !c.pedidos.some((p) => /profile/.test(p.url)), c.commits.join())

  const t = montar({ isLogged: true, user: { name: 'Pessoa anterior' } })
  t.store.state.extension = { username: '393_1000', password: 'x' }
  await t.auth(NOVA)
  check('outra pessoa por cima de quem estava logado: o nome troca', t.store.state.user && t.store.state.user.name === 'Ana Souza')
  const mesma = montar({ isLogged: true, user: { name: 'Ana Souza' } })
  mesma.store.state.extension = { ...NOVA.extension, password: 'antiga' }
  await mesma.auth(NOVA)
  check('a mesma pessoa com a senha SIP nova: o nome fica', !mesma.commits.includes('clearUser') && mesma.store.state.user.name === 'Ana Souza')

  const d = montar({ user: { name: 'Pessoa anterior' }, perfil: async () => { throw new TypeError('Failed to fetch') } })
  const rd = await d.auth(NOVA)
  check('perfil fora do ar: entra, sem o nome de outra pessoa', rd && rd.ok === true && d.store.state.isLogged === true && d.store.state.user === null)

  const e = montar({ isLogged: true })
  setTimeout(() => e.store.commit('setIsLogged', false), 100)   // o checkToken que leu o storage antes
  await e.auth(NOVA)
  await espera(400)
  check('sessão que chega com o app abrindo não perde para o checkToken', e.store.state.isLogged === true)
}

console.log('\nramal SIP — a segunda metade que o checkToken exige:')
{
  // Estar logado exige DUAS coisas: o vxToken da sessão e um `extension` com
  // username e password. Só a sessão deixa o app na tela de login, e a
  // mensagem que aparece manda "fazer login pelo webphone" — justamente o que
  // a auto-autenticação existe para evitar.
  const bridge = await readFile(join(ROOT, 'host/shim/guest-bridge.js'), 'utf8')
  check('auth aplica o extension no store', /commit\('addExtension'/.test(bridge))
  check('aplica DEPOIS de gravar a sessão',
    bridge.indexOf('storage.local.set(dados') < bridge.indexOf("commit('addExtension'"))

  // A credencial SIP no HTML do srcdoc ficaria legível no DOM da página do
  // integrador. Ela viaja só por postMessage.
  const html = buildSrcdoc({
    version: '0', parentOrigin: 'https://x.com',
    session: { ...SESSAO, extension: { username: 'u', password: 'SENHA-SIP' } },
  })
  check('a senha SIP não entra no HTML do srcdoc', !html.includes('SENHA-SIP'))
  check('a sessão do proxy continua pré-gravada', html.includes('bravophoneVxToken'))

  const popup = join(ROOT, 'host/popup.js')
  if (existsSync(popup)) {
    const js = await readFile(popup, 'utf8')
    // Se o bundle deixar de exigir as duas metades, este teste avisa que a
    // complexidade aqui pode ser removida.
    check('o bundle ainda exige extension.username e .password',
      js.includes('!this.extension.password') || js.includes('!e.password'))
  }
}

console.log('\nramal — a ausência de credencial não é prova de ausência de ramal:')
{
  // A dedução antiga acusava "nenhum ramal atribuído" para quem TEM ramal:
  // o integrador pode não ter as credenciais SIP em mãos, e no modo srcdoc
  // elas são removidas do payload de propósito. Só a API sabe.
  const ponte = await readFile(join(ROOT, 'host/shim/guest-bridge.js'), 'utf8')

  check('não deduz mais pela presença do extension',
    !/hasExtension: !!s\.extension/.test(ponte))
  check('o extensionStatus do login continua sendo obedecido',
    /if \(s\.extensionStatus\) aplicarStatusRamal\(s\.extensionStatus\)/.test(ponte))
  // A evidência é assimétrica: extension presente PROVA que há ramal.
  check('e extension presente esconde o aviso',
    /else if \(s\.extension\) esconderAvisoSemRamal\(\)/.test(ponte))

  // Ficar calado só é seguro porque alguém vai perguntar: sem apiBase não
  // havia consulta nenhuma, e o estado ficava o do login para sempre.
  const widget = await readFile(join(ROOT, 'src/widget.js'), 'utf8')
  check('apiBase tem padrão de produção',
    /apiBase = 'https:\/\/pabx\.teambravotech\.com'/.test(widget))

  const ramal = await readFile(join(ROOT, 'src/ramal.js'), 'utf8')
  check('e a primeira consulta é imediata, não no próximo ciclo',
    /\n  consultar\(\)\n  agendar\(\)/.test(ramal))
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

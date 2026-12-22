// O login rápido pelo CRM (src/crm.js): o mesmo pedido que a extensão faz, às
// mesmas rotas do servidor, com o token entregue por quem integra.
//
// POR QUE EXISTE: os seis CRMs têm o mesmo formato de rota, mas cada um leva um
// extra diferente (o host da Z-PRO, a instância do BravoChat, o login da
// DataCrazy) e cada `ativar` batiza o token de um jeito. Errar um nome aqui não
// dá erro em lugar nenhum: o servidor responde 400 ou "sem_usuario", e o
// integrador acha que a pessoa não tem acesso. Este arquivo prende cada corpo
// com um fetch falso.

const { CRMS, normalizarCrm, criarClienteCrm } = await import('../src/crm.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}

/** Um fetch que grava o pedido e responde o que a fila mandar. */
function fetchFalso(respostas) {
  const pedidos = []
  const f = async (url, init) => {
    pedidos.push({ url, metodo: init.method, headers: init.headers, corpo: init.body ? JSON.parse(init.body) : null })
    const r = respostas.shift()
    if (r instanceof Error) throw r
    const { http = 200, json } = r || {}
    return {
      ok: http >= 200 && http < 300,
      status: http,
      json: async () => { if (json === undefined) throw new Error('sem json'); return json },
    }
  }
  f.pedidos = pedidos
  return f
}

// Avisos esperados não poluem a saída: só contam.
const avisos = []
console.warn = (m) => avisos.push(String(m))

console.log('\n▸ o init({ crm }) validado')
check('os seis CRMs da extensão', Object.keys(CRMS).sort().join() === 'bravochat,datacrazy,fluxojuridico,jurichat,leona,zpro')
check('sem crm: null, sem aviso', normalizarCrm(undefined) === null && avisos.length === 0)
check('tipo desconhecido: null com aviso', normalizarCrm({ tipo: 'hubspot', token: 'x' }) === null && /tipo desconhecido/.test(avisos.at(-1)))
check('sem token: null com aviso', normalizarCrm({ tipo: 'jurichat' }) === null && /falta o token/.test(avisos.at(-1)))
check('Z-PRO sem apiHost: null com aviso', normalizarCrm({ tipo: 'zpro', token: 't' }) === null && /apiHost/.test(avisos.at(-1)))
{
  const c = normalizarCrm({ tipo: ' ZPRO ', token: ' t1 ', apiHost: 'https://api.sevix.com.br', login: 'x', instancia: 'chat2' })
  check('tipo em minúsculas e token aparado', c && c.tipo === 'zpro' && c.token === 't1')
  check('só os extras do próprio CRM entram', c && JSON.stringify(c.extras) === '{"apiHost":"https://api.sevix.com.br"}', c && JSON.stringify(c.extras))
}
{
  const c = normalizarCrm({ tipo: 'datacrazy', token: 't', login: '' })
  check('extra vazio não entra', c && Object.keys(c.extras).length === 0)
}

console.log('\n▸ o login rápido')
const SESSAO = { ok: true, status: 'logado', vxToken: 'vx1', expiresIn: 3600, ramal: '2001', clienteId: '393', extension: { username: 'u', password: 'p' } }
{
  const f = fetchFalso([{ json: SESSAO }])
  const cli = criarClienteCrm({ apiBase: 'https://pabx.exemplo/', crm: normalizarCrm({ tipo: 'zpro', token: 'jwt', apiHost: 'https://api.z' }), vxToken: () => null, fetch: f })
  const r = await cli.entrar()
  const p = f.pedidos[0]
  check('POST na rota genérica do tipo', p.metodo === 'POST' && p.url === 'https://pabx.exemplo/api/pabx/crm/zpro/login', p.url)
  check('corpo: token + apiHost', p.corpo.token === 'jwt' && p.corpo.apiHost === 'https://api.z')
  check('logado vira a sessão inteira', r.sessao && r.sessao.vxToken === 'vx1' && r.sessao.extension.password === 'p')
  check('o login não manda vxToken', !p.headers['X-Pabx-Token'])
}
{
  const f = fetchFalso([{ json: { ok: true, status: 'sem_usuario', empresa: { nome: 'Acme' } } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'jurichat', token: 't' }), vxToken: () => null, fetch: f })
  const r = await cli.entrar()
  check('outro status volta como status, com os dados', r.status === 'sem_usuario' && r.dados.empresa.nome === 'Acme' && !r.sessao)
}
{
  // O 403 de fora_do_tenant é resposta, não falha de rede.
  const f = fetchFalso([{ http: 403, json: { ok: false, status: 'fora_do_tenant', message: 'outro tenant' } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'zpro', token: 't', apiHost: 'https://a' }), vxToken: () => null, fetch: f })
  const r = await cli.entrar()
  check('4xx com status é resposta', r.status === 'fora_do_tenant')
}
{
  const f = fetchFalso([{ http: 502 }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'leona', token: 't' }), vxToken: () => null, fetch: f })
  let erro = null
  try { await cli.entrar() } catch (e) { erro = e }
  check('5xx sem JSON rejeita, com o código', erro && /Leona login respondeu 502/.test(erro.message), erro && erro.message)
}
{
  // `logado` sem vxToken não pode virar sessão: o webphone ficaria parado.
  const f = fetchFalso([{ json: { status: 'logado' } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'jurichat', token: 't' }), vxToken: () => null, fetch: f })
  const r = await cli.entrar()
  check('logado sem vxToken não é sessão', !r.sessao && r.status === 'logado')
}
{
  const f = fetchFalso([{ json: SESSAO }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'bravochat', token: 't', instancia: 'chat3' }), vxToken: () => null, fetch: f })
  await cli.entrar()
  check('BravoChat leva a instância', f.pedidos[0].corpo.instancia === 'chat3')
}
{
  const f = fetchFalso([{ json: SESSAO }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'datacrazy', token: 't', login: 'joao' }), vxToken: () => null, fetch: f })
  await cli.entrar()
  check('DataCrazy leva o login escolhido', f.pedidos[0].corpo.login === 'joao')
}

console.log('\n▸ o token novo')
{
  let n = 0
  const f = fetchFalso([{ json: SESSAO }, { json: SESSAO }])
  const crm = normalizarCrm({ tipo: 'fluxojuridico', token: 'velho', renovar: async () => 'novo' + (++n) })
  const cli = criarClienteCrm({ apiBase: 'https://p', crm, vxToken: () => null, fetch: f })
  await cli.renovarToken()
  await cli.entrar()
  check('renovar() troca o token do próximo login', f.pedidos[0].corpo.token === 'novo1')
  cli.trocarToken('manual')
  await cli.entrar()
  check('trocarToken() também', f.pedidos[1].corpo.token === 'manual')
  let erro = null
  try { cli.trocarToken('  ') } catch (e) { erro = e }
  check('token vazio é recusado', !!erro)
}
{
  const crm = normalizarCrm({ tipo: 'fluxojuridico', token: 'fica', renovar: async () => '' })
  const cli = criarClienteCrm({ apiBase: 'https://p', crm, vxToken: () => null, fetch: fetchFalso([]) })
  check('renovar() vazio mantém o token', (await cli.renovarToken()) === 'fica')
}

console.log('\n▸ status, ativar e as ações')
{
  const f = fetchFalso([{ json: { integrada: true } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'zpro', token: 't', apiHost: 'https://api.z' }), vxToken: () => 'vx9', fetch: f })
  await cli.status()
  const p = f.pedidos[0]
  check('status é GET com a sessão no X-Pabx-Token', p.metodo === 'GET' && p.headers['X-Pabx-Token'] === 'vx9')
  check('status da Z-PRO leva o apiHost na query', p.url === 'https://p/api/pabx/crm/zpro/status?apiHost=https%3A%2F%2Fapi.z', p.url)
}
{
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'jurichat', token: 't' }), vxToken: () => null, fetch: fetchFalso([]) })
  let erro = null
  try { await cli.status() } catch (e) { erro = e }
  check('status sem sessão rejeita antes de pedir', erro && /sem sessão/.test(erro.message))
}
const NOME_DO_TOKEN = { jurichat: 'jurichatToken', bravochat: 'bravochatToken', fluxojuridico: 'fluxoToken', zpro: 'zproToken', datacrazy: 'token', leona: 'token' }
for (const [tipo, campo] of Object.entries(NOME_DO_TOKEN)) {
  const f = fetchFalso([{ json: { ok: true } }])
  const crm = normalizarCrm({ tipo, token: 'tk-' + tipo, apiHost: 'https://a' })
  const cli = criarClienteCrm({ apiBase: 'https://p', crm, vxToken: () => 'vx', fetch: f })
  await cli.ativar({ apiKey: 'k' })
  const p = f.pedidos[0]
  check(`ativar do ${tipo}: token em "${campo}", sessão no header`,
    p.corpo[campo] === 'tk-' + tipo && p.corpo.apiKey === 'k' && p.headers['X-Pabx-Token'] === 'vx' && p.url.endsWith('/' + tipo + '/ativar'),
    JSON.stringify(p.corpo))
}
{
  const f = fetchFalso([{ json: { ok: true } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'datacrazy', token: 'tk' }), vxToken: () => 'vx', fetch: f })
  await cli.ativar({ token: 'outro' })
  check('o que vem em dados com o mesmo nome vence', f.pedidos[0].corpo.token === 'outro')
}
{
  const f = fetchFalso([{ json: { ok: true } }, { json: { ok: true } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'leona', token: 'tk' }), vxToken: () => 'vx', fetch: f })
  await cli.acao('equipe')
  await cli.acao('vincular')
  check('acao equipe: token do CRM, sem sessão', f.pedidos[0].url.endsWith('/leona/equipe') && f.pedidos[0].corpo.token === 'tk' && !f.pedidos[0].headers['X-Pabx-Token'])
  check('acao vincular: token do CRM E sessão', f.pedidos[1].corpo.token === 'tk' && f.pedidos[1].headers['X-Pabx-Token'] === 'vx')
  let erro = null
  try { await cli.acao('usuarios') } catch (e) { erro = e }
  check('ação de outro CRM é recusada antes de pedir', erro && /não tem a ação "usuarios"/.test(erro.message) && f.pedidos.length === 2)
}
{
  const f = fetchFalso([{ json: { ok: true, pode: true } }])
  const cli = criarClienteCrm({ apiBase: 'https://p', crm: normalizarCrm({ tipo: 'bravochat', token: 'tk' }), vxToken: () => null, fetch: f })
  const r = await cli.podeEntrar()
  check('pode-entrar: POST com o token', r.pode === true && f.pedidos[0].url.endsWith('/bravochat/pode-entrar') && f.pedidos[0].corpo.token === 'tk')
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

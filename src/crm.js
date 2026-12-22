// O LOGIN RÁPIDO PELO CRM, igual ao da extensão.
//
// A extensão lê o token da pessoa dentro do CRM (cookie, localStorage, XHR) e
// troca por uma sessão do BCVOZ em POST /api/pabx/crm/<tipo>/login. O SDK roda
// na página de quem integra, e quem integra É o CRM: ele já tem o token. Então
// aqui não há leitura de página nenhuma — o token chega no `init({ crm })`, e o
// resto é o mesmo pedido que a extensão faz, às mesmas rotas, com a mesma
// resposta (decisão do Vinicius, 21/12/2026).
//
// As rotas são as do servidor (`src/http/rotas/crmGenerico.ts` no BCVOZ):
//
//   POST /api/pabx/crm/:tipo/login        { token, ...extras }  → sessão | status
//   POST /api/pabx/crm/:tipo/pode-entrar  { token, ...extras }  → { pode }
//   GET  /api/pabx/crm/:tipo/status       (vxToken)             → { integrada, podeConectar }
//   POST /api/pabx/crm/:tipo/ativar       (vxToken) { … }       → liga a integração
//
// e as ações a mais da DataCrazy e da Leona. A lista de cada CRM é a do
// servidor: uma ação que ele não conhece responderia 401 do portão de sessão,
// longe da causa — melhor recusar aqui, com o nome da ação no erro.
//
// A resposta do login com `status: 'logado'` JÁ É a sessão que o SDK aceita
// (`vxToken`, `expiresIn`, `extension`…): o servidor monta o mesmo corpo do
// POST /api/pabx/login. Qualquer outro status (sem usuário, integração
// desligada, e-mail já em uso, fora do tenant…) não vira erro: vira o evento
// `crm:status`, e quem integra decide o que mostrar.

/**
 * Os CRMs com login rápido no servidor, e o que cada um leva além do token.
 * `extras`: campos que vão no corpo quando vierem; `exige`: sem eles o
 * servidor recusa, então o SDK recusa antes; `acoes`: as rotas a mais dele;
 * `tokenNoAtivar`: o nome que o token da pessoa tem no corpo do `ativar` —
 * cada rota do servidor o batizou de um jeito, e o SDK o preenche sozinho.
 */
export const CRMS = Object.freeze({
  jurichat: Object.freeze({ nome: 'Juríchat', extras: [], exige: [], acoes: [], tokenNoAtivar: 'jurichatToken' }),
  bravochat: Object.freeze({ nome: 'BravoChat', extras: ['instancia'], exige: [], acoes: [], tokenNoAtivar: 'bravochatToken' }),
  fluxojuridico: Object.freeze({ nome: 'Fluxo Jurídico', extras: [], exige: [], acoes: [], tokenNoAtivar: 'fluxoToken' }),
  // O host da API da Z-PRO de onde a pessoa vem: a Z-PRO é marca branca e cada
  // cliente tem o seu. O servidor só fala com host já ligado a uma empresa.
  zpro: Object.freeze({ nome: 'Z-PRO', extras: ['apiHost'], exige: ['apiHost'], acoes: [], tokenNoAtivar: 'zproToken' }),
  // `login`: quem entra, quando o admin da DataCrazy escolhe entre os usuários
  // com ramal (a resposta `mais_de_um_usuario` traz a lista).
  datacrazy: Object.freeze({ nome: 'DataCrazy', extras: ['login'], exige: [], acoes: ['empresa', 'usuarios'], tokenNoAtivar: 'token' }),
  leona: Object.freeze({ nome: 'Leona', extras: [], exige: [], acoes: ['empresa', 'equipe', 'vincular'], tokenNoAtivar: 'token' }),
})

/** As ações que pedem a sessão do BCVOZ (vxToken) em vez do token do CRM. */
const COM_SESSAO = new Set(['status', 'ativar', 'vincular'])

/**
 * O `crm` do init, validado. null quando não serve — com aviso no console,
 * porque um login rápido que não acontece e não diz por quê vira "o webphone
 * pede senha" num chamado.
 *
 * @param {unknown} crm
 * @returns {{ tipo: string, token: string, extras: Record<string,string>, renovar: Function|null } | null}
 */
export function normalizarCrm(crm) {
  if (crm === undefined || crm === null) return null
  const avisar = (motivo) => {
    console.warn('[BCVoz] crm ignorado: ' + motivo + ' — o webphone sobe na tela de login.')
    return null
  }
  if (typeof crm !== 'object') return avisar('esperava { tipo, token }')
  const tipo = String(crm.tipo || '').trim().toLowerCase()
  const def = CRMS[tipo]
  if (!def) return avisar('tipo desconhecido "' + tipo + '" (use ' + Object.keys(CRMS).join(', ') + ')')
  const token = typeof crm.token === 'string' ? crm.token.trim() : ''
  if (!token) return avisar('falta o token da pessoa no ' + def.nome)
  const extras = {}
  for (const campo of def.extras) {
    const v = crm[campo]
    if (v !== undefined && v !== null && String(v).trim() !== '') extras[campo] = String(v).trim()
  }
  for (const campo of def.exige) {
    if (!extras[campo]) return avisar('o ' + def.nome + ' exige `' + campo + '`')
  }
  return { tipo, token, extras, renovar: typeof crm.renovar === 'function' ? crm.renovar : null }
}

/**
 * O cliente das rotas de um CRM.
 *
 * @param {object} o
 * @param {string} o.apiBase       ex.: 'https://pabx.teambravotech.com'
 * @param {ReturnType<typeof normalizarCrm>} o.crm
 * @param {() => string|null} o.vxToken  a sessão em vigor, para status/ativar
 * @param {typeof fetch} [o.fetch]       injetável nos testes
 */
export function criarClienteCrm({ apiBase, crm, vxToken, fetch: f }) {
  const buscar = f || ((...a) => fetch(...a))
  const base = String(apiBase || '').replace(/\/+$/, '')
  const def = CRMS[crm.tipo]
  let token = crm.token

  const url = (acao, query) => {
    const u = base + '/api/pabx/crm/' + encodeURIComponent(crm.tipo) + '/' + acao
    const q = query ? new URLSearchParams(query).toString() : ''
    return q ? u + '?' + q : u
  }

  /**
   * Um pedido a uma rota do CRM. Resolve com o JSON da resposta, também nos
   * 4xx que trazem `status` (o 403 de `fora_do_tenant`, por exemplo, é uma
   * resposta, não uma falha). Rejeita quando não há resposta legível.
   */
  async function pedir(acao, corpo, { metodo = 'POST', query } = {}) {
    const headers = { Accept: 'application/json' }
    if (COM_SESSAO.has(acao)) {
      const vx = vxToken()
      if (!vx) throw new Error('BCVoz: `' + acao + '` precisa do webphone logado (sem sessão ainda)')
      // X-Pabx-Token, e não Authorization: é o que o preflight da API aceita.
      headers['X-Pabx-Token'] = vx
    }
    let body
    if (metodo !== 'GET') {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(corpo || {})
    }
    const resp = await buscar(url(acao, query), { method: metodo, headers, body })
    let json = null
    try { json = await resp.json() } catch { /* corpo que não é JSON */ }
    if (json && typeof json === 'object' && (resp.ok || json.status)) return json
    throw new Error('BCVoz: ' + def.nome + ' ' + acao + ' respondeu ' + resp.status +
      (json && json.message ? ' — ' + json.message : ''))
  }

  /** O corpo de quem prova a identidade pelo token do CRM. */
  const doToken = (mais) => ({ ...crm.extras, ...(mais || {}), token })

  return {
    tipo: crm.tipo,
    nome: def.nome,

    /**
     * O login rápido. `{ sessao }` quando entrou; `{ status, dados }` quando
     * o servidor disse outra coisa.
     */
    async entrar() {
      const r = await pedir('login', doToken())
      if (r.status === 'logado' && r.vxToken) return { sessao: r }
      return { status: String(r.status || 'recusado'), dados: r }
    },

    /** Pede ao integrador um token novo do CRM (o `renovar` do init), se houver. */
    async renovarToken() {
      if (!crm.renovar) return token
      const novo = await crm.renovar()
      if (typeof novo === 'string' && novo.trim()) token = novo.trim()
      return token
    },

    /** Troca o token do CRM (a pessoa trocou de conta ou o token girou). */
    trocarToken(novo) {
      if (typeof novo !== 'string' || !novo.trim()) throw new Error('BCVoz: token do CRM vazio')
      token = novo.trim()
    },

    podeEntrar() { return pedir('pode-entrar', doToken()) },

    status() {
      // A Z-PRO responde pela empresa ligada àquele host.
      const query = crm.extras.apiHost ? { apiHost: crm.extras.apiHost } : undefined
      return pedir('status', null, { metodo: 'GET', query })
    },

    /**
     * Liga a integração da empresa. O corpo é o de cada CRM (a chave de API
     * dele; ver a tabela do README). O token da pessoa entra sozinho, no
     * nome que aquela rota espera — o que vier em `dados` com o mesmo nome vence.
     */
    ativar(dados) {
      return pedir('ativar', { ...crm.extras, [def.tokenNoAtivar]: token, ...(dados || {}) })
    },

    /** As ações a mais da DataCrazy e da Leona. */
    acao(nome, dados) {
      const acao = String(nome || '')
      if (!def.acoes.includes(acao)) {
        return Promise.reject(new Error('BCVoz: o ' + def.nome + ' não tem a ação "' + acao + '"' +
          (def.acoes.length ? ' (tem: ' + def.acoes.join(', ') + ')' : '')))
      }
      return pedir(acao, doToken(dados))
    },
  }
}

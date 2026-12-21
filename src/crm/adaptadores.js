// OS CRMs QUE A EXTENSÃO ATENDE, e o que roda em cada um.
//
// É o espelho dos `content_scripts` do manifest da extensão para os seis CRMs
// com núcleo (js/crm/bp-crm-nucleo.js). Serve às duas pontas do SDK:
//
//   · a sincronização (scripts/sync-from-extension.mjs) monta, de cada linha,
//     o host/crm/<id>.js com os arquivos da extensão, na ordem dela;
//   · o init({ crm: 'auto' }) reconhece o CRM pelo endereço da página e carrega
//     o arquivo dele.
//
// Os domínios são os `matches` do manifest. scripts/smoke-crm-sync.mjs compara
// esta lista com o manifest da extensão ao lado e reprova quando divergem — um
// CRM novo na extensão sem linha aqui é um CRM que o SDK não reconhece.
//
// `main`: o script do mundo MAIN da extensão, que intercepta os pedidos do app
// para achar o token quando ele não fica legível (BravoChat, DataCrazy) ou
// lê o que só existe na página (Juríchat). Roda como veio: na página ele já é
// código de página.
//
// `arquivos`: os do mundo isolado — o núcleo e o adaptador. Rodam embrulhados
// em `(function (chrome) { … })(window.__bcvozChrome)`: o `chrome` que eles
// enxergam é o substituto do SDK (src/crm/pagina.js), e o `window.chrome` da
// página do CRM não é tocado.
//
// A Z-PRO não tem domínio: é marca branca, cada cliente no seu. Na extensão ela
// roda em <all_urls>, atrás de uma checagem barata, e só liga na página que se
// prova Z-PRO (o `bp-crm-adiar.js` segura o núcleo até lá). Aqui, idem: é o
// que o 'auto' carrega quando o endereço não é de nenhum dos outros.

export const ADAPTADORES = Object.freeze([
  {
    id: 'jurichat',
    dominios: ['app.jurichat.com'],
    main: 'content-script-jurichat-main.js',
    arquivos: ['js/crm/bp-crm-nucleo.js', 'content-script-jurichat.js'],
  },
  {
    id: 'bravochat',
    dominios: ['chat.teambravotech.com', 'chat2.teambravotech.com', 'chat3.teambravotech.com', 'chat4.teambravotech.com'],
    main: 'content-script-bravochat-main.js',
    arquivos: ['js/crm/bp-crm-nucleo.js', 'content-script-bravochat.js'],
  },
  {
    id: 'fluxojuridico',
    dominios: ['app.fluxojuridico.com.br'],
    main: null,
    arquivos: ['js/crm/bp-crm-nucleo.js', 'content-script-fluxojuridico.js'],
  },
  {
    id: 'leona',
    dominios: ['app.leonasolutions.io'],
    main: null,
    arquivos: ['js/crm/bp-crm-nucleo.js', 'content-script-leona.js'],
  },
  {
    id: 'datacrazy',
    dominios: ['crm.datacrazy.io'],
    main: 'content-script-datacrazy-main.js',
    arquivos: ['js/crm/bp-crm-nucleo.js', 'content-script-datacrazy.js'],
  },
  {
    id: 'zpro',
    dominios: [], // qualquer: a detecção é do próprio adaptador
    main: null,
    arquivos: ['js/crm/bp-crm-adiar.js', 'js/crm/bp-crm-nucleo.js', 'content-script-zpro.js'],
  },
].map((a) => Object.freeze({ ...a, dominios: Object.freeze(a.dominios), arquivos: Object.freeze(a.arquivos) })))

export const IDS = Object.freeze(ADAPTADORES.map((a) => a.id))

/**
 * O adaptador de uma página: o do domínio, ou a Z-PRO (que se prova sozinha)
 * quando o endereço não é de nenhum outro. `pedido` força um.
 *
 * @param {string} hostname
 * @param {string} [pedido]  'auto' ou um id
 * @returns {string|null}    null só quando o pedido é um id desconhecido
 */
export function adaptadorDaPagina(hostname, pedido = 'auto') {
  if (pedido && pedido !== 'auto') return IDS.includes(pedido) ? pedido : null
  const h = String(hostname || '').toLowerCase()
  const dono = ADAPTADORES.find((a) => a.dominios.includes(h))
  return dono ? dono.id : 'zpro'
}

/** Os ids que o núcleo dá aos botões de um CRM (`idDoBotao` em bp-crm-nucleo.js). */
export function idsDosBotoes(id) {
  return { whatsapp: '_bp_' + id + '_wa', convencional: '_bp_' + id + '_conv' }
}

/** O "Entrar no BCVOZ" flutuante do adaptador (`ID_FLUT`) e o × dele. */
export function idsDoLogarCom(id) {
  const base = '_bp' + id.charAt(0).toUpperCase() + id.slice(1) + 'Conectar'
  return { botao: base, fechar: base + 'Fechar' }
}

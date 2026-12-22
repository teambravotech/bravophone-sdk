// O nome da chave de API que a conexão cria no CRM do cliente.
//
// Na extensão é sempre "BCVOZ". No SDK com white-label, o administrador do CRM
// veria na lista de chaves uma empresa que ele não conhece; então o nome vem da
// marca (`window.__bcvozNomeDaChave`, posto por src/widget.js) e, sem marca,
// continua "BCVOZ". O servidor não usa o nome (medido em 21/12/2026).
//
// É a única coisa que muda no código da extensão que o SDK entrega, ponto por
// ponto: cada troca tem de casar exatamente uma vez. Se a extensão mudar a
// linha, o sync para aqui, em vez de criar chave com o nome errado.
//
// A Leona não cria chave.

const NOME = "(window.__bcvozNomeDaChave || 'BCVOZ')"
// Quem já conectou tem a chave "BCVOZ": a procura aceita os dois nomes, para a
// marca nova reaproveitar a chave em vez de criar outra.
const EH_NOSSA = (x) => `['BCVOZ', ${NOME}.toUpperCase()].indexOf(String(${x}.name || '').trim().toUpperCase()) >= 0`

export const PONTOS = {
  'content-script-jurichat.js': [
    ["body: JSON.stringify({ name: 'BCVOZ' })", `body: JSON.stringify({ name: ${NOME} })`],
  ],
  'content-script-bravochat.js': [
    ["String(a.name || '').trim().toUpperCase() === 'BCVOZ'", EH_NOSSA('a')],
    ["String(c.name || '').trim().toUpperCase() === 'BCVOZ'", EH_NOSSA('c')],
    ["name: 'BCVOZ', sessionId: c.id", `name: ${NOME}, sessionId: c.id`],
  ],
  'content-script-fluxojuridico.js': [["var NOME_DA_CHAVE = 'BCVOZ';", `var NOME_DA_CHAVE = ${NOME};`]],
  'content-script-zpro.js': [["var NOME_DA_CHAVE = 'BCVOZ';", `var NOME_DA_CHAVE = ${NOME};`]],
  'content-script-datacrazy.js': [["digitar(x.inp, 'BCVOZ');", `digitar(x.inp, ${NOME});`]],
}

/** O arquivo da extensão com o nome da chave vindo da marca. Lança se um ponto não casar uma vez só. */
export function comNomeDaChave(arquivo, js) {
  for (const [de, para] of PONTOS[arquivo] || []) {
    const n = js.split(de).length - 1
    if (n !== 1) {
      throw new Error(`${arquivo}: esperava 1 ocorrência de «${de}», achei ${n}. ` +
        'A extensão mudou: revise scripts/nome-da-chave.mjs.')
    }
    js = js.split(de).join(para)
  }
  return js
}

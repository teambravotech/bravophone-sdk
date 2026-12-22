// As imagens do webphone, com o endereço do host na frente.
//
// O bundle e a tela de contas pedem as imagens por caminho relativo
// (`src="images/answer.png"`). No modo srcdoc o documento herda o endereço da
// PÁGINA do cliente, e quem levava esses caminhos ao CDN era o <base>. Um site
// com `base-uri 'self'` na CSP recusa o <base> — a Z-PRO da Sevix, medido em
// 21/12/2026 — e aí somem o logo, atender, desligar, mudo, espera e transferir.
//
// Aqui cada caminho passa a somar `window.__bcvozBase`, que o srcdoc.js define.
// No host hospedado ele não existe, e o caminho fica como era.
//
// Vive fora do sync para o teste (smoke-csp.mjs) poder chamar: o sync roda ao
// ser importado.

const RELATIVA = '(window.__bcvozBase||"")'
const DA_RAIZ = '(window.__bcvozBase||"/")'

/**
 * @param {string} js
 * @param {'`'|"'"} aspas  Em que tipo de string o arquivo escreve HTML com
 *   `<img src="images/…">`: template no popup.js, aspas simples na tela de
 *   contas. Emendar com a aspa errada passaria na sintaxe e sairia na tela.
 * @returns {{ js: string, trocas: number }}
 */
export function imagensComBase(js, aspas) {
  let trocas = 0
  const troca = (re, por) => { js = js.replace(re, (...m) => { trocas++; return por(m) }) }

  // HTML dentro de uma string. O espaço antes do src separa este caso da
  // atribuição minificada `imgSrcForAnswer="images/…"`, que é a de baixo.
  const emenda = aspas === '`' ? '${' + RELATIVA + '}' : "'+" + RELATIVA + "+'"
  troca(/(\ssrc=")(?=images\/)/g, (m) => m[1] + emenda)

  // O literal inteiro: "images/x.png" e "/images/x.png".
  troca(/(?<!\ssrc=)"images\/[^"\n]+"/g, (m) => `(${RELATIVA}+${m[0]})`)
  troca(/(?<!\ssrc=)"\/(images\/[^"\n]+)"/g, (m) => `(${DA_RAIZ}+"${m[1]}")`)

  // O ícone do CRM no contato: um template que escreve url('/images/…').
  troca(/url\('\/images\//g, () => "url('${" + DA_RAIZ + "}images/")

  return { js, trocas }
}

/** Os caminhos de imagem que ainda dependem do <base>. */
export function imagensSoltas(js) {
  return [
    ...js.matchAll(/\ssrc="\/?images\/[^"]*/g),
    ...js.matchAll(/url\(['"]?\/?images\/[^)]*/g),
    ...js.matchAll(/(?<!(?:""|"\/")\)\+)(?<!\ssrc=)"\/?images\/[^"\n]+"/g),
  ].map((m) => m[0])
}

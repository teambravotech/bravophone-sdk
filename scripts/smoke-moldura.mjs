// A folha da moldura (src/styles.js) faz o que diz.
//
// POR QUE EXISTE: de 29/08 a 21/12/2026 a janela "sem barra" (frame: 'none')
// mostrava a barra. O seletor de minimizar tinha ficado pela metade, colado
// num comentário, e engolia a regra seguinte:
//
//     .bp-root.bp-minimized /* … */ .bp-root.bp-chromeless .bp-header
//
// — um seletor válido, que nunca casa. Nada quebrava e nenhum teste olhava o
// CSS. Este arquivo lê as regras como o navegador leria (sem comentários) e
// confere que cada uma das que importam está de pé, sozinha.

const { WIDGET_CSS } = await import('../src/styles.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}

/** As regras de primeiro nível: [{ seletores: [...], corpo }]. Sem @media. */
function regras(css) {
  const limpo = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const out = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m
  while ((m = re.exec(limpo))) {
    const sel = m[1].trim()
    if (!sel || sel.startsWith('@')) continue
    out.push({ seletores: sel.split(',').map((x) => x.trim().replace(/\s+/g, ' ')), corpo: m[2] })
  }
  return out
}
const todas = regras(WIDGET_CSS)
const com = (seletor) => todas.filter((r) => r.seletores.includes(seletor))
const declara = (seletor, prop, valor) =>
  com(seletor).some((r) => new RegExp(prop + '\\s*:\\s*' + valor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(r.corpo))

console.log('\n▸ sem barra (frame: \'none\', o padrão)')
check('a barra some', declara('.bp-root.bp-chromeless .bp-header', 'display', 'none'))
check('os controles sobrepostos aparecem', declara('.bp-root.bp-chromeless .bp-overlay', 'display', 'flex'))

console.log('\n▸ minimizada (frame: \'bar\')')
check('o corpo some', declara('.bp-root.bp-minimized .bp-body', 'display', 'none'))
check('as alças de redimensionar somem', declara('.bp-root.bp-minimized .bp-h', 'display', 'none'))

console.log('\n▸ nenhum seletor engolido')
const engolidos = todas.flatMap((r) => r.seletores).filter((s) => (s.match(/\.bp-root\b/g) || []).length > 1)
check('nenhum seletor tem .bp-root duas vezes (sinal de duas regras coladas)', engolidos.length === 0, engolidos.join(' | '))

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)

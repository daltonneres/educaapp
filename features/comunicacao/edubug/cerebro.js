/* Cérebro do Edubug: lê o CONTEÚDO dos manuais (só as seções que o perfil
   já enxerga no catálogo) e devolve o trecho que responde. Sem IA externa. */
export function criarCerebro({ manuais, palavras, expandir }){
  const cache = new Map();
  const limpo = (el) => el.textContent.replace(/\s+/g, " ").trim();

  function ler(arquivo){
    if(!cache.has(arquivo)){
      cache.set(arquivo, fetch(arquivo).then((r) => { if(!r.ok) throw 0; return r.text(); })
        .then((h) => new DOMParser().parseFromString(h, "text/html"))
        .catch(() => { cache.delete(arquivo); return null; }));
    }
    return cache.get(arquivo);
  }

  function linhas(nos){
    const out = [];
    nos.forEach((n) => {
      if(n.matches("ol,ul")) [...n.children].forEach((li, i) => out.push(`${n.matches("ol") ? i + 1 + "." : "•"} ${limpo(li)}`));
      else if(n.matches(".tw,table")) n.querySelectorAll("tbody tr").forEach((tr) => out.push("• " + [...tr.cells].map(limpo).join(" → ")));
      else if(n.matches("p,blockquote,h3")) out.push(limpo(n));
    });
    return out.filter(Boolean);
  }

  function secoes(doc, ancora){
    const titulos = [...doc.querySelectorAll("article h2")];
    const escolhidos = ancora ? [doc.getElementById(ancora)].filter(Boolean) : titulos;
    return escolhidos.map((h) => {
      const nos = [];
      for(let n = h.nextElementSibling; n && !n.matches("h2"); n = n.nextElementSibling) nos.push(n);
      return { titulo: limpo(h), id: h.id, linhas: linhas(nos) };
    });
  }

  async function procurar(stems){
    if(!stems.length) return null;
    const extra = expandir(stems);
    let melhor = null;
    for(const m of manuais() || []){
      if(!m.url || m.url === "#") continue;
      const [arquivo, ancora] = m.url.split("#");
      const doc = await ler(arquivo);
      if(!doc) continue;
      for(const s of secoes(doc, ancora)){
        const forte = new Set(palavras(s.titulo + " " + m.titulo));
        const medio = new Set(palavras(m.descricao));
        const corpo = new Set(palavras(s.linhas.join(" ")));
        let pts = 0, achadas = 0, noTitulo = 0;
        stems.forEach((p) => {
          const v = forte.has(p) ? 3 : medio.has(p) ? 2 : corpo.has(p) ? 1 : 0;
          pts += v; if(v) achadas++; if(v >= 2) noTitulo++;
        });
        extra.forEach((p) => { if(forte.has(p)) pts += 0.5; });
        const cobertura = achadas / stems.length;
        const nota = pts * cobertura;
        if(!melhor || nota > melhor.nota) melhor = { ...s, nota, seguro: noTitulo >= 2 || (noTitulo > 0 && cobertura >= 0.6),
          manual: { ...m, url: s.id ? `${arquivo}#${s.id}` : m.url } };
      }
    }
    if(!melhor || !melhor.seguro) return null;
    // só as linhas mais ligadas à pergunta, na ordem original
    const alvo = [...stems, ...extra];
    const peso = (l) => { const p = new Set(palavras(l)); return alvo.filter((x) => p.has(x)).length; };
    const top = melhor.linhas.map((l, i) => ({ l, i, n: peso(l) })).sort((a, b) => b.n - a.n || a.i - b.i)
      .slice(0, 6).sort((a, b) => a.i - b.i).map((x) => x.l);
    return { titulo: melhor.titulo, texto: top.join("\n"), manual: melhor.manual };
  }

  return { procurar };
}

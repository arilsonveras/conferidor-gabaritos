"use client";

import { FormEvent, useState } from "react";

type Exam = { id?: string; title?: string; name?: string; board?: string; organizer?: string; year?: number; source_url?: string; status?: string };

export default function Home() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.trim()) return;
    setLoading(true); setError(""); setResults([]);
    try {
      const response = await fetch("/api/search?q=" + encodeURIComponent(query.trim()));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível pesquisar agora.");
      setResults(Array.isArray(data.results) ? data.results : Array.isArray(data) ? data : []);
      if (!(data.results || data).length) setError("Nenhum concurso oficial localizado. Tente informar banca, órgão ou ano.");
    } catch (e) { setError(e instanceof Error ? e.message : "Falha na pesquisa."); }
    finally { setLoading(false); }
  }

  return <main className="shell">
    <header className="top"><a className="brand" href="/">CG<span>.</span></a><span className="top-note">CONFERIDOR DE GABARITOS</span></header>
    <section className="hero">
      <div className="eyebrow">SUA PROVA. SUA CONFERÊNCIA.</div>
      <h1>Descubra sua pontuação antes do resultado oficial.</h1>
      <p className="intro">Pesquise um concurso já realizado, encontre a prova e o gabarito oficial e confira suas respostas.</p>
      <form className="search" onSubmit={search}>
        <label htmlFor="query">Qual concurso você realizou?</label>
        <div className="search-row"><input id="query" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Ex.: Polícia Civil PA 2025 Cebraspe" />
        <button disabled={loading || !query.trim()}>{loading ? "Pesquisando..." : "Pesquisar"}</button></div>
      </form>
      {error && <p className="notice">{error}</p>}
      {results.length>0 && <section className="results"><h2>Concursos encontrados</h2>{results.map((item,i)=><article className="result" key={item.id || item.source_url || i}><div><h3>{item.title || item.name || "Concurso localizado"}</h3><p>{[item.board, item.organizer, item.year].filter(Boolean).join(" · ")}</p><small>{item.status || "Fonte oficial da banca"}</small></div>{item.source_url && <a href={item.source_url} target="_blank" rel="noreferrer">Abrir fonte oficial ↗</a>}</article>)}</section>}
    </section>
    <section className="steps"><div><b>01</b><h3>Encontre seu concurso</h3><p>Pesquisa direcionada às páginas oficiais das bancas organizadoras.</p></div><div><b>02</b><h3>Selecione sua prova</h3><p>Escolha o cargo, a especialidade e o tipo de prova disponíveis.</p></div><div><b>03</b><h3>Confira o resultado</h3><p>Informe suas respostas e compare com o gabarito oficial.</p></div></section>
    <footer>Os resultados dependem da disponibilidade e da confirmação dos documentos oficiais. Não exibimos aprovação definitiva sem regras de correção verificadas.</footer>
  </main>;
}

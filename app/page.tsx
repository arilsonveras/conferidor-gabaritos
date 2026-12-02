"use client";

import { FormEvent, useEffect, useState } from "react";

type Exam = {
  id?: string;
  title?: string;
  name?: string;
  board?: string;
  organizer?: string;
  year?: number;
  source_url?: string;
  description?: string;
  status?: string;
};

type CatalogContest = {
  id: string;
  title: string;
  institution: string | null;
  organizer: string | null;
  exam_date: string | null;
  positions: { id: string; exam_types: { id: string }[] }[];
};

export default function Home() {
  const [contests, setContests] = useState<CatalogContest[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Exam[]>([]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/catalog")
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Não foi possível carregar os concursos.");
        if (active) setContests(Array.isArray(data.results) ? data.results : []);
      })
      .catch(reason => {
        if (active) setCatalogError(reason instanceof Error ? reason.message : "Falha ao carregar concursos.");
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError("");
    setNotice("");
    setResults([]);

    try {
      const response = await fetch("/api/search?q=" + encodeURIComponent(query.trim()));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível pesquisar agora.");
      const found = Array.isArray(data.results) ? data.results : [];
      setResults(found);
      setNotice(typeof data.notice === "string" ? data.notice : "");
      if (found.length === 0) setError("Nenhum documento relevante foi localizado nos sites oficiais das bancas. Tente incluir o nome da banca ou o ano.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha na pesquisa.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="shell">
      <header className="top">
        <a className="brand" href="/">CG<span>.</span></a>
        <nav className="top-nav"><a href="/provas">Ver todos os concursos</a><span className="top-note">CONFERIDOR DE GABARITOS</span></nav>
      </header>

      <section className="hero">
        <div className="eyebrow">SUA PROVA. SUA CONFERÊNCIA.</div>
        <h1>Confira seu gabarito e descubra sua pontuação.</h1>
        <p className="intro">Escolha um concurso disponível abaixo ou pesquise uma prova nos sites oficiais das bancas organizadoras.</p>

        <section className="home-catalog" aria-live="polite">
          <div className="catalog-heading">
            <div>
              <div className="eyebrow">PROVAS DISPONÍVEIS</div>
              <h2>Escolha seu concurso</h2>
              <p>Selecione uma prova para informar suas respostas.</p>
            </div>
            <a href="/provas">Ver catálogo completo ↗</a>
          </div>

          {catalogLoading && <p className="catalog-message">Carregando concursos disponíveis...</p>}
          {!catalogLoading && catalogError && <p className="catalog-message" role="alert">{catalogError}</p>}
          {!catalogLoading && !catalogError && contests.length === 0 && (
            <div className="catalog-empty">
              <strong>Nenhum concurso disponível no momento.</strong>
              <p>Novas provas aparecerão aqui após a validação do caderno e do gabarito oficial da banca.</p>
            </div>
          )}
          {!catalogLoading && contests.length > 0 && (
            <div className="contest-grid">
              {contests.map(contest => {
                const positionCount = contest.positions.length;
                const examCount = contest.positions.reduce((total, position) => total + position.exam_types.length, 0);
                return (
                  <article className="contest-card" key={contest.id}>
                    <div className="contest-card-top">
                      <span className="contest-status">PROVA DISPONÍVEL</span>
                      {contest.exam_date && <span className="contest-date">{new Date(contest.exam_date + "T12:00:00").toLocaleDateString("pt-BR")}</span>}
                    </div>
                    <h3>{contest.title}</h3>
                    {contest.institution && <p>{contest.institution}</p>}
                    <div className="contest-details">
                      {contest.organizer && <span>Banca: {contest.organizer}</span>}
                      <span>{positionCount} {positionCount === 1 ? "cargo" : "cargos"} · {examCount} {examCount === 1 ? "caderno" : "cadernos"}</span>
                    </div>
                    <a className="contest-cta" href={"/provas?concurso=" + encodeURIComponent(contest.id)}>Preencher gabarito <span>→</span></a>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <form className="search home-search" onSubmit={search}>
          <label htmlFor="query">Não encontrou seu concurso? Pesquise aqui.</label>
          <div className="search-row">
            <input
              id="query"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Ex.: Polícia Civil PA 2025 Cebraspe"
            />
            <button disabled={loading || !query.trim()}>{loading ? "Pesquisando..." : "Pesquisar"}</button>
          </div>
        </form>

        {error && <p className="notice" role="status">{error}</p>}
        {notice && <p className="notice" role="note">{notice}</p>}

        {results.length > 0 && (
          <section className="results" aria-live="polite">
            <h2>Documentos encontrados em sites oficiais</h2>
            {results.map((item, index) => (
              <article className="result" key={item.id || item.source_url || index}>
                <div>
                  <h3>{item.title || item.name || "Documento localizado"}</h3>
                  <p>{[item.board, item.organizer, item.year].filter(Boolean).join(" · ")}</p>
                  {item.description && <p>{item.description}</p>}
                  <small>{item.status || "Fonte oficial da banca"}</small>
                </div>
                {item.source_url && <a href={item.source_url} target="_blank" rel="noreferrer">Consultar documento ↗</a>}
              </article>
            ))}
          </section>
        )}
      </section>

      <section className="steps">
        <div><b>01</b><h3>Escolha o concurso</h3><p>Selecione uma das provas já disponíveis e validadas no catálogo.</p></div>
        <div><b>02</b><h3>Identifique sua prova</h3><p>Escolha o cargo, a especialidade e o caderno correspondente.</p></div>
        <div><b>03</b><h3>Confira o resultado</h3><p>Informe suas respostas e compare com o gabarito oficial.</p></div>
      </section>

      <footer>Somente provas com caderno validado e gabarito atual confirmado em fonte oficial são exibidas. Nenhuma opção é criada por suposição.</footer>
    </main>
  );
}

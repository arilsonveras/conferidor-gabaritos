"use client";
import { useEffect, useState } from "react";

type Position = { name: string; specialty: string | null; vacancies: number | null; subjects: string[] };
type Analysis = { ok: boolean; title: string; source_url?: string; positions: Position[]; exam_date?: string | null; confidence: number; notes?: string | null; error?: string; requires_admin_validation?: boolean };

export default function ConcursoPage() {
  const [title, setTitle] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const contestTitle = params.get("titulo") || "";
    const edital = params.get("edital") || "";
    let fontes: string[] = [];
    try { fontes = JSON.parse(params.get("fontes") || "[]"); } catch { fontes = []; }
    if (!fontes.length && edital) fontes = [edital];
    setTitle(contestTitle);
    setSourceUrl(edital);
    if (!contestTitle || !edital) {
      setError("Não recebemos o edital oficial junto com a seleção. Volte à pesquisa e escolha um resultado que tenha o edital de abertura.");
      setLoading(false);
      return;
    }
    fetch("/api/contest/analyze-edital", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: contestTitle, source_urls: fontes }) })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Não foi possível analisar o edital."); setAnalysis(data); })
      .catch(reason => setError(reason instanceof Error ? reason.message : "Falha na análise do edital."))
      .finally(() => setLoading(false));
  }, []);

  const position = analysis?.positions.find((item, index) => String(index) === selected);
  return <main className="shell">
    <header className="top"><a className="brand" href="/">CG<span>.</span></a><span className="top-note">SELEÇÃO DE CARGO</span></header>
    <section className="hero">
      <div className="eyebrow">ETAPA 2 · CARGO E ESPECIALIDADE</div>
      <h1>{title || "Identifique sua prova"}</h1>
      <p className="intro">Estamos analisando o edital oficial para apresentar os cargos e especialidades disponíveis.</p>
      {loading && <div className="catalog-state">Analisando o edital com inteligência artificial. Isso pode levar alguns instantes...</div>}
      {!loading && error && <div className="notice" role="alert">{error}<p><a href="/">Voltar à pesquisa</a></p></div>}
      {!loading && analysis && !analysis.ok && <div className="notice" role="alert">{analysis.notes || "Não foi possível confirmar cargos neste documento."}<p><a href={analysis.source_url || sourceUrl} target="_blank" rel="noreferrer">Abrir documento na banca ↗</a></p><p><a href="/">Voltar à pesquisa</a></p></div>}
      {!loading && analysis?.ok && <>
        <div className="search">
          <p><b>{analysis.positions.length} cargo(s) identificado(s) no edital</b></p>
          {analysis.exam_date && <p className="catalog-meta">Data da prova indicada no edital: {new Date(analysis.exam_date + "T12:00:00").toLocaleDateString("pt-BR")}</p>}
          <label htmlFor="position">Selecione seu cargo / especialidade</label>
          <select id="position" value={selected} onChange={event => setSelected(event.target.value)}>
            <option value="">Escolha uma opção</option>
            {analysis.positions.map((item,index) => <option key={index} value={String(index)}>{item.name}{item.specialty ? " — " + item.specialty : ""}{item.vacancies !== null ? " · " + item.vacancies + " vaga(s)" : ""}</option>)}
          </select>
          {position && <div className="verified-panel">
            <h3>{position.name}{position.specialty ? " — " + position.specialty : ""}</h3>
            {position.vacancies !== null && <p>Vagas: {position.vacancies}</p>}
            {position.subjects.length > 0 && <><h3>Disciplinas identificadas</h3><ul>{position.subjects.map((subject,index)=><li key={index}>{subject}</li>)}</ul></>}
            <p className="notice">Cargo extraído por IA. A seleção foi identificada, mas ainda precisa de validação administrativa. O caderno de questões e o gabarito oficial correspondente precisam ser confirmados antes de liberar o preenchimento.</p>
            <button type="button" disabled>Preenchimento aguardando validação do caderno e gabarito</button>
          </div>}
        </div>
        <p className="admin-help">Fonte: <a href={analysis.source_url || sourceUrl} target="_blank" rel="noreferrer">documento oficial da banca ↗</a>. Confiança da extração: {Math.round(analysis.confidence * 100)}%. Revisão administrativa obrigatória antes da publicação.</p>
      </>}
    </section>
    <footer>Não criamos cargos, disciplinas ou respostas por suposição. O preenchimento só é liberado após validação do caderno e do gabarito oficial.</footer>
  </main>;
}

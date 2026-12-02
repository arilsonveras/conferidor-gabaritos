"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

type RankingRow = {
  position: number;
  displayName: string;
  score: number;
  correct: number;
  wrong: number;
  blank: number;
  total: number;
};

export default function RankingPage() {
  const params = useParams<{ examTypeId: string }>();
  const examTypeId = params.examTypeId;
  const [rows, setRows] = useState<RankingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/ranking?examTypeId=" + encodeURIComponent(examTypeId))
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Não foi possível carregar o ranking.");
        setRows(data.results || []);
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : "Falha ao carregar ranking."))
      .finally(() => setLoading(false));
  }, [examTypeId]);

  return (
    <main className="shell">
      <header className="top"><a className="brand" href="/">CG<span>.</span></a><span className="top-note">RANKING PÚBLICO</span></header>
      <section className="hero">
        <div className="eyebrow">DESEMPENHO DOS PARTICIPANTES</div>
        <h1>Ranking do caderno.</h1>
        <p className="intro">Classificação pela pontuação calculada com o gabarito oficial atual confirmado pela banca. Empates compartilham a mesma posição.</p>
        {loading && <p className="notice">Carregando classificação...</p>}
        {error && <p className="notice" role="alert">{error}</p>}
        {!loading && !error && rows.length === 0 && (
          <div className="search"><h2>Ainda não há participantes no ranking.</h2><p>Somente aparecem aqui candidatos que escolheram um nome público ao iniciar a conferência.</p></div>
        )}
        {!loading && !error && rows.length > 0 && (
          <div className="ranking-list">
            {rows.map((row, index) => (
              <article className="ranking-row" key={row.position + "-" + row.displayName + "-" + index}>
                <div className="ranking-place">{row.position}º</div>
                <div className="ranking-person"><strong>{row.displayName}</strong><span>{row.correct} acertos · {row.wrong} erros · {row.blank} em branco</span></div>
                <div className="ranking-score"><strong>{row.score}</strong><span>pontos</span></div>
              </article>
            ))}
          </div>
        )}
        <p className="ranking-note">Este ranking é uma simulação de desempenho entre participantes da plataforma. Não representa classificação oficial do concurso, lista de aprovados ou resultado publicado pela banca.</p>
        <a className="ranking-back" href="/provas">← Voltar às provas</a>
      </section>
      <footer>Dados pessoais e respostas individuais não são exibidos publicamente.</footer>
    </main>
  );
}

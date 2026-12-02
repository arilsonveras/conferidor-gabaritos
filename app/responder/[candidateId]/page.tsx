"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Question = { id: string; question_number: number; discipline: string | null; module: string | null; annulled: boolean };
type Result = { score: number; correct: number; wrong: number; blank: number; total: number; rulesVerified: boolean; approval: boolean | null; eliminationReasons: string[]; disciplineBreakdown: Array<{discipline:string;total:number;correct:number;blank:number;score:number}> };

export default function AnswerPage() {
  const params = useParams<{ candidateId: string }>();
  const candidateId = params.candidateId;
  const [token, setToken] = useState("");
  const [examTypeId, setExamTypeId] = useState("");
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string,string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [calculating, setCalculating] = useState(false);

  useEffect(() => {
    const savedToken = sessionStorage.getItem("cg_candidate_token") || "";
    const savedId = sessionStorage.getItem("cg_candidate_id") || "";
    const examId = sessionStorage.getItem("cg_exam_type_id") || "";
    let parsed: string[] = [];
    try { parsed = JSON.parse(sessionStorage.getItem("cg_alternatives") || "[]"); } catch {}
    if (!savedToken || savedId !== candidateId || !examId) {
      setError("Esta sessão não contém a chave de acesso da sua conferência. Volte à seleção da prova e inicie novamente.");
      setLoading(false);
      return;
    }
    setToken(savedToken); setExamTypeId(examId); setAlternatives(parsed);
    Promise.all([
      fetch("/api/candidate/questions?examTypeId=" + encodeURIComponent(examId)),
      fetch("/api/candidate/answers?candidateId=" + encodeURIComponent(candidateId), { headers: { "x-candidate-token": savedToken } })
    ]).then(async ([qResponse, aResponse]) => {
      const qData = await qResponse.json(); const aData = await aResponse.json();
      if (!qResponse.ok) throw new Error(qData.error || "Não foi possível carregar as questões.");
      if (!aResponse.ok) throw new Error(aData.error || "Não foi possível recuperar suas respostas.");
      setQuestions(qData.questions || []);
      const initial: Record<string,string> = {};
      for (const row of aData.answers || []) if (row.selected_option) initial[row.question_id] = row.selected_option;
      setAnswers(initial);
    }).catch(reason => setError(reason instanceof Error ? reason.message : "Falha ao abrir a prova."))
      .finally(() => setLoading(false));
  }, [candidateId]);

  const choose = useCallback(async (questionId: string, option: string | null) => {
    if (!token || saving) return;
    setSaving(questionId); setError("");
    const previous = answers[questionId];
    setAnswers(current => { const next = { ...current }; if (option === null) delete next[questionId]; else next[questionId] = option; return next; });
    try {
      const response = await fetch("/api/candidate/answers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateId, accessToken: token, questionId, selectedOption: option })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível salvar a resposta.");
    } catch (reason) {
      setAnswers(current => { const next = { ...current }; if (previous) next[questionId] = previous; else delete next[questionId]; return next; });
      setError(reason instanceof Error ? reason.message : "Falha ao salvar.");
    } finally { setSaving(""); }
  }, [token, saving, answers, candidateId]);

  async function calculate() {
    if (saving) return;
    setCalculating(true); setError("");
    try {
      const response = await fetch("/api/candidate/result", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateId, accessToken: token })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível calcular o resultado.");
      setResult(data);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Falha no cálculo."); }
    finally { setCalculating(false); }
  }

  const answered = Object.keys(answers).length;
  if (loading) return <main className="shell"><p className="notice">Carregando sua prova...</p></main>;

  return (
    <main className="shell">
      <header className="top"><a className="brand" href="/">CG<span>.</span></a><span className="top-note">PREENCHIMENTO DA PROVA</span></header>
      <section className="hero">
        <div className="eyebrow">SUAS RESPOSTAS SÃO SALVAS AUTOMATICAMENTE</div>
        <h1>Preencha seu gabarito.</h1>
        {error && <p className="notice" role="alert">{error}</p>}
        {!error && questions.length === 0 && <p className="notice">Não há questões cadastradas para este caderno.</p>}
        {questions.length > 0 && <>
          <p className="intro">{answered} de {questions.length} questões respondidas. Selecione uma alternativa; você pode alterar suas respostas até solicitar o resultado.</p>
          <div className="search">
            {questions.map(question => (
              <article className="answer-question" key={question.id}>
                <div className="answer-question-head">
                  <strong>Questão {question.question_number}</strong>
                  <span>{question.annulled ? "Anulada no cadastro" : question.discipline || question.module || ""}</span>
                  {saving === question.id && <small>Salvando...</small>}
                </div>
                <div className="answer-options">
                  {alternatives.map(option => <button type="button" key={option} className={answers[question.id] === option ? "answer-option selected" : "answer-option"} disabled={!!saving || !!result} onClick={() => choose(question.id, option)}>{option}</button>)}
                  <button type="button" className="answer-blank" disabled={!!saving || !!result || !answers[question.id]} onClick={() => choose(question.id, null)}>Em branco</button>
                </div>
              </article>
            ))}
            {!result && <button type="button" onClick={calculate} disabled={!!saving || calculating}>{calculating ? "Calculando..." : "Conferir minhas respostas"}</button>}
          </div>
        </>}
        {result && <section className="verified-panel">
          <h2>Resultado da conferência</h2>
          <div className="result-summary">
            <div><strong>{result.correct}</strong><span>Acertos</span></div>
            <div><strong>{result.wrong}</strong><span>Erros</span></div>
            <div><strong>{result.blank}</strong><span>Em branco</span></div>
            <div><strong>{result.total}</strong><span>Total</span></div>
          </div>
          <p>Pontuação calculada: <strong>{result.score}</strong></p>
          {result.rulesVerified
            ? <p>{result.approval ? "Critérios de aprovação cadastrados: atendidos." : "Critérios de aprovação cadastrados: não atendidos."}</p>
            : <p>O gabarito foi comparado, mas as regras de pontuação e eliminação não estão confirmadas. Este resultado não permite declarar aprovação ou reprovação.</p>}
          {result.rulesVerified && result.eliminationReasons?.length > 0 && <ul>{result.eliminationReasons.map((reason,index) => <li key={index}>{reason}</li>)}</ul>}
          {result.disciplineBreakdown?.length > 0 && <><h3>Desempenho por disciplina</h3><ul>{result.disciplineBreakdown.map(item => <li key={item.discipline}>{item.discipline}: {item.correct}/{item.total} acertos</li>)}</ul></>}
          <div className="ranking-actions"><a className="ranking-link" href={examTypeId ? "/ranking/" + examTypeId : "/provas"}>Ver ranking deste caderno</a><button type="button" onClick={() => setResult(null)}>Voltar às respostas</button></div>
        </section>}
      </section>
      <footer>O token de acesso fica armazenado somente nesta sessão do navegador. Não compartilhe o acesso à sua conferência.</footer>
    </main>
  );
}

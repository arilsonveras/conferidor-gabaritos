"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type AnswerKey = { id: string; version_type: string; source_url: string; is_current: boolean; verified_by_admin: boolean };
type ExamType = { id: string; code: string; question_count: number; alternatives: string[]; rules_verified: boolean; structure_status: string; answer_key: AnswerKey };
type Position = { id: string; name: string; specialty: string | null; vacancies: number | null; exam_types: ExamType[] };
type Contest = { id: string; title: string; institution: string | null; organizer: string | null; notice_number: string | null; official_url: string | null; exam_date: string | null; positions: Position[] };

const answerKeyLabel: Record<string, string> = {
  corrected: "Gabarito definitivo corrigido", final: "Gabarito definitivo", preliminary: "Gabarito preliminar"
};

export default function ProvasPage() {
  const router = useRouter();
  const [contests, setContests] = useState<Contest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [contestId, setContestId] = useState("");
  const [positionId, setPositionId] = useState("");
  const [examId, setExamId] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [consent, setConsent] = useState(false);
  const [requestedSearchUnavailable, setRequestedSearchUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/catalog").then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Falha ao carregar o catálogo.");
      if (active) {
        const available = data.results || [];
        setContests(available);
        const params = new URLSearchParams(window.location.search);
        const requestedContest = params.get("concurso");
        const requestedSearch = params.get("busca");
        if (requestedContest && available.some((item: Contest) => item.id === requestedContest)) {
          setContestId(requestedContest);
        } else if (requestedSearch) {
          const normalized = requestedSearch.trim().toLocaleLowerCase("pt-BR");
          const match = available.find((item: Contest) => item.title.trim().toLocaleLowerCase("pt-BR") === normalized);
          if (match) setContestId(match.id);
          else setRequestedSearchUnavailable(true);
        }
        if (data.message) setError(data.message);
      }
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Falha ao carregar catálogo."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const contest = contests.find(item => item.id === contestId);
  const positions = contest?.positions || [];
  const position = positions.find(item => item.id === positionId);
  const exams = position?.exam_types || [];
  const exam = exams.find(item => item.id === examId);

  function changeContest(value: string) { setContestId(value); setPositionId(""); setExamId(""); setError(""); }
  function changePosition(value: string) { setPositionId(value); setExamId(""); }

  async function startCandidate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contest || !position || !exam) return;
    setStarting(true); setError("");
    try {
      const response = await fetch("/api/candidate/start", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contestId: contest.id, positionId: position.id, examTypeId: exam.id, fullName, email, displayName, consent })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível iniciar a conferência.");
      sessionStorage.setItem("cg_candidate_id", data.candidateId);
      sessionStorage.setItem("cg_candidate_token", data.accessToken);
      sessionStorage.setItem("cg_exam_type_id", exam.id);
      sessionStorage.setItem("cg_alternatives", JSON.stringify(exam.alternatives));
      router.push("/responder/" + data.candidateId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao iniciar a conferência.");
    } finally { setStarting(false); }
  }

  return (
    <main className="shell">
      <header className="top"><a className="brand" href="/">CG<span>.</span></a><span className="top-note">CATÁLOGO DE PROVAS</span></header>
      <section className="hero">
        <div className="eyebrow">SELEÇÃO COM BASE EM DOCUMENTOS VALIDADOS</div>
        <h1>Encontre a prova que você realizou.</h1>
        <p className="intro">Os cargos, especialidades, cadernos e gabaritos são carregados de fontes oficiais e só aparecem após validação.</p>
        {loading && <p className="notice">Carregando provas cadastradas...</p>}
        {!loading && requestedSearchUnavailable && <div className="notice">Este concurso foi localizado na pesquisa, mas ainda não possui caderno e gabarito oficial validados para preenchimento. Assim que a validação for concluída, ele ficará disponível aqui.</div>}
        {!loading && contests.length === 0 && <div className="search">
          <h2>Catálogo em preparação</h2>
          <p>{error || "Ainda não há provas publicadas com caderno e gabarito oficial validados."}</p>
          <p>As opções aparecerão aqui quando o edital, a estrutura do caderno e o gabarito correspondente forem confirmados.</p>
          <a href="/">Voltar à pesquisa de concursos</a>
        </div>}
        {contests.length > 0 && <div className="search">
          <label htmlFor="contest">Concurso</label>
          <select id="contest" value={contestId} onChange={event => changeContest(event.target.value)}>
            <option value="">Selecione o concurso</option>
            {contests.map(item => <option key={item.id} value={item.id}>{item.title}{item.organizer ? " — " + item.organizer : ""}</option>)}
          </select>
          {contest && <>
            {contest.institution && <p className="catalog-meta">Órgão: {contest.institution}</p>}
            {contest.exam_date && <p className="catalog-meta">Data da prova: {new Date(contest.exam_date + "T12:00:00").toLocaleDateString("pt-BR")}</p>}
            <label htmlFor="position">Cargo / especialidade</label>
            <select id="position" value={positionId} onChange={event => changePosition(event.target.value)}>
              <option value="">Selecione o cargo</option>
              {positions.map(item => <option key={item.id} value={item.id}>{item.name}{item.specialty ? " — " + item.specialty : ""}</option>)}
            </select>
          </>}
          {position && <>
            <label htmlFor="exam">Tipo de prova / caderno</label>
            <select id="exam" value={examId} onChange={event => setExamId(event.target.value)}>
              <option value="">Selecione sua prova</option>
              {exams.map(item => <option key={item.id} value={item.id}>{item.code} — {item.question_count} questões</option>)}
            </select>
          </>}
          {exam && <div className="verified-panel">
            <h3>Prova identificada</h3>
            <p>{position?.name}{position?.specialty ? " — " + position.specialty : ""}</p>
            <p>{exam.question_count} questões · Alternativas: {exam.alternatives.join(", ")}</p>
            <p className="catalog-meta">Caderno validado · {answerKeyLabel[exam.answer_key.version_type] || "Gabarito oficial validado"}</p>
            {exam.answer_key.source_url && <a href={exam.answer_key.source_url} target="_blank" rel="noreferrer">Consultar gabarito oficial ↗</a>}
            {contest?.official_url && <p><a href={contest.official_url} target="_blank" rel="noreferrer">Consultar edital oficial ↗</a></p>}
            <hr />
            <h3>Identifique sua conferência</h3>
            <form onSubmit={startCandidate}>
              <label htmlFor="fullName">Nome completo</label>
              <input id="fullName" value={fullName} onChange={event => setFullName(event.target.value)} autoComplete="name" required minLength={3} maxLength={160} />
              <label htmlFor="email">E-mail</label>
              <input id="email" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required maxLength={254} />
              <label htmlFor="displayName">Nome para exibição (opcional)</label>
              <input id="displayName" value={displayName} onChange={event => setDisplayName(event.target.value)} maxLength={60} placeholder="Como deseja aparecer no ranking, se houver?" />
              <label className="consent-row"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required /> Autorizo o uso dos dados informados para registrar e recuperar minha conferência de prova. Meu token de acesso será mantido nesta sessão.</label>
              <button type="submit" disabled={starting || !consent}>{starting ? "Preparando prova..." : "Começar a preencher respostas"}</button>
            </form>
            {exam.rules_verified
              ? <p>As regras de correção estão confirmadas para cálculo de resultado.</p>
              : <p>O gabarito está confirmado, mas as regras de pontuação e eliminação ainda não. O sistema poderá conferir acertos, sem declarar aprovação ou reprovação.</p>}
          </div>}
        </div>}
        {!loading && error && contests.length > 0 && <p className="notice" role="alert">{error}</p>}
      </section>
      <footer>Somente provas com caderno validado e gabarito atual confirmado em fonte oficial são exibidas. Nenhuma opção é criada por suposição.</footer>
    </main>
  );
}

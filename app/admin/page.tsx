"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

type Contest = { id:string; title:string; institution:string|null; organizer:string|null; status:string; positions:Array<{id:string;name:string;specialty:string|null;exam_types:Array<{id:string;code:string;question_count:number;structure_status:string;questions:Array<{id:string}>;answer_key_versions:Array<{id:string;version_type:string;is_current:boolean;verified_by_admin:boolean;verified_automatically?:boolean;answers?:Record<string,string>;source_url?:string;extraction_confidence?:number|null}>}>}> };

export default function AdminPage() {
  const [authenticated,setAuthenticated]=useState(false);
  const [checking,setChecking]=useState(true);
  const [password,setPassword]=useState("");
  const [contests,setContests]=useState<Contest[]>([]);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [analysisResult,setAnalysisResult]=useState("");
  const [selectedContest,setSelectedContest]=useState("");
  const [selectedPosition,setSelectedPosition]=useState("");
  const [selectedExam,setSelectedExam]=useState("");
  const [contestForm,setContestForm]=useState({title:"",institution:"",organizer:"",notice_number:"",official_url:"",exam_date:""});
  const [positionForm,setPositionForm]=useState({name:"",specialty:"",vacancies:""});
  const [examForm,setExamForm]=useState({code:"",question_count:"",alternatives:"A,B,C,D,E"});
  const [questionsJson,setQuestionsJson]=useState("");
  const [keyForm,setKeyForm]=useState({version_type:"final",source_url:"",answers:""});
  const [importForm,setImportForm]=useState({document_type:"booklet",version_type:"final",document_url:""});
  const [importResult,setImportResult]=useState<any>(null);
  const [discoveryResults,setDiscoveryResults]=useState<any[]>([]);
  const [discoveryNotice,setDiscoveryNotice]=useState("");
  const [classificationResult,setClassificationResult]=useState<any>(null);
  const positions=contests.find(c=>c.id===selectedContest)?.positions||[];
  const exams=positions.find(p=>p.id===selectedPosition)?.exam_types||[];
  const chosenExam=exams.find(e=>e.id===selectedExam);
  const stats=useMemo(()=>({contests:contests.length,positions:contests.reduce((n,c)=>n+c.positions.length,0),exams:contests.reduce((n,c)=>n+c.positions.reduce((m,p)=>m+p.exam_types.length,0),0)}),[contests]);

  async function load() {
    const response=await fetch("/api/admin");
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||"Falha ao carregar painel.");
    setContests(data.contests||[]);
  }
  useEffect(()=>{fetch("/api/admin/session").then(r=>r.json()).then(async d=>{if(d.authenticated){setAuthenticated(true);await load();}}).catch(()=>{}).finally(()=>setChecking(false));},[]);

  async function login(e:FormEvent){e.preventDefault();setBusy(true);setMessage("");try{const r=await fetch("/api/admin/session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});const d=await r.json();if(!r.ok)throw new Error(d.error);setAuthenticated(true);setPassword("");await load();}catch(e){setMessage(e instanceof Error?e.message:"Falha no acesso.");}finally{setBusy(false);}}
  async function action(body:Record<string,unknown>){setBusy(true);setMessage("");try{const r=await fetch("/api/admin",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error(d.error||"Operação não concluída.");setMessage("Operação realizada com sucesso.");await load();if(body.action==="create_contest")setContestForm({title:"",institution:"",organizer:"",notice_number:"",official_url:"",exam_date:""});if(body.action==="create_position")setPositionForm({name:"",specialty:"",vacancies:""});if(body.action==="create_exam_type")setExamForm({code:"",question_count:"",alternatives:"A,B,C,D,E"});}catch(e){setMessage(e instanceof Error?e.message:"Falha na operação.");}finally{setBusy(false);}}
  async function analyzeNotice(){
    if(!selectedContest){setMessage("Selecione o concurso cadastrado para analisar.");return;}
    setBusy(true);setMessage("");setAnalysisResult("");
    try{
      const response=await fetch("/api/admin/analyze",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contest_id:selectedContest})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Falha na análise do edital.");
      setAnalysisResult(JSON.stringify(data,null,2));
      setMessage(data.eligible
        ? "Análise concluída. Cargos e cadernos identificados foram importados como rascunho."
        : "Documento analisado, mas não foi aceito como edital de abertura completo. Nenhum cargo foi cadastrado.");
      await load();
    }catch(e){setMessage(e instanceof Error?e.message:"Falha na análise automática.");}
    finally{setBusy(false);}
  }
  async function discoverOfficialDocuments(){
    if(!selectedContest){setMessage("Selecione o concurso para localizar os documentos.");return;}
    setBusy(true);setMessage("");setDiscoveryResults([]);setDiscoveryNotice("");
    try{
      const response=await fetch("/api/admin/discover-documents",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contest_id:selectedContest})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Falha na pesquisa.");
      setDiscoveryResults(data.results||[]);
      setDiscoveryNotice(data.notice||"");
      setMessage((data.results||[]).length+" documento(s) oficial(is) localizado(s).");
    }catch(e){setMessage(e instanceof Error?e.message:"Falha ao localizar documentos oficiais.");}
    finally{setBusy(false);}
  }
  async function identifyOfficialDocument(item:any){
    if(!selectedContest){setMessage("Selecione o concurso antes de identificar o documento.");return;}
    setBusy(true);setMessage("");setClassificationResult(null);
    try{
      const response=await fetch("/api/admin/classify-document",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contest_id:selectedContest,document_url:item.url})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Falha ao identificar documento.");
      setClassificationResult(data);
      if(!data.matched){
        setMessage("A IA não conseguiu associar este PDF a um caderno com segurança. Nenhum caderno foi selecionado.");
        return;
      }
      setSelectedExam(data.exam_type_id);
      setImportForm({document_url:item.url,document_type:data.document_type,version_type:data.version_type||"final"});
      setMessage("Documento identificado: "+data.position+(data.specialty?" — "+data.specialty:"")+" · "+(data.booklet_code||"caderno correspondente")+". Confira a identificação antes de importar.");
      document.getElementById("official-pdf-import")?.scrollIntoView({behavior:"smooth",block:"center"});
    }catch(e){setMessage(e instanceof Error?e.message:"Falha ao identificar o documento.");}
    finally{setBusy(false);}
  }
  async function importOfficialDocument(e:FormEvent){
    e.preventDefault();
    if(!selectedExam){setMessage("Selecione o caderno que receberá o documento.");return;}
    setBusy(true);setMessage("");setImportResult(null);
    try{
      const response=await fetch("/api/admin/import-document",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...importForm,exam_type_id:selectedExam})});
      const data=await response.json();setImportResult(data);
      if(!response.ok)throw new Error(data.error||"Falha na importação.");
      setMessage(data.saved?data.message:(data.warning||"A extração não foi salva."));
      await load();
    }catch(e){setMessage(e instanceof Error?e.message:"Falha na importação automática.");}
    finally{setBusy(false);}
  }
  async function submitQuestions(e:FormEvent){e.preventDefault();try{const parsed=JSON.parse(questionsJson);await action({action:"import_questions",exam_type_id:selectedExam,questions:parsed});}catch(e){setMessage(e instanceof Error?e.message:"JSON de questões inválido.");}}
  async function submitKey(e:FormEvent){e.preventDefault();try{const parsed=JSON.parse(keyForm.answers);await action({action:"create_answer_key",exam_type_id:selectedExam,...keyForm,answers:parsed});}catch(e){setMessage(e instanceof Error?e.message:"JSON do gabarito inválido.");}}

  if(checking)return <main className="shell admin-shell"><p>Verificando acesso...</p></main>;
  if(!authenticated)return <main className="shell admin-shell"><header className="top"><a className="brand" href="/">CG<span>.</span></a><span className="top-note">ÁREA RESTRITA</span></header><section className="admin-login"><div className="eyebrow">ACESSO ADMINISTRATIVO</div><h1>Painel de controle</h1><p>Área exclusiva para cadastrar e validar concursos, provas e gabaritos.</p><form className="search" onSubmit={login}><label htmlFor="admin-password">Senha administrativa</label><input id="admin-password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/><button disabled={busy}>{busy?"Verificando...":"Entrar"}</button></form>{message&&<p className="notice">{message}</p>}</section></main>;

  return <main className="shell admin-shell">
    <header className="top"><a className="brand" href="/">CG<span>.</span></a><div className="admin-header"><span className="top-note">PAINEL ADMINISTRATIVO</span><button className="secondary-button" onClick={async()=>{await fetch("/api/admin/session",{method:"DELETE"});setAuthenticated(false);}}>Sair</button></div></header>
    <section className="admin-hero"><div className="eyebrow">GESTÃO DO CATÁLOGO</div><h1>Administração</h1><p>Cadastre os dados extraídos dos documentos oficiais. A publicação só é liberada após validação do caderno e do gabarito.</p>
      <div className="admin-stats"><div><strong>{stats.contests}</strong><span>Concursos</span></div><div><strong>{stats.positions}</strong><span>Cargos</span></div><div><strong>{stats.exams}</strong><span>Cadernos</span></div></div>
      {message&&<p className="notice" role="status">{message}</p>}
      <div className="search admin-card" style={{marginTop:24}}>
        <h2>Análise automática via Vercel AI Gateway</h2>
        <p>Selecione o concurso já cadastrado. O Gemini 2.5 Flash, pelo Vercel AI Gateway, vai analisar o edital no domínio oficial da banca e extrair cargos, especialidades, vagas e estrutura de provas quando essas informações estiverem expressas no documento.</p>
        <label>Concurso para analisar
          <select value={selectedContest} onChange={e=>setSelectedContest(e.target.value)}>
            <option value="">Selecione o concurso</option>
            {contests.map(c=><option key={c.id} value={c.id}>{c.title} — {c.organizer||"Banca não informada"}</option>)}
          </select>
        </label>
        <button type="button" disabled={busy||!selectedContest} onClick={analyzeNotice}>{busy?"Analisando documento...":"Analisar edital e cadastrar automaticamente"}</button>
        {analysisResult&&<pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",fontSize:12,marginTop:16,padding:14,background:"rgba(127,127,127,.10)",borderRadius:10}}>{analysisResult}</pre>}
        <p className="admin-help">A análise não publica automaticamente. Editais incompletos, retificações isoladas e documentos de demanda serão recusados. Questões e gabaritos só serão importados após análise dos respectivos documentos oficiais.</p>
      </div>
    </section>
    <section className="search admin-card" style={{marginTop:24}}>
      <h2>Localizar documentos automaticamente</h2>
      <p>Pesquise pelo nome do concurso e pela banca. O sistema procura editais, anexos, cadernos e gabaritos, filtrando os resultados para os domínios oficiais autorizados.</p>
      <label>Concurso para pesquisar<select value={selectedContest} onChange={e=>{setSelectedContest(e.target.value);setDiscoveryResults([]);}}><option value="">Selecione o concurso</option>{contests.map(c=><option key={c.id} value={c.id}>{c.title} — {c.organizer||"Banca não informada"}</option>)}</select></label>
      <button type="button" disabled={busy||!selectedContest} onClick={discoverOfficialDocuments}>{busy?"Pesquisando páginas oficiais...":"Pesquisar documentos oficiais"}</button>
      {discoveryNotice&&<p className="admin-help">{discoveryNotice}</p>}
      {classificationResult&&<p className="admin-help">Última identificação: {classificationResult.matched?"correspondência confirmada":"sem correspondência segura"} · Confiança: {classificationResult.confidence==null?"não informada":Math.round(classificationResult.confidence*100)+"%"} · {classificationResult.reason}</p>}
      {discoveryResults.length>0&&<div style={{marginTop:16,display:"grid",gap:12}}>
        {discoveryResults.map((item:any)=><article key={item.url} style={{padding:12,border:"1px solid var(--border, #ddd)",borderRadius:10}}>
          <strong>{item.kind}</strong><p style={{margin:"6px 0"}}>{item.label}</p>
          <p className="admin-help">Origem: {item.found_on}</p>
          <a href={item.url} target="_blank" rel="noreferrer">Abrir documento oficial</a>
          <button type="button" className="secondary-button" style={{marginTop:8}} disabled={busy} onClick={()=>identifyOfficialDocument(item)}>Identificar cargo e caderno com IA</button>
        </article>)}
      </div>}
      {discoveryResults.length===0&&discoveryNotice&&<p className="admin-help">Nenhum documento oficial foi encontrado nesta pesquisa. Você pode tentar novamente mais tarde.</p>}
    </section>
    <section id="official-pdf-import" className="search admin-card" style={{marginTop:24}}>
      <h2>Importar caderno ou gabarito oficial com IA</h2>
      <p>Informe o link direto do PDF publicado pela banca. O Gemini extrai os dados e salva somente quando a sequência estiver completa. O resultado fica pendente de conferência administrativa.</p>
      <form className="search" onSubmit={importOfficialDocument}>
        <label>Caderno de prova<select required value={selectedExam} onChange={e=>setSelectedExam(e.target.value)}><option value="">Selecione</option>{contests.flatMap(c=>c.positions.flatMap(pos=>pos.exam_types.map(ex=><option key={ex.id} value={ex.id}>{c.title} · {pos.name} · {ex.code}</option>)))}</select></label>
        <label>Documento<select value={importForm.document_type} onChange={e=>setImportForm({...importForm,document_type:e.target.value})}><option value="booklet">Caderno de questões (PDF)</option><option value="answer_key">Gabarito oficial (PDF)</option></select></label>
        {importForm.document_type==="answer_key"&&<label>Versão do gabarito<select value={importForm.version_type} onChange={e=>setImportForm({...importForm,version_type:e.target.value})}><option value="preliminary">Preliminar</option><option value="final">Definitivo</option><option value="corrected">Definitivo corrigido</option></select></label>}
        <label>Link direto do PDF oficial<input required type="url" value={importForm.document_url} onChange={e=>setImportForm({...importForm,document_url:e.target.value})} placeholder="https://.../prova.pdf"/></label>
        <button disabled={busy||!selectedExam}>{busy?"Baixando e analisando PDF...":"Analisar e importar documento"}</button>
      </form>
      {importResult&&<pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",fontSize:12,marginTop:16,padding:14,background:"rgba(127,127,127,.10)",borderRadius:10}}>{JSON.stringify(importResult,null,2)}</pre>}
      <p className="admin-help">Somente domínios oficiais autorizados, HTTPS e PDFs de até 15 MB. Questões incompletas não são gravadas. Gabaritos importados não ficam ativos até aprovação manual.</p>
      <div style={{marginTop:20}}>
        <h3>Gabaritos aguardando aprovação</h3>
        {contests.flatMap(c=>c.positions.flatMap(pos=>pos.exam_types.flatMap(ex=>ex.answer_key_versions.filter(k=>!k.verified_by_admin&&!k.verified_automatically).map(k=><article key={k.id} style={{padding:"12px 0",borderTop:"1px solid var(--border, #ddd)"}}><strong>{c.title} · {pos.name} · {ex.code}</strong><p className="admin-help">{k.version_type} · {Object.keys(k.answers||{}).length}/{ex.question_count} respostas · Confiança: {k.extraction_confidence==null?"não informada":Math.round(Number(k.extraction_confidence)*100)+"%"}</p><a href={k.source_url} target="_blank" rel="noreferrer">Conferir PDF oficial</a><button type="button" style={{marginTop:8}} disabled={busy} onClick={()=>{if(confirm("Você conferiu visualmente todas as respostas com o PDF oficial?"))action({action:"approve_extracted_key",answer_key_id:k.id});}}>Aprovar após conferência</button></article>))))}
        {!contests.some(c=>c.positions.some(pos=>pos.exam_types.some(ex=>ex.answer_key_versions.some(k=>!k.verified_by_admin&&!k.verified_automatically))))&&<p className="admin-help">Nenhum gabarito pendente.</p>}
      </div>
    </section>
    <section className="admin-grid">
      <form className="search admin-card" onSubmit={e=>{e.preventDefault();action({action:"create_contest",...contestForm});}}><h2>1. Cadastrar concurso</h2>
        {([["title","Nome do concurso"],["institution","Órgão contratante"],["organizer","Banca organizadora"],["notice_number","Número do edital"],["official_url","URL do edital oficial da banca"]] as const).map(([key,label])=><label key={key}>{label}<input required={key==="title"} value={contestForm[key]} onChange={e=>setContestForm({...contestForm,[key]:e.target.value})}/></label>)}
        <label>Data da prova<input type="date" value={contestForm.exam_date} onChange={e=>setContestForm({...contestForm,exam_date:e.target.value})}/></label><button disabled={busy}>Salvar como rascunho</button>
      </form>
      <form className="search admin-card" onSubmit={e=>{e.preventDefault();action({action:"create_position",contest_id:selectedContest,...positionForm});}}><h2>2. Cadastrar cargo</h2><label>Concurso<select required value={selectedContest} onChange={e=>{setSelectedContest(e.target.value);setSelectedPosition("");setSelectedExam("");}}><option value="">Selecione</option>{contests.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label><label>Nome do cargo<input required value={positionForm.name} onChange={e=>setPositionForm({...positionForm,name:e.target.value})}/></label><label>Especialidade<input value={positionForm.specialty} onChange={e=>setPositionForm({...positionForm,specialty:e.target.value})}/></label><label>Vagas<input type="number" min="0" value={positionForm.vacancies} onChange={e=>setPositionForm({...positionForm,vacancies:e.target.value})}/></label><button disabled={busy||!selectedContest}>Cadastrar cargo</button></form>
      <form className="search admin-card" onSubmit={e=>{e.preventDefault();action({action:"create_exam_type",position_id:selectedPosition,...examForm});}}><h2>3. Cadastrar caderno</h2><label>Cargo<select required value={selectedPosition} onChange={e=>{setSelectedPosition(e.target.value);setSelectedExam("");}}><option value="">Selecione</option>{positions.map(p=><option key={p.id} value={p.id}>{p.name}{p.specialty?" — "+p.specialty:""}</option>)}</select></label><label>Código / tipo do caderno<input required value={examForm.code} onChange={e=>setExamForm({...examForm,code:e.target.value})} placeholder="Ex.: Tipo 1 — Amarela"/></label><label>Quantidade de questões<input type="number" min="1" max="300" required value={examForm.question_count} onChange={e=>setExamForm({...examForm,question_count:e.target.value})}/></label><label>Alternativas separadas por vírgula<input value={examForm.alternatives} onChange={e=>setExamForm({...examForm,alternatives:e.target.value})}/></label><button disabled={busy||!selectedPosition}>Cadastrar caderno</button></form>
      <form className="search admin-card" onSubmit={submitQuestions}><h2>4. Importar questões</h2><label>Caderno<select required value={selectedExam} onChange={e=>setSelectedExam(e.target.value)}><option value="">Selecione</option>{contests.flatMap(c=>c.positions.flatMap(p=>p.exam_types.map(x=><option key={x.id} value={x.id}>{c.title} · {p.name} · {x.code}</option>)))}</select></label><p className="admin-help">Cole uma lista JSON com numeração contínua e disciplina de cada questão.</p><textarea required rows={7} value={questionsJson} onChange={e=>setQuestionsJson(e.target.value)} placeholder={'[{"question_number":1,"discipline":"Português"},{"question_number":2,"discipline":"Matemática"}]'}/><button disabled={busy||!selectedExam}>Importar questões</button></form>
      <form className="search admin-card" onSubmit={submitKey}><h2>5. Registrar gabarito oficial</h2><label>Tipo do gabarito<select value={keyForm.version_type} onChange={e=>setKeyForm({...keyForm,version_type:e.target.value})}><option value="preliminary">Preliminar</option><option value="final">Definitivo</option><option value="corrected">Definitivo corrigido</option></select></label><label>URL oficial da banca<input required type="url" value={keyForm.source_url} onChange={e=>setKeyForm({...keyForm,source_url:e.target.value})}/></label><label>Respostas em JSON<textarea required rows={7} value={keyForm.answers} onChange={e=>setKeyForm({...keyForm,answers:e.target.value})} placeholder={'{"1":"A","2":"C"}'}/></label><button disabled={busy||!selectedExam}>Salvar e validar gabarito</button></form>
      <div className="search admin-card"><h2>6. Validar e publicar</h2><label>Caderno para validar<select value={selectedExam} onChange={e=>setSelectedExam(e.target.value)}><option value="">Selecione</option>{contests.flatMap(c=>c.positions.flatMap(p=>p.exam_types.map(x=><option key={x.id} value={x.id}>{c.title} · {p.name} · {x.code}</option>)))}</select></label>{chosenExam&&<p className="admin-help">Questões cadastradas: {chosenExam.questions.length}/{chosenExam.question_count} · Estrutura: {chosenExam.structure_status}</p>}<button disabled={busy||!selectedExam} onClick={()=>action({action:"set_exam_verified",exam_type_id:selectedExam})}>Validar caderno</button><hr/><label>Concurso para publicar<select value={selectedContest} onChange={e=>setSelectedContest(e.target.value)}><option value="">Selecione</option>{contests.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label><button disabled={busy||!selectedContest} onClick={()=>action({action:"set_contest_status",contest_id:selectedContest,status:"published"})}>Publicar concurso</button></div>
    </section>
    <section className="admin-list"><h2>Concursos cadastrados</h2>{contests.map(c=><article key={c.id}><div><strong>{c.title}</strong><span>{c.organizer||"Banca não informada"} · {c.positions.length} cargo(s) · {c.status}</span></div><button className="secondary-button" disabled={busy||c.status==="published"} onClick={()=>action({action:"set_contest_status",contest_id:c.id,status:"published"})}>Publicar</button></article>)}</section>
    <footer>O painel valida a integridade estrutural e a origem do gabarito. A revisão humana do conteúdo do documento continua obrigatória antes da publicação.</footer>
  </main>;
}

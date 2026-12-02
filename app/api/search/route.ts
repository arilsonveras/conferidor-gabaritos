import { NextRequest, NextResponse } from "next/server";

const BOARDS: Record<string,string[]> = {
  FGV:["fgv.br","conhecimento.fgv.br"],
  CEBRASPE:["cebraspe.org.br"],
  FCC:["concursosfcc.com.br"],
  AOCP:["institutoaocp.org.br"],
  CONSULPLAN:["consulplan.net"],
  IBFC:["ibfc.org.br"],
  VUNESP:["vunesp.com.br"],
  IDECAN:["idecan.org.br"],
  QUADRIX:["quadrix.org.br"],
  FUNDATEC:["fundatec.org.br"],
  IADES:["iades.com.br"],
  FUMARC:["fumarc.com.br"],
  LEGALLE:["legalleconcursos.com.br"],
  ACCESS:["access.org.br"]
};

function officialHost(host: string) {
  return Object.entries(BOARDS).find(([,domains])=>domains.some(d=>host===d||host.endsWith("."+d)));
}

function decodeXml(value:string) {
  return value.replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'");
}

export async function GET(request: NextRequest) {
  const q=(request.nextUrl.searchParams.get("q")||"").trim();
  if(q.length<3) return NextResponse.json({results:[],error:"Digite pelo menos três caracteres."},{status:400});
  if(q.length>160) return NextResponse.json({results:[],error:"Pesquisa muito longa."},{status:400});
  const domainQuery=Object.values(BOARDS).flat().map(d=>"site:"+d).join(" OR ");
  const searchQuery=encodeURIComponent(q+" concurso edital prova gabarito ("+domainQuery+")");
  const url="https://www.bing.com/search?format=rss&q="+searchQuery;
  try {
    const response=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; ConferidorDeGabaritos/1.0)"},cache:"no-store",signal:AbortSignal.timeout(12000)});
    if(!response.ok) throw new Error("Serviço de pesquisa indisponível.");
    const xml=await response.text();
    const items=[...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(m=>m[1]);
    const results=items.flatMap(item=>{
      const title=decodeXml(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1]||"").replace(/<[^>]+>/g,"").trim();
      const link=decodeXml(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1]||"").trim();
      const description=decodeXml(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1]||"").replace(/<[^>]+>/g,"").trim();
      try {
        const parsed=new URL(link); const board=officialHost(parsed.hostname);
        if(!board||!title||!link) return [];
        return [{title,source_url:link,board:board[0],description,status:"Fonte oficial da banca"}];
      } catch { return []; }
    });
    const unique=[...new Map(results.map(r=>[r.source_url,r])).values()].slice(0,12);
    return NextResponse.json({results:unique,source:"official-exam-board-domains"});
  } catch(error) {
    return NextResponse.json({results:[],error:error instanceof Error?error.message:"Não foi possível concluir a pesquisa."},{status:503});
  }
}

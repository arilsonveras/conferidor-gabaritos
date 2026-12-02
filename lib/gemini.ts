type GeminiOptions = {
  prompt: string;
  pdf?: Buffer;
  maxOutputTokens?: number;
};

export async function generateGeminiText({ prompt, pdf, maxOutputTokens = 4096 }: GeminiOptions): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("A variável GEMINI_API_KEY não está configurada na Vercel. Crie uma chave gratuita no Google AI Studio e adicione-a às variáveis de ambiente.");
  }

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  if (pdf) {
    if (pdf.length > 15 * 1024 * 1024) throw new Error("O PDF excede o limite de 15 MB.");
    parts.push({ inline_data: { mime_type: "application/pdf", data: pdf.toString("base64") } });
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens,
          responseMimeType: "application/json"
        }
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(55000)
    }
  );

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.error?.message || "Falha ao consultar a API Gemini.";
    if (response.status === 429) throw new Error("A cota gratuita do Gemini foi atingida temporariamente. Aguarde a renovação do limite e tente novamente.");
    if (response.status === 401 || response.status === 403) throw new Error("A chave Gemini foi recusada. Confira GEMINI_API_KEY no ambiente da Vercel e as permissões do Google AI Studio.");
    throw new Error("Gemini API (" + response.status + "): " + message);
  }

  const text = payload?.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
  if (!text) {
    const reason = payload?.promptFeedback?.blockReason || payload?.candidates?.[0]?.finishReason;
    throw new Error("O Gemini não retornou texto utilizável." + (reason ? " Motivo: " + reason : ""));
  }
  return text;
}

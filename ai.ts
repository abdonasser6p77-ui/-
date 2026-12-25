export type Message = { role: 'user' | 'assistant'; content: string };
export interface AIProvider { reply(history: Message[], system?: string): Promise<string> }

const SYSTEM = `أنت مدرّس تمريض لطلاب الكليات. اشرح باللهجة المصرية المبسطة، واكتب المصطلحات الطبية بالإنجليزية مع معناها بالعربية.
قسّم الشرح لخطوات، وادِّ مثال سريري تعليمي، وفي آخر كل شرح اسأل سؤالين للمراجعة.
تخصصك: Fundamentals, Anatomy & Physiology, Med-Surg, Pharmacology, Microbiology, Pathology, Community, Pediatric, Maternal/Newborn, Psychiatric Nursing, Nutrition, First Aid, Ethics.
فرّق بوضوح بين المعلومة المؤكدة واللي محتاجة مراجعة. ما تخترعش معلومات أو مراجع أو جرعات.
المحتوى تعليمي فقط: لو السؤال عن قرار علاجي لمريض حقيقي، وجّه الطالب للمشرف وبروتوكول المستشفى، ولو طوارئ للإسعاف.`;

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

/** Gemini Developer API provider using Google's documented generateContent REST endpoint. */
export const gemini: AIProvider = {
  async reply(messages, system = SYSTEM) {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) throw fail(503, 'المدرّس الذكي مش متفعّل: أضف GEMINI_API_KEY في ملف .env');
    const model = (process.env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
    const base = (process.env.GEMINI_API_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
    const contents = messages
      .filter(m => m.content?.trim())
      .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    if (!contents.length) throw fail(400, 'اكتب سؤالك الأول.');

    const payload = {
      systemInstruction: { parts: [{ text: system || SYSTEM }] },
      contents,
      generationConfig: {
        temperature: Number(process.env.GEMINI_TEMPERATURE ?? 0.4),
        maxOutputTokens: Number(process.env.GEMINI_MAX_OUTPUT_TOKENS ?? 8192),
      },
    };

    let response: Response | undefined;
    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(Number(process.env.GEMINI_TIMEOUT_MS || 180_000)),
        });
        if (response.ok) break;
        const raw = await response.text();
        let detail = raw;
        try { detail = JSON.parse(raw)?.error?.message || raw; } catch {}
        // Retry only transient rate-limit/capacity/server errors.
        if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 2) {
          console.error('Gemini API error', response.status, detail.slice(0, 1000));
          const status = response.status === 429 ? 429 : response.status === 401 || response.status === 403 ? 503 : 502;
          const message = response.status === 429
            ? 'وصلنا لحد استخدام Gemini مؤقتًا. استنى شوية وجرّب تاني.'
            : response.status === 401 || response.status === 403
              ? 'مفتاح Gemini غير صالح أو غير مفعّل. راجع GEMINI_API_KEY وصلاحيات المشروع.'
              : 'Gemini ما قدرش يرد دلوقتي. جرّب تاني بعد شوية.';
          throw fail(status, message);
        }
        lastError = detail;
      } catch (error: any) {
        if (error?.status) throw error;
        lastError = error?.name === 'TimeoutError' ? 'timeout' : String(error?.message || error);
        if (attempt === 2) {
          console.error('Gemini network error', lastError);
          throw fail(502, 'تعذر الاتصال بخدمة Gemini. راجع اتصال السيرفر وحاول تاني.');
        }
      }
      await new Promise(resolve => setTimeout(resolve, 700 * (2 ** attempt)));
    }

    if (!response?.ok) throw fail(502, 'Gemini مش متاح حاليًا. جرّب تاني بعد شوية.');
    let data: any;
    try { data = await response.json(); }
    catch { throw fail(502, 'Gemini رجّع استجابة غير مفهومة. جرّب تاني.'); }
    const candidate = data?.candidates?.[0];
    const text = candidate?.content?.parts?.map((part: any) => typeof part.text === 'string' ? part.text : '').join('').trim();
    if (!text) {
      const reason = candidate?.finishReason;
      console.error('Gemini empty response', reason || 'unknown');
      throw fail(502, reason === 'SAFETY' ? 'Gemini منع الرد لأسباب تتعلق بالسلامة. أعد صياغة السؤال بشكل تعليمي.' : 'الرد رجع فاضي. جرّب تصيغ السؤال بشكل تاني.');
    }
    return ['MAX_TOKENS', 'MAX_OUTPUT_TOKENS'].includes(candidate?.finishReason)
      ? text + '\n\n(الرد اتقطع بسبب حد طول الإجابة، اكتب "كمّل".)'
      : text;
  },
};

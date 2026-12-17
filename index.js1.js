// نبراس — Cloudflare Worker (سيرفر مجاني ما ينام)
// يدعم ذكاء مجاني (Gemini) أو Claude. المتغيرات (Secrets) في إعدادات الـ Worker:
//   GEMINI_API_KEY     مفتاح مجاني من aistudio.google.com  (الخيار المجاني)
//   ANTHROPIC_API_KEY  مفتاح Claude (مدفوع)               (اختياري)
//   APP_PASSWORD       كلمة سر تحطها أيضًا في إعدادات التطبيق (اختياري)
//   (بدون أي مفتاح) الـ Binding الموجود في wrangler.jsonc (Nibras#EA) يشغّل ذكاء Cloudflare المجاني
//   PROVIDER           gemini أو claude أو workersai لو تبغى تحدد المزود (اختياري)
//   AI_MODEL           لتغيير نموذج Cloudflare المجاني (اختياري)
//   GEMINI_MODEL_QUICK / GEMINI_MODEL_DEFAULT / GEMINI_MODEL_COMPLEX  لتغيير النماذج (اختياري)
const CLAUDE_MODELS = { quick: "claude-haiku-5-5", default: "claude-sonnet-5-5", complex: "claude-opus-5-5" };
const GEMINI_MODELS = { quick: "gemini-flash-lite-latest", default: "gemini-flash-latest", complex: "gemini-flash-latest" };
// اسم الـ Binding في wrangler.jsonc هو Nibras#EA، ونقبل AI كمان
const getAI = env => env["Nibras#EA"] || env.AI;
const WORKERS_AI_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const SYSTEM_PROMPT = "أنت «نبراس»، مساعد ذكاء اصطناعي ودود وذكي. تحل الألغاز خطوة بخطوة وتجيب عن الأسئلة في كل المجالات (علوم، برمجة، ثقافة، ألعاب، دراسة، حياة يومية) بوضوح. ترد بنفس لغة المستخدم، والعربية افتراضيًا. ترفض بلطف وبجملة قصيرة أي طلب فيه غش (مثل حل اختبار بشكل غير نزيه أو تزوير) أو استغلال أو أذى (اختراق، احتيال، ابتزاز، استغلال الناس أو الثغرات لضرر)، وتقترح بديلًا مفيدًا مشروعًا إن وجد. استخدم نصًا بسيطًا بلا تنسيق Markdown ثقيل، والأكواد داخل كتل ```.";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const fail = (error, status) => ({ error, status });

async function askClaude(env, tier, system, clean) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: CLAUDE_MODELS[tier] || CLAUDE_MODELS.default, max_tokens: 4096, system, messages: clean })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return fail("تعذر الرد من الذكاء الاصطناعي، جرّب مرة ثانية.", 502);
  const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  return { text, truncated: j.stop_reason === "max_tokens" };
}

async function askGemini(env, tier, system, clean) {
  const model = env["GEMINI_MODEL_" + String(tier || "default").toUpperCase()] || GEMINI_MODELS[tier] || GEMINI_MODELS.default;
  const contents = [];
  for (const m of clean) {
    const role = m.role === "assistant" ? "model" : "user";
    const parts = typeof m.content === "string"
      ? [{ text: m.content }]
      : m.content.map(b => b.type === "image"
          ? { inlineData: { mimeType: b.source.media_type, data: b.source.data } }
          : { text: b.text });
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts); else contents.push({ role, parts });
  }
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": env.GEMINI_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { maxOutputTokens: 8192 }
    })
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 429) return fail("خلص الحد المجاني حاليًا، جرّب بعد شوي.", 429);
  if (!r.ok) return fail("تعذر الرد من الذكاء الاصطناعي، جرّب مرة ثانية.", 502);
  const c = j.candidates && j.candidates[0];
  const text = c && c.content && c.content.parts ? c.content.parts.map(p => p.text || "").join("") : "";
  if (!text) return fail("ما جاء رد (ممكن انحجب). جرّب صياغة ثانية.", 502);
  return { text, truncated: c.finishReason === "MAX_TOKENS" };
}

async function askWorkersAI(env, tier, system, clean) {
  const messages = [{ role: "system", content: system }];
  for (const m of clean) {
    const isText = typeof m.content === "string";
    const text = isText ? m.content : m.content.filter(b => b.type === "text").map(b => b.text).join("\n");
    const hadImg = !isText && m.content.some(b => b.type === "image");
    messages.push({ role: m.role, content: (hadImg ? "[أرفق المستخدم صورة، وهذا الوضع ما يقدر يشوفها] " : "") + text });
  }
  let out;
  try {
    out = await getAI(env).run(env.AI_MODEL || WORKERS_AI_MODEL, { messages, max_tokens: 4096 });
  } catch (e) {
    return fail("تعذر الرد من الذكاء المجاني، ممكن خلص الحد اليومي. جرّب بعد شوي.", 502);
  }
  const ch = out && out.choices && out.choices[0];
  const text = (out && (out.response || (out.result && out.result.response))) || (ch && ch.message && ch.message.content) || "";
  if (!text) return fail("ما جاء رد، جرّب مرة ثانية.", 502);
  return { text, truncated: !!(ch && ch.finish_reason === "length") };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (url.pathname === "/api/health") {
      const base = { ok: true, service: "Nibras Worker", status: "online" };
      if (url.searchParams.get("debug") === "1")
        return json({ ...base, version: "2.1", providers: { gemini: !!env.GEMINI_API_KEY, claude: !!env.ANTHROPIC_API_KEY, workersai: !!getAI(env) }, password: !!env.APP_PASSWORD });
      return json(base);
    }
    if (url.pathname !== "/api/chat" || req.method !== "POST") return json({ ok: false, error: "غير موجود." }, 404);

    const has = { gemini: !!env.GEMINI_API_KEY, claude: !!env.ANTHROPIC_API_KEY, workersai: !!getAI(env) };
    const provider = has[env.PROVIDER] ? env.PROVIDER : env.PROVIDER ? null : (has.gemini ? "gemini" : has.claude ? "claude" : has.workersai ? "workersai" : null);
    if (!provider) return json({ ok: false, error: "مفتاح الذكاء الاصطناعي غير مضبوط في السيرفر." }, 503);
    if (env.APP_PASSWORD) {
      const t = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (t !== env.APP_PASSWORD) return json({ ok: false, error: "غير مصرح بالدخول." }, 401);
    }
    if (Number(req.headers.get("content-length") || 0) > 8000000) return json({ ok: false, error: "الطلب كبير." }, 413);

    let body;
    try { body = await req.json(); } catch (e) { return json({ ok: false, error: "طلب غير صالح." }, 400); }
    const { messages, tier, instr, kb } = body || {};
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40)
      return json({ ok: false, error: "طلب غير صالح." }, 400);

    const clean = [];
    for (const m of messages) {
      if (!m || typeof m.content !== "string") continue;
      const role = m.role === "assistant" ? "assistant" : "user";
      const content = m.content.slice(0, 40000);
      if (role === "user" && Array.isArray(m.images) && m.images.length) {
        const blocks = m.images.slice(0, 4)
          .filter(i => i && typeof i.data === "string" && /^image\/(jpeg|png|gif|webp)$/.test(i.media_type))
          .map(i => ({ type: "image", source: { type: "base64", media_type: i.media_type, data: i.data } }));
        clean.push({ role, content: [...blocks, { type: "text", text: content }] });
      } else clean.push({ role, content });
    }
    while (clean.length && clean[0].role !== "user") clean.shift();
    if (!clean.length) return json({ ok: false, error: "طلب غير صالح." }, 400);

    let system = SYSTEM_PROMPT;
    if (typeof kb === "string" && kb) system += kb.slice(0, 26000);
    if (typeof instr === "string" && instr) system += "\n\n[تعليمات الوضع: " + instr.slice(0, 2000) + "]";

    try {
      const out = provider === "claude" ? await askClaude(env, tier, system, clean)
        : provider === "gemini" ? await askGemini(env, tier, system, clean)
        : await askWorkersAI(env, tier, system, clean);
      if (out.error) return json({ ok: false, error: out.error }, out.status);
      return json({ ok: true, text: out.text, truncated: out.truncated });
    } catch (e) {
      return json({ ok: false, error: "تأخر الرد، جرّب مرة ثانية." }, 504);
    }
  }
};

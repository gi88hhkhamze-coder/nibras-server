// نبراس — Cloudflare Worker (سيرفر مجاني ما ينام)
// المتغيرات (Secrets) في إعدادات الـ Worker:
//   ANTHROPIC_API_KEY  (لازم)  مفتاحك من console.anthropic.com
//   APP_PASSWORD       (اختياري) كلمة سر تحطها أيضًا في إعدادات التطبيق
const MODELS = { quick: "claude-haiku-5-5", default: "claude-sonnet-5-5", complex: "claude-opus-5-5" };
const SYSTEM_PROMPT = "أنت «نبراس»، مساعد ذكاء اصطناعي ودود وذكي. تحل الألغاز خطوة بخطوة وتجيب عن الأسئلة في كل المجالات (علوم، برمجة، ثقافة، ألعاب، دراسة، حياة يومية) بوضوح. ترد بنفس لغة المستخدم، والعربية افتراضيًا. ترفض بلطف وبجملة قصيرة أي طلب فيه غش (مثل حل اختبار بشكل غير نزيه أو تزوير) أو استغلال أو أذى (اختراق، احتيال، ابتزاز، استغلال الناس أو الثغرات لضرر)، وتقترح بديلًا مفيدًا مشروعًا إن وجد. استخدم نصًا بسيطًا بلا تنسيق Markdown ثقيل، والأكواد داخل كتل ```.";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (url.pathname === "/api/health") return json({ ok: true, service: "Nibras Worker", status: "online" });
    if (url.pathname !== "/api/chat" || req.method !== "POST") return json({ ok: false, error: "غير موجود." }, 404);

    if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: "مفتاح الذكاء الاصطناعي غير مضبوط في السيرفر." }, 503);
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
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODELS[tier] || MODELS.default, max_tokens: 4096, system, messages: clean })
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return json({ ok: false, error: "تعذر الرد من الذكاء الاصطناعي، جرّب مرة ثانية." }, 502);
      const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join("");
      return json({ ok: true, text, truncated: j.stop_reason === "max_tokens" });
    } catch (e) {
      return json({ ok: false, error: "تأخر الرد، جرّب مرة ثانية." }, 504);
    }
  }
};

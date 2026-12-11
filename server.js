const express = require("express");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
const PORT = process.env.PORT || 3000;

// ضع كلمة سر قوية جدًا في متغيرات البيئة (Environment Variables) على الاستضافة السحابية
const APP_PASSWORD = process.env.NIBRAS_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");

if (!APP_PASSWORD || APP_PASSWORD.length < 16) {
  console.warn("⚠️ تحذير: عيّن متغير البيئة NIBRAS_PASSWORD بكلمة سر قوية (16 حرفًا أو أكثر).");
}

app.use(helmet());
app.use(express.json({ limit: "2mb" }));

// تحديد عدد طلبات تسجيل الدخول لمنع التخمين
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 دقيقة
  max: 10, // أقصى 10 محاولات لكل IP خلال 15 دقيقة
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "محاولات كثيرة، حاول بعد 15 دقيقة." }
});

// تحديد معدل الطلبات العامة للـ API
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});

// تخزين مؤقت للرموز النشطة في الذاكرة (يمكن نقله لـ Redis أو قاعدة بيانات في الإنتاج)
const activeTokens = new Map(); // token -> expiresAt

function constantTimeCompare(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createSessionToken() {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 1000 * 60 * 60 * 24; // صالح لمدة 24 ساعة
  activeTokens.set(token, expiresAt);
  return token;
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!token) {
    return res.status(401).json({ ok: false, error: "غير مصرح بالدخول." });
  }

  const expiresAt = activeTokens.get(token);
  if (!expiresAt || Date.now() > expiresAt) {
    activeTokens.delete(token);
    return res.status(401).json({ ok: false, error: "الجلسة منتهية أو غير صالحة." });
  }

  next();
}

// فحص حالة السيرفر
app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "Nibras Secure Cloud Server", status: "online" });
});

// تسجيل الدخول بكلمة السر القوية للحصول على رمز وصول (Token)
app.post("/api/login", authLimiter, (req, res) => {
  const { password } = req.body || {};
  if (!APP_PASSWORD || typeof password !== "string") {
    return res.status(400).json({ ok: false, error: "طلب غير صالح." });
  }

  const valid = constantTimeCompare(password, APP_PASSWORD);
  if (!valid) {
    return res.status(401).json({ ok: false, error: "كلمة السر غير صحيحة." });
  }

  const token = createSessionToken();
  return res.json({
    ok: true,
    token,
    expiresInSeconds: 86400
  });
});

// تسجيل الخروج وإبطال الرمز
app.post("/api/logout", requireAuth, (req, res) => {
  const token = req.headers.authorization.slice(7).trim();
  activeTokens.delete(token);
  res.json({ ok: true, message: "تم تسجيل الخروج بنجاح." });
});

// مسار محمي كمثال لربط تطبيق نبراس بالسيرفر
app.post("/api/nibras/ping", apiLimiter, requireAuth, (req, res) => {
  res.json({
    ok: true,
    message: "تم التحقق بنجاح والاتصال بالسيرفر السحابي مؤمّن.",
    timestamp: new Date().toISOString()
  });
});

app.listen(PORT, () => {
  console.log(`✅ Nibras Server running on port ${PORT}`);
});
    

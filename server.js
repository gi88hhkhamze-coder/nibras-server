const express = require("express");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
const PORT = process.env.PORT || 3000;

const APP_PASSWORD = process.env.NIBRAS_PASSWORD || "";

app.use(helmet());
app.use(express.json({ limit: "2mb" }));

// السماح لتطبيق نبراس بالاتصال بالسيرفر من المتصفح (CORS)
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "محاولات كثيرة، حاول بعد 15 دقيقة." }
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});

const activeTokens = new Map();

function constantTimeCompare(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createSessionToken() {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 1000 * 60 * 60 * 24;
  activeTokens.set(token, expiresAt);
  return token;
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return res.status(401).json({ ok: false, error: "غير مصرح بالدخول." });

  const expiresAt = activeTokens.get(token);
  if (!expiresAt || Date.now() > expiresAt) {
    activeTokens.delete(token);
    return res.status(401).json({ ok: false, error: "الجلسة منتهية أو غير صالحة." });
  }
  next();
}

app.get("/", (req, res) => {
  res.json({ ok: true, service: "Nibras Secure Cloud Server", status: "online" });
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "Nibras Secure Cloud Server", status: "online" });
});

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
  return res.json({ ok: true, token, expiresInSeconds: 86400 });
});

app.post("/api/logout", requireAuth, (req, res) => {
  const token = req.headers.authorization.slice(7).trim();
  activeTokens.delete(token);
  res.json({ ok: true, message: "تم تسجيل الخروج بنجاح." });
});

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

// Web Push без библиотек (T-20261129-06): подпись VAPID (RFC 8292, ES256) и шифрование сообщения
// (RFC 8291, aes128gcm) на встроенном crypto Node. Только чистые функции: без базы и без словаря.
// Ключи: PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY, PUSH_VAPID_SUBJECT (переменные Vercel).
// Пару создаёт scripts/vapid-keys.mjs. Нет ключей — уведомления выключены, остальное работает.
import crypto from "crypto";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const fromB64 = (s) => Buffer.from(String(s || "").replace(/-/g, "+").replace(/_/g, "/"), "base64");

// Значение из панели хостинга часто вставляют «как есть»: с «ИМЯ=», кавычками, пробелами, переносами
// (грабли ZOND 25.11). Чистим и приводим к base64url без «=».
export function cleanKey(v) {
  let s = String(v == null ? "" : v).trim().replace(/^["'`\s]+/, "");
  s = s.replace(/^(?:export\s+)?[A-Z][A-Z0-9_]{2,40}\s*[=:]\s*(?=\S{20,})/, "");
  s = s.replace(/["'`\s,;]/g, "").replace(/=+$/, "");
  return s.replace(/\+/g, "-").replace(/\//g, "_");
}
function cleanSubject(v) {
  let s = String(v == null ? "" : v).trim().replace(/^(?:export\s+)?PUSH_VAPID_SUBJECT\s*[=:]\s*/, "").replace(/["'`\s]/g, "");
  if (!s) return "mailto:bayluxhome@gmail.com";
  if (/^(mailto:|https:\/\/)/i.test(s)) return s;
  return s.includes("@") ? "mailto:" + s : "mailto:bayluxhome@gmail.com";
}

// Разбор ключей. { ok:true, publicKey, key, subject } или { ok:false, problem } — причина без значений:
// no_keys (ни одного), one_key (только один), bad_public, bad_private, pair (ключи из разных пар).
let cache = { sig: null, cfg: null };
export function vapidConfig(env = process.env) {
  const sig = `${env.PUSH_VAPID_PUBLIC_KEY || ""}|${env.PUSH_VAPID_PRIVATE_KEY || ""}|${env.PUSH_VAPID_SUBJECT || ""}`;
  if (cache.sig === sig) return cache.cfg;
  const cfg = parse(env);
  cache = { sig, cfg };
  return cfg;
}
function parse(env) {
  const a = cleanKey(env.PUSH_VAPID_PUBLIC_KEY), b = cleanKey(env.PUSH_VAPID_PRIVATE_KEY);
  if (!a && !b) return { ok: false, problem: "no_keys" };
  if (!a || !b) return { ok: false, problem: "one_key" };
  let pub = fromB64(a), priv = fromB64(b);
  if (pub.length === 32 && priv.length === 65) [pub, priv] = [priv, pub]; // ключи перепутаны местами
  if (pub.length !== 65 || pub[0] !== 4) return { ok: false, problem: "bad_public" };
  if (priv.length !== 32) return { ok: false, problem: "bad_private" };
  try {
    const e = crypto.createECDH("prime256v1");
    e.setPrivateKey(priv);
    if (!e.getPublicKey().equals(pub)) return { ok: false, problem: "pair" };
    const key = crypto.createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)), d: b64u(priv) } });
    return { ok: true, publicKey: b64u(pub), key, subject: cleanSubject(env.PUSH_VAPID_SUBJECT) };
  } catch { return { ok: false, problem: "bad_private" }; }
}

// Заголовок Authorization (RFC 8292): JWT на 12 часов для службы уведомлений этого адреса.
export function vapidHeader(cfg, endpoint, now = Date.now()) {
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: cfg.subject }));
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key: cfg.key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${cfg.publicKey}`;
}

const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

// Шифрование одного сообщения (RFC 8291 + RFC 8188, одна запись). p256dh и auth — из подписки браузера.
export function encryptPush(plain, p256dh, auth, test = {}) {
  const uaPub = fromB64(p256dh), authSecret = fromB64(auth);
  if (uaPub.length !== 65 || uaPub[0] !== 4 || authSecret.length < 16) throw new Error("bad subscription keys");
  const ecdh = crypto.createECDH("prime256v1");
  if (test.privateKey) ecdh.setPrivateKey(test.privateKey); else ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPub);
  const salt = test.salt || crypto.randomBytes(16);
  const ikm = hmac(hmac(authSecret, secret), Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const enc = Buffer.concat([c.update(Buffer.concat([Buffer.from(plain), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, enc]);
}

// Адреса подписок принимаем только у служб Chrome/Android, Safari/iPhone, Firefox и Edge:
// иначе сервер можно было бы заставить слать запросы на произвольный адрес.
const HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
export function endpointOk(u) {
  try { const x = new URL(String(u)); return x.protocol === "https:" && String(u).length <= 1000 && HOSTS.some((r) => r.test(x.hostname)); }
  catch { return false; }
}

// Отправка одного сообщения на одно устройство. gone = подписка умерла (404/410) — её надо отключить.
export async function sendPush(cfg, sub, payload, { ttl = 86400, urgency = "high", fetchImpl = fetch } = {}) {
  try {
    const body = encryptPush(Buffer.from(JSON.stringify(payload)), sub.p256dh, sub.auth);
    const r = await fetchImpl(sub.endpoint, {
      method: "POST",
      headers: { Authorization: vapidHeader(cfg, sub.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: urgency },
      body, signal: AbortSignal.timeout(8000),
    });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
  } catch (e) {
    return { ok: false, status: 0, gone: false, error: e?.name === "TimeoutError" ? "timeout" : "network" };
  }
}

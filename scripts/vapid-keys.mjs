// Пара ключей VAPID для уведомлений приложения админки Baylux (T-20261129-06).
// Запуск (один раз, на компьютере Дмитрия, в папке baylux-site):   node scripts/vapid-keys.mjs
// Значения внести в Vercel → Project → Settings → Environment Variables (Production), затем Redeploy.
// Вставлять ТОЛЬКО значение после знака «=», без имени переменной и без кавычек.
// Закрытый ключ никому не пересылать и в чат не вставлять. Повторный запуск даёт НОВУЮ пару:
// после её замены в Vercel всем нужно заново нажать «Включить уведомления».
import crypto from "node:crypto";

const e = crypto.createECDH("prime256v1");
e.generateKeys();
console.log("PUSH_VAPID_PUBLIC_KEY=" + e.getPublicKey().toString("base64url"));
const d = e.getPrivateKey();
console.log("PUSH_VAPID_PRIVATE_KEY=" + Buffer.concat([Buffer.alloc(32 - d.length), d]).toString("base64url"));
console.log("PUSH_VAPID_SUBJECT=mailto:bayluxhome@gmail.com");

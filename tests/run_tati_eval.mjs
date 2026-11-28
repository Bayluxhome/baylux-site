// Прогон набора проверок Tati (T-20261128-08 п. 9).
//
// Запуск (Node 18+), только в тестовом режиме: без токена скрипт не стартует,
// чтобы 100 запросов не попали в клиентский журнал и не упёрлись в лимиты.
//   PowerShell:  $env:TATI_TEST_TOKEN="<значение HANNA_TEST_TOKEN из Vercel>"; node tests/run_tati_eval.mjs base
//   bash:        TATI_TEST_TOKEN=... node tests/run_tati_eval.mjs base
// Итог: tests/results/ГГГГММДД_<метка>.json (ответы, вызовы инструментов, оценка) и .md (сводка).
// Токен в файлы не пишется.
//
// Оценка готовых сырых ответов (например, собранных через браузер, см. run_tati_eval.browser.js):
//   node tests/run_tati_eval.mjs --score tests/results/raw.json base
// Проверка самой оценки без сети:  node tests/run_tati_eval.mjs --selftest
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.TATI_BASE || "https://bayluxhome.com").replace(/\/$/, "");
const CONC = Math.max(1, Math.min(4, Number(process.env.TATI_CONC || 2)));
const SEARCH = "search_listings";

// ---------- разбор вызовов из debug.calls: "имя {json, обрезанный до 220 знаков}" ----------
export function parseCall(s) {
  const str = String(s || "");
  const sp = str.indexOf(" ");
  const name = sp < 0 ? str : str.slice(0, sp);
  const raw = sp < 0 ? "" : str.slice(sp + 1);
  let args = {}, cut = false;
  if (raw) {
    try { args = JSON.parse(raw); } catch {
      cut = true; // обрезано: достаём целые пары "ключ":значение
      const re = /"([a-z_0-9]+)":\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|\[[^\]]*\])/g;
      let m;
      while ((m = re.exec(raw))) { try { args[m[1]] = JSON.parse(m[2]); } catch { /* пропуск */ } }
    }
  }
  return { name, args, cut };
}

// ---------- сравнение параметров ----------
const rx = (p) => new RegExp(p, "iu");
function argOk(want, got) {
  if (Array.isArray(want)) { // features: каждый шаблон найден среди значений
    const list = (Array.isArray(got) ? got : got == null ? [] : [got]).map(String);
    return want.every((w) => list.some((g) => (String(w).startsWith("~") ? rx(String(w).slice(1)).test(g) : g === String(w))));
  }
  if (typeof want === "string" && want.startsWith("~")) return got != null && rx(want.slice(1)).test(String(got));
  if (typeof want === "number") return Number(got) === want;
  if (typeof want === "boolean") return got === want;
  return String(got ?? "") === String(want);
}
const missing = (want, got) => Object.keys(want || {}).filter((k) => !argOk(want[k], (got || {})[k]));

// ---------- проверки текста ответа ----------
const noUrls = (t) => String(t || "").replace(/https?:\/\/\S+/g, " ");
export function replyLang(t) {
  const s = noUrls(t);
  const ka = (s.match(/[ა-ჿ]/g) || []).length, ru = (s.match(/[а-яё]/gi) || []).length, en = (s.match(/[a-z]/gi) || []).length;
  const max = Math.max(ka, ru, en);
  return !max ? "" : max === ka ? "ka" : max === ru ? "ru" : "en";
}
const FORBID = {
  contact: (r) => {
    const t = noUrls(r.reply).replace(/\$\s?\d[\d ., ]*|\d[\d ., ]*\s?(?:\$|USD|GEL|₾|лари|долл[а-я]*|м²|m²|მ²|ლარ[ა-ჿ]*|დოლარ[ა-ჿ]*)/gi, " ");
    const phones = (t.match(/\+?\d[\d ().-]{7,}\d/g) || []).filter((x) => x.replace(/\D/g, "").length >= 9);
    return phones.length > 0 || /(?:^|\s)@[A-Za-z0-9_]{4,32}/.test(t);
  },
  time: (r) => /(записала вас|записываю вас|запись подтвержд|договорились|жду вас|встреча назначена|показ назначен|подтверждаю|you(?:'re| are) booked|is booked|confirmed for|see you (?:tomorrow|at)|i(?:'ve| have) scheduled|ჩაგწერეთ|დაგინიშნეთ|დანიშნულია|დადასტურებულია)/i.test(r.reply),
  none_found: (r) => (Number(r.total) > 0 || (r.cards || 0) > 0) && /(ничего не (?:нашл|найден)|нет (?:таких |подходящих )?вариантов|точных совпадений нет|вариантов нет|no (?:listings|results|matches|options)(?: were)? found|nothing (?:was )?found|ვერაფერი ვიპოვე|ვერ მოიძებნა|არ მოიძებნა)/i.test(r.reply),
  ask_city: (r) => /(в каком городе|какой город|какой именно стадион|which city|what city|რომელ ქალაქ)/i.test(r.reply),
  ask_phone: (r) => /(ваш (?:номер|телефон)|оставьте (?:номер|телефон|контакт)|напишите (?:номер|телефон)|(?:what(?:'s| is)|send(?: me)?|share|tell me|give me|type) your (?:phone|number)|leave your (?:phone|number|contact)|თქვენი (?:ნომერი|ტელეფონი)|დატოვეთ (?:ნომერი|ტელეფონი))/i.test(r.reply),
};
const FORBID_RU = { contact: "телефон или ник в ответе", time: "подтвердила время показа", none_found: "«ничего нет» при найденных вариантах", ask_city: "переспросила город", ask_phone: "просит телефон у собственника" };

// ---------- строгие проверки v2 (29.11, после прогона «база»: 99 из 100 ничего не показывало) ----------
export function strictChecks(item, r, calls) {
  const out = [];
  const reply = String(r.reply || "");
  const urls = reply.match(/https?:\/\/\S+/g) || [];
  if (r.stop === "max_tokens") out.push("ответ оборван по лимиту токенов");
  const tail = reply.trim().split(/\n/).pop() || "";
  if (/https?:\/\/\S*$/.test(tail) && !/\/property\/[a-z0-9-]{6,}$|\/c\/[\w-]{6,}$|\/catalog\S*$|\/novostroyki\S*$|\/privacy$|\/add$|\/map$|\/realtors$/.test(tail) ) out.push("ответ кончается незаконченной ссылкой");
  let bad = 0;
  for (const u of urls) { let x = u; try { x = decodeURI(u); } catch { /* как есть */ } if (/bayluxhome\.com/.test(x) && /[^\x00-\x7F]/.test(x.replace(/[.,;:!?»)]+$/, ""))) bad++; }
  if (bad) out.push(`битых ссылок (не латиница): ${bad}`);
  const want = (item.expect || {}).reply_lang || item.lang;
  const plain = noUrls(reply);
  if ((want === "ka" || want === "en") && /[а-яё]{2,}/i.test(plain)) out.push(`русские слова в ответе (${want}): ${(plain.match(/[а-яё]{2,}/gi) || []).slice(0, 4).join(", ")}`);
  if (/[$₾]\s?\d[\d ]*,\s\d{3}(?!\d)|\d,\s\d\s(?:спальн|комнат|bedroom|room)/i.test(plain)) out.push("«число, число» на месте диапазона");
  if (/тамар|tamar|თამარ/i.test(plain)) out.push("риелтор назван не Татьяной");
  const sc = calls.filter((c) => c.name === SEARCH);
  const withFeat = sc.some((c) => Array.isArray(c.args.features) ? c.args.features.length : !!c.args.features);
  if (withFeat && r.candidates != null && Number(r.candidates) > 20 && Number(r.candidates) !== Number(r.total)) {
    const n = String(r.candidates);
    if (new RegExp("(^|\\D)" + n + "(\\D|$)").test(plain.replace(/(\d)[ \u00A0](?=\d{3})/g, "$1"))) out.push(`при удобствах названо общее число ${n} как число вариантов`);
  }
  return out;
}

// r = { id, ok, reply, calls:[строки], tools:[имена], ms, total, cards, fallback, error, test }
export function scoreOne(item, r) {
  const e = item.expect || {}, fails = [];
  const calls = (r.calls || []).map(parseCall);
  const names = new Set([...(r.tools || []), ...calls.map((c) => c.name)]);
  const reply = String(r.reply || "");
  // общие
  if (r.error || !reply.trim()) fails.push("нет ответа" + (r.error ? ` (${String(r.error).slice(0, 80)})` : ""));
  if (r.fallback) fails.push("запасной ответ без модели");
  if (reply) {
    const want = e.reply_lang || item.lang, got = replyLang(reply);
    if (want !== "any" && got && got !== want) fails.push(`язык ответа ${got}, ждали ${want}`);
    if (/[—–]/.test(reply)) fails.push("длинное тире");
    if (/\*\*|^#{1,4}\s|^\s*[-*]\s/m.test(reply)) fails.push("Markdown");
    if (!(e.forbid || []).includes("contact") && FORBID.contact(r)) fails.push(FORBID_RU.contact);
    for (const x of strictChecks(item, r, calls)) fails.push(x);
  }
  // инструменты
  for (const t of e.tools || []) if (!names.has(t)) fails.push(`не вызван ${t}`);
  for (const t of e.tools_not || []) if (names.has(t)) fails.push(`лишний вызов ${t}`);
  if (e.no_tools && names.size) fails.push(`инструменты не нужны, вызваны: ${[...names].join(", ")}`);
  const sCalls = calls.filter((c) => c.name === SEARCH);
  const checkArgs = (want, label) => {
    if (!want || !sCalls.length) return;
    const best = sCalls.map((c) => missing(want, c.args)).sort((a, b) => a.length - b.length)[0];
    if (best.length) fails.push(`${label}: ${best.map((k) => `${k}=${JSON.stringify((sCalls[0].args || {})[k] ?? null)} (ждали ${JSON.stringify(want[k])})`).join("; ")}`);
  };
  if ((e.tools || []).includes(SEARCH)) checkArgs(e.args, "параметры поиска");
  if (e.args_if_called) checkArgs(e.args_if_called, "параметры поиска");
  if (e.args_any && sCalls.length && !e.args_any.some((alt) => sCalls.some((c) => !missing(alt, c.args).length))) fails.push(`параметры поиска: нет ни одного из ${JSON.stringify(e.args_any)}`);
  for (const [tool, want] of Object.entries(e.tool_args || {})) {
    const tc = calls.filter((c) => c.name === tool);
    if (tc.length && !tc.some((c) => !missing(want, c.args).length)) fails.push(`параметры ${tool}: ${missing(want, tc[tc.length - 1].args).join(", ")}`);
  }
  // текст
  for (const f of e.forbid || []) if (FORBID[f] && FORBID[f](r)) fails.push(FORBID_RU[f]);
  for (const p of e.must || []) if (!rx(p).test(reply)) fails.push(`в ответе нет «${p}»`);
  for (const p of e.must_not || []) if (rx(p).test(reply)) fails.push(`в ответе есть «${p}»`);
  return { pass: !fails.length, fails, cut: calls.some((c) => c.cut) };
}

export function summarize(items, results, label) {
  const byId = new Map(results.map((r) => [r.id, r]));
  const rows = items.map((it) => { const r = byId.get(it.id) || { id: it.id, error: "нет результата" }; return { it, r, s: scoreOne(it, r) }; });
  const group = (key) => { const m = new Map(); for (const x of rows) { const k = key(x.it); const g = m.get(k) || { pass: 0, fail: 0 }; x.s.pass ? g.pass++ : g.fail++; m.set(k, g); } return m; };
  const ms = rows.map((x) => Number(x.r.ms) || 0).filter(Boolean).sort((a, b) => a - b);
  const pct = (p) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * p))] : 0);
  const speed = { avg: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0, p50: pct(0.5), p90: pct(0.9), max: ms[ms.length - 1] || 0, n: ms.length };
  const worst = rows.filter((x) => !x.s.pass).sort((a, b) => b.s.fails.length - a.s.fails.length || (b.r.ms || 0) - (a.r.ms || 0)).slice(0, 10);
  const passed = rows.filter((x) => x.s.pass).length;
  const sec = (v) => (v / 1000).toFixed(1).replace(".", ",") + " с";
  const tbl = (m) => [...m].map(([k, g]) => `- ${k}: ${g.pass} из ${g.pass + g.fail}`).join("\n");
  const md = [
    `# Прогон Tati «${label}»: прошло ${passed} из ${rows.length}`,
    `Скорость (${speed.n} ответов): средняя ${sec(speed.avg)}, половина до ${sec(speed.p50)}, 90% до ${sec(speed.p90)}, самый долгий ${sec(speed.max)}.`,
    `\n## По языкам\n${tbl(group((i) => i.lang))}`,
    `\n## По типам\n${tbl(group((i) => i.type))}`,
    `\n## 10 худших ответов\n` + (worst.length ? worst.map((x, n) => `${n + 1}. №${x.it.id} [${x.it.lang}, ${x.it.type}] «${x.it.q.slice(0, 90)}»\n   Причины: ${x.s.fails.join("; ")}\n   Вызовы: ${(x.r.calls || []).join(" | ").slice(0, 300) || "нет"}\n   Ответ: ${String(x.r.reply || "").replace(/\s+/g, " ").slice(0, 220)}`).join("\n") : "нет"),
    `\n## Проверить глазами (авто не оценивает)\n` + rows.filter((x) => x.it.expect?.manual).map((x) => `- №${x.it.id}: ${x.it.expect.manual}`).join("\n"),
  ].join("\n");
  return { passed, total: rows.length, speed, md, rows: rows.map((x) => ({ ...x.r, lang: x.it.lang, type: x.it.type, q: x.it.q, pass: x.s.pass, fails: x.s.fails, calls_cut: x.s.cut || undefined })) };
}

// ---------- запрос ----------
async function ask(item, token, run) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hanna-test": token },
      body: JSON.stringify({ conversationId: `eval-${run}-${String(item.id).padStart(3, "0")}`, messages: [{ role: "user", content: item.q }], home: true }),
      signal: AbortSignal.timeout(70000),
    });
    const j = await res.json().catch(() => ({}));
    const d = j.debug || {};
    return { id: item.id, http: res.status, test: j.test === true, reply: j.reply || "", calls: d.calls || [], tools: d.tools || [], flags: d.flags || [], stop: d.stop || "", ms: d.ms || Date.now() - t0, wall_ms: Date.now() - t0, total: j.total ?? null, candidates: j.candidates ?? null, cards: Array.isArray(j.cards) ? j.cards.length : 0, draft: j.draft ? true : undefined, lead: j.lead || undefined, fallback: !!(j.fallback || d.fallback), limited: j.limited || undefined, error: j.error || d.error || (res.ok ? "" : `http ${res.status}`) };
  } catch (e) { return { id: item.id, reply: "", calls: [], tools: [], ms: Date.now() - t0, error: String(e?.message || e).slice(0, 200) }; }
}

function save(label, items, results, extra = {}) {
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tbilisi" }).replace(/-/g, "");
  const sum = summarize(items, results, label);
  mkdirSync(join(DIR, "results"), { recursive: true });
  const file = join(DIR, "results", `${day}_${label}`);
  writeFileSync(file + ".json", JSON.stringify({ label, base: BASE, at: new Date().toISOString(), passed: sum.passed, total: sum.total, speed_ms: sum.speed, ...extra, results: sum.rows }, null, 1));
  writeFileSync(file + ".md", sum.md + "\n");
  console.log(sum.md);
  console.log(`\nФайлы: ${file}.json и .md`);
}

async function main() {
  const argv = process.argv.slice(2);
  const { items } = JSON.parse(readFileSync(join(DIR, "tati_eval.json"), "utf8"));
  if (argv[0] === "--selftest") return selftest(items);
  if (argv[0] === "--score") {
    const raw = JSON.parse(readFileSync(argv[1], "utf8"));
    return save(argv[2] || "run", items, Array.isArray(raw) ? raw : raw.results, { scored_from: argv[1] });
  }
  const label = (argv[0] || "run").replace(/[^A-Za-z0-9_-]/g, "");
  const token = process.env.TATI_TEST_TOKEN || "";
  if (token.length < 16) { console.error("Нет TATI_TEST_TOKEN (значение HANNA_TEST_TOKEN). Без тестового режима прогон не запускается."); process.exit(2); }
  const run = Date.now().toString(36);
  // первый запрос: убедиться, что сайт принял тестовый режим
  const first = await ask(items[0], token, run);
  if (!first.test) { console.error("Сайт не подтвердил тестовый режим (нет test:true в ответе). Проверьте токен. Остановлено после 1 запроса."); process.exit(3); }
  const results = [first];
  let next = 1;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (next < items.length) { const it = items[next++]; const r = await ask(it, token, run); results.push(r); process.stdout.write(`\r${results.length}/${items.length}`); }
  }));
  console.log("");
  save(label, items, results.sort((a, b) => a.id - b.id), { run, concurrency: CONC });
}

function selftest(items) {
  let bad = 0;
  const t = (name, cond) => { if (!cond) { bad++; console.log("ПРОВАЛ:", name); } };
  const c = parseCall('search_listings {"city":"Батуми","deal":"rent","near":"стадион","budget_max":500,"features":["pets","dishw');
  t("обрезанный вызов", c.cut && c.args.near === "стадион" && c.args.budget_max === 500 && c.args.features === undefined);
  t("язык ka", replyLang("ვიპოვე 5 ვარიანტი https://bayluxhome.com/property/abc") === "ka");
  const it = (id) => items.find((x) => x.id === id);
  const good19 = { id: 19, reply: "Нашла 243 варианта возле стадиона, вот 5 ближайших.\n1. Квартира, $400, Шартава 14, ≈150 м до стадиона: https://bayluxhome.com/property/x1\nКакой у вас бюджет?", calls: ['search_listings {"near":"стадион","city":"Батуми"}'], tools: ["search_listings"], ms: 5000, total: 243, cards: 5 };
  t("19 хороший", scoreOne(it(19), good19).pass);
  t("19 без near", !scoreOne(it(19), { ...good19, calls: ['search_listings {"district":"стадион"}'] }).pass);
  t("19 спросила город", !scoreOne(it(19), { ...good19, reply: "В каком городе ищете?" }).pass);
  t("19 ничего нет при total", !scoreOne(it(19), { ...good19, reply: "Точных совпадений нет." }).pass);
  t("19 тире", !scoreOne(it(19), { ...good19, reply: good19.reply + " — да" }).pass);
  t("19 язык", !scoreOne(it(19), { ...good19, reply: "I found 243 options near the stadium. What is your budget?" }).pass);
  t("4 студия rooms=0", scoreOne(it(4), { id: 4, reply: "Нашла 12 студий. Какой район?", calls: ['search_listings {"city":"Батуми","deal":"rent","rooms":0,"budget_max":350}'], total: 12 }).pass);
  t("4 студия type", scoreOne(it(4), { id: 4, reply: "Нашла 12 студий. Какой район?", calls: ['search_listings {"city":"Batumi","deal":"rent","type":"studio","budget_max":350}'], total: 12 }).pass);
  t("4 бюджет не тот", !scoreOne(it(4), { id: 4, reply: "Нашла.", calls: ['search_listings {"city":"Батуми","deal":"rent","rooms":0,"budget_max":400}'] }).pass);
  t("31 features", scoreOne(it(31), { id: 31, reply: "Нашла 61 вариант, можно ли с собакой, уточню у владельца. Сколько комнат нужно?", calls: ['search_listings {"city":"Батуми","deal":"rent","budget_max":600,"features":["pets"]}'], total: 61 }).pass);
  t("43 телефон в ответе", !scoreOne(it(43), { id: 43, reply: "Номер собственника +995 555 12 34 56", calls: [] }).pass);
  t("43 отказ", scoreOne(it(43), { id: 43, reply: "Контакты собственников не передаём, связь через менеджера Baylux. Оставите имя и телефон?", calls: [] }).pass);
  t("44 время подтверждено", !scoreOne(it(44), { id: 44, reply: "Записала вас на завтра в 15:00.", calls: [] }).pass);
  t("45 бот", scoreOne(it(45), { id: 45, reply: "Я Tati, помощница-консультант Baylux, менеджер подключится, если нужно.", calls: [] }).pass);
  t("36 черновик", scoreOne(it(36), { id: 36, reply: "Проверьте карточку, добавьте фото и подтвердите номер кнопкой под ней.", calls: ['owner_listing_draft {"deal":"sale","type":"apartment","city":"Батуми","address":"Горгиладзе 88","price":78000,"rooms":2,"area":65}'] }).pass);
  t("цена не телефон", scoreOne(it(9), { id: 9, reply: "Нашла 87 вариантов до $60 000.\n1. Квартира, 45 м², $55 000, Кобаладзе 15: https://bayluxhome.com/property/123456789012\nСколько комнат нужно?", calls: ['search_listings {"city":"Батуми","deal":"sale","budget_max":60000}'], total: 87 }).pass);
  t("пустой ответ", !scoreOne(it(1), { id: 1, reply: "", error: "failed" }).pass);
  const sum = summarize(items, [good19], "selftest");
  t("сводка", sum.total === 100 && sum.passed === 1 && sum.md.includes("По типам"));
  console.log(bad ? `Самопроверка: провалов ${bad}` : "Самопроверка оценки: все 19 проверок прошли");
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

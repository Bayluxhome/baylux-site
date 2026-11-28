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

// Оценка вынесена в tests/tati_score.mjs (общая с страницей /admin/tati-eval).
import { parseCall, replyLang, scoreOne, strictChecks, summarize } from "./tati_score.mjs";
export { parseCall, replyLang, scoreOne, strictChecks, summarize };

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

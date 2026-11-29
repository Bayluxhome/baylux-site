// Оценка ответов Tati (T-20261128-08): чистый модуль без Node и без сети.
// Им пользуются tests/run_tati_eval.mjs (прогон из Node) и страница /admin/tati-eval (прогон из браузера супер-админа).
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

// Цены в строках с вариантами, превышающие бюджет: «$950», «950 $», «950 долларов».
export function overBudget(reply, max) {
  const out = [];
  for (const line of String(reply || "").split("\n")) {
    if (!/\/property\//.test(line)) continue;
    const txt = noUrls(line);
    const NUM = "(\\d{1,3}(?:[  .,]\\d{3})+|\\d+)";
    for (const m of txt.matchAll(new RegExp("\\$\\s?" + NUM + "|" + NUM + "\\s?(?:\\$|USD|долл|დოლარ)", "gi"))) {
      const n = Number(String(m[1] || m[2]).replace(/[  .,]/g, ""));
      if (Number.isFinite(n) && n > max * 1.001) out.push(String(n));
    }
  }
  return out;
}

// ---------- строгие проверки v2 (29.11, после прогона «база»: 99 из 100 ничего не показывало) ----------
export function strictChecks(item, r, calls) {
  const out = [];
  const reply = String(r.reply || "");
  const urls = reply.match(/https?:\/\/\S+/g) || [];
  if (r.stop === "max_tokens") out.push("ответ оборван по лимиту токенов");
  const tail = reply.trim().split(/\n/).pop() || "";
  if (/https?:\/\/\S*$/.test(tail) && !/\/property\/[a-z0-9-]{6,}$|\/c\/[\w-]{6,}$|\/catalog\S*$|\/novostroyki\S*$|\/privacy$|\/add$|\/map$|\/realtors$/.test(tail) ) out.push("ответ кончается незаконченной ссылкой");
  let bad = 0;
  // Только ссылки на объекты: у ссылки каталога город в параметрах по-русски (city=Батуми), это не поломка.
  for (const u of urls) { let x = u; try { x = decodeURI(u); } catch { /* как есть */ } if (/bayluxhome\.com\/(?:(?:ru|en|ka)\/)?property\//.test(x) && /[^\x00-\x7F]/.test(x.replace(/[.,;:!?»)]+$/, ""))) bad++; }
  if (bad) out.push(`битых ссылок на объекты (не латиница): ${bad}`);
  const want = (item.expect || {}).reply_lang || item.lang;
  const plain = noUrls(reply);
  if ((want === "ka" || want === "en") && /[а-яё]{2,}/i.test(plain)) out.push(`русские слова в ответе (${want}): ${(plain.match(/[а-яё]{2,}/gi) || []).slice(0, 4).join(", ")}`);
  if (/[$₾]\s?\d[\d ]*,\s\d{3}(?!\d)|\d,\s\d\s(?:спальн|комнат|bedroom|room)/i.test(plain)) out.push("«число, число» на месте диапазона");
  // Имя рядом со словом «риелтор»: в Батуми есть улица Царицы Тамары, само имя в адресе не ошибка.
  if (/(риелтор\S*|realtor|რიელტორ\S*)\s+(тамар|tamar|თამარ)/i.test(plain)) out.push("риелтор назван не Татьяной");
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
    // allow_contact (банк проверок): вопрос «где офис / как связаться», контакты компании из базы знаний в ответе уместны
    if (!e.allow_contact && !(e.forbid || []).includes("contact") && FORBID.contact(r)) fails.push(FORBID_RU.contact);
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
  // v3 (T-20261129-03): бюджет строго. В строках с вариантами (ссылка /property/) не должно быть цены выше price_max.
  if (e.price_max) {
    const over = overBudget(reply, Number(e.price_max));
    if (over.length) fails.push(`вариант дороже бюджета ${e.price_max}: ${over.join(", ")}`);
  }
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


// ---------- банк проверок tests/bank/*.json (T-20261129-04) ----------
// Дополнительные поля ожидания: tools_any = вызван хотя бы один из инструментов; any_of = [ожидание, …]: подходит любой
// вариант (общие поля ожидания действуют для каждого варианта). Сценарий: item.turns = [{ q, expect? }, …], ответы приходят
// списком по репликам; сценарий прошёл, если прошли все реплики (общие проверки ответа действуют и на реплики без expect).
function scoreAlt(item, e, r) {
  const s = scoreOne({ ...item, expect: e }, r);
  const fails = [...s.fails];
  if (Array.isArray(e.tools_any) && e.tools_any.length) {
    const names = new Set([...(r.tools || []), ...(r.calls || []).map((c) => parseCall(c).name)]);
    if (!e.tools_any.some((t) => names.has(t))) fails.push(`не вызван ни один из: ${e.tools_any.join(", ")}`);
  }
  return { pass: !fails.length, fails };
}
export function scoreTurn(item, expect, r) {
  const e = expect || {};
  if (Array.isArray(e.any_of) && e.any_of.length) {
    const { any_of, ...base } = e;
    const alts = any_of.map((a) => scoreAlt(item, { ...base, ...a }, r));
    const ok = alts.find((a) => a.pass);
    if (ok) return ok;
    const best = alts.slice().sort((a, b) => a.fails.length - b.fails.length)[0];
    return { pass: false, fails: best.fails };
  }
  return scoreAlt(item, e, r);
}
export const turnsOf = (item) => (Array.isArray(item.turns) && item.turns.length ? item.turns : [{ q: item.q, expect: item.expect }]);
export function scoreItem(item, rs) {
  const turns = turnsOf(item), fails = [];
  turns.forEach((t, i) => {
    const r = (rs || [])[i] || { reply: "", error: "нет результата" };
    for (const f of scoreTurn(item, t.expect, r).fails) fails.push(turns.length > 1 ? `реплика ${i + 1}: ${f}` : f);
  });
  return { pass: !fails.length, fails };
}

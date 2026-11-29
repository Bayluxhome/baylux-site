// «Журнал Tati» → «Проверки» (T-20261129-04, этап 4): итоги прогонов банка проверок (tests/bank/*.json).
// Данные: строки chat_logs с conversation_id = bank-<прогон> (их пишет /api/cron/tati-bank, по одной на кусок).
// Серверный компонент, показывается только супер-админу (страница /admin/tati сама проверяет вход).
import { supa } from "@/lib/supabase";
import { t as tr } from "@/lib/dict";
import { BANK, GOAL, SLICES, bankRequests, summarizeBank } from "@/lib/tatiBank";

const TZ = "Asia/Tbilisi";
const LOCALE = { ru: "ru-RU", en: "en-GB", ka: "ka-GE" };

async function loadBank() {
  if (!supa) return [];
  const since = new Date(Date.now() - 31 * 864e5).toISOString();
  const all = [];
  for (let p = 0; p < 4; p++) {
    const { data, error } = await supa.from("chat_logs").select("conversation_id, reply, created_at").like("conversation_id", "bank-%").gte("created_at", since)
      .order("created_at", { ascending: false }).range(p * 1000, p * 1000 + 999);
    if (error) break;
    all.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return all;
}

export default async function TatiChecks({ lang = "ru" }) {
  const t = (k) => tr(lang, k);
  const f = (k, o) => Object.entries(o || {}).reduce((s, [a, b]) => s.replace("{" + a + "}", String(b)), t(k));
  const loc = LOCALE[lang] || "ru-RU";
  const when = (iso) => new Date(iso).toLocaleString(loc, { timeZone: TZ, day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const sec = (ms) => (ms / 1000).toFixed(1).replace(".", lang === "en" ? "." : ",");
  const num = (n) => Number(n || 0).toLocaleString(loc);
  const runs = summarizeBank(await loadBank());
  const cur = runs[0];
  const cell = { padding: "6px 10px", borderBottom: "1px solid var(--line)", textAlign: "left", fontSize: 14 };
  const pctTag = (p) => p == null ? <span style={{ color: "var(--ink-soft)" }}>·</span>
    : <b style={{ color: p >= GOAL ? "#1A7F37" : "#B4441B" }}>{String(p).replace(".", lang === "en" ? "." : ",")}%</b>;
  const pctOf = (r) => (r.done ? Math.round((r.pass / r.done) * 1000) / 10 : null);

  return (
    <div>
      <p style={{ color: "var(--ink-soft)", margin: "0 0 14px", maxWidth: 820, fontSize: 14 }}>{f("tc_intro", { n: BANK.length, r: bankRequests(), g: GOAL })}</p>
      {!cur ? <p style={{ color: "var(--ink-soft)" }}>{t("tc_empty")}</p> : (
        <>
          <h3 style={{ color: "var(--navy)", margin: "0 0 8px" }}>{t("tc_run")} {cur.run} · {when(cur.last)} · {cur.pass} / {cur.done} · {pctTag(pctOf(cur))}</h3>
          {cur.done < cur.total && <p style={{ background: "#FDF4DE", color: "#96690c", borderRadius: 10, padding: "8px 12px", margin: "0 0 12px", fontSize: 14, maxWidth: 760 }}>{f("tc_partial", { d: cur.done, t: cur.total })} ({cur.slices} / {SLICES})</p>}
          <div style={{ overflowX: "auto", marginBottom: 12 }}>
            <table style={{ borderCollapse: "collapse", background: "#fff", border: "1px solid var(--line)", borderRadius: 10, minWidth: 420 }}>
              <thead><tr><th style={cell}>{t("tc_sec")}</th><th style={cell}>{t("tc_passed")}</th><th style={cell}>%</th><th style={cell} /></tr></thead>
              <tbody>
                {cur.bySec.map((s) => (
                  <tr key={s.key}>
                    <td style={cell}>{t("tc_s_" + s.key)}</td><td style={cell}>{s.pass} / {s.done}{s.done < s.count ? ` (${s.count})` : ""}</td><td style={cell}>{pctTag(s.pct)}</td>
                    <td style={{ ...cell, color: "#B4441B", fontSize: 13 }}>{s.pct != null && s.pct < GOAL ? t("tc_below") : ""}</td>
                  </tr>
                ))}
                <tr><td style={{ ...cell, fontWeight: 700 }}>{t("tc_total")}</td><td style={{ ...cell, fontWeight: 700 }}>{cur.pass} / {cur.done}</td><td style={cell}>{pctTag(pctOf(cur))}</td><td style={cell} /></tr>
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: 14, margin: "0 0 4px" }}>{cur.byLang.map((l) => `${l.lang.toUpperCase()} ${l.pass} / ${l.done}`).join(" · ")}</p>
          <p style={{ fontSize: 14, margin: "0 0 4px" }}>{f("tc_speed", { a: sec(cur.speed.avg), p: sec(cur.speed.p90) })}</p>
          <p style={{ fontSize: 14, margin: "0 0 4px" }}>{f("tc_tokens", { i: num(cur.usage.in), o: num(cur.usage.out), cr: num(cur.usage.cr), cw: num(cur.usage.cw), n: num(cur.requests) })}</p>
          <p style={{ fontSize: 14, margin: "0 0 12px" }}>
            {f("tc_new", { n: cur.newFails.length })}{cur.newFails.length ? `: ${cur.newFails.slice(0, 40).map((x) => "№" + x).join(", ")}` : ""} · {f("tc_fixed", { n: cur.fixed.length })}{cur.skipped ? ` · ${f("tc_skipped", { n: cur.skipped })}` : ""}
          </p>
          {cur.fails.length > 0 && (
            <details style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 14px", marginBottom: 18 }}>
              <summary style={{ cursor: "pointer", fontWeight: 700, color: "var(--navy)" }}>{f("tc_fails", { n: cur.fails.length })}</summary>
              <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
                {cur.fails.map((x) => (
                  <div key={x.id} style={{ fontSize: 13, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                    <div><b>№{x.id}</b> · {t("tc_s_" + x.s)} · {String(x.l || "").toUpperCase()}{cur.newFails.includes(x.id) ? " · NEW" : ""} · {x.q}</div>
                    <div style={{ color: "#B4441B" }}>{(x.f || []).join("; ")}</div>
                    {x.c && <div style={{ color: "var(--ink-soft)", fontFamily: "monospace", fontSize: 11, overflowWrap: "anywhere" }}>{x.c}</div>}
                    {x.a && <div style={{ color: "var(--ink-soft)", overflowWrap: "anywhere" }}>{x.a}</div>}
                  </div>
                ))}
              </div>
            </details>
          )}
          {runs.length > 1 && (
            <>
              <h3 style={{ color: "var(--navy)", margin: "0 0 8px" }}>{t("tc_prev")}</h3>
              <div style={{ display: "grid", gap: 6 }}>
                {runs.slice(1, 31).map((r) => (
                  <div key={r.run} style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 12px", fontSize: 13 }}>
                    <b style={{ color: "var(--navy)" }}>{r.run}</b> · {when(r.last)} · {r.pass} / {r.done} · {pctTag(pctOf(r))}
                    <span style={{ color: "var(--ink-soft)" }}> · {r.bySec.filter((s) => s.pct != null).map((s) => `${t("tc_s_" + s.key)} ${String(s.pct).replace(".", lang === "en" ? "." : ",")}%`).join(" · ")}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

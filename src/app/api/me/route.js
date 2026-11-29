import { cookies } from "next/headers";
import { verifySession, isAdmin, can } from "@/lib/session";
import { PERMISSION_KEYS } from "@/lib/permissions";
import { supa } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ?phone=1 (главная Tati): дополнительно tg (вход через Telegram) и phone — номер, подтверждённый в боте (sql/043).
export async function GET(req) {
  const s = verifySession(cookies().get("bx_session")?.value);
  const perms = {};
  for (const k of PERMISSION_KEYS) perms[k] = can(s, k);
  const out = { in: !!s, name: s ? (s.name || s.username || "") : "", username: s?.username || "", email: s?.email || "", admin: isAdmin(s), perms };
  if (s && s.id != null && new URL(req.url).searchParams.get("phone") === "1") {
    out.tg = true;
    try { const { data } = await supa.from("site_users").select("phone_verified").eq("tg_user_id", Number(s.id)).maybeSingle(); if (data?.phone_verified) out.phone = data.phone_verified; } catch { /* нет колонки или базы */ }
  }
  return Response.json(out);
}

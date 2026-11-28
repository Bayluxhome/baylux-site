import { randomUUID } from "crypto";
import { supa } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ?phone=1 (объявление через Tati): бот сначала просит «Поделиться номером» и только потом завершает вход (lib/ownerBot.js).
export async function GET(req) {
  if (!supa) return Response.json({ error: "no_db" }, { status: 500 });
  const token = randomUUID().replace(/-/g, "");
  await supa.from("login_tokens").insert({ token });
  const withPhone = new URL(req.url).searchParams.get("phone") === "1";
  return Response.json({ token, url: `https://t.me/baylux_leads_bot?start=${withPhone ? "loginp_" : "login_"}${token}` });
}

import { cookies } from "next/headers";
import { verifySession, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { revalidateListings } from "@/lib/cache";
import { publishApproved } from "@/lib/autoModeration";
import { notifyOwnerPublished } from "@/lib/ownerNotify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Удаление/одобрение любого объявления (модерация площадки).
// Право — конкретное «Модерация объявлений», а не «любой сотрудник»: раньше isAdmin()
// пропускал всех, у кого есть хоть одна галочка, и сотрудник с правом «Новости»
// мог удалить любое объявление напрямую через API (интерфейс кнопку прятал, сервер — нет).
export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!can(session, "moderate")) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false }, { status: 500 });

  let body;
  try { body = await req.json(); } catch { return Response.json({ ok: false }); }
  const { id, action } = body || {};
  if (!id) return Response.json({ ok: false });

  const { data: row } = await supa.from("listings").select("id,photos,status").eq("id", id).single();
  if (!row) return Response.json({ ok: false, error: "not_found" }, { status: 404 });

  if (action === "approve") {
    // Публикация админом: объект становится виден на сайте (source.js показывает approved).
    // T-20261201-02 п.3: как «Опубликовать» в боте — перевод, пост в канал, снятие копий парсинга (publishApproved);
    // автору сообщение в Telegram, если объявление ждало проверки.
    await supa.from("listings").update({ status: "approved" }).eq("id", id);
    try { await publishApproved(id); } catch (e) { console.error("approve publish:", e?.message); }
    if (row.status !== "approved") await notifyOwnerPublished(id);
  } else if (action === "unpublish") {
    await supa.from("listings").update({ status: "rejected" }).eq("id", id);
  } else {
    // удаление с очисткой фото из storage
    try {
      const names = (row.photos || []).map((u) => String(u).split("/listing-photos/")[1]).filter(Boolean);
      if (names.length) await supa.storage.from("listing-photos").remove(names);
    } catch (e) { /* ignore */ }
    await supa.from("listings").delete().eq("id", id);
  }
  revalidateListings();
  return Response.json({ ok: true });
}

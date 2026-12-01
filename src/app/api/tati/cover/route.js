import { cookies } from "next/headers";
import { verifySession } from "@/lib/session";
import { isOurPhotoUrl } from "@/lib/photoStore";
import { pickCover } from "@/lib/contentCheck";

// T-20261201-01: обложка объявления, поданного через Tati. Фото уже загружены (/api/upload-photo),
// клиент присылает их адреса, ответ { ok, cover } — индекс лучшего фото (или null: порядок не меняем).
// Только для вошедших (подача и так требует входа); только наши адреса фото.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!session) return Response.json({ ok: false, error: "auth" }, { status: 401 });
  let b;
  try { b = await req.json(); } catch { return Response.json({ ok: false }, { status: 400 }); }
  const photos = (Array.isArray(b?.photos) ? b.photos : []).slice(0, 10);
  if (photos.length < 2 || !photos.every(isOurPhotoUrl)) return Response.json({ ok: true, cover: null });
  const cover = await pickCover(photos);
  return Response.json({ ok: true, cover });
}

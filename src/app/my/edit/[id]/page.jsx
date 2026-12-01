import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { verifySession, can, owns, isResponsible } from "@/lib/session";
import { supa } from "@/lib/supabase";
import AddListingForm from "@/components/AddListingForm";
import { ListingOwnerActions } from "@/components/CabinetDashboard";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";

export const dynamic = "force-dynamic";
export const metadata = { title: "Редактирование объявления" };

export default async function EditListingPage({ params }) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!session) redirect("/my");
  const { data: r } = await supa.from("listings").select("*").eq("id", params.id).single();
  // Владелец — по tg_user_id; админ может редактировать любое объявление.
  const canMod = can(session, "moderate");
  const canMng = can(session, "managed");
  const mine = owns(session, r);
  // Управлять объектом может право managed ИЛИ ответственный за него сотрудник.
  const canManageThis = (canMng || isResponsible(session, r)) && !!r?.managed_by_baylux;
  const keepLive = canMod || canManageThis;
  // Редактировать может: владелец; модератор; управляющий/ответственный (свой объект в управлении).
  if (!r || (!mine && !canMod && !canManageThis)) redirect("/my");
  // Объект под управлением: владелец не редактирует — только модератор/управляющий/ответственный.
  if (r.managed_by_baylux && !canMod && !canManageThis) redirect("/my");

  const initial = {
    keepLive, // T-20261201-01 п.10: сотрудник сохраняет без модерации, кнопка «Сохранить»
    f: {
      country: "Грузия",
      city: r.district || "Батуми",
      deal: r.deal || "sale",
      type: r.type || "Квартира",
      complex: r.complex || "",
      address: r.building_name || "",
      price: r.price_num != null ? String(r.price_num) : (String(r.price || "").replace(/[^\d]/g, "") || ""),
      currency: r.currency === "GEL" ? "GEL" : "USD",
      area: r.area ? String(r.area) : "",
      rooms: r.rooms != null && r.rooms !== "" ? String(r.rooms) : "",
      bathrooms: r.bathrooms ? String(r.bathrooms) : "",
      floor: r.floor && r.floor !== "—" ? r.floor : "",
      year: r.year ? String(r.year) : "",
      about: r.about || "",
      contact: r.phone || r.contact || "",
      tg: r.tg_username || "",
      noCommission: !!r.no_commission,
      managed: !!r.managed_by_baylux,
      ownerEmail: r.owner_email || "",
      ownerTg: r.tg_user_id ?? null,
      ownerUsername: r.tg_username || "",
      contractUrl: r.contract_url || "",
      responsibleEmail: r.responsible_email || "",
      responsibleTg: r.responsible_tg ?? null,
      canManage: canManageThis,
      ownerName: r.owner_name || "",
      ownerPhone: r.owner_phone || "",
      ownerEmailC: r.owner_contact_email || "",
      internalNo: r.internal_no || "",
    },
    condition: r.condition || "", // состояние: чёрный / белый / зелёный каркас, с ремонтом (T-20261129-11)
    amenities: typeof r.amenities === "string" && r.amenities ? r.amenities.split(",").map((s) => s.trim()).filter(Boolean) : [],
    geo: r.lat && r.lng ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
    photos: Array.isArray(r.photos) ? r.photos : [],
    facade: r.facade_photo || "",
  };

  return (
    <div className="wrap" style={{ paddingBlock: "26px 50px" }}>
      <div className="crumbs"><Link href="/my">← Мои объявления</Link></div>
      <h1 style={{ color: "var(--navy)", marginBottom: 6 }}>Редактирование объявления</h1>
      <p style={{ color: "var(--ink-soft)", marginBottom: 14 }}>{keepLive ? "Изменения публикуются сразу — без модерации." : "После сохранения объявление снова уйдёт на модерацию и временно скроется с сайта."}</p>
      <AddListingForm initial={initial} editId={r.id} />
      {/* П.9: снять с публикации или удалить. Только владельцу: /api/my-listing проверяет принадлежность. */}
      {mine && (
        <div style={{ marginTop: 28, paddingTop: 18, borderTop: "1px solid var(--line)" }}>
          <div style={{ color: "var(--navy)", fontWeight: 600, marginBottom: 10 }}>{tr(getLang(), "lo_edit_h")}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <ListingOwnerActions page id={r.id} title={r.building_name || ""} status={r.status} deal={r.deal || "sale"} />
          </div>
        </div>
      )}
    </div>
  );
}

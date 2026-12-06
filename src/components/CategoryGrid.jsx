"use client";
import Link from "next/link";
import { useState } from "react";
import { useLang } from "@/components/LangContext";
import { DAILY_ENABLED } from "@/config";

// { d: сделка, c: категория } → ярлык "сделка · категория"; либо lk: прямой ключ перевода
const CATS = [
  { d: "sale", c: "apartment", href: "/catalog?deal=sale&cat=apartment", ic: "🛋️" },
  { d: "sale", c: "house", href: "/catalog?deal=sale&cat=house", ic: "🏠" },
  { d: "sale", c: "commercial", href: "/catalog?deal=sale&cat=commercial", ic: "🏬" },
  { d: "sale", c: "office", href: "/catalog?deal=sale&cat=office", ic: "🏢" },
  { d: "sale", c: "warehouse", href: "/catalog?deal=sale&cat=warehouse", ic: "📦" },
  { d: "sale", c: "land", href: "/catalog?deal=sale&cat=land", ic: "🌳" },
  { d: "sale", c: "garage", href: "/catalog?deal=sale&cat=garage", ic: "🚗" },
  { d: "rent", c: "apartment", href: "/catalog?deal=rent&cat=apartment", ic: "🛏️" },
  { d: "rent", c: "house", href: "/catalog?deal=rent&cat=house", ic: "🏡" },
  { d: "rent", c: "commercial", href: "/catalog?deal=rent&cat=commercial", ic: "🏪" },
  { d: "rent", c: "office", href: "/catalog?deal=rent&cat=office", ic: "💼" },
  { d: "rent", c: "garage", href: "/catalog?deal=rent&cat=garage", ic: "🅿️" },
  { lk: "cat_jk", href: "/novostroyki", ic: "🏙️" },
  { d: "daily", c: "apartment", href: "/catalog?deal=daily&cat=apartment", ic: "🏖️" },
  { d: "daily", c: "house", href: "/catalog?deal=daily&cat=house", ic: "🏝️" },
  // Управление и клининг скрыты (решение Дмитрия 18.11 02:36 Тб), вернуть из .bak_20261118m
  { lk: "foot_realtors", href: "/#services", ic: "🤝" },
].filter((it) => DAILY_ENABLED || it.d !== "daily"); // T-20261206-02: плитки «Посуточно» только при DAILY_ENABLED

const LK_ICON = { cat_jk: "complex", foot_mgmt: "management", foot_cleaning: "cleaning", foot_realtors: "realtors" };
const iconSrc = (it) => `/icons/${it.lk ? LK_ICON[it.lk] : `${it.d}-${it.c}`}.png`;

export default function CategoryGrid() {
  const { t } = useLang();
  const [all, setAll] = useState(false);
  const label = (it) => (it.lk ? t(it.lk) : `${t("deal_" + it.d)} · ${t("cat_" + it.c)}`);
  const list = all ? CATS : CATS.slice(0, 8);
  return (
    <section className="cats wrap">
      <div className="sec-head"><div><h2>{t("cat_title")}</h2><p>{t("cat_subtitle")}</p></div></div>
      <div className="cat-grid">
        {list.map((it) => (
          <Link key={it.href + (it.lk || it.c)} href={it.href} className="cat">
            <span className="cat-t">{label(it)}</span>
            <img className="cat-ico" src={iconSrc(it)} alt="" width={60} height={60} loading="lazy" />
          </Link>
        ))}
      </div>
      <button className="cat-more" onClick={() => setAll((v) => !v)}>
        <span className="cm-ic">{all ? "−" : "+"}</span>{all ? t("collapse") : t("show_all")}
      </button>
    </section>
  );
}

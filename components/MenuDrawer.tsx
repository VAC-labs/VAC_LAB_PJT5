"use client";

import { useEffect, useState } from "react";
import Logo from "./Logo";
import { BRAND, COMPANY, MENU_URL, isCurrentSite, type MenuData } from "@/lib/menu";

export default function MenuDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = useState<MenuData | null>(null);
  const [error, setError] = useState(false);

  // 공통 메뉴 파일(public/menu.json)을 불러옴
  useEffect(() => {
    fetch(MENU_URL, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <div className={`drawer-root ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="drawer-backdrop" onClick={onClose} />
      <nav className="drawer" aria-label="사이트 메뉴">
        <div className="drawer-head">
          <Logo size={30} />
          <div>
            <div className="drawer-company">{data?.company ?? COMPANY}</div>
            <div className="drawer-sub">{data?.brand ?? BRAND}</div>
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="메뉴 닫기">
            ×
          </button>
        </div>
        <ol className="drawer-list">
          {error && <li className="drawer-soon" style={{ padding: 12 }}>메뉴를 불러오지 못했습니다.</li>}
          {(data?.items ?? []).map((m, i) => {
            const current = isCurrentSite(m.href, m.title);
            const body = (
              <>
                <span className="drawer-num">{i + 1}</span>
                <span className={`drawer-tag tag-${m.category}`}>{m.category}</span>
                <span className="drawer-title">{m.title}</span>
                {current ? <span className="drawer-badge">현재</span> : <span className="drawer-arrow">→</span>}
              </>
            );
            return (
              <li key={m.title}>
                {current ? (
                  <a className="drawer-item current" href="/" onClick={onClose}>
                    {body}
                  </a>
                ) : m.href ? (
                  <a className="drawer-item" href={m.href}>
                    {body}
                  </a>
                ) : (
                  <span className="drawer-item disabled">{body}</span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}

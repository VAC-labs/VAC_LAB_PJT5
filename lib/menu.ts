/**
 * 공통 메뉴는 public/menu.json 하나에서 관리합니다.
 * (https://vac-lab-pjt-1.vercel.app/menu.json — 다른 사이트도 이 주소를 불러가 씁니다)
 * 지금 사이트 주소와 같으면 "현재", 나머지는 화살표(→)로 표시되고 같은 창에서 열립니다. href 가 비어 있으면 눌러도 이동하지 않습니다.
 */
export interface MenuItem {
  category: string;
  title: string;
  href: string;
}

export interface MenuData {
  company: string;
  brand: string;
  logo?: string;
  items: MenuItem[];
}

export const MENU_URL = "https://vac-lab-pjt-1.vercel.app/menu.json";

/** 이 사이트의 메뉴 항목 제목 — 주소가 아직 menu.json에 없어도 "현재"로 표시 */
export const SITE_TITLE = "지적 및 건물개황도";

/** 메뉴 항목이 지금 보고 있는 사이트인지 (제목 또는 호스트 기준) */
export function isCurrentSite(href: string, title?: string) {
  if (title === SITE_TITLE) return true;
  if (!href || typeof window === "undefined") return false;
  try {
    return new URL(href, window.location.href).host === window.location.host;
  } catch {
    return false;
  }
}

export const COMPANY = "밸류맵감정평가법인";
/** 메뉴 드로워 부제 */
export const BRAND = "VAC lab.";
/** 상단 바 우측 문구 */
export const HEADER_NOTE = "데이터로 가치를 읽는 새로운 시작 © 2026 밸류맵감정평가법인 All rights reserved";

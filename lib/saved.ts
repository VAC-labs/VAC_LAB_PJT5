/** 저장한 도면 — 이 브라우저(localStorage)에 보관. 주변 필지는 저장하지 않고 열 때 다시 받음 */
import type { View } from "./geo";
import type { Item } from "./types";

export interface SavedSketch {
  id: string;
  name: string;
  savedAt: number;
  view: View | null;
  address: string;
  memo: string;
  legend: string[];
  items: Item[];
  docNo?: string;
  loc?: string;
  /** 추가 양식 (예전 저장본은 개수) */
  extraPages?: number | { layout: string | null; cells: { img?: string; text: string }[] }[];
}

const KEY = "vac-lab-cadastral-sketches";

export function savedSketches(): SavedSketch[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function writeSketches(list: SavedSketch[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

/** 이름: YYYY-MM-DD_읍면동 (같은 이름이 있으면 _2, _3 …) */
export function sketchName(firstLabel: string | undefined, taken: string[]) {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dong = (firstLabel || "").trim().split(/\s+/)[0] || "도면";
  const base = `${date}_${dong}`;
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

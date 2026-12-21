"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import MenuDrawer from "./MenuDrawer";
import { HEADER_NOTE } from "@/lib/menu";
import { FETCH_PAD, H, W, extent, fitView, project, remap, type View } from "@/lib/geo";
import { KIND_LABEL, STYLE, Sketch, orientedBox, rerotate, rotatedRect, serial } from "@/lib/sketch";
import { renderBox, summaryLines, type LegendKey } from "@/lib/sheet";
import { savedSketches, sketchName, writeSketches, type SavedSketch } from "@/lib/saved";
import type { Item, ParcelResponse, Pt } from "@/lib/types";

type Msg = { text: string; error?: boolean };
type BKind = "building" | "extra";
type LKind = "bline" | "plan";
type Form = "rect" | "poly";
type Fill = "none" | "hatch";
type Mode = "none" | "draw" | "line" | "text" | "roads";
type LonLat = [number, number];
/** 추가 양식: 레이아웃(1×2 / 2×2)을 고른 뒤 칸마다 이미지(80%)와 설명(20%) */
type Layout = "1x2" | "2x2";
interface Cell {
  img?: string;
  text: string;
}
interface ExtraPage {
  layout: Layout | null;
  cells: Cell[];
  /** 방위 회전 각도(도, 시계 방향) */
  north?: number;
}
const cellCount = (l: Layout) => (l === "1x2" ? 2 : 4);

interface Floor {
  dong: string;
  gb: string;
  no: number;
  purpose: string;
  area: number;
  text: string;
}
type FloorState = { loading?: boolean; error?: string; floors?: Floor[]; demo?: boolean };

const ListIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6h11M9 12h11M9 18h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <circle cx="4.5" cy="6" r="1.4" fill="currentColor" />
    <circle cx="4.5" cy="12" r="1.4" fill="currentColor" />
    <circle cx="4.5" cy="18" r="1.4" fill="currentColor" />
  </svg>
);

/** 첨부 이미지를 긴 변 1600px JPEG 로 줄임 (브라우저 저장 공간 절약) */
function shrinkImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 1600 / Math.max(im.width, im.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(im.width * k);
      cv.height = Math.round(im.height * k);
      const g = cv.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(im, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL("image/jpeg", 0.85));
    };
    im.onerror = () => (URL.revokeObjectURL(url), reject(new Error("이미지를 읽을 수 없습니다.")));
    im.src = url;
  });
}

/** 글씨 색상: 검정·빨강·파랑·초록 */
const TEXT_COLORS: [string, string][] = [
  ["#111111", "검은색"],
  ["#ed2224", "빨간색"],
  ["#1362fb", "파란색"],
  ["#16a34a", "초록색"],
];

/** 시·도 약칭 → 정식 명칭 (소재지 표기) */
const SIDO: Record<string, string> = {
  서울: "서울특별시", 부산: "부산광역시", 대구: "대구광역시", 인천: "인천광역시", 광주: "광주광역시", 대전: "대전광역시",
  울산: "울산광역시", 세종특별자치시: "세종특별자치시", 세종: "세종특별자치시", 경기: "경기도", 강원특별자치도: "강원특별자치도", 강원: "강원특별자치도",
  충북: "충청북도", 충남: "충청남도", 전북특별자치도: "전북특별자치도", 전북: "전북특별자치도", 전남: "전라남도",
  경북: "경상북도", 경남: "경상남도", 제주특별자치도: "제주특별자치도", 제주: "제주특별자치도",
};
const fullSido = (addr: string) => addr.replace(/^(\S+)/, (m) => SIDO[m] ?? m);

const LEGENDS: LegendKey[][] = [
  ["parcel", "building", "extra"],
  ["road", "bline", "plan"],
];

function saveFile(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

const safeName = (t: string) => t.replace(/[^\p{L}\p{N} ._-]/gu, "").trim();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const AUTO_ORDER = ["토지", "건물", "제시외건물"];

/** 자동 줄 갱신: 이전 자동 줄과 같으면 바꾸고, 없으면 맨 위 순서대로 넣고, 사용자가 고친 줄은 그대로 */
function mergeSummary(memo: string, prev: Record<string, string>, next: Record<string, string>) {
  let lines = memo ? memo.split("\n") : [];
  for (const key of AUTO_ORDER) {
    const was = prev[key], now = next[key];
    const at = was !== undefined ? lines.indexOf(was) : -1;
    if (at >= 0) {
      if (now === undefined) lines.splice(at, 1);
      else lines[at] = now;
    } else if (now !== undefined && !lines.some((l) => l.startsWith(`${key} :`))) {
      // 앞선 자동 줄들 바로 다음에 넣기
      let pos = 0;
      for (const k of AUTO_ORDER.slice(0, AUTO_ORDER.indexOf(key))) {
        const i = lines.findIndex((l) => l.startsWith(`${k} :`));
        if (i >= 0) pos = i + 1;
      }
      lines.splice(pos, 0, now);
    }
  }
  lines = lines.filter((l, i) => !(l === "" && i === lines.length - 1 && lines.length === 1));
  return lines.join("\n");
}

/** 경계가 여러 개인 필지는 가장 큰 경계 하나로 */
function mainRing(rings: LonLat[][]) {
  return rings.reduce((a, b) => (b.length > a.length ? b : a), rings[0]);
}

function styleOf(kind: Exclude<Item["kind"], "text">) {
  const st = STYLE[kind];
  return { color: st.color, width: st.width, alpha: st.alpha };
}

/* ── 작은 아이콘 ── */
const Plus = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);
const Check = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Pencil = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round" />
  </svg>
);
const Cross = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);

/** 범례 견본 (화면) */
function Swatch({ k }: { k: LegendKey }) {
  if (k === "road") return <i className="lg lg-fill" />;
  const dashed = k === "extra" || k === "bline" || k === "plan";
  return <i className={`lg ${dashed ? "lg-dash" : "lg-line"} lg-${k}`} />;
}

/** 방위 표시 (시트 첫 번째 행) */
function NorthArrow({ deg = 0 }: { deg?: number }) {
  return (
    <svg className="north" viewBox="0 0 40 64" aria-label="북쪽" style={deg ? { transform: `rotate(${deg}deg)` } : undefined}>
      <text x="20" y="15" textAnchor="middle" fontSize="15" fontWeight="700" fill="#3e3a39">
        N
      </text>
      <path d="M20 21 L31 58 L20 50 L9 58 Z" fill="#fff" stroke="#3e3a39" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M20 21 L20 50 L9 58 Z" fill="#3e3a39" />
    </svg>
  );
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sk = useRef<Sketch | null>(null);
  const viewRef = useRef<View | null>(null);
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // 주소 조회
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Msg>({ text: "" });
  const [demo, setDemo] = useState(false);
  /** 조회했지만 아직 [+] 전인 필지 */
  const [pending, setPending] = useState<{ pnu: string; rings: LonLat[][]; address: string; short: string } | null>(null);

  // 저장한 도면 (햄버거)
  const [savedOpen, setSavedOpen] = useState(false);
  const [projects, setProjects] = useState<SavedSketch[]>([]);
  const currentId = useRef<string | null>(null);
  const [toast, setToast] = useState("");

  const [mode, setMode] = useState<Mode>("none");
  /** 목록에서 [수정] 중인 항목과 수정 전 모습 (취소 시 되돌림) */
  const [editing, setEditing] = useState<Item | null>(null);
  const snapshot = useRef<Item | null>(null);
  const [roadHelp, setRoadHelp] = useState(false);

  // 건물 표시
  const [bkind, setBkind] = useState<BKind>("building");
  const [form, setForm] = useState<Form>("rect");
  const [fill, setFill] = useState<Fill>("none");
  const [angle, setAngle] = useState(0);
  // 선 표시
  const [lkind, setLkind] = useState<LKind>("bline");
  // 텍스트 표시
  const [label, setLabel] = useState("");
  const [font, setFont] = useState(22);
  const [tcolor, setTcolor] = useState(TEXT_COLORS[0][0]);
  // 범례 선택
  const [legend, setLegend] = useState<LegendKey[]>([]);
  // 오른쪽: 지적도만 보기 / 문서형식
  const [docView, setDocView] = useState(false);
  const [memo, setMemo] = useState("");
  // A4 양식: 문서번호, 소재지
  const [docNo, setDocNo] = useState("");
  /** 오른쪽에 추가한 양식 */
  const [extraPages, setExtraPages] = useState<ExtraPage[]>([]);
  /** 오른쪽 영역 확대 배율 */
  const [zoom, setZoom] = useState(1);

  const toItem = useRef<(pts: Pt[], done?: boolean) => Item | null>(() => null);
  toItem.current = (pts, done) => {
    if (mode === "line") return { kind: lkind, shape: "line", ...styleOf(lkind), pts, preview: !done };
    const base = { kind: bkind, ...styleOf(bkind), fill, form, angle: form === "rect" ? angle : undefined } as const;
    if (form === "rect") {
      if (pts.length < 2) return null;
      return { ...base, shape: "poly", pts: rotatedRect(pts[0], pts[pts.length - 1], angle) };
    }
    return { ...base, shape: "poly", pts, preview: !done };
  };

  const render = useCallback(() => {
    const s = sk.current;
    if (!s) return;
    s.render((pts) => toItem.current(pts));
    refresh();
  }, [refresh]);

  /** 캔버스 픽셀 크기를 화면 크기에 맞춤 (선명하게) */
  const sizeCanvas = useCallback(() => {
    const cv = canvas.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    // 크게 확대해도 캔버스가 너무 커지지 않도록 긴 변 4096px 까지
    const dpr = Math.min(window.devicePixelRatio || 1, 4096 / Math.max(1, r.width, r.height));
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) (cv.width = w), (cv.height = h);
    render();
  }, [render]);

  useEffect(() => {
    if (!canvas.current) return;
    sk.current = new Sketch(canvas.current);
    const ro = new ResizeObserver(sizeCanvas);
    ro.observe(canvas.current);
    sizeCanvas();
    document.fonts?.ready.then(render);
    return () => ro.disconnect();
  }, [render, sizeCanvas]);

  const s = sk.current;

  /* ── [수정] 중에는 입력값을 바로 도면에 반영 ── */
  useEffect(() => {
    const o = editing;
    if (!s || !o) return render();
    if (o.kind === "building" || o.kind === "extra") {
      Object.assign(o, { kind: bkind, ...styleOf(bkind), fill });
      if (form === "rect") {
        // 다각형 → 사각형: 감싸는 사각형으로. 사각형 각도 변경: 가로·세로 고정, 가운데 기준 회전
        if (o.form !== "rect" || o.pts.length !== 4) {
          const [a, b] = orientedBox(o.pts, angle);
          o.pts = rotatedRect(a, b, angle);
        } else if ((o.angle ?? 0) !== angle) o.pts = rerotate(o.pts, o.angle ?? 0, angle);
        Object.assign(o, { form: "rect", angle });
      } else if (o.form === "rect") Object.assign(o, { form: "poly", angle: undefined });
    } else if (o.kind === "bline" || o.kind === "plan") Object.assign(o, { kind: lkind, ...styleOf(lkind) });
    else if (o.kind === "text" && label.trim()) Object.assign(o, { text: label.trim(), font, color: tcolor });
    render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bkind, form, fill, angle, lkind, label, font, tcolor, mode, editing, render]);

  const items = s?.items ?? [];
  const parcels = items.filter((o) => o.kind === "parcel");
  const buildings = items.filter((o) => o.kind === "building" || o.kind === "extra");
  const lines = items.filter((o) => o.kind === "bline" || o.kind === "plan");
  const texts = items.filter((o) => o.kind === "text");
  const hasMap = !!s?.base || items.length > 0;
  const summary = summaryLines(items);
  const summaryKey = summary.join("\n");

  /* 세 번째 행: 토지·건물·제시외건물 줄을 텍스트박스에 자동으로 넣음.
     사용자가 그 줄을 직접 고쳤으면 그 줄은 사용자 것으로 두고 건드리지 않음 */
  const prevAuto = useRef<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const l of summary) next[l.split(" :")[0]] = l;
    const prev = prevAuto.current; // 업데이트 함수는 나중에 실행되므로 지금 값을 잡아 둠
    setMemo((m) => mergeSummary(m, prev, next));
    prevAuto.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryKey]);

  /* 범례 자동 선택: 그 종류의 요소가 처음 생기면 범례에 추가 (사용자가 끌 수 있음) */
  const presentKinds = LEGENDS.flat().filter((k) => items.some((o) => o.kind === k));
  const presentKey = presentKinds.join(",");
  const prevPresent = useRef<string[]>([]);
  useEffect(() => {
    const added = presentKinds.filter((k) => !prevPresent.current.includes(k));
    prevPresent.current = presentKinds;
    if (added.length) setLegend((l) => [...l, ...added.filter((k) => !l.includes(k))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentKey]);

  /* 소재지 (수정 불가): 첫 토지의 전체 주소(시·도 정식 명칭) + 외 n필지 */
  const loc = parcels.length ? `${fullSido(parcels[0].full || parcels[0].label || "")}${parcels.length > 1 ? ` 외 ${parcels.length - 1}필지` : ""}` : "";

  /** 수정 끝내기 (revert = 수정 전으로 되돌리기) */
  const endEdit = (revert = false) => {
    if (!s) return;
    if (revert && editing && snapshot.current) {
      for (const k of Object.keys(editing) as (keyof Item)[]) delete editing[k];
      Object.assign(editing, snapshot.current);
    }
    snapshot.current = null;
    setEditing(null);
    s.selected = null;
    render();
  };

  const setModeSafe = (m: Mode) => {
    if (!s) return;
    s.pts = [];
    s.cursor = null;
    s.editRoads = m === "roads";
    if (m !== "roads") s.activeRoad = null;
    if (m !== "none" && editing) endEdit();
    setMode(m);
  };

  /* ── 화면 범위 바꾸기: 기존 도형은 같은 땅 위치에 남도록 옮김 ── */
  const loadBase = async (nv: View) => {
    if (!s) return;
    try {
      const res = await fetch("/api/parcels?" + new URLSearchParams({ bbox: extent(nv, FETCH_PAD).join(",") }));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setBase(nv, data.parcels);
    } catch (e) {
      setStatus({ text: `주변 필지를 받지 못했습니다: ${e instanceof Error ? e.message : e}`, error: true });
    }
  };

  const setBase = (nv: View, list: ParcelResponse["parcels"]) => {
    if (!s) return;
    const proj = (r: LonLat[]) => r.map(([lon, lat]) => project(nv, lon, lat));
    s.base = list.map((p) => ({ jibun: p.jibun, rings: p.rings.map(proj) }));
    s.roadCandidates = list
      .filter((p) => /도$/.test(p.jibun.trim()))
      .flatMap((p) => p.rings.map((r) => ({ kind: "road" as const, shape: "poly" as const, ...styleOf("road"), pts: proj(r), source: "공부상 도로" })));
    render();
  };

  const applyView = async (nv: View, around?: ParcelResponse["parcels"]) => {
    if (!s) return;
    const old = viewRef.current;
    const mv = (p: Pt) => (old ? remap(old, nv, p) : p);
    for (const o of s.items) {
      if (o.geo) o.pts = mainRing(o.geo).map(([lon, lat]) => project(nv, lon, lat));
      else if (old) {
        o.pts = o.pts.map(mv);
        if (o.src) o.src = o.src.map(mv);
      }
    }
    if (old && s.base) s.base = s.base.map((b) => ({ ...b, rings: b.rings.map((r) => r.map(mv)) }));
    viewRef.current = nv;
    s.mpp = nv.mpp;
    s.pts = [];
    if (around) setBase(nv, around);
    else await loadBase(nv);
  };

  /* ── 본건 표시: 주소 조회 → [+] ── */
  const lookup = async () => {
    const q = address.trim();
    if (!q) return alert("주소를 입력해주세요.");
    if (!s) return;
    setBusy(true);
    setStatus({ text: "" });
    try {
      const res = await fetch("/api/parcels?" + new URLSearchParams({ address: q }));
      const data = (await res.json()) as ParcelResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || "필지 조회 실패");
      setDemo(!!data.demo);
      setAddress(data.address);
      setPending({ pnu: data.target.pnu, rings: data.target.rings, address: data.address, short: data.short });
      if (!s.items.some((o) => o.kind === "parcel")) await applyView(fitView(data.target.rings), data.parcels);
      if (data.demo) setStatus({ text: "API 키가 없어 예시 필지를 표시했습니다 (실제 지적자료 아님)." });
    } catch (e) {
      setStatus({ text: `조회 실패: ${e instanceof Error ? e.message : e}`, error: true });
    } finally {
      setBusy(false);
    }
  };

  const addParcel = async () => {
    if (!s) return;
    if (!pending) return alert("먼저 주소를 조회해주세요.");
    if (s.items.some((o) => o.kind === "parcel" && o.source === pending.pnu)) return alert("이미 추가한 토지입니다.");
    const geos = [...s.items.filter((o) => o.geo).map((o) => mainRing(o.geo!)), mainRing(pending.rings)];
    const nv = fitView(geos);
    const v = viewRef.current;
    const same = v && Math.abs(v.cx - nv.cx) * v.ppu < 0.5 && Math.abs(v.cy - nv.cy) * v.ppu < 0.5 && Math.abs(v.ppu / nv.ppu - 1) < 1e-6;
    if (!same) await applyView(nv);
    const view = viewRef.current!;
    const item: Item = {
      kind: "parcel",
      shape: "poly",
      ...styleOf("parcel"),
      pts: mainRing(pending.rings).map(([lon, lat]) => project(view, lon, lat)),
      geo: pending.rings,
      label: pending.short || pending.address,
      full: pending.address,
      source: pending.pnu,
    };
    const firstOther = s.items.findIndex((o) => o.kind !== "road" && o.kind !== "parcel");
    s.items.splice(firstOther < 0 ? s.items.length : firstOther, 0, item);
    setPending(null);
    render();
  };

  /* ── 목록 공통: 선택·수정·삭제 ── */
  const remove = (o: Item) => {
    if (!s) return;
    if (editing === o) endEdit();
    s.items = s.items.filter((x) => x !== o);
    if (s.selected === o) s.selected = null;
    render();
  };

  const select = (o: Item) => {
    if (!s || editing) return;
    s.selected = s.selected === o ? null : o;
    render();
  };

  const startEdit = (o: Item) => {
    if (!s) return;
    if (editing === o) return endEdit(true);
    if (editing) endEdit();
    setModeSafe("none");
    snapshot.current = clone(o);
    if (o.kind === "building" || o.kind === "extra") {
      setBkind(o.kind);
      setForm(o.form === "rect" ? "rect" : "poly");
      setFill(o.fill ?? "none");
      setAngle(o.angle ?? 0);
    } else if (o.kind === "bline" || o.kind === "plan") setLkind(o.kind);
    else if (o.kind === "text") {
      setLabel(o.text || "");
      setFont(o.font || 22);
      setTcolor(o.color || TEXT_COLORS[0][0]);
    }
    setEditing(o);
    s.selected = o;
  };

  const isEditing = (kinds: Item["kind"][]) => !!editing && kinds.includes(editing.kind);

  /* ── 도로 ── */
  const officialRoad = () => {
    if (!s) return;
    if (!s.roadCandidates.length) return alert("조회된 도로 필지가 없습니다. 먼저 주소를 조회해주세요.");
    s.items = s.items.filter((o) => o.source !== "공부상 도로");
    s.items.unshift(...s.roadCandidates.map((o) => ({ ...o, pts: o.pts.map((p) => [...p] as Pt) })));
    render();
  };

  const toggleRoadEdit = () => {
    if (!s) return;
    if (mode !== "roads" && !s.roads().length) return alert("수정할 도로가 없습니다. 먼저 [도로 표시]를 눌러주세요.");
    setModeSafe(mode === "roads" ? "none" : "roads");
  };

  /* ── 그리기: 모든 완료는 Enter ── */
  const finish = () => {
    if (!s || (mode !== "draw" && mode !== "line")) return;
    const min = mode === "line" ? 2 : form === "poly" ? 3 : 2;
    if (s.pts.length < min) return;
    const it = toItem.current([...s.pts], true);
    if (it) {
      delete it.preview;
      s.items.push(it);
    }
    s.pts = [];
    s.cursor = null;
    setMode("none");
    render();
  };

  const undo = () => {
    if (!s) return;
    if (s.pts.length) s.pts.pop();
    else {
      const o = s.items.pop();
      if (o === editing) endEdit();
      if (o === s.selected) s.selected = null;
    }
    render();
  };

  /** 끌기: 도로 꼭짓점(도로 수정 중) 또는 건물·선·텍스트 옮기기 */
  const drag = useRef<{ kind: "vertex"; item: Item; i: number } | { kind: "move"; item: Item; last: Pt; moved: boolean } | null>(null);

  const onMouseDown = (e: React.MouseEvent) => {
    if (!s) return;
    const p = s.point(e);
    const tol = 9 * s.unit();
    if (mode === "roads") {
      const v = s.vertexAt(p, tol);
      if (v) {
        drag.current = { kind: "vertex", item: v.item, i: v.i };
        s.activeRoad = v.item;
      } else {
        const m = s.midAt(p, tol);
        if (m) {
          m.item.pts.splice(m.i, 0, p);
          drag.current = { kind: "vertex", item: m.item, i: m.i };
          s.activeRoad = m.item;
        } else s.activeRoad = s.roadAt(p);
      }
      render();
      return;
    }
    if (mode !== "none") return;
    const hit = s.hitItem(p, 6 * s.unit());
    if (editing && hit !== editing) return; // 수정 중에는 그 항목만
    if (hit) {
      drag.current = { kind: "move", item: hit, last: p, moved: false };
      s.selected = hit;
    } else if (!editing) s.selected = null;
    render();
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!s) return;
    const p = s.point(e);
    const d = drag.current;
    if (d?.kind === "vertex") {
      d.item.pts[d.i] = p;
      s.render();
      return;
    }
    if (d?.kind === "move") {
      s.translate(d.item, p[0] - d.last[0], p[1] - d.last[1]);
      d.last = p;
      d.moved = true;
      s.render();
      return;
    }
    if (mode === "roads" || mode === "none") return;
    s.cursor = p;
    if (s.pts.length) s.render((pts) => toItem.current(pts));
  };

  const onMouseUp = () => {
    if (drag.current) (drag.current = null), render();
  };

  const onClick = (e: React.MouseEvent) => {
    if (!s || mode === "roads" || mode === "none") return;
    const p = s.point(e);
    if (mode === "text") {
      s.items.push({ kind: "text", shape: "poly", color: tcolor, width: 1, alpha: 1, pts: [p], text: label.trim(), font });
      setMode("none");
      render();
      return;
    }
    s.pts.push(p);
    if (mode === "draw" && form === "rect" && s.pts.length === 2) finish();
    else render();
  };

  // 도로 수정 중 꼭짓점 더블클릭 = 꼭짓점 삭제 (그리기 완료는 Enter)
  const onDoubleClick = (e: React.MouseEvent) => {
    if (!s || mode !== "roads") return;
    const v = s.vertexAt(s.point(e), 9 * s.unit());
    if (v && v.item.pts.length > 3) v.item.pts.splice(v.i, 1);
    render();
  };

  // 도움말 바깥 클릭 시 닫기
  useEffect(() => {
    if (!roadHelp) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".help-wrap")) setRoadHelp(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [roadHelp]);

  // Enter = 완료(그리기·수정·도로 수정), Esc = 취소, Delete = 고른 도로 삭제, Ctrl+Z = 실행 취소
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(t.tagName);
      if (e.key === "Enter" && !(t.tagName === "TEXTAREA")) {
        if (mode === "draw" || mode === "line") return (e.preventDefault(), finish());
        if (mode === "roads") return (e.preventDefault(), setModeSafe("none"));
        if (editing) return (e.preventDefault(), endEdit());
      }
      if (typing) return;
      if (e.key === "Escape") {
        if (editing) endEdit(true);
        setModeSafe("none");
      } else if ((e.key === "Delete" || e.key === "Backspace") && s?.editRoads && s.activeRoad) {
        e.preventDefault();
        s.items = s.items.filter((o) => o !== s.activeRoad);
        s.activeRoad = null;
        render();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") (e.preventDefault(), undo());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ── 도면 저장 (이 브라우저) / 저장한 도면 ── */
  const flash = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(""), 2200);
  };

  /** [도면 저장] → 문서번호 입력 창 */
  const [saveAsk, setSaveAsk] = useState<string | null>(null);
  const askSave = () => {
    if (!s) return;
    if (!items.length) return alert("저장할 내용이 없습니다.");
    if (editing) endEdit();
    setSaveAsk(docNo);
  };

  const save = (no: string) => {
    if (!s) return;
    const docNo = no.trim();
    setDocNo(docNo);
    setSaveAsk(null);
    const list = savedSketches();
    const cur = list.find((p) => p.id === currentId.current);
    const entry: SavedSketch = {
      id: cur?.id ?? `${Date.now()}`,
      name: cur?.name ?? sketchName(parcels[0]?.label, list.map((p) => p.name)),
      savedAt: Date.now(),
      view: viewRef.current,
      address,
      memo,
      legend,
      docNo,
      loc,
      extraPages,
      items: s.items.map((o) => ({ ...o, preview: undefined })),
    };
    try {
      writeSketches([entry, ...list.filter((p) => p.id !== entry.id)]);
    } catch {
      return alert("브라우저 저장 공간이 부족합니다. 저장한 도면 몇 개를 지운 뒤 다시 저장하세요.");
    }
    currentId.current = entry.id;
    setProjects(savedSketches());
    flash(`저장했습니다 · ${entry.name}`);
  };

  const openSaved = () => {
    setProjects(savedSketches());
    setSavedOpen(true);
  };

  const openProject = async (p: SavedSketch) => {
    if (!s) return;
    if (items.length && currentId.current !== p.id && !confirm("지금 도면 대신 저장한 도면을 엽니다. 저장하지 않은 내용은 사라집니다.")) return;
    if (editing) endEdit();
    setModeSafe("none");
    currentId.current = p.id;
    s.items = clone(p.items);
    s.selected = null;
    s.base = null;
    s.roadCandidates = [];
    viewRef.current = p.view;
    s.mpp = p.view?.mpp ?? null;
    setAddress(p.address || "");
    setMemo(p.memo || "");
    setDocNo(p.docNo || "");
    setExtraPages(
      Array.isArray(p.extraPages) ? (p.extraPages as ExtraPage[]) : Array.from({ length: Number(p.extraPages) || 0 }, () => ({ layout: null, cells: [] }))
    );
    prevAuto.current = Object.fromEntries(summaryLines(s.items).map((l) => [l.split(" :")[0], l]));
    setLegend((p.legend || []) as LegendKey[]);
    prevPresent.current = LEGENDS.flat().filter((k) => p.items.some((o) => o.kind === k));
    setPending(null);
    setStatus({ text: "" });
    setSavedOpen(false);
    render();
    if (p.view) await loadBase(p.view);
  };

  const deleteProject = (p: SavedSketch) => {
    if (!confirm(`"${p.name}" 도면을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    writeSketches(savedSketches().filter((x) => x.id !== p.id));
    if (currentId.current === p.id) currentId.current = null;
    setProjects(savedSketches());
  };

  /** 예전 [도면 저장] JSON 파일 불러오기 */
  const importFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !s) return;
    try {
      const d = JSON.parse(await f.text());
      await openProject({ id: `${Date.now()}`, name: f.name, savedAt: Date.now(), view: d.view ?? null, address: d.address || "", memo: d.memo || "", legend: d.legend || [], items: d.items || [], docNo: d.docNo, loc: d.loc });
      currentId.current = null;
      if (!d.view && d.base) (s.base = d.base), (s.mpp = d.mpp || null), render();
    } catch {
      alert("파일을 읽을 수 없습니다.");
    }
  };

  /* ── 내보내기 ── */
  /** 내보내기 전 확인: 저장한 도면이어야 함 (파일 이름에 문서번호 사용) */
  const readyToExport = () => {
    if (!s) return false;
    if (s.pts.length) return alert("그리던 도형을 먼저 완료해주세요 (Enter)."), false;
    if (!currentId.current || !docNo.trim()) return alert("도면을 먼저 저장해주세요.\n[도면 저장]에서 입력한 문서번호가 파일 이름에 쓰입니다."), false;
    return true;
  };
  const fileBase = () => `${safeName(docNo)} 지적 및 건물개황도`;

  const exportPng = () => {
    if (!s || !readyToExport()) return;
    const off = document.createElement("canvas");
    off.width = W * 2;
    off.height = H * 2;
    s.render(undefined, off, { clean: true });
    const out = renderBox(off, { memo, legend });
    saveFile(out.toDataURL("image/png"), `${fileBase()}.png`);
  };

  const exportPdf = () => {
    const cv = canvas.current;
    if (!s || !cv || !readyToExport()) return;
    // 모든 양식을 PDF 한 파일로 (브라우저 인쇄 → PDF로 저장). 파일 이름 = 문서 제목
    const r = cv.getBoundingClientRect();
    cv.width = 2400;
    cv.height = Math.round((2400 * r.height) / r.width);
    s.render(undefined, undefined, { clean: true });
    const title = document.title;
    document.title = fileBase();
    window.print();
    document.title = title;
    sizeCanvas();
  };

  const toggleLegend = (k: LegendKey) => setLegend((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  const legendShown = LEGENDS.flat().filter((k) => legend.includes(k));

  const rowActions = (o: Item, editable = true) => (
    <span className="row-actions" onClick={(e) => e.stopPropagation()}>
      {editable && (
        <button
          className={`round ${editing === o ? "on" : ""}`}
          onClick={() => startEdit(o)}
          aria-label={editing === o ? "수정 취소" : "수정"}
          title={editing === o ? "수정 취소 (Esc)" : "수정"}
        >
          <Pencil />
        </button>
      )}
      <button className="round del" onClick={() => remove(o)} aria-label="삭제" title="삭제">
        <Cross />
      </button>
    </span>
  );

  const row = (o: Item, content: React.ReactNode, editable = true) => (
    <li key={items.indexOf(o)} className={`${s?.selected === o ? "sel" : ""} ${editing === o ? "editing" : ""}`} onClick={() => select(o)}>
      {content}
      {rowActions(o, editable)}
    </li>
  );

  const editingB = isEditing(["building", "extra"]);
  const editingL = isEditing(["bline", "plan"]);
  const editingT = isEditing(["text"]);
  const doneBtn = (
    <button className="icon-btn ready" onClick={() => endEdit()} aria-label="수정 완료" title="수정 완료 (Enter)">
      <Check />
    </button>
  );

  /* ── 추가 양식: 설명칸 목록 아이콘 → 건축물대장 층별 정보 ── */
  const [floorPick, setFloorPick] = useState<{ page: number; cell: number } | null>(null);
  const [floorData, setFloorData] = useState<Record<string, FloorState>>({});
  const loadFloors = async (pnu: string) => {
    if (floorData[pnu]?.floors || floorData[pnu]?.loading) return;
    setFloorData((d) => ({ ...d, [pnu]: { loading: true } }));
    try {
      const res = await fetch("/api/floors?" + new URLSearchParams({ pnu }));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "조회 실패");
      setFloorData((d) => ({ ...d, [pnu]: { floors: data.floors, demo: data.demo } }));
    } catch (e) {
      setFloorData((d) => ({ ...d, [pnu]: { error: e instanceof Error ? e.message : "조회 실패" } }));
    }
  };
  const openFloors = (page: number, cell: number) => {
    if (floorPick?.page === page && floorPick.cell === cell) return setFloorPick(null);
    setFloorPick({ page, cell });
    parcels.forEach((o) => o.source && loadFloors(o.source));
  };
  useEffect(() => {
    if (!floorPick) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".floor-wrap")) setFloorPick(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [floorPick]);

  const floorPop = (page: number, cell: number) => (
    <div className="floor-pop" role="dialog" aria-label="건축물대장 층별 정보">
      <div className="floor-head">건축물대장 층별 정보</div>
      {!parcels.length && <p className="floor-msg">먼저 토지를 추가해주세요.</p>}
      {parcels.map((o, pi) => {
        const st = (o.source && floorData[o.source]) || { loading: true };
        let lastDong: string | null = null;
        return (
          <div key={o.source ?? pi} className="floor-group">
            <div className="floor-parcel">
              <b>{serial("parcel", pi)}</b> {o.label}
              {st.demo && <span className="demo">예시</span>}
            </div>
            {st.loading && <p className="floor-msg">불러오는 중…</p>}
            {st.error && <p className="floor-msg error">{st.error}</p>}
            {st.floors && !st.floors.length && <p className="floor-msg">건축물대장에 층 정보가 없습니다.</p>}
            {st.floors?.map((f, fi) => {
              const head = f.dong !== lastDong && f.dong ? f.dong : null;
              lastDong = f.dong;
              return (
                <div key={fi}>
                  {head && <div className="floor-dong">{head}</div>}
                  <button
                    className="floor-item"
                    onClick={() => {
                      setCell(page, cell, { text: f.text });
                      setFloorPick(null);
                    }}
                  >
                    <span>
                      {f.gb} {f.no}층
                    </span>
                    <span>{f.purpose}</span>
                    <small>{f.area.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}㎡</small>
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );

  /* ── 추가 양식 ── */
  const updatePage = (i: number, fn: (p: ExtraPage) => ExtraPage) => setExtraPages((ps) => ps.map((p, j) => (j === i ? fn(p) : p)));
  const setLayout = (i: number, layout: Layout) =>
    updatePage(i, (p) => ({ layout, cells: Array.from({ length: cellCount(layout) }, (_, k) => p.cells[k] ?? { text: "" }) }));
  const setCell = (i: number, k: number, c: Partial<Cell>) => updatePage(i, (p) => ({ ...p, cells: p.cells.map((x, j) => (j === k ? { ...x, ...c } : x)) }));
  const attach = async (i: number, k: number, file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return alert("이미지 파일만 첨부할 수 있습니다.");
    try {
      setCell(i, k, { img: await shrinkImage(file) });
    } catch (e) {
      alert(e instanceof Error ? e.message : "이미지를 첨부하지 못했습니다.");
    }
  };

  const extraPage = (p: ExtraPage, i: number) => (
    <div className="page" key={i}>
      {pageHead}
      <div className={`a4 extra-box ${p.layout ? `lay-${p.layout}` : "lay-none"}`}>
        {/* 방위: 첫 양식과 같은 자리, 이미지 위에 */}
        <div className="a4-row r-north north-overlay" aria-hidden="true">
          <NorthArrow deg={p.north ?? 0} />
        </div>
        {!p.layout ? (
          <div className="layout-pick">
            <strong>레이아웃을 고르세요</strong>
            <div>
              <button onClick={() => setLayout(i, "1x2")} aria-label="1×2 레이아웃">
                <span className="lp lp-1x2">
                  <i />
                  <i />
                </span>
                1 × 2
              </button>
              <button onClick={() => setLayout(i, "2x2")} aria-label="2×2 레이아웃">
                <span className="lp lp-2x2">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                2 × 2
              </button>
            </div>
          </div>
        ) : (
          p.cells.map((c, k) => (
            <div className="cell" key={k}>
              <label
                className={`cell-img ${c.img ? "has" : ""}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  attach(i, k, e.dataTransfer.files[0]);
                }}
              >
                {c.img ? <img src={c.img} alt={c.text || `이미지 ${k + 1}`} /> : <span>클릭하거나 끌어 놓아 이미지 첨부</span>}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    attach(i, k, e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {c.img && (
                <button className="cell-clear" onClick={() => setCell(i, k, { img: undefined })} aria-label="이미지 삭제" title="이미지 삭제">
                  <Cross />
                </button>
              )}
              <div className="cell-text floor-wrap">
                <textarea value={c.text} onChange={(e) => setCell(i, k, { text: e.target.value })} aria-label={`${k + 1}번 설명`} />
                {!c.text && (
                  <button
                    className={`floor-btn ${floorPick?.page === i && floorPick.cell === k ? "on" : ""}`}
                    onClick={() => openFloors(i, k)}
                    aria-label="건축물대장 층별 정보에서 고르기"
                    title="건축물대장 층별 정보에서 고르기"
                  >
                    <ListIcon />
                  </button>
                )}
                {c.text && (
                  <button className="floor-btn corner" onClick={() => openFloors(i, k)} aria-label="층별 정보 다시 고르기" title="층별 정보 다시 고르기">
                    <ListIcon />
                  </button>
                )}
                {floorPick?.page === i && floorPick.cell === k && floorPop(i, k)}
                <div className="cell-print">{c.text}</div>
              </div>
            </div>
          ))
        )}
      </div>
      <label className="north-deg" title="방위 회전 각도 (시계 방향, 도)">
        <input
          type="text"
          inputMode="decimal"
          value={p.north === undefined ? "" : String(p.north)}
          placeholder="0"
          aria-label="방위 회전 각도"
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d.-]/g, "");
            const n = v === "" || v === "-" ? undefined : Number(v);
            updatePage(i, (pg) => ({ ...pg, north: n === undefined || Number.isNaN(n) ? undefined : Math.max(-360, Math.min(360, n)) }));
          }}
        />
        <span>°</span>
      </label>
      <div className="page-bar bottom" />
      <div className="page-tools">
        {p.layout && (
          <span className="lay-switch" role="group" aria-label="레이아웃">
            {(["1x2", "2x2"] as Layout[]).map((l) => (
              <button key={l} className={p.layout === l ? "on" : ""} onClick={() => setLayout(i, l)}>
                {l.replace("x", " × ")}
              </button>
            ))}
          </span>
        )}
        <button className="page-remove" onClick={() => setExtraPages((ps) => ps.filter((_, j) => j !== i))} aria-label={`${i + 2}쪽 양식 삭제`} title="이 양식 삭제">
          <Cross />
        </button>
      </div>
    </div>
  );

  /** 양식 머리: 문서번호·제목·띠·소재지 (수정 불가) */
  const pageHead = (
    <>
      <div className="doc-no">{docNo}</div>
      <h2 className="page-title">지적 및 건물개황도</h2>
      <div className="page-bar top" />
      <div className="loc">
        <div className="loc-k">소 재 지</div>
        <div className="loc-v">{loc}</div>
      </div>
    </>
  );

  return (
    <div className="app">
      <MenuDrawer open={menuOpen} onClose={() => setMenuOpen(false)} />
      <header className="topbar">
        <button className="logo-btn" onClick={() => setMenuOpen(true)} aria-label="메뉴 열기">
          <Logo />
        </button>
        <span className="divider" />
        <h1>지적 및 건물개황도</h1>
        <span className="company">{HEADER_NOTE}</span>
      </header>

      <div className="layout">
        <aside className="side">
          {savedOpen ? (
            /* ── 저장한 도면: 사이드바 전체가 바뀜 ── */
            <div className="saved-panel" onKeyDown={(e) => e.key === "Escape" && setSavedOpen(false)}>
              <div className="saved-heading">
                <strong>저장한 도면</strong>
                <button className="close-btn" aria-label="목록 닫기" onClick={() => setSavedOpen(false)} autoFocus>
                  <Cross />
                </button>
              </div>
              <div className="saved-list">
                {!projects.length && <p className="saved-empty">저장한 도면이 없습니다.</p>}
                {projects.map((p) => (
                  <div key={p.id} className={"saved-entry" + (p.id === currentId.current ? " current" : "")}>
                    <button className="saved-open" onClick={() => openProject(p)}>
                      <span>{p.name}</span>
                      <small>{[p.docNo, `${p.items.filter((o) => o.kind === "parcel").length}필지`].filter(Boolean).join(" · ")}</small>
                    </button>
                    <button className="saved-remove" aria-label={`${p.name} 삭제`} onClick={() => deleteProject(p)}>
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <label className="saved-import">
                JSON 파일에서 불러오기
                <input type="file" accept=".json" hidden onChange={importFile} />
              </label>
            </div>
          ) : (
            <>
              <div className="side-scroll">
                {/* 본건 표시 */}
                <section className="side-sec">
                  <h3>본건 표시</h3>
                  <div className="searchbar">
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      onFocus={() => setAddress("")}
                      onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && lookup()}
                      placeholder="토지 주소를 입력해주세요."
                    />
                    <button className="btn-primary" onClick={lookup} disabled={busy}>
                      {busy ? "조회 중" : "조회"}
                    </button>
                    <button
                      className={`icon-btn ${pending ? "ready" : ""}`}
                      onClick={addParcel}
                      disabled={!pending}
                      aria-label="토지 추가"
                      title={pending ? `${pending.short} 추가` : "주소를 조회한 뒤 추가"}
                    >
                      <Plus />
                    </button>
                  </div>
                  {pending && <p className="pending">조회됨: {pending.short} · [+]로 추가</p>}
                  {(demo || status.text) && (
                    <div className="status-row">
                      {demo && <span className="demo">데모 데이터</span>}
                      {status.text && <p className={`status ${status.error ? "error" : ""}`}>{status.text}</p>}
                    </div>
                  )}
                  {parcels.length > 0 && (
                    <ul className="list">
                      {parcels.map((o, i) =>
                        row(
                          o,
                          <>
                            <b className="no no-red">{serial("parcel", i)}</b>
                            <span>{o.label}</span>
                          </>,
                          false
                        )
                      )}
                    </ul>
                  )}
                </section>

                {/* 도로 표시 */}
                <section className="side-sec">
                  <h3>
                    도로 표시
                    <span className="help-wrap">
                      <button className="help" aria-label="도로 수정 방법" aria-expanded={roadHelp} onClick={() => setRoadHelp((v) => !v)}>
                        i
                      </button>
                      {roadHelp && (
                        <span className="help-pop" role="tooltip">
                          [도로 수정]을 누르면 도로 꼭짓점(■)이 나타납니다.
                          <br />· 꼭짓점을 끌어 옮기기
                          <br />· 변 가운데 점(●)을 끌어 꼭짓점 추가
                          <br />· 꼭짓점 더블클릭으로 삭제
                          <br />· 도로 클릭 후 Delete 키로 도로 통째 삭제
                          <br />다 고쳤으면 Enter 또는 [수정 완료]. 수정한 도로는 [도면 저장]에 함께 저장됩니다.
                        </span>
                      )}
                    </span>
                  </h3>
                  <div className="row2">
                    <button className="btn" onClick={officialRoad}>
                      도로 표시
                    </button>
                    <button className={`btn ${mode === "roads" ? "on" : ""}`} onClick={toggleRoadEdit}>
                      {mode === "roads" ? "수정 완료" : "도로 수정"}
                    </button>
                  </div>
                </section>

                {/* 건물 표시 */}
                <section className="side-sec">
                  <h3>건물 표시</h3>
                  <div className="seg2" role="group" aria-label="항목">
                    {(["building", "extra"] as BKind[]).map((k) => (
                      <button key={k} className={bkind === k ? "on" : ""} onClick={() => setBkind(k)}>
                        <i className={`kind-sw ${k}`} />
                        {KIND_LABEL[k]}
                      </button>
                    ))}
                  </div>
                  <div className={`opt-row ${editingB ? "is-editing" : ""}`}>
                    <label>
                      <span>모양</span>
                      <select value={form} onChange={(e) => setForm(e.target.value as Form)}>
                        <option value="rect">사각형</option>
                        <option value="poly">다각형</option>
                      </select>
                    </label>
                    <label>
                      <span>내부</span>
                      <select value={fill} onChange={(e) => setFill(e.target.value as Fill)}>
                        <option value="none">비우기</option>
                        <option value="hatch">빗금</option>
                      </select>
                    </label>
                    <label className={form === "poly" ? "disabled" : ""}>
                      <span>각도(°)</span>
                      <input
                        type="number"
                        min={-90}
                        max={90}
                        value={angle}
                        disabled={form === "poly"}
                        onChange={(e) => setAngle(Math.max(-90, Math.min(90, Math.round(+e.target.value || 0))))}
                      />
                    </label>
                    {editingB ? (
                      doneBtn
                    ) : (
                      <button
                        className={`icon-btn ${mode === "draw" ? "on" : ""}`}
                        onClick={() => setModeSafe(mode === "draw" ? "none" : "draw")}
                        aria-label="건물 추가"
                        title={mode === "draw" ? "그리기 취소" : "도면에 그려서 추가"}
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  {mode === "draw" && (
                    <p className="pending">
                      {form === "rect" ? "도면에서 대각선 두 꼭짓점을 클릭하세요." : "꼭짓점을 차례로 클릭하고 Enter로 완료합니다."}
                    </p>
                  )}
                  {editingB && <p className="pending">값을 바꾸면 도면에 바로 반영됩니다. 도면에서 끌어 옮길 수 있고, Enter로 완료합니다.</p>}
                  {buildings.length > 0 && (
                    <ul className="list">
                      {buildings.map((o) => {
                        const n = buildings.filter((b) => b.kind === o.kind).indexOf(o);
                        const desc = [o.form === "rect" ? "사각형" : "다각형", o.fill === "hatch" ? "빗금" : "비우기", o.form === "rect" ? `${o.angle ?? 0}°` : ""]
                          .filter(Boolean)
                          .join(" · ");
                        return row(
                          o,
                          <>
                            <b className="no no-blue">{serial(o.kind, n)}</b>
                            <span>{KIND_LABEL[o.kind]}</span>
                            <small>{desc}</small>
                          </>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* 선 표시 */}
                <section className="side-sec">
                  <h3>선 표시</h3>
                  <div className={`line-row ${editingL ? "is-editing" : ""}`}>
                    <div className="seg2" role="group" aria-label="선 종류">
                      {(["bline", "plan"] as LKind[]).map((k) => (
                        <button key={k} className={lkind === k ? "on" : ""} onClick={() => setLkind(k)}>
                          <i className={`kind-sw ${k}`} />
                          {KIND_LABEL[k]}
                        </button>
                      ))}
                    </div>
                    {editingL ? (
                      doneBtn
                    ) : (
                      <button
                        className={`icon-btn ${mode === "line" ? "on" : ""}`}
                        onClick={() => setModeSafe(mode === "line" ? "none" : "line")}
                        aria-label="선 추가"
                        title={mode === "line" ? "그리기 취소" : "도면에 그려서 추가"}
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  {mode === "line" && <p className="pending">점을 차례로 클릭하고 Enter로 완료합니다.</p>}
                  {lines.length > 0 && (
                    <ul className="list">
                      {lines.map((o) => {
                        const n = lines.filter((b) => b.kind === o.kind).indexOf(o) + 1;
                        return row(
                          o,
                          <>
                            <i className={`kind-sw ${o.kind}`} />
                            <span>
                              {KIND_LABEL[o.kind]} {n}
                            </span>
                          </>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* 텍스트 표시 */}
                <section className="side-sec">
                  <h3>텍스트 표시</h3>
                  <div className={`text-row ${editingT ? "is-editing" : ""}`}>
                    <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="내용" aria-label="텍스트 내용" />
                    <select value={font} onChange={(e) => setFont(+e.target.value)} aria-label="글씨 크기">
                      {[16, 22, 28, 36].map((v) => (
                        <option key={v} value={v}>
                          {v}px
                        </option>
                      ))}
                    </select>
                    <div className="tcolors" role="radiogroup" aria-label="글씨 색상">
                      {TEXT_COLORS.map(([c, name]) => (
                        <button
                          key={c}
                          role="radio"
                          aria-checked={tcolor === c}
                          aria-label={name}
                          title={name}
                          className={tcolor === c ? "on" : ""}
                          style={{ ["--c" as string]: c }}
                          onClick={() => setTcolor(c)}
                        />
                      ))}
                    </div>
                    {editingT ? (
                      doneBtn
                    ) : (
                      <button
                        className={`icon-btn ${mode === "text" ? "on" : ""}`}
                        onClick={() => {
                          if (mode === "text") return setModeSafe("none");
                          if (!label.trim()) return alert("텍스트 내용을 입력해주세요.");
                          setModeSafe("text");
                        }}
                        aria-label="텍스트 추가"
                        title={mode === "text" ? "취소" : "도면에서 위치를 클릭해 추가"}
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  {mode === "text" && <p className="pending">도면에서 텍스트를 넣을 위치를 클릭하세요.</p>}
                  {editingT && <p className="pending">내용·크기가 바로 반영됩니다. 도면에서 끌어 옮길 수 있고, Enter로 완료합니다.</p>}
                  {texts.length > 0 && (
                    <ul className="list">
                      {texts.map((o) =>
                        row(
                          o,
                          <>
                            <i className="tc" style={{ background: o.color }} />
                            <span>{o.text}</span>
                            <small>{o.font}px</small>
                          </>
                        )
                      )}
                    </ul>
                  )}
                </section>

                {/* 범례 선택 */}
                <section className="side-sec">
                  <h3>범례 선택</h3>
                  <div className="legend-pick">
                    {LEGENDS.flat().map((k) => (
                      <button key={k} className={legend.includes(k) ? "on" : ""} aria-pressed={legend.includes(k)} onClick={() => toggleLegend(k)}>
                        <i className={`kind-sw ${k}`} />
                        {KIND_LABEL[k]}
                      </button>
                    ))}
                  </div>
                </section>
              </div>

              <div className="side-foot">
                {toast && <p className="toast">{toast}</p>}
                <button className="hamburger" aria-label="저장한 도면" title="저장한 도면" onClick={openSaved}>
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
                <button className="btn" onClick={undo}>
                  실행 취소
                </button>
                <button className="btn-primary" onClick={askSave}>
                  도면 저장
                </button>
              </div>
            </>
          )}
        </aside>

        <main className={`workspace ${docView ? "doc" : "full"} ${hasMap ? "" : "empty"}`} style={{ ["--zoom" as string]: zoom }}>
          {hasMap && (
            <div className="zoom" role="group" aria-label="화면 확대">
              <button onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))} aria-label="확대" disabled={zoom >= 3}>
                <Plus />
              </button>
              <button className="zoom-val" onClick={() => setZoom(1)} title="원래 크기로">
                {Math.round(zoom * 100)}%
              </button>
              <button onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))} aria-label="축소" disabled={zoom <= 0.5}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 12h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          )}
          {!hasMap && (
            <div className="empty-state">
              <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z" />
                <path d="M9 4v13.5M15 6.5V20" />
              </svg>
              <strong>왼쪽에서 토지 주소를 입력해주세요</strong>
              <span>지적도 · 토지 · 도로 · 건물 · 선 · 텍스트 순으로 표시됩니다</span>
            </div>
          )}
          {hasMap && (
            <button className="view-toggle" onClick={() => setDocView((v) => !v)}>
              {docView ? "지적도만 보기" : "문서형식으로 보기"}
            </button>
          )}
          <div className="pages">
          <div className="page" id="sheet">
            {pageHead}
            <div className="a4">
            <div className="a4-row r-north">
              <NorthArrow />
            </div>
            <div className="a4-row r-map">
              <canvas
                ref={canvas}
                className={`mode-${mode} ${editing ? "is-editing" : ""}`}
                onMouseDown={onMouseDown}
                onMouseMove={onMouseMove}
                onMouseUp={onMouseUp}
                onMouseLeave={onMouseUp}
                onClick={onClick}
                onDoubleClick={onDoubleClick}
              />
            </div>
            <div className="a4-row r-text">
              <div className="text-box">
                <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="내용을 입력하세요." aria-label="도면 설명" />
                <div className="memo-print">{memo}</div>
              </div>
            </div>
            <div className="a4-row r-legend">
              <div className="legend-box">
                <div className="legend-head">범례</div>
                <div className={`legend-items ${legendShown.length > 4 ? "grid3" : ""}`}>
                  {legendShown.map((k) => (
                    <span key={k}>
                      <Swatch k={k} />
                      {KIND_LABEL[k]}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            </div>
            <div className="page-bar bottom" />
            {docView && (
              <div className="sheet-actions">
                <button className="btn-sm" onClick={exportPng}>
                  PNG 다운로드
                </button>
                <button className="btn-sm" onClick={exportPdf}>
                  PDF 내보내기
                </button>
              </div>
            )}
          </div>
          {docView && extraPages.map(extraPage)}
          {docView && (
            <button className="page-add" onClick={() => setExtraPages((ps) => [...ps, { layout: null, cells: [] }])} aria-label="양식 추가" title="오른쪽에 양식 추가">
              <Plus />
            </button>
          )}
          </div>
        </main>
      </div>

      {saveAsk !== null && (
        <div className="modal-root" onMouseDown={(e) => e.target === e.currentTarget && setSaveAsk(null)}>
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-title"
            onSubmit={(e) => {
              e.preventDefault();
              if (saveAsk.trim()) save(saveAsk);
            }}
            onKeyDown={(e) => e.key === "Escape" && setSaveAsk(null)}
          >
            <strong id="save-title">도면 저장</strong>
            <label>
              <span>문서번호</span>
              <input autoFocus value={saveAsk} onChange={(e) => setSaveAsk(e.target.value)} placeholder="예: VM0-2612-041A" />
            </label>
            <p>입력한 문서번호가 양식 왼쪽 위에 표시됩니다.</p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setSaveAsk(null)}>
                취소
              </button>
              <button type="submit" className="btn-primary" disabled={!saveAsk.trim()}>
                저장
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

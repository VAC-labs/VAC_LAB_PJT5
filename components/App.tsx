"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import MenuDrawer from "./MenuDrawer";
import { HEADER_NOTE } from "@/lib/menu";
import { FETCH_PAD, H, W, extent, fitView, project, remap, type View } from "@/lib/geo";
import { KIND_LABEL, STYLE, Sketch, TEXT_COLOR, mainAngle, rotatedRect, serial } from "@/lib/sketch";
import { renderSheet, summaryLines, type LegendKey } from "@/lib/sheet";
import type { Item, ParcelResponse, Pt } from "@/lib/types";

type Msg = { text: string; error?: boolean };
type BKind = "building" | "extra";
type LKind = "bline" | "plan";
type Form = "rect" | "poly";
type Fill = "none" | "hatch";
type Mode = "none" | "draw" | "line" | "text" | "roads";
type LonLat = [number, number];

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

/** 범례 견본 (화면) */
function Swatch({ k }: { k: LegendKey }) {
  if (k === "road") return <i className="lg lg-fill" />;
  const dashed = k === "extra" || k === "bline" || k === "plan";
  return <i className={`lg ${dashed ? "lg-dash" : "lg-line"} lg-${k}`} />;
}

/** 방위 표시 (시트 첫 번째 행) */
function NorthArrow() {
  return (
    <svg className="north" viewBox="0 0 40 64" aria-label="북쪽">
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
  const [loadMenu, setLoadMenu] = useState(false);
  const [demo, setDemo] = useState(false);
  /** 조회했지만 아직 [+] 전인 필지 */
  const [pending, setPending] = useState<{ pnu: string; rings: LonLat[][]; address: string; short: string } | null>(null);

  const [mode, setMode] = useState<Mode>("none");
  /** 목록에서 [수정] 중인 항목 */
  const [editing, setEditing] = useState<Item | null>(null);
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
  // 범례 선택
  const [legend, setLegend] = useState<LegendKey[]>([]);
  // 오른쪽: 지적도만 보기 / 문서형식
  const [docView, setDocView] = useState(false);
  const [memo, setMemo] = useState("");

  const toItem = useRef<(pts: Pt[], done?: boolean) => Item | null>(() => null);
  toItem.current = (pts, done) => {
    if (mode === "line") return { kind: lkind, shape: "line", ...styleOf(lkind), pts, preview: !done };
    const base = { kind: bkind, ...styleOf(bkind), fill, form, angle: form === "rect" ? angle : undefined } as const;
    if (form === "rect") {
      if (pts.length < 2) return null;
      const a = pts[0], b = pts[pts.length - 1];
      return { ...base, shape: "poly", pts: rotatedRect(a, b, angle), src: [a, b] };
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
    const dpr = window.devicePixelRatio || 1;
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

  useEffect(render, [bkind, form, fill, angle, lkind, mode, render]);

  const s = sk.current;
  const items = s?.items ?? [];
  const parcels = items.filter((o) => o.kind === "parcel");
  const buildings = items.filter((o) => o.kind === "building" || o.kind === "extra");
  const lines = items.filter((o) => o.kind === "bline" || o.kind === "plan");
  const texts = items.filter((o) => o.kind === "text");
  const hasMap = !!s?.base || items.length > 0;
  const summary = summaryLines(items);

  const setModeSafe = (m: Mode) => {
    if (!s) return;
    s.pts = [];
    s.cursor = null;
    s.editRoads = m === "roads";
    if (m !== "roads") s.activeRoad = null;
    if (m !== "none") setEditing(null);
    setMode(m);
  };

  /* ── 화면 범위 바꾸기: 기존 도형은 같은 땅 위치에 남도록 옮김 ── */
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
    let list = around;
    if (!list) {
      try {
        const res = await fetch("/api/parcels?" + new URLSearchParams({ bbox: extent(nv, FETCH_PAD).join(",") }));
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        list = data.parcels;
      } catch (e) {
        setStatus({ text: `주변 필지를 다시 받지 못했습니다: ${e instanceof Error ? e.message : e}`, error: true });
      }
    }
    if (list) {
      const proj = (r: LonLat[]) => r.map(([lon, lat]) => project(nv, lon, lat));
      s.base = list.map((p) => ({ jibun: p.jibun, rings: p.rings.map(proj) }));
      s.roadCandidates = list
        .filter((p) => /도$/.test(p.jibun.trim()))
        .flatMap((p) => p.rings.map((r) => ({ kind: "road" as const, shape: "poly" as const, ...styleOf("road"), pts: proj(r), source: "공부상 도로" })));
    }
    render();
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
      // 아직 토지가 없으면 조회한 필지 주변을 바로 보여 줌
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
      source: pending.pnu,
    };
    // 토지는 도로 위, 건물 아래에 그려지도록
    const firstOther = s.items.findIndex((o) => o.kind !== "road" && o.kind !== "parcel");
    s.items.splice(firstOther < 0 ? s.items.length : firstOther, 0, item);
    if (!s.items.some((o) => o.kind === "parcel" && o !== item)) setAngle(mainAngle(item.pts));
    setPending(null);
    render();
  };

  /* ── 목록 공통: 선택·수정·삭제 ── */
  const remove = (o: Item) => {
    if (!s) return;
    s.items = s.items.filter((x) => x !== o);
    if (s.selected === o) s.selected = null;
    if (editing === o) setEditing(null);
    render();
  };

  const select = (o: Item) => {
    if (!s) return;
    s.selected = s.selected === o ? null : o;
    render();
  };

  const startEdit = (o: Item) => {
    if (!s) return;
    if (editing === o) {
      setEditing(null);
      s.selected = null;
      render();
      return;
    }
    setModeSafe("none");
    setEditing(o);
    s.selected = o;
    if (o.kind === "building" || o.kind === "extra") {
      setBkind(o.kind);
      setForm(o.form ?? "poly");
      setFill(o.fill ?? "none");
      if (o.form === "rect") setAngle(o.angle ?? 0);
    } else if (o.kind === "bline" || o.kind === "plan") setLkind(o.kind);
    else if (o.kind === "text") {
      setLabel(o.text || "");
      setFont(o.font || 22);
    }
    render();
  };

  /** [수정] 후 입력칸 값으로 반영 */
  const applyEdit = () => {
    const o = editing;
    if (!s || !o) return;
    if (o.kind === "building" || o.kind === "extra") {
      Object.assign(o, { kind: bkind, ...styleOf(bkind), fill });
      if (o.form === "rect" && o.src) Object.assign(o, { angle, pts: rotatedRect(o.src[0], o.src[1], angle) });
    } else if (o.kind === "bline" || o.kind === "plan") Object.assign(o, { kind: lkind, ...styleOf(lkind) });
    else if (o.kind === "text") {
      if (!label.trim()) return alert("텍스트 내용을 입력해주세요.");
      Object.assign(o, { text: label.trim(), font });
    }
    setEditing(null);
    s.selected = null;
    render();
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

  /* ── 그리기 ── */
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
      if (o === s.selected) s.selected = null;
      if (o === editing) setEditing(null);
    }
    render();
  };

  const drag = useRef<{ item: Item; i: number } | null>(null);

  const onMouseDown = (e: React.MouseEvent) => {
    if (!s || mode !== "roads") return;
    const p = s.point(e);
    const tol = 9 * s.unit();
    const v = s.vertexAt(p, tol);
    if (v) {
      drag.current = { item: v.item, i: v.i };
      s.activeRoad = v.item;
    } else {
      const m = s.midAt(p, tol);
      if (m) {
        m.item.pts.splice(m.i, 0, p);
        drag.current = { item: m.item, i: m.i };
        s.activeRoad = m.item;
      } else s.activeRoad = s.roadAt(p);
    }
    render();
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!s) return;
    const p = s.point(e);
    if (mode === "roads") {
      if (drag.current) {
        drag.current.item.pts[drag.current.i] = p;
        s.render();
      }
      return;
    }
    s.cursor = p;
    if (s.pts.length) s.render((pts) => toItem.current(pts));
  };

  const onMouseUp = () => {
    if (drag.current) (drag.current = null), render();
  };

  const onClick = (e: React.MouseEvent) => {
    if (!s || mode === "roads" || mode === "none") return;
    if (e.detail > 1) return;
    const p = s.point(e);
    if (mode === "text") {
      s.items.push({ kind: "text", shape: "poly", color: TEXT_COLOR, width: 1, alpha: 1, pts: [p], text: label.trim(), font });
      setMode("none");
      render();
      return;
    }
    if (mode === "draw" && form === "poly" && s.pts.length >= 3 && Math.hypot(p[0] - s.pts[0][0], p[1] - s.pts[0][1]) < 10 * s.unit()) return finish();
    s.pts.push(p);
    if (mode === "draw" && form === "rect" && s.pts.length === 2) finish();
    else render();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!s) return;
    if (mode === "roads") {
      const v = s.vertexAt(s.point(e), 9 * s.unit());
      if (v && v.item.pts.length > 3) v.item.pts.splice(v.i, 1);
      render();
      return;
    }
    finish();
  };

  // 메뉴·도움말 바깥 클릭 시 닫기
  useEffect(() => {
    if (!loadMenu && !roadHelp) return;
    const close = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".hamburger-wrap")) setLoadMenu(false);
      if (!t.closest(".help-wrap")) setRoadHelp(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [loadMenu, roadHelp]);

  // Enter = 완료, Esc = 취소, Delete = 고른 도로 삭제, Ctrl+Z = 실행 취소
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if (e.key === "Enter") finish();
      else if (e.key === "Escape") {
        setModeSafe("none");
        setEditing(null);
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

  /* ── 도면 저장 / 불러오기 ── */
  const save = () => {
    if (!s) return;
    const data = {
      version: 4,
      canvas: [W, H],
      view: viewRef.current,
      address,
      memo,
      legend,
      items: s.items,
      roadCandidates: s.roadCandidates,
      base: s.base,
      mpp: s.mpp,
    };
    saveFile(URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })), `개황도_${safeName(parcels[0]?.label || "도면")}.json`);
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !s) return;
    try {
      const d = JSON.parse(await f.text());
      setAddress(d.address || "");
      setMemo(d.memo || d.notes || "");
      setLegend(Array.isArray(d.legend) ? d.legend : []);
      s.pts = [];
      s.cursor = null;
      s.selected = null;
      s.items = d.items || [];
      s.roadCandidates = d.roadCandidates || [];
      s.base = d.base || null;
      s.mpp = d.mpp || null;
      viewRef.current = d.view || null;
      setPending(null);
      setEditing(null);
      setLoadMenu(false);
      setModeSafe("none");
      setStatus(d.canvas?.[1] && d.canvas[1] !== H ? { text: "이전 형식의 파일이라 도면 범위가 조금 다를 수 있습니다." } : { text: "" });
      render();
    } catch {
      alert("파일을 읽을 수 없습니다.");
    }
  };

  /* ── 내보내기 ── */
  const exportPng = () => {
    if (!s) return;
    if (s.pts.length) return alert("그리던 도형을 먼저 완료해주세요.");
    const off = document.createElement("canvas");
    off.width = W * 2;
    off.height = H * 2;
    s.render(undefined, off, { clean: true });
    const out = renderSheet(off, summary, memo, legend);
    saveFile(out.toDataURL("image/png"), `지적및건물개황도_${safeName(parcels[0]?.label || "도면")}.png`);
  };

  const exportPdf = () => {
    const cv = canvas.current;
    if (!s || !cv) return;
    if (s.pts.length) return alert("그리던 도형을 먼저 완료해주세요.");
    // 인쇄용으로 잠시 고해상도·강조 없이
    const r = cv.getBoundingClientRect();
    cv.width = 2400;
    cv.height = Math.round((2400 * r.height) / r.width);
    s.render(undefined, undefined, { clean: true });
    window.print();
    sizeCanvas();
  };

  const toggleLegend = (k: LegendKey) => setLegend((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  const legendShown = LEGENDS.flat().filter((k) => legend.includes(k));

  const rowActions = (o: Item, editable = true) => (
    <span className="row-actions" onClick={(e) => e.stopPropagation()}>
      {editable && (
        <button className={`mini ${editing === o ? "on" : ""}`} onClick={() => startEdit(o)}>
          {editing === o ? "취소" : "수정"}
        </button>
      )}
      <button className="mini" onClick={() => remove(o)}>
        삭제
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
          <div className="side-scroll">
            <div className="side-top">
              <div className="hamburger-wrap">
                <button className="hamburger" aria-label="작업 메뉴" aria-expanded={loadMenu} onClick={() => setLoadMenu((v) => !v)}>
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
                {loadMenu && (
                  <div className="pop-menu" role="menu">
                    <label className="pop-item" role="menuitem">
                      저장 작업 불러오기
                      <input type="file" accept=".json" hidden onChange={restore} />
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* 본건 표시 */}
            <section className="side-sec">
              <h3>본건 표시</h3>
              <div className="searchbar">
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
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
                      <br />다 고쳤으면 [수정 완료]. 수정한 도로는 [도면 저장]에 함께 저장됩니다.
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
                  <select value={form} onChange={(e) => setForm(e.target.value as Form)} disabled={editingB}>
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
                  <button className="icon-btn ready" onClick={applyEdit} aria-label="수정 적용" title="수정 적용">
                    <Check />
                  </button>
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
                  {form === "rect" ? "도면에서 대각선 두 꼭짓점을 클릭하세요." : "꼭짓점을 차례로 클릭하고 첫 점을 다시 누르면 완료됩니다."}
                </p>
              )}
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
                  <button className="icon-btn ready" onClick={applyEdit} aria-label="수정 적용" title="수정 적용">
                    <Check />
                  </button>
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
              {mode === "line" && <p className="pending">점을 차례로 클릭하고 더블클릭(또는 Enter)으로 끝냅니다.</p>}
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
                {editingT ? (
                  <button className="icon-btn ready" onClick={applyEdit} aria-label="수정 적용" title="수정 적용">
                    <Check />
                  </button>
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
              {texts.length > 0 && (
                <ul className="list">
                  {texts.map((o) =>
                    row(
                      o,
                      <>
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
            <button className="btn" onClick={undo}>
              실행 취소
            </button>
            <button className="btn-primary" onClick={save}>
              도면 저장
            </button>
          </div>
        </aside>

        <main className={`workspace ${docView ? "doc" : "full"} ${hasMap ? "" : "empty"}`}>
          {hasMap && (
            <button className="view-toggle" onClick={() => setDocView((v) => !v)}>
              {docView ? "지적도만 보기" : "문서형식으로 보기"}
            </button>
          )}
          <div className="a4" id="sheet">
            <div className="a4-row r-north">
              <NorthArrow />
            </div>
            <div className="a4-row r-map">
              <canvas
                ref={canvas}
                className={`mode-${mode}`}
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
                {summary.length > 0 && (
                  <div className="summary">
                    {summary.map((l) => (
                      <p key={l}>{l}</p>
                    ))}
                  </div>
                )}
                <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder={summary.length ? "" : "내용을 입력하세요."} aria-label="도면 설명" />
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
        </main>
      </div>
    </div>
  );
}

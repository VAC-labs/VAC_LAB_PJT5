"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import MenuDrawer from "./MenuDrawer";
import { HEADER_NOTE } from "@/lib/menu";
import { H, W, extent, fitView, project, remap, type View } from "@/lib/geo";
import { KIND_LABEL, STYLE, Sketch, TEXT_COLOR, mainAngle, rotatedRect } from "@/lib/sketch";
import { renderSheet } from "@/lib/sheet";
import type { Item, ParcelResponse, Pt } from "@/lib/types";

type Msg = { text: string; error?: boolean };
type BKind = "building" | "extra";
type Form = "rect" | "poly";
type Fill = "none" | "hatch";
type Mode = "none" | "draw" | "text" | "roads";
type LonLat = [number, number];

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
  /** 조회했지만 아직 [추가] 전인 필지 */
  const [pending, setPending] = useState<{ pnu: string; rings: LonLat[][]; address: string } | null>(null);
  const [parcelText, setParcelText] = useState("");

  const [mode, setMode] = useState<Mode>("none");

  // 건물 표시
  const [bkind, setBkind] = useState<BKind>("building");
  const [form, setForm] = useState<Form>("rect");
  const [fill, setFill] = useState<Fill>("none");
  const [angle, setAngle] = useState(0);

  // 글씨 삽입
  const [label, setLabel] = useState("");
  const [font, setFont] = useState(22);

  // 시트 텍스트 박스
  const [memo, setMemo] = useState("");

  const toItem = useRef<(pts: Pt[], done?: boolean) => Item | null>(() => null);
  toItem.current = (pts, done) => {
    const st = STYLE[bkind];
    const base = { kind: bkind, color: st.color, width: st.width, alpha: st.alpha, fill, form, angle: form === "rect" ? angle : undefined } as const;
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

  useEffect(() => {
    if (!canvas.current) return;
    sk.current = new Sketch(canvas.current);
    render();
    document.fonts?.ready.then(render);
  }, [render]);

  useEffect(render, [bkind, form, fill, angle, render]);

  const s = sk.current;
  const items = s?.items ?? [];
  const parcels = items.filter((o) => o.kind === "parcel");
  const buildings = items.filter((o) => o.kind === "building" || o.kind === "extra");
  const texts = items.filter((o) => o.kind === "text");
  const hasExtra = buildings.some((o) => o.kind === "extra");

  const setModeSafe = (m: Mode) => {
    if (!s) return;
    s.pts = [];
    s.cursor = null;
    s.editRoads = m === "roads";
    if (m !== "roads") s.activeRoad = null;
    setMode(m);
    setTimeout(render);
  };

  /* ── 화면 범위 바꾸기: 기존 도형은 같은 땅 위치에 남도록 옮김 ── */
  const applyView = async (nv: View, around?: ParcelResponse["parcels"]) => {
    if (!s) return;
    const old = viewRef.current;
    for (const o of s.items) {
      if (o.geo) o.pts = mainRing(o.geo).map(([lon, lat]) => project(nv, lon, lat));
      else if (old) o.pts = o.pts.map((p) => remap(old, nv, p));
    }
    if (old && s.base) s.base = s.base.map((b) => ({ ...b, rings: b.rings.map((r) => r.map((p) => remap(old, nv, p))) }));
    viewRef.current = nv;
    s.mpp = nv.mpp;
    s.pts = [];
    let list = around;
    if (!list) {
      try {
        const res = await fetch("/api/parcels?" + new URLSearchParams({ bbox: extent(nv, 40).join(",") }));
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
        .flatMap((p) => p.rings.map((r) => ({ kind: "road" as const, shape: "poly" as const, ...STYLE.road, pts: proj(r), source: "공부상 도로" })));
    }
    render();
  };

  /* ── 주소 조회 → 본건 표시 텍스트박스 ── */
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
      setPending({ pnu: data.target.pnu, rings: data.target.rings, address: data.address });
      setParcelText(data.short);
      // 아직 본건이 없으면 조회한 필지 주변을 바로 보여 줌
      if (!s.items.some((o) => o.kind === "parcel")) await applyView(fitView(data.target.rings), data.parcels);
      if (data.demo) setStatus({ text: "API 키가 없어 예시 필지를 표시했습니다 (실제 지적자료 아님)." });
    } catch (e) {
      setStatus({ text: `조회 실패: ${e instanceof Error ? e.message : e}`, error: true });
    } finally {
      setBusy(false);
    }
  };

  /* ── 본건 ── */
  const addParcel = async () => {
    if (!s) return;
    if (!pending) return alert("먼저 주소를 조회해주세요.");
    if (s.items.some((o) => o.kind === "parcel" && o.source === pending.pnu)) return alert("이미 추가한 필지입니다.");
    const geos = [...s.items.filter((o) => o.geo).map((o) => mainRing(o.geo!)), mainRing(pending.rings)];
    const nv = fitView(geos);
    const v = viewRef.current;
    const same = v && Math.abs(v.cx - nv.cx) * v.ppu < 0.5 && Math.abs(v.cy - nv.cy) * v.ppu < 0.5 && Math.abs(v.ppu / nv.ppu - 1) < 1e-6;
    if (!same) await applyView(nv);
    const view = viewRef.current!;
    const item: Item = {
      kind: "parcel",
      shape: "poly",
      ...STYLE.parcel,
      pts: mainRing(pending.rings).map(([lon, lat]) => project(view, lon, lat)),
      geo: pending.rings,
      label: parcelText.trim() || pending.address,
      source: pending.pnu,
    };
    // 본건은 도로 위, 건물 아래에 그려지도록
    const firstOther = s.items.findIndex((o) => o.kind !== "road" && o.kind !== "parcel");
    s.items.splice(firstOther < 0 ? s.items.length : firstOther, 0, item);
    if (!s.items.some((o) => o.kind === "parcel" && o !== item)) setAngle(mainAngle(item.pts));
    setPending(null);
    setParcelText("");
    render();
  };

  /** 목록에서 고른 항목, 없으면 그 종류의 마지막 항목 삭제 */
  const removeOf = (list: Item[]) => {
    if (!s || !list.length) return;
    const target = s.selected && list.includes(s.selected) ? s.selected : list[list.length - 1];
    s.items = s.items.filter((o) => o !== target);
    s.selected = null;
    render();
  };

  const select = (o: Item) => {
    if (!s) return;
    s.selected = s.selected === o ? null : o;
    render();
  };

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
    if (!s || mode !== "draw") return;
    if (s.pts.length < (form === "poly" ? 3 : 2)) return;
    const it = toItem.current([...s.pts], true);
    if (it) {
      s.items.push(it);
      s.selected = null;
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
    if (p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) return;
    if (mode === "text") {
      s.items.push({ kind: "text", shape: "poly", color: TEXT_COLOR, width: 1, alpha: 1, pts: [p], text: label.trim(), font });
      setMode("none");
      render();
      return;
    }
    if (form === "poly" && s.pts.length >= 3 && Math.hypot(p[0] - s.pts[0][0], p[1] - s.pts[0][1]) < 10 * s.unit()) return finish();
    s.pts.push(p);
    if (form === "rect" && s.pts.length === 2) finish();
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

  // 작업 메뉴 바깥 클릭 시 닫기
  useEffect(() => {
    if (!loadMenu) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".hamburger-wrap")) setLoadMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [loadMenu]);

  // Enter = 다각형 완료, Esc = 취소, Delete = 고른 도로 삭제, Ctrl+Z = 실행 취소
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if (e.key === "Enter") finish();
      else if (e.key === "Escape") setModeSafe("none");
      else if ((e.key === "Delete" || e.key === "Backspace") && s?.editRoads && s.activeRoad) {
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
    const data = { version: 3, canvas: [W, H], view: viewRef.current, address, memo, items: s.items, roadCandidates: s.roadCandidates, base: s.base, mpp: s.mpp };
    const first = parcels[0]?.label || "도면";
    saveFile(URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })), `개황도_${safeName(first)}.json`);
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !s) return;
    try {
      const d = JSON.parse(await f.text());
      setAddress(d.address || "");
      setMemo(d.memo || d.notes || "");
      s.pts = [];
      s.cursor = null;
      s.selected = null;
      s.items = d.items || [];
      s.roadCandidates = d.roadCandidates || [];
      s.base = d.base || null;
      s.mpp = d.mpp || null;
      viewRef.current = d.view || null;
      setPending(null);
      setParcelText("");
      setLoadMenu(false);
      setModeSafe("none");
      setStatus(d.canvas?.[1] && d.canvas[1] !== H ? { text: "이전 형식의 파일이라 도면 범위가 조금 다를 수 있습니다." } : { text: "" });
      render();
    } catch {
      alert("파일을 읽을 수 없습니다.");
    }
  };

  /* ── 내보내기 (목록 강조·수정 손잡이 없이) ── */
  const cleanRender = (fn: () => void) => {
    if (!s) return;
    if (s.pts.length) return alert("그리던 도형을 먼저 완료해주세요.");
    const sel = s.selected, edit = s.editRoads;
    s.selected = null;
    s.editRoads = false;
    s.render();
    fn();
    s.selected = sel;
    s.editRoads = edit;
  };

  const exportPng = () =>
    cleanRender(() => {
      const out = renderSheet(canvas.current!, memo, hasExtra);
      saveFile(out.toDataURL("image/png"), `지적및건물개황도_${safeName(parcels[0]?.label || "도면")}.png`);
      render();
    });

  const exportPdf = () =>
    cleanRender(() => {
      setTimeout(() => {
        window.print();
        render();
      }, 50);
    });

  const listRow = (o: Item, content: React.ReactNode) => (
    <li key={items.indexOf(o)} className={s?.selected === o ? "sel" : ""} onClick={() => select(o)}>
      {content}
    </li>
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

          {/* 주소 조회 */}
          <section className="side-sec">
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
            </div>
            {(demo || status.text) && (
              <div className="status-row">
                {demo && <span className="demo">데모 데이터</span>}
                {status.text && <p className={`status ${status.error ? "error" : ""}`}>{status.text}</p>}
              </div>
            )}
          </section>

          {/* 본건 표시 */}
          <section className="side-sec">
            <h3>본건 표시</h3>
            <div className="row-add">
              <input
                value={parcelText}
                onChange={(e) => setParcelText(e.target.value)}
                placeholder="주소를 조회하면 여기에 표시됩니다"
                aria-label="본건 주소"
                disabled={!pending}
              />
              <button className="btn" onClick={addParcel} disabled={!pending}>
                추가
              </button>
              <button className="btn" onClick={() => removeOf(parcels)} disabled={!parcels.length}>
                삭제
              </button>
            </div>
            {parcels.length > 0 && (
              <ul className="list">
                {parcels.map((o, i) =>
                  listRow(
                    o,
                    <>
                      <b className="no-red">({i + 1})</b>
                      <span>{o.label}</span>
                    </>
                  )
                )}
              </ul>
            )}
          </section>

          {/* 도로 표시 */}
          <section className="side-sec">
            <h3>도로 표시</h3>
            <div className="row2">
              <button className="btn" onClick={officialRoad}>
                도로 표시
              </button>
              <button className={`btn ${mode === "roads" ? "on" : ""}`} onClick={toggleRoadEdit}>
                {mode === "roads" ? "수정 완료" : "도로 수정"}
              </button>
            </div>
            <p className="hint">
              [도로 수정]을 누르면 도로 꼭짓점(■)이 나타납니다. 꼭짓점을 끌어 옮기고, 변 가운데 점(●)을 끌면 꼭짓점이 늘어납니다. 꼭짓점을
              더블클릭하면 지워지고, 도로 안쪽을 클릭한 뒤 Delete 키를 누르면 그 도로가 통째로 지워집니다. 다 고쳤으면 [수정 완료]를 누르세요.
              수정한 도로는 [도면 저장]에 함께 저장됩니다.
            </p>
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
            <div className="opt-row">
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
                  <option value="hatch">채우기(빗금)</option>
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
            </div>
            <div className="row2">
              <button className={`btn ${mode === "draw" ? "on" : ""}`} onClick={() => setModeSafe(mode === "draw" ? "none" : "draw")}>
                {mode === "draw" ? "도면에 그리는 중…" : "추가"}
              </button>
              <button className="btn" onClick={() => removeOf(buildings)} disabled={!buildings.length}>
                삭제
              </button>
            </div>
            {buildings.length > 0 && (
              <ul className="list">
                {buildings.map((o) => {
                  const n = buildings.filter((b) => b.kind === o.kind).indexOf(o) + 1;
                  const desc = [o.form === "poly" ? "다각형" : "사각형", o.fill === "hatch" ? "빗금" : "비우기", o.form === "poly" ? "" : `${o.angle ?? 0}°`]
                    .filter(Boolean)
                    .join(" · ");
                  return listRow(
                    o,
                    <>
                      <i className={`kind-sw ${o.kind}`} />
                      <span>
                        {KIND_LABEL[o.kind]} {n}
                      </span>
                      <small>{desc}</small>
                    </>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 글씨 삽입 */}
          <section className="side-sec">
            <h3>글씨 삽입</h3>
            <div className="row-text2">
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="내용 (예: 건물(가))" aria-label="글씨 내용" />
              <select value={font} onChange={(e) => setFont(+e.target.value)} aria-label="글씨 크기">
                {[16, 22, 28, 36].map((v) => (
                  <option key={v} value={v}>
                    {v}px
                  </option>
                ))}
              </select>
            </div>
            <div className="row2">
              <button
                className={`btn ${mode === "text" ? "on" : ""}`}
                onClick={() => {
                  if (mode === "text") return setModeSafe("none");
                  if (!label.trim()) return alert("글씨 내용을 입력해주세요.");
                  setModeSafe("text");
                }}
              >
                {mode === "text" ? "도면에서 위치 클릭" : "추가"}
              </button>
              <button className="btn" onClick={() => removeOf(texts)} disabled={!texts.length}>
                삭제
              </button>
            </div>
            {texts.length > 0 && (
              <ul className="list">
                {texts.map((o) =>
                  listRow(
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

          <section className="side-sec side-foot">
            <div className="row2">
              <button className="btn" onClick={undo}>
                실행 취소
              </button>
              <button className="btn-primary" onClick={save}>
                도면 저장
              </button>
            </div>
          </section>
        </aside>

        <main className="workspace">
          <div className="a4" id="sheet">
            <div className="a4-row r-north">
              <NorthArrow />
            </div>
            <div className="a4-row r-map">
              <canvas
                ref={canvas}
                width={W}
                height={H}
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
              <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="내용을 입력하세요." aria-label="도면 설명" />
              <div className="memo-print">{memo}</div>
            </div>
            <div className="a4-row r-legend">
              <div className="legend-box">
                <div className="legend-head">범례</div>
                <div className="legend-items">
                  <span>
                    <i className="lg lg-line" style={{ ["--c" as string]: "#ed2224" }} />
                    토지
                  </span>
                  <span>
                    <i className="lg lg-line" style={{ ["--c" as string]: "#1362fb" }} />
                    건물
                  </span>
                  {hasExtra && (
                    <span>
                      <i className="lg lg-dash" />
                      제시외
                    </span>
                  )}
                  <span>
                    <i className="lg lg-fill" />
                    도로
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div className="sheet-actions">
            <button className="btn-sm" onClick={exportPng}>
              PNG 다운로드
            </button>
            <button className="btn-sm" onClick={exportPdf}>
              PDF 내보내기
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}

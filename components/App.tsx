"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import MenuDrawer from "./MenuDrawer";
import { HEADER_NOTE } from "@/lib/menu";
import { H, W, fitView, project, type View } from "@/lib/geo";
import { KIND_LABEL, STYLE, Sketch, TEXT_COLOR, labelPoint, loadImage, mainAngle, rotatedRect } from "@/lib/sketch";
import { buildSatellite } from "@/lib/satellite";
import { renderSheet } from "@/lib/sheet";
import type { AiBuildings, Item, Kind, ParcelResponse, Pt } from "@/lib/types";

type Msg = { text: string; error?: boolean };
type DrawKind = Exclude<Kind, "text">;
type Form = "rect" | "poly";
type Fill = "none" | "hatch";

const KINDS: DrawKind[] = ["parcel", "road", "building", "extra"];
const METHOD: Record<DrawKind, string> = {
  parcel: "빨간색 실선 2px · 다각형",
  road: "노란색 다각형 · 투명도 80%",
  building: "파란색 실선 2px",
  extra: "파란색 점선 2px",
};

function saveFile(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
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

  // 주소·상태
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<{ address: string; demo?: boolean } | null>(null);
  /** 오류·주의만 표시 */
  const [status, setStatus] = useState<Msg>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [loadMenu, setLoadMenu] = useState(false);

  // 도면 편집
  const [kind, setKind] = useState<DrawKind>("building");
  const [form, setForm] = useState<Form>("rect");
  const [fill, setFill] = useState<Fill>("none");
  const [angle, setAngle] = useState(0);
  const [label, setLabel] = useState("");
  const [font, setFont] = useState(22);
  const [textMode, setTextMode] = useState(false);

  // 시트 텍스트 박스
  const [memo, setMemo] = useState("");

  // Claude 건물 추출
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<Msg>({ text: "" });

  /** 지금 그리는 도형의 모양 (본건·도로는 다각형 고정) */
  const shapeOf = (k: DrawKind): Form => (k === "building" || k === "extra" ? form : "poly");

  const toItem = useRef<(pts: Pt[], done?: boolean) => Item | null>(() => null);
  toItem.current = (pts, done) => {
    const st = STYLE[kind];
    const base = { kind, color: st.color, width: st.width, alpha: st.alpha } as const;
    const boxy = kind === "building" || kind === "extra";
    if (shapeOf(kind) === "rect") {
      if (pts.length < 2) return null;
      return { ...base, shape: "poly", pts: rotatedRect(pts[0], pts[pts.length - 1], angle), fill: boxy ? fill : undefined };
    }
    return { ...base, shape: "poly", pts, fill: boxy ? fill : undefined, preview: !done };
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

  // 각도·모양을 바꾸면 그리던 미리보기도 바로 반영
  useEffect(render, [kind, form, fill, angle, render]);

  const s = sk.current;
  const hasExtra = !!s?.items.some((o) => o.kind === "extra");

  /* ── 주소 조회 ── */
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
      const v: View = fitView(data.target.rings);
      viewRef.current = v;
      const proj = (r: [number, number][]) => r.map(([lon, lat]) => project(v, lon, lat));
      s.pts = [];
      s.cursor = null;
      s.sat = null;
      s.mpp = v.mpp;
      s.base = data.parcels.map((p) => ({ jibun: p.jibun, rings: p.rings.map(proj), target: p.pnu === data.target.pnu }));
      s.items = data.target.rings.map((r) => ({ kind: "parcel" as const, shape: "poly" as const, ...STYLE.parcel, pts: proj(r) }));
      // 공부상 도로: 지번 끝이 "도"(지목 도로)
      s.roadCandidates = data.parcels
        .filter((p) => /도$/.test(p.jibun.trim()))
        .flatMap((p) =>
          p.rings.map((r) => ({ kind: "road" as const, shape: "poly" as const, ...STYLE.road, pts: proj(r), source: "공부상 도로" }))
        );
      const parcel = s.items[0]?.pts;
      if (parcel) setAngle(mainAngle(parcel));
      setFound({ address: data.address, demo: data.demo });
      setAddress(data.address);
      setAiMsg({ text: "" });
      render();
      if (data.demo) {
        setStatus({ text: "API 키가 없어 예시 필지를 표시했습니다 (실제 지적자료 아님)." });
        return;
      }
      // 위성사진은 AI 건물 추출용으로만 미리 받아 둠
      buildSatellite(v)
        .then((sat) => {
          s.sat = sat.image;
        })
        .catch(() => {
          /* 건물 추출 시 다시 시도 */
        });
    } catch (e) {
      setStatus({ text: `조회 실패: ${e instanceof Error ? e.message : e}`, error: true });
    } finally {
      setBusy(false);
    }
  };

  /* ── 그리기 ── */
  const pickKind = (k: DrawKind) => {
    if (!s) return;
    s.pts = [];
    setTextMode(false);
    setKind(k);
  };

  const finish = () => {
    if (!s) return;
    if (s.pts.length < (shapeOf(kind) === "poly" ? 3 : 2)) return;
    const it = toItem.current([...s.pts], true);
    if (it) s.items.push(it);
    s.pts = [];
    s.cursor = null;
    render();
  };

  const undo = () => {
    if (!s) return;
    if (s.pts.length) s.pts.pop();
    else s.items.pop();
    render();
  };

  const onCanvasClick = (e: React.MouseEvent) => {
    if (!s) return;
    if (e.detail > 1) return; // 더블클릭의 두 번째 클릭은 무시
    const p = s.point(e);
    if (p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) return;
    if (textMode) {
      if (!label.trim()) return alert("텍스트 내용을 입력해주세요.");
      s.items.push({ kind: "text", shape: "poly", color: TEXT_COLOR, width: 1, alpha: 1, pts: [p], text: label.trim(), font });
      setTextMode(false);
      render();
      return;
    }
    // 다각형: 첫 점 근처를 다시 누르면 닫기
    if (shapeOf(kind) === "poly" && s.pts.length >= 3 && Math.hypot(p[0] - s.pts[0][0], p[1] - s.pts[0][1]) < 14) {
      finish();
      return;
    }
    s.pts.push(p);
    if (shapeOf(kind) === "rect" && s.pts.length === 2) finish();
    else render();
  };

  const onCanvasMove = (e: React.MouseEvent) => {
    if (!s) return;
    s.cursor = s.point(e);
    if (s.pts.length) s.render((pts) => toItem.current(pts));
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

  // Enter = 다각형 완료, Esc = 그리기 취소, Ctrl+Z = 실행 취소
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if (e.key === "Enter") finish();
      else if (e.key === "Escape" && s) (s.pts = []), (s.cursor = null), setTextMode(false), render();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") (e.preventDefault(), undo());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ── 공부상 도로 ── */
  const officialRoad = () => {
    if (!s) return;
    if (!s.roadCandidates.length) return alert("조회된 도로 필지가 없습니다. 먼저 주소를 조회해주세요.");
    s.items = s.items.filter((o) => o.source !== "공부상 도로");
    s.items.unshift(...s.roadCandidates);
    render();
  };

  /* ── Claude 건물 추출 ── */
  const aiExtract = async () => {
    if (!s?.base) return alert("먼저 주소를 조회해주세요.");
    const parcel = s.items.filter((o) => o.kind === "parcel" && o.pts.length > 2);
    if (!parcel.length) return alert("본건 경계가 없습니다.");
    setAiBusy(true);
    setAiMsg({ text: "Claude가 위성사진에서 건물 외곽선을 찾는 중… (20~40초)" });
    try {
      if (!s.sat) {
        if (found?.demo) throw new Error("예시 필지에서는 위성사진이 없어 건물 추출을 할 수 없습니다.");
        // 조회 때 받아 둔 위성사진이 없으면 다시 받기
        if (!viewRef.current) throw new Error("위성사진이 없습니다. 주소를 다시 조회해주세요.");
        s.sat = (await buildSatellite(viewRef.current)).image;
      }
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      const g = cv.getContext("2d")!;
      g.drawImage(s.sat, 0, 0, W, H);
      g.strokeStyle = "#ff0000";
      g.lineWidth = 3;
      for (const o of parcel) {
        g.beginPath();
        o.pts.forEach((v, i) => (i ? g.lineTo(v[0], v[1]) : g.moveTo(v[0], v[1])));
        g.closePath();
        g.stroke();
      }
      const res = await fetch("/api/ai-buildings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ image: cv.toDataURL("image/jpeg", 0.85), address: found?.address || address, parcel: parcel[0].pts }),
      });
      const data = (await res.json()) as AiBuildings & { error?: string };
      if (!res.ok) throw new Error(data.error || "추출 실패");
      s.items = s.items.filter((o) => o.source !== "Claude 추출");
      for (const b of data.buildings) {
        s.items.push({ kind: "building", shape: "poly", ...STYLE.building, pts: b.points, fill: "none", source: "Claude 추출" });
        const [x, y] = labelPoint(b.points);
        s.items.push({ kind: "text", shape: "poly", color: TEXT_COLOR, width: 1, alpha: 1, pts: [[x - 40, y + 8]], text: b.label, font: 22, source: "Claude 추출" });
      }
      render();
      setAiMsg({
        text: `${data.buildings.length ? `건물 ${data.buildings.length}동 표시` : "건물을 찾지 못했습니다"}${data.note ? ` · ${data.note}` : ""} · 위치·형상 확인 필요`,
        error: !data.buildings.length,
      });
    } catch (e) {
      setAiMsg({ text: e instanceof Error ? e.message : "추출 실패", error: true });
    } finally {
      setAiBusy(false);
    }
  };

  /* ── 도면 저장 / 불러오기 ── */
  const save = () => {
    if (!s) return;
    const data = {
      version: 2,
      canvas: [W, H],
      address,
      memo,
      items: s.items,
      roadCandidates: s.roadCandidates,
      base: s.base,
      mpp: s.mpp,
      images: s.sat ? { sat: s.sat.src } : {},
    };
    const name = (found?.address || "도면").replace(/[^\p{L}\p{N} ._-]/gu, "").trim();
    saveFile(URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })), `개황도_${name}.json`);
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
      s.items = d.items || [];
      s.roadCandidates = d.roadCandidates || [];
      s.base = d.base || null;
      s.mpp = d.mpp || null;
      s.sat = d.images?.sat ? await loadImage(String(d.images.sat)) : null;
      viewRef.current = null;
      setFound(d.address ? { address: d.address } : null);
      setLoadMenu(false);
      setStatus(d.canvas?.[1] && d.canvas[1] !== H ? { text: "이전 형식의 파일이라 도면 범위가 조금 다를 수 있습니다." } : { text: "" });
      render();
    } catch {
      alert("파일을 읽을 수 없습니다.");
    }
  };

  /* ── 내보내기 ── */
  const exportImage = () => {
    if (!s || !canvas.current) return;
    if (s.pts.length) return alert("그리던 도형을 먼저 완료해주세요.");
    s.render();
    const out = renderSheet(canvas.current, memo, hasExtra);
    render();
    saveFile(out.toDataURL("image/png"), `지적및건물개황도_${(found?.address || "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "도면"}.png`);
  };

  const exportPdf = () => {
    if (!s) return;
    if (s.pts.length) return alert("그리던 도형을 먼저 완료해주세요.");
    s.render();
    setTimeout(() => {
      window.print();
      render();
    }, 50);
  };

  const boxy = kind === "building" || kind === "extra";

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
          {/* 주소 + 불러오기 메뉴 */}
          <section className="side-sec">
            <div className="searchbar">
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
            {(found?.demo || status.text) && (
              <div className="status-row">
                {found?.demo && <span className="demo">데모 데이터</span>}
                {status.text && (
                  <p className={`status ${status.error ? "error" : ""}`} role="status" aria-live="polite">
                    {status.text}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 1. 도로 표시 */}
          <section className="side-sec">
            <h3>도로 표시</h3>
            <button className="btn block" onClick={officialRoad}>
              공부상 도로 표시
            </button>
          </section>

          {/* 2. 건물 표시 */}
          <section className="side-sec">
            <h3>
              건물 표시 <span className="ai-tag">Claude</span>
            </h3>
            <button className="btn block" onClick={aiExtract} disabled={aiBusy}>
              {aiBusy ? "추출 중…" : "AI 건물 추출"}
            </button>
            {aiMsg.text && <p className={`hint ${aiMsg.error ? "error" : ""}`}>{aiMsg.text}</p>}
          </section>

          {/* 3. 도면 편집 */}
          <section className="side-sec">
            <h3>도면 편집</h3>

            <div className="field">
              <span className="label">항목</span>
              <div className="tools" role="group" aria-label="항목 선택">
                {KINDS.map((k) => (
                  <button key={k} className={kind === k && !textMode ? "on" : ""} onClick={() => pickKind(k)}>
                    <i className={`kind-sw ${k}`} />
                    {KIND_LABEL[k]}
                  </button>
                ))}
              </div>
              <p className="method">{METHOD[kind]}</p>
            </div>

            {boxy && (
              <>
                <div className="field">
                  <span className="label">모양</span>
                  <div className="seg2" role="group" aria-label="모양">
                    <button className={form === "rect" ? "on" : ""} onClick={() => setForm("rect")}>
                      사각형
                    </button>
                    <button className={form === "poly" ? "on" : ""} onClick={() => setForm("poly")}>
                      다각형
                    </button>
                  </div>
                </div>
                <div className="field">
                  <span className="label">내부</span>
                  <div className="seg2" role="group" aria-label="내부">
                    <button className={fill === "none" ? "on" : ""} onClick={() => setFill("none")}>
                      비우기
                    </button>
                    <button className={fill === "hatch" ? "on" : ""} onClick={() => setFill("hatch")}>
                      채우기(빗금)
                    </button>
                  </div>
                </div>
                <div className={`field ${form === "poly" ? "disabled" : ""}`}>
                  <span className="label">
                    각도 <b>{angle}°</b>
                  </span>
                  <div className="angle-row">
                    <input
                      type="range"
                      min={-90}
                      max={90}
                      value={angle}
                      disabled={form === "poly"}
                      onChange={(e) => setAngle(+e.target.value)}
                      aria-label="각도"
                    />
                    <input
                      type="number"
                      min={-90}
                      max={90}
                      value={angle}
                      disabled={form === "poly"}
                      onChange={(e) => setAngle(Math.max(-90, Math.min(90, Math.round(+e.target.value || 0))))}
                      aria-label="각도 직접 입력"
                    />
                    <button
                      className="btn"
                      disabled={form === "poly"}
                      onClick={() => {
                        const p = s?.items.find((o) => o.kind === "parcel")?.pts;
                        if (!p) return alert("본건 경계가 없습니다.");
                        setAngle(mainAngle(p));
                      }}
                    >
                      본건 방향
                    </button>
                  </div>
                </div>
              </>
            )}

            <div className="field">
              <span className="label">텍스트 삽입</span>
              <div className="row-text">
                <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="내용 (예: 건물(가))" aria-label="텍스트 내용" />
                <select value={font} onChange={(e) => setFont(+e.target.value)} aria-label="텍스트 크기">
                  {[16, 22, 28, 36].map((v) => (
                    <option key={v} value={v}>
                      {v}px
                    </option>
                  ))}
                </select>
                <button
                  className={`btn ${textMode ? "on" : ""}`}
                  onClick={() => {
                    if (!label.trim()) return alert("텍스트 내용을 입력해주세요.");
                    if (s) s.pts = [];
                    setTextMode((v) => !v);
                  }}
                >
                  {textMode ? "위치 클릭" : "넣기"}
                </button>
              </div>
            </div>

            <p className="hint">
              {textMode
                ? "도면에서 텍스트를 넣을 위치를 클릭하세요."
                : shapeOf(kind) === "rect"
                  ? "도면에서 사각형의 대각선 두 꼭짓점을 차례로 클릭합니다. 각도만큼 기울어진 사각형이 그려집니다."
                  : "꼭짓점을 차례로 클릭하고, 첫 점을 다시 누르거나 Enter로 완료합니다. Esc는 취소."}
            </p>
          </section>

          {/* 4. 실행 취소 / 도면 저장 */}
          <section className="side-sec side-foot">
            <div className="row2">
              <button className="btn" onClick={undo}>
                실행 취소
              </button>
              <button className="btn" onClick={save}>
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
              <canvas ref={canvas} width={W} height={H} onClick={onCanvasClick} onDoubleClick={finish} onMouseMove={onCanvasMove} />
            </div>
            <div className="a4-row r-text">
              <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="내용을 입력하세요." aria-label="도면 설명" />
              <div className="memo-print">{memo}</div>
            </div>
            <div className="a4-row r-legend">
              <div className="legend-head">범례</div>
              <div className="legend-items">
                <span>
                  <i className="lg lg-line" style={{ ["--c" as string]: "#ed2224" }} />
                  본건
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
          <div className="sheet-actions">
            <button className="btn-pdf" onClick={exportImage}>
              이미지(PNG) 다운로드
            </button>
            <button className="btn-primary" onClick={exportPdf}>
              PDF 다운로드
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}

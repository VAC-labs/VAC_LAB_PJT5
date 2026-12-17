"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import MenuDrawer from "./MenuDrawer";
import { HEADER_NOTE } from "@/lib/menu";
import { H, W, fitView, project, type View } from "@/lib/geo";
import { COLORS, KIND_LABEL, Sketch, labelPoint, loadImage, type ViewMode } from "@/lib/sketch";
import { buildSatellite } from "@/lib/satellite";
import type { AiBuildings, Item, Kind, ParcelResponse, Pt, Shape } from "@/lib/types";

type Msg = { text: string; error?: boolean };

const VIEWS: [ViewMode, string][] = [
  ["cad", "지적도"],
  ["sat", "위성사진"],
  ["mix", "중첩"],
];

function inside(p: Pt, r: Pt[]) {
  let b = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], z = r[j];
    if (a[1] > p[1] !== z[1] > p[1] && p[0] < ((z[0] - a[0]) * (p[1] - a[1])) / (z[1] - a[1]) + a[0]) b = !b;
  }
  return b;
}

function saveFile(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sk = useRef<Sketch | null>(null);
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // 주소·상태
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<{ address: string; road: string; demo?: boolean } | null>(null);
  const [status, setStatus] = useState<Msg>({ text: "주소를 조회하면 지적 경계와 같은 범위의 위성사진을 불러옵니다." });
  const [busy, setBusy] = useState(false);

  // 편집 도구 (원본 기본값)
  const [kind, setKind] = useState<Kind>("building");
  const [shape, setShape] = useState<Shape>("poly");
  const [color, setColor] = useState<string>(COLORS.building);
  const [width, setWidth] = useState(4);
  const [opacity, setOpacity] = useState(100);
  const [label, setLabel] = useState("");
  const [font, setFont] = useState(22);
  const [notes, setNotes] = useState("");
  const [view, setView] = useState<ViewMode>("cad");

  // 도로 추출
  const [aligned, setAligned] = useState(false);
  const [tol, setTol] = useState(24);
  const [pickRoad, setPickRoad] = useState(false);
  const [roadMsg, setRoadMsg] = useState<Msg>({ text: "위성사진 추출은 색상 기반 보조 기능입니다." });

  // Claude 건물 추출
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<Msg>({ text: "" });

  const style = useRef<() => Omit<Item, "pts">>(() => ({ kind, shape, color, width, alpha: 1 }));
  style.current = () => ({ kind, shape, color, width, alpha: opacity / 100, text: label, font });

  const render = useCallback(() => {
    const s = sk.current;
    if (!s) return;
    s.render((pts) => ({ ...style.current(), pts }));
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!canvas.current) return;
    sk.current = new Sketch(canvas.current, refresh);
    render();
    document.fonts?.ready.then(render);
  }, [render, refresh]);

  useEffect(() => {
    if (sk.current) (sk.current.view = view), render();
  }, [view, render]);

  const s = sk.current;
  const items = s?.items ?? [];

  /* ── 주소 조회 ── */
  const lookup = async () => {
    const q = address.trim();
    if (!q) return alert("주소를 입력해주세요.");
    if (!s) return;
    setBusy(true);
    setStatus({ text: "주소 및 필지 조회 중…" });
    try {
      const res = await fetch("/api/parcels?" + new URLSearchParams({ address: q }));
      const data = (await res.json()) as ParcelResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || "필지 조회 실패");
      const v: View = fitView(data.target.rings);
      const proj = (r: [number, number][]) => r.map(([lon, lat]) => project(v, lon, lat));
      s.resetLayers();
      s.imgs = {};
      s.mpp = v.mpp;
      s.base = data.parcels.map((p) => ({ jibun: p.jibun, rings: p.rings.map(proj), target: p.pnu === data.target.pnu }));
      s.items = data.target.rings.map((r) => ({
        kind: "parcel" as const,
        shape: "poly" as const,
        color: COLORS.parcel,
        width: 4,
        alpha: 1,
        pts: proj(r),
      }));
      // 공부상 도로: 지번 끝이 "도"(지목 도로)
      s.roadCandidates = data.parcels
        .filter((p) => /도$/.test(p.jibun.trim()))
        .flatMap((p) =>
          p.rings.map((r) => ({
            kind: "road" as const,
            shape: "poly" as const,
            color: COLORS.road,
            width: 4,
            alpha: 0.5,
            pts: proj(r),
            source: "공부상 도로",
          }))
        );
      setFound({ address: data.address, road: data.roadAddress, demo: data.demo });
      setAligned(false);
      setPickRoad(false);
      setView("cad");
      s.view = "cad";
      render();
      setStatus({ text: `필지 조회 완료 · 주변 ${data.parcels.length}필지 · 위성사진 불러오는 중…` });
      if (data.demo) {
        setStatus({ text: "API 키가 없어 예시 필지를 표시했습니다 (실제 지적자료 아님)." });
        return;
      }
      try {
        const sat = await buildSatellite(v);
        s.imgs.sat = sat.image;
        setAligned(true);
        render();
        setStatus({
          text: `조회 완료 · 지적 경계와 위성사진 범위 일치${sat.missing ? ` (타일 ${sat.missing}/${sat.total}장 누락)` : ""} · 경계·지번은 원자료 확인 필요`,
        });
      } catch (e) {
        setStatus({ text: `필지 조회 완료 · ${e instanceof Error ? e.message : "위성사진 실패"}`, error: true });
      }
    } catch (e) {
      setStatus({ text: `API 조회 실패: ${e instanceof Error ? e.message : e} · 등록 도메인 및 인증키 확인 필요`, error: true });
    } finally {
      setBusy(false);
    }
  };

  /* ── 이미지 불러오기 ── */
  const loadFile = (e: React.ChangeEvent<HTMLInputElement>, k: "cad" | "sat") => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !s) return;
    const r = new FileReader();
    r.onload = async () => {
      const im = await loadImage(String(r.result));
      s.resetLayers(k === "cad");
      if (k === "cad") (s.base = null), (s.mpp = null);
      s.imgs[k] = im;
      setAligned(false);
      setView(k);
      s.view = k;
      render();
    };
    r.readAsDataURL(f);
  };

  /* ── 도구 ── */
  const pickTool = (k: Kind) => {
    if (!s) return;
    s.pts = [];
    setKind(k);
    setColor(COLORS[k]);
    setOpacity(k === "road" ? 50 : 100);
    setShape("poly");
    setTimeout(render);
  };

  const finish = () => {
    if (!s) return;
    if (s.pts.length < (shape === "poly" ? 3 : 2)) return;
    s.items.push({ ...style.current(), pts: [...s.pts] });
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
    const p = s.point(e);
    if (p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) return;
    if (pickRoad) {
      setPickRoad(false);
      const err = s.floodRoad(p, tol);
      setRoadMsg(err ? { text: err, error: true } : { text: "도로 후보 영역 표시 완료 · 건물/공터 오판독 여부 확인 필요" });
      setView("cad");
      s.view = "cad";
      render();
      return;
    }
    if (kind === "text") {
      if (!label.trim()) return alert("텍스트를 입력해주세요.");
      s.items.push({ ...style.current(), pts: [p] });
      render();
      return;
    }
    s.pts.push(p);
    if (shape !== "poly" && s.pts.length === 2) finish();
    else render();
  };

  const onCanvasMove = (e: React.MouseEvent) => {
    if (!s) return;
    s.cursor = s.point(e);
    if (s.pts.length) s.render((pts) => ({ ...style.current(), pts }));
  };

  // Enter = 도형 완료, Esc = 그리기 취소, Ctrl+Z = 실행 취소
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if (e.key === "Enter") finish();
      else if (e.key === "Escape" && s) (s.pts = []), (s.cursor = null), setPickRoad(false), render();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") (e.preventDefault(), undo());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ── 도로 영역 추출 ── */
  const officialRoad = () => {
    if (!s) return;
    if (!s.roadCandidates.length)
      return setRoadMsg({ text: "조회된 도로 필지가 없습니다. 주소 조회 및 지목을 확인하세요.", error: true });
    s.items = s.items.filter((o) => o.source !== "공부상 도로");
    s.items.unshift(...s.roadCandidates);
    render();
    setRoadMsg({ text: `${s.roadCandidates.length}개 도로 경계 표시 · 공부상 도로이며 현황 확인 필요` });
  };

  const seedRoad = () => {
    if (!s) return;
    if (!s.imgs.sat || !s.hasCad() || !aligned) return alert("동일 범위의 지적도와 위성사진을 불러오고 정합 여부를 확인해주세요.");
    s.pts = [];
    setPickRoad(true);
    setView("sat");
    setRoadMsg({ text: "위성사진에서 도로 내부를 클릭하세요." });
  };

  /* ── Claude 건물 추출 ── */
  const aiExtract = async () => {
    if (!s?.imgs.sat) return alert("위성사진이 필요합니다. 주소를 조회하거나 위성사진을 불러오세요.");
    const parcel = s.items.filter((o) => o.kind === "parcel" && o.shape === "poly");
    if (!parcel.length) return alert("본건 경계가 없습니다. 주소를 조회하거나 [본건] 도구로 경계를 그려주세요.");
    setAiBusy(true);
    setAiMsg({ text: "Claude가 위성사진에서 건물 외곽선을 찾는 중… (20~40초)" });
    try {
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      const g = cv.getContext("2d")!;
      const im = s.imgs.sat;
      const sc = Math.min(W / im.width, H / im.height);
      g.drawImage(im, (W - im.width * sc) / 2, (H - im.height * sc) / 2, im.width * sc, im.height * sc);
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
        s.items.push({ kind: "building", shape: "poly", color: COLORS.building, width: 4, alpha: 1, pts: b.points, source: "Claude 추출" });
        const [x, y] = labelPoint(b.points);
        s.items.push({ kind: "text", shape: "poly", color: COLORS.text, width: 4, alpha: 1, pts: [[x - 40, y + 8]], text: b.label, font: 22, source: "Claude 추출" });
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

  /* ── 저장 / 불러오기 ── */
  const save = () => {
    if (!s) return;
    const data = {
      address,
      notes,
      items: s.items,
      roadCandidates: s.roadCandidates,
      base: s.base,
      mpp: s.mpp,
      images: Object.fromEntries(Object.entries(s.imgs).map(([k, v]) => [k, v!.src])),
    };
    saveFile(URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })), "VAAS_개황도.json");
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !s) return;
    try {
      const d = JSON.parse(await f.text());
      setAddress(d.address || "");
      setNotes(d.notes || "");
      s.resetLayers();
      s.items = d.items || [];
      s.roadCandidates = d.roadCandidates || [];
      s.base = d.base || null;
      s.mpp = d.mpp || null;
      s.imgs = {};
      for (const [k, v] of Object.entries(d.images || {})) s.imgs[k as "cad" | "sat"] = await loadImage(String(v));
      setAligned(!!(s.base && s.imgs.sat));
      setFound(null);
      setView("cad");
      s.view = "cad";
      render();
      setStatus({ text: "저장 작업을 불러왔습니다." });
    } catch {
      alert("파일을 읽을 수 없습니다.");
    }
  };

  const clearAll = () => {
    if (!s || !confirm("모든 표시를 삭제하시겠습니까?")) return;
    s.items = [];
    s.pts = [];
    render();
  };

  /* ── 다운로드 (원본: 지적도 화면 기준) ── */
  const download = (report: boolean) => {
    if (!s || !canvas.current) return;
    if (s.pts.length) return alert("도형을 먼저 완료해주세요.");
    if (!s.hasCad() && !confirm("실제 지적도가 없는 예시 도면입니다. 다운로드하시겠습니까?")) return;
    const old = s.view;
    s.view = "cad";
    s.render();
    const c = canvas.current;
    if (!report) saveFile(c.toDataURL(), "지적및건물개황도.png");
    else {
      const out = document.createElement("canvas");
      out.width = 1400;
      out.height = 1980;
      const x = out.getContext("2d")!;
      const ff = "Pretendard, sans-serif";
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 1400, 1980);
      x.fillStyle = "#3e3a39";
      x.textAlign = "center";
      x.font = `bold 48px ${ff}`;
      x.fillText("지적 및 건물개황도", 700, 150);
      x.fillStyle = "#1362fb";
      x.fillRect(90, 190, 1220, 8);
      x.fillStyle = "#3e3a39";
      x.font = `28px ${ff}`;
      x.fillText(found?.address || address, 700, 265);
      x.strokeStyle = "#d1d5db";
      x.lineWidth = 2;
      x.strokeRect(100, 330, 1200, 850);
      x.drawImage(c, 100, 330, 1200, 850);
      x.textAlign = "left";
      notes.split("\n").forEach((l, i) => x.fillText(l, 120, 1250 + i * 40));
      (
        [
          ["#ed2224", "본건"],
          ["#1362fb", "건물"],
          ["#e5dc00", "도로"],
        ] as const
      ).forEach(([co, t], i) => {
        x.strokeStyle = co;
        x.lineWidth = 6;
        x.strokeRect(160 + i * 350, 1730, 90, 24);
        x.fillText(t, 270 + i * 350, 1755);
      });
      x.font = `20px ${ff}`;
      x.fillStyle = "#8b919a";
      x.fillText("원자료 및 표시 위치 확인 필요", 100, 1880);
      x.textAlign = "right";
      x.fillText("밸류맵감정평가법인", 1300, 1880);
      saveFile(out.toDataURL(), "지적및건물개황도_보고서.png");
    }
    s.view = old;
    render();
  };

  const kakaoUrl = found ? "https://map.kakao.com/?q=" + encodeURIComponent(found.address) : "";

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
          {/* 주소 */}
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
            {found && (
              <div className="found">
                <strong>{found.address}</strong>
                {found.road && <span>{found.road}</span>}
                <a href={kakaoUrl} target="_blank" rel="noreferrer">
                  카카오맵에서 보기 ↗
                </a>
              </div>
            )}
            <div className="status-row">
              {found?.demo && <span className="demo">데모 데이터</span>}
              <p className={`status ${status.error ? "error" : ""}`} role="status" aria-live="polite">
                {status.text}
              </p>
            </div>
            <div className="file-btns">
              <label className="btn-file">
                지적도 이미지 불러오기
                <input type="file" accept="image/*" hidden onChange={(e) => loadFile(e, "cad")} />
              </label>
              <label className="btn-file">
                위성사진 불러오기
                <input type="file" accept="image/*" hidden onChange={(e) => loadFile(e, "sat")} />
              </label>
            </div>
          </section>

          {/* 자동 추출 */}
          <section className="side-sec">
            <h3>도로 영역 추출</h3>
            <p className="sub">공부상 도로 또는 위성사진 색상 기반 추출</p>
            <div className="row2">
              <button className="btn" onClick={officialRoad}>
                공부상 도로 표시
              </button>
              <button className={`btn ${pickRoad ? "on" : ""}`} onClick={seedRoad}>
                위성사진 지점 선택
              </button>
            </div>
            <label className="check">
              <input type="checkbox" checked={aligned} onChange={(e) => setAligned(e.target.checked)} />
              지적도와 위성사진의 범위·방향 일치 확인
            </label>
            <label className="field">
              <span>
                색상 허용 범위 <b>{tol}</b>
              </span>
              <input type="range" min={8} max={65} value={tol} onChange={(e) => setTol(+e.target.value)} />
            </label>
            <p className={`hint ${roadMsg.error ? "error" : ""}`}>{roadMsg.text}</p>
          </section>

          <section className="side-sec">
            <h3>
              건물 외곽 추출 <span className="ai-tag">Claude</span>
            </h3>
            <p className="sub">위성사진에서 본건 필지 안 건물 지붕선을 찾아 [건물] 도형으로 추가합니다.</p>
            <button className="btn block" onClick={aiExtract} disabled={aiBusy}>
              {aiBusy ? "추출 중…" : "AI 건물 추출"}
            </button>
            {aiMsg.text && <p className={`hint ${aiMsg.error ? "error" : ""}`}>{aiMsg.text}</p>}
          </section>

          {/* 도면 편집 */}
          <section className="side-sec">
            <h3>도면 편집</h3>
            <div className="tools" role="group" aria-label="그리기 대상">
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                <button key={k} className={kind === k ? "on" : ""} onClick={() => pickTool(k)}>
                  <i style={{ background: COLORS[k] }} />
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
            <label className="field">
              <span>도형 · 색 · 선 굵기</span>
              <div className="row3">
                <select value={shape} onChange={(e) => setShape(e.target.value as Shape)}>
                  <option value="poly">다각형</option>
                  <option value="rect">사각형</option>
                  <option value="line">선</option>
                </select>
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
                <select value={width} onChange={(e) => setWidth(+e.target.value)}>
                  {[2, 4, 6, 8].map((v) => (
                    <option key={v} value={v}>
                      {v}px
                    </option>
                  ))}
                </select>
              </div>
            </label>
            <label className="field">
              <span>
                투명도 <b>{opacity}%</b>
              </span>
              <input type="range" min={10} max={100} value={opacity} onChange={(e) => setOpacity(+e.target.value)} />
            </label>
            <label className="field">
              <span>텍스트 내용 / 크기</span>
              <div className="row-text">
                <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="예: 건물(가)" />
                <select value={font} onChange={(e) => setFont(+e.target.value)}>
                  {[16, 22, 28, 36].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </label>
            <div className="row2">
              <button className="btn" onClick={finish}>
                도형 완료
              </button>
              <button className="btn" onClick={undo}>
                실행 취소
              </button>
            </div>
            <p className="hint">
              다각형은 꼭짓점을 순서대로 클릭한 후 완료(Enter). 사각형과 선은 시작점·끝점을 클릭합니다. 텍스트는 위치를 클릭합니다.
            </p>
          </section>

          <section className="side-sec">
            <h3>도면 설명</h3>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="토지 및 건물 면적, 구조 등 입력" />
          </section>

          <section className="side-sec">
            <h3>
              편집 객체 <small>{items.length}</small>
            </h3>
            {items.length > 0 ? (
              <ol className="objects">
                {items.map((o, i) => (
                  <li key={i}>
                    <i style={{ background: o.color }} />
                    <span>
                      {KIND_LABEL[o.kind]}
                      {o.kind === "text" ? ` ${o.text}` : ""}
                      {o.source && <small>{o.source}</small>}
                    </span>
                    <button
                      onClick={() => {
                        s!.items.splice(i, 1);
                        render();
                      }}
                      aria-label="삭제"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="hint">표시된 객체가 없습니다.</p>
            )}
            <div className="row2">
              <button className="btn" onClick={clearAll}>
                전체 삭제
              </button>
              <button className="btn" onClick={save}>
                작업 저장
              </button>
            </div>
            <label className="btn-file">
              저장 작업 불러오기
              <input type="file" accept=".json" hidden onChange={restore} />
            </label>
          </section>
        </aside>

        <main className="workspace">
          <section className="card sheet">
            <div className="sheet-head">
              <div className="map-seg" role="group" aria-label="배경">
                {VIEWS.map(([k, t]) => (
                  <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>
                    {t}
                  </button>
                ))}
              </div>
              <span className="sheet-addr">{found?.address || ""}</span>
              <button className="btn-pdf" onClick={() => download(false)}>
                도면 PNG
              </button>
              <button className="btn-primary" onClick={() => download(true)}>
                개황도 다운로드
              </button>
            </div>
            <div className={`stage ${pickRoad ? "picking" : ""}`}>
              <canvas ref={canvas} width={W} height={H} onClick={onCanvasClick} onMouseMove={onCanvasMove} />
            </div>
            <div className="legend">
              <span>
                <i className="sw" style={{ border: "2px solid #ed2224" }} />
                본건
              </span>
              <span>
                <i className="sw" style={{ border: "2px solid #1362fb" }} />
                건물
              </span>
              <span>
                <i className="sw" style={{ background: "#ffff0080" }} />
                도로
              </span>
              <small>실제 경계 및 도로는 원자료 확인 필요</small>
            </div>
          </section>
          <p className="sources">
            출처: 연속지적도·위성영상 브이월드(국토교통부) · 주소 검색 카카오 로컬 · 건물 외곽 추출 Claude(Anthropic)
          </p>
        </main>
      </div>
    </div>
  );
}

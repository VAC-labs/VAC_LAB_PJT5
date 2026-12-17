/** 브이월드 연속지적도(LP_PA_CBND_BUBUN) 조회 — 좌표는 EPSG:4326 */
export interface Parcel {
  pnu: string;
  jibun: string;
  rings: [number, number][][];
}

const DATA = "https://api.vworld.kr/req/data";

function key() {
  const k = process.env.VWORLD_KEY;
  if (!k) throw new Error("VWORLD_KEY 환경변수가 없습니다.");
  return k;
}

/** 브이월드 인증키에 등록한 서비스 URL(도메인) */
export const vworldDomain = () => process.env.VWORLD_DOMAIN || "";

async function getFeatures(geomFilter: string, size: number, page = 1) {
  const q = new URLSearchParams({
    service: "data",
    version: "2.0",
    request: "GetFeature",
    data: "LP_PA_CBND_BUBUN",
    key: key(),
    domain: vworldDomain(),
    geomFilter,
    geometry: "true",
    attribute: "true",
    columns: "pnu,jibun",
    format: "json",
    crs: "EPSG:4326",
    size: String(size),
    page: String(page),
  });
  const res = await fetch(`${DATA}?${q}`, { next: { revalidate: 86400 } });
  if (!res.ok) throw new Error(`브이월드 지적도 조회 실패 (${res.status})`);
  const json = await res.json();
  const r = json?.response;
  if (r?.status === "NOT_FOUND") return { parcels: [] as Parcel[], total: 0 };
  if (r?.status !== "OK") throw new Error(`브이월드 오류: ${r?.error?.text || r?.status || "응답 없음"} · 인증키·서비스 URL 확인 필요`);
  const features: any[] = r.result?.featureCollection?.features ?? [];
  const parcels: Parcel[] = features.map((f) => {
    const g = f.geometry;
    const polys: number[][][][] = g?.type === "MultiPolygon" ? g.coordinates : g?.type === "Polygon" ? [g.coordinates] : [];
    return {
      pnu: String(f.properties?.pnu ?? ""),
      jibun: String(f.properties?.jibun ?? ""),
      rings: polys.flat().map((ring) => ring.map(([x, y]) => [x, y] as [number, number])),
    };
  });
  return { parcels, total: Number(r.record?.total ?? parcels.length) };
}

/** 좌표가 속한 필지 */
export async function parcelAt(lon: number, lat: number) {
  const { parcels } = await getFeatures(`POINT(${lon} ${lat})`, 1);
  return parcels[0] ?? null;
}

/** 범위(BOX) 안의 모든 필지 — 최대 3,000개 */
export async function parcelsIn(minX: number, minY: number, maxX: number, maxY: number) {
  const box = `BOX(${minX},${minY},${maxX},${maxY})`;
  const first = await getFeatures(box, 1000, 1);
  const out = [...first.parcels];
  const pages = Math.min(3, Math.ceil(first.total / 1000));
  for (let p = 2; p <= pages; p++) out.push(...(await getFeatures(box, 1000, p)).parcels);
  return out;
}

/** 위성영상 타일 (Web Mercator, WMTS) */
export async function satelliteTile(z: number, x: number, y: number) {
  const domain = vworldDomain();
  const res = await fetch(`https://api.vworld.kr/req/wmts/1.0.0/${key()}/Satellite/${z}/${y}/${x}.jpeg`, {
    headers: domain ? { Referer: `https://${domain}/` } : {},
    next: { revalidate: 2592000 },
  });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.startsWith("image/")) throw new Error(`위성영상 타일 실패 (${res.status})`);
  return { body: await res.arrayBuffer(), type };
}

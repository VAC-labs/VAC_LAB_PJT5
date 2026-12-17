const KAKAO = "https://dapi.kakao.com/v2/local";

export interface Geo {
  /** 화면 표시용 주소 (지번 주소) */
  address: string;
  roadAddress: string;
  /** 읍/면/동(리) + 지번 (예: 방배동 908-28) */
  short: string;
  x: number;
  y: number;
}

/** 도로명/지번 주소 → 좌표 (카카오 로컬 REST) */
export async function geocode(query: string): Promise<Geo> {
  const key = process.env.KAKAO_REST_KEY;
  if (!key) throw new Error("KAKAO_REST_KEY 환경변수가 없습니다.");
  const res = await fetch(`${KAKAO}/search/address.json?analyze_type=similar&query=${encodeURIComponent(query)}`, {
    headers: { Authorization: `KakaoAK ${key}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`카카오 주소검색 실패 (${res.status})`);
  const json = await res.json();
  const doc = json.documents?.[0];
  if (!doc) throw new Error(`주소를 찾을 수 없습니다: ${query}`);
  const a = doc.address;
  const full: string = a?.address_name || doc.address_name;
  const jibun = a ? `${a.mountain_yn === "Y" ? "산" : ""}${a.main_address_no}${a.sub_address_no && a.sub_address_no !== "0" ? "-" + a.sub_address_no : ""}` : "";
  return {
    address: full,
    short: a?.region_3depth_name && jibun ? `${a.region_3depth_name} ${jibun}` : shortAddress(full),
    roadAddress: doc.road_address?.address_name || "",
    x: Number(doc.x),
    y: Number(doc.y),
  };
}

/** "서울 서초구 방배동 908-28" → "방배동 908-28" (읍·면·동부터 끝까지) */
export function shortAddress(full: string) {
  const t = full.trim().split(/\s+/);
  const i = t.findIndex((w) => /(읍|면|동|가|리)$/.test(w) && !/(시|군|구)$/.test(w));
  return (i >= 0 ? t.slice(i) : t.slice(-2)).join(" ");
}

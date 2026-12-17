const KAKAO = "https://dapi.kakao.com/v2/local";

export interface Geo {
  /** 화면 표시용 주소 (지번 주소) */
  address: string;
  roadAddress: string;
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
  return {
    address: doc.address?.address_name || doc.address_name,
    roadAddress: doc.road_address?.address_name || "",
    x: Number(doc.x),
    y: Number(doc.y),
  };
}

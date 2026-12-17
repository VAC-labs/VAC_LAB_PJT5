/** 건축물대장(국토교통부 건축HUB) 층별개요 — PNU(19자리)로 조회 */
const HUB = "https://apis.data.go.kr/1613000/BldRgstHubService";

export interface Floor {
  /** 동 이름 (없으면 "") */
  dong: string;
  /** 지상 / 지하 */
  gb: string;
  no: number;
  purpose: string;
  area: number;
  /** 자동 기입 문구: 지상 1층 근린생활시설(공부면적: 150㎡) */
  text: string;
}

/** PNU → 조회 조건 (11번째 자리 1=일반, 2=산 → platGbCd 0/1) */
function byPnu(pnu: string) {
  if (!/^\d{19}$/.test(pnu)) throw new Error("필지 고유번호(PNU)가 올바르지 않습니다.");
  return {
    sigunguCd: pnu.slice(0, 5),
    bjdongCd: pnu.slice(5, 10),
    platGbCd: pnu[10] === "2" ? "1" : "0",
    bun: pnu.slice(11, 15),
    ji: pnu.slice(15, 19),
  };
}

async function call(op: string, pnu: string, pageNo: number) {
  const key = process.env.DATA_GO_KR_KEY;
  if (!key) throw new Error("DATA_GO_KR_KEY 환경변수가 없습니다.");
  const q = new URLSearchParams({ serviceKey: key, ...byPnu(pnu), _type: "json", numOfRows: "100", pageNo: String(pageNo) });
  let res: Response | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(`${HUB}/${op}?${q}`, { next: { revalidate: 86400 } });
    if (res.status !== 429) break;
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }
  if (!res || !res.ok) throw new Error(`건축물대장 조회 실패 (${res?.status})`);
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`건축물대장 응답 오류: ${text.slice(0, 120)}`);
  }
  const body = json?.response?.body;
  const items = body?.items?.item;
  const list: any[] = !items ? [] : Array.isArray(items) ? items : [items];
  return { list, total: Number(body?.totalCount || list.length) };
}

export const floorText = (gb: string, no: number, purpose: string, area: number) =>
  `${gb} ${no}층 ${purpose}(공부면적: ${area.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}㎡)`;

export async function floors(pnu: string): Promise<Floor[]> {
  const first = await call("getBrFlrOulnInfo", pnu, 1);
  const rows = [...first.list];
  const pages = Math.min(Math.ceil(first.total / 100), 20);
  for (let p = 2; p <= pages; p++) rows.push(...(await call("getBrFlrOulnInfo", pnu, p)).list);
  const out = rows.map((r) => {
    const gb = String(r.flrGbCdNm || "").trim() || "지상";
    const no = Number(r.flrNo) || 0;
    const purpose = String(r.mainPurpsCdNm || r.etcPurps || "").trim() || "용도 미상";
    const area = Number(r.area) || 0;
    return { dong: String(r.dongNm || "").trim(), gb, no, purpose, area, text: floorText(gb, no, purpose, area) };
  });
  // 동 → 지상(낮은 층부터) → 지하 순
  const rank = (f: Floor) => (f.gb === "지하" ? 1000 + f.no : f.no);
  return out.sort((a, b) => a.dong.localeCompare(b.dong, "ko", { numeric: true }) || rank(a) - rank(b));
}

/** 키가 없을 때 화면 확인용 예시 */
export function mockFloors(): Floor[] {
  const rows: [string, number, string, number][] = [
    ["지하", 1, "주차장", 182.4],
    ["지상", 1, "제1종근린생활시설", 150],
    ["지상", 2, "제2종근린생활시설", 148.2],
    ["지상", 3, "단독주택", 120.55],
  ];
  const list = rows.map(([gb, no, purpose, area]) => ({ dong: "", gb, no, purpose, area, text: floorText(gb, no, purpose, area) }));
  return list.sort((a, b) => (a.gb === "지하" ? 1000 + a.no : a.no) - (b.gb === "지하" ? 1000 + b.no : b.no));
}

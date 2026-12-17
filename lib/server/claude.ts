import type { AiBuildings, Pt } from "@/lib/types";
import { H, W } from "@/lib/geo";

const BASE = "https://api.anthropic.com/v1";

/** 환경변수에 섞여 들어간 공백·따옴표·"Bearer " 제거 */
const apiKey = () => (process.env.ANTHROPIC_API_KEY || "").trim().replace(/^["']|["']$/g, "").replace(/^Bearer\s+/i, "").trim();
export const hasKey = () => !!apiKey();

export class ApiError extends Error {
  constructor(message: string, public status = 500) {
    super(message);
  }
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["buildings", "note"],
  properties: {
    buildings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "points"],
        properties: {
          label: { type: "string", description: "건물 구분 (예: 건물(가), 건물(나))" },
          points: {
            type: "array",
            description: "지붕 외곽 꼭짓점, 시계방향, 이미지 픽셀 좌표",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["x", "y"],
              properties: { x: { type: "number" }, y: { type: "number" } },
            },
          },
        },
      },
    },
    note: { type: "string", description: "판독 시 유의사항 한두 문장 (가림·그림자·불명확 등)" },
  },
} as const;

const SYSTEM = `당신은 감정평가 실무용 "지적 및 건물개황도"를 그리는 보조자입니다.
위성사진에서 빨간 선으로 표시된 본건 필지 안(또는 경계에 걸친) 건물의 지붕 외곽선을 찾아 다각형으로 돌려줍니다.

규칙
- 좌표는 첨부 이미지(${W}×${H}px)의 픽셀 좌표입니다. 왼쪽 위가 (0,0).
- 건물마다 다각형 하나. 직사각형 건물은 꼭짓점 4개, ㄱ자·ㄷ자 등은 실제 모서리 수만큼(최대 12개).
- 본건 필지와 겹치지 않는 주변 건물, 차량·수목·그림자·주차장·도로는 제외합니다.
- 건물이 없으면 buildings를 빈 배열로 둡니다.
- label은 큰 건물부터 "건물(가)", "건물(나)" … 순서로 붙입니다.
- note에는 판독이 어려웠던 점을 한국어로 짧게 씁니다.`;

interface MessageResponse {
  stop_reason?: string;
  content?: { type: string; text?: string }[];
}

async function call(body: unknown): Promise<MessageResponse> {
  const res = await fetch(`${BASE}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 텍스트 응답 */
  }
  if (!res.ok) {
    const msg = json?.error?.message || text.slice(0, 300);
    console.error("Anthropic", res.status, msg);
    if (res.status === 401) throw new ApiError(`Claude API 키가 올바르지 않습니다. Vercel 환경변수 ANTHROPIC_API_KEY 값을 확인한 뒤 재배포하세요.`);
    if (res.status === 429) throw new ApiError("Claude API 사용 한도를 초과했습니다. 잠시 후 다시 시도하세요.", 429);
    if (res.status === 529) throw new ApiError("Claude API가 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.", 503);
    throw new ApiError(`Claude API 요청 실패: ${msg}`, 502);
  }
  return json as MessageResponse;
}

function parse(text: string) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  return JSON.parse(body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1));
}

/** 위성사진(본건 경계 표시)에서 건물 외곽선 추출 */
export async function extractBuildings(jpegBase64: string, address: string): Promise<AiBuildings> {
  const model = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
  const content = [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
    { type: "text", text: `본건 주소: ${address || "미상"}\n빨간 선 안의 건물 지붕 외곽선을 추출해 주세요.` },
  ];
  const request = (structured: boolean) =>
    call({
      model,
      max_tokens: 4000,
      system: structured ? SYSTEM : `${SYSTEM}\n\n아래 JSON Schema에 맞는 JSON 하나만 출력합니다.\n${JSON.stringify(SCHEMA)}`,
      messages: [{ role: "user", content }],
      ...(structured ? { output_config: { format: { type: "json_schema", schema: SCHEMA } } } : {}),
    });

  let res: MessageResponse;
  try {
    res = await request(true);
  } catch (e) {
    // 구조화 출력이 거절되면 일반 응답으로 한 번 더
    if (!(e instanceof ApiError) || e.status !== 502 || !/output_config|schema|format/i.test(e.message)) throw e;
    res = await request(false);
  }
  if (res.stop_reason === "refusal") throw new ApiError("모델이 요청을 처리하지 않았습니다.", 502);
  const text = (res.content || []).filter((c) => c.type === "text").map((c) => c.text || "").join("");
  let data: { buildings?: { label?: string; points?: { x: number; y: number }[] }[]; note?: string };
  try {
    data = parse(text);
  } catch {
    throw new ApiError("추출 결과를 해석하지 못했습니다. 다시 시도해 주세요.", 502);
  }
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Number(v) || 0));
  return {
    buildings: (data.buildings || [])
      .map((b, i) => ({
        label: b.label || `건물(${"가나다라마바사아자차카타파하"[i] ?? i + 1})`,
        points: (b.points || []).map((p) => [clamp(p.x, W), clamp(p.y, H)] as Pt),
      }))
      .filter((b) => b.points.length >= 3),
    note: data.note || "",
  };
}

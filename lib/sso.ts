/**
 * VAC lab 공통 로그인 연결 (각 사이트에 같은 파일)
 * - 로그인은 별도 사이트(VAC_LAB_LOGIN)에서. 이 사이트는 입장권만 확인합니다.
 * - 로그인 사이트 주소: 환경변수 LOGIN_URL → 없으면 공통 메뉴(menu.json)의 "login"
 * - 입장권 확인용 공개키는 로그인 사이트 /api/public-key 에서 받아 1시간 보관
 */
export const COOKIE = "vac_sso";
const MENU_URL = "https://vac-lab-pjt-1.vercel.app/menu.json";

let loginCache: { url: string; at: number } | null = null;
let keyCache: { jwk: JsonWebKey; at: number } | null = null;
const HOUR = 60 * 60 * 1000;

export async function loginUrl(): Promise<string> {
  if (process.env.LOGIN_URL) return process.env.LOGIN_URL.replace(/\/$/, "");
  if (loginCache && Date.now() - loginCache.at < 5 * 60 * 1000) return loginCache.url;
  try {
    const menu = await (await fetch(MENU_URL, { cache: "no-store" })).json();
    loginCache = { url: String(menu.login || "").replace(/\/$/, ""), at: Date.now() };
  } catch {
    if (!loginCache) throw new Error("공통 메뉴를 불러오지 못했습니다.");
  }
  return loginCache!.url;
}

async function publicKey(): Promise<JsonWebKey> {
  if (keyCache && Date.now() - keyCache.at < HOUR) return keyCache.jwk;
  const base = await loginUrl();
  const jwk = await (await fetch(`${base}/api/public-key`, { cache: "no-store" })).json();
  if (!jwk?.x) throw new Error("로그인 사이트 공개키를 불러오지 못했습니다.");
  keyCache = { jwk, at: Date.now() };
  return jwk;
}

const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export interface TokenPayload {
  iat: number;
  exp: number;
  rem: 0 | 1;
}

/** 입장권 확인: 로그인 사이트가 서명했고 만료 전이면 내용 반환 */
export async function verifyToken(token: string | undefined): Promise<TokenPayload | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const key = await crypto.subtle.importKey("jwk", await publicKey(), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64url(sig), new TextEncoder().encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as TokenPayload;
    return payload.exp > Date.now() / 1000 ? payload : null;
  } catch {
    return null;
  }
}

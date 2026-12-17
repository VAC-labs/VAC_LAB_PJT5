import { NextResponse } from "next/server";
import { COOKIE, verifyToken } from "@/lib/sso";

export const dynamic = "force-dynamic";

/** 로그인 사이트가 보낸 입장권을 확인하고 이 사이트 쿠키로 저장한 뒤 원래 페이지로 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const next = url.searchParams.get("next") ?? "/";
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const payload = await verifyToken(token);
  if (!payload) return new NextResponse("입장권이 올바르지 않거나 만료되었습니다.", { status: 401 });
  const res = NextResponse.redirect(new URL(safeNext, url.origin));
  res.cookies.set(COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    ...(payload.rem ? { maxAge: Math.max(0, payload.exp - Math.floor(Date.now() / 1000)) } : {}),
  });
  return res;
}

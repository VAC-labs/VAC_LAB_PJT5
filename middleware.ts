import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, loginUrl, verifyToken } from "@/lib/sso";

// 로그인 없이 열리는 경로: 입장권 받는 주소·공통 메뉴·로고/아이콘
const PUBLIC = ["/api/auth/callback", "/menu.json", "/logo.png", "/icon.png", "/favicon.ico"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();
  if (await verifyToken(req.cookies.get(COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }
  let base = "";
  try {
    base = await loginUrl();
  } catch {}
  if (!base) return new NextResponse("로그인 사이트 주소가 설정되지 않았습니다.", { status: 503 });
  const target = new URL(base);
  target.searchParams.set("return", req.nextUrl.href);
  return NextResponse.redirect(target);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};

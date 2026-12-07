import { NextResponse, type NextRequest } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Password-protects every page and API route with HTTP Basic Auth.
 *
 * Set APP_PASSWORD (and optionally APP_USER, default "admin") in the environment.
 * Locally, leaving APP_PASSWORD unset keeps the app open for development.
 * On Vercel, a missing APP_PASSWORD blocks every request instead of exposing the app.
 */

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Constant-time comparison (hashing first makes the lengths equal). */
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function credentials(header: string | null): [string, string] | null {
  if (!header?.startsWith("Basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const i = decoded.indexOf(":");
    return i < 0 ? null : [decoded.slice(0, i), decoded.slice(i + 1)];
  } catch {
    return null;
  }
}

export function proxy(request: NextRequest) {
  // Scheduled jobs authenticate with CRON_SECRET inside the route (Vercel Cron cannot send the app password).
  if (request.nextUrl.pathname.startsWith("/api/cron/")) return NextResponse.next();

  const password = process.env.APP_PASSWORD;
  if (!password) {
    if (process.env.VERCEL) {
      return new NextResponse("APP_PASSWORD is not set. Add it in Vercel → Settings → Environment Variables, then redeploy.", { status: 503 });
    }
    return NextResponse.next();
  }

  const user = process.env.APP_USER || "admin";
  const given = credentials(request.headers.get("authorization"));
  // Evaluate both comparisons so timing doesn't reveal which one failed.
  if (given) {
    const userOk = same(given[0], user);
    const passOk = same(given[1], password);
    if (userOk && passOk) return NextResponse.next();
  }

  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="swing", charset="UTF-8"' },
  });
}

export const config = {
  // Everything except Next's build assets (CSS/JS chunks, optimized images) and the favicon.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

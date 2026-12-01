import { ForbiddenException } from '@nestjs/common';
import { ALLOWED_ORIGINS } from '../common/cors-origins';

// The three frontends sharing this backend (umu-mobile-webapp,
// umu-website-new, umu-website-integration). Each gets its own refresh
// endpoint/cookie path so logging into one can never silently authenticate
// another, even on localhost where all three sit on the same host and
// cookies (unlike localStorage) don't partition by port.
export const UMU_APPS = ['mobile', 'website-new', 'integration'] as const;
export type UmuApp = (typeof UMU_APPS)[number];

export function isUmuApp(value: string | undefined): value is UmuApp {
  return !!value && (UMU_APPS as readonly string[]).includes(value);
}

export const REFRESH_COOKIE_NAME = 'umu_refresh';

// Browsers key a cookie by (name, domain, PATH) - same cookie name, three
// distinct paths, is three genuinely separate cookies. A request to
// /auth/refresh/mobile never carries the /auth/refresh/website-new cookie.
export function refreshCookiePath(app: UmuApp): string {
  return `/auth/refresh/${app}`;
}

export function refreshCookieOptions(app: UmuApp) {
  // Secure by default everywhere, not just when NODE_ENV === 'production'
  // exactly - this app has more than one production-flagged environment
  // (see env.validation.ts's warnIfHmlrLooksLikeTestStub comment for the
  // same point made elsewhere), so an exact string match risked shipping
  // this 30-day cookie without Secure on a host that isn't literally
  // NODE_ENV=production but is still live over HTTPS. Opt OUT explicitly
  // (COOKIE_SECURE=false) for local HTTP dev instead (security review,
  // 13 Oct 2026).
  const secure = process.env.COOKIE_SECURE !== 'false';
  return {
    httpOnly: true,
    secure,
    // 'none' (not 'lax') in every deployed environment: the frontend and
    // backend sit on different top-level domains (e.g. vercel.app vs
    // railway.app), making every request cross-site - a browser never
    // attaches a Lax cookie to a cross-site fetch/XHR, only to a
    // top-level navigation, so the silent refresh call could never
    // actually carry this cookie. SameSite=None requires Secure, or the
    // browser silently drops the cookie altogether (found 2026-12-01:
    // local HTTP dev sets secure=false above via COOKIE_SECURE=false, but
    // this stayed hardcoded to 'none', so the cookie was never actually
    // stored - every local refresh silently failed with "Refresh token
    // required", only visible once you try). Falls back to 'lax' exactly
    // when secure is false, which is also correct there: that only
    // happens on local HTTP dev, where frontend and backend both run on
    // localhost and are same-site anyway.
    sameSite: secure ? ('none' as const) : ('lax' as const),
    path: refreshCookiePath(app),
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days, matching REFRESH_TOKEN_TTL_DAYS
  };
}

// CSRF defence for the cookie-authenticated routes (refresh/logout): the
// browser attaches the httpOnly cookie automatically on any request to
// this origin, including one forged by a malicious page, so Origin must be
// checked explicitly - CORS alone only blocks the ATTACKER PAGE from
// reading the response, not from sending the request in the first place.
export function assertTrustedOrigin(origin: string | undefined): void {
  if (!origin || !ALLOWED_ORIGINS().includes(origin)) {
    throw new ForbiddenException('Untrusted origin');
  }
}

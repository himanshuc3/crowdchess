import { Body, Controller, Get, HttpCode, NotFoundException, Post, Query, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { parseCookie } from '../auth/auth.service.js'
import { AuditService } from '../security/audit.service.js'
import { NoRateLimit, RateLimit } from '../security/rate-limit.js'
import { GATE_COOKIE, GATE_TTL_SECONDS, GateService, safeNext } from './gate.service.js'

/** The gate page may style itself inline and post to itself; nothing else. */
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

/**
 * The shared password in front of the site. Caddy asks `GET /api/gate/check` about every request
 * (`forward_auth`); without a valid gate cookie a page request is sent to `/gate`, where the visitor
 * enters the username and password once.
 */
@Controller()
export class GateController {
  constructor(
    private readonly gate: GateService,
    private readonly audit: AuditService,
  ) {}

  @Get('gate')
  page(@Query('next') next: string | undefined, @Res() res: Response) {
    if (!this.gate.enabled) throw new NotFoundException()
    this.sendPage(res, 200, safeNext(next), null)
  }

  @Post('gate')
  @RateLimit('auth')
  @HttpCode(303)
  enter(@Body() body: Record<string, unknown> | undefined, @Req() req: Request, @Res() res: Response) {
    if (!this.gate.enabled) throw new NotFoundException()
    const next = safeNext(body?.next)
    const user = typeof body?.username === 'string' ? body.username.slice(0, 200) : ''
    const password = typeof body?.password === 'string' ? body.password.slice(0, 500) : ''
    if (!this.gate.checkCredentials(user, password)) {
      this.audit.record('gate.failed', { ip: req.ip ?? 'unknown' })
      return this.sendPage(res, 401, next, 'That username and password do not match. Try again.')
    }
    res.cookie(GATE_COOKIE, this.gate.issue(), {
      httpOnly: true,
      sameSite: 'lax', // sent when Google or Lichess send the browser back here
      secure: this.secure,
      path: '/',
      maxAge: GATE_TTL_SECONDS * 1000,
    })
    this.audit.record('gate.passed', { ip: req.ip ?? 'unknown' })
    res.redirect(303, next)
  }

  /**
   * Asked by Caddy for every request except `/gate` and `/ws`. 200 lets the request through.
   * Otherwise a page is sent to the gate, and API calls get a 401 (a redirect would only confuse them).
   */
  @Get('api/gate/check')
  @NoRateLimit()
  check(@Req() req: Request, @Res() res: Response) {
    if (!this.gate.enabled) {
      // Caddy is asking, so a gate is expected: refuse rather than let everyone in.
      res.status(503).json({ statusCode: 503, message: 'The site password is not configured (GATE_PASSWORD)' })
      return
    }
    const cookie = req.cookies?.[GATE_COOKIE] ?? parseCookie(req.headers.cookie, GATE_COOKIE)
    if (this.gate.verify(cookie)) {
      res.status(200).end()
      return
    }
    const uri = String(req.headers['x-forwarded-uri'] ?? '/')
    const method = String(req.headers['x-forwarded-method'] ?? 'GET').toUpperCase()
    if (uri.startsWith('/api/') || method !== 'GET') {
      res.status(401).json({ statusCode: 401, message: 'Enter the site password first: reload the page.' })
      return
    }
    res.redirect(302, `/gate?next=${encodeURIComponent(safeNext(uri))}`)
  }

  private get secure(): boolean {
    return this.gate.secureCookie
  }

  private sendPage(res: Response, status: number, next: string, error: string | null) {
    res.status(status).setHeader('Content-Security-Policy', PAGE_CSP).type('html').send(gatePage(next, error))
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** A small page in the app's colours. It is the only thing a visitor sees before entering the password. */
function gatePage(next: string, error: string | null): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>CrowdChess</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0e0f12; color: #ecedef;
         font: 500 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
  main { width: 100%; max-width: 380px; padding: 28px; background: #15171c; border: 2px solid #e9eaee; border-radius: 8px; box-shadow: 4px 4px 0 #e9eaee; }
  h1 { margin: 0 0 4px; font-size: 26px; }
  p { margin: 0 0 20px; color: #9fa4b0; }
  label { display: block; margin: 14px 0 6px; font-weight: 600; }
  input { width: 100%; padding: 10px 12px; font: inherit; color: #ecedef; background: #0e0f12; border: 2px solid #e9eaee; border-radius: 8px; }
  input:focus-visible, button:focus-visible { outline: 2px solid #62cfe8; outline-offset: 2px; }
  button { margin-top: 22px; width: 100%; padding: 12px; font: inherit; font-weight: 700; color: #1b1406; background: #f0b94a;
           border: 2px solid #e9eaee; border-radius: 8px; box-shadow: 4px 4px 0 #e9eaee; cursor: pointer; }
  button:hover { transform: translate(4px, 4px); box-shadow: none; }
  .error { margin: 0 0 8px; padding: 10px 12px; color: #1b1406; background: #ff7b72; border-radius: 8px; }
</style>
</head>
<body>
<main>
  <h1>CrowdChess</h1>
  <p>This preview is private. Enter the username and password you were given.</p>
  ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
  <form method="post" action="/gate">
    <input type="hidden" name="next" value="${escapeHtml(next)}">
    <label for="username">Username</label>
    <input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit">Enter</button>
  </form>
</main>
</body>
</html>`
}

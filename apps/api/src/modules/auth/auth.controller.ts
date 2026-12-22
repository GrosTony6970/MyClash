import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AUTH_ACTION_THROTTLE,
  SIGNUP_ACTION_THROTTLE,
  VENUE_AUTH_THROTTLE,
} from '../../common/throttling/throttle-profiles';
import { ThrottleByEmail, ThrottleMailByEmail } from '../../common/throttling/throttle-by-email';
import { requestAcceptanceContext } from '../../common/legal/acceptance-context';
import { acceptedVersionsOf } from '../../common/legal/accepted-legal.schema';
import { AuthService } from './auth.service';
import { MeResponseDto } from './dto/me-response.dto';
import { OAuthSessionDto } from './dto/oauth-session.dto';
import { PasswordLoginDto } from './dto/password-login.dto';
import {
  PublicChoosePasswordDto,
  PublicLoginDto,
  PublicPasswordResetConfirmDto,
  PublicPasswordResetDto,
  PublicSignupDto,
} from './dto/public-auth.dto';
import { Public } from '../../common/auth/public.decorator';
import { QueryValue, queryText, queryUuid } from '../../common/query-value';
import { RequestMagicLinkDto } from './dto/request-magic-link.dto';

// Every route here is part of the pre-session bootstrap — magic link, OAuth
// exchange, password login, public signup/reset, the OAuth callback, logout,
// and identity discovery. By definition the caller has no identity yet, so
// requiring one would deadlock login. They authenticate internally where it
// matters (e.g. oauth/session validates the code it is handed).
@Public()
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * POST /api/v1/auth/magic-link
   *
   * Request a magic link. Used by:
   * - Organizer login (admin app): type='login'
   * - Participant claim (public app): type='claim', personId required
   *
   * Rate limited: 60 per hour per IP (a venue's wifi, ruling 570), and 10 mails
   * per hour per email address, counted apart from the sign-in tries (a stranger
   * mailing Bob must not use them up). GoTrue only MINTS the link here, the mail
   * is sent by our own MailService, so the per-address limit is ours: without it
   * the venue number would let one network mail sixty links an hour to one mailbox.
   * A login link always answers the same generic message, to prevent email
   * enumeration. A claim link is refused (400/404) when the row does not carry
   * the typed email, or cannot be read. Whether the row is already CLAIMED is
   * deliberately not asked (operator ruling 53): nobody is signed in here, so
   * this door cannot be told which account is asking. The link goes to the
   * address the row carries, and the redemption decides.
   */
  @Post('magic-link')
  @HttpCode(HttpStatus.OK)
  @Throttle(VENUE_AUTH_THROTTLE)
  @ThrottleMailByEmail()
  @ApiOperation({ summary: 'Request a magic link (login or claim)' })
  @ApiResponse({
    status: 200,
    description: 'Magic link sent (or silently dropped if email unknown)',
  })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async requestMagicLink(@Body() dto: RequestMagicLinkDto): Promise<{ message: string }> {
    return this.authService.requestMagicLink(dto);
  }

  @Post('oauth/session')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept an OAuth session and set MyClash auth cookies' })
  @ApiResponse({ status: 200, description: 'OAuth session accepted' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Invalid OAuth session' })
  @ApiResponse({ status: 403, description: 'OAuth user is not authorized for this flow' })
  async acceptOAuthSession(
    @Body() dto: OAuthSessionDto,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.authService.acceptOAuthSession(dto, reply, requestAcceptanceContext(request));
  }

  /**
   * POST /api/v1/auth/password-login
   *
   * Rate limited: 60 per hour per IP (a venue's wifi, ruling 570), and 10 per
   * hour per email address shared with the other sign-in doors.
   */
  @Post('password-login')
  @HttpCode(HttpStatus.OK)
  @Throttle(VENUE_AUTH_THROTTLE)
  @ThrottleByEmail()
  @ApiOperation({ summary: 'Sign in with email and password for admin access' })
  @ApiResponse({ status: 200, description: 'Password session accepted' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({ status: 403, description: 'User is not authorized for admin access' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async passwordLogin(@Body() dto: PasswordLoginDto, @Res() reply: FastifyReply): Promise<void> {
    await this.authService.passwordLogin(dto, reply);
  }

  /**
   * POST /api/v1/auth/public-signup
   *
   * Create a Supabase auth.users row with an email and no password, and mail
   * its confirmation link (the server mails it: GoTrue's admin calls never do).
   * The link opens "choose your password" (`public-choose-password`).
   * Gated by the disable_public_signups feature flag.
   */
  @Post('public-signup')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle(VENUE_AUTH_THROTTLE)
  @ThrottleMailByEmail()
  @ApiOperation({ summary: 'Create a public email account' })
  @ApiResponse({ status: 202, description: 'Confirmation email queued' })
  @ApiResponse({ status: 503, description: 'Signups temporarily disabled' })
  async publicSignup(
    @Body() dto: PublicSignupDto,
    @Req() request: FastifyRequest,
  ): Promise<{ message: string }> {
    return this.authService.publicSignup(
      dto.email,
      acceptedVersionsOf(dto),
      requestAcceptanceContext(request),
      dto.next,
    );
  }

  /**
   * POST /api/v1/auth/public-login
   *
   * Email + password sign-in for the public app. Unlike `password-login`
   * this does NOT require admin/organizer access. Surfaces
   * `email_not_confirmed` as a 403 so the UI can route to the "check
   * your inbox" state.
   *
   * Rate limited: 60 per hour per IP (a venue's wifi, ruling 570), and 10 per
   * hour per email address shared with the other sign-in doors.
   */
  @Post('public-login')
  @HttpCode(HttpStatus.OK)
  @Throttle(VENUE_AUTH_THROTTLE)
  @ThrottleByEmail()
  @ApiOperation({ summary: 'Sign in to the public app with email + password' })
  @ApiResponse({ status: 200, description: 'Session accepted' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({ status: 403, description: 'email_not_confirmed' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async publicLogin(@Body() dto: PublicLoginDto, @Res() reply: FastifyReply): Promise<void> {
    await this.authService.publicLogin(dto.email, dto.password, reply);
  }

  /**
   * POST /api/v1/auth/public-password-reset
   *
   * Request a password reset email. Always 202 + generic message.
   */
  @Post('public-password-reset')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle(SIGNUP_ACTION_THROTTLE)
  @ApiOperation({ summary: 'Request a password reset email' })
  @ApiResponse({ status: 202, description: 'Reset link sent (or silently dropped)' })
  async publicPasswordReset(@Body() dto: PublicPasswordResetDto): Promise<{ message: string }> {
    return this.authService.publicPasswordReset(dto.email, dto.type);
  }

  /**
   * POST /api/v1/auth/public-password-reset-confirm
   *
   * Exchange the recovery token for a session and set the new password.
   */
  @Post('public-password-reset-confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle(AUTH_ACTION_THROTTLE)
  @ApiOperation({ summary: 'Confirm a password reset and sign in' })
  @ApiResponse({
    status: 200,
    description: 'Password updated; `signedIn` says a login was handed',
  })
  @ApiResponse({ status: 400, description: 'Weak password' })
  @ApiResponse({ status: 401, description: 'Invalid or expired token' })
  async publicPasswordResetConfirm(
    @Body() dto: PublicPasswordResetConfirmDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.authService.publicPasswordResetConfirm(dto.token, dto.password, reply);
  }

  /**
   * POST /api/v1/auth/public-choose-password
   *
   * The page a sign-up's mail opens: spend the code, write the chosen password,
   * sign in with it. Any mailed sign-in code opens it: for the mailbox holder it
   * is a reset door too.
   */
  @Post('public-choose-password')
  @HttpCode(HttpStatus.OK)
  @Throttle(VENUE_AUTH_THROTTLE)
  @ApiOperation({ summary: 'Confirm an address, choose its password and sign in' })
  @ApiResponse({
    status: 200,
    description:
      '`saved` (true, false or "unknown") and `signedIn`, or `code: link_unchecked` (open the link again)',
  })
  @ApiResponse({ status: 400, description: 'Weak password' })
  @ApiResponse({
    status: 401,
    description: '`code: link_expired`: the link was used or is too old',
  })
  async publicChoosePassword(
    @Body() dto: PublicChoosePasswordDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.authService.publicChoosePassword(dto.token_hash, dto.password, dto.next, reply);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Clear admin auth session cookies' })
  @ApiResponse({ status: 200, description: 'Session cookies cleared' })
  logout(@Res({ passthrough: true }) reply: FastifyReply): { ok: true } {
    return this.authService.logout(reply);
  }

  /**
   * GET /api/v1/auth/callback
   *
   * The mailed link lands here with its code (`mailedLink`, ruling 303).
   * Exchanges the code for a session, sets cookies, and redirects to the app.
   */
  @Get('callback')
  @ApiOperation({ summary: 'Magic link callback — exchanges token for session' })
  @ApiQuery({ name: 'token_hash', required: true })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'personId', required: false })
  @ApiQuery({ name: 'next', required: false })
  async callback(
    @Query('token_hash', QueryValue(queryText(512))) tokenHash: string,
    @Query('type', QueryValue(queryText(200))) type: string = 'login',
    @Query('personId', QueryValue(queryUuid)) personId: string | undefined,
    @Query('next', QueryValue(queryText(2048))) next: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.authService.handleCallback(tokenHash, type, personId, next, reply);
  }

  /**
   * GET /api/v1/auth/me
   *
   * Returns the current identity: claimed user, guest session, or anonymous.
   * Reads the Supabase access token from the Authorization header or cookie.
   *
   * NOT `/api/v1/me` — this controller is `@Controller('auth')`, and the
   * docstring said otherwise until 2026-08-20. The two are separate routes and
   * `public-routes.test.ts` requires both to answer `anonymous` with a 200.
   * They differ in one way: only `/api/v1/me` takes a `reply`, so only that one
   * performs the guest-cookie consolidation. Read `me.controller.ts` before
   * assuming a caller can be moved between them.
   */
  @Get('me')
  @ApiOperation({ summary: 'Get current identity' })
  @ApiResponse({ status: 200, type: MeResponseDto })
  async getMe(@Req() request: FastifyRequest): Promise<MeResponseDto> {
    return this.authService.getMe(request);
  }
}

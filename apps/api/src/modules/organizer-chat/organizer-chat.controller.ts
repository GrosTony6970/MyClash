import {
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildCorsOrigins } from '../../security/http-security';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { logReason } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { requireRequestUserId } from '../../common/auth/request-user';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import { SupabaseService } from '../supabase/supabase.service';
import {
  CreateConversationDto,
  RenameConversationDto,
  SendMessageDto,
} from './dto/organizer-chat.dto';
import { OrganizerChatService, type ChatStreamEvent } from './organizer-chat.service';
import { defaultLocale, isSupportedLocale, type Locale } from '@myclash/i18n';

/** A decision's note is said in `?locale=`, the screen's language; English when it names none. */
const noteLocale = (locale: string | undefined): Locale =>
  isSupportedLocale(locale) ? locale : defaultLocale;

@ApiTags('organizer-chat')
@ApiBearerAuth()
@Controller('events/:eventId/chat')
export class OrganizerChatController {
  private readonly logger = new Logger(OrganizerChatController.name);

  constructor(
    private readonly chat: OrganizerChatService,
    private readonly supabase: SupabaseService,
  ) {}

  @Post('conversations')
  @ApiOperation({ summary: 'Start an organizer chat conversation' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async createConversation(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreateConversationDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.createConversation(eventId, userId, dto);
  }

  @Get('conversations')
  @ApiOperation({ summary: 'List organizer chat conversations for the event' })
  async listConversations(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.listConversations(eventId, userId);
  }

  @Get('conversations/:conversationId')
  @ApiOperation({ summary: 'Get a conversation with its transcript' })
  async getConversation(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.getConversation(eventId, conversationId, userId);
  }

  @Patch('conversations/:conversationId')
  @ApiOperation({ summary: 'Rename a conversation' })
  async renameConversation(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: RenameConversationDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.renameConversation(eventId, conversationId, userId, dto.title);
  }

  @Delete('conversations/:conversationId')
  @ApiOperation({ summary: 'Delete a conversation and its messages' })
  async deleteConversation(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.deleteConversation(eventId, conversationId, userId);
  }

  @Post('conversations/:conversationId/messages')
  @ApiOperation({ summary: 'Send a message and run the assistant turn' })
  async sendMessage(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: SendMessageDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.sendMessage(eventId, conversationId, userId, dto.content, dto.locale);
  }

  @Post('conversations/:conversationId/messages/stream')
  @ApiOperation({ summary: 'Send a message and stream assistant progress (SSE)' })
  async sendMessageStream(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: SendMessageDto,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    // Auth BEFORE hijack, so a 401 flows through the normal exception path.
    const userId = await requireRequestUserId(req, this.supabase);

    const raw = reply.raw;
    raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    raw.setHeader('Cache-Control', 'no-cache, no-transform');
    raw.setHeader('Connection', 'keep-alive');
    raw.setHeader('X-Accel-Buffering', 'no'); // don't let a proxy buffer the stream
    const origin = req.headers.origin;
    if (origin && buildCorsOrigins(process.env['DOMAIN'] ?? 'myclash.localhost').includes(origin)) {
      // hijack() bypasses Fastify's CORS hook, so mirror the headers here.
      raw.setHeader('Access-Control-Allow-Origin', origin);
      raw.setHeader('Access-Control-Allow-Credentials', 'true');
      raw.setHeader('Vary', 'Origin');
    }
    reply.hijack();
    raw.flushHeaders?.();

    const send = (event: unknown) => {
      if (!raw.writableEnded) raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    // Keepalive so a long single turn doesn't trip a proxy idle timeout.
    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) raw.write(': ping\n\n');
    }, 15000);

    try {
      const conversation = await this.chat.sendMessage(
        eventId,
        conversationId,
        userId,
        dto.content,
        dto.locale,
        (e: ChatStreamEvent) => send(e),
      );
      send({ type: 'done', conversation });
    } catch (e) {
      // The headers are sent, so the exception filter cannot answer: the frame carries what it
      // would send (a >=500 scrubbed, never an error's own text: it can be the database's), and
      // a fault is reported as it would report it (ruling 1175). The page says it in its
      // reader's language through `failureMessage`.
      const { statusCode, code, message, details } = problemOf(e);
      if (isReportedFault({ statusCode, code })) {
        this.logger.error(`An organiser chat stream failed: ${logReason(e)}`);
        captureApiException(e, { statusCode, path: req.url, method: req.method });
      }
      send({
        type: 'error',
        status: statusCode,
        code,
        detail: message,
        ...(details === undefined ? {} : { details }),
      });
    } finally {
      clearInterval(heartbeat);
      if (!raw.writableEnded) raw.end();
    }
  }

  // Applies a draft through the form assistant's own `applyDraft`, so it is refused on a
  // completed Event as that route's Apply is (rulings 283, 283a, 888).
  @BlockOnCompletedEvent()
  @Post('conversations/:conversationId/proposals/:draftId/confirm')
  @ApiOperation({ summary: 'Confirm and apply a proposed action' })
  async confirmProposal(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Param('draftId', ParseUUIDPipe) draftId: string,
    @Req() req: FastifyRequest,
    @Query('locale') locale?: string,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.confirmProposal(eventId, conversationId, draftId, userId, noteLocale(locale));
  }

  @Post('conversations/:conversationId/proposals/:draftId/reject')
  @ApiOperation({ summary: 'Dismiss a proposed action' })
  async rejectProposal(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Param('draftId', ParseUUIDPipe) draftId: string,
    @Req() req: FastifyRequest,
    @Query('locale') locale?: string,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.chat.rejectProposal(eventId, conversationId, draftId, userId, noteLocale(locale));
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import { canReadMatch, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { AllowOnArchivedEvent } from '../../common/event-readonly/allow-on-archived.decorator';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { OrganizationsService } from '../organizations/organizations.service';
import { StaffService } from '../staff/staff.service';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateOrdersDto } from './dto/orders.dto';
import { OrdersService, type OrdersAnswer } from './orders.service';

/** A team Match's declared orders (0301), in the line-up doors' style. */
@ApiTags('orders')
@ApiBearerAuth()
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly supabase: SupabaseService,
    private readonly staff: StaffService,
    private readonly orgs: OrganizationsService,
  ) {}

  @Public()
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('matches/:id/orders')
  @ApiOperation({ summary: 'Read the declared orders of a team match' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async readMatchOrders(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ): Promise<OrdersAnswer> {
    // A hidden bout answers as one with no pair, as its line-ups answer none (Call 6).
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadMatch(deps, id, publicReader(req)))) return { orders: null };
    return this.orders.readOrders(id);
  }

  @Post('matches/:id/orders')
  @AllowOnArchivedEvent() // as a line-up (Call 7): a stored pair is answered
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Declare the orders of both teams of a match, or start without them' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async createMatchOrders(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateOrdersDto,
    @Req() req: FastifyRequest,
  ): Promise<OrdersAnswer> {
    const actor = await this.staff.authorizeMatchScoring(req, id, 'leave-to-handler');
    return this.orders.createOrders(id, dto, actor);
  }
}

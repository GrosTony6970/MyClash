import { ApiProperty } from '@nestjs/swagger';
import type { UpcomingAnswer, UpcomingItem } from '../me-events.service';

/**
 * The documented 200 body of `GET /me/upcoming`, so the generated client types it. The service
 * produces it (`UpcomingAnswer`); nothing validates it on the way out.
 */
export class UpcomingItemDto implements UpcomingItem {
  @ApiProperty({ enum: ['fight', 'referee'] }) kind!: 'fight' | 'referee';
  @ApiProperty() eventId!: string;
  @ApiProperty() eventSlug!: string;
  @ApiProperty() eventName!: string;
  @ApiProperty({ type: String, nullable: true }) eventTimezone!: string | null;
  @ApiProperty() scheduledAt!: string;
  @ApiProperty() matchId!: string;
  /** The bout's code (`LSW-P4-M01`); '' for a Pool-scoped duty. */
  @ApiProperty() roundCode!: string;
  @ApiProperty({ type: String, nullable: true }) tournamentName!: string | null;
  @ApiProperty({ type: String, nullable: true }) poolName!: string | null;
  @ApiProperty({ type: String, nullable: true }) liceName!: string | null;
  @ApiProperty({ type: String, nullable: true }) opponentName!: string | null;
  /** Her team, for a bout she fights as a member of one; null otherwise. */
  @ApiProperty({ type: String, nullable: true }) teamName!: string | null;
  @ApiProperty({ type: Boolean, nullable: true }) isRed!: boolean | null;
  @ApiProperty({ type: String, nullable: true }) role!: string | null;
}

export class UpcomingResponseDto implements UpcomingAnswer {
  @ApiProperty({ type: [UpcomingItemDto] }) items!: UpcomingItemDto[];

  /** An Event of hers could not be read: its items are left out (ruling 1143). */
  @ApiProperty() partial!: boolean;
}

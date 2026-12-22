import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';

export interface StaffJwtPayload {
  sub: string;
  event_id: string;
  type: 'staff';
  /**
   * The account's `pin_changed_at` as read with the PIN hash this sign-in was checked against
   * (ruling 1051). Absent from a token issued before the claim existed: such a token is refused.
   */
  pca?: string;
  iat: number;
  exp: number;
}

@Injectable()
export class StaffJwtService {
  private readonly secret: string;

  // The API process never starts without it, whatever NODE_ENV says: a fallback written in this
  // public repo would let anyone sign a scorekeeper session. (The local dev compose file supplies
  // a value of its own.) An empty value is refused too: a blank line in .env is no secret.
  constructor(config: ConfigService) {
    this.secret = config.getOrThrow<string>('MYCLASH_STAFF_JWT_SECRET');
    if (!this.secret.trim()) throw new Error('MYCLASH_STAFF_JWT_SECRET is empty');
  }

  sign(payload: Omit<StaffJwtPayload, 'iat' | 'exp'> & { pca: string }, expiresAt: Date): string {
    const expiresIn = Math.max(60, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    return jwt.sign(payload, this.secret, { expiresIn });
  }

  verify(token: string): StaffJwtPayload {
    try {
      const payload = jwt.verify(token, this.secret, { algorithms: ['HS256'] }) as StaffJwtPayload;
      if (payload.type !== 'staff') throw new Error('wrong token type');
      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired staff session');
    }
  }
}

import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { acceptedLegalShape } from '../../../common/legal/accepted-legal.schema';
import { signupClubShape } from '../../organizations/dto/signup.dto';

const oAuthSessionSchema = z
  .object({
    accessToken: z.string().max(16_384),
    refreshToken: z.string().max(4_096),
    mode: z.enum(['admin_login', 'organizer_signup', 'person_claim', 'public_login']),
    personId: z.uuid().optional(),
    // The form's own rules: the Google sign-up took any name and any address.
    orgName: signupClubShape.orgName.optional(),
    orgSlug: signupClubShape.orgSlug.optional(),
    next: z.string().max(2_048).optional(),
    /**
     * Optional at the schema level and required at the mode level: only
     * `organizer_signup` is account creation this endpoint can recognise as
     * such. A first-ever Google *login* also mints an account, but GoTrue has
     * already done that by the time we are called and there is nothing here to
     * distinguish it from a returning user — those are caught by `pendingLegal`
     * on /me and asked by the banner instead.
     */
    acceptedTerms: acceptedLegalShape.acceptedTerms.optional(),
    acceptedPrivacy: acceptedLegalShape.acceptedPrivacy.optional(),
  })
  .strict();
export class OAuthSessionDto extends createZodDto(oAuthSessionSchema) {}

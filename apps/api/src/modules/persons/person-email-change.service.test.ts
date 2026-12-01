import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
  type ArgumentMetadata,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { PersonEmailChangeController } from './person-email-change.controller';
import { PersonEmailChangeService } from './person-email-change.service';

const getUserMock = vi.fn();
const updateUserByIdMock = vi.fn();
const fromMock = vi.fn();
const sendEmailChangeConfirmationMock = vi.fn();

const mockSupabase = {
  getAuthUser: getUserMock,
  service: {
    auth: {
      admin: {
        updateUserById: updateUserByIdMock,
      },
    },
    from: fromMock,
  },
};

const mockMail = {
  sendEmailChangeConfirmation: sendEmailChangeConfirmationMock,
};

const mockConfig = {
  get: vi.fn((key: string, fallback?: string) => {
    const values: Record<string, string> = {
      DOMAIN: 'myclash.localhost',
    };
    return values[key] ?? fallback ?? '';
  }),
};

function makeRequest(token?: string) {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : ({} as Record<string, string>),
    cookies: token ? { 'sb-access-token': token } : ({} as Record<string, string>),
  };
}

function makeSelectChain(result: unknown) {
  const chain = Promise.resolve(result) as Promise<unknown> & Record<string, unknown>;
  const methods = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    ilike: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  Object.assign(chain, methods);
  return chain as unknown as typeof methods;
}

function makeUpdateChain(result: unknown) {
  return {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
  };
}

function makeInsertChain(result: unknown) {
  return {
    insert: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
  };
}

const claimedPersons = [
  { id: 'person-1', event_id: 'event-1', email: 'old@example.com' },
  { id: 'person-2', event_id: 'event-2', email: 'old@example.com' },
];

describe('PersonEmailChangeService', () => {
  let service: PersonEmailChangeService;

  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ id: 'user-1', email: 'old@example.com' });
    updateUserByIdMock.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });

    service = new PersonEmailChangeService(
      mockSupabase as never,
      mockMail as never,
      mockConfig as never,
    );
  });

  it('rejects anonymous requests', async () => {
    getUserMock.mockResolvedValue(null);

    await expect(
      service.requestEmailChange(makeRequest(), { newEmail: 'new@example.com' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a login that carries no address', async () => {
    getUserMock.mockResolvedValue({ id: 'user-1' });

    await expect(
      service.requestEmailChange(makeRequest('token'), { newEmail: 'new@example.com' }),
    ).rejects.toThrow(/^Invalid or expired session$/);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('rejects users without claimed Person rows', async () => {
    fromMock.mockReturnValueOnce(makeSelectChain({ data: [], error: null }));

    await expect(
      service.requestEmailChange(makeRequest('token'), { newEmail: 'new@example.com' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('the request door refuses what is no address, before the service', async () => {
    const params = Reflect.getMetadata(
      'design:paramtypes',
      PersonEmailChangeController.prototype,
      'request',
    ) as ArgumentMetadata['metatype'][];
    const pipe = new ZodOrClassValidationPipe();
    const body: ArgumentMetadata = { type: 'body', metatype: params[1], data: '' };

    for (const newEmail of ['not-an-email', 'a@b', 'a b@c.example', 'a@@c.example', '']) {
      await expect(pipe.transform({ newEmail }, body)).rejects.toThrow(BadRequestException);
    }
    await expect(pipe.transform({ newEmail: 'new@example.com' }, body)).resolves.toEqual({
      newEmail: 'new@example.com',
    });
  });

  it('rejects an unchanged email value', async () => {
    await expect(
      service.requestEmailChange(makeRequest('token'), { newEmail: 'OLD@example.com' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a new email already used by another Person in any claimed event', async () => {
    const taken = [{ id: 'other-person', email: 'other@example.com' }];
    const sameAddress = makeSelectChain({ data: taken, error: null });
    fromMock
      .mockReturnValueOnce(makeSelectChain({ data: claimedPersons, error: null }))
      .mockReturnValueOnce(makeSelectChain({ data: claimedPersons, error: null }))
      .mockReturnValueOnce(sameAddress);

    await expect(
      service.requestEmailChange(makeRequest('token'), { newEmail: 'other@example.com' }),
    ).rejects.toThrow(ConflictException);
    expect(sameAddress.in).toHaveBeenCalledWith('event_id', ['event-1', 'event-2']);
    expect(sameAddress.ilike).toHaveBeenCalledWith('email', 'other@example.com');
  });

  it('stores only a token hash and sends confirmation to the new email', async () => {
    const cancelChain = makeUpdateChain({ data: null, error: null });
    const insertChain = makeInsertChain({
      data: {
        id: 'request-1',
        new_email: 'new@example.com',
        expires_at: '2026-05-06T16:00:00.000Z',
      },
      error: null,
    });

    fromMock
      .mockReturnValueOnce(makeSelectChain({ data: claimedPersons, error: null }))
      .mockReturnValueOnce(makeSelectChain({ data: claimedPersons, error: null }))
      .mockReturnValueOnce(makeSelectChain({ data: [], error: null }))
      .mockReturnValueOnce(cancelChain)
      .mockReturnValueOnce(insertChain);

    await service.requestEmailChange(makeRequest('token'), { newEmail: 'New@Example.com' });

    const inserted = insertChain.insert.mock.calls[0]![0] as Record<string, string>;
    const confirmUrl = sendEmailChangeConfirmationMock.mock.calls[0]![0].confirmUrl as string;
    const token = new URL(confirmUrl).searchParams.get('token');

    expect(inserted['new_email']).toBe('new@example.com');
    expect(inserted['token_hash']).toHaveLength(64);
    expect(inserted['token_hash']).not.toBe(token);
    expect(inserted['token_hash']).not.toContain('new@example.com');
    expect(sendEmailChangeConfirmationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'new@example.com',
        oldEmail: 'old@example.com',
        newEmail: 'new@example.com',
      }),
    );
  });

  it('replaces an existing pending request for the same user', async () => {
    const cancelChain = makeUpdateChain({ data: null, error: null });
    const insertChain = makeInsertChain({
      data: { id: 'request-2', new_email: 'new@example.com', expires_at: 'soon' },
      error: null,
    });

    fromMock
      .mockReturnValueOnce(makeSelectChain({ data: claimedPersons, error: null }))
      .mockReturnValueOnce(makeSelectChain({ data: claimedPersons, error: null }))
      .mockReturnValueOnce(makeSelectChain({ data: [], error: null }))
      .mockReturnValueOnce(cancelChain)
      .mockReturnValueOnce(insertChain);

    await service.requestEmailChange(makeRequest('token'), { newEmail: 'new@example.com' });

    expect(cancelChain.update).toHaveBeenCalledWith(
      expect.objectContaining({ cancelled_at: expect.any(String) }),
    );
    expect(cancelChain.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(cancelChain.is).toHaveBeenCalledWith('confirmed_at', null);
    expect(cancelChain.is).toHaveBeenCalledWith('cancelled_at', null);
  });

  // Ruling 371: a browser follows this link, so a dead one is an answer, not a 400.
  it('answers "dead" for an expired or missing token, "changed" for one already confirmed', async () => {
    fromMock.mockReturnValueOnce(makeSelectChain({ data: null, error: null }));
    await expect(service.confirmEmailChange('missing-token')).resolves.toBe('dead');

    fromMock.mockReturnValueOnce(
      makeSelectChain({
        data: {
          id: 'request-1',
          user_id: 'user-1',
          old_email: 'old@example.com',
          new_email: 'new@example.com',
          expires_at: '2020-01-01T00:00:00.000Z',
          confirmed_at: null,
          cancelled_at: null,
        },
        error: null,
      }),
    );
    await expect(service.confirmEmailChange('expired-token')).resolves.toBe('dead');

    fromMock.mockReturnValueOnce(
      makeSelectChain({
        data: {
          id: 'request-1',
          user_id: 'user-1',
          old_email: 'old@example.com',
          new_email: 'new@example.com',
          expires_at: '2099-01-01T00:00:00.000Z',
          confirmed_at: '2026-05-06T15:00:00.000Z',
          cancelled_at: null,
        },
        error: null,
      }),
    );
    await expect(service.confirmEmailChange('used-token')).resolves.toBe('changed');
  });

  it('confirms by updating auth email, all claimed Person rows, request state, and audit log', async () => {
    const request = {
      id: 'request-1',
      user_id: 'user-1',
      old_email: 'old@example.com',
      new_email: 'new@example.com',
      expires_at: '2099-01-01T00:00:00.000Z',
      confirmed_at: null,
      cancelled_at: null,
    };
    const confirmChain = makeUpdateChain({ data: null, error: null });
    // The close hands back the row it closed: the call that closed it writes the audit line.
    confirmChain.select.mockResolvedValue({ data: [{ id: 'request-1' }], error: null });
    const personsUpdateChain = makeUpdateChain({ data: null, error: null });
    const auditInsertChain = makeInsertChain({ data: null, error: null });

    fromMock
      .mockReturnValueOnce(makeSelectChain({ data: request, error: null }))
      // He is on no roster: no other row can have the address (ruling 374).
      .mockReturnValueOnce(makeSelectChain({ data: [], error: null }))
      .mockReturnValueOnce(personsUpdateChain)
      .mockReturnValueOnce(confirmChain)
      .mockReturnValueOnce(auditInsertChain);

    const result = await service.confirmEmailChange('valid-token');

    expect(updateUserByIdMock).toHaveBeenCalledWith('user-1', { email: 'new@example.com' });
    expect(personsUpdateChain.update).toHaveBeenCalledWith({
      email: 'new@example.com',
      updated_at: expect.any(String),
    });
    expect(personsUpdateChain.eq).toHaveBeenCalledWith('claimed_by_user_id', 'user-1');
    expect(confirmChain.update).toHaveBeenCalledWith({ confirmed_at: expect.any(String) });
    expect(auditInsertChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_user_id: 'user-1',
        action: 'person.email_change_confirmed',
        entity_type: 'user',
        entity_id: 'user-1',
      }),
    );
    expect(result).toBe('changed');
  });

  // An answer with no status is one supabase-js could not read: nobody judged the change.
  it('leaves request unconfirmed when the auth server gives no judgment of the change', async () => {
    updateUserByIdMock.mockResolvedValue({ data: null, error: { message: 'auth failed' } });
    fromMock.mockReturnValueOnce(
      makeSelectChain({
        data: {
          id: 'request-1',
          user_id: 'user-1',
          old_email: 'old@example.com',
          new_email: 'new@example.com',
          expires_at: '2099-01-01T00:00:00.000Z',
          confirmed_at: null,
          cancelled_at: null,
        },
        error: null,
      }),
    );

    fromMock.mockReturnValueOnce(makeSelectChain({ data: [], error: null }));

    await expect(service.confirmEmailChange('valid-token')).resolves.toBe('unchecked');
    expect(fromMock).toHaveBeenCalledTimes(2);
  });
});

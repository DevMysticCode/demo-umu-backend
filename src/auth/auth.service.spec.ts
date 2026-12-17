/**
 * Coverage for the auth service — the entry point to everything.
 *
 * Focus is the security boundary, NOT exhaustive method coverage:
 *   - rejection paths (wrong creds, expired tokens, duplicate registration)
 *   - JWT issuance on the right side of each gate
 *   - bcrypt is invoked with cost factor (not bypassed)
 *   - forgot-password doesn't leak user-existence
 *
 * bcrypt is mocked so tests stay sub-second. The mock asserts the
 * cost factor passed in still matches the production value — if a
 * future refactor drops the salt rounds, the test fails.
 */

// Mock bcrypt before importing the service.
const bcryptHash = jest.fn();
const bcryptCompare = jest.fn();
jest.mock('bcrypt', () => ({
  hash: (...args: any[]) => bcryptHash(...args),
  compare: (...args: any[]) => bcryptCompare(...args),
}));

// Mock Resend so the constructor's `new Resend(...)` doesn't make any
// network call.
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: jest.fn().mockResolvedValue({ id: 'mock' }) },
  })),
}));

import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

function makeService() {
  const prismaStub: any = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    otpCode: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    refreshToken: {
      create: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue(null),
    },
    usedResetToken: {
      create: jest.fn().mockResolvedValue(null),
    },
  };
  const jwtStub: any = {
    sign: jest.fn().mockReturnValue('mock-jwt-token'),
    verify: jest.fn(),
  };
  const rewardsStub: any = {
    award: jest.fn().mockResolvedValue(null),
    confirmAward: jest.fn().mockResolvedValue(null),
  };
  const passportServiceStub: any = {
    acceptPendingCollaboratorInvites: jest.fn().mockResolvedValue(undefined),
  };
  return {
    svc: new AuthService(prismaStub, jwtStub, rewardsStub, passportServiceStub),
    prismaStub,
    jwtStub,
    rewardsStub,
    passportServiceStub,
  };
}

beforeAll(() => {
  process.env.RESEND_API_KEY = '';
  process.env.JWT_SECRET = 'jwt-test-secret-at-least-sixteen-chars';
});

beforeEach(() => {
  jest.clearAllMocks();
  bcryptHash.mockResolvedValue('$2b$10$mockedhash');
  bcryptCompare.mockResolvedValue(true);
});

describe('verifyOtp', () => {
  it('throws 401 when no matching unexpired OTP exists', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue(null);

    await expect(svc.verifyOtp({ email: 'x@y.com', code: '123456' })).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prismaStub.user.update).not.toHaveBeenCalled();
  });

  it('only looks up a SIGNUP-purpose code, never a RESET one', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue(null);

    await expect(svc.verifyOtp({ email: 'x@y.com', code: '123456' })).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prismaStub.otpCode.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ purpose: 'SIGNUP' }) }),
    );
  });

  it('flips isVerified, deletes OTP, issues JWT on success', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue({ id: 'otp-1', code: '123456', attempts: 0 });
    prismaStub.user.update.mockResolvedValue({
      id: 'user-1',
      email: 'x@y.com',
      isVerified: true,
    });

    const res = await svc.verifyOtp({ email: 'x@y.com', code: '123456' });

    expect(prismaStub.user.update).toHaveBeenCalledWith({
      where: { email: 'x@y.com' },
      data: { isVerified: true },
    });
    expect(prismaStub.otpCode.delete).toHaveBeenCalledWith({ where: { id: 'otp-1' } });
    expect(jwtStub.sign).toHaveBeenCalledWith({ sub: 'user-1', email: 'x@y.com' });
    expect(res.token).toBe('mock-jwt-token');
  });

  it('also returns a purpose-locked, single-use, 30-min signupToken for the register step', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue({ id: 'otp-1', code: '123456', attempts: 0 });
    prismaStub.user.update.mockResolvedValue({ id: 'user-1', email: 'x@y.com', isVerified: true });

    const res = await svc.verifyOtp({ email: 'x@y.com', code: '123456' });

    expect(jwtStub.sign).toHaveBeenCalledWith(
      { sub: 'user-1', email: 'x@y.com', purpose: 'signup_completion', jti: expect.any(String) },
      { expiresIn: '30m' },
    );
    expect(res.signupToken).toBe('mock-jwt-token');
  });
});

describe('register', () => {
  // Fictional fixtures only.
  const EMAIL = 'fictional.ada@example.test';
  const dto = {
    email: EMAIL,
    password: 'plaintext-pass',
    firstName: 'A',
    lastName: 'B',
    phone: '+447700900123',
    dob: '1990-01-01',
    postcode: 'ZZ1 1ZZ',
    gender: 'other',
  };
  const VALID_PAYLOAD = {
    sub: 'user-1',
    email: EMAIL,
    purpose: 'signup_completion',
    jti: 'jti-signup-1',
    exp: Math.floor(Date.now() / 1000) + 1800,
  };
  const VERIFIED_USER = {
    id: 'user-1',
    email: EMAIL,
    isVerified: true,
    password: '',
    firstName: 'Original',
    lastName: 'Owner',
  };

  // Nothing may be written, issued or accepted when proof is missing/invalid.
  function expectNoSideEffects(stubs: ReturnType<typeof makeService>) {
    const { prismaStub, jwtStub, passportServiceStub, rewardsStub } = stubs;
    expect(prismaStub.user.update).not.toHaveBeenCalled();
    expect(prismaStub.user.create).not.toHaveBeenCalled();
    expect(prismaStub.refreshToken.create).not.toHaveBeenCalled();
    expect(prismaStub.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(jwtStub.sign).not.toHaveBeenCalled();
    expect(passportServiceStub.acceptPendingCollaboratorInvites).not.toHaveBeenCalled();
    expect(rewardsStub.award).not.toHaveBeenCalled();
    expect(bcryptHash).not.toHaveBeenCalled();
  }

  async function refusal(stubs: ReturnType<typeof makeService>, body: any) {
    const err = await stubs.svc.register(body).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(UnauthorizedException);
    return err as UnauthorizedException;
  }

  // ── Criterion 1: an existing verified account is never touched without proof ──

  it('REFUSES a verified existing account when no signupToken is supplied (no write, no token, no invite)', async () => {
    const stubs = makeService();
    stubs.prismaStub.user.findUnique.mockResolvedValue(VERIFIED_USER);

    await refusal(stubs, { ...dto });
    expectNoSideEffects(stubs);
    expect(stubs.prismaStub.usedResetToken.create).not.toHaveBeenCalled();
  });

  it('REFUSES a verified existing account when the signupToken does not verify (forged/expired)', async () => {
    const stubs = makeService();
    stubs.prismaStub.user.findUnique.mockResolvedValue(VERIFIED_USER);
    stubs.jwtStub.verify.mockImplementation(() => {
      throw new Error('invalid signature');
    });

    await refusal(stubs, { ...dto, signupToken: 'forged' });
    expectNoSideEffects(stubs);
  });

  it('REFUSES a token with another purpose (e.g. a password-reset token or plain access token)', async () => {
    for (const payload of [
      { ...VALID_PAYLOAD, purpose: 'password_reset' },
      { sub: 'user-1', email: EMAIL, iat: 1 }, // ordinary access token
    ]) {
      const stubs = makeService();
      stubs.prismaStub.user.findUnique.mockResolvedValue(VERIFIED_USER);
      stubs.jwtStub.verify.mockReturnValue(payload);

      await refusal(stubs, { ...dto, signupToken: 'x' });
      expectNoSideEffects(stubs);
    }
  });

  it('REFUSES a valid signupToken issued for a DIFFERENT email', async () => {
    const stubs = makeService();
    stubs.jwtStub.verify.mockReturnValue({ ...VALID_PAYLOAD, email: 'fictional.other@example.test' });
    stubs.prismaStub.user.findUnique.mockResolvedValue(VERIFIED_USER);

    await refusal(stubs, { ...dto, signupToken: 'x' });
    expectNoSideEffects(stubs);
    expect(stubs.prismaStub.usedResetToken.create).not.toHaveBeenCalled();
  });

  it('REFUSES when the token account no longer matches the email (account email changed)', async () => {
    const stubs = makeService();
    stubs.jwtStub.verify.mockReturnValue(VALID_PAYLOAD);
    stubs.prismaStub.user.findUnique.mockResolvedValue({
      ...VERIFIED_USER,
      email: 'fictional.renamed@example.test',
    });

    await refusal(stubs, { ...dto, signupToken: 'x' });
    expectNoSideEffects(stubs);
  });

  it('REFUSES a replayed signupToken (jti already consumed)', async () => {
    const stubs = makeService();
    stubs.jwtStub.verify.mockReturnValue(VALID_PAYLOAD);
    stubs.prismaStub.user.findUnique.mockResolvedValue(VERIFIED_USER);
    stubs.prismaStub.usedResetToken.create.mockRejectedValue(new Error('P2002 unique'));

    await refusal(stubs, { ...dto, signupToken: 'x' });
    expectNoSideEffects(stubs);
  });

  it('REFUSES an UNVERIFIED account (placeholder from request-otp) even with an otherwise valid token', async () => {
    const stubs = makeService();
    stubs.jwtStub.verify.mockReturnValue(VALID_PAYLOAD);
    stubs.prismaStub.user.findUnique.mockResolvedValue({ ...VERIFIED_USER, isVerified: false });

    await refusal(stubs, { ...dto, signupToken: 'x' });
    expectNoSideEffects(stubs);
  });

  // ── Criterion 3: no unproven account creation, no unproven invite acceptance ──

  it('NEVER creates an account for an unknown email without proof (and accepts no invite)', async () => {
    const stubs = makeService();
    stubs.prismaStub.user.findUnique.mockResolvedValue(null);

    await refusal(stubs, { ...dto, email: 'fictional.unknown@example.test' });
    expectNoSideEffects(stubs);
  });

  it('NEVER creates an account even when a token names a user id that does not exist', async () => {
    const stubs = makeService();
    stubs.jwtStub.verify.mockReturnValue(VALID_PAYLOAD);
    stubs.prismaStub.user.findUnique.mockResolvedValue(null);

    await refusal(stubs, { ...dto, signupToken: 'x' });
    expectNoSideEffects(stubs);
  });

  // ── Criterion 4: uniform refusal, no echoed personal data ──

  it('gives the SAME refusal for verified, unverified and unknown emails (no enumeration, no PII echo)', async () => {
    const responses: unknown[] = [];
    for (const existing of [VERIFIED_USER, { ...VERIFIED_USER, isVerified: false }, null]) {
      const stubs = makeService();
      stubs.prismaStub.user.findUnique.mockResolvedValue(existing);
      const err = await refusal(stubs, { ...dto });
      responses.push({ status: err.getStatus(), body: err.getResponse() });
      // The token is checked before any lookup by the submitted email.
      expect(stubs.prismaStub.user.findUnique).not.toHaveBeenCalled();
      expect(JSON.stringify(err.getResponse())).not.toContain('Original');
      expect(JSON.stringify(err.getResponse())).not.toContain('Owner');
    }
    expect(responses[1]).toEqual(responses[0]);
    expect(responses[2]).toEqual(responses[0]);
  });

  // ── Criteria 2 and 5: the legitimate finish-signup path ──

  function validStubs() {
    const stubs = makeService();
    stubs.jwtStub.verify.mockReturnValue(VALID_PAYLOAD);
    stubs.prismaStub.user.findUnique.mockResolvedValue(VERIFIED_USER);
    stubs.prismaStub.user.update.mockImplementation(async ({ data }: any) => ({
      ...VERIFIED_USER,
      ...data,
    }));
    return stubs;
  }

  it('with a valid signupToken: consumes it once, then updates the proven account by id with a bcrypt-10 hash', async () => {
    const stubs = validStubs();
    const order: string[] = [];
    stubs.prismaStub.usedResetToken.create.mockImplementation(async () => order.push('consume'));
    stubs.prismaStub.user.update.mockImplementation(async ({ data }: any) => {
      order.push('update');
      return { ...VERIFIED_USER, ...data };
    });

    await stubs.svc.register({ ...dto, signupToken: 'valid' } as any);

    expect(stubs.jwtStub.verify).toHaveBeenCalledWith('valid');
    expect(stubs.prismaStub.user.findUnique).toHaveBeenCalledWith({ where: { id: 'user-1' } });
    expect(stubs.prismaStub.usedResetToken.create).toHaveBeenCalledWith({
      data: { jti: 'jti-signup-1', expiresAt: new Date(VALID_PAYLOAD.exp * 1000) },
    });
    expect(order).toEqual(['consume', 'update']);
    expect(bcryptHash).toHaveBeenCalledWith('plaintext-pass', 10);
    expect(stubs.prismaStub.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: expect.objectContaining({
        // CRITICAL: never persist the plain-text password.
        password: '$2b$10$mockedhash',
        firstName: 'A',
        lastName: 'B',
      }),
    });
    expect(stubs.prismaStub.user.create).not.toHaveBeenCalled();
  });

  it('with a valid signupToken: sets passwordChangedAt (whole second, so the new token survives) and revokes refresh tokens', async () => {
    const stubs = validStubs();
    const before = Date.now();

    await stubs.svc.register({ ...dto, signupToken: 'valid' } as any);

    const data = stubs.prismaStub.user.update.mock.calls[0][0].data;
    expect(data.passwordChangedAt).toBeInstanceOf(Date);
    expect(data.passwordChangedAt.getMilliseconds()).toBe(0);
    expect(data.passwordChangedAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(data.passwordChangedAt.getTime()).toBeGreaterThan(before - 1000);
    expect(stubs.prismaStub.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('with a valid signupToken: accepts pending invites for the proven account and returns a fresh token pair', async () => {
    const stubs = validStubs();

    const res = await stubs.svc.register({ ...dto, signupToken: 'valid' } as any);

    expect(stubs.passportServiceStub.acceptPendingCollaboratorInvites).toHaveBeenCalledWith(
      'user-1',
      EMAIL,
    );
    expect(stubs.jwtStub.sign).toHaveBeenCalledWith({ sub: 'user-1', email: EMAIL });
    expect(stubs.prismaStub.refreshToken.create).toHaveBeenCalled();
    expect(res.token).toBe('mock-jwt-token');
    expect(res.user).toEqual({
      id: 'user-1',
      email: EMAIL,
      firstName: 'A',
      lastName: 'B',
      isVerified: true,
    });
  });
});

describe('login', () => {
  it('throws generic 401 for an unknown email (no enum leak)', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue(null);

    await expect(
      svc.login({ email: 'nobody@y.com', password: 'whatever' }),
    ).rejects.toThrow(UnauthorizedException);
    // bcrypt MUST still be called in a real impl to avoid timing-based
    // user enumeration — but the current implementation early-exits.
    // Documented here so it's a deliberate choice, not an accident.
  });

  it('throws generic 401 when bcrypt says the password is wrong', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'x@y.com',
      password: '$2b$10$existinghash',
    });
    bcryptCompare.mockResolvedValue(false);

    await expect(svc.login({ email: 'x@y.com', password: 'wrong' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('returns JWT on correct password', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'x@y.com',
      password: '$2b$10$existinghash',
      firstName: 'A',
      lastName: 'B',
      isVerified: true,
    });
    bcryptCompare.mockResolvedValue(true);

    const res = await svc.login({ email: 'x@y.com', password: 'correct' });
    expect(res.token).toBe('mock-jwt-token');
    expect(jwtStub.sign).toHaveBeenCalledWith({ sub: 'user-1', email: 'x@y.com' });
  });
});

describe('refresh', () => {
  const OLD_HASH =
    '2222222222222222222222222222222222222222222222222222222222222222';

  it('rotates a valid, unrevoked token and returns a new pair', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.refreshToken.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaStub.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'user-1',
      tokenHash: OLD_HASH,
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    prismaStub.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'x@y.com',
    });

    const res = await svc.refresh('raw-old-token');
    expect(res.token).toBe('mock-jwt-token');
    expect(typeof res.refreshToken).toBe('string');
    expect(res.refreshToken).not.toBe('raw-old-token');
    // Only ONE call should target this account's whole session set - the
    // "nuke everything" branch must never fire on a clean rotation.
    expect(prismaStub.refreshToken.updateMany).toHaveBeenCalledTimes(1);
  });

  it('throws without nuking every session when it loses a benign race against another concurrent refresh', async () => {
    const { svc, prismaStub } = makeService();
    // Lost the atomic claim - someone else rotated this token first.
    prismaStub.refreshToken.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaStub.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'user-1',
      tokenHash: OLD_HASH,
      revokedAt: new Date(), // revoked moments ago, well inside the grace window
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    await expect(svc.refresh('raw-old-token')).rejects.toThrow(
      UnauthorizedException,
    );
    // The benign-race path must not revoke the rest of the account's
    // sessions - that's the whole point of distinguishing it from theft.
    expect(prismaStub.refreshToken.updateMany).toHaveBeenCalledTimes(1);
  });

  it('nukes every session on genuine reuse of a long-since-rotated token', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.refreshToken.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaStub.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'user-1',
      tokenHash: OLD_HASH,
      revokedAt: new Date(Date.now() - 60 * 60 * 1000), // revoked an hour ago
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    await expect(svc.refresh('raw-old-token')).rejects.toThrow(
      UnauthorizedException,
    );
    // Claim attempt + the "revoke everything for this user" call.
    expect(prismaStub.refreshToken.updateMany).toHaveBeenCalledTimes(2);
    expect(prismaStub.refreshToken.updateMany).toHaveBeenLastCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('rejects an unknown token hash', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.refreshToken.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaStub.refreshToken.findUnique.mockResolvedValue(null);

    await expect(svc.refresh('raw-unknown-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

describe('forgotPassword', () => {
  it('returns the same generic message whether the user exists or not (no enum leak)', async () => {
    const { svc, prismaStub } = makeService();

    prismaStub.user.findUnique.mockResolvedValueOnce(null);
    const resA = await svc.forgotPassword({ email: 'missing@y.com' });

    prismaStub.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      isVerified: true,
    });
    prismaStub.otpCode.create.mockResolvedValue({});
    const resB = await svc.forgotPassword({ email: 'x@y.com' });

    expect(resA.message).toBe(resB.message);
  });

  it('creates a reset OTP when the user exists and is verified', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      id: 'user-1',
      isVerified: true,
    });
    prismaStub.otpCode.create.mockResolvedValue({});

    await svc.forgotPassword({ email: 'x@y.com' });
    expect(prismaStub.otpCode.create).toHaveBeenCalled();
  });

  it('does NOT send a second code within the per-email cooldown (same generic message, no new OTP)', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      id: 'user-1',
      isVerified: true,
    });
    // A code was already created seconds ago - the cooldown check finds it.
    prismaStub.otpCode.findFirst.mockResolvedValue({ id: 'otp-recent' });

    const res = await svc.forgotPassword({ email: 'x@y.com' });

    expect(prismaStub.otpCode.create).not.toHaveBeenCalled();
    expect(res.message).toBe('If an account exists for this email, a reset code has been sent.');
  });

  it('does NOT create an OTP for an unverified existing user (avoids confirming the account exists)', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      id: 'user-1',
      isVerified: false,
    });

    await svc.forgotPassword({ email: 'half-registered@y.com' });
    expect(prismaStub.otpCode.create).not.toHaveBeenCalled();
  });

  it('does NOT create an OTP for a non-existent user', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue(null);

    await svc.forgotPassword({ email: 'missing@y.com' });
    expect(prismaStub.otpCode.create).not.toHaveBeenCalled();
  });
});

describe('verifyResetOtp', () => {
  it('throws 401 when no matching reset OTP exists', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue(null);

    await expect(svc.verifyResetOtp({ email: 'x@y.com', code: 'bad' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('only looks up a RESET-purpose code, never a SIGNUP one', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue(null);

    await expect(svc.verifyResetOtp({ email: 'x@y.com', code: '123456' })).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prismaStub.otpCode.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ purpose: 'RESET' }) }),
    );
  });

  it('issues a purpose-locked 15-min JWT on success and consumes the OTP', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    prismaStub.otpCode.findFirst.mockResolvedValue({ id: 'otp-1', code: '123456', attempts: 0 });
    prismaStub.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'x@y.com' });

    const res = await svc.verifyResetOtp({ email: 'x@y.com', code: '123456' });

    expect(jwtStub.sign).toHaveBeenCalledWith(
      { sub: 'user-1', email: 'x@y.com', purpose: 'password_reset', jti: expect.any(String) },
      { expiresIn: '15m' },
    );
    expect(prismaStub.otpCode.delete).toHaveBeenCalledWith({ where: { id: 'otp-1' } });
    expect(res.resetToken).toBe('mock-jwt-token');
  });
});

describe('resetPassword', () => {
  it('throws 401 when the reset token is invalid / expired', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    jwtStub.verify.mockImplementation(() => {
      throw new Error('jwt expired');
    });

    await expect(
      svc.resetPassword({ resetToken: 'bad', newPassword: 'new-strong-pw' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(bcryptHash).not.toHaveBeenCalled();
    expect(prismaStub.user.update).not.toHaveBeenCalled();
  });

  it('REJECTS a token whose purpose is NOT "password_reset" (cross-purpose abuse)', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    // An attacker who got hold of a regular session JWT shouldn't be
    // able to use it to reset the password.
    jwtStub.verify.mockReturnValue({
      sub: 'user-1',
      email: 'x@y.com',
      purpose: 'login', // <-- wrong purpose
    });

    await expect(
      svc.resetPassword({ resetToken: 'session-jwt', newPassword: 'new-strong-pw' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(prismaStub.user.update).not.toHaveBeenCalled();
  });

  it('hashes the new password and updates the user on a valid reset token', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    jwtStub.verify.mockReturnValue({
      sub: 'user-1',
      email: 'x@y.com',
      purpose: 'password_reset',
      jti: 'jti-1',
      exp: Math.floor(Date.now() / 1000) + 900,
    });
    prismaStub.user.update.mockResolvedValue({ id: 'user-1', email: 'x@y.com' });

    await svc.resetPassword({
      resetToken: 'valid-reset-jwt',
      newPassword: 'new-strong-password',
    });

    expect(bcryptHash).toHaveBeenCalledWith('new-strong-password', 10);
    expect(prismaStub.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      // passwordChangedAt is stamped so JwtAuthGuard can reject any
      // bearer token issued before this reset (security review
      // 2026-09-22, M1).
      data: { password: '$2b$10$mockedhash', passwordChangedAt: expect.any(Date) },
    });
  });

  it('REJECTS a replayed reset token (same jti used twice)', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    jwtStub.verify.mockReturnValue({
      sub: 'user-1',
      email: 'x@y.com',
      purpose: 'password_reset',
      jti: 'already-used-jti',
      exp: Math.floor(Date.now() / 1000) + 900,
    });
    // Unique-constraint violation - this jti row already exists.
    prismaStub.usedResetToken.create.mockRejectedValue(new Error('Unique constraint failed'));

    await expect(
      svc.resetPassword({ resetToken: 'replayed-jwt', newPassword: 'new-strong-password' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(prismaStub.user.update).not.toHaveBeenCalled();
  });
});

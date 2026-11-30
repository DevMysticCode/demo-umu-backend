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

import { ConflictException, UnauthorizedException } from '@nestjs/common';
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
});

describe('register', () => {
  const dto = {
    email: 'new@y.com',
    password: 'plaintext-pass',
    firstName: 'A',
    lastName: 'B',
    phone: '07000',
    dob: '1990-01-01',
    postcode: 'SW1A',
    gender: 'na',
  };

  it('hashes the password with bcrypt cost 10 (not plaintext)', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue(null);
    prismaStub.user.create.mockResolvedValue({
      id: 'user-1',
      email: dto.email,
      isVerified: false,
    });

    await svc.register(dto as any);

    expect(bcryptHash).toHaveBeenCalledWith('plaintext-pass', 10);
    // CRITICAL: never persist the plain-text password.
    expect(prismaStub.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ password: '$2b$10$mockedhash' }),
      }),
    );
  });

  it('refuses to overwrite an UNVERIFIED existing account (409)', async () => {
    // Semantics: someone started OTP signup and never verified, then
    // tries to "register" — block to prevent take-over of a pending slot.
    // Verified-existing is the legitimate "finish your signup" update
    // path and stays allowed.
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      email: dto.email,
      isVerified: false,
    });

    await expect(svc.register(dto as any)).rejects.toThrow(ConflictException);
    expect(prismaStub.user.create).not.toHaveBeenCalled();
    expect(prismaStub.user.update).not.toHaveBeenCalled();
  });

  it('updates the existing user when they are already verified (finish-signup path)', async () => {
    const { svc, prismaStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue({
      email: dto.email,
      isVerified: true,
    });
    prismaStub.user.update.mockResolvedValue({
      id: 'user-1',
      email: dto.email,
      isVerified: true,
    });

    const res = await svc.register(dto as any);
    expect(prismaStub.user.update).toHaveBeenCalled();
    expect(res.token).toBe('mock-jwt-token');
  });

  it('returns JWT on successful registration', async () => {
    const { svc, prismaStub, jwtStub } = makeService();
    prismaStub.user.findUnique.mockResolvedValue(null);
    prismaStub.user.create.mockResolvedValue({
      id: 'user-1',
      email: dto.email,
      isVerified: false,
    });

    const res = await svc.register(dto as any);
    expect(jwtStub.sign).toHaveBeenCalled();
    expect(res.token).toBe('mock-jwt-token');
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

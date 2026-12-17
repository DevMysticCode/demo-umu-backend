import { UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from './jwt.guard';
import { OptionalJwtAuthGuard } from './optional-jwt.guard';

// Fictional fixtures only. jwtService.verify is stubbed to return the
// decoded payload, so these tests cover the guard's own decisions.
function ctx(headers: Record<string, string>) {
  const request: any = { headers };
  return {
    request,
    context: { switchToHttp: () => ({ getRequest: () => request }) } as any,
  };
}

const USER = {
  id: 'user-1',
  email: 'fictional.ada@example.test',
  passwordChangedAt: null,
  isAdmin: false,
};
const ACCESS = { sub: 'user-1', email: 'fictional.ada@example.test', iat: Math.floor(Date.now() / 1000) };

function makeGuard(payload: any) {
  const jwtService: any = { verify: jest.fn().mockReturnValue(payload) };
  const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(USER) } };
  return { guard: new JwtAuthGuard(jwtService, prisma), jwtService, prisma };
}

describe('JwtAuthGuard', () => {
  it('accepts an ordinary access token and sets req.user', async () => {
    const { guard } = makeGuard(ACCESS);
    const { request, context } = ctx({ authorization: 'Bearer t' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ id: 'user-1', email: USER.email, isAdmin: false });
  });

  it.each([
    ['signupToken', { ...ACCESS, purpose: 'signup_completion', jti: 'j1' }],
    ['resetToken', { ...ACCESS, purpose: 'password_reset', jti: 'j2' }],
    ['any other purpose claim', { ...ACCESS, purpose: 'something_else' }],
    ['a null purpose claim', { ...ACCESS, purpose: null }],
  ])('REJECTS a %s used as a bearer access token', async (_label, payload) => {
    const { guard, prisma } = makeGuard(payload);
    const { request, context } = ctx({ authorization: 'Bearer t' });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(request.user).toBeUndefined();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('still rejects a token issued before passwordChangedAt', async () => {
    const { guard, prisma } = makeGuard({ ...ACCESS, iat: 1 });
    prisma.user.findUnique.mockResolvedValue({ ...USER, passwordChangedAt: new Date(5000) });
    const { context } = ctx({ authorization: 'Bearer t' });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
});

describe('OptionalJwtAuthGuard', () => {
  function makeOptional(payload: any) {
    const jwtService: any = { verify: jest.fn().mockReturnValue(payload) };
    return new OptionalJwtAuthGuard(jwtService);
  }

  it('sets req.user for an ordinary access token', () => {
    const { request, context } = ctx({ authorization: 'Bearer t' });
    expect(makeOptional(ACCESS).canActivate(context)).toBe(true);
    expect(request.user).toEqual({ id: 'user-1', email: USER.email });
  });

  it('treats a purpose-bearing token (signup/reset) as anonymous', () => {
    for (const purpose of ['signup_completion', 'password_reset']) {
      const { request, context } = ctx({ authorization: 'Bearer t' });
      expect(makeOptional({ ...ACCESS, purpose }).canActivate(context)).toBe(true);
      expect(request.user).toBeUndefined();
    }
  });
});

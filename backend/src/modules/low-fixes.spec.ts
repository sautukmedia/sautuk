import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth/auth.service';
import { PostsController } from './posts/posts.controller';
import type { UsersService } from './users/users.service';

jest.mock('bcrypt', () => {
  const actual = jest.requireActual<typeof import('bcrypt')>('bcrypt');
  return {
    ...actual,
    compare: jest.fn((data: string, hash: string) =>
      actual.compare(data, hash),
    ),
  };
});
const verifyIdToken = jest.fn();
jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({ verifyIdToken })),
}));

const env = ['ADMIN_EMAIL', 'GOOGLE_CLIENT_ID', 'JWT_SECRET'] as const;
let saved: Record<string, string | undefined>;
let findByEmail: jest.Mock;
let auth: AuthService;
const jwt = new JwtService();

beforeEach(() => {
  saved = Object.fromEntries(env.map((key) => [key, process.env[key]]));
  process.env.ADMIN_EMAIL = 'admin@example.test';
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  process.env.JWT_SECRET = 'test-only-secret';
  findByEmail = jest.fn();
  auth = new AuthService({ findByEmail } as unknown as UsersService, jwt);
});
afterEach(() => {
  for (const key of env) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  jest.restoreAllMocks();
});

describe('credentials login does not reveal the admin email', () => {
  it('answers a non-admin email exactly like a wrong password, after a password check', async () => {
    const compare = jest.mocked(bcrypt.compare);
    compare.mockClear();
    const stranger = auth.loginWithCredentials('someone@example.test', 'x');
    await expect(stranger).rejects.toThrow(
      new UnauthorizedException('Invalid credentials'),
    );
    expect(findByEmail).not.toHaveBeenCalled();
    expect(compare).toHaveBeenCalledTimes(1);

    findByEmail.mockResolvedValue({
      id: 'admin',
      email: 'admin@example.test',
      role: Role.ADMIN,
      passwordHash: await bcrypt.hash('right-password', 4),
    });
    await expect(
      auth.loginWithCredentials('admin@example.test', 'wrong-password'),
    ).rejects.toThrow(new UnauthorizedException('Invalid credentials'));
  });
});

describe('Google sign-in errors', () => {
  it('does not return token-library details to the client', async () => {
    verifyIdToken.mockRejectedValue(
      new Error('Wrong recipient, payload audience != requiredAudience'),
    );
    await expect(auth.loginWithGoogle('token')).rejects.toThrow(
      new UnauthorizedException('Google authentication failed'),
    );
  });
});

describe('refresh cookie lifetime', () => {
  it('expires with the refresh token itself', () => {
    const token = jwt.sign(
      { sub: 'admin' },
      { secret: 'test-only-secret', expiresIn: '3d' },
    );
    const { exp } = jwt.decode<{ exp: number }>(token);
    expect(auth.refreshTokenExpiry(token).getTime()).toBe(exp * 1000);
  });
});

describe('view counting', () => {
  it('limits how often one client can record views', () => {
    const handler = Object.getOwnPropertyDescriptor(
      PostsController.prototype,
      'trackView',
    )!.value as object;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(10);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60000);
  });
});

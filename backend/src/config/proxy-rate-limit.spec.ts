import { Controller, Get, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types';
import { parseTrustedProxies } from './trusted-proxies';

@Controller('limited')
class LimitedController {
  @Get()
  hit() {
    return { ok: true };
  }
}

// Supertest connects from loopback, standing in for the reverse proxy.
async function appTrusting(
  trustProxy?: string,
): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 2 }])],
    controllers: [LimitedController],
    providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', parseTrustedProxies(trustProxy));
  await app.init();
  return app;
}

const hit = (app: INestApplication<App>, forwardedFor: string) =>
  request(app.getHttpServer())
    .get('/limited')
    .set('X-Forwarded-For', forwardedFor);

describe('rate limiting behind the reverse proxy', () => {
  let app: INestApplication<App>;
  afterEach(() => app.close());

  it('limits each client forwarded by the trusted proxy separately', async () => {
    app = await appTrusting('loopback');
    await hit(app, '203.0.113.10').expect(200);
    await hit(app, '203.0.113.10').expect(200);
    await hit(app, '203.0.113.10').expect(429);
    await hit(app, '198.51.100.20').expect(200);
  });

  it('ignores addresses a client prepends to X-Forwarded-For', async () => {
    app = await appTrusting('loopback');
    await hit(app, '1.1.1.1, 203.0.113.10').expect(200);
    await hit(app, '2.2.2.2, 203.0.113.10').expect(200);
    await hit(app, '3.3.3.3, 203.0.113.10').expect(429);
  });

  it('shares one limit across all clients when the proxy is not trusted', async () => {
    app = await appTrusting(undefined);
    await hit(app, '203.0.113.10').expect(200);
    await hit(app, '198.51.100.20').expect(200);
    await hit(app, '192.0.2.30').expect(429);
  });
});

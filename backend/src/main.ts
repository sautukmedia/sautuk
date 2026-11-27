import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseTrustedProxies } from './config/trusted-proxies';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const trustedProxies = parseTrustedProxies(process.env.TRUST_PROXY);
  app.set('trust proxy', trustedProxies);
  if (process.env.NODE_ENV === 'production' && !trustedProxies.length) {
    console.warn(
      '⚠️ TRUST_PROXY is not set: behind a reverse proxy every client shares one rate limit. Set it to the proxy address.',
    );
  }
  app.enableShutdownHooks();

  // Apply Helmet for security headers
  app.use(helmet());

  // Parse cookies (used for refresh token)
  app.use(cookieParser());

  // Enable CORS for frontend requests
  const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173';
  const allowedOrigins = frontendUrl
    .split(',')
    .map((url) => url.trim().replace(/\/$/, ''));

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  });

  // Enable Global validation of incoming request bodies
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`🚀 Sautuk API is running on: http://localhost:${port}`);
}
bootstrap().catch(() => {
  console.error('Backend startup failed');
  process.exitCode = 1;
});

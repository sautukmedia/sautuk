import type { INestApplication } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createCache } from 'cache-manager';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth/auth.service';
import { CategoriesService } from './categories/categories.service';
import { MediaService } from './media/media.service';
import { PostsController } from './posts/posts.controller';
import { PostsService } from './posts/posts.service';
import { SeoController } from './seo/seo.controller';
import { TagsService } from './tags/tags.service';

describe('GET /posts status filter', () => {
  let app: INestApplication<App>;
  const findAll = jest.fn(() => Promise.resolve([]));
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PostsController],
      providers: [
        { provide: PostsService, useValue: { findAll } },
        { provide: AuthService, useValue: { validateAccessToken: jest.fn() } },
        { provide: CACHE_MANAGER, useValue: createCache() },
        JwtService,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  it('rejects an unknown status with 400 instead of failing in the database', async () => {
    await request(app.getHttpServer()).get('/posts?status=FOO').expect(400);
    expect(findAll).not.toHaveBeenCalled();
  });

  it('still serves requests without a status', async () => {
    await request(app.getHttpServer()).get('/posts').expect(200);
    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'PUBLISHED' }),
    );
  });
});

describe('deleting a post', () => {
  it('deletes by the resolved id when addressed by slug', async () => {
    const post = { id: 'post-id', slug: 'my-story', status: 'DRAFT' };
    const prisma = {
      post: {
        findUnique: jest.fn(() => Promise.resolve(post)),
        delete: jest.fn(() => Promise.resolve(post)),
      },
    };
    const service = new PostsService(
      prisma as unknown as PrismaService,
      createCache(),
    );
    await service.remove('my-story');
    expect(prisma.post.delete).toHaveBeenCalledWith({
      where: { id: 'post-id' },
    });
  });
});

describe.each([
  ['category', CategoriesService],
  ['tag', TagsService],
] as const)('renaming a %s', (model, Service) => {
  function setup() {
    const record = { id: 'x', name: 'Old name', slug: 'custom-url' };
    const delegate = {
      findUnique: jest.fn(({ where }: { where: { id?: string } }) =>
        Promise.resolve(where.id ? record : null),
      ),
      update: jest.fn(({ data }: { data: object }) =>
        Promise.resolve({ ...record, ...data }),
      ),
    };
    const service = new Service({
      [model]: delegate,
    } as unknown as PrismaService);
    return { service, delegate };
  }

  it('keeps the existing URL when only the name changes', async () => {
    const { service, delegate } = setup();
    await service.update('x', { name: 'New name' });
    expect(delegate.update).toHaveBeenCalledWith({
      where: { id: 'x' },
      data: { name: 'New name', slug: 'custom-url' },
    });
  });

  it('regenerates the URL from the name when it is explicitly cleared', async () => {
    const { service, delegate } = setup();
    await service.update('x', { name: 'New name', slug: '' });
    expect(delegate.update).toHaveBeenCalledWith({
      where: { id: 'x' },
      data: { name: 'New name', slug: 'new-name' },
    });
  });
});

describe('media library listing', () => {
  it('identifies images by their stored URL, not the original filename', async () => {
    const findMany = jest.fn<Promise<unknown[]>, [unknown]>(() =>
      Promise.resolve([]),
    );
    const service = new MediaService({
      media: { findMany },
    } as unknown as PrismaService);
    await service.listImages(undefined, 10, '');
    const where = (
      findMany.mock.calls[0][0] as {
        where: { AND: [{ OR: Record<string, unknown>[] }] };
      }
    ).where;
    expect(where.AND[0].OR).toContainEqual({
      s3Url: { endsWith: '.jpg', mode: 'insensitive' },
    });
    expect(JSON.stringify(where.AND[0])).not.toContain('filename');
  });
});

describe('SEO response caching', () => {
  const interceptors = (method: keyof SeoController) =>
    (Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      Object.getOwnPropertyDescriptor(SeoController.prototype, method)!
        .value as object,
    ) as unknown[] | undefined) ?? [];

  it('never caches the plain-text article, whose canonical header is set per request', () => {
    expect(interceptors('text')).toHaveLength(0);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, SeoController)).toBe(
      undefined,
    );
  });

  it('still caches the other public SEO routes', () => {
    for (const method of [
      'home',
      'article',
      'sitemap',
      'rss',
      'llms',
    ] as const) {
      expect(interceptors(method)).toHaveLength(1);
    }
  });
});

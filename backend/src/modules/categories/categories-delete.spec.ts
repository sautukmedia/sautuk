import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { CategoriesService } from './categories.service';

function setup({ exists = true, publishedPosts = 0 } = {}) {
  const db = {
    $queryRaw: jest.fn(() => Promise.resolve(exists ? [{ id: 'cat' }] : [])),
    post: { count: jest.fn(() => Promise.resolve(publishedPosts)) },
    category: {
      delete: jest.fn(() => Promise.resolve({ id: 'cat', name: 'Politics' })),
    },
  };
  const prisma = {
    $transaction: jest.fn((work: (tx: typeof db) => Promise<unknown>) =>
      work(db),
    ),
  };
  const cache = { clear: jest.fn(() => Promise.resolve()) };
  const service = new CategoriesService(
    prisma as unknown as PrismaService,
    cache as never,
  );
  return { service, db, cache };
}

describe('deleting a category', () => {
  it('refuses while published articles still use it, leaving it intact', async () => {
    const { service, db, cache } = setup({ publishedPosts: 3 });
    const attempt = service.remove('cat');
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('3 प्रकाशित लेख');
    expect(db.post.count).toHaveBeenCalledWith({
      where: { categoryId: 'cat', status: 'PUBLISHED' },
    });
    expect(db.category.delete).not.toHaveBeenCalled();
    expect(cache.clear).not.toHaveBeenCalled();
  });

  it('deletes a category used only by drafts or by nothing', async () => {
    const { service, db, cache } = setup({ publishedPosts: 0 });
    await expect(service.remove('cat')).resolves.toMatchObject({ id: 'cat' });
    expect(db.category.delete).toHaveBeenCalledWith({ where: { id: 'cat' } });
    expect(cache.clear).toHaveBeenCalled();
  });

  it('reports a missing category as not found', async () => {
    const { service, db } = setup({ exists: false });
    await expect(service.remove('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.category.delete).not.toHaveBeenCalled();
  });
});

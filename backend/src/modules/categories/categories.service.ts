import { hasErrorCode } from '../../common/error-code';
import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
  Inject,
  Optional,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { invalidateContentCache } from '../../common/content-cache';
import { PostStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
  ) {}

  // Helper function to slugify names (supports Unicode/Hindi characters)
  private slugify(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '') // Keep letters, marks, numbers, spaces, hyphens
      .replace(/[\s_-]+/g, '-') // Replace spaces, underscores, and hyphens with single hyphen
      .replace(/^-+|-+$/g, ''); // Trim leading/trailing hyphens
  }

  // Create Category
  async create(dto: CreateCategoryDto) {
    const name = dto.name.trim();
    if (!this.slugify(name))
      throw new BadRequestException(
        'Category name must contain letters or numbers',
      );
    const slug =
      dto.slug && dto.slug.trim() !== ''
        ? this.slugify(dto.slug)
        : this.slugify(name);
    if (!slug)
      throw new BadRequestException(
        'Category URL must contain letters or numbers',
      );

    // Check slug uniqueness
    const existing = await this.prisma.category.findUnique({
      where: { slug },
    });
    if (existing) {
      throw new ConflictException(
        `Category with slug '${slug}' already exists`,
      );
    }

    const result = await this.prisma.category
      .create({
        data: { name, slug },
      })
      .catch((error: unknown) => {
        if (hasErrorCode(error, 'P2002'))
          throw new ConflictException('Category URL already exists');
        throw error;
      });
    await invalidateContentCache(this.cache);
    return result;
  }

  // Find all Categories
  async findAll() {
    return this.prisma.category.findMany({
      orderBy: { name: 'asc' },
    });
  }

  // Find one by ID
  async findOne(id: string) {
    const category = await this.prisma.category.findUnique({
      where: { id },
    });
    if (!category) {
      throw new NotFoundException(`Category with ID '${id}' not found`);
    }
    return category;
  }

  // Update Category
  async update(id: string, dto: UpdateCategoryDto) {
    const category = await this.findOne(id);

    const name =
      dto.name !== undefined
        ? typeof dto.name === 'string'
          ? dto.name.trim()
          : ''
        : category.name;
    if (!this.slugify(name))
      throw new BadRequestException(
        'Category name must contain letters or numbers',
      );
    let slug = category.slug;

    if (dto.slug && dto.slug.trim() !== '') {
      slug = this.slugify(dto.slug);
    } else if (dto.slug !== undefined && dto.name) {
      // An explicitly cleared URL is regenerated from the name; renaming alone
      // keeps the existing URL so published links do not break.
      slug = this.slugify(dto.name);
    }
    if (!slug)
      throw new BadRequestException(
        'Category URL must contain letters or numbers',
      );

    // Check if slug conflicts with other categories
    if (slug !== category.slug) {
      const existing = await this.prisma.category.findUnique({
        where: { slug },
      });
      if (existing && existing.id !== id) {
        throw new ConflictException(
          `Category with slug '${slug}' already exists`,
        );
      }
    }

    const result = await this.prisma.category
      .update({
        where: { id },
        data: { name, slug },
      })
      .catch((error: unknown) => {
        if (hasErrorCode(error, 'P2002'))
          throw new ConflictException('Category URL already exists');
        throw error;
      });
    await invalidateContentCache(this.cache);
    return result;
  }

  // Delete Category. Published articles must have a category, so a category in
  // use by any live article cannot be deleted; drafts simply become uncategorized.
  async remove(id: string) {
    const result = await this.prisma.$transaction(async (db) => {
      // Locking the row makes concurrent writes that reference this category
      // (which take a key-share lock on it) finish first, so the count is exact.
      const locked = await db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Category" WHERE id = ${id} FOR UPDATE`;
      if (!locked.length) {
        throw new NotFoundException(`Category with ID '${id}' not found`);
      }
      const publishedCount = await db.post.count({
        where: { categoryId: id, status: PostStatus.PUBLISHED },
      });
      if (publishedCount > 0) {
        throw new ConflictException(
          `इस श्रेणी में ${publishedCount} प्रकाशित लेख हैं। श्रेणी हटाने से पहले उन लेखों को किसी अन्य श्रेणी में ले जाएँ।`,
        );
      }
      return db.category.delete({ where: { id } });
    });
    await invalidateContentCache(this.cache);
    return result;
  }
}

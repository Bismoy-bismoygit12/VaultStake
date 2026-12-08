import { Router } from 'express';
import { AdminRoleType, CmsStatus } from '@prisma/client';
import { z } from 'zod';
import { mediaStorageAdapter } from '../../adapters/media';
import { prisma } from '../../config/prisma';
import { requireAdminRole } from '../../middleware/adminAuth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { recordAdminAudit } from './admin.service';

export const adminCmsRouter = Router();

const cmsAuthRoles = [AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT];

const safeWebOrRelativeUrl = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (!val) return true;
      if (val.startsWith('/') && !val.startsWith('//')) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    'URL must be a relative path (/...) or an http(s) URL (javascript: and data: are forbidden).'
  );

// A. Homepage Management
adminCmsRouter.get('/homepage', async (_req, res, next) => {
  try {
    const config = await prisma.cmsHomepageConfig.findUnique({ where: { id: 'default' } });
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
});

adminCmsRouter.put(
  '/homepage',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      heroTitle: z.string().min(2),
      heroDescription: z.string().min(2),
      heroImageUrl: safeWebOrRelativeUrl.nullable().optional(),
      ctaText: z.string().min(1),
      ctaLink: safeWebOrRelativeUrl,
      sectionsJson: z.array(z.object({ title: z.string(), description: z.string() })),
      featuredJson: z.array(z.string()),
      statsJson: z.array(z.object({ label: z.string(), value: z.string() })),
      footerText: z.string().min(1),
    })
  ),
  async (req, res, next) => {
    try {
      const updated = await prisma.cmsHomepageConfig.upsert({
        where: { id: 'default' },
        update: req.body,
        create: { id: 'default', ...req.body },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_HOMEPAGE_CMS',
        targetType: 'CmsHomepageConfig',
        targetId: 'default',
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// B & G. Website & Legal Pages CRUD + Revision History
adminCmsRouter.get('/pages', async (req, res, next) => {
  try {
    const isLegal =
      req.query.legal === 'true' ? true : req.query.legal === 'false' ? false : undefined;
    const pages = await prisma.cmsPage.findMany({
      where: isLegal !== undefined ? { isLegal } : undefined,
      include: { revisions: { orderBy: { createdAt: 'desc' }, take: 10 } },
      orderBy: { slug: 'asc' },
    });
    res.json({ success: true, data: pages });
  } catch (err) {
    next(err);
  }
});

adminCmsRouter.post(
  '/pages',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      slug: z.string().trim().min(2).regex(/^[a-z0-9-]+$/),
      titleEn: z.string().min(1),
      titleBn: z.string().min(1),
      bodyEn: z.string().min(1),
      bodyBn: z.string().min(1),
      metaTitle: z.string().nullable().optional(),
      metaDescription: z.string().nullable().optional(),
      featuredImageUrl: z.string().nullable().optional(),
      isLegal: z.boolean().default(false),
      version: z.string().default('1.0'),
      status: z.nativeEnum(CmsStatus).default(CmsStatus.DRAFT),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        slug: string;
        titleEn: string;
        titleBn: string;
        bodyEn: string;
        bodyBn: string;
        metaTitle?: string | null;
        metaDescription?: string | null;
        featuredImageUrl?: string | null;
        isLegal: boolean;
        version: string;
        status: CmsStatus;
      };
      const page = await prisma.cmsPage.upsert({
        where: { slug: body.slug },
        update: {
          ...body,
          publishedAt: body.status === CmsStatus.PUBLISHED ? new Date() : null,
        },
        create: {
          ...body,
          publishedAt: body.status === CmsStatus.PUBLISHED ? new Date() : null,
        },
      });
      await prisma.cmsPageRevision.create({
        data: {
          pageId: page.id,
          version: page.version,
          titleEn: page.titleEn,
          titleBn: page.titleBn,
          bodyEn: page.bodyEn,
          bodyBn: page.bodyBn,
          editedByAdminId: req.adminAuth!.adminId,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPSERT_CMS_PAGE',
        targetType: 'CmsPage',
        targetId: page.slug,
        newValue: { status: page.status, version: page.version, isLegal: page.isLegal },
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: page });
    } catch (err) {
      next(err);
    }
  }
);

adminCmsRouter.delete(
  '/pages/:slug',
  requireAdminRole(...cmsAuthRoles),
  async (req, res, next) => {
    try {
      const slug = paramStr(req.params.slug);
      await prisma.cmsPage.delete({ where: { slug } });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'DELETE_CMS_PAGE',
        targetType: 'CmsPage',
        targetId: slug,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// C. Navigation Management
adminCmsRouter.get('/navigation', async (_req, res, next) => {
  try {
    const items = await prisma.cmsNavigationItem.findMany({
      orderBy: [{ location: 'asc' }, { sortOrder: 'asc' }],
    });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

adminCmsRouter.post(
  '/navigation',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      location: z.enum(['HEADER', 'FOOTER']),
      label: z.string().min(1),
      href: safeWebOrRelativeUrl,
      sortOrder: z.number().int().min(0).default(0),
      isVisible: z.boolean().default(true),
    })
  ),
  async (req, res, next) => {
    try {
      const item = await prisma.cmsNavigationItem.create({ data: req.body });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'CREATE_NAV_ITEM',
        targetType: 'CmsNavigationItem',
        targetId: item.id,
        newValue: req.body,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: item });
    } catch (err) {
      next(err);
    }
  }
);

adminCmsRouter.patch(
  '/navigation/:id',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      label: z.string().min(1).optional(),
      href: safeWebOrRelativeUrl.optional(),
      sortOrder: z.number().int().min(0).optional(),
      isVisible: z.boolean().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const item = await prisma.cmsNavigationItem.update({ where: { id }, data: req.body });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_NAV_ITEM',
        targetType: 'CmsNavigationItem',
        targetId: id,
        newValue: req.body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: item });
    } catch (err) {
      next(err);
    }
  }
);

adminCmsRouter.delete(
  '/navigation/:id',
  requireAdminRole(...cmsAuthRoles),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      await prisma.cmsNavigationItem.delete({ where: { id } });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'DELETE_NAV_ITEM',
        targetType: 'CmsNavigationItem',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// D. Media Library
adminCmsRouter.get('/media', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const mimeType = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const items = await prisma.mediaAsset.findMany({
      where: {
        ...(q ? { fileName: { contains: q, mode: 'insensitive' } } : {}),
        ...(mimeType ? { mimeType: { startsWith: mimeType } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

adminCmsRouter.post(
  '/media',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      fileName: z.string().min(1),
      mimeType: z.string().regex(/^image\/(png|jpeg|jpg|webp|svg\+xml|gif)$/, 'Only image files are supported'),
      base64Data: z.string().min(4),
      description: z.string().max(300).optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        fileName: string;
        mimeType: string;
        base64Data: string;
        description?: string;
      };
      const cleanBase64 = body.base64Data.includes(',')
        ? body.base64Data.split(',')[1]!
        : body.base64Data;
      const buffer = Buffer.from(cleanBase64, 'base64');
      if (buffer.byteLength === 0 || buffer.byteLength > 2 * 1024 * 1024) {
        throw new AppError(400, 'INVALID_FILE_SIZE', 'Image must be between 1 byte and 2 MB.');
      }
      if (body.mimeType === 'image/svg+xml') {
        const svgText = buffer.toString('utf8');
        if (/<script[\s>]|<foreignObject[\s>]|javascript:|on[a-z]+\s*=/i.test(svgText)) {
          throw new AppError(
            400,
            'UNSAFE_SVG_CONTENT',
            'SVG contains active script elements or event handlers and was rejected.'
          );
        }
      }

      const uploaded = await mediaStorageAdapter.upload({
        buffer,
        originalName: body.fileName,
        mimeType: body.mimeType,
      });

      const record = await prisma.mediaAsset.create({
        data: {
          fileName: body.fileName,
          originalName: body.fileName,
          mimeType: body.mimeType,
          sizeBytes: uploaded.sizeBytes,
          url: uploaded.url,
          storageKey: uploaded.storageKey,
          storageProvider: uploaded.provider,
          description: body.description ?? null,
          uploadedByAdminId: req.adminAuth!.adminId,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPLOAD_MEDIA_ASSET',
        targetType: 'MediaAsset',
        targetId: record.id,
        newValue: { fileName: record.fileName, sizeBytes: record.sizeBytes },
        ipAddress: req.ip,
      });

      res.status(201).json({ success: true, data: record });
    } catch (err) {
      next(err);
    }
  }
);

adminCmsRouter.patch(
  '/media/:id',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      fileName: z.string().min(1).optional(),
      description: z.string().max(300).nullable().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const updated = await prisma.mediaAsset.update({ where: { id }, data: req.body });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_MEDIA_ASSET',
        targetType: 'MediaAsset',
        targetId: id,
        newValue: req.body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminCmsRouter.delete(
  '/media/:id',
  requireAdminRole(...cmsAuthRoles),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const item = await prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
      await mediaStorageAdapter.delete(item.storageKey);
      await prisma.mediaAsset.delete({ where: { id } });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'DELETE_MEDIA_ASSET',
        targetType: 'MediaAsset',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// E. Blog Posts
adminCmsRouter.get('/blog', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status =
      typeof req.query.status === 'string' && Object.values(CmsStatus).includes(req.query.status as CmsStatus)
        ? (req.query.status as CmsStatus)
        : undefined;
    const posts = await prisma.blogPost.findMany({
      where: {
        ...(q ? { title: { contains: q, mode: 'insensitive' } } : {}),
        ...(status ? { status } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
    res.json({ success: true, data: posts });
  } catch (err) {
    next(err);
  }
});

adminCmsRouter.post(
  '/blog',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      id: z.string().uuid().optional(),
      slug: z.string().trim().min(2).regex(/^[a-z0-9-]+$/),
      title: z.string().min(2),
      excerpt: z.string().min(2),
      content: z.string().min(2),
      category: z.string().min(2),
      featuredImageUrl: safeWebOrRelativeUrl.nullable().optional(),
      authorName: z.string().min(2),
      status: z.nativeEnum(CmsStatus).default(CmsStatus.DRAFT),
      scheduledAt: z.string().nullable().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        id?: string;
        slug: string;
        title: string;
        excerpt: string;
        content: string;
        category: string;
        featuredImageUrl?: string | null;
        authorName: string;
        status: CmsStatus;
        scheduledAt?: string | null;
      };
      const data = {
        slug: body.slug,
        title: body.title,
        excerpt: body.excerpt,
        content: body.content,
        category: body.category,
        featuredImageUrl: body.featuredImageUrl ?? null,
        authorName: body.authorName,
        status: body.status,
        scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
        publishedAt: body.status === CmsStatus.PUBLISHED ? new Date() : null,
      };
      const post = body.id
        ? await prisma.blogPost.update({ where: { id: body.id }, data })
        : await prisma.blogPost.create({ data });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: body.id ? 'UPDATE_BLOG_POST' : 'CREATE_BLOG_POST',
        targetType: 'BlogPost',
        targetId: post.id,
        newValue: { slug: post.slug, status: post.status },
        ipAddress: req.ip,
      });
      res.status(body.id ? 200 : 201).json({ success: true, data: post });
    } catch (err) {
      next(err);
    }
  }
);

adminCmsRouter.delete(
  '/blog/:id',
  requireAdminRole(...cmsAuthRoles),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      await prisma.blogPost.delete({ where: { id } });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'DELETE_BLOG_POST',
        targetType: 'BlogPost',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// F. FAQs Full Management
adminCmsRouter.patch(
  '/faq/:id',
  requireAdminRole(...cmsAuthRoles),
  validateBody(
    z.object({
      category: z.string().min(2).optional(),
      questionEn: z.string().min(2).optional(),
      questionBn: z.string().min(2).optional(),
      answerEn: z.string().min(2).optional(),
      answerBn: z.string().min(2).optional(),
      sortOrder: z.number().int().min(0).optional(),
      isPublished: z.boolean().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const faq = await prisma.faqItem.update({ where: { id }, data: req.body });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_FAQ_ITEM',
        targetType: 'FaqItem',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: faq });
    } catch (err) {
      next(err);
    }
  }
);

// H. Global Website & Security Settings
adminCmsRouter.get('/settings', async (_req, res, next) => {
  try {
    const settings = await prisma.siteSettings.findUnique({ where: { id: 'default' } });
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
});

adminCmsRouter.put(
  '/settings',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      siteName: z.string().min(2).optional(),
      logoUrl: safeWebOrRelativeUrl.nullable().optional(),
      faviconUrl: safeWebOrRelativeUrl.nullable().optional(),
      contactEmail: z.string().email().optional(),
      socialLinksJson: z.record(safeWebOrRelativeUrl).optional(),
      footerInfo: z.string().min(2).optional(),
      maintenanceNotice: z.string().nullable().optional(),
      maintenanceEnabled: z.boolean().optional(),
      seoTitleDefault: z.string().min(2).optional(),
      seoDescriptionDefault: z.string().min(2).optional(),
      sessionTtlMinutes: z.number().int().min(15).max(1440).optional(),
      requireAdmin2fa: z.boolean().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const updated = await prisma.siteSettings.upsert({
        where: { id: 'default' },
        update: req.body,
        create: {
          id: 'default',
          siteName: req.body.siteName ?? 'MyloraStake',
          contactEmail: req.body.contactEmail ?? 'support@mylorastake.com',
          socialLinksJson: req.body.socialLinksJson ?? {},
          footerInfo: req.body.footerInfo ?? '© 2026 MyloraStake',
          seoTitleDefault: req.body.seoTitleDefault ?? 'MyloraStake',
          seoDescriptionDefault: req.body.seoDescriptionDefault ?? 'MyloraStake Staking Platform',
          ...req.body,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_SITE_SETTINGS',
        targetType: 'SiteSettings',
        targetId: 'default',
        newValue: req.body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

import { Controller, Get, Injectable, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { Db, Tx } from './db';
import { Api, bad, C, Ctx, notFound } from './http';

/** STORAGE_DRIVER=db (افتراضي، الصور داخل PostgreSQL ومشمولة بالنسخ الاحتياطي) أو s3 لأي خدمة متوافقة */
@Injectable()
export class Storage {
  private driver = process.env.STORAGE_DRIVER ?? 'db';
  private bucket = process.env.S3_BUCKET ?? '';
  private s3 = this.driver === 's3' ? new S3Client({
    endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION ?? 'auto', forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' },
  }) : null;
  private cache = new Map<string, Buffer>();
  constructor(private db: Db) {}

  async saveImage(tx: Tx, orgId: string, input: Buffer): Promise<string> {
    let out: Buffer;
    try { out = await sharp(input, { limitInputPixels: 50_000_000 }).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(); }
    catch { throw bad('BAD_IMAGE', 'الملف ليس صورة صالحة', 'This file is not a valid image'); }
    let storageKey: string | null = null;
    if (this.s3) {
      storageKey = `${orgId}/${randomUUID()}.webp`;
      await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: storageKey, Body: out, ContentType: 'image/webp' }));
    }
    const a = await tx.fileAsset.create({ data: { mime: 'image/webp', size: out.length, storageKey, data: storageKey ? null : new Uint8Array(out) } });
    return a.id;
  }
  async read(id: string, width?: number): Promise<Buffer | null> {
    const key = `${id}@${width ?? 0}`;
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit; }
    const a = await this.db.client.fileAsset.findUnique({ where: { id } });
    if (!a) return null;
    let buf: Buffer;
    if (a.storageKey && this.s3) buf = Buffer.from(await (await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: a.storageKey }))).Body!.transformToByteArray());
    else if (a.data) buf = Buffer.from(a.data); else return null;
    if (width) buf = await sharp(buf).resize(width, width, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    this.cache.set(key, buf);
    if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value!);
    return buf;
  }
  async removeObject(key: string) { if (this.s3) await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); }
}

const WIDTHS = [160, 400, 800];
@Controller('files')
export class FilesController {
  constructor(private db: Db, private storage: Storage) {}
  @Api(['products.create', 'products.edit', 'settings.manage'], 'رفع صورة (multipart: file)')
  @Post() @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async upload(@C() c: Ctx, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw bad('NO_FILE', 'اختر ملفاً', 'Choose a file');
    return { id: await this.db.tenant(c.orgId, (tx) => this.storage.saveImage(tx, c.orgId, file.buffer)) };
  }
  @Api('public', 'قراءة صورة. w = 160 | 400 | 800')
  @Get(':id')
  async get(@Param('id') id: string, @Query('w') w: string, @Res() res: Response) {
    const buf = await this.storage.read(id, WIDTHS.includes(Number(w)) ? Number(w) : undefined);
    if (!buf) throw notFound();
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' }).send(buf);
  }
}

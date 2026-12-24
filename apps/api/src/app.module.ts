import { Controller, Get, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminController, PlatformController } from './admin';
import { AuthController, OrgService } from './auth';
import { CatalogController, CatalogService } from './catalog';
import { CrmController } from './crm';
import { Db } from './db';
import { DemoSeeder } from './demo';
import { AccessGuard, Api, ErrorFilter } from './http';
import { InventoryController } from './inventory';
import { OrdersController, OrdersService } from './orders';
import { PurchasesController } from './purchases';
import { Realtime } from './realtime';
import { ReportsController } from './reports';
import { SalesController, SalesService } from './sales';
import { FilesController, Storage } from './storage';
import { StorefrontController } from './storefront';

@Controller('health')
class HealthController { constructor(private db: Db) {} @Api('public', 'فحص الجاهزية') @Get() async get() { await this.db.client.$queryRaw`SELECT 1`; return { ok: true }; } }

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: Number(process.env.API_RATE ?? 600) }])],
  controllers: [HealthController, AuthController, FilesController, CatalogController, InventoryController, SalesController, OrdersController, PurchasesController, CrmController, ReportsController, AdminController, PlatformController, StorefrontController],
  providers: [Db, Storage, CatalogService, SalesService, OrdersService, OrgService, DemoSeeder, Realtime, { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_GUARD, useClass: AccessGuard }, { provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}

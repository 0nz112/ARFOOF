# Outside services and hardware

Nothing here is needed for Phase 1. Prices are not listed because they change; check each provider.

| Service | Used for | Phase | Notes |
| --- | --- | --- | --- |
| Hosting (Railway or a Linux server) | Running everything | Launch | Needs PostgreSQL 16 and Redis 7 |
| A domain | `<shop>.yourdomain` | 2 | Needs a wildcard DNS record and a wildcard certificate |
| S3-compatible storage (Cloudflare R2) | Product images, backups | 3 and 7 | Keep backups in a separate account |
| Barcode databases | Filling in product names | 3 | Open Food Facts and Open Beauty Facts are open. UPCitemdb and Barcode Lookup need an account. Coverage of Iraqi goods is unknown and must be measured |
| Cloudflare for SaaS or similar | Merchants' own domains | 6 | |
| WhatsApp Business Platform | Cart reminders | 6 | Optional. Manual sharing needs no account. Needs business verification by Meta |
| Error tracking | Finding faults | 7 | |

| Hardware | Depends on |
| --- | --- |
| Receipt printers, 58 and 80 mm | Browser printing works everywhere with a print dialog. Silent printing needs a local program such as QZ Tray |
| Cash drawer | Opens through the printer, so it also needs the local program |
| USB and Bluetooth scanners | Work as keyboards |
| Phone camera scanning | Needs HTTPS. The torch does not work on every phone |
| Label printers | Arabic text and barcode sharpness must be tested on the actual model |

Before Phase 3, choose one receipt printer, one label printer and one scanner that your merchants really buy, so testing uses real devices.

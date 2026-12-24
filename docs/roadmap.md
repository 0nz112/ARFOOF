# Status

`[x]` works and is tested. `[~]` partly done. `[ ]` not started.

## Works now

- [x] **Platform admin:** plans, merchants, payments, renewals, free days, suspension, authenticator sign-in
- [x] **Isolation, permissions, tamper-evident log**
- [x] **Setup wizard**, opened at an owner's first sign-in: business type, look, store template, delivery fees. It prepares tools, empty categories and tables for the chosen trade
- [x] **Five looks** (Pulse, Olive, Orbit, Neon, Glass) shared by the till, the dashboard and a matching store template
- [x] **Restaurants and cafes:** tables with open bills, moving a bill, dine in and takeaway, kitchen tickets and screen, priced add-ons at the till and online
- [x] **Clothes and accessories:** colour and size table, with stock and a barcode for each option
- [x] **Electronics:** serial and IMEI numbers from receiving to sale and return, warranty on receipts, warranty lookup
- [x] **Expiry dates:** batches, earliest sold first, expired goods never sold, warnings and write-off
- [x] **Products:** options, offers, photos, categories, barcode lookup (own catalogue, then open databases), in-store barcodes, label printing, Excel/CSV import, export, archive and restore, bulk changes, plan limit
- [x] **Stock:** receiving, suppliers and debts, corrections, damage, full movement history, weighted average cost
- [x] **POS:** USB and camera scanning, discounts, manager PIN approval, held sales, receipts, full and partial returns, shifts with blind count, cash movements, adding a product from an unknown barcode, receipts that can be scanned to find the sale, installable, limited offline selling
- [x] **Online store:** 26 templates (three for each trade and one for each look), search, filters, cart, cash on delivery, delivery areas, order tracking, installable per shop, English and Arabic
- [x] **Orders:** live alert with sound, all steps, stock reservation, cash collection, returns, WhatsApp and phone links
- [x] **Accounting:** automatic double-entry posting, profit and loss, expenses, supplier debts, stock value, best sellers, staff sales, visits
- [x] **Encrypted nightly backup, restored and checked each time;** one-command server install

## Not verified

- The Docker images were not built here, because Docker Hub was unreachable. Each build step was run outside Docker with the same files, and the web server configuration was validated.
- `deploy/install.sh` has not been run on a real server.
- Receipt, label and cash-drawer behaviour on real printers; scanning on real phones and scanners.
- Open Food Facts lookups were not made from here, because the network blocks them. A failed lookup only means no suggestion.
- S3 storage has not been tried against a real provider. The default is a folder on the server.
- CI has not run on GitHub.
- No load test, outside security review or accountant review.

## Not built yet

- [ ] Abandoned cart tracking and reminders
- [ ] Merchants' own domains: the resolver and automatic certificates are ready, but there is no screen to add and verify one
- [ ] Renewal reminders and other background jobs; "forgot password" email; push notifications
- [ ] Recipes that use up ingredients (database ready), splitting a bill, sending different dishes to different kitchen printers, reservations
- [ ] Exchanging an item in one step (today: a return, then a sale), repair jobs, barcodes from weighing scales
- [ ] Card payments and customer credit at the till
- [ ] More than one branch or warehouse, and transfers, in the screens (database ready)
- [ ] Editing an order after it is placed; wishlist; customer list screen
- [ ] QR codes other than the store's; scan counts
- [ ] Two-step sign-in for merchants; security alert screen; closing accounting periods; editing the chart of accounts
- [ ] Admin screens for per-merchant limits, feature switches, staff accounts, resource use and system health
- [ ] Restoring one merchant from a backup without the others

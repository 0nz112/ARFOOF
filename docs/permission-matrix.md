# Permission matrix

Generated from `packages/permissions` by `pnpm docs:matrix`. The server checks every permission; hiding a button is only a courtesy.

The **owner** is not a role. An owner holds every permission, and only the platform can assign or reset one. Merchants can edit the roles below and add their own. Nobody can grant a permission they do not hold.

## Merchant roles at the start

| Permission | Sensitive | Owner | General manager | Cashier | Kitchen | Inventory manager | Accountant | Online order manager | Store content manager |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `products.view` |  | ✓ | ✓ | ✓ |  | ✓ | ✓ | ✓ | ✓ |
| `products.create` |  | ✓ | ✓ |  |  | ✓ |  |  | ✓ |
| `products.edit` |  | ✓ | ✓ |  |  | ✓ |  |  | ✓ |
| `products.delete` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `products.view_cost` | yes | ✓ | ✓ |  |  | ✓ | ✓ |  |  |
| `products.edit_price` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `inventory.view` |  | ✓ | ✓ |  |  | ✓ | ✓ | ✓ |  |
| `inventory.manage` | yes | ✓ | ✓ |  |  | ✓ |  |  |  |
| `sales.create` |  | ✓ | ✓ | ✓ |  |  |  |  |  |
| `sales.discount` |  | ✓ | ✓ | ✓ |  |  |  |  |  |
| `sales.return` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `sales.cancel` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `receipts.print` |  | ✓ | ✓ | ✓ |  |  |  | ✓ |  |
| `receipts.reprint` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `shifts.open` |  | ✓ | ✓ | ✓ |  |  |  |  |  |
| `shifts.close` |  | ✓ | ✓ | ✓ |  |  |  |  |  |
| `shifts.view_all` | yes | ✓ | ✓ |  |  |  | ✓ |  |  |
| `cash.expense` | yes | ✓ | ✓ |  |  |  | ✓ |  |  |
| `cash.withdraw` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `finance.view_reports` | yes | ✓ | ✓ |  |  |  | ✓ |  |  |
| `finance.manage` | yes | ✓ |  |  |  |  | ✓ |  |  |
| `kitchen.manage` |  | ✓ | ✓ | ✓ | ✓ |  |  |  |  |
| `orders.view` |  | ✓ | ✓ |  |  |  | ✓ | ✓ |  |
| `orders.manage` |  | ✓ | ✓ |  |  |  |  | ✓ |  |
| `customers.view` |  | ✓ | ✓ | ✓ |  |  | ✓ | ✓ |  |
| `customers.manage` |  | ✓ | ✓ | ✓ |  |  |  | ✓ |  |
| `employees.view` |  | ✓ | ✓ |  |  |  |  |  |  |
| `employees.manage` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `store.design` |  | ✓ | ✓ |  |  |  |  |  | ✓ |
| `settings.manage` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `data.export` | yes | ✓ | ✓ |  |  |  | ✓ |  |  |
| `audit.view` | yes | ✓ | ✓ |  |  |  |  |  |  |
| `approvals.decide` | yes | ✓ | ✓ |  |  |  |  |  |  |

## Platform staff

A separate system with separate accounts, sessions and a separate database login. Two-step sign-in is mandatory.

| Permission | super_admin | billing | support |
| --- | --- | --- | --- |
| `tenants.view` | ✓ | ✓ | ✓ |
| `tenants.create` | ✓ |  |  |
| `tenants.manage` | ✓ |  |  |
| `tenants.support` | ✓ |  | ✓ |
| `plans.manage` | ✓ |  |  |
| `billing.record` | ✓ | ✓ |  |
| `audit.view` | ✓ |  |  |

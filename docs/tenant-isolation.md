# Tenant isolation

One merchant must never see or change another's data. Five layers each enforce this without relying on the others.

1. **The session decides the merchant.** It comes from the server's session record. An id sent in a URL, body, header or `Host` is ignored.
2. **Every query runs inside one merchant.** `withTenant` sets `app.tenant_id` for a single transaction, so a pooled connection cannot carry it into the next request.
3. **Row level security.** It is forced on every merchant table. Without a merchant set, every table is empty.
4. **Composite foreign keys.** A record cannot point at another merchant's record, even with a correct id.
5. **Limited database logins.** `app_tenant` and `app_platform` are not superusers, cannot bypass row security, and cannot become the owner. The API refuses to start with any other login.

## Super Admin

`app_platform` has **no permission at all** on products, customers, orders, sales, stock, accounting, employees or a merchant's audit log. It can manage subscriptions and call five narrow functions: create a merchant's workspace, reset the owner's password, end sessions, count usage, and add a note to the merchant's log. Each change is recorded with the staff member, and merchants see suspensions, renewals and resets in their own activity log.

## Functions that cross the boundary

These run before a merchant is known. Each returns only ids: `auth_tenant_by_slug`, `auth_session` and `resolve_domain` (verified hostnames only).

## Proof

`tests/security/isolation.test.ts` and `tests/api/api.test.ts` attack the system from both sides: SQL and HTTP. To confirm that the tests notice a hole, three were made on purpose: a policy that lets everything through, one table left unprotected, and an unscoped count. Each made the tests fail.

## Files, live updates, offline data and the public store

- Photos are stored under `tenants/<id>/`; the database refuses any other path. They are addressed by a random id and contain nothing private.
- Live updates read the merchant's own notifications inside the same row security as everything else.
- The till keeps its price list and unsent sales in that browser only, tied to the signed-in person, for at most 12 hours, and erases them at sign-out.
- The public store finds the shop by its code or a verified hostname. It selects each public field by name, so cost, suppliers, stock counts and staff cannot appear.

## Still to come

Background jobs do not exist yet and will need their own tests.

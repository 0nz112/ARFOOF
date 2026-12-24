// Writes docs/permission-matrix.md from the code, so the document cannot drift: pnpm db:erd && pnpm docs:matrix
import { writeFile } from 'node:fs/promises'
import { ALL_PERMISSIONS, DEFAULT_ROLES, isSensitive, PLATFORM_PERMISSIONS } from '../src/index.ts'

const row = (cells: string[]) => `| ${cells.join(' | ')} |\n`
let out = '# Permission matrix\n\nGenerated from `packages/permissions` by `pnpm docs:matrix`. The server checks every permission; hiding a button is only a courtesy.\n\n'
out += 'The **owner** is not a role. An owner holds every permission, and only the platform can assign or reset one. Merchants can edit the roles below and add their own. Nobody can grant a permission they do not hold.\n\n## Merchant roles at the start\n\n'
out += row(['Permission', 'Sensitive', 'Owner', ...DEFAULT_ROLES.map((r) => r.nameEn)]) + row(Array.from({ length: DEFAULT_ROLES.length + 3 }, () => '---'))
for (const p of ALL_PERMISSIONS) out += row([`\`${p}\``, isSensitive(p) ? 'yes' : '', '✓', ...DEFAULT_ROLES.map((r) => (r.permissions.includes(p) ? '✓' : ''))])
const roles = Object.entries(PLATFORM_PERMISSIONS)
out += '\n## Platform staff\n\nA separate system with separate accounts, sessions and a separate database login. Two-step sign-in is mandatory.\n\n' + row(['Permission', ...roles.map(([k]) => k)]) + row(['---', ...roles.map(() => '---')])
for (const p of PLATFORM_PERMISSIONS.super_admin) out += row([`\`${p}\``, ...roles.map(([, list]) => ((list as readonly string[]).includes(p) ? '✓' : ''))])
await writeFile(new URL('../../../docs/permission-matrix.md', import.meta.url), out)

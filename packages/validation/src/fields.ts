import { normalizePhone } from '@platform/localization'
import { z } from 'zod'

export const id = z.uuid()
export const text = (min: number, max: number) => z.string().trim().min(min).max(max)
export const phone = z.string().max(40).transform((value, ctx) => {
  const normalized = normalizePhone(value)
  if (!normalized) { ctx.addIssue({ code: 'custom', message: 'invalid_phone' }); return z.NEVER }
  return normalized
})
/** A form sends an empty string for "not given"; the API stores null. */
export const optional = <T extends z.ZodType>(schema: T) =>
  // Not a union: a union hides which rule the value broke.
  z.preprocess((v) => (v === '' ? null : v), schema.nullable()).default(null as never) as unknown as z.ZodDefault<z.ZodType<z.output<T> | null, z.input<T> | '' | null>>

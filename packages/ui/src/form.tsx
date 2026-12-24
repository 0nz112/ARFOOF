'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { messages, type MessageKey } from '@platform/localization'
import type { z } from '@platform/validation'
import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { useForm, type DefaultValues, type FieldValues, type Resolver, type UseFormReturn } from 'react-hook-form'
import { Failure } from './api.ts'
import { useUi } from './context.tsx'

export type Form = UseFormReturn<FieldValues>
/**
 * A form checked by the same schema the API uses. Problems the server finds are shown on the field they belong to.
 * `save` receives the checked values; returning normally means it worked.
 */
export function useSchemaForm<S extends z.ZodType>(schema: S, defaults: z.input<S>, save: (values: z.output<S>) => Promise<void>): { form: Form; submit: (e?: React.BaseSyntheticEvent) => Promise<void>; busy: boolean } {
  const { fail } = useUi()
  const form = useForm<FieldValues>({ defaultValues: defaults as DefaultValues<FieldValues>, resolver: zodResolver(schema as never) as unknown as Resolver<FieldValues> })
  const submit = form.handleSubmit(async (values) => {
    try { await save(values as z.output<S>) } catch (error) {
      if (error instanceof Failure) for (const [name, message] of Object.entries(error.fields)) form.setError(name, { message })
      fail(error)
    }
  })
  return { form, submit, busy: form.formState.isSubmitting }
}

interface Common { form: Form; name: string; label: string; hint?: string }
function useField({ form, name, hint }: Common) {
  const { t } = useUi(), id = useId(), error = form.getFieldState(name, form.formState).error, value: unknown = form.getValues(name)
  const key = `field.${typeof error?.message === 'string' ? error.message : ''}`
  const text = error && t(key in messages.ar ? (key as MessageKey) : value === '' || value === undefined || value === null ? 'field.required' : 'field.invalid')
  const describedBy = [hint && `${id}-hint`, text && `${id}-error`].filter(Boolean).join(' ') || undefined
  return { id, text, input: { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy, ...form.register(name) } }
}
function Frame({ id, label, hint, error, optional, children }: { id: string; label: string; hint?: string; error?: string; optional?: boolean; children: ReactNode }) {
  const { t } = useUi()
  return <div><label htmlFor={id} className="mb-1 block font-medium">{label}{optional && <span className="font-normal text-muted"> ({t('common.optional')})</span>}</label>{children}
    {hint && <p id={`${id}-hint`} className="mt-1 text-[0.87rem] text-muted">{hint}</p>}{error && <p id={`${id}-error`} className="mt-1 text-[0.87rem] font-medium text-bad">{error}</p>}</div>
}
/** `code` is for values that are always Latin and read left to right, whatever the page language. */
export function Input({ form, name, label, hint, optional, code, ...props }: Common & { optional?: boolean; code?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'form' | 'name'>) {
  const f = useField({ form, name, label, hint }), { locale } = useUi()
  return <Frame id={f.id} label={label} hint={hint} error={f.text} optional={optional}><input {...props} {...f.input} {...(code && { dir: 'ltr', autoCapitalize: 'none', spellCheck: false })} className={`control ${code && locale === 'ar' ? 'text-right' : ''}`} /></Frame>
}
export function Select({ form, name, label, hint, optional, children, ...props }: Common & { optional?: boolean } & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'form' | 'name'>) {
  const f = useField({ form, name, label, hint })
  return <Frame id={f.id} label={label} hint={hint} error={f.text} optional={optional}><select {...props} {...f.input} className="control">{children}</select></Frame>
}
export function TextArea({ form, name, label, hint, optional, ...props }: Common & { optional?: boolean } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'form' | 'name'>) {
  const f = useField({ form, name, label, hint })
  return <Frame id={f.id} label={label} hint={hint} error={f.text} optional={optional}><textarea rows={3} {...props} {...f.input} className="control" /></Frame>
}
export function Checkbox({ form, name, label }: Common) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-3"><input type="checkbox" className="size-5 accent-[var(--brand)]" {...form.register(name)} />{label}</label>
}
/** Several choices saved as a list of ids. */
export function CheckList({ form, name, label, options }: Common & { options: { value: string; label: string; note?: string; disabled?: boolean }[] }) {
  const f = useField({ form, name, label })
  return <fieldset aria-describedby={f.text ? `${f.id}-error` : undefined}><legend className="mb-1 font-medium">{label}</legend>
    <div className="grid gap-x-4 sm:grid-cols-2">{options.map((o) => <label key={o.value} className={`flex min-h-11 items-center gap-3 ${o.disabled ? 'text-muted' : 'cursor-pointer'}`}><input type="checkbox" value={o.value} disabled={o.disabled} className="size-5 shrink-0 accent-[var(--brand)]" {...form.register(name)} /><span>{o.label}{' ' /* without a space Arabic letters would join the next word */}{o.note && <span className="ms-1 text-[0.85rem] text-warn">{o.note}</span>}</span></label>)}</div>
    {f.text && <p id={`${f.id}-error`} className="mt-1 text-[0.87rem] font-medium text-bad">{f.text}</p>}</fieldset>
}

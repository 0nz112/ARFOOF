'use client'
import { readBarcode } from '@platform/commerce'
import bwipjs from 'bwip-js/browser'
import { Flashlight } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useUi } from './context.tsx'
import { Dialog } from './dialog.tsx'
import { Button } from './parts.tsx'

const svg = (options: Parameters<typeof bwipjs.toSVG>[0]) => { try { return bwipjs.toSVG(options) } catch { return null } }
export const barcodeSvg = (code: string): string | null => { const kind = readBarcode(code)?.symbology; return kind ? svg({ bcid: kind, text: code, scale: 3, height: 11, includetext: true, textxalign: 'center', paddingwidth: 3 }) : null }
export const qrSvg = (text: string): string | null => svg({ bcid: 'qrcode', text, scale: 4, paddingwidth: 4, paddingheight: 4 })
/** A real, machine-readable code. The markup comes from the generator library, never from anything a person typed. */
export function Code({ markup, label, className = '' }: { markup: string | null; label: string; className?: string }) {
  const src = useMemo(() => markup && `data:image/svg+xml;utf8,${encodeURIComponent(markup)}`, [markup])
  return src ? <img src={src} alt={label} className={className} /> : null
}
export function download(name: string, content: string, type: string) {
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([content], { type })); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Prints one part of the page: the last element marked `print-area` that is showing. It is copied to the top of the
 * document first, so long receipts and reports run over as many pages as they need instead of being cut off.
 */
export function printArea() {
  const source = [...document.querySelectorAll<HTMLElement>('.print-area')].filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').at(-1); if (!source) return
  const root = document.createElement('div'); root.id = 'print-root'; root.append(source.cloneNode(true)); document.body.append(root); document.body.classList.add('printing')
  const done = () => { root.remove(); document.body.classList.remove('printing') }
  window.addEventListener('afterprint', done, { once: true }); window.print()
}

let audio: AudioContext | undefined
/** Short tones made in the browser. Browsers stay silent until the person has touched the page once. */
export function beep(kind: 'ok' | 'bad' | 'order') {
  try {
    audio ??= new AudioContext()
    for (const [i, f] of ({ ok: [1200], bad: [300, 220], order: [880, 1175, 1568] })[kind].entries()) { const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.14; o.frequency.value = f; g.gain.setValueAtTime(0.12, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.13); o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.14) }
  } catch { /* no sound available */ }
}

/** Camera scanning. `keepOpen` keeps reading, ignoring the same code for a moment so one item is not added twice. */
export function Scanner({ onCode, onClose, keepOpen = false }: { onCode(code: string): void; onClose(): void; keepOpen?: boolean }) {
  const { t } = useUi(), video = useRef<HTMLVideoElement>(null), [problem, setProblem] = useState<'denied' | 'none' | null>(null), [typed, setTyped] = useState(''), [track, setTrack] = useState<MediaStreamTrack | null>(null), [light, setLight] = useState(false)
  const handler = useRef(onCode); useEffect(() => { handler.current = onCode })
  useEffect(() => {
    let stop: (() => void) | undefined, cancelled = false, last = '', lastAt = 0
    void (async () => {
      try {
        if (!navigator.mediaDevices) { setProblem('none'); return }
        const { BrowserMultiFormatReader } = await import('@zxing/browser')
        const controls = await new BrowserMultiFormatReader().decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }, video.current!, (result) => {
          const code = result?.getText(); if (!code || (code === last && Date.now() - lastAt < 1800)) return
          last = code; lastAt = Date.now(); beep('ok'); try { navigator.vibrate(60) } catch { /* not supported */ } handler.current(code)
        })
        if (cancelled) { controls.stop(); return }
        stop = () => controls.stop(); setTrack((video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0] ?? null)
      } catch (e) { if (!cancelled) setProblem(e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'none') }
    })()
    return () => { cancelled = true; stop?.() } // the camera is off as soon as this closes
  }, [])
  const torch = track && 'torch' in track.getCapabilities()
  return <Dialog title={t('scan.title')} help={problem ? undefined : t('scan.help')} onClose={onClose}>
    {problem ? <p role="alert" className="font-medium text-bad">{t(`scan.${problem}`)}</p> : <div className="relative overflow-hidden rounded-control bg-black"><video ref={video} muted playsInline className="aspect-[4/3] w-full object-cover" /><div aria-hidden className="pointer-events-none absolute inset-x-[12%] inset-y-[32%] border-2 border-brand" />
      {torch && <button type="button" aria-label={t('scan.torch')} aria-pressed={light} onClick={() => { void track.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] }); setLight(!light) }} className="absolute bottom-2 end-2 flex size-11 items-center justify-center rounded-control bg-black/60 text-white"><Flashlight size={20} aria-hidden /></button>}</div>}
    <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (typed.trim()) { onCode(typed.trim()); setTyped('') } }}><input dir="ltr" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t('scan.type')} placeholder={t('scan.type')} className="control" /><Button type="submit">{t('common.add')}</Button></form>
    {keepOpen && <Button className="mt-3 w-full" onClick={onClose}>{t('common.close')}</Button>}</Dialog>
}

'use client';
import { useEffect, useRef, useState } from 'react';
import { chime } from '@/lib/realtime';
import { useUi } from '@/lib/ui';
import { Dialog } from './ui';

/** قارئ HID ‏(USB/Bluetooth): أحرف سريعة متتالية تنتهي بـ Enter، يعمل حتى دون تركيز على حقل */
export function useHidScanner(onCode: (code: string) => void, enabled = true) {
  const cb = useRef(onCode); cb.current = onCode;
  useEffect(() => {
    if (!enabled) return; let buf = '', last = 0;
    const f = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement; if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('[role=dialog],[role=alertdialog]')) return;
      const now = e.timeStamp; if (now - last > 80) buf = ''; last = now;
      if (e.key === 'Enter' && buf.length >= 3) { e.preventDefault(); const c = buf; buf = ''; cb.current(c); } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) buf += /^Digit\d$|^Numpad\d$/.test(e.code) && !e.shiftKey ? e.code.slice(-1) : e.key;
    };
    window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true);
  }, [enabled]);
}
/** قراءة الباركود بكاميرا الهاتف أو التابلت (تحتاج HTTPS) */
export function CameraScanner({ open, onClose, onCode, keepOpen }: { open: boolean; onClose: () => void; onCode: (c: string) => void; keepOpen?: boolean }) {
  const { t } = useUi(); const video = useRef<HTMLVideoElement>(null); const [err, setErr] = useState(''), [last, setLast] = useState(''); const cb = useRef(onCode); cb.current = onCode;
  useEffect(() => {
    if (!open) return; let stop: (() => void) | undefined, dead = false, seen = '', at = 0; setErr(''); setLast('');
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
        const hints = new Map<any, any>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE]], [DecodeHintType.TRY_HARDER, true]]);
        if (dead || !video.current) return;
        const c = await new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 }).decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }, video.current, (r) => { if (!r) return; const x = r.getText(), now = Date.now(); if (x === seen && now - at < 1800) return; seen = x; at = now; chime('scan'); setLast(x); cb.current(x); if (!keepOpen) onClose(); });
        stop = () => c.stop(); if (dead) stop();
      } catch (e: any) { setErr(e?.name === 'NotAllowedError' ? 'denied' : 'none'); }
    })();
    return () => { dead = true; stop?.(); };
  }, [open]); // eslint-disable-line
  return <Dialog open={open} onClose={onClose} title={t('قراءة الباركود بالكاميرا', 'Scan with camera')}>
    {err ? <p className="py-6 text-center text-muted">{err === 'denied' ? t('اسمح للموقع باستخدام الكاميرا من إعدادات المتصفح ثم أعد المحاولة.', 'Allow camera access in your browser settings, then try again.') : t('لا توجد كاميرا متاحة. يمكنك كتابة رقم الباركود في حقل البحث.', 'No camera available. You can type the barcode in the search box.')}</p>
      : <div className="relative overflow-hidden rounded-xl bg-black"><video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline /><div aria-hidden className="absolute inset-x-8 top-1/2 h-0.5 bg-tag" /></div>}
    {last && <p className="num mt-3 text-center text-lg font-semibold" dir="ltr">{last}</p>}
  </Dialog>;
}

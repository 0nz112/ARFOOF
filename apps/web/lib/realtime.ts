'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';

let sock: Socket | null = null, users = 0;
/** اتصال واحد مشترك لكل الصفحة، ويعيد الاتصال ثم يجلب ما فاته */
export function useRealtime(handlers: Record<string, (d: any) => void>, onStatus?: (up: boolean) => void) {
  const h = useRef(handlers), st = useRef(onStatus); h.current = handlers; st.current = onStatus;
  useEffect(() => {
    sock ??= io({ path: '/api/ws', transports: ['websocket'], reconnectionDelayMax: 5000 }); users++;
    const s = sock, fns = Object.keys(h.current).map((k) => [k, (d: any) => h.current[k]?.(d)] as const);
    const up = () => st.current?.(true), down = () => st.current?.(false);
    fns.forEach(([k, f]) => s.on(k, f)); s.on('connect', up); s.on('disconnect', down); if (s.connected) up();
    return () => { fns.forEach(([k, f]) => s.off(k, f)); s.off('connect', up); s.off('disconnect', down); if (--users === 0) { s.close(); sock = null; } };
  }, []);
}
/** يحدّث استعلامات الإدارة عند أي تغيير */
export function useLiveQueries() {
  const qc = useQueryClient(); const inv = (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  useRealtime({ 'order.new': () => inv('orders', 'dashboard', 'notifications', 'order-count'), 'order.updated': () => inv('orders', 'order', 'dashboard', 'order-count'), sale: () => inv('sales', 'dashboard', 'reports', 'shifts'), stock: () => inv('inventory', 'products', 'dashboard', 'movements'), catalog: () => inv('products', 'categories', 'inventory'), notification: () => inv('notifications'), settings: () => inv('me') }, (up) => up && inv('orders', 'notifications', 'order-count'));
}
let ctx: AudioContext | null = null;
export function chime(kind: 'order' | 'scan' | 'error' = 'order') {
  try {
    ctx ??= new AudioContext(); void ctx.resume();
    const notes = kind === 'order' ? [[784, 0], [988, 0.16], [1319, 0.32]] : kind === 'scan' ? [[1568, 0]] : [[220, 0], [196, 0.12]];
    for (const [f, at] of notes) { const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at, len = kind === 'order' ? 0.35 : 0.08; o.frequency.value = f; o.type = kind === 'error' ? 'square' : 'sine'; g.gain.setValueAtTime(kind === 'order' ? 0.25 : 0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + len); o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len); }
  } catch { /* المتصفح يمنع الصوت قبل أول لمسة */ }
}
export const soundOn = () => { try { return localStorage.getItem('order-sound') !== 'off'; } catch { return true; } };
export const setSound = (on: boolean) => { try { localStorage.setItem('order-sound', on ? 'on' : 'off'); } catch { /* تجاهل */ } };

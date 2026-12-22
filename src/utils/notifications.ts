import type { PushPreferences } from '../types/trading';

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export function getBrowserNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as NotificationPermissionState;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result as NotificationPermissionState;
  } catch {
    return 'denied';
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return reg;
  } catch {
    return null;
  }
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeToWebPush(
  prefs: PushPreferences
): Promise<{
  ok: boolean;
  permission: NotificationPermissionState;
  subscribed: boolean;
  message: string;
}> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      permission: getBrowserNotificationPermission(),
      subscribed: false,
      message: 'Pelayar ini tidak menyokong Web Push. Makluman dalam aplikasi masih aktif.',
    };
  }

  const permission = await requestBrowserNotificationPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      subscribed: false,
      message:
        permission === 'denied'
          ? 'Kebenaran notifikasi disekat oleh pelayar. Buka tetapan laman untuk benarkan semula.'
          : 'Kebenaran notifikasi belum diberikan.',
    };
  }

  try {
    const reg = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready);
    await navigator.serviceWorker.ready;

    const keyRes = await fetch('/api/push/vapid-public-key');
    if (!keyRes.ok) {
      throw new Error(`HTTP ${keyRes.status}`);
    }
    const { publicKey } = (await keyRes.json()) as { publicKey: string };
    if (!publicKey) {
      throw new Error('Kunci VAPID tiada');
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const subRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        tiers: prefs.tiers,
      }),
    });
    if (!subRes.ok) {
      throw new Error(`HTTP ${subRes.status}`);
    }

    return {
      ok: true,
      permission: 'granted',
      subscribed: true,
      message: 'Push Notification aktif! Anda akan menerima notifikasi walaupun tab ditutup.',
    };
  } catch (err) {
    return {
      ok: false,
      permission,
      subscribed: false,
      message: `Gagal mendaftar Web Push (${(err as Error).message}). Makluman dalam aplikasi masih aktif.`,
    };
  }
}

export async function updatePushTierPreferences(prefs: PushPreferences): Promise<boolean> {
  const sub = await getExistingPushSubscription();
  if (!sub) return false;
  try {
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        tiers: prefs.tiers,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function unsubscribeFromWebPush(): Promise<boolean> {
  const sub = await getExistingPushSubscription();
  if (!sub) return true;
  try {
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    await sub.unsubscribe();
    return true;
  } catch {
    return false;
  }
}

export async function sendTestWebPush(payload?: {
  title?: string;
  body?: string;
}): Promise<{ ok: boolean; sent: number; total: number; message: string }> {
  const sub = await getExistingPushSubscription();
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: sub?.endpoint,
        title: payload?.title,
        body: payload?.body,
      }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as { sent: number; total: number; mode?: string };
    if (data.sent > 0) {
      return {
        ok: true,
        sent: data.sent,
        total: data.total,
        message: 'Notifikasi ujian Web Push telah dihantar ke peranti anda.',
      };
    }
    return {
      ok: false,
      sent: 0,
      total: data.total,
      message: 'Tiada langganan push aktif pada pelayan — makluman dalam tab dipaparkan.',
    };
  } catch {
    return {
      ok: false,
      sent: 0,
      total: 0,
      message: 'Pelayan push tidak dapat dihubungi — makluman dalam tab dipaparkan.',
    };
  }
}

export function sendBrowserNotification(title: string, body: string, tag?: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }
  try {
    new Notification(title, {
      body,
      tag,
      icon: '/pwa-192x192.png',
      silent: false,
    });
    return true;
  } catch {
    return false;
  }
}

export function playSetupChime(kind: 'setup' | 'tp' | 'sl'): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'tp') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.32);
    } else if (kind === 'sl') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.18);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.3);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.09);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.start(now);
      osc.stop(now + 0.28);
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore audio context autoplay blocks
  }
}

import { useEffect, useState } from 'react';
import { Bell, BellRing, CheckCircle2, Download, Shield, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { PushPreferences, RiskTier } from '../types/trading';
import { isWebPushSupported, type NotificationPermissionState } from '../utils/notifications';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface NotificationModalProps {
  open: boolean;
  onClose: () => void;
  pushPrefs: PushPreferences;
  permission: NotificationPermissionState;
  isSubscribed: boolean;
  busy: boolean;
  statusMessage: string | null;
  onToggleMaster: () => void;
  onToggleTier: (tier: RiskTier) => void;
  onSendTest: () => void;
}

const TIER_ROWS: Array<{
  tier: RiskTier;
  label: string;
  desc: string;
  icon: typeof ShieldCheck;
  accent: string;
}> = [
  {
    tier: 'low',
    label: 'Low Risk',
    desc: 'SOP Varian B · H1 → M15 → M5 VR → M5 CF (min 20p · SL +30p · TP 70p)',
    icon: ShieldCheck,
    accent: 'text-[#15803D]',
  },
  {
    tier: 'medium',
    label: 'Medium Risk',
    desc: 'Entry terus M5 sebelum M5 VR (automatik serah ke Low Risk bila VR muncul)',
    icon: Shield,
    accent: 'text-[#B45309]',
  },
  {
    tier: 'high',
    label: 'High Risk',
    desc: 'Entry awal M1 · H1 → M5 → M1 VR → M1 CF (min 10p · SL +15p · TP 40p)',
    icon: ShieldAlert,
    accent: 'text-[#BE185D]',
  },
];

function getPermissionLabel(perm: NotificationPermissionState): { text: string; color: string } {
  switch (perm) {
    case 'granted':
      return { text: 'Dibenarkan', color: 'text-[#15803D]' };
    case 'denied':
      return { text: 'Ditolak oleh pelayar', color: 'text-[#B91C1C]' };
    case 'default':
      return { text: 'Belum diminta', color: 'text-[#B45309]' };
    default:
      return { text: 'Tidak disokong', color: 'text-[#64748B]' };
  }
}

export function NotificationModal({
  open,
  onClose,
  pushPrefs,
  permission,
  isSubscribed,
  busy,
  statusMessage,
  onToggleMaster,
  onToggleTier,
  onSendTest,
}: NotificationModalProps) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const permInfo = getPermissionLabel(permission);
  const webPushOk = isWebPushSupported();
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !isStandalone;

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notif-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#E2E8F0] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1E3A8A]/10 text-[#1E3A8A]">
              <Bell className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="notif-modal-title" className="text-sm font-bold text-[#0F172A]">
                Tetapan Push Notification
              </h2>
              <p className="text-xs text-[#64748B]">
                Imbasan pelayan setiap 60 saat untuk Gold & WTI
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup tetapan notifikasi"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-xs">
          {/* Master Push Toggle */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            <div>
              <div className="font-semibold text-[#0F172A]">Aktifkan Push Notification</div>
              <div className="mt-0.5 text-[11px] text-[#64748B]">
                Status kebenaran: <strong className={permInfo.color}>{permInfo.text}</strong>
              </div>
              {webPushOk && (
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  Langganan pelayan:{' '}
                  <strong className={isSubscribed ? 'text-[#15803D]' : 'text-[#475569]'}>
                    {isSubscribed ? 'Aktif (latar belakang)' : 'Belum aktif'}
                  </strong>
                </div>
              )}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={pushPrefs.enabled}
              disabled={busy}
              data-testid="push-master-toggle"
              onClick={onToggleMaster}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-60 ${
                pushPrefs.enabled ? 'bg-[#1E3A8A]' : 'bg-[#CBD5E1]'
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                  pushPrefs.enabled ? 'translate-x-5.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Per-tier notification toggles */}
          <div className="space-y-2">
            <div className="font-semibold text-[#0F172A]">Pilih Tahap Risiko</div>
            <div className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
              {TIER_ROWS.map((row) => {
                const Icon = row.icon;
                const enabled = pushPrefs.tiers[row.tier];
                return (
                  <label
                    key={row.tier}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[#F8FAFC]"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${row.accent}`} aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F172A]">{row.label}</div>
                        <div className="mt-0.5 text-[11px] leading-snug text-[#64748B]">
                          {row.desc}
                        </div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      data-testid={`push-tier-${row.tier}`}
                      onChange={() => onToggleTier(row.tier)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-[#1E3A8A]"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Status Feedback */}
          {statusMessage && (
            <div className="flex items-start gap-2 rounded-lg border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-2 text-[11px] text-[#1E3A8A]">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* PWA Install prompt for background push reliability on mobile */}
          {!isStandalone && deferredPrompt && (
            <button
              type="button"
              onClick={handleInstall}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#1E3A8A]/30 bg-[#EFF6FF] px-3 py-2 font-semibold text-[#1E3A8A] transition-colors hover:bg-[#DBEAFE]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Pasang Bonker Live pada Skrin Utama
            </button>
          )}
          {!isStandalone && !deferredPrompt && isIos && (
            <p className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#475569]">
              Untuk Push Notification di iPhone/iPad: tekan <strong>Kongsi</strong> →{' '}
              <strong>Tambah ke Skrin Utama</strong>, kemudian aktifkan notifikasi semula.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
          <button
            type="button"
            disabled={busy}
            data-testid="push-test-btn"
            onClick={onSendTest}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-60"
          >
            <BellRing className="h-3.5 w-3.5 text-[#1E3A8A]" aria-hidden="true" />
            Uji Notifikasi
          </button>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E293B]"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}

import { BellRing, CheckCircle2, X, XCircle } from 'lucide-react';
import { formatTimeShort } from '../lib/sopBonker';
import type { AppNotification } from '../types/trading';

interface ToastNotificationsProps {
  notifications: AppNotification[];
  onDismiss: (id: string) => void;
}

export function ToastNotifications({ notifications, onDismiss }: ToastNotificationsProps) {
  if (notifications.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifikasi setup terkini"
      className="pointer-events-none fixed right-4 bottom-4 z-40 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
    >
      {notifications.slice(0, 3).map((item) => {
        const Icon =
          item.kind === 'TP'
            ? CheckCircle2
            : item.kind === 'SL'
            ? XCircle
            : BellRing;
        const iconColor =
          item.kind === 'TP'
            ? 'text-[#15803D]'
            : item.kind === 'SL'
            ? 'text-[#B91C1C]'
            : 'text-[#1E3A8A]';

        return (
          <div
            key={item.id}
            role="status"
            className="pointer-events-auto flex items-start gap-3 rounded-lg border border-[#CBD5E1] bg-white p-3.5 shadow-lg"
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-semibold text-[#0F172A]">
                  {item.title}
                </p>
                <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                  {formatTimeShort(item.timestamp)}
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-snug text-[#475569]">
                {item.body}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="Tutup notifikasi"
              className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

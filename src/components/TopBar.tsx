import { Bell, BellOff, BookOpen } from 'lucide-react';
import type { NotificationPermissionState } from '../utils/notifications';

export type ActiveTab = 'chart' | 'history';

interface TopBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onOpenSop: () => void;
  notificationsEnabled: boolean;
  isSubscribed: boolean;
  permission: NotificationPermissionState;
  onOpenNotifications: () => void;
}

export function TopBar({
  activeTab,
  onTabChange,
  onOpenSop,
  notificationsEnabled,
  isSubscribed,
  permission,
  onOpenNotifications,
}: TopBarProps) {
  const notifLabel =
    notificationsEnabled && isSubscribed && permission === 'granted'
      ? 'Push Aktif'
      : notificationsEnabled && permission === 'granted'
      ? 'Notifikasi Aktif'
      : notificationsEnabled
      ? 'Tetapan Push'
      : 'Aktifkan Push';

  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onTabChange('chart');
          }}
          className="text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 sm:text-lg"
        >
          Bonker Live
        </a>

        {/* Zone 2: Clean text navigation */}
        <nav aria-label="Navigasi utama" className="hidden items-center gap-6 md:flex">
          <button
            type="button"
            onClick={() => onTabChange('chart')}
            className={`cursor-pointer border-b-2 py-4 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'chart'
                ? 'border-[#1E3A8A] text-[#0F172A]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            Carta Langsung
          </button>
          <button
            type="button"
            onClick={() => onTabChange('history')}
            className={`cursor-pointer border-b-2 py-4 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'history'
                ? 'border-[#1E3A8A] text-[#0F172A]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            Sejarah & Winrate
          </button>
          <button
            type="button"
            onClick={onOpenSop}
            className="inline-flex cursor-pointer items-center gap-1.5 border-b-2 border-transparent py-4 text-sm font-medium text-[#64748B] whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A]"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Panduan SOP
          </button>
        </nav>

        {/* Zone 3: Single primary notification action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSop}
            aria-label="Buka Panduan SOP Bonker"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-[#E2E8F0] text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] md:hidden"
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="open-notifications-btn"
            onClick={onOpenNotifications}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
              notificationsEnabled
                ? 'bg-[#1E3A8A] text-white hover:bg-[#172554]'
                : 'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
            }`}
          >
            {notificationsEnabled ? (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{notifLabel}</span>
            <span className="sm:hidden">{notificationsEnabled ? 'Push' : 'Notifikasi'}</span>
          </button>
        </div>
      </div>

      {/* Compact mobile section tabs */}
      <div className="flex border-t border-[#F1F5F9] md:hidden">
        <button
          type="button"
          onClick={() => onTabChange('chart')}
          className={`flex-1 cursor-pointer border-b-2 py-2.5 text-center text-xs font-medium whitespace-nowrap transition-colors ${
            activeTab === 'chart'
              ? 'border-[#1E3A8A] text-[#0F172A]'
              : 'border-transparent text-[#64748B]'
          }`}
        >
          Carta Langsung
        </button>
        <button
          type="button"
          onClick={() => onTabChange('history')}
          className={`flex-1 cursor-pointer border-b-2 py-2.5 text-center text-xs font-medium whitespace-nowrap transition-colors ${
            activeTab === 'history'
              ? 'border-[#1E3A8A] text-[#0F172A]'
              : 'border-transparent text-[#64748B]'
          }`}
        >
          Sejarah & Winrate
        </button>
      </div>
    </header>
  );
}

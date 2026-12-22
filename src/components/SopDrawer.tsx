import { useState } from 'react';
import { ExternalLink, FileText, X } from 'lucide-react';
import { STORYLINE_SEQUENCE } from '../lib/sopBonker';
import type { Timeframe, TimeframeState } from '../types/trading';

interface SopDrawerProps {
  open: boolean;
  onClose: () => void;
  states: Record<Timeframe, TimeframeState>;
  activePairLabel: string;
}

const CHECKLIST_ITEMS = [
  'Timeframe arah dipilih & CMP BO dikenal pasti (BUY atau SELL).',
  'Itu ialah BO yang paling baru berlaku, bukan BO lama.',
  'Bucu adalah V (Support) atau ^ (Resistance) sebenar — bukan lekuk.',
  'Badan candle telah TUTUP melepasi paras SnR (bukan shadow).',
  'VR (BO lawan pertama di satu TF bawah) sudah berlaku.',
  'Jenis CF dipilih (Low Risk 2 TF, Medium No CF, atau High Risk 3 TF).',
  'Saiz zon disemak: kecil tekan terus, besar tunggu pullback.',
  'SL, risiko USD dan sasaran TP diterima sebelum tekan entry.',
];

const REFERENCE_PDFS = [
  {
    title: 'Horizon Kelas 2 — SOP Bonker (12 Dis)',
    desc: 'BO, SnR garis MA1, zon pink, Candle Cue & Storyline Sequence.',
    href: '/assets/aistudio/5._Horizon_Kelas_2_-_SOP_Bonker__12_Dis__a9b0d328.pdf',
  },
  {
    title: 'Horizon Kelas 3 — VR dan CF (19 Dis)',
    desc: 'Valid Retracement, 3 jenis CF (Low/High/No CF) & rutin H1 + M5.',
    href: '/assets/aistudio/6._Horizon_Kelas_3_-_VR_dan_CF__19_Dis__ef421fb2.pdf',
  },
  {
    title: 'Zoom Part 1 — Nota & Transkrip Lengkap',
    desc: 'Transkrip penuh sesi 1 bersama Q&A carta XAUUSD.',
    href: '/assets/aistudio/Zoom_Part1_Lengkap_SOP_dan_Transkrip_adc262fe.pdf',
  },
  {
    title: 'Zoom Part 2 — Nota & Transkrip Lengkap',
    desc: 'Transkrip penuh sesi 2 bersama perbandingan logik VR & CF.',
    href: '/assets/aistudio/Zoom_Part2_Lengkap_SOP_dan_Transkrip_550bfa8e.pdf',
  },
];

export function SopDrawer({ open, onClose, states, activePairLabel }: SopDrawerProps) {
  const [checked, setChecked] = useState<boolean[]>(() => CHECKLIST_ITEMS.map(() => false));

  if (!open) return null;

  const toggleItem = (idx: number) => {
    setChecked((prev) => prev.map((v, i) => (i === idx ? !v : v)));
  };

  const checkedCount = checked.filter(Boolean).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sop-drawer-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col overflow-hidden bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
          <div>
            <h2 id="sop-drawer-title" className="text-base font-semibold text-[#0F172A]">
              Panduan & Senarai Semak SOP Bonker
            </h2>
            <p className="text-xs text-[#64748B]">
              Pasangan aktif: {activePairLabel} · 4 Elemen Asas
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panduan SOP"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-sm">
          {/* Live Storyline Sequence */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold tracking-wide text-[#0F172A]">
              Storyline Sequence Semasa (Kiri Mengawal Kanan)
            </h3>
            <div className="grid grid-cols-7 gap-1.5">
              {STORYLINE_SEQUENCE.map((tf) => {
                const st = states[tf];
                const dir = st?.direction ?? 'NEUTRAL';
                return (
                  <div
                    key={tf}
                    className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1 py-2 text-center"
                  >
                    <div className="font-mono text-[11px] font-semibold text-[#0F172A]">{tf}</div>
                    <div
                      className={`mt-0.5 font-mono text-[10px] font-bold ${
                        dir === 'BUY'
                          ? 'text-[#0F172A]'
                          : dir === 'SELL'
                          ? 'text-[#BE185D]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {dir === 'NEUTRAL' ? '—' : dir}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 4 Core Rules */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-[#0F172A]">
              Ringkasan 4 Elemen SOP Bonker
            </h3>
            <dl className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0] text-xs">
              <div className="p-3">
                <dt className="font-semibold text-[#0F172A]">1. BO (Breakout)</dt>
                <dd className="mt-0.5 text-[#475569]">
                  Badan candle tutup melepasi bucu V (Support) atau ^ (Resistance) pada garis MA 1 (biru tua). Shadow dan lekuk tidak dikira.
                </dd>
              </div>
              <div className="p-3">
                <dt className="font-semibold text-[#0F172A]">2. VR (Valid Retracement)</dt>
                <dd className="mt-0.5 text-[#475569]">
                  BO lawan pertama yang berlaku satu timeframe bawah daripada timeframe yang hendak ditrade. Berlaku sekali sahaja.
                </dd>
              </div>
              <div className="p-3">
                <dt className="font-semibold text-[#0F172A]">3. CF (Confirmation)</dt>
                <dd className="mt-0.5 text-[#475569]">
                  Low Risk (CF 2 TF): tunggu TF trade buat BO searah. Medium Risk (No CF 1 TF): entry pullback zon. High Risk (CF 3 TF): turun satu lagi TF awal.
                </dd>
              </div>
              <div className="p-3">
                <dt className="font-semibold text-[#0F172A]">4. Storyline & Candle Cue</dt>
                <dd className="mt-0.5 text-[#475569]">
                  TF kecil mengawal TF besar (M1 → M5 → M15 → M30 → H1 → H4 → D1). Semak D1 setiap awal bulan/hari atau H1 setiap jam.
                </dd>
              </div>
            </dl>
          </section>

          {/* Interactive Pre-Trade Checklist */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wide text-[#0F172A]">
                Senarai Semak Sebelum Entry
              </h3>
              <span className="font-mono text-xs text-[#64748B]">
                {checkedCount}/{CHECKLIST_ITEMS.length} selesai
              </span>
            </div>
            <ul className="space-y-1.5">
              {CHECKLIST_ITEMS.map((item, idx) => (
                <li key={item}>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#E2E8F0] px-3 py-2 text-xs text-[#334155] transition-colors hover:bg-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={checked[idx]}
                      onChange={() => toggleItem(idx)}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#1E3A8A]"
                    />
                    <span className={checked[idx] ? 'line-through text-[#94A3B8]' : ''}>
                      {item}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          {/* Source PDF Attachments */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-[#0F172A]">
              Rujukan Nota Kelas (PDF Asal)
            </h3>
            <div className="space-y-2">
              {REFERENCE_PDFS.map((pdf) => (
                <a
                  key={pdf.href}
                  href={pdf.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 rounded-lg border border-[#E2E8F0] p-3 text-xs transition-colors hover:border-[#CBD5E1] hover:bg-[#F8FAFC]"
                >
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#1E3A8A]" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-[#0F172A]">{pdf.title}</div>
                    <p className="mt-0.5 text-[#64748B]">{pdf.desc}</p>
                  </div>
                  <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#94A3B8]" aria-hidden="true" />
                </a>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

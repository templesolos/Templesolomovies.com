import {
  Check,
  Crown,
  Gauge,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_LUDO_SETTINGS,
  type LudoBoardTheme,
  type LudoDifficulty,
  type LudoSettings,
} from './types';

interface LudoSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: LudoSettings;
  onChange: (next: LudoSettings) => void;
}

const BOARD_THEMES: Array<{
  id: LudoBoardTheme;
  label: string;
  desc: string;
  previewBg: string;
  accent: string;
}> = [
  {
    id: 'obsidian',
    label: 'Obsidian 24K Gold',
    desc: 'Midnight marble & champagne rims',
    previewBg: 'from-[#181512] via-[#0B0B10] to-[#050507]',
    accent: '#E6A93C',
  },
  {
    id: 'emerald',
    label: 'Emerald Casino',
    desc: 'VIP felt & brushed brass inlays',
    previewBg: 'from-[#0D2E22] via-[#081D16] to-[#05100C]',
    accent: '#34D399',
  },
  {
    id: 'walnut',
    label: 'Ivory & Walnut',
    desc: 'Classic parlor carved wood craft',
    previewBg: 'from-[#3B2618] via-[#26180F] to-[#170E09]',
    accent: '#FDE68A',
  },
];

export function LudoSettingsModal({
  isOpen,
  onClose,
  settings,
  onChange,
}: LudoSettingsModalProps) {
  if (!isOpen) return null;

  const toggle = (key: keyof LudoSettings) => {
    onChange({
      ...settings,
      [key]: !settings[key],
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ludo-settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5"
    >
      <div className="relative w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#E6A93C]/35 bg-[#09090D] p-5 sm:p-6 shadow-[0_28px_80px_rgba(0,0,0,0.88)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#F5C563] to-transparent"
        />

        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E6A93C]/40 bg-[#E6A93C]/12 text-[#F5C563]">
              <Sliders className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="ludo-settings-title"
                className="font-display text-lg font-extrabold text-[#FAFAFA]"
              >
                Ludo Royal Settings
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                Board finish, AI strength, speed &amp; championship house rules
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Ludo settings"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#E6A93C]/40 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-6">
          {/* Board Material Theme */}
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#E6A93C] mb-2.5 flex items-center gap-1.5">
              <Crown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Board Material Theme</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {BOARD_THEMES.map((theme) => {
                const active = settings.boardTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onChange({ ...settings, boardTheme: theme.id })}
                    className={`rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                      active
                        ? 'border-[#E6A93C] bg-[#E6A93C]/12 shadow-[0_0_24px_rgba(230,169,60,0.18)]'
                        : 'border-white/[0.08] bg-[#101016] hover:border-white/20'
                    }`}
                  >
                    <div
                      className={`h-8 w-full rounded-lg bg-gradient-to-br ${theme.previewBg} border border-white/10 mb-2 flex items-center justify-end px-2`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.accent }}
                      />
                    </div>
                    <p className="text-xs font-bold text-[#FAFAFA] flex items-center justify-between gap-1">
                      <span className="truncate">{theme.label}</span>
                      {active && <Check className="h-3.5 w-3.5 text-[#F5C563] shrink-0" />}
                    </p>
                    <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-snug">
                      {theme.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bot Intelligence & Pace */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#A1A1AA] mb-2 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>AI Bot Intelligence</span>
              </p>
              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#111118] p-1 border border-white/[0.08]">
                {(['easy', 'normal', 'hard'] as LudoDifficulty[]).map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => onChange({ ...settings, difficulty: diff })}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                      settings.difficulty === diff
                        ? 'bg-[#E6A93C] text-[#050507] font-bold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#A1A1AA] mb-2 flex items-center gap-1.5">
                <Gauge className="h-3.5 w-3.5 text-[#E6A93C]" aria-hidden="true" />
                <span>Animation Pace</span>
              </p>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#111118] p-1 border border-white/[0.08]">
                {(['normal', 'turbo'] as const).map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => onChange({ ...settings, speedMode: speed })}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                      settings.speedMode === speed
                        ? 'bg-[#E6A93C] text-[#050507] font-bold'
                        : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {speed === 'turbo' ? 'Turbo' : 'Standard'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Audio & Haptics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => toggle('soundEnabled')}
              className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#101016] px-4 py-3 text-left hover:border-white/20 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                {settings.soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-[#E6A93C]" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#71717A]" />
                )}
                <div>
                  <p className="text-xs font-semibold text-[#FAFAFA]">Dice &amp; Hop Audio</p>
                  <p className="text-[11px] text-[#71717A]">Crystal tactile SFX</p>
                </div>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                  settings.soundEnabled
                    ? 'bg-[#E6A93C]/20 text-[#F5C563]'
                    : 'bg-white/[0.06] text-[#71717A]'
                }`}
              >
                {settings.soundEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => toggle('vibrationEnabled')}
              className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#101016] px-4 py-3 text-left hover:border-white/20 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Zap
                  className={`h-4 w-4 ${
                    settings.vibrationEnabled ? 'text-[#E6A93C]' : 'text-[#71717A]'
                  }`}
                />
                <div>
                  <p className="text-xs font-semibold text-[#FAFAFA]">Haptic Vibration</p>
                  <p className="text-[11px] text-[#71717A]">Pulse on 6 &amp; capture</p>
                </div>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                  settings.vibrationEnabled
                    ? 'bg-[#E6A93C]/20 text-[#F5C563]'
                    : 'bg-white/[0.06] text-[#71717A]'
                }`}
              >
                {settings.vibrationEnabled ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          {/* House Rules */}
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#E6A93C] mb-2.5 flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Championship House Rules</span>
            </p>
            <div className="space-y-2">
              {[
                {
                  key: 'threeSixesPenalty' as const,
                  title: 'Three-Sixes Penalty',
                  desc: 'Rolling three 6s in a row forfeits the turn and passes the dice.',
                },
                {
                  key: 'safeStarsEnabled' as const,
                  title: 'Safe Star Checkpoints',
                  desc: 'Star squares on the outer track protect all tokens from capture.',
                },
                {
                  key: 'quickStartOneOut' as const,
                  title: 'Quick Start Deployment',
                  desc: 'Begin each match with 1 pawn already placed on your start square.',
                },
                {
                  key: 'exactHomeRoll' as const,
                  title: 'Exact Home Triangle Roll',
                  desc: 'Requires exact dice count to step into the center crown.',
                },
                {
                  key: 'captureBonusTurn' as const,
                  title: 'Capture Bonus Roll',
                  desc: 'Sending an opponent home awards an immediate extra dice roll.',
                },
                {
                  key: 'autoMoveSingleOption' as const,
                  title: 'Smart Auto-Move',
                  desc: 'Automatically step when only one legal pawn move exists.',
                },
              ].map((rule) => {
                const enabled = settings[rule.key];
                return (
                  <button
                    key={rule.key}
                    type="button"
                    onClick={() => toggle(rule.key)}
                    className="w-full flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#101016] px-4 py-3 text-left hover:border-white/20 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#FAFAFA]">{rule.title}</p>
                      <p className="text-[11px] text-[#A1A1AA]">{rule.desc}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-bold transition-colors ${
                        enabled
                          ? 'border-[#E6A93C]/50 bg-[#E6A93C]/20 text-[#F5C563]'
                          : 'border-white/10 bg-white/[0.04] text-[#71717A]'
                      }`}
                    >
                      {enabled ? 'ENABLED' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_LUDO_SETTINGS })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="studio-btn-gold min-h-[42px] rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
          >
            Save &amp; Done
          </button>
        </div>
      </div>
    </div>
  );
}

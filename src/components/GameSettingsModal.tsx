import { useEffect, useState } from 'react';
import { Lock, Mic, MicOff, RotateCcw, Settings, ShieldAlert, Volume2, VolumeX, Smartphone, X } from 'lucide-react';
import {
  WHOT_CARD_NUMBERS,
  type WhotCardEffect,
  type WhotHouseRules,
  type WhotPresetId,
} from '../games/whot/types';
import {
  buildWhotPresetRules,
  normalizeWhotHouseRules,
  type CommonDifficulty,
  type ManagedGameId,
} from '../services/gameSettingsService';
import {
  loadGlobalVoicePreferences,
  saveGlobalVoicePreferences,
  subscribeGlobalVoicePreferences,
  type GlobalVoicePreferences,
} from '../services/voicePreferencesService';

interface GameSettingsModalProps {
  open: boolean;
  gameId: ManagedGameId;
  gameTitle: string;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  difficulty: CommonDifficulty;
  supportsDifficulty?: boolean;
  difficultyLocked?: boolean;
  whotPlayerCount?: 2 | 3 | 4;
  whotHouseRules?: WhotHouseRules;
  whotRulesLocked?: boolean;
  onChangeSound: (next: boolean) => void;
  onChangeVibration: (next: boolean) => void;
  onChangeDifficulty: (next: CommonDifficulty) => void;
  onChangeWhotPlayerCount?: (next: 2 | 3 | 4) => void;
  onChangeWhotRules?: (next: WhotHouseRules) => void;
  onApplyWhotPreset?: (bundle: {
    difficulty: CommonDifficulty;
    playerCount: 2 | 3 | 4;
    rules: WhotHouseRules;
  }) => void;
  onResetDefaults: () => void;
  onClose: () => void;
}

const EFFECT_OPTIONS: Array<{ value: WhotCardEffect; label: string }> = [
  { value: 'none', label: 'Normal Card' },
  { value: 'hold_on', label: 'Hold On (Play Again)' },
  { value: 'pick_two', label: 'Pick Two' },
  { value: 'pick_three', label: 'Pick Three' },
  { value: 'suspension', label: 'Suspension (Skip)' },
  { value: 'general_market', label: 'General Market' },
  { value: 'whot_wild', label: 'Whot (Choose Shape)' },
];

const WHOT_TOGGLE_ITEMS: Array<{
  key:
    | 'holdOn'
    | 'pickTwo'
    | 'pickThree'
    | 'suspension'
    | 'generalMarket'
    | 'whotWild'
    | 'allowStackingDefense';
  title: string;
  desc: string;
}> = [
  { key: 'holdOn', title: '1 = Hold On', desc: 'Play again immediately.' },
  { key: 'pickTwo', title: '2 = Pick Two', desc: 'Next player draws 2 cards.' },
  { key: 'pickThree', title: '5 = Pick Three', desc: 'Next player draws 3 cards.' },
  { key: 'suspension', title: '8 = Suspension', desc: 'Skips the next player turn.' },
  { key: 'generalMarket', title: '14 = General Market', desc: 'Everyone else picks 1 card.' },
  { key: 'whotWild', title: '20 = Whot', desc: 'Choose any shape on next turn.' },
  {
    key: 'allowStackingDefense',
    title: 'Stacking Defense',
    desc: 'Allow Pick Two / Pick Three to be stacked or defended.',
  },
];

export function GameSettingsModal({
  open,
  gameId,
  gameTitle,
  soundEnabled,
  vibrationEnabled,
  difficulty,
  supportsDifficulty = true,
  difficultyLocked = false,
  whotPlayerCount = 2,
  whotHouseRules,
  whotRulesLocked = false,
  onChangeSound,
  onChangeVibration,
  onChangeDifficulty,
  onChangeWhotPlayerCount,
  onChangeWhotRules,
  onApplyWhotPreset,
  onResetDefaults,
  onClose,
}: GameSettingsModalProps) {
  const [voicePrefs, setVoicePrefs] = useState<GlobalVoicePreferences>(() =>
    loadGlobalVoicePreferences()
  );

  useEffect(() => {
    return subscribeGlobalVoicePreferences(setVoicePrefs);
  }, []);

  if (!open) return null;

  const rules = normalizeWhotHouseRules(whotHouseRules);

  const getNumbersForEffect = (effect: WhotCardEffect): number[] =>
    WHOT_CARD_NUMBERS.filter((num) => (rules.cardEffects?.[num] ?? 'none') === effect);

  const updateWhotRules = (patch: Partial<WhotHouseRules>, forcePreset?: WhotPresetId) => {
    if (whotRulesLocked || !onChangeWhotRules) return;
    onChangeWhotRules(
      normalizeWhotHouseRules({
        ...rules,
        ...patch,
        preset: forcePreset ?? 'custom',
      })
    );
  };

  const applyPreset = (preset: 'classic' | 'casual') => {
    if (whotRulesLocked) return;
    const bundle = buildWhotPresetRules(preset);
    if (onApplyWhotPreset) {
      onApplyWhotPreset(bundle);
    } else {
      onChangeDifficulty(bundle.difficulty);
      onChangeWhotPlayerCount?.(bundle.playerCount);
      onChangeWhotRules?.(bundle.rules);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-[#09090B]/85 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-settings-title"
    >
      <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-[#27272A] bg-[#111114] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#27272A] bg-[#09090B] px-4 py-3.5 sm:px-5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/15 text-[#E5A93B] shrink-0">
              <Settings className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3
                id="game-settings-title"
                className="font-display text-base sm:text-lg font-bold text-[#FAFAFA] truncate"
              >
                {gameTitle} Settings
              </h3>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                Saved automatically for your account &amp; device
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Audio & Haptics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onChangeSound(!soundEnabled)}
              className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                soundEnabled
                  ? 'border-[#E5A93B]/60 bg-[#E5A93B]/10'
                  : 'border-[#27272A] bg-[#09090B]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-[#E5A93B] shrink-0" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#71717A] shrink-0" />
                )}
                <div>
                  <p className="text-xs font-bold text-[#FAFAFA]">Sound Effects</p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {soundEnabled ? 'Game audio is active' : 'Audio muted'}
                  </p>
                </div>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                  soundEnabled
                    ? 'bg-[#E5A93B] text-[#09090B]'
                    : 'bg-[#27272A] text-[#A1A1AA]'
                }`}
              >
                {soundEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onChangeVibration(!vibrationEnabled)}
              className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                vibrationEnabled
                  ? 'border-[#E5A93B]/60 bg-[#E5A93B]/10'
                  : 'border-[#27272A] bg-[#09090B]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Smartphone
                  className={`h-4 w-4 shrink-0 ${
                    vibrationEnabled ? 'text-[#E5A93B]' : 'text-[#71717A]'
                  }`}
                />
                <div>
                  <p className="text-xs font-bold text-[#FAFAFA]">Vibration</p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {vibrationEnabled ? 'Haptic feedback enabled' : 'Haptics disabled'}
                  </p>
                </div>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                  vibrationEnabled
                    ? 'bg-[#E5A93B] text-[#09090B]'
                    : 'bg-[#27272A] text-[#A1A1AA]'
                }`}
              >
                {vibrationEnabled ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          {/* Multiplayer Voice Chat & Safety Controls */}
          <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#FAFAFA]">Multiplayer Voice Chat</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Low-bandwidth audio with echo &amp; noise suppression across all games
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  saveGlobalVoicePreferences({
                    voiceDisabledGlobally: !voicePrefs.voiceDisabledGlobally,
                  })
                }
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-bold cursor-pointer ${
                  !voicePrefs.voiceDisabledGlobally
                    ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                    : 'border-[#3F3F46] bg-[#18181B] text-[#D4D4D8]'
                }`}
              >
                {!voicePrefs.voiceDisabledGlobally ? (
                  <>
                    <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Enabled</span>
                  </>
                ) : (
                  <>
                    <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Disabled</span>
                  </>
                )}
              </button>
            </div>

            {!voicePrefs.voiceDisabledGlobally && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    saveGlobalVoicePreferences({
                      preferredMicMode:
                        voicePrefs.preferredMicMode === 'open' ? 'ptt' : 'open',
                    })
                  }
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-left text-xs cursor-pointer hover:border-[#E5A93B]/50"
                >
                  <span className="font-semibold text-[#FAFAFA]">Talk Mode</span>
                  <span className="rounded bg-[#E5A93B]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#E5A93B]">
                    {voicePrefs.preferredMicMode === 'ptt' ? 'Push-to-Talk' : 'Open Mic'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    saveGlobalVoicePreferences({
                      autoOffForStrangers: !voicePrefs.autoOffForStrangers,
                    })
                  }
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-left text-xs cursor-pointer hover:border-[#E5A93B]/50"
                >
                  <span className="font-semibold text-[#FAFAFA]">Mute Strangers</span>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                      voicePrefs.autoOffForStrangers
                        ? 'bg-[#E5A93B] text-[#09090B]'
                        : 'bg-[#27272A] text-[#A1A1AA]'
                    }`}
                  >
                    {voicePrefs.autoOffForStrangers ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Difficulty (Games with Computer Opponent) */}
          {supportsDifficulty && (
            <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#FAFAFA]">Computer Difficulty</p>
                {difficultyLocked && (
                  <span className="inline-flex items-center gap-1 rounded bg-[#27272A] px-2 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
                    <Lock className="h-3 w-3" />
                    Locked mid-game
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['easy', 'normal', 'hard'] as CommonDifficulty[]).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    disabled={difficultyLocked}
                    onClick={() => onChangeDifficulty(tier)}
                    className={`min-h-[40px] rounded-lg border text-xs font-bold capitalize transition-colors ${
                      difficulty === tier
                        ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                        : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8] hover:border-[#3F3F46]'
                    } ${difficultyLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    {tier}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* NAIJA WHOT EXTRA RULES */}
          {gameId === 'whot' && (
            <div className="space-y-4 border-t border-[#27272A] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-bold text-[#E5A93B]">
                    Naija Whot Rules &amp; Deck
                  </h4>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Configure card powers, values, hand size, deck, and win condition
                  </p>
                </div>

                {whotRulesLocked && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Rules locked during active match</span>
                  </span>
                )}
              </div>

              {/* Presets */}
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-2">
                <p className="text-xs font-bold text-[#FAFAFA]">Rule Presets</p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={whotRulesLocked}
                    onClick={() => applyPreset('classic')}
                    className={`min-h-[38px] rounded-lg border px-2 text-xs font-bold ${
                      rules.preset === 'classic'
                        ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                        : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                    } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    Classic Naija Whot
                  </button>
                  <button
                    type="button"
                    disabled={whotRulesLocked}
                    onClick={() => applyPreset('casual')}
                    className={`min-h-[38px] rounded-lg border px-2 text-xs font-bold ${
                      rules.preset === 'casual'
                        ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                        : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                    } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    Casual
                  </button>
                  <button
                    type="button"
                    disabled={whotRulesLocked}
                    onClick={() => updateWhotRules({}, 'custom')}
                    className={`min-h-[38px] rounded-lg border px-2 text-xs font-bold ${
                      rules.preset === 'custom'
                        ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                        : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                    } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    Custom
                  </button>
                </div>
              </div>

              {/* Players, Hand Size, Deck Size */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-[#D4D4D8]">Players (2–4)</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([2, 3, 4] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        disabled={whotRulesLocked}
                        onClick={() => onChangeWhotPlayerCount?.(cnt)}
                        className={`min-h-[36px] rounded-lg border text-xs font-bold ${
                          whotPlayerCount === cnt
                            ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                            : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                        } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        {cnt}P
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-[#D4D4D8]">
                    Starting Hand (4–8)
                  </p>
                  <div className="grid grid-cols-5 gap-1">
                    {[4, 5, 6, 7, 8].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        disabled={whotRulesLocked}
                        onClick={() => updateWhotRules({ startingHandSize: sz })}
                        className={`min-h-[36px] rounded-lg border text-xs font-bold ${
                          (rules.startingHandSize ?? 5) === sz
                            ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                            : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                        } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-[#D4D4D8]">Deck Size</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={whotRulesLocked}
                      onClick={() => updateWhotRules({ extraWhotCards: true })}
                      className={`min-h-[36px] rounded-lg border px-1.5 text-[11px] font-bold ${
                        rules.extraWhotCards !== false
                          ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                          : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                      } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      54 (5 Whot)
                    </button>
                    <button
                      type="button"
                      disabled={whotRulesLocked}
                      onClick={() => updateWhotRules({ extraWhotCards: false })}
                      className={`min-h-[36px] rounded-lg border px-1.5 text-[11px] font-bold ${
                        rules.extraWhotCards === false
                          ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                          : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                      } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      50 (1 Whot)
                    </button>
                  </div>
                </div>
              </div>

              {/* Card Effects Toggles + Stacking */}
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-[#FAFAFA]">
                  Special Card Effects &amp; Stacking
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {WHOT_TOGGLE_ITEMS.map((item) => {
                    const checked = Boolean(rules[item.key]);
                    const effectMap: Partial<Record<typeof item.key, WhotCardEffect>> = {
                      holdOn: 'hold_on',
                      pickTwo: 'pick_two',
                      pickThree: 'pick_three',
                      suspension: 'suspension',
                      generalMarket: 'general_market',
                      whotWild: 'whot_wild',
                    };
                    const mappedEffect = effectMap[item.key];
                    const assignedNums = mappedEffect ? getNumbersForEffect(mappedEffect) : [];
                    const dynamicTitle = mappedEffect
                      ? `${assignedNums.length > 0 ? assignedNums.join(', ') : 'None'} = ${item.title.replace(/^\d+\s*=\s*/, '')}`
                      : item.title;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        disabled={whotRulesLocked}
                        onClick={() => updateWhotRules({ [item.key]: !checked })}
                        className={`text-left rounded-lg border p-2.5 transition-colors ${
                          checked
                            ? 'border-[#E5A93B]/60 bg-[#E5A93B]/10'
                            : 'border-[#27272A] bg-[#111114] opacity-75'
                        } ${whotRulesLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#FAFAFA]">{dynamicTitle}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              checked
                                ? 'bg-[#E5A93B] text-[#09090B]'
                                : 'bg-[#27272A] text-[#A1A1AA]'
                            }`}
                          >
                            {checked ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#A1A1AA] mt-0.5">{item.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Card Number -> Effect Mapping */}
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-2.5">
                <div>
                  <p className="text-xs font-bold text-[#FAFAFA]">
                    Card Effect Assignments (Per Card Number)
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Change which card numbers trigger which special effect
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {WHOT_CARD_NUMBERS.map((num) => {
                    const currentEff = rules.cardEffects?.[num] ?? 'none';
                    return (
                      <label
                        key={`eff-${num}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2"
                      >
                        <span className="font-mono text-xs font-bold text-[#E5A93B] w-14 shrink-0">
                          Card {num}
                        </span>
                        <select
                          disabled={whotRulesLocked}
                          value={currentEff}
                          onChange={(e) =>
                            updateWhotRules({
                              cardEffects: {
                                ...(rules.cardEffects || {}),
                                [num]: e.target.value as WhotCardEffect,
                              },
                            })
                          }
                          className="flex-1 min-w-0 rounded border border-[#3F3F46] bg-[#09090B] px-2 py-1 text-xs text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none disabled:opacity-55"
                        >
                          {EFFECT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Card Values Table */}
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-2.5">
                <div>
                  <p className="text-xs font-bold text-[#FAFAFA]">
                    Card Values Table (Round Scoring Points)
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Points counted per remaining card in hand when a round ends
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {WHOT_CARD_NUMBERS.map((num) => {
                    const val = rules.cardValues?.[num] ?? num;
                    return (
                      <label
                        key={`val-${num}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-1.5"
                      >
                        <span className="font-mono text-xs font-bold text-[#D4D4D8]">
                          #{num}
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          disabled={whotRulesLocked}
                          value={val}
                          onChange={(e) => {
                            const parsed = Number.parseInt(e.target.value, 10);
                            const safeVal = Number.isFinite(parsed)
                              ? Math.max(0, Math.min(100, parsed))
                              : 0;
                            updateWhotRules({
                              cardValues: {
                                ...(rules.cardValues || {}),
                                [num]: safeVal,
                              },
                            });
                          }}
                          className="w-14 rounded border border-[#3F3F46] bg-[#09090B] px-1.5 py-1 text-right font-mono text-xs text-[#E5A93B] focus:border-[#E5A93B] focus:outline-none disabled:opacity-55"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Important (Power) Cards */}
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-2.5">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="h-4 w-4 text-[#E5A93B] mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-bold text-[#FAFAFA]">
                      Important Power Cards List
                    </p>
                    <p className="text-[11px] text-[#A1A1AA]">
                      Shows a table warning if the last card played is marked as a power card
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {WHOT_CARD_NUMBERS.map((num) => {
                    const active = (rules.importantCards || []).includes(num);
                    return (
                      <button
                        key={`imp-${num}`}
                        type="button"
                        disabled={whotRulesLocked}
                        onClick={() => {
                          const cur = rules.importantCards || [];
                          const next = active
                            ? cur.filter((x) => x !== num)
                            : [...cur, num].sort((a, b) => a - b);
                          updateWhotRules({ importantCards: next });
                        }}
                        className={`min-h-[34px] min-w-[42px] rounded-lg border px-2.5 font-mono text-xs font-bold transition-colors ${
                          active
                            ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                            : 'border-[#27272A] bg-[#18181B] text-[#A1A1AA]'
                        } ${whotRulesLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        {num}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Last Card Rules & Win Condition */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-3">
                  <p className="text-xs font-bold text-[#FAFAFA]">Last Card Rules</p>
                  <button
                    type="button"
                    disabled={whotRulesLocked}
                    onClick={() =>
                      updateWhotRules({ lastCardPenalty: !rules.lastCardPenalty })
                    }
                    className={`w-full flex items-center justify-between gap-2 rounded-lg border p-2.5 text-left ${
                      rules.lastCardPenalty
                        ? 'border-[#E5A93B]/60 bg-[#E5A93B]/10'
                        : 'border-[#27272A] bg-[#111114]'
                    } ${whotRulesLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <span className="text-xs font-semibold text-[#FAFAFA]">
                      &ldquo;Last Card!&rdquo; Call Required
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        rules.lastCardPenalty
                          ? 'bg-[#E5A93B] text-[#09090B]'
                          : 'bg-[#27272A] text-[#A1A1AA]'
                      }`}
                    >
                      {rules.lastCardPenalty ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <div>
                    <p className="text-[11px] text-[#A1A1AA] mb-1.5">
                      Penalty cards if forgotten (1–3)
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[1, 2, 3].map((cnt) => (
                        <button
                          key={`pen-${cnt}`}
                          type="button"
                          disabled={whotRulesLocked || !rules.lastCardPenalty}
                          onClick={() => updateWhotRules({ lastCardPenaltyCount: cnt })}
                          className={`min-h-[36px] rounded-lg border font-mono text-xs font-bold ${
                            (rules.lastCardPenaltyCount ?? 2) === cnt
                              ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                              : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                          } ${
                            whotRulesLocked || !rules.lastCardPenalty
                              ? 'opacity-45 cursor-not-allowed'
                              : 'cursor-pointer'
                          }`}
                        >
                          +{cnt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-3.5 space-y-3">
                  <p className="text-xs font-bold text-[#FAFAFA]">Win Condition</p>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      disabled={whotRulesLocked}
                      onClick={() => updateWhotRules({ winCondition: 'first_empty' })}
                      className={`min-h-[38px] rounded-lg border px-3 text-left text-xs font-bold ${
                        rules.winCondition !== 'lowest_points'
                          ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                          : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                      } ${whotRulesLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      First to Empty Hand (Check Up)
                    </button>
                    <button
                      type="button"
                      disabled={whotRulesLocked}
                      onClick={() => updateWhotRules({ winCondition: 'lowest_points' })}
                      className={`min-h-[38px] rounded-lg border px-3 text-left text-xs font-bold ${
                        rules.winCondition === 'lowest_points'
                          ? 'border-[#E5A93B] bg-[#E5A93B]/15 text-[#E5A93B]'
                          : 'border-[#27272A] bg-[#18181B] text-[#D4D4D8]'
                      } ${whotRulesLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      Lowest Points After N Rounds
                    </button>
                  </div>

                  {rules.winCondition === 'lowest_points' && (
                    <label className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-[#A1A1AA]">
                        Number of Rounds (2–10):
                      </span>
                      <input
                        type="number"
                        min={2}
                        max={10}
                        disabled={whotRulesLocked}
                        value={rules.totalRounds ?? 3}
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value, 10);
                          updateWhotRules({
                            totalRounds: Number.isFinite(parsed)
                              ? Math.max(2, Math.min(10, parsed))
                              : 3,
                          });
                        }}
                        className="w-16 rounded border border-[#3F3F46] bg-[#111114] px-2 py-1 text-right font-mono text-xs text-[#E5A93B] focus:border-[#E5A93B] focus:outline-none disabled:opacity-55"
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-[#27272A] bg-[#09090B] px-4 py-3.5 sm:px-5 shrink-0">
          <button
            type="button"
            onClick={onResetDefaults}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-3.5 text-xs font-semibold text-[#D4D4D8] hover:border-[#E5A93B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
            <span>Reset to default</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-xl bg-[#E5A93B] px-5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

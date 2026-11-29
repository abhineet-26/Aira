import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { useAuth } from '../context/AuthContext';
import { ASSETS } from '../data/mockData';
import { useVoiceInput } from '../hooks/useVoiceInput';
import { assistantService } from '../services/airaService';
import { ChatContextCard, ChatMessage } from '../types/aira';

const DESKTOP_SUGGESTIONS = [
  { label: 'Is it a good time to go outside?', icon: 'park' },
  { label: 'How can I improve my indoor air?', icon: 'air' },
  { label: 'Suggest a cleaner commute.', icon: 'directions_bike' },
  { label: 'What should my family prioritize today?', icon: 'family_restroom' },
];

const MOBILE_SUGGESTIONS = [
  { label: 'Is it safe to open windows?', icon: 'window' },
  { label: 'Suggest cleaner commute', icon: 'alt_route' },
  { label: 'Prioritize nursery air filter', icon: 'nest_cam_indoor', short: 'Prioritize today' },
];

export const AskAiraPage: React.FC = () => {
  const {
    dataMode,
    setDataMode,
    envStatus,
    liveEnv,
    indoorZones,
    pendingPrompt,
    clearPendingPrompt,
    station,
    household,
    householdContextInput,
    purifierBoosted,
    togglePurifierBoost,
    showToast,
  } = useAira();
  const { user, authStatus } = useAuth();
  const authUserId = user?.id ?? null;

  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    assistantService.getInitialMessages(dataMode)
  );
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorState, setErrorState] = useState<{ message: string; query: string } | null>(null);
  const [parkAlertSet, setParkAlertSet] = useState(false);
  const [savedTipIds, setSavedTipIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const sendQueryRef = useRef<(rawQuery: string, appendUserBubble?: boolean) => Promise<void>>(
    async () => undefined
  );
  const isLive = dataMode === 'live';
  const livingRoomAqi = purifierBoosted ? 18 : 32;
  const latestIndoorObs = isLive ? indoorZones[0] ?? null : null;
  const naqiValid = isLive && liveEnv?.indianNaqi.status === 'valid' && liveEnv.indianNaqi.aqi !== null;

  useEffect(() => {
    setMessages(assistantService.getInitialMessages(dataMode));
    setErrorState(null);
  }, [dataMode, authUserId]);

  const persistMessages = useCallback(
    (next: ChatMessage[]) => {
      setMessages(next);
      assistantService.saveMessages(next, dataMode);
    },
    [dataMode]
  );

  const sendQuery = useCallback(
    async (rawQuery: string, appendUserBubble = true) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || isLoading) return;
      if (isLive && authStatus !== 'authenticated') {
        setErrorState({
          message: 'Please sign in under Profile & Settings to use Ask Aira in Live mode.',
          query: trimmed,
        });
        showToast('Sign in required to ask Aira in Live mode');
        return;
      }

      setErrorState(null);

      let workingHistory = messages;
      if (appendUserBubble) {
        const userMessage: ChatMessage = {
          id: `user-${Date.now()}`,
          sender: 'user',
          text: trimmed,
          timestamp: 'Just now',
        };
        workingHistory = [...messages, userMessage];
        persistMessages(workingHistory);
        setInputValue('');
      }

      setIsLoading(true);
      try {
        const reply = await assistantService.askAira(
          isLive
            ? {
                query: trimmed,
                location: household.location,
                householdSummary: `${household.householdName} (${household.members.length} members)`,
                householdContext: householdContextInput,
                history: workingHistory
                  .slice(-6)
                  .map((m) => ({ sender: m.sender, text: m.text })),
              }
            : {
                query: trimmed,
                location: household.location,
                outdoorAqi: station.aqi,
                indoorLivingAqi: livingRoomAqi,
                householdSummary: `${household.householdName} (${household.members.length} members)`,
                history: workingHistory
                  .slice(-6)
                  .map((m) => ({ sender: m.sender, text: m.text })),
              },
          dataMode
        );

        const airaMessage: ChatMessage = {
          id: `aira-${Date.now()}`,
          sender: 'aira',
          text: reply.text,
          secondaryText: reply.secondaryText,
          timestamp: 'Just now',
          sourceAttribution: reply.sourceAttribution,
          cards: reply.cards,
          mode: reply.mode,
          fallbackReason: reply.fallbackReason,
          modelUsed: reply.modelUsed,
          safetyDisclaimers: reply.safetyDisclaimers,
          authoritativeNaqi: reply.authoritativeNaqi,
        };
        persistMessages([...workingHistory, airaMessage]);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to reach guidance service right now.';
        setErrorState({
          message: msg,
          query: trimmed,
        });
      } finally {
        setIsLoading(false);
      }
    },
    [
      authStatus,
      dataMode,
      household.householdName,
      household.location,
      household.members.length,
      householdContextInput,
      isLive,
      isLoading,
      livingRoomAqi,
      messages,
      persistMessages,
      showToast,
      station.aqi,
    ]
  );

  useEffect(() => {
    sendQueryRef.current = sendQuery;
  }, [sendQuery]);

  const {
    isListening,
    isRequestingPermission,
    audioLevel,
    voiceError,
    toggleListening,
    stopListening,
    clearVoiceError,
  } = useVoiceInput({
    onTranscript: (text, isFinal) => {
      setInputValue(text);
      if (isFinal) {
        void sendQueryRef.current(text, true);
      }
    },
    onStatusMessage: (message) => showToast(message),
  });

  useEffect(() => {
    if (!pendingPrompt) return;
    const promptToSend = pendingPrompt;
    clearPendingPrompt();
    void sendQuery(promptToSend, true);
  }, [clearPendingPrompt, pendingPrompt, sendQuery]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, isLoading]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isListening) {
      stopListening();
    }
    void sendQuery(inputValue, true);
  };

  const handleCardAction = (card: ChatContextCard) => {
    if (card.actionKind === 'park-alert') {
      setParkAlertSet((prev) => {
        const next = !prev;
        showToast(next ? 'Park reminder set for 5:30 PM' : 'Park reminder cleared');
        return next;
      });
      return;
    }

    if (card.actionKind === 'purifier-boost') {
      togglePurifierBoost();
      return;
    }

    setSavedTipIds((prev) => {
      const next = !prev[card.id];
      showToast(next ? 'Route tip saved to your routine' : 'Route tip removed');
      return { ...prev, [card.id]: next };
    });
  };

  const isCardCompleted = (card: ChatContextCard) => {
    if (card.actionKind === 'park-alert') return parkAlertSet;
    if (card.actionKind === 'purifier-boost') return purifierBoosted;
    return !!savedTipIds[card.id];
  };

  const toggleHelpful = (id: string) => {
    const next = messages.map((msg) =>
      msg.id === id ? { ...msg, helpfulVoted: !msg.helpfulVoted } : msg
    );
    persistMessages(next);
  };

  const handleCopy = async (msg: ChatMessage) => {
    const combined = msg.secondaryText ? `${msg.text}\n\n${msg.secondaryText}` : msg.text;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(combined);
      }
    } catch {
      // Clipboard may be restricted in iframe context
    }
    showToast('Advice copied');
  };

  return (
    <>
      {/* ==================== DESKTOP VIEW (md+) ==================== */}
      <div className="hidden md:block w-full min-w-0">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-space-xl py-space-lg w-full min-w-0">
          {/* Main Conversational Canvas (8 cols on xl+) */}
          <div className="xl:col-span-8 flex flex-col gap-space-lg min-w-0">
            {/* Welcoming Aira Header with Botanical Orb */}
            <section className="relative overflow-hidden rounded-xl bg-surface-container-lowest p-space-lg shadow-sm">
              <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-secondary-container/40 blur-2xl pointer-events-none" />
              <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
                <div className="flex items-center gap-space-md">
                  <div className="relative flex items-center justify-center w-14 h-14 rounded-full bg-primary-container text-on-primary shadow-md shrink-0">
                    <span
                      className="absolute inset-0 rounded-full bg-secondary/30 animate-ping motion-reduce:animate-none"
                      style={{ animationDuration: '3s' }}
                    />
                    <MaterialIcon name="eco" className="text-2xl relative z-10" filled />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-space-sm flex-wrap">
                      <h1 className="font-headline-md text-headline-md text-primary">Ask Aira</h1>
                      <span className="px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm uppercase">
                        {isLive ? 'Grounded Backend AI' : 'Demo Companion'}
                      </span>
                    </div>
                    <p className="font-body-sm text-body-sm text-on-surface-variant mt-space-xs">
                      {isLive
                        ? `Grounded in backend CPCB/OpenAQ observations, Open-Meteo forecasts, and deterministic Phase 4 rules for ${household.location}.`
                        : `Calm, science-backed guidance tailored to your home sensors and ${household.cityShort}'s sample airshed.`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-space-xs px-space-sm py-1.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm shrink-0 self-start sm:self-center">
                  <span className="w-2 h-2 rounded-full bg-secondary animate-pulse motion-reduce:animate-none" />
                  <span>
                    {household.location.split(',')[0]} · {isLive ? 'Live API' : 'Sample'}
                  </span>
                </div>
              </div>
            </section>

            {/* Chat Stream */}
            <section className="flex flex-col gap-space-lg" aria-live="polite">
              {isLive && messages.length === 0 && (
                <div className="rounded-xl bg-surface-container-low p-space-lg font-body-md text-body-md text-on-surface-variant">
                  Ask Aira any question about outdoor windows, indoor ventilation, or daily routines for{' '}
                  <strong className="text-primary">{household.location}</strong>. The backend fetches live environmental telemetry directly and falls back deterministically if Gemini is unavailable.
                </div>
              )}
              {messages.map((msg) =>
                msg.sender === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-xl lg:max-w-2xl rounded-xl rounded-tr-sm bg-primary-container text-on-primary px-space-lg py-space-md shadow-sm">
                      <p className="font-body-md text-body-md">{msg.text}</p>
                      <span className="block text-right font-label-sm text-label-sm text-on-primary-container mt-space-xs">
                        {household.primaryUserName.split(' ')[0]} · {msg.timestamp}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex items-start gap-space-md">
                    <div className="w-9 h-9 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0 mt-1">
                      <MaterialIcon name="auto_awesome" className="text-lg" filled />
                    </div>
                    <div className="flex flex-col gap-space-md flex-1 min-w-0">
                      <div className="rounded-xl rounded-tl-sm bg-surface-container-lowest p-space-lg shadow-sm flex flex-col gap-space-md">
                        {msg.mode && msg.mode !== 'demo' && (
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span
                              className={`px-2.5 py-0.5 rounded-full font-label-sm text-[11px] font-semibold ${
                                msg.mode === 'gemini_grounded'
                                  ? 'bg-secondary-container text-on-secondary-fixed-variant'
                                  : 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                              }`}
                            >
                              {msg.mode === 'gemini_grounded'
                                ? `Gemini Grounded${msg.modelUsed ? ` · ${msg.modelUsed}` : ''}`
                                : 'Deterministic Fallback'}
                            </span>
                            {msg.fallbackReason && (
                              <span className="font-label-sm text-label-sm text-on-surface-variant">
                                {msg.fallbackReason}
                              </span>
                            )}
                          </div>
                        )}
                        <p className="font-body-md text-body-md text-on-surface">{msg.text}</p>
                        {msg.secondaryText && (
                          <p className="font-body-md text-body-md text-on-surface">
                            {msg.secondaryText}
                          </p>
                        )}
                        {msg.safetyDisclaimers && msg.safetyDisclaimers.length > 0 && (
                          <div className="rounded-lg bg-surface-container-low px-space-sm py-space-xs font-label-sm text-label-sm text-on-surface-variant">
                            {msg.safetyDisclaimers[0]}
                          </div>
                        )}

                        {msg.cards && msg.cards.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md pt-space-xs">
                            {msg.cards.map((card) => {
                              const done = isCardCompleted(card);
                              return (
                                <div
                                  key={card.id}
                                  className="rounded-xl bg-surface-container-low p-space-md flex flex-col justify-between gap-space-sm"
                                >
                                  <div className="flex items-center justify-between gap-space-xs">
                                    <span
                                      className={`font-label-sm text-label-sm uppercase flex items-center gap-1 ${
                                        card.tone === 'secondary' ? 'text-secondary' : 'text-primary'
                                      }`}
                                    >
                                      <MaterialIcon name={card.iconName} className="text-base" />
                                      {card.eyebrow}
                                    </span>
                                    <span
                                      className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm ${
                                        card.tone === 'secondary'
                                          ? 'bg-secondary-container text-on-secondary-fixed-variant'
                                          : 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                                      }`}
                                    >
                                      {card.badge}
                                    </span>
                                  </div>

                                  <div>
                                    <div className="font-headline-sm text-headline-sm text-primary">
                                      {card.title}
                                    </div>
                                    <p className="font-body-sm text-body-sm text-on-surface-variant mt-space-xs">
                                      {card.description}
                                    </p>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 pt-space-xs">
                                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                                      {card.footerLeft}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleCardAction(card)}
                                      className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-colors shrink-0 ${
                                        done
                                          ? 'bg-secondary text-on-secondary'
                                          : card.tone === 'secondary'
                                          ? 'bg-primary-container text-on-primary hover:bg-secondary'
                                          : 'bg-secondary-container text-on-secondary-fixed-variant hover:bg-primary-container hover:text-on-primary'
                                      }`}
                                    >
                                      {done ? card.completedLabel : card.actionLabel}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-space-sm pt-space-sm text-on-surface-variant font-label-sm text-label-sm">
                          <span className="flex items-center gap-1">
                            <MaterialIcon name="verified" className="text-sm text-secondary" />
                            {msg.sourceAttribution || 'Based on household profile & sample feed'}
                          </span>
                          <div className="flex items-center gap-space-sm">
                            <button
                              type="button"
                              aria-label="Helpful"
                              onClick={() => toggleHelpful(msg.id)}
                              className={`transition-colors flex items-center gap-1 ${
                                msg.helpfulVoted ? 'text-secondary font-semibold' : 'hover:text-primary'
                              }`}
                            >
                              <MaterialIcon
                                name="thumb_up"
                                className="text-base"
                                filled={msg.helpfulVoted}
                              />
                            </button>
                            <button
                              type="button"
                              aria-label="Copy response"
                              onClick={() => void handleCopy(msg)}
                              className="hover:text-primary transition-colors flex items-center gap-1"
                            >
                              <MaterialIcon name="content_copy" className="text-base" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              )}

              {isLoading && (
                <div className="flex items-start gap-space-md">
                  <div className="w-9 h-9 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0 mt-1">
                    <MaterialIcon name="auto_awesome" className="text-lg animate-pulse" filled />
                  </div>
                  <div className="rounded-xl rounded-tl-sm bg-surface-container-lowest px-space-lg py-space-md shadow-sm flex items-center gap-2 text-on-surface-variant">
                    <span className="w-2 h-2 rounded-full bg-secondary animate-pulse" />
                    <span className="font-body-sm text-body-sm">
                      Aira is thinking with your household sensors...
                    </span>
                  </div>
                </div>
              )}

              {errorState && (
                <div className="rounded-xl bg-error-container/70 text-on-error-container p-space-md flex items-center justify-between gap-space-md">
                  <div className="flex items-center gap-space-sm">
                    <MaterialIcon name="error_outline" className="text-xl shrink-0" />
                    <span className="font-body-sm text-body-sm">{errorState.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void sendQuery(errorState.query, false)}
                    className="px-space-md py-1.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div ref={messagesEndRef} />
            </section>

            {/* Suggested Chips & Input Bar */}
            <section className="flex flex-col gap-space-md pt-space-sm">
              <div className="flex flex-wrap gap-space-sm">
                {DESKTOP_SUGGESTIONS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => void sendQuery(chip.label, true)}
                    className="px-space-md py-space-sm rounded-full bg-surface-container hover:bg-secondary-container text-on-surface hover:text-on-secondary-fixed-variant font-label-md text-label-md transition-colors flex items-center gap-1.5 shadow-sm"
                  >
                    <MaterialIcon name={chip.icon} className="text-base text-secondary" />
                    {chip.label}
                  </button>
                ))}
              </div>

              {(isRequestingPermission || isListening || voiceError) && (
                <div
                  role="status"
                  className={`rounded-2xl px-space-md py-space-sm flex items-center justify-between gap-space-sm ${
                    voiceError
                      ? 'bg-error-container/70 text-on-error-container'
                      : 'bg-secondary-container/70 text-on-secondary-fixed-variant'
                  }`}
                >
                  <div className="flex items-center gap-space-sm min-w-0">
                    {isListening ? (
                      <div className="flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
                        {[0.55, 0.9, 1.0, 0.7].map((mult, idx) => (
                          <span
                            key={idx}
                            className="w-1 rounded-full bg-secondary transition-all duration-75"
                            style={{
                              height: `${Math.max(4, Math.min(16, Math.round((0.2 + audioLevel * mult) * 16)))}px`,
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <MaterialIcon
                        name={voiceError ? 'mic_off' : 'mic'}
                        className="text-lg shrink-0"
                      />
                    )}
                    <span className="font-body-sm text-body-sm">
                      {voiceError
                        ? voiceError
                        : isRequestingPermission
                        ? 'Requesting microphone permission...'
                        : 'Listening... speak your air quality question aloud.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={voiceError ? clearVoiceError : stopListening}
                    className="px-space-sm py-1 rounded-full bg-surface-container-lowest/80 text-primary font-label-sm text-label-sm shrink-0 hover:bg-surface-container-lowest transition-colors"
                  >
                    {voiceError ? 'Dismiss' : 'Stop'}
                  </button>
                </div>
              )}

              <form
                onSubmit={handleFormSubmit}
                className="flex items-center gap-space-sm bg-surface-container-lowest rounded-full p-space-sm pl-space-lg shadow-md"
              >
                <MaterialIcon name="auto_awesome" className="text-secondary text-xl shrink-0" />
                <input
                  type="text"
                  value={inputValue}
                  onChange={(e) => {
                    if (voiceError) clearVoiceError();
                    setInputValue(e.target.value);
                  }}
                  placeholder={
                    isListening
                      ? 'Listening... speak or edit your question'
                      : 'Ask Aira about outdoor windows, indoor rooms, or family routines...'
                  }
                  className="flex-1 bg-transparent text-on-surface placeholder:text-on-surface-variant font-body-md text-body-md focus:outline-none min-w-0"
                />
                <button
                  type="button"
                  aria-label={isListening ? 'Stop voice input' : 'Ask with microphone'}
                  aria-pressed={isListening}
                  disabled={isRequestingPermission}
                  onClick={toggleListening}
                  title={isListening ? 'Stop voice input' : 'Ask with microphone'}
                  className={`relative w-10 h-10 rounded-full flex items-center justify-center transition-colors shrink-0 disabled:opacity-60 ${
                    isListening
                      ? 'bg-secondary text-on-secondary shadow-sm'
                      : 'bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-primary'
                  }`}
                >
                  {isListening && (
                    <span className="absolute inset-0 rounded-full bg-secondary/40 animate-ping motion-reduce:animate-none" />
                  )}
                  <MaterialIcon
                    name={isListening ? 'graphic_eq' : 'mic'}
                    className="text-xl relative z-10"
                  />
                </button>
                <button
                  type="submit"
                  disabled={!inputValue.trim() || isLoading}
                  className="px-space-lg h-10 rounded-full bg-primary-container hover:bg-secondary disabled:opacity-50 text-on-primary font-label-md text-label-md flex items-center gap-space-xs transition-colors shrink-0"
                >
                  <span>Send</span>
                  <MaterialIcon name="arrow_upward" className="text-base" />
                </button>
              </form>
            </section>
          </div>

          {/* Right Context & Trust Sidebar (4 cols on xl+, 2-col grid on md-lg) */}
          <aside className="xl:col-span-4 grid grid-cols-1 md:grid-cols-2 xl:flex xl:flex-col gap-space-lg min-w-0">
            <div className="rounded-xl bg-surface-container-low p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex items-center justify-between">
                <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                  {isLive ? 'Live Context' : 'Live Context (Sample)'}
                </span>
                <span className="font-label-sm text-label-sm text-secondary flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-secondary" />
                  {isLive ? (envStatus === 'error' ? 'Offline' : 'Backend') : 'Synced'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-space-sm">
                <div className="rounded-xl bg-surface-container-lowest p-space-md">
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    {isLive ? 'Indoor · Logged' : 'Indoor · Living'}
                  </span>
                  <div className="font-stat-display text-stat-display text-primary mt-space-xs">
                    {isLive ? (latestIndoorObs?.pm25 ?? '--') : livingRoomAqi}
                  </div>
                  <span className="font-label-sm text-label-sm text-secondary">
                    {isLive
                      ? latestIndoorObs
                        ? `${latestIndoorObs.name} (µg/m³)`
                        : 'No reading logged'
                      : `Pure · ${purifierBoosted ? 'Boost' : 'Eco'}`}
                  </span>
                </div>
                <div className="rounded-xl bg-surface-container-lowest p-space-md">
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    Outdoor · CPCB NAQI
                  </span>
                  <div className="font-stat-display text-stat-display text-on-tertiary-fixed-variant mt-space-xs">
                    {isLive ? (naqiValid ? liveEnv?.indianNaqi.aqi : '--') : station.aqi}
                  </div>
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    {isLive
                      ? naqiValid
                        ? liveEnv?.indianNaqi.category
                        : liveEnv?.forecastContext.pm25 != null
                        ? `Forecast ~${Math.round(liveEnv.forecastContext.pm25)}µg (Not NAQI)`
                        : liveEnv?.indianNaqi.status ?? 'Unavailable'
                      : `${station.aqiCategory} · ${Math.round(station.pm25)}µg`}
                  </span>
                </div>
              </div>
              {isLive && envStatus === 'error' && (
                <button
                  type="button"
                  onClick={() => setDataMode('demo')}
                  className="w-full py-2 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm"
                >
                  Backend offline — Switch to Demo Mode
                </button>
              )}

              <div className="rounded-xl bg-surface-container-lowest p-space-md flex flex-col gap-space-xs overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="font-label-md text-label-md text-primary">
                    Evening Trajectory
                  </span>
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    4 PM – 10 PM
                  </span>
                </div>
                <svg
                  aria-hidden="true"
                  className="w-full h-16 text-primary"
                  viewBox="0 0 240 64"
                >
                  <line
                    stroke="currentColor"
                    strokeOpacity="0.1"
                    strokeWidth="1"
                    x1="0"
                    x2="240"
                    y1="48"
                    y2="48"
                  />
                  <path
                    d="M 0 46 Q 40 44, 80 40 T 160 22 T 240 28"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="2.5"
                  />
                  <circle cx="80" cy="40" fill="currentColor" r="4" />
                </svg>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Outdoor particulate levels expected to rise after 6:00 PM.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-surface-container-lowest overflow-hidden shadow-sm flex flex-col">
              <BotanicalImage
                src={ASSETS.livingRoom}
                alt="Sunlit indoor living room corner with botanical plants beside an air purifier"
                className="w-full h-44 object-cover"
              />
              <div className="p-space-lg flex flex-col gap-space-xs">
                <span className="font-label-sm text-label-sm uppercase text-secondary">
                  Today&apos;s Priority
                </span>
                <h2 className="font-headline-sm text-headline-sm text-primary">
                  Protect Evening Sleep
                </h2>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Keep bedroom windows latched after 6:00 PM so Kabir&apos;s nursery stays under 25
                  AQI overnight.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* ==================== MOBILE VIEW (< md) ==================== */}
      <div className="md:hidden flex flex-col w-full pb-24">
        {/* Live Atmospheric Context Header Bar */}
        <div className="px-gutter pt-space-xs pb-space-sm">
          <div className="flex items-center justify-between gap-space-xs bg-surface-container-low p-2 rounded-xl shadow-sm">
            <div className="flex items-center gap-2 min-w-0 flex-1 px-1">
              <span className="w-2 h-2 rounded-full bg-secondary shrink-0 animate-ping" />
              <div className="flex flex-col min-w-0">
                <span className="font-label-sm text-label-sm text-on-surface-variant truncate">
                  Outdoor · {household.location.split(',')[0]}
                </span>
                <div className="flex items-baseline gap-1">
                  <span className="font-headline-sm text-headline-sm text-primary leading-none">
                    {isLive ? (naqiValid ? liveEnv?.indianNaqi.aqi : '--') : station.aqi}
                  </span>
                  <span className="font-label-sm text-label-sm text-secondary font-semibold">
                    {isLive ? (naqiValid ? 'NAQI' : 'NAQI N/A') : 'Sample'}
                  </span>
                </div>
              </div>
            </div>

            <div className="w-px h-7 bg-surface-container-highest shrink-0" />

            <div className="flex items-center gap-2 min-w-0 flex-1 px-1">
              <div className="w-6 h-6 rounded-full bg-secondary-container flex items-center justify-center shrink-0">
                <MaterialIcon name="spa" className="text-[15px] text-on-secondary-container" filled />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="font-label-sm text-label-sm text-on-surface-variant truncate">
                  {isLive ? latestIndoorObs?.name || 'Indoor Log' : 'Living Room'}
                </span>
                <div className="flex items-baseline gap-1">
                  <span className="font-headline-sm text-headline-sm text-primary leading-none">
                    {isLive ? (latestIndoorObs?.pm25 ?? '--') : livingRoomAqi}
                  </span>
                  <span className="font-label-sm text-label-sm text-secondary font-semibold">
                    {isLive ? (latestIndoorObs ? 'µg/m³' : 'None') : 'Pure'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              aria-label="Refresh telemetry"
              onClick={() =>
                showToast(
                  isLive
                    ? 'Ask Aira fetches fresh environmental data on every question'
                    : 'Atmospheric telemetry refreshed (Sample Feed)'
                )
              }
              className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors shrink-0"
            >
              <MaterialIcon name="sync" className="text-[16px]" />
            </button>
          </div>
        </div>

        {/* Chat History Stream */}
        <div className="flex flex-col px-gutter space-y-space-md pt-2">
          <div className="flex items-center justify-center">
            <span className="font-label-sm text-label-sm text-on-surface-variant bg-surface-container px-3 py-1 rounded-full shadow-sm">
              Today · Demonstration Model
            </span>
          </div>

          {messages.map((msg, idx) =>
            msg.sender === 'user' ? (
              <div key={msg.id} className="flex justify-end items-end gap-2 pl-8">
                <div className="bg-primary text-on-primary rounded-2xl rounded-br-xs px-space-md py-space-sm shadow-sm max-w-[92%]">
                  <p className="font-body-md text-body-md leading-relaxed text-on-primary">
                    {msg.text}
                  </p>
                  <span className="font-label-sm text-label-sm text-primary-fixed-dim block text-right mt-1.5 opacity-80">
                    {msg.timestamp}
                  </span>
                </div>
                <div className="w-7 h-7 rounded-full bg-surface-container-high flex items-center justify-center shrink-0 mb-0.5">
                  <MaterialIcon name="person" className="text-primary text-[15px]" />
                </div>
              </div>
            ) : (
              <div key={msg.id} className="flex items-start gap-2.5 pr-1">
                <div className="relative w-8 h-8 rounded-full bg-secondary-container flex items-center justify-center shrink-0 mt-1 shadow-sm">
                  <MaterialIcon name="eco" className="text-secondary text-[18px]" filled />
                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-secondary animate-pulse" />
                </div>
                <div className="flex flex-col space-y-space-sm flex-1 min-w-0">
                  <div className="bg-surface-container-lowest text-on-surface p-space-md rounded-2xl rounded-tl-xs shadow-md">
                    <div className="flex items-center justify-between pb-2 mb-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-label-md text-label-md text-primary font-semibold">
                          Aira Environmental Synthesis
                        </span>
                        <span className="px-1.5 py-0.5 bg-secondary-container text-on-secondary-container font-label-sm text-label-sm rounded-full">
                          Sample Forecast
                        </span>
                      </div>
                      <MaterialIcon
                        name="auto_awesome"
                        className="text-[16px] text-on-surface-variant shrink-0"
                      />
                    </div>

                    <p className="font-body-md text-body-md text-on-surface leading-relaxed">
                      {msg.text}
                    </p>
                    {msg.secondaryText && (
                      <p className="font-body-md text-body-md text-on-surface leading-relaxed mt-2">
                        {msg.secondaryText}
                      </p>
                    )}

                    {msg.cards?.map((card) => {
                      const done = isCardCompleted(card);
                      return (
                        <div
                          key={card.id}
                          className="mt-space-sm bg-surface-container-low p-space-md rounded-xl shadow-sm"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <div
                                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                  card.tone === 'secondary'
                                    ? 'bg-secondary-container text-secondary'
                                    : 'bg-tertiary-fixed text-on-tertiary-fixed'
                                }`}
                              >
                                <MaterialIcon name={card.iconName} className="text-[18px]" />
                              </div>
                              <div>
                                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider block">
                                  {card.eyebrow}
                                </span>
                                <span className="font-headline-sm text-headline-sm text-primary">
                                  {card.title}
                                </span>
                              </div>
                            </div>
                            <span className="font-label-sm text-label-sm px-2 py-0.5 bg-secondary-container text-secondary font-semibold rounded-full shrink-0">
                              {card.badge}
                            </span>
                          </div>

                          <p className="font-body-sm text-body-sm text-on-surface-variant mt-2">
                            {card.description}
                          </p>

                          <div className="mt-space-sm pt-1 flex items-center justify-between gap-2">
                            <span className="font-body-sm text-body-sm text-on-surface-variant flex items-center gap-1">
                              <MaterialIcon name="air" className="text-[15px]" />
                              {card.footerLeft}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCardAction(card)}
                              className={`flex items-center gap-1 px-3 py-1.5 rounded-full font-label-md text-label-md shadow-sm transition-colors shrink-0 ${
                                done
                                  ? 'bg-secondary text-on-secondary'
                                  : 'bg-primary text-on-primary'
                              }`}
                            >
                              <MaterialIcon
                                name={done ? 'check_circle' : 'bolt'}
                                className="text-[16px]"
                              />
                              <span>{done ? card.completedLabel : card.actionLabel}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {/* Botanical Context Card on initial reply */}
                    {idx === 1 && (
                      <div className="mt-space-md rounded-xl overflow-hidden shadow-sm relative">
                        <BotanicalImage
                          src={ASSETS.greenPathway}
                          alt="Defence Colony green canopy park"
                          className="w-full h-28 object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-primary/80 via-transparent to-transparent flex items-end p-2.5">
                          <div className="flex items-center justify-between w-full text-on-primary">
                            <div className="flex items-center gap-1">
                              <MaterialIcon name="park" className="text-[16px]" />
                              <span className="font-label-md text-label-md">
                                Defence Colony Park (850m)
                              </span>
                            </div>
                            <span className="font-label-sm text-label-sm bg-surface/20 backdrop-blur-md px-2 py-0.5 rounded-full">
                              Low pollen
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-3 text-on-surface-variant">
                      <span className="font-label-sm text-label-sm truncate pr-2">
                        {msg.sourceAttribution || 'Microclimate Sample Model'}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          aria-label="Helpful response"
                          onClick={() => toggleHelpful(msg.id)}
                          className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                            msg.helpfulVoted
                              ? 'bg-secondary-container text-secondary'
                              : 'bg-surface-container text-on-surface-variant hover:text-primary'
                          }`}
                        >
                          <MaterialIcon
                            name="thumb_up"
                            className="text-[15px]"
                            filled={msg.helpfulVoted}
                          />
                        </button>
                        <button
                          type="button"
                          aria-label="Copy advice"
                          onClick={() => void handleCopy(msg)}
                          className="w-7 h-7 rounded-full bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors"
                        >
                          <MaterialIcon name="content_copy" className="text-[15px]" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )
          )}

          {isLoading && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-container-lowest shadow-sm">
              <span className="w-2 h-2 rounded-full bg-secondary animate-pulse" />
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                Aira is thinking...
              </span>
            </div>
          )}

          {errorState && (
            <div className="rounded-xl bg-error-container/70 text-on-error-container p-3 flex items-center justify-between gap-2">
              <span className="font-body-sm text-body-sm">{errorState.message}</span>
              <button
                type="button"
                onClick={() => void sendQuery(errorState.query, false)}
                className="px-3 py-1 rounded-full bg-primary text-on-primary font-label-sm text-label-sm shrink-0"
              >
                Retry
              </button>
            </div>
          )}
        </div>

        {/* Suggested Inquiries Horizontal Tray */}
        <div className="mt-space-md pt-1 px-gutter">
          <div className="flex items-center gap-1.5 mb-2">
            <MaterialIcon name="tips_and_updates" className="text-[15px] text-secondary" />
            <span className="font-label-sm text-label-sm text-on-surface-variant">
              Suggested Inquiries
            </span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar -mx-gutter px-gutter">
            {MOBILE_SUGGESTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => void sendQuery(item.label, true)}
                className="flex items-center gap-1 px-3 py-1.5 bg-surface-container-low hover:bg-surface-container-high text-primary rounded-full font-label-md text-label-md shadow-sm whitespace-nowrap transition-colors shrink-0"
              >
                <MaterialIcon name={item.icon} className="text-[16px] text-secondary" />
                <span>{item.short ?? item.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Mobile Floating Input Dock */}
        <div className="fixed bottom-16 left-0 right-0 z-40 px-gutter pb-2 pt-2 bg-gradient-to-t from-surface via-surface/95 to-transparent flex flex-col gap-2">
          {(isRequestingPermission || isListening || voiceError) && (
            <div
              role="status"
              className={`rounded-2xl px-3 py-2 shadow-md flex items-center justify-between gap-2 ${
                voiceError
                  ? 'bg-error-container text-on-error-container'
                  : 'bg-secondary-container text-on-secondary-fixed-variant'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {isListening ? (
                  <div className="flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
                    {[0.55, 0.9, 1.0, 0.7].map((mult, idx) => (
                      <span
                        key={idx}
                        className="w-1 rounded-full bg-secondary transition-all duration-75"
                        style={{
                          height: `${Math.max(4, Math.min(16, Math.round((0.2 + audioLevel * mult) * 16)))}px`,
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <MaterialIcon
                    name={voiceError ? 'mic_off' : 'mic'}
                    className="text-[18px] shrink-0"
                  />
                )}
                <span className="font-body-sm text-body-sm leading-snug">
                  {voiceError
                    ? voiceError
                    : isRequestingPermission
                    ? 'Requesting microphone permission...'
                    : 'Listening... speak your air quality question'}
                </span>
              </div>
              <button
                type="button"
                onClick={voiceError ? clearVoiceError : stopListening}
                className="px-2.5 py-1 rounded-full bg-surface-container-lowest/85 text-primary font-label-sm text-label-sm shrink-0"
              >
                {voiceError ? 'Dismiss' : 'Stop'}
              </button>
            </div>
          )}

          <form
            onSubmit={handleFormSubmit}
            className="bg-surface-container-lowest p-1.5 pl-3 rounded-full shadow-lg flex items-center gap-2"
          >
            <button
              type="button"
              aria-label={isListening ? 'Stop voice input' : 'Ask with microphone'}
              aria-pressed={isListening}
              disabled={isRequestingPermission}
              onClick={toggleListening}
              className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 disabled:opacity-60 ${
                isListening
                  ? 'bg-secondary text-on-secondary shadow-sm'
                  : 'bg-surface-container text-on-surface-variant hover:text-primary'
              }`}
            >
              {isListening && (
                <span className="absolute inset-0 rounded-full bg-secondary/40 animate-ping motion-reduce:animate-none" />
              )}
              <MaterialIcon
                name={isListening ? 'graphic_eq' : 'mic'}
                className="text-[20px] relative z-10"
              />
            </button>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => {
                if (voiceError) clearVoiceError();
                setInputValue(e.target.value);
              }}
              placeholder={
                isListening
                  ? 'Listening... speak your question'
                  : 'Ask Aira about windows, commute, or rooms...'
              }
              className="flex-1 bg-transparent font-body-sm text-body-sm text-on-surface placeholder:text-outline focus:outline-none min-w-0"
            />
            <button
              type="submit"
              aria-label="Send query"
              disabled={!inputValue.trim() || isLoading}
              className="w-9 h-9 rounded-full bg-primary disabled:opacity-50 text-on-primary flex items-center justify-center hover:bg-primary-container transition-transform active:scale-95 shrink-0 shadow-sm"
            >
              <MaterialIcon name="arrow_upward" className="text-[18px]" />
            </button>
          </form>
        </div>
      </div>
    </>
  );
};

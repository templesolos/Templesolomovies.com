import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Film, RotateCcw, Send, Sparkles, Users, WifiOff } from 'lucide-react';
import {
  loadMenuTheme,
  MENU_THEME_EVENT,
  MENU_THEME_STORAGE_KEY,
  type MenuThemeMode,
} from '../../utils/menuTheme';

interface GeminiMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  error?: boolean;
  retryPrompt?: string;
}

type GeminiConnectionState = 'idle' | 'connecting' | 'thinking' | 'error';

interface GeminiAIChatViewProps {
  onBack: () => void;
}

const STARTER_PROMPTS = [
  'Recommend 5 gripping sci-fi thrillers to watch tonight',
  'Give me a spoiler-free plot summary of Inception (2010)',
  'Who are the main cast and director of Dune: Part Two?',
  'Suggest top Nigerian Nollywood dramas from Temple Cinema',
];

export function GeminiSparkleIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="geminiSparkGrad" x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="45%" stopColor="#9B72CB" />
          <stop offset="100%" stopColor="#D96570" />
        </linearGradient>
      </defs>
      <path
        d="M14 2C14.7 8.4 19.6 13.3 26 14C19.6 14.7 14.7 19.6 14 26C13.3 19.6 8.4 14.7 2 14C8.4 13.3 13.3 8.4 14 2Z"
        fill="url(#geminiSparkGrad)"
      />
      <circle cx="22.5" cy="5.5" r="1.5" fill="#F59E0B" />
    </svg>
  );
}

function renderInlineMarkdown(text: string, keyPrefix: string, isDark: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}_${partIdx++}`;
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className={`font-bold ${isDark ? 'text-[#FAFAFA]' : 'text-[#050505]'}`}>
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className={`rounded px-1.5 py-0.5 font-mono text-[12px] ${
            isDark ? 'bg-white/10 text-[#F5C563]' : 'bg-black/10 text-[#1D4ED8]'
          }`}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className={`font-semibold underline ${
              isDark ? 'text-[#F5C563] hover:text-[#E6A93C]' : 'text-[#0084FF] hover:text-[#0066CC]'
            }`}
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function MarkdownReply({ text, isDark }: { text: string; isDark: boolean }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { ordered: boolean; items: string[] } | null = null;
  let blockIdx = 0;

  const bodyTextClass = isDark ? 'text-[#E4E4E7]' : 'text-[#1C1E21]';
  const headingClass = isDark ? 'text-[#FAFAFA]' : 'text-[#050505]';

  const flushList = () => {
    if (!listItems) return;
    const key = `list_${blockIdx++}`;
    if (listItems.ordered) {
      blocks.push(
        <ol key={key} className={`list-decimal pl-5 space-y-1 text-[13.5px] leading-relaxed ${bodyTextClass}`}>
          {listItems.items.map((item, i) => (
            <li key={`${key}_${i}`}>{renderInlineMarkdown(item, `${key}_${i}`, isDark)}</li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={key} className={`list-disc pl-5 space-y-1 text-[13.5px] leading-relaxed ${bodyTextClass}`}>
          {listItems.items.map((item, i) => (
            <li key={`${key}_${i}`}>{renderInlineMarkdown(item, `${key}_${i}`, isDark)}</li>
          ))}
        </ul>
      );
    }
    listItems = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      flushList();
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      if (!listItems || listItems.ordered) {
        flushList();
        listItems = { ordered: false, items: [] };
      }
      listItems.items.push(bulletMatch[1]);
      continue;
    }

    const orderedMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (orderedMatch) {
      if (!listItems || !listItems.ordered) {
        flushList();
        listItems = { ordered: true, items: [] };
      }
      listItems.items.push(orderedMatch[1]);
      continue;
    }

    flushList();

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h4 key={`h3_${blockIdx++}`} className={`text-[13.5px] font-bold pt-1 ${headingClass}`}>
          {renderInlineMarkdown(trimmed.slice(4), `h3_${i}`, isDark)}
        </h4>
      );
    } else if (trimmed.startsWith('## ')) {
      blocks.push(
        <h3 key={`h2_${blockIdx++}`} className={`text-[14.5px] font-extrabold pt-1 ${headingClass}`}>
          {renderInlineMarkdown(trimmed.slice(3), `h2_${i}`, isDark)}
        </h3>
      );
    } else if (trimmed.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1_${blockIdx++}`} className={`text-[15px] font-extrabold pt-1 ${headingClass}`}>
          {renderInlineMarkdown(trimmed.slice(2), `h1_${i}`, isDark)}
        </h2>
      );
    } else if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={`bq_${blockIdx++}`}
          className={`border-l-2 pl-3 text-[13px] italic ${
            isDark ? 'border-[#E6A93C] text-[#A1A1AA]' : 'border-[#4285F4] text-[#4B5563]'
          }`}
        >
          {renderInlineMarkdown(trimmed.slice(2), `bq_${i}`, isDark)}
        </blockquote>
      );
    } else {
      blocks.push(
        <p key={`p_${blockIdx++}`} className={`text-[13.5px] leading-relaxed ${bodyTextClass}`}>
          {renderInlineMarkdown(trimmed, `p_${i}`, isDark)}
        </p>
      );
    }
  }

  flushList();

  return <div className="space-y-1.5">{blocks}</div>;
}

export function GeminiAIChatView({ onBack }: GeminiAIChatViewProps) {
  const [themeMode, setThemeMode] = useState<MenuThemeMode>(() => loadMenuTheme());
  const isDark = themeMode === 'dark';

  useEffect(() => {
    const onThemeEvent = (e: Event) => {
      const next = (e as CustomEvent<MenuThemeMode>).detail;
      if (next === 'dark' || next === 'light') setThemeMode(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === MENU_THEME_STORAGE_KEY) setThemeMode(loadMenuTheme());
    };
    window.addEventListener(MENU_THEME_EVENT, onThemeEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(MENU_THEME_EVENT, onThemeEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const [messages, setMessages] = useState<GeminiMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text: "Hi! I'm **Gemini AI**, your Temple Cinema movie assistant.\n\nAsk me for **recommendations**, **plot summaries**, **cast & director info**, or help finding what to watch next!",
    },
  ]);
  const [input, setInput] = useState('');
  const [connectionState, setConnectionState] = useState<GeminiConnectionState>('idle');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const endRef = useRef<HTMLDivElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const pendingReconnectPromptRef = useRef<string | null>(null);

  const isBusy = connectionState === 'connecting' || connectionState === 'thinking';

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, connectionState]);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  const sendPrompt = useCallback(
    async (promptText: string, options?: { isRetry?: boolean; retryErrorMsgId?: string }) => {
      const clean = promptText.trim();
      if (!clean) return;
      if (activeAbortRef.current) return;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOnline(false);
        setConnectionState('error');
        pendingReconnectPromptRef.current = clean;
        const offlineMsg = "You're offline. We'll reconnect automatically when you're back online.";
        if (!options?.isRetry) {
          setMessages((prev) => [
            ...prev,
            { id: `u_${Date.now()}`, role: 'user', text: clean },
            {
              id: `err_${Date.now()}`,
              role: 'model',
              text: offlineMsg,
              error: true,
              retryPrompt: clean,
            },
          ]);
          setInput('');
        }
        return;
      }

      const prompt = clean;
      const modelMsgId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (options?.isRetry && options.retryErrorMsgId) {
        setMessages((prev) => prev.filter((m) => m.id !== options.retryErrorMsgId));
      } else {
        setMessages((prev) => [
          ...prev,
          { id: `u_${Date.now()}`, role: 'user', text: clean },
        ]);
        setInput('');
      }

      setConnectionState('thinking');
      const controller = new AbortController();
      activeAbortRef.current = controller;
      pendingReconnectPromptRef.current = null;

      try {
        const res = await fetch('/api/gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt }),
          signal: controller.signal,
        });

        const rawText = await res.text();
        let data: { text?: string; reply?: string; error?: string } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as typeof data) : {};
        } catch {
          data = {};
        }

        if (!res.ok) {
          const isHtmlFallback =
            rawText.toLowerCase().includes('<!doctype html') || rawText.includes('<div id="root">');
          const serverError =
            data?.error ||
            (!isHtmlFallback && rawText.trim() ? rawText.trim() : '') ||
            `Gemini AI request failed (${res.status}).`;
          throw new Error(serverError);
        }

        const replyText = (data?.text ?? data?.reply ?? '').trim();
        if (!replyText) {
          throw new Error(data?.error || 'Gemini AI returned an empty response.');
        }

        setMessages((prev) => [
          ...prev,
          { id: modelMsgId, role: 'model', text: replyText },
        ]);
        setConnectionState('idle');
      } catch (err) {
        if (controller.signal.aborted && err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        console.error('Gemini AI chat error:', err);
        const messageText =
          err instanceof Error ? err.message : 'Something went wrong reaching Gemini AI.';
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsOnline(false);
          pendingReconnectPromptRef.current = clean;
        }
        setConnectionState('error');
        setMessages((prev) => [
          ...prev,
          {
            id: `err_${Date.now()}`,
            role: 'model',
            text: messageText,
            error: true,
            retryPrompt: clean,
          },
        ]);
      } finally {
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null;
        }
      }
    },
    []
  );

  useEffect(() => {
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleOnline = () => {
      setIsOnline(true);
      const pending = pendingReconnectPromptRef.current;
      if (pending && !activeAbortRef.current) {
        pendingReconnectPromptRef.current = null;
        const errBubble = [...messagesRef.current].reverse().find((m) => m.error && m.retryPrompt);
        void sendPrompt(pending, {
          isRetry: true,
          retryErrorMsgId: errBubble?.id,
        });
      } else {
        setConnectionState((prev) => (prev === 'error' ? 'idle' : prev));
      }
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [sendPrompt]);

  const handleReset = () => {
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    pendingReconnectPromptRef.current = null;
    setConnectionState('idle');
    setMessages([
      {
        id: 'welcome',
        role: 'model',
        text: "Hi! I'm **Gemini AI**, your Temple Cinema movie assistant.\n\nAsk me for **recommendations**, **plot summaries**, **cast & director info**, or help finding what to watch next!",
      },
    ]);
    setInput('');
  };

  return (
    <div
      className={`min-h-[calc(100dvh-64px)] w-full flex justify-center transition-colors ${
        isDark ? 'bg-[#050507]' : 'bg-[#F0F2F5]'
      }`}
    >
      <section
        aria-label="Gemini AI Movie Assistant"
        className={`w-full max-w-[680px] min-h-[calc(100dvh-64px)] sm:my-4 sm:min-h-0 sm:h-[calc(100dvh-108px)] sm:rounded-3xl sm:border sm:shadow-xl flex flex-col overflow-hidden ${
          isDark
            ? 'bg-[#0B0B10] sm:border-white/[0.08] text-[#FAFAFA]'
            : 'bg-[#F0F2F5] sm:border-black/10 text-[#050505]'
        }`}
      >
        {/* Header */}
        <header
          className={`flex items-center justify-between gap-2 px-3 py-2 border-b shrink-0 ${
            isDark
              ? 'bg-[#101016] border-white/[0.08]'
              : 'bg-white border-black/10'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Menu"
              className={`min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full active:scale-95 transition-all cursor-pointer shrink-0 ${
                isDark ? 'text-[#FAFAFA] hover:bg-white/10' : 'text-[#050505] hover:bg-[#F0F2F5]'
              }`}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#4285F4]/15 via-[#9B72CB]/15 to-[#D96570]/15 border border-[#9B72CB]/30 shrink-0">
              <GeminiSparkleIcon className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h1
                className={`font-display text-base font-extrabold truncate ${
                  isDark ? 'text-[#FAFAFA]' : 'text-[#050505]'
                }`}
              >
                Gemini AI
              </h1>
              <p
                className={`text-[11px] font-medium truncate ${
                  isDark ? 'text-[#A1A1AA]' : 'text-[#65676B]'
                }`}
              >
                {!isOnline
                  ? "You're offline"
                  : connectionState === 'connecting'
                    ? 'Connecting...'
                    : connectionState === 'thinking'
                      ? 'Gemini AI is thinking...'
                      : connectionState === 'error'
                        ? 'Connection interrupted'
                        : 'Movie Assistant · Plots, Cast & Picks'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleReset}
            title="New conversation"
            aria-label="Reset conversation"
            className={`min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full active:scale-95 transition-all cursor-pointer shrink-0 ${
              isDark
                ? 'bg-[#171720] text-[#FAFAFA] hover:bg-[#20202C]'
                : 'bg-[#F0F2F5] text-[#050505] hover:bg-[#E4E6EB]'
            }`}
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </header>

        {!isOnline && (
          <div
            role="status"
            className={`flex items-center gap-2 border-b px-3.5 py-2 text-xs font-semibold shrink-0 ${
              isDark
                ? 'bg-amber-950/50 border-amber-500/30 text-amber-200'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>You&apos;re offline — chat history is saved and will reconnect automatically.</span>
          </div>
        )}

        {/* Message List */}
        <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-3">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div
                    className={`h-7 w-7 rounded-full border shadow-xs flex items-center justify-center shrink-0 mb-0.5 ${
                      isDark ? 'bg-[#15151E] border-white/10' : 'bg-white border-black/10'
                    }`}
                  >
                    <GeminiSparkleIcon className="h-4.5 w-4.5" />
                  </div>
                )}
                <div
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 shadow-xs ${
                    isUser
                      ? isDark
                        ? 'rounded-br-md bg-[#E6A93C] text-[#050507] font-medium'
                        : 'rounded-br-md bg-[#0084FF] text-white'
                      : msg.error
                        ? isDark
                          ? 'rounded-bl-md bg-red-950/60 border border-red-500/35 text-red-200 space-y-2'
                          : 'rounded-bl-md bg-red-50 border border-red-200 text-red-700 space-y-2'
                        : isDark
                          ? 'rounded-bl-md bg-[#14141D] text-[#FAFAFA] border border-white/[0.08]'
                          : 'rounded-bl-md bg-white text-[#050505] border border-black/5'
                  }`}
                >
                  {isUser ? (
                    <p className="text-[13.5px] leading-snug whitespace-pre-wrap break-words">
                      {msg.text}
                    </p>
                  ) : msg.error ? (
                    <>
                      <p className="text-xs font-medium">{msg.text}</p>
                      {msg.retryPrompt && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void sendPrompt(msg.retryPrompt!, {
                              isRetry: true,
                              retryErrorMsgId: msg.id,
                            })
                          }
                          className={`min-h-[48px] inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold disabled:opacity-50 cursor-pointer ${
                            isDark
                              ? 'bg-[#1D1014] border-red-400/40 text-red-200 hover:bg-red-900/40'
                              : 'bg-white border-red-300 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <MarkdownReply text={msg.text} isDark={isDark} />
                  )}
                </div>
              </div>
            );
          })}

          {/* Starter Suggestions */}
          {messages.length <= 1 && !isBusy && (
            <div className="pt-2 space-y-2">
              <p
                className={`text-[11px] font-semibold uppercase tracking-wider px-1 ${
                  isDark ? 'text-[#A1A1AA]' : 'text-[#65676B]'
                }`}
              >
                Try asking
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {STARTER_PROMPTS.map((prompt, idx) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendPrompt(prompt)}
                    className={`min-h-[48px] flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-left text-xs font-semibold active:scale-[0.98] transition-all cursor-pointer ${
                      isDark
                        ? 'bg-[#14141D] border border-white/[0.08] text-[#FAFAFA] hover:border-[#E6A93C]/50'
                        : 'bg-white text-[#050505] shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    {idx % 2 === 0 ? (
                      <Film className={`h-4 w-4 shrink-0 ${isDark ? 'text-[#E6A93C]' : 'text-[#0084FF]'}`} />
                    ) : idx === 1 ? (
                      <Sparkles className="h-4 w-4 text-[#9B72CB] shrink-0" />
                    ) : (
                      <Users className="h-4 w-4 text-[#D96570] shrink-0" />
                    )}
                    <span className="leading-snug">{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Connecting / Thinking Indicator */}
          {isBusy && (
            <div className="flex items-end gap-2">
              <div
                className={`h-7 w-7 rounded-full border shadow-xs flex items-center justify-center shrink-0 ${
                  isDark ? 'bg-[#15151E] border-white/10' : 'bg-white border-black/10'
                }`}
              >
                <GeminiSparkleIcon className="h-4.5 w-4.5 animate-pulse" />
              </div>
              <div
                className={`rounded-2xl rounded-bl-md border px-4 py-2.5 shadow-xs flex items-center gap-1.5 ${
                  isDark ? 'bg-[#14141D] border-white/[0.08]' : 'bg-white border-black/5'
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-[#4285F4] animate-bounce" />
                <span className="h-2 w-2 rounded-full bg-[#9B72CB] animate-bounce [animation-delay:120ms]" />
                <span className="h-2 w-2 rounded-full bg-[#D96570] animate-bounce [animation-delay:240ms]" />
                <span className={`ml-1 text-xs font-medium ${isDark ? 'text-[#A1A1AA]' : 'text-[#65676B]'}`}>
                  {connectionState === 'connecting'
                    ? 'Connecting to Gemini AI...'
                    : 'Gemini AI is thinking...'}
                </span>
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Bottom Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(input);
          }}
          className={`flex items-center gap-2 border-t px-3 py-2.5 shrink-0 pb-[calc(0.65rem+env(safe-area-inset-bottom))] sm:pb-2.5 ${
            isDark
              ? 'bg-[#101016] border-white/[0.08]'
              : 'bg-white border-black/10'
          }`}
        >
          <Fragment>
            <input
              type="text"
              maxLength={2000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about movies, plots, cast..."
              className={`flex-1 min-h-[48px] rounded-full px-4 py-2 text-sm focus:outline-none focus:ring-2 ${
                isDark
                  ? 'bg-[#181822] text-[#FAFAFA] placeholder:text-[#8E8E98] border border-white/[0.08] focus:ring-[#E6A93C]'
                  : 'bg-[#F0F2F5] text-[#050505] placeholder:text-[#65676B] focus:ring-[#0084FF]'
              }`}
            />
            <button
              type="submit"
              disabled={!input.trim() || isBusy}
              aria-label="Send to Gemini AI"
              className={`min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full active:scale-95 disabled:opacity-45 transition-all cursor-pointer shrink-0 ${
                isDark
                  ? 'bg-[#E6A93C] text-[#050507] hover:bg-[#F5C563]'
                  : 'bg-[#0084FF] text-white hover:bg-[#0073E6]'
              }`}
            >
              <Send className="h-4.5 w-4.5" />
            </button>
          </Fragment>
        </form>
      </section>
    </div>
  );
}

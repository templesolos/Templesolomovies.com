import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Film, RotateCcw, Send, Sparkles, Users, WifiOff } from 'lucide-react';
import { streamGeminiChat } from '../../utils/geminiSse';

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

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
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
        <strong key={key} className="font-bold text-[#050505]">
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
          className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[12px] text-[#1D4ED8]"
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
            className="font-semibold text-[#0084FF] underline hover:text-[#0066CC]"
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

function MarkdownReply({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { ordered: boolean; items: string[] } | null = null;
  let blockIdx = 0;

  const flushList = () => {
    if (!listItems) return;
    const key = `list_${blockIdx++}`;
    if (listItems.ordered) {
      blocks.push(
        <ol key={key} className="list-decimal pl-5 space-y-1 text-[13.5px] leading-relaxed text-[#1C1E21]">
          {listItems.items.map((item, i) => (
            <li key={`${key}_${i}`}>{renderInlineMarkdown(item, `${key}_${i}`)}</li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={key} className="list-disc pl-5 space-y-1 text-[13.5px] leading-relaxed text-[#1C1E21]">
          {listItems.items.map((item, i) => (
            <li key={`${key}_${i}`}>{renderInlineMarkdown(item, `${key}_${i}`)}</li>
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
        <h4 key={`h3_${blockIdx++}`} className="text-[13.5px] font-bold text-[#050505] pt-1">
          {renderInlineMarkdown(trimmed.slice(4), `h3_${i}`)}
        </h4>
      );
    } else if (trimmed.startsWith('## ')) {
      blocks.push(
        <h3 key={`h2_${blockIdx++}`} className="text-[14.5px] font-extrabold text-[#050505] pt-1">
          {renderInlineMarkdown(trimmed.slice(3), `h2_${i}`)}
        </h3>
      );
    } else if (trimmed.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1_${blockIdx++}`} className="text-[15px] font-extrabold text-[#050505] pt-1">
          {renderInlineMarkdown(trimmed.slice(2), `h1_${i}`)}
        </h2>
      );
    } else if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={`bq_${blockIdx++}`}
          className="border-l-3 border-[#4285F4] pl-3 text-[13px] italic text-[#4B5563]"
        >
          {renderInlineMarkdown(trimmed.slice(2), `bq_${i}`)}
        </blockquote>
      );
    } else {
      blocks.push(
        <p key={`p_${blockIdx++}`} className="text-[13.5px] leading-relaxed text-[#1C1E21]">
          {renderInlineMarkdown(trimmed, `p_${i}`)}
        </p>
      );
    }
  }

  flushList();

  return <div className="space-y-1.5">{blocks}</div>;
}

export function GeminiAIChatView({ onBack }: GeminiAIChatViewProps) {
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

      const historyPayload = messagesRef.current
        .filter((m) => m.id !== 'welcome' && !m.error)
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text }));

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

      setConnectionState('connecting');
      const controller = new AbortController();
      activeAbortRef.current = controller;
      pendingReconnectPromptRef.current = null;
      let createdModelBubble = false;

      try {
        const result = await streamGeminiChat({
          message: clean,
          history: historyPayload,
          signal: controller.signal,
          onConnecting: () => setConnectionState('connecting'),
          onChunk: (fullText) => {
            setConnectionState('thinking');
            if (!createdModelBubble) {
              createdModelBubble = true;
              setMessages((prev) => [
                ...prev,
                { id: modelMsgId, role: 'model', text: fullText },
              ]);
            } else {
              setMessages((prev) =>
                prev.map((m) => (m.id === modelMsgId ? { ...m, text: fullText } : m))
              );
            }
          },
        });

        if (!createdModelBubble) {
          setMessages((prev) => [
            ...prev,
            { id: modelMsgId, role: 'model', text: result.reply },
          ]);
        } else {
          setMessages((prev) =>
            prev.map((m) => (m.id === modelMsgId ? { ...m, text: result.reply } : m))
          );
        }
        setConnectionState('idle');
      } catch (err) {
        if (controller.signal.aborted && !err) {
          return;
        }
        const messageText =
          err instanceof Error ? err.message : 'Something went wrong reaching Gemini AI.';
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsOnline(false);
          pendingReconnectPromptRef.current = clean;
        }
        setConnectionState('error');
        setMessages((prev) => {
          const withoutPartial = createdModelBubble
            ? prev.filter((m) => m.id !== modelMsgId)
            : prev;
          return [
            ...withoutPartial,
            {
              id: `err_${Date.now()}`,
              role: 'model',
              text: messageText,
              error: true,
              retryPrompt: clean,
            },
          ];
        });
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
    <div className="min-h-[calc(100dvh-64px)] w-full bg-[#F0F2F5] flex justify-center">
      <section
        aria-label="Gemini AI Movie Assistant"
        className="w-full max-w-[440px] min-h-[calc(100dvh-64px)] sm:my-4 sm:min-h-0 sm:h-[calc(100dvh-108px)] sm:rounded-3xl sm:border sm:border-black/10 sm:shadow-xl bg-[#F0F2F5] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-2 bg-white px-3 py-2 border-b border-black/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Menu"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full text-[#050505] hover:bg-[#F0F2F5] active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#4285F4]/15 via-[#9B72CB]/15 to-[#D96570]/15 border border-[#9B72CB]/25 shrink-0">
              <GeminiSparkleIcon className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base font-extrabold text-[#050505] truncate">
                Gemini AI
              </h1>
              <p className="text-[11px] font-medium text-[#65676B] truncate">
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
            className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full bg-[#F0F2F5] text-[#050505] hover:bg-[#E4E6EB] active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </header>

        {!isOnline && (
          <div
            role="status"
            className="flex items-center gap-2 bg-amber-50 border-b border-amber-200 px-3.5 py-2 text-xs font-semibold text-amber-800 shrink-0"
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
                  <div className="h-7 w-7 rounded-full bg-white border border-black/10 shadow-xs flex items-center justify-center shrink-0 mb-0.5">
                    <GeminiSparkleIcon className="h-4.5 w-4.5" />
                  </div>
                )}
                <div
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 shadow-xs ${
                    isUser
                      ? 'rounded-br-md bg-[#0084FF] text-white'
                      : msg.error
                        ? 'rounded-bl-md bg-red-50 border border-red-200 text-red-700 space-y-2'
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
                          className="min-h-[48px] inline-flex items-center gap-1.5 rounded-xl bg-white border border-red-300 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <MarkdownReply text={msg.text} />
                  )}
                </div>
              </div>
            );
          })}

          {/* Starter Suggestions */}
          {messages.length <= 1 && !isBusy && (
            <div className="pt-2 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#65676B] px-1">
                Try asking
              </p>
              <div className="grid grid-cols-1 gap-2">
                {STARTER_PROMPTS.map((prompt, idx) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendPrompt(prompt)}
                    className="min-h-[48px] flex items-center gap-2.5 rounded-2xl bg-white px-3.5 py-2.5 text-left text-xs font-semibold text-[#050505] shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:bg-[#F7F8FA] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    {idx % 2 === 0 ? (
                      <Film className="h-4 w-4 text-[#0084FF] shrink-0" />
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
              <div className="h-7 w-7 rounded-full bg-white border border-black/10 shadow-xs flex items-center justify-center shrink-0">
                <GeminiSparkleIcon className="h-4.5 w-4.5 animate-pulse" />
              </div>
              <div className="rounded-2xl rounded-bl-md bg-white border border-black/5 px-4 py-2.5 shadow-xs flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#4285F4] animate-bounce" />
                <span className="h-2 w-2 rounded-full bg-[#9B72CB] animate-bounce [animation-delay:120ms]" />
                <span className="h-2 w-2 rounded-full bg-[#D96570] animate-bounce [animation-delay:240ms]" />
                <span className="ml-1 text-xs font-medium text-[#65676B]">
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
          className="flex items-center gap-2 bg-white border-t border-black/10 px-3 py-2.5 shrink-0 pb-[calc(0.65rem+env(safe-area-inset-bottom))] sm:pb-2.5"
        >
          <Fragment>
            <input
              type="text"
              maxLength={2000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about movies, plots, cast..."
              className="flex-1 min-h-[48px] rounded-full bg-[#F0F2F5] px-4 py-2 text-sm text-[#050505] placeholder:text-[#65676B] focus:outline-none focus:ring-2 focus:ring-[#0084FF]"
            />
            <button
              type="submit"
              disabled={!input.trim() || isBusy}
              aria-label="Send to Gemini AI"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full bg-[#0084FF] text-white hover:bg-[#0073E6] active:scale-95 disabled:opacity-45 transition-all cursor-pointer shrink-0"
            >
              <Send className="h-4.5 w-4.5" />
            </button>
          </Fragment>
        </form>
      </section>
    </div>
  );
}

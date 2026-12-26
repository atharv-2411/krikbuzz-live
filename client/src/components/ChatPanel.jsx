import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const MAX_CHARS = 500;

/** Formats an ISO timestamp to a short HH:MM string in local time. */
function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Classifies an API error into a user-facing message.
 * Exported for unit testing without a DOM.
 */
export function classifyError(err) {
  if (err?.status === 422) {
    return err.message || 'Your message was rejected by moderation.';
  }
  if (err?.status === 429) {
    return 'Too many messages — please wait a moment before sending again.';
  }
  if (err?.status === 401) {
    return 'You must be signed in to send messages.';
  }
  return 'Could not send message. Please try again.';
}

/**
 * Merges an incoming WS chat message into the existing list.
 * Deduplicates by id so the sender does not see the message twice
 * (once from the REST response, once from the broadcast).
 * Exported for unit testing without a DOM.
 */
export function mergeIncoming(messages, incoming) {
  if (messages.some((m) => m.id === incoming.id)) return messages;
  return [...messages, incoming];
}

export default function ChatPanel({ matchId, token, user, incomingMessage }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const bottomRef = useRef(null);

  // Fetch history on mount.
  useEffect(() => {
    if (!token) { setLoading(false); return; }
    let cancelled = false;
    api.getChatHistory(matchId, token)
      .then((data) => {
        if (!cancelled) setMessages(data.messages || []);
      })
      .catch(() => {
        // Non-fatal: show empty chat rather than an error page.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [matchId, token]);

  // Append incoming WS chat messages (deduplication handled by mergeIncoming).
  useEffect(() => {
    if (!incomingMessage) return;
    setMessages((prev) => mergeIncoming(prev, incomingMessage));
  }, [incomingMessage]);

  // Auto-scroll to bottom when messages change.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function handleSend() {
    const trimmed = text.trim();
    if (!trimmed || sending || !token) return;
    setSending(true);
    setSendError('');
    try {
      const data = await api.sendChatMessage(matchId, trimmed, token);
      // Add the REST response immediately; WS broadcast will be deduped.
      setMessages((prev) => mergeIncoming(prev, data.message));
      setText('');
    } catch (err) {
      setSendError(classifyError(err));
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  const charsLeft = MAX_CHARS - text.length;
  const overLimit = charsLeft < 0;
  const canSend = !!token && !!text.trim() && !sending && !overLimit;

  return (
    <section className="flex flex-col rounded-2xl border border-white/10 bg-[#111827] shadow-lg">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
        <h2 className="text-base font-bold text-white">Fan Chat</h2>
        <span className="flex items-center gap-1.5 text-xs text-slate-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Live
        </span>
      </div>

      {/* Message list */}
      <div className="flex-1 overflow-y-auto px-4 py-3" style={{ maxHeight: '320px', minHeight: '160px' }}>
        {loading ? (
          <p className="text-center text-xs text-slate-400 py-6">Loading chat…</p>
        ) : messages.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-xs text-slate-400">
            No messages yet. Be the first to say something!
          </p>
        ) : (
          <ul className="space-y-2.5">
            {messages.map((msg) => {
              const isOwn = user && msg.userId === user.id;
              return (
                <li key={msg.id} className={`flex flex-col gap-0.5 ${isOwn ? 'items-end' : 'items-start'}`}>
                  <div className={`flex items-baseline gap-2 ${isOwn ? 'flex-row-reverse' : ''}`}>
                    <span className="text-[11px] font-semibold text-emerald-400">
                      {isOwn ? 'You' : (msg.userName || 'Fan')}
                    </span>
                    <span className="text-[10px] text-slate-500">{formatTime(msg.createdAt)}</span>
                  </div>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-sm leading-snug ${
                      isOwn
                        ? 'rounded-tr-sm bg-emerald-500/20 text-emerald-100'
                        : 'rounded-tl-sm bg-slate-800 text-slate-200'
                    }`}
                  >
                    {msg.text}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input area */}
      <div className="border-t border-white/10 px-4 py-3">
        {!token ? (
          <p className="text-center text-xs text-slate-400">
            Sign in to join the conversation.
          </p>
        ) : (
          <>
            {sendError && (
              <p role="alert" className="mb-2 rounded-xl bg-rose-500/15 px-3 py-1.5 text-xs text-rose-300">
                {sendError}
              </p>
            )}
            <div className="flex items-end gap-2">
              <div className="relative flex-1">
                <textarea
                  value={text}
                  onChange={(e) => { setText(e.target.value); setSendError(''); }}
                  onKeyDown={handleKeyDown}
                  placeholder="Say something…"
                  rows={1}
                  maxLength={MAX_CHARS + 10}
                  disabled={sending}
                  className="w-full resize-none rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
                  style={{ minHeight: '38px', maxHeight: '96px' }}
                />
                {text.length > MAX_CHARS - 60 && (
                  <span
                    className={`absolute bottom-2 right-2 text-[10px] tabular-nums ${
                      overLimit ? 'text-rose-400' : 'text-slate-500'
                    }`}
                  >
                    {charsLeft}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleSend}
                disabled={!canSend}
                className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {sending ? '…' : 'Send'}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

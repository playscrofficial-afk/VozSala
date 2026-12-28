import { CornerUpLeft, Hash, Lock, Send, SmilePlus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ALLOWED_REACTIONS, type ChatMessage } from '../shared/protocol';

const QUICK_INSERT_EMOJIS = ['👍', '🔥', '😂', '❤️', '🎮', '👏', '😮', '🤝', '💪', '⚡', '🎯', '🚀'];

interface DiscordChatFeedProps {
  channelName: string;
  channelTopic?: string;
  isPrivate?: boolean;
  messages: ChatMessage[];
  selfId: string | null;
  typingNames: string[];
  compact?: boolean;
  placeholder?: string;
  onSend: (text: string, replyToId?: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onDelete: (messageId: string) => void;
  onTyping: () => void;
}

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'J';
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
}

function formatDateLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return 'Hoy';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return 'Ayer';
  }
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

function formatFullTimestamp(ts: number): string {
  const label = formatDateLabel(ts);
  const time = formatTime(ts);
  if (label === 'Hoy') return `hoy a las ${time}`;
  if (label === 'Ayer') return `ayer a las ${time}`;
  return `${label} ${time}`;
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function renderMessageText(text: string): ReactNode {
  const urlRegex = /(https?:\/\/[^\s<>]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, i) => {
    if (/^https?:\/\/[^\s<>]+$/i.test(part)) {
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#8FA8FF] hover:underline break-all"
        >
          {part}
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export function DiscordChatFeed({
  channelName,
  channelTopic,
  isPrivate = false,
  messages,
  selfId,
  typingNames,
  compact = false,
  placeholder,
  onSend,
  onReact,
  onDelete,
  onTyping,
}: DiscordChatFeedProps) {
  const [draft, setDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [emojiMenuForMsg, setEmojiMenuForMsg] = useState<string | null>(null);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const messageElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevCountRef = useRef(0);

  useEffect(() => {
    if (messages.length > prevCountRef.current) {
      endRef.current?.scrollIntoView({ behavior: prevCountRef.current === 0 ? 'auto' : 'smooth' });
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  useEffect(() => {
    setReplyingTo(null);
    setEmojiMenuForMsg(null);
    setComposerEmojiOpen(false);
    prevCountRef.current = 0;
  }, [channelName]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onSend(text, replyingTo?.id);
    setDraft('');
    setReplyingTo(null);
    setComposerEmojiOpen(false);
  };

  const jumpToMessage = (id: string) => {
    const el = messageElsRef.current.get(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(id);
    window.setTimeout(() => setHighlightedId((curr) => (curr === id ? null : curr)), 1400);
  };

  const typingText = useMemo(() => {
    if (typingNames.length === 0) return null;
    if (typingNames.length === 1) return `${typingNames[0]} está escribiendo...`;
    if (typingNames.length === 2) return `${typingNames[0]} y ${typingNames[1]} están escribiendo...`;
    return `${typingNames[0]}, ${typingNames[1]} y más están escribiendo...`;
  }, [typingNames]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#141720]/70">
      {/* Scrollable Discord-style Message Feed */}
      <div
        className={`flex-1 overflow-y-auto studio-scroll ${compact ? 'px-3 py-3' : 'px-4 sm:px-6 py-5'}`}
        onClick={() => {
          if (emojiMenuForMsg) setEmojiMenuForMsg(null);
        }}
      >
        {/* Welcome banner at top of channel */}
        <div className={`${compact ? 'pb-4 mb-4' : 'pb-6 mb-6'} border-b border-white/[0.06]`}>
          <div
            className={`${compact ? 'w-10 h-10 mb-2.5' : 'w-14 h-14 mb-3'} rounded-2xl bg-[#5B7CFA]/16 border border-[#5B7CFA]/30 flex items-center justify-center text-[#A5B4FC]`}
          >
            {isPrivate ? (
              <Lock className={compact ? 'w-5 h-5' : 'w-7 h-7'} />
            ) : (
              <Hash className={compact ? 'w-5 h-5' : 'w-7 h-7'} />
            )}
          </div>
          <h3 className={`font-display font-bold text-white ${compact ? 'text-base' : 'text-2xl'}`}>
            {compact
              ? `Chat de ${channelName}`
              : isPrivate
                ? `Chat privado: ${channelName}`
                : `Te damos la bienvenida a #${channelName}`}
          </h3>
          <p className="mt-1 text-xs sm:text-sm text-[#8D94A2]">
            {channelTopic ||
              (isPrivate
                ? 'Solo las personas con el código o enlace pueden leer y escribir aquí.'
                : `Este es el comienzo del canal #${channelName}.`)}
          </p>
        </div>

        {/* Messages */}
        <div className="space-y-0.5">
          {messages.map((msg, idx) => {
            const prev = idx > 0 ? messages[idx - 1] : null;
            const showDateDivider = !prev || dayKey(prev.timestamp) !== dayKey(msg.timestamp);
            const isGrouped =
              !showDateDivider &&
              !msg.replyTo &&
              prev !== null &&
              prev.senderId === msg.senderId &&
              msg.timestamp - prev.timestamp < 5 * 60 * 1000;
            const isOwn = msg.senderId === selfId;
            const isHighlighted = highlightedId === msg.id;

            return (
              <div key={msg.id}>
                {showDateDivider && (
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 h-px bg-white/[0.07]" />
                    <span className="text-[11px] font-medium text-[#7D8596] whitespace-nowrap">
                      {formatDateLabel(msg.timestamp)}
                    </span>
                    <div className="flex-1 h-px bg-white/[0.07]" />
                  </div>
                )}

                <div
                  ref={(el) => {
                    if (el) messageElsRef.current.set(msg.id, el);
                    else messageElsRef.current.delete(msg.id);
                  }}
                  className={`group relative rounded-lg px-2 transition-colors duration-200 ${
                    isGrouped ? 'py-0.5' : 'pt-2 pb-1 mt-1'
                  } ${
                    isHighlighted
                      ? 'bg-[#5B7CFA]/20'
                      : 'hover:bg-white/[0.035]'
                  }`}
                >
                  {/* Reply snippet preview above message */}
                  {msg.replyTo && (
                    <button
                      type="button"
                      onClick={() => jumpToMessage(msg.replyTo!.id)}
                      className={`flex items-center gap-1.5 text-xs text-[#8D94A2] hover:text-[#E2E6EE] mb-1 ${
                        compact ? 'pl-10' : 'pl-12'
                      } max-w-full cursor-pointer text-left`}
                    >
                      <span className="w-4 h-2.5 border-l-2 border-t-2 border-white/[0.2] rounded-tl-md shrink-0 -mb-1" />
                      <span
                        className="font-semibold shrink-0"
                        style={{ color: msg.replyTo.senderColor }}
                      >
                        {msg.replyTo.senderName}
                      </span>
                      <span className="truncate opacity-80">{msg.replyTo.text}</span>
                    </button>
                  )}

                  <div className="flex items-start gap-3">
                    {/* Left gutter: avatar or quiet hover timestamp */}
                    <div className={`${compact ? 'w-8' : 'w-10'} shrink-0 flex justify-center`}>
                      {isGrouped ? (
                        <span className="font-mono-tabular text-[10px] text-[#6E7687] opacity-0 group-hover:opacity-100 transition-opacity pt-1 select-none">
                          {formatTime(msg.timestamp)}
                        </span>
                      ) : (
                        <div
                          className={`${compact ? 'w-8 h-8 text-xs' : 'w-10 h-10 text-sm'} rounded-full flex items-center justify-center font-display font-semibold text-white select-none mt-0.5`}
                          style={{
                            background: `linear-gradient(145deg, ${msg.senderColor}, ${msg.senderColor}CC)`,
                          }}
                        >
                          {getInitials(msg.senderName)}
                        </div>
                      )}
                    </div>

                    {/* Message body */}
                    <div className="flex-1 min-w-0">
                      {!isGrouped && (
                        <div className="flex items-baseline gap-2 mb-0.5">
                          <span
                            className="font-display font-semibold text-sm leading-tight truncate"
                            style={{ color: msg.senderColor }}
                          >
                            {msg.senderName}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[#6E7687] whitespace-nowrap">
                            {formatFullTimestamp(msg.timestamp)}
                          </span>
                        </div>
                      )}

                      <p className="text-[14px] leading-[1.45] text-[#E6E9F0] whitespace-pre-wrap break-words">
                        {renderMessageText(msg.text)}
                      </p>

                      {/* Reaction chips */}
                      {msg.reactions && msg.reactions.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {msg.reactions.map((r) => {
                            const reacted = selfId ? r.peerIds.includes(selfId) : false;
                            return (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={() => onReact(msg.id, r.emoji)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs border transition-colors cursor-pointer ${
                                  reacted
                                    ? 'bg-[#5B7CFA]/20 border-[#5B7CFA]/50 text-[#DCE4FF]'
                                    : 'bg-[#1D212C] border-white/[0.08] text-[#CBD1DC] hover:border-white/[0.2]'
                                }`}
                              >
                                <span>{r.emoji}</span>
                                <span className="font-mono-tabular text-[11px]">
                                  {r.peerIds.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Floating Discord hover toolbar */}
                  <div
                    className={`absolute right-2 -top-3 z-10 flex items-center gap-0.5 rounded-lg bg-[#1A1E28] border border-white/[0.1] shadow-lg px-1 py-0.5 transition-opacity ${
                      emojiMenuForMsg === msg.id
                        ? 'opacity-100 pointer-events-auto'
                        : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
                    }`}
                  >
                    {!compact &&
                      ALLOWED_REACTIONS.slice(0, 3).map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => onReact(msg.id, emoji)}
                          className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white/[0.1] text-sm cursor-pointer"
                          title={`Reaccionar con ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEmojiMenuForMsg((curr) => (curr === msg.id ? null : msg.id));
                      }}
                      className="w-7 h-7 flex items-center justify-center rounded-md text-[#9BA1AE] hover:text-white hover:bg-white/[0.1] cursor-pointer"
                      title="Más reacciones"
                      aria-label="Más reacciones"
                    >
                      <SmilePlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingTo(msg);
                        inputRef.current?.focus();
                      }}
                      className="w-7 h-7 flex items-center justify-center rounded-md text-[#9BA1AE] hover:text-white hover:bg-white/[0.1] cursor-pointer"
                      title="Responder"
                      aria-label="Responder"
                    >
                      <CornerUpLeft className="w-3.5 h-3.5" />
                    </button>
                    {isOwn && (
                      <button
                        type="button"
                        onClick={() => onDelete(msg.id)}
                        className="w-7 h-7 flex items-center justify-center rounded-md text-[#9BA1AE] hover:text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                        title="Eliminar mensaje"
                        aria-label="Eliminar mensaje"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Expanded reaction popover */}
                    {emojiMenuForMsg === msg.id && (
                      <div
                        className="absolute right-0 top-9 flex items-center gap-1 rounded-xl bg-[#1F2430] border border-white/[0.12] shadow-2xl p-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {ALLOWED_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              onReact(msg.id, emoji);
                              setEmojiMenuForMsg(null);
                            }}
                            className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-white/[0.12] text-base cursor-pointer"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      </div>

      {/* Composer footer */}
      <div className={`${compact ? 'px-3 pb-3 pt-1' : 'px-4 sm:px-6 pb-4 pt-1'} shrink-0 relative`}>
        {/* Reply preview bar */}
        {replyingTo && (
          <div className="mb-1.5 flex items-center justify-between gap-2 rounded-t-xl rounded-b-md bg-[#1D2230] border border-white/[0.08] px-3.5 py-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <CornerUpLeft className="w-3.5 h-3.5 text-[#9BA1AE] shrink-0" />
              <span className="text-[#9BA1AE] shrink-0">Respondiendo a</span>
              <span className="font-semibold truncate" style={{ color: replyingTo.senderColor }}>
                {replyingTo.senderName}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setReplyingTo(null)}
              className="text-[#8D94A2] hover:text-white cursor-pointer shrink-0"
              aria-label="Cancelar respuesta"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Quick Emoji Picker */}
        {composerEmojiOpen && (
          <div className="absolute bottom-[74px] right-4 sm:right-6 z-20 grid grid-cols-6 gap-1 rounded-2xl bg-[#1F2430] border border-white/[0.12] shadow-2xl p-2">
            {QUICK_INSERT_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  setDraft((prev) => `${prev}${emoji}`);
                  setComposerEmojiOpen(false);
                  inputRef.current?.focus();
                }}
                className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-white/[0.1] text-lg cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 rounded-xl bg-[#1C202B] border border-white/[0.09] focus-within:border-[#5B7CFA]/60 px-3 py-2 transition-colors"
        >
          <input
            ref={inputRef}
            type="text"
            maxLength={600}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (e.target.value.trim()) onTyping();
            }}
            placeholder={placeholder || `Enviar un mensaje a #${channelName}`}
            className="flex-1 min-w-0 bg-transparent text-sm text-[#F1F3F7] placeholder:text-[#6E7687] focus:outline-none py-1"
          />
          <button
            type="button"
            onClick={() => setComposerEmojiOpen((v) => !v)}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-[#9BA1AE] hover:text-white hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer"
            aria-label="Insertar emoji"
            title="Insertar emoji"
          >
            <SmilePlus className="w-4 h-4" />
          </button>
          <button
            type="submit"
            disabled={!draft.trim()}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#5B7CFA] hover:bg-[#4B6BF0] disabled:opacity-35 disabled:cursor-not-allowed text-white transition-colors shrink-0 cursor-pointer"
            aria-label="Enviar mensaje"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>

        {/* Typing indicator line */}
        <div className="h-4 px-1 pt-1 flex items-center">
          {typingText && (
            <span className="text-[11px] font-medium text-[#9BA1AE] truncate">{typingText}</span>
          )}
        </div>
      </div>
    </div>
  );
}

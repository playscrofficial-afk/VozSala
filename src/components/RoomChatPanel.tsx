import { Hash, X } from 'lucide-react';
import type { ChatMessage } from '../shared/protocol';
import { DiscordChatFeed } from './DiscordChatFeed';

interface RoomChatPanelProps {
  roomName: string;
  messages: ChatMessage[];
  selfId: string | null;
  typingNames: string[];
  onSend: (text: string, replyToId?: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onDelete: (messageId: string) => void;
  onTyping: () => void;
  onClose: () => void;
}

export function RoomChatPanel({
  roomName,
  messages,
  selfId,
  typingNames,
  onSend,
  onReact,
  onDelete,
  onTyping,
  onClose,
}: RoomChatPanelProps) {
  return (
    <aside className="flex flex-col h-full bg-[#12151D] border-l border-white/[0.08]">
      <div className="flex items-center justify-between gap-2 px-4 h-16 border-b border-white/[0.07] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Hash className="w-4 h-4 text-[#8D94A2] shrink-0" />
          <h2 className="font-display font-semibold text-sm text-[#F1F3F7] truncate">
            {roomName}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 flex items-center justify-center rounded-lg text-[#8D94A2] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          aria-label="Cerrar chat"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0">
        <DiscordChatFeed
          channelName={roomName}
          channelTopic="Chat en vivo dentro de esta sala de voz."
          messages={messages}
          selfId={selfId}
          typingNames={typingNames}
          compact
          placeholder="Mensaje a la sala..."
          onSend={onSend}
          onReact={onReact}
          onDelete={onDelete}
          onTyping={onTyping}
        />
      </div>
    </aside>
  );
}

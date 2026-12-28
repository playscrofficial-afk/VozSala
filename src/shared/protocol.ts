export const AVATAR_COLORS = [
  '#5B7CFA', // cobalt
  '#10B981', // emerald
  '#F59E0B', // amber
  '#EF4444', // crimson
  '#06B6D4', // teal
  '#EC4899', // rose
  '#8B5CF6', // indigo
  '#84CC16', // lime
] as const;

export type AvatarColor = (typeof AVATAR_COLORS)[number];

export const ALLOWED_REACTIONS = ['👍', '🔥', '😂', '❤️', '🎮'] as const;

export interface RoomSummary {
  code: string;
  name: string;
  game: string;
  maxUsers: number;
  memberCount: number;
  isDefault: boolean;
  memberNames: string[];
  createdAt: number;
}

export interface TextChannelSummary {
  id: string;
  name: string;
  topic: string;
  messageCount: number;
  isPrivate: boolean;
  isDefault: boolean;
  code?: string;
}

export interface PeerState {
  id: string;
  displayName: string;
  color: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  joinedAt: number;
  isHost: boolean;
  hasMic: boolean;
}

export interface ChatReaction {
  emoji: string;
  peerIds: string[];
}

export interface ChatReplyPreview {
  id: string;
  senderName: string;
  senderColor: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  roomCode: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
  replyTo?: ChatReplyPreview;
  reactions?: ChatReaction[];
}

export interface RoomDetail {
  code: string;
  name: string;
  game: string;
  maxUsers: number;
  isDefault: boolean;
  createdAt: number;
}

export type ServerMessage =
  | { type: 'rooms:list'; rooms: RoomSummary[] }
  | { type: 'channels:list'; channels: TextChannelSummary[]; selfId: string }
  | { type: 'channel:created'; channel: TextChannelSummary; messages: ChatMessage[] }
  | { type: 'channel:joined'; channel: TextChannelSummary; messages: ChatMessage[] }
  | { type: 'channel:history'; channelId: string; messages: ChatMessage[] }
  | { type: 'channel:message'; channelId: string; message: ChatMessage }
  | { type: 'channel:updated'; channelId: string; message: ChatMessage }
  | { type: 'channel:deleted'; channelId: string; messageId: string }
  | { type: 'channel:typing'; channelId: string; peerId: string; displayName: string }
  | { type: 'room:created'; room: RoomSummary }
  | {
      type: 'room:joined';
      room: RoomDetail;
      selfId: string;
      peers: PeerState[];
      messages: ChatMessage[];
    }
  | { type: 'room:left'; code: string }
  | { type: 'peer:joined'; peer: PeerState }
  | { type: 'peer:left'; peerId: string; newHostId?: string }
  | {
      type: 'peer:updated';
      peerId: string;
      muted: boolean;
      deafened: boolean;
      speaking: boolean;
      hasMic: boolean;
    }
  | { type: 'rtc:offer'; fromPeerId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:answer'; fromPeerId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:ice'; fromPeerId: string; candidate: RTCIceCandidateInit }
  | { type: 'chat:message'; message: ChatMessage }
  | { type: 'chat:updated'; message: ChatMessage }
  | { type: 'chat:deleted'; messageId: string }
  | { type: 'chat:typing'; peerId: string; displayName: string }
  | { type: 'error'; message: string; code?: string };

export type ClientMessage =
  | { type: 'rooms:get' }
  | { type: 'profile:update'; displayName: string; color: string }
  | { type: 'channel:create'; name: string; topic?: string; isPrivate?: boolean }
  | { type: 'channel:join'; code: string }
  | { type: 'channel:open'; channelId: string }
  | { type: 'channel:send'; channelId: string; text: string; replyToId?: string }
  | { type: 'channel:react'; channelId: string; messageId: string; emoji: string }
  | { type: 'channel:delete'; channelId: string; messageId: string }
  | { type: 'channel:typing'; channelId: string }
  | { type: 'room:create'; name: string; game?: string; maxUsers?: number }
  | {
      type: 'room:join';
      code: string;
      displayName: string;
      color: string;
      muted?: boolean;
      deafened?: boolean;
      hasMic?: boolean;
    }
  | { type: 'room:leave' }
  | {
      type: 'peer:update';
      muted?: boolean;
      deafened?: boolean;
      speaking?: boolean;
      hasMic?: boolean;
    }
  | { type: 'rtc:offer'; toPeerId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:answer'; toPeerId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:ice'; toPeerId: string; candidate: RTCIceCandidateInit }
  | { type: 'chat:send'; text: string; replyToId?: string }
  | { type: 'chat:react'; messageId: string; emoji: string }
  | { type: 'chat:delete'; messageId: string }
  | { type: 'chat:typing' };

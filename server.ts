import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_COLORS = new Set([
  '#5B7CFA',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#06B6D4',
  '#EC4899',
  '#8B5CF6',
  '#84CC16',
]);

const ALLOWED_REACTIONS = new Set(['👍', '🔥', '😂', '❤️', '🎮']);

interface PeerInternal {
  id: string;
  ws: WebSocket;
  displayName: string;
  color: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  hasMic: boolean;
  joinedAt: number;
  roomCode: string | null;
  lastChatAt: number;
  chatBurst: number;
  lastTypingAt: number;
  lastRoomCreateAt: number;
  joinedPrivateChannels: Set<string>;
  isAlive: boolean;
}

interface ChatReactionInternal {
  emoji: string;
  peerIds: string[];
}

interface ChatReplyPreviewInternal {
  id: string;
  senderName: string;
  senderColor: string;
  text: string;
}

interface ChatMessageInternal {
  id: string;
  roomCode: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
  replyTo?: ChatReplyPreviewInternal;
  reactions?: ChatReactionInternal[];
}

interface TextChannelInternal {
  id: string;
  name: string;
  topic: string;
  isPrivate: boolean;
  isDefault: boolean;
  code?: string;
  createdAt: number;
  messages: ChatMessageInternal[];
}

interface RoomInternal {
  code: string;
  name: string;
  game: string;
  maxUsers: number;
  isDefault: boolean;
  seriesKey?: string;
  seriesIndex?: number;
  createdAt: number;
  lastEmptyAt: number | null;
  hostPeerId: string | null;
  peers: Map<string, PeerInternal>;
  messages: ChatMessageInternal[];
}

interface DefaultSeriesSpec {
  key: string;
  baseCode: string;
  codePrefix: string;
  name: string;
  game: string;
  maxUsers: number;
  order: number;
}

const DEFAULT_SERIES: DefaultSeriesSpec[] = [
  {
    key: 'general',
    baseCode: 'ESCUAD',
    codePrefix: 'ESCUAD',
    name: 'Escuadrón principal',
    game: 'General',
    maxUsers: 8,
    order: 0,
  },
  {
    key: 'competitivo',
    baseCode: 'RANKED',
    codePrefix: 'RANKED',
    name: 'Partidas clasificatorias',
    game: 'Competitivo',
    maxUsers: 5,
    order: 1,
  },
  {
    key: 'varios',
    baseCode: 'LIBRE0',
    codePrefix: 'LIBRE',
    name: 'Charla libre',
    game: 'Varios',
    maxUsers: 12,
    order: 2,
  },
];

const SERIES_ORDER = new Map(DEFAULT_SERIES.map((s) => [s.key, s.order]));

const MAX_ROOMS = 60;
const MAX_MESSAGES_PER_ROOM = 100;
const MAX_MESSAGES_PER_CHANNEL = 150;
const EMPTY_CUSTOM_ROOM_TTL_MS = 30 * 60 * 1000;

const rooms = new Map<string, RoomInternal>();
const textChannels = new Map<string, TextChannelInternal>();
const clients = new Map<WebSocket, PeerInternal>();

const MAX_CHANNELS = 60;

function seedTextChannels() {
  const defaults = [
    { id: 'general', name: 'general', topic: 'Charla abierta con toda la comunidad' },
    { id: 'partidas', name: 'partidas', topic: 'Comparte códigos, links e invita a jugar' },
    { id: 'equipo', name: 'equipo', topic: 'Organiza tu grupo antes de entrar a voz' },
  ];
  for (const ch of defaults) {
    textChannels.set(ch.id, {
      ...ch,
      isPrivate: false,
      isDefault: true,
      createdAt: Date.now(),
      messages: [],
    });
  }
}

seedTextChannels();

function slugifyChannelName(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 28);
  return normalized;
}

function toTextChannelSummary(ch: TextChannelInternal) {
  return {
    id: ch.id,
    name: ch.name,
    topic: ch.topic,
    messageCount: ch.messages.length,
    isPrivate: ch.isPrivate,
    isDefault: ch.isDefault,
    ...(ch.isPrivate && ch.code ? { code: ch.code } : {}),
  };
}

function getPublicTextChannelSummaries() {
  return Array.from(textChannels.values())
    .filter((ch) => !ch.isPrivate)
    .sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.createdAt - b.createdAt;
    })
    .map(toTextChannelSummary);
}

function findPrivateChannelByCode(code: string): TextChannelInternal | undefined {
  for (const ch of textChannels.values()) {
    if (ch.isPrivate && ch.code === code) return ch;
  }
  return undefined;
}

function generateChannelCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += alphabet[bytes[i] % alphabet.length];
    }
    if (!findPrivateChannelByCode(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function broadcastToChannelAudience(
  ch: TextChannelInternal,
  payload: unknown,
  excludePeerId?: string,
) {
  const serialized = JSON.stringify(payload);
  for (const [ws, p] of clients.entries()) {
    if (p.id === excludePeerId || ws.readyState !== WebSocket.OPEN) continue;
    if (!ch.isPrivate || p.joinedPrivateChannels.has(ch.id)) {
      ws.send(serialized);
    }
  }
}

function broadcastPublicChannelsList() {
  const publicList = getPublicTextChannelSummaries();
  for (const [ws, p] of clients.entries()) {
    if (ws.readyState === WebSocket.OPEN) {
      const privateList = Array.from(p.joinedPrivateChannels)
        .map((id) => textChannels.get(id))
        .filter((ch): ch is TextChannelInternal => Boolean(ch))
        .map(toTextChannelSummary);
      sendJson(ws, {
        type: 'channels:list',
        channels: [...publicList, ...privateList],
        selfId: p.id,
      });
    }
  }
}

function canAccessChannel(peer: PeerInternal, ch: TextChannelInternal): boolean {
  return !ch.isPrivate || peer.joinedPrivateChannels.has(ch.id);
}

function toggleReactionOnMessage(msg: ChatMessageInternal, emoji: string, peerId: string): boolean {
  if (!ALLOWED_REACTIONS.has(emoji)) return false;
  if (!msg.reactions) msg.reactions = [];
  const existing = msg.reactions.find((r) => r.emoji === emoji);
  if (existing) {
    if (existing.peerIds.includes(peerId)) {
      existing.peerIds = existing.peerIds.filter((id) => id !== peerId);
      if (existing.peerIds.length === 0) {
        msg.reactions = msg.reactions.filter((r) => r.emoji !== emoji);
      }
    } else {
      existing.peerIds.push(peerId);
    }
  } else {
    msg.reactions.push({ emoji, peerIds: [peerId] });
  }
  return true;
}

function buildReplyPreview(
  messages: ChatMessageInternal[],
  replyToId: unknown,
): ChatReplyPreviewInternal | undefined {
  if (typeof replyToId !== 'string' || !replyToId) return undefined;
  const target = messages.find((m) => m.id === replyToId);
  if (!target) return undefined;
  return {
    id: target.id,
    senderName: target.senderName,
    senderColor: target.senderColor,
    text: target.text.slice(0, 140),
  };
}

function checkChatRateLimit(peer: PeerInternal, now: number): boolean {
  if (now - peer.lastChatAt < 1000) {
    peer.chatBurst += 1;
    if (peer.chatBurst > 5) {
      sendJson(peer.ws, { type: 'error', message: 'Estás enviando mensajes demasiado rápido.' });
      return false;
    }
  } else {
    peer.chatBurst = 0;
  }
  peer.lastChatAt = now;
  return true;
}

function seedDefaultRooms() {
  for (const s of DEFAULT_SERIES) {
    rooms.set(s.baseCode, {
      code: s.baseCode,
      name: s.name,
      game: s.game,
      maxUsers: s.maxUsers,
      isDefault: true,
      seriesKey: s.key,
      seriesIndex: 1,
      createdAt: Date.now(),
      lastEmptyAt: null,
      hostPeerId: null,
      peers: new Map(),
      messages: [],
    });
  }
}

seedDefaultRooms();

function makeSeriesOverflowCode(prefix: string, index: number): string {
  const candidate = `${prefix}${index}`.slice(0, 10);
  if (!rooms.has(candidate)) return candidate;
  return generateRoomCode();
}

function reconcileAutoRooms() {
  for (const series of DEFAULT_SERIES) {
    const family = Array.from(rooms.values())
      .filter((r) => r.seriesKey === series.key)
      .sort((a, b) => (a.seriesIndex ?? 1) - (b.seriesIndex ?? 1));

    if (family.length === 0) continue;

    // 1. Remove redundant empty overflow rooms (>= 2) if another room already has free space
    let openCount = family.filter((r) => r.peers.size < r.maxUsers).length;
    for (let i = family.length - 1; i >= 0; i--) {
      const candidate = family[i];
      if ((candidate.seriesIndex ?? 1) > 1 && candidate.peers.size === 0 && openCount > 1) {
        rooms.delete(candidate.code);
        family.splice(i, 1);
        openCount -= 1;
      }
    }

    // 2. If every room in this series is full, auto-spawn the next numbered room beside it
    if (openCount === 0 && rooms.size < MAX_ROOMS) {
      const usedIndices = new Set(family.map((r) => r.seriesIndex ?? 1));
      let nextIndex = 2;
      while (usedIndices.has(nextIndex)) {
        nextIndex += 1;
      }
      const code = makeSeriesOverflowCode(series.codePrefix, nextIndex);
      rooms.set(code, {
        code,
        name: `${series.name} ${nextIndex}`,
        game: series.game,
        maxUsers: series.maxUsers,
        isDefault: true,
        seriesKey: series.key,
        seriesIndex: nextIndex,
        createdAt: Date.now(),
        lastEmptyAt: null,
        hostPeerId: null,
        peers: new Map(),
        messages: [],
      });
    }
  }
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function sanitizeColor(value: unknown): string {
  if (typeof value === 'string' && ALLOWED_COLORS.has(value)) {
    return value;
  }
  return '#5B7CFA';
}

function sanitizeRoomCode(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

function generateRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += alphabet[bytes[i] % alphabet.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function toRoomSummary(room: RoomInternal) {
  return {
    code: room.code,
    name: room.name,
    game: room.game,
    maxUsers: room.maxUsers,
    memberCount: room.peers.size,
    isDefault: room.isDefault,
    memberNames: Array.from(room.peers.values())
      .slice(0, 6)
      .map((p) => p.displayName),
    createdAt: room.createdAt,
  };
}

function toPeerPublic(peer: PeerInternal, hostPeerId: string | null) {
  return {
    id: peer.id,
    displayName: peer.displayName,
    color: peer.color,
    muted: peer.muted,
    deafened: peer.deafened,
    speaking: peer.speaking,
    hasMic: peer.hasMic,
    joinedAt: peer.joinedAt,
    isHost: peer.id === hostPeerId,
  };
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getSortedRoomSummaries() {
  return Array.from(rooms.values())
    .sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      if (a.isDefault && b.isDefault) {
        const orderA = SERIES_ORDER.get(a.seriesKey ?? '') ?? 99;
        const orderB = SERIES_ORDER.get(b.seriesKey ?? '') ?? 99;
        if (orderA !== orderB) return orderA - orderB;
        return (a.seriesIndex ?? 1) - (b.seriesIndex ?? 1);
      }
      if (b.peers.size !== a.peers.size) return b.peers.size - a.peers.size;
      return b.createdAt - a.createdAt;
    })
    .map(toRoomSummary);
}

function broadcastRoomsList() {
  const payload = JSON.stringify({ type: 'rooms:list', rooms: getSortedRoomSummaries() });
  for (const ws of clients.keys()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function broadcastToRoom(room: RoomInternal, payload: unknown, excludePeerId?: string) {
  const serialized = JSON.stringify(payload);
  for (const peer of room.peers.values()) {
    if (peer.id !== excludePeerId && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}

function removePeerFromCurrentRoom(peer: PeerInternal) {
  if (!peer.roomCode) return;
  const room = rooms.get(peer.roomCode);
  const oldCode = peer.roomCode;
  peer.roomCode = null;
  peer.speaking = false;

  if (!room) return;
  room.peers.delete(peer.id);

  let newHostId: string | undefined;
  if (room.hostPeerId === peer.id) {
    const nextPeer = room.peers.values().next().value;
    room.hostPeerId = nextPeer ? nextPeer.id : null;
    newHostId = room.hostPeerId ?? undefined;
  }

  if (room.peers.size === 0 && !room.isDefault) {
    room.lastEmptyAt = Date.now();
  }

  broadcastToRoom(room, {
    type: 'peer:left',
    peerId: peer.id,
    newHostId,
  });

  sendJson(peer.ws, { type: 'room:left', code: oldCode });
  reconcileAutoRooms();
  broadcastRoomsList();
}

function isValidSdp(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return typeof obj.type === 'string' && typeof obj.sdp === 'string' && obj.sdp.length < 40000;
}

function isValidCandidate(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return typeof obj.candidate === 'string' && obj.candidate.length < 4096;
}

const app = express();
app.use(express.json({ limit: '16kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

app.get('/api/rooms', (_req, res) => {
  res.json({ rooms: getSortedRoomSummaries() });
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 64 * 1024,
});

wss.on('connection', (ws) => {
  const peer: PeerInternal = {
    id: crypto.randomUUID(),
    ws,
    displayName: 'Jugador',
    color: '#5B7CFA',
    muted: false,
    deafened: false,
    speaking: false,
    hasMic: true,
    joinedAt: Date.now(),
    roomCode: null,
    lastChatAt: 0,
    chatBurst: 0,
    lastTypingAt: 0,
    lastRoomCreateAt: 0,
    joinedPrivateChannels: new Set(),
    isAlive: true,
  };

  clients.set(ws, peer);

  // Send initial rooms list and global text channels immediately
  sendJson(ws, {
    type: 'rooms:list',
    rooms: getSortedRoomSummaries(),
  });
  sendJson(ws, {
    type: 'channels:list',
    channels: getPublicTextChannelSummaries(),
    selfId: peer.id,
  });

  ws.on('pong', () => {
    peer.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const type = msg.type;
    if (typeof type !== 'string') return;

    switch (type) {
      case 'rooms:get': {
        sendJson(ws, {
          type: 'rooms:list',
          rooms: getSortedRoomSummaries(),
        });
        break;
      }

      case 'room:create': {
        const now = Date.now();
        if (now - peer.lastRoomCreateAt < 1500) {
          sendJson(ws, { type: 'error', message: 'Espera un momento antes de crear otra sala.' });
          return;
        }
        if (rooms.size >= MAX_ROOMS) {
          sendJson(ws, {
            type: 'error',
            message: 'Se alcanzó el límite máximo de salas activas.',
          });
          return;
        }

        const name = sanitizeText(msg.name, 36);
        if (!name || name.length < 2) {
          sendJson(ws, {
            type: 'error',
            message: 'El nombre de la sala debe tener al menos 2 caracteres.',
          });
          return;
        }
        const game = sanitizeText(msg.game, 28) || 'General';
        const rawMax = Number(msg.maxUsers);
        const maxUsers = Number.isFinite(rawMax) ? Math.min(16, Math.max(2, Math.round(rawMax))) : 8;

        const code = generateRoomCode();
        const room: RoomInternal = {
          code,
          name,
          game,
          maxUsers,
          isDefault: false,
          createdAt: now,
          lastEmptyAt: now,
          hostPeerId: null,
          peers: new Map(),
          messages: [],
        };
        rooms.set(code, room);
        peer.lastRoomCreateAt = now;

        sendJson(ws, { type: 'room:created', room: toRoomSummary(room) });
        broadcastRoomsList();
        break;
      }

      case 'room:join': {
        const code = sanitizeRoomCode(msg.code);
        if (!code || !rooms.has(code)) {
          sendJson(ws, {
            type: 'error',
            code: 'ROOM_NOT_FOUND',
            message: `No se encontró ninguna sala con el código "${code || '?'}".`,
          });
          return;
        }

        const targetRoom = rooms.get(code)!;
        if (peer.roomCode === code) {
          // Idempotent guard if client resends join for same room
          return;
        }

        if (targetRoom.peers.size >= targetRoom.maxUsers) {
          sendJson(ws, {
            type: 'error',
            code: 'ROOM_FULL',
            message: 'Esta sala está llena en este momento.',
          });
          return;
        }

        // Leave previous room cleanly first
        if (peer.roomCode) {
          removePeerFromCurrentRoom(peer);
        }

        const cleanName = sanitizeText(msg.displayName, 24) || 'Jugador';
        peer.displayName = cleanName;
        peer.color = sanitizeColor(msg.color);
        peer.muted = Boolean(msg.muted);
        peer.deafened = Boolean(msg.deafened);
        peer.hasMic = msg.hasMic !== undefined ? Boolean(msg.hasMic) : true;
        peer.speaking = false;
        peer.joinedAt = Date.now();
        peer.roomCode = code;

        targetRoom.lastEmptyAt = null;
        if (!targetRoom.hostPeerId) {
          targetRoom.hostPeerId = peer.id;
        }
        targetRoom.peers.set(peer.id, peer);

        const existingPeers = Array.from(targetRoom.peers.values())
          .filter((p) => p.id !== peer.id)
          .map((p) => toPeerPublic(p, targetRoom.hostPeerId));

        sendJson(ws, {
          type: 'room:joined',
          room: {
            code: targetRoom.code,
            name: targetRoom.name,
            game: targetRoom.game,
            maxUsers: targetRoom.maxUsers,
            isDefault: targetRoom.isDefault,
            createdAt: targetRoom.createdAt,
          },
          selfId: peer.id,
          peers: existingPeers,
          messages: targetRoom.messages.slice(-MAX_MESSAGES_PER_ROOM),
        });

        broadcastToRoom(
          targetRoom,
          {
            type: 'peer:joined',
            peer: toPeerPublic(peer, targetRoom.hostPeerId),
          },
          peer.id,
        );

        reconcileAutoRooms();
        broadcastRoomsList();
        break;
      }

      case 'room:leave': {
        removePeerFromCurrentRoom(peer);
        break;
      }

      case 'peer:update': {
        if (!peer.roomCode) return;
        const room = rooms.get(peer.roomCode);
        if (!room) return;

        if (typeof msg.muted === 'boolean') peer.muted = msg.muted;
        if (typeof msg.deafened === 'boolean') peer.deafened = msg.deafened;
        if (typeof msg.hasMic === 'boolean') peer.hasMic = msg.hasMic;
        if (typeof msg.speaking === 'boolean') {
          peer.speaking = peer.muted || peer.deafened || !peer.hasMic ? false : msg.speaking;
        }

        broadcastToRoom(
          room,
          {
            type: 'peer:updated',
            peerId: peer.id,
            muted: peer.muted,
            deafened: peer.deafened,
            speaking: peer.speaking,
            hasMic: peer.hasMic,
          },
          peer.id,
        );
        break;
      }

      case 'rtc:offer': {
        if (!peer.roomCode || typeof msg.toPeerId !== 'string' || !isValidSdp(msg.sdp)) return;
        const room = rooms.get(peer.roomCode);
        const target = room?.peers.get(msg.toPeerId);
        if (!target || target.id === peer.id) return;
        sendJson(target.ws, {
          type: 'rtc:offer',
          fromPeerId: peer.id,
          sdp: msg.sdp,
        });
        break;
      }

      case 'rtc:answer': {
        if (!peer.roomCode || typeof msg.toPeerId !== 'string' || !isValidSdp(msg.sdp)) return;
        const room = rooms.get(peer.roomCode);
        const target = room?.peers.get(msg.toPeerId);
        if (!target || target.id === peer.id) return;
        sendJson(target.ws, {
          type: 'rtc:answer',
          fromPeerId: peer.id,
          sdp: msg.sdp,
        });
        break;
      }

      case 'rtc:ice': {
        if (
          !peer.roomCode ||
          typeof msg.toPeerId !== 'string' ||
          !isValidCandidate(msg.candidate)
        ) {
          return;
        }
        const room = rooms.get(peer.roomCode);
        const target = room?.peers.get(msg.toPeerId);
        if (!target || target.id === peer.id) return;
        sendJson(target.ws, {
          type: 'rtc:ice',
          fromPeerId: peer.id,
          candidate: msg.candidate,
        });
        break;
      }

      case 'profile:update': {
        const cleanName = sanitizeText(msg.displayName, 24);
        if (cleanName.length >= 2) peer.displayName = cleanName;
        peer.color = sanitizeColor(msg.color);
        break;
      }

      case 'channel:create': {
        const now = Date.now();
        if (now - peer.lastRoomCreateAt < 1200) {
          sendJson(ws, { type: 'error', message: 'Espera un momento antes de crear otro chat.' });
          return;
        }
        if (textChannels.size >= MAX_CHANNELS) {
          sendJson(ws, {
            type: 'error',
            message: 'Se alcanzó el límite máximo de chats activos.',
          });
          return;
        }

        const rawName = sanitizeText(msg.name, 30);
        const slug = slugifyChannelName(rawName);
        if (!slug || slug.length < 2) {
          sendJson(ws, {
            type: 'error',
            message: 'El nombre del chat debe tener al menos 2 letras o números.',
          });
          return;
        }

        const topic =
          sanitizeText(msg.topic, 80) ||
          (msg.isPrivate ? 'Chat privado con amigos' : 'Canal de texto de la comunidad');
        const isPrivate = Boolean(msg.isPrivate);

        let id = isPrivate ? `priv-${crypto.randomUUID().slice(0, 8)}` : slug;
        if (!isPrivate && textChannels.has(id)) {
          let suffix = 2;
          while (textChannels.has(`${slug}-${suffix}`)) suffix += 1;
          id = `${slug}-${suffix}`;
        }

        const channel: TextChannelInternal = {
          id,
          name: isPrivate ? rawName : id,
          topic,
          isPrivate,
          isDefault: false,
          code: isPrivate ? generateChannelCode() : undefined,
          createdAt: now,
          messages: [],
        };

        textChannels.set(id, channel);
        peer.lastRoomCreateAt = now;

        if (isPrivate) {
          peer.joinedPrivateChannels.add(id);
        } else {
          broadcastPublicChannelsList();
        }

        sendJson(ws, {
          type: 'channel:created',
          channel: toTextChannelSummary(channel),
          messages: [],
        });
        break;
      }

      case 'channel:join': {
        const code = sanitizeRoomCode(msg.code);
        const ch = findPrivateChannelByCode(code);
        if (!code || !ch) {
          sendJson(ws, {
            type: 'error',
            code: 'CHANNEL_NOT_FOUND',
            message: `No se encontró ningún chat privado con el código "${code || '?'}".`,
          });
          return;
        }
        peer.joinedPrivateChannels.add(ch.id);
        sendJson(ws, {
          type: 'channel:joined',
          channel: toTextChannelSummary(ch),
          messages: ch.messages.slice(-MAX_MESSAGES_PER_CHANNEL),
        });
        break;
      }

      case 'channel:open': {
        if (typeof msg.channelId !== 'string') return;
        const ch = textChannels.get(msg.channelId);
        if (!ch || !canAccessChannel(peer, ch)) return;
        sendJson(ws, {
          type: 'channel:history',
          channelId: ch.id,
          messages: ch.messages.slice(-MAX_MESSAGES_PER_CHANNEL),
        });
        break;
      }

      case 'channel:send': {
        if (typeof msg.channelId !== 'string') return;
        const ch = textChannels.get(msg.channelId);
        if (!ch || !canAccessChannel(peer, ch)) return;

        const now = Date.now();
        if (!checkChatRateLimit(peer, now)) return;

        const text = sanitizeText(msg.text, 600);
        if (!text) return;

        const chatMsg: ChatMessageInternal = {
          id: crypto.randomUUID(),
          roomCode: `channel:${ch.id}`,
          senderId: peer.id,
          senderName: peer.displayName,
          senderColor: peer.color,
          text,
          timestamp: now,
          replyTo: buildReplyPreview(ch.messages, msg.replyToId),
          reactions: [],
        };
        ch.messages.push(chatMsg);
        if (ch.messages.length > MAX_MESSAGES_PER_CHANNEL) {
          ch.messages.shift();
        }
        broadcastToChannelAudience(ch, { type: 'channel:message', channelId: ch.id, message: chatMsg });
        break;
      }

      case 'channel:react': {
        if (
          typeof msg.channelId !== 'string' ||
          typeof msg.messageId !== 'string' ||
          typeof msg.emoji !== 'string'
        ) {
          return;
        }
        const ch = textChannels.get(msg.channelId);
        if (!ch || !canAccessChannel(peer, ch)) return;
        const target = ch.messages.find((m) => m.id === msg.messageId);
        if (!target) return;
        if (!toggleReactionOnMessage(target, msg.emoji, peer.id)) return;
        broadcastToChannelAudience(ch, { type: 'channel:updated', channelId: ch.id, message: target });
        break;
      }

      case 'channel:delete': {
        if (typeof msg.channelId !== 'string' || typeof msg.messageId !== 'string') return;
        const ch = textChannels.get(msg.channelId);
        if (!ch || !canAccessChannel(peer, ch)) return;
        const idx = ch.messages.findIndex((m) => m.id === msg.messageId && m.senderId === peer.id);
        if (idx === -1) return;
        ch.messages.splice(idx, 1);
        broadcastToChannelAudience(ch, {
          type: 'channel:deleted',
          channelId: ch.id,
          messageId: msg.messageId,
        });
        break;
      }

      case 'channel:typing': {
        if (typeof msg.channelId !== 'string') return;
        const ch = textChannels.get(msg.channelId);
        if (!ch || !canAccessChannel(peer, ch)) return;
        const now = Date.now();
        if (now - peer.lastTypingAt < 1800) return;
        peer.lastTypingAt = now;
        broadcastToChannelAudience(
          ch,
          {
            type: 'channel:typing',
            channelId: ch.id,
            peerId: peer.id,
            displayName: peer.displayName,
          },
          peer.id,
        );
        break;
      }

      case 'chat:send': {
        if (!peer.roomCode) return;
        const room = rooms.get(peer.roomCode);
        if (!room) return;

        const now = Date.now();
        if (!checkChatRateLimit(peer, now)) return;

        const text = sanitizeText(msg.text, 600);
        if (!text) return;

        const chatMsg: ChatMessageInternal = {
          id: crypto.randomUUID(),
          roomCode: room.code,
          senderId: peer.id,
          senderName: peer.displayName,
          senderColor: peer.color,
          text,
          timestamp: now,
          replyTo: buildReplyPreview(room.messages, msg.replyToId),
          reactions: [],
        };
        room.messages.push(chatMsg);
        if (room.messages.length > MAX_MESSAGES_PER_ROOM) {
          room.messages.shift();
        }

        broadcastToRoom(room, { type: 'chat:message', message: chatMsg });
        break;
      }

      case 'chat:react': {
        if (!peer.roomCode || typeof msg.messageId !== 'string' || typeof msg.emoji !== 'string') {
          return;
        }
        const room = rooms.get(peer.roomCode);
        if (!room) return;
        const target = room.messages.find((m) => m.id === msg.messageId);
        if (!target) return;
        if (!toggleReactionOnMessage(target, msg.emoji, peer.id)) return;
        broadcastToRoom(room, { type: 'chat:updated', message: target });
        break;
      }

      case 'chat:delete': {
        if (!peer.roomCode || typeof msg.messageId !== 'string') return;
        const room = rooms.get(peer.roomCode);
        if (!room) return;
        const idx = room.messages.findIndex((m) => m.id === msg.messageId && m.senderId === peer.id);
        if (idx === -1) return;
        room.messages.splice(idx, 1);
        broadcastToRoom(room, { type: 'chat:deleted', messageId: msg.messageId });
        break;
      }

      case 'chat:typing': {
        if (!peer.roomCode) return;
        const room = rooms.get(peer.roomCode);
        if (!room) return;
        const now = Date.now();
        if (now - peer.lastTypingAt < 1800) return;
        peer.lastTypingAt = now;
        broadcastToRoom(
          room,
          {
            type: 'chat:typing',
            peerId: peer.id,
            displayName: peer.displayName,
          },
          peer.id,
        );
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    removePeerFromCurrentRoom(peer);
    clients.delete(ws);
  });

  ws.on('error', () => {
    removePeerFromCurrentRoom(peer);
    clients.delete(ws);
  });
});

// Heartbeat & stale custom room cleanup
const heartbeatInterval = setInterval(() => {
  for (const [ws, peer] of clients.entries()) {
    if (!peer.isAlive) {
      removePeerFromCurrentRoom(peer);
      clients.delete(ws);
      ws.terminate();
      continue;
    }
    peer.isAlive = false;
    ws.ping();
  }

  let removedAny = false;
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (!room.isDefault && room.peers.size === 0 && room.lastEmptyAt) {
      if (now - room.lastEmptyAt > EMPTY_CUSTOM_ROOM_TTL_MS) {
        rooms.delete(code);
        removedAny = true;
      }
    }
  }
  if (removedAny) {
    broadcastRoomsList();
  }
}, 25000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`VozSala listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

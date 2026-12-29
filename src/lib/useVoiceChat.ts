import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ALLOWED_REACTIONS,
  type ChatMessage,
  type ChatReaction,
  type PeerState,
  type RoomDetail,
  type RoomSummary,
  type TextChannelSummary,
} from '../shared/protocol';
import { playAudioCue } from './audioCues';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

export interface AudioSettings {
  inputDeviceId: string;
  outputDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  pushToTalk: boolean;
  vadThreshold: number; // 0.01 to 0.25
  soundCues: boolean;
  bgNotifications: boolean;
}

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
}

interface DefaultRoomSeries {
  key: 'general' | 'competitivo' | 'varios';
  baseCode: string;
  codePrefix: string;
  name: string;
  game: string;
  maxUsers: number;
  order: number;
}

const DEFAULT_SERIES: DefaultRoomSeries[] = [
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

const SERIES_BY_KEY = new Map(DEFAULT_SERIES.map((s) => [s.key, s]));

const DEFAULT_CHANNELS = [
  { id: 'general', name: 'general', topic: 'Charla abierta con toda la comunidad' },
  { id: 'partidas', name: 'partidas', topic: 'Comparte códigos, links e invita a jugar' },
  { id: 'equipo', name: 'equipo', topic: 'Organiza tu grupo antes de entrar a voz' },
];

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

const STORAGE_SETTINGS_KEY = 'vozsala_audio_settings_v1';
const PEER_STALE_MS = 100_000;
const HEARTBEAT_MS = 30_000;
const ALLOWED_REACTION_SET = new Set<string>(ALLOWED_REACTIONS);

const DEFAULT_SETTINGS: AudioSettings = {
  inputDeviceId: '',
  outputDeviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  pushToTalk: false,
  vadThreshold: 0.035,
  soundCues: true,
  bgNotifications: false,
};

function notifyInBackground(title: string, body: string, enabled: boolean) {
  if (!enabled || typeof document === 'undefined' || !document.hidden) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, {
      body,
      tag: 'vozsala-bg',
      silent: true,
    });
    window.setTimeout(() => n.close(), 4500);
  } catch {
    // ignore notification errors
  }
}

function loadSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioSettings>;
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SETTINGS;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function mapReactionsFromDoc(raw: unknown): ChatReaction[] {
  if (!raw || typeof raw !== 'object') return [];
  const entries: ChatReaction[] = [];
  for (const [emoji, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_REACTION_SET.has(emoji) || !Array.isArray(list)) continue;
    const peerIds = list.filter((id): id is string => typeof id === 'string');
    if (peerIds.length > 0) {
      entries.push({ emoji, peerIds });
    }
  }
  return entries;
}

function mapChatDoc(id: string, roomCode: string, data: Record<string, unknown>): ChatMessage {
  const replyRaw = data.replyTo as Record<string, unknown> | undefined;
  return {
    id,
    roomCode,
    senderId: typeof data.senderId === 'string' ? data.senderId : '',
    senderName: typeof data.senderName === 'string' ? data.senderName : 'Jugador',
    senderColor: typeof data.senderColor === 'string' ? data.senderColor : '#5B7CFA',
    text: typeof data.text === 'string' ? data.text : '',
    timestamp: toMillis(data.timestamp),
    reactions: mapReactionsFromDoc(data.reactions),
    replyTo:
      replyRaw && typeof replyRaw.id === 'string'
        ? {
            id: replyRaw.id,
            senderName: typeof replyRaw.senderName === 'string' ? replyRaw.senderName : 'Jugador',
            senderColor: typeof replyRaw.senderColor === 'string' ? replyRaw.senderColor : '#5B7CFA',
            text: typeof replyRaw.text === 'string' ? replyRaw.text : '',
          }
        : undefined,
  };
}

function generateCode(len = 6): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += alphabet[buf[i] % alphabet.length];
  }
  return out;
}

function slugifyChannelName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
}

function extractOverflowNumber(code: string, prefix: string): number {
  if (!code.startsWith(prefix)) return 1;
  const rest = code.slice(prefix.length);
  if (!rest || rest === '0') return 1;
  const parsed = Number.parseInt(rest, 10);
  return Number.isFinite(parsed) && parsed >= 2 ? parsed : 1;
}

function sortRooms(list: (RoomSummary & { seriesKey?: string })[]): RoomSummary[] {
  return [...list].sort((a, b) => {
    const aSeries = a.seriesKey ? SERIES_BY_KEY.get(a.seriesKey as DefaultRoomSeries['key']) : undefined;
    const bSeries = b.seriesKey ? SERIES_BY_KEY.get(b.seriesKey as DefaultRoomSeries['key']) : undefined;
    if (aSeries && bSeries) {
      if (aSeries.order !== bSeries.order) return aSeries.order - bSeries.order;
      return extractOverflowNumber(a.code, aSeries.codePrefix) - extractOverflowNumber(b.code, bSeries.codePrefix);
    }
    if (aSeries && !bSeries) return -1;
    if (!aSeries && bSeries) return 1;
    return a.createdAt - b.createdAt;
  });
}

function formatFirestoreUserError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.toLowerCase().includes('quota exceeded')) {
    return 'Se alcanzó el límite diario gratuito de la base de datos. Se reinicia mañana.';
  }
  if (msg.toLowerCase().includes('offline')) {
    return 'Sin conexión con el servidor. Revisa tu internet.';
  }
  return fallback;
}

export interface VoiceProfile {
  displayName: string;
  color: string;
}

export interface VoiceAuthState {
  authReady: boolean;
  userId: string | null;
}

export function useVoiceChat(profile: VoiceProfile, authState: VoiceAuthState) {
  const { authReady, userId } = authState;

  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [publicChannels, setPublicChannels] = useState<TextChannelSummary[]>([]);
  const [privateChannels, setPrivateChannels] = useState<TextChannelSummary[]>([]);
  const [channelMessages, setChannelMessages] = useState<Record<string, ChatMessage[]>>({});
  const [channelUnread, setChannelUnread] = useState<Record<string, number>>({});
  const [channelTyping] = useState<Record<string, Record<string, string>>>({});
  const [roomTyping] = useState<Record<string, string>>({});
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomDetail | null>(null);
  const [peers, setPeers] = useState<PeerState[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [hasMic, setHasMic] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [localLevel, setLocalLevel] = useState(0);
  const [pttActive, setPttActive] = useState(false);
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [peerLevels, setPeerLevels] = useState<Record<string, number>>({});
  const [peerConnectionStates, setPeerConnectionStates] = useState<
    Record<string, RTCPeerConnectionState>
  >({});
  const [joiningCode, setJoiningCode] = useState<string | null>(null);

  const [settings, setSettings] = useState<AudioSettings>(() => loadSettings());
  const [inputDevices, setInputDevices] = useState<AudioDeviceOption[]>([]);
  const [outputDevices, setOutputDevices] = useState<AudioDeviceOption[]>([]);

  const profileRef = useRef(profile);
  const settingsRef = useRef(settings);
  const mutedRef = useRef(muted);
  const deafenedRef = useRef(deafened);
  const hasMicRef = useRef(hasMic);
  const pttActiveRef = useRef(pttActive);
  const activeRoomRef = useRef<RoomDetail | null>(null);
  const activeChannelIdRef = useRef<string | null>(null);
  const roomsMetaRef = useRef<Map<string, RoomSummary & { seriesKey?: string }>>(new Map());
  const peersRef = useRef<PeerState[]>([]);
  const knownPeerIdsRef = useRef<Set<string>>(new Set());
  const seededRef = useRef(false);
  const lastJoinedAttemptRef = useRef<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const localAudioCtxRef = useRef<AudioContext | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const remoteAnalysersRef = useRef<
    Map<string, { ctx: AudioContext; analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> }>
  >(new Map());
  const meterWorkerRef = useRef<Worker | null>(null);
  const meterFallbackTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const lastSpeakingRef = useRef(false);
  const lastSpeakHoldUntilRef = useRef(0);
  const heartbeatRef = useRef<number | null>(null);
  const roomUnsubsRef = useRef<Unsubscribe[]>([]);
  const processedSignalsRef = useRef<Set<string>>(new Set());

  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const remoteAudioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const remoteAudioContainerRef = useRef<HTMLDivElement | null>(null);
  const peerVolumesRef = useRef<Record<string, number>>({});
  const originalTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : 'VozSala');
  const roomInitialMsgLoadRef = useRef(true);

  const textChannels: TextChannelSummary[] = [...publicChannels, ...privateChannels];

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);
  useEffect(() => {
    settingsRef.current = settings;
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    deafenedRef.current = deafened;
  }, [deafened]);
  useEffect(() => {
    hasMicRef.current = hasMic;
  }, [hasMic]);
  useEffect(() => {
    pttActiveRef.current = pttActive;
  }, [pttActive]);
  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);
  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
  }, [activeChannelId]);
  useEffect(() => {
    peerVolumesRef.current = peerVolumes;
  }, [peerVolumes]);

  // Tab title & Media Session for background continuity
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeRoom) {
      const micTag = deafened ? '🔇' : muted ? '🔕' : '🎙';
      document.title = `${micTag} ${activeRoom.name} · VozSala`;
    } else {
      document.title = originalTitleRef.current || 'VozSala — Chat de voz para juegos';
    }
    if ('mediaSession' in navigator) {
      try {
        if (activeRoom) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: activeRoom.name,
            artist: activeRoom.game || 'VozSala',
            album: `${peers.length + 1} en sala de voz`,
          });
          navigator.mediaSession.playbackState = 'playing';
        } else {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        }
      } catch {
        // ignore unsupported mediaSession
      }
    }
  }, [activeRoom, deafened, muted, peers.length]);

  // Keep Wake Lock active when in a voice room
  const acquireWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator) || document.hidden || !activeRoomRef.current) return;
    try {
      if (wakeLockRef.current && !wakeLockRef.current.released) return;
      wakeLockRef.current = await navigator.wakeLock.request('screen');
    } catch {
      // ignore if unsupported or blocked
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  const ensureAudioContext = useCallback(() => {
    if (!localAudioCtxRef.current) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        localAudioCtxRef.current = new AudioCtx();
      }
    }
    if (localAudioCtxRef.current?.state === 'suspended') {
      void localAudioCtxRef.current.resume().catch(() => {});
    }
    return localAudioCtxRef.current;
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden && activeRoomRef.current) {
        ensureAudioContext();
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [acquireWakeLock, ensureAudioContext]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Micrófono ${idx + 1}`,
        }));
      const outputs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Salida ${idx + 1}`,
        }));
      setInputDevices(inputs);
      setOutputDevices(outputs);
    } catch {
      // ignore
    }
  }, []);

  const applyTrackEnabledState = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const isTransmitting =
      !mutedRef.current &&
      !deafenedRef.current &&
      (!settingsRef.current.pushToTalk || pttActiveRef.current);
    for (const track of stream.getAudioTracks()) {
      track.enabled = isTransmitting;
    }
  }, []);

  const stopLocalMetering = useCallback(() => {
    if (meterWorkerRef.current) {
      meterWorkerRef.current.terminate();
      meterWorkerRef.current = null;
    }
    if (meterFallbackTimerRef.current !== null) {
      window.clearInterval(meterFallbackTimerRef.current);
      meterFallbackTimerRef.current = null;
    }
    setLocalLevel(0);
    setLocalSpeaking(false);
    lastSpeakingRef.current = false;
  }, []);

  const startAudioMetering = useCallback(() => {
    stopLocalMetering();
    const localData = new Uint8Array(256);

    const tick = () => {
      // Local mic level
      const analyser = localAnalyserRef.current;
      const canTransmit =
        hasMicRef.current &&
        !mutedRef.current &&
        !deafenedRef.current &&
        (!settingsRef.current.pushToTalk || pttActiveRef.current);

      if (analyser && canTransmit) {
        analyser.getByteTimeDomainData(localData);
        let sum = 0;
        for (let i = 0; i < localData.length; i += 1) {
          const v = (localData[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / localData.length);
        const normalized = Math.min(1, rms * 3.8);
        setLocalLevel(normalized);
        const now = performance.now();
        if (rms >= settingsRef.current.vadThreshold) {
          lastSpeakHoldUntilRef.current = now + 260;
        }
        const speakingNow = now < lastSpeakHoldUntilRef.current;
        if (speakingNow !== lastSpeakingRef.current) {
          lastSpeakingRef.current = speakingNow;
          setLocalSpeaking(speakingNow);
        }
      } else {
        setLocalLevel(0);
        if (lastSpeakingRef.current) {
          lastSpeakingRef.current = false;
          setLocalSpeaking(false);
        }
      }

      // Remote peers live speaking detection straight from WebRTC MediaStream (0 Firestore writes)
      if (remoteAnalysersRef.current.size > 0) {
        const nextLevels: Record<string, number> = {};
        const speakingMap = new Map<string, boolean>();
        for (const [peerId, entry] of remoteAnalysersRef.current.entries()) {
          entry.analyser.getByteTimeDomainData(entry.data);
          let sum = 0;
          for (let i = 0; i < entry.data.length; i += 1) {
            const v = (entry.data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / entry.data.length);
          const norm = Math.min(1, rms * 3.6);
          nextLevels[peerId] = norm;
          speakingMap.set(peerId, rms >= 0.028);
        }
        setPeerLevels(nextLevels);
        setPeers((prev) => {
          let changed = false;
          const updated = prev.map((p) => {
            const sp = speakingMap.get(p.id) ?? false;
            if (p.speaking !== sp) {
              changed = true;
              return { ...p, speaking: sp };
            }
            return p;
          });
          return changed ? updated : prev;
        });
      }
    };

    try {
      const workerBlob = new Blob(
        ['let id = setInterval(() => postMessage(0), 75); onmessage = () => { clearInterval(id); close(); };'],
        { type: 'application/javascript' },
      );
      const url = URL.createObjectURL(workerBlob);
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = tick;
      meterWorkerRef.current = worker;
    } catch {
      meterFallbackTimerRef.current = window.setInterval(tick, 75);
    }
  }, [stopLocalMetering]);

  const stopLocalMedia = useCallback(() => {
    stopLocalMetering();
    if (localStreamRef.current) {
      for (const t of localStreamRef.current.getTracks()) t.stop();
      localStreamRef.current = null;
    }
    localAnalyserRef.current = null;
    setHasMic(false);
    hasMicRef.current = false;
  }, [stopLocalMetering]);

  const acquireMicrophone = useCallback(
    async (overrideSettings?: AudioSettings): Promise<MediaStream | null> => {
      const cfg = overrideSettings ?? settingsRef.current;
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicWarning('Tu navegador no permite acceso al micrófono. Puedes escuchar en modo oyente.');
        setHasMic(false);
        hasMicRef.current = false;
        return null;
      }

      try {
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: cfg.echoCancellation,
          noiseSuppression: cfg.noiseSuppression,
          autoGainControl: cfg.autoGainControl,
          ...(cfg.inputDeviceId ? { deviceId: { exact: cfg.inputDeviceId } } : {}),
        };
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        if (localStreamRef.current) {
          for (const t of localStreamRef.current.getTracks()) t.stop();
        }
        localStreamRef.current = stream;
        setMicWarning(null);
        setHasMic(true);
        hasMicRef.current = true;
        applyTrackEnabledState();

        const ctx = ensureAudioContext();
        if (ctx) {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          localAnalyserRef.current = analyser;
        }
        void refreshDevices();
        return stream;
      } catch (err) {
        console.warn('Microphone access denied or unavailable:', err);
        setMicWarning('Sin acceso al micrófono. Entraste en modo oyente.');
        setHasMic(false);
        hasMicRef.current = false;
        return null;
      }
    },
    [applyTrackEnabledState, ensureAudioContext, refreshDevices],
  );

  // Sync output device / deafened state onto all remote <audio> elements
  const applyRemoteAudioSettings = useCallback(() => {
    const outId = settingsRef.current.outputDeviceId;
    for (const [peerId, el] of remoteAudioElsRef.current.entries()) {
      el.muted = deafenedRef.current;
      const vol = peerVolumesRef.current[peerId] ?? 1;
      el.volume = Math.max(0, Math.min(1, vol));
      if (outId && 'setSinkId' in el) {
        void (el as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> })
          .setSinkId(outId)
          .catch(() => {});
      }
    }
  }, []);

  const attachRemoteStream = useCallback(
    (peerId: string, stream: MediaStream) => {
      remoteStreamsRef.current.set(peerId, stream);
      const container = remoteAudioContainerRef.current;
      let el = remoteAudioElsRef.current.get(peerId);
      if (!el) {
        el = document.createElement('audio');
        el.autoplay = true;
        el.setAttribute('playsinline', 'true');
        if (container) container.appendChild(el);
        remoteAudioElsRef.current.set(peerId, el);
      }
      el.srcObject = stream;
      el.muted = deafenedRef.current;
      el.volume = Math.max(0, Math.min(1, peerVolumesRef.current[peerId] ?? 1));
      const outId = settingsRef.current.outputDeviceId;
      if (outId && 'setSinkId' in el) {
        void (el as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> })
          .setSinkId(outId)
          .catch(() => {});
      }
      el.play()
        .then(() => setAutoplayBlocked(false))
        .catch(() => setAutoplayBlocked(true));

      // Attach local analyser for remote speaking halo
      if (!remoteAnalysersRef.current.has(peerId)) {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = localAudioCtxRef.current ?? new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          remoteAnalysersRef.current.set(peerId, {
            ctx,
            analyser,
            data: new Uint8Array(new ArrayBuffer(256)),
          });
        } catch {
          // ignore analyser failure
        }
      }
    },
    [],
  );

  const cleanupPeerConnection = useCallback((peerId: string) => {
    const pc = peerConnectionsRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      peerConnectionsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    remoteStreamsRef.current.delete(peerId);
    remoteAnalysersRef.current.delete(peerId);
    const el = remoteAudioElsRef.current.get(peerId);
    if (el) {
      el.srcObject = null;
      el.remove();
      remoteAudioElsRef.current.delete(peerId);
    }
    setPeerLevels((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setPeerConnectionStates((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const id of [...peerConnectionsRef.current.keys()]) {
      cleanupPeerConnection(id);
    }
    knownPeerIdsRef.current.clear();
    processedSignalsRef.current.clear();
  }, [cleanupPeerConnection]);

  const sendSignal = useCallback(
    async (
      roomCode: string,
      toPeerId: string,
      signalType: 'offer' | 'answer' | 'ice',
      payload: Record<string, unknown>,
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      const path = `rooms/${roomCode}/signals`;
      try {
        await addDoc(collection(db, path), {
          fromPeerId: uid,
          toPeerId,
          signalType,
          payload,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Signal send failed:', err);
      }
    },
    [],
  );

  const createPeerConnection = useCallback(
    (roomCode: string, remotePeerId: string): RTCPeerConnection => {
      const existing = peerConnectionsRef.current.get(remotePeerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      peerConnectionsRef.current.set(remotePeerId, pc);

      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getAudioTracks()) {
          pc.addTrack(track, stream);
        }
      }

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        const c = ev.candidate.toJSON();
        const safePayload: Record<string, unknown> = {
          candidate: c.candidate ?? '',
        };
        if (c.sdpMid !== undefined && c.sdpMid !== null) safePayload.sdpMid = c.sdpMid;
        if (c.sdpMLineIndex !== undefined && c.sdpMLineIndex !== null) {
          safePayload.sdpMLineIndex = c.sdpMLineIndex;
        }
        if (c.usernameFragment !== undefined && c.usernameFragment !== null) {
          safePayload.usernameFragment = c.usernameFragment;
        }
        void sendSignal(roomCode, remotePeerId, 'ice', safePayload);
      };

      pc.ontrack = (ev) => {
        const remoteStream = ev.streams[0] ?? new MediaStream([ev.track]);
        attachRemoteStream(remotePeerId, remoteStream);
      };

      pc.onconnectionstatechange = () => {
        setPeerConnectionStates((prev) => ({
          ...prev,
          [remotePeerId]: pc.connectionState,
        }));
        if (pc.connectionState === 'failed') {
          pc.restartIce?.();
        }
      };

      return pc;
    },
    [attachRemoteStream, sendSignal],
  );

  const initiateOffer = useCallback(
    async (roomCode: string, remotePeerId: string) => {
      const pc = createPeerConnection(roomCode, remotePeerId);
      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        await sendSignal(roomCode, remotePeerId, 'offer', {
          type: offer.type,
          sdp: offer.sdp ?? '',
        });
      } catch (err) {
        console.warn('Offer creation failed:', err);
      }
    },
    [createPeerConnection, sendSignal],
  );

  // Sync mute/deafen/hasMic to Firestore peer doc when changed
  const pushPeerPresenceUpdate = useCallback(
    async (patch?: Partial<{ muted: boolean; deafened: boolean; hasMic: boolean }>) => {
      const room = activeRoomRef.current;
      const uid = auth.currentUser?.uid;
      if (!room || !uid) return;
      const path = `rooms/${room.code}/peers/${uid}`;
      try {
        await updateDoc(doc(db, path), {
          displayName: profileRef.current.displayName.trim().slice(0, 24) || 'Jugador',
          color: profileRef.current.color,
          muted: patch?.muted ?? mutedRef.current,
          deafened: patch?.deafened ?? deafenedRef.current,
          hasMic: patch?.hasMic ?? hasMicRef.current,
          lastSeenAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Presence update skipped:', err);
      }
    },
    [],
  );

  // Seed default rooms and text channels once after auth ready
  const ensureDefaultsSeeded = useCallback(async (uid: string) => {
    if (seededRef.current) return;
    seededRef.current = true;

    await Promise.all(
      DEFAULT_SERIES.map(async (s) => {
        const ref = doc(db, 'rooms', s.baseCode);
        try {
          const snap = await getDoc(ref);
          if (!snap.exists()) {
            await setDoc(ref, {
              code: s.baseCode,
              name: s.name,
              game: s.game,
              maxUsers: s.maxUsers,
              isDefault: true,
              seriesKey: s.key,
              memberCount: 0,
              memberNames: [],
              creatorId: uid,
              createdAt: serverTimestamp(),
            });
          }
        } catch {
          // ignore race if another client seeded simultaneously
        }
      }),
    );

    await Promise.all(
      DEFAULT_CHANNELS.map(async (ch) => {
        const ref = doc(db, 'textChannels', ch.id);
        try {
          const snap = await getDoc(ref);
          if (!snap.exists()) {
            await setDoc(ref, {
              id: ch.id,
              name: ch.name,
              topic: ch.topic,
              isPrivate: false,
              isDefault: true,
              code: '',
              messageCount: 0,
              creatorId: uid,
              createdAt: serverTimestamp(),
            });
          }
        } catch {
          // ignore race
        }
      }),
    );
  }, []);

  // Ensure overflow room exists if all rooms in a series are full
  const ensureOverflowRoomIfFull = useCallback(async (roomCode: string) => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const target = roomsMetaRef.current.get(roomCode);
    if (!target || !target.seriesKey) return;
    const series = SERIES_BY_KEY.get(target.seriesKey as DefaultRoomSeries['key']);
    if (!series) return;

    const seriesRooms = [...roomsMetaRef.current.values()].filter(
      (r) => r.seriesKey === series.key,
    );
    const hasFreeRoom = seriesRooms.some((r) => r.memberCount < r.maxUsers);
    if (hasFreeRoom) return;

    const usedNums = new Set(seriesRooms.map((r) => extractOverflowNumber(r.code, series.codePrefix)));
    let nextNum = 2;
    while (usedNums.has(nextNum)) nextNum += 1;
    const newCode = `${series.codePrefix}${nextNum}`.slice(0, 10);
    const newRef = doc(db, 'rooms', newCode);
    try {
      const snap = await getDoc(newRef);
      if (!snap.exists()) {
        await setDoc(newRef, {
          code: newCode,
          name: `${series.name} ${nextNum}`,
          game: series.game,
          maxUsers: series.maxUsers,
          isDefault: false,
          seriesKey: series.key,
          memberCount: 0,
          memberNames: [],
          creatorId: uid,
          createdAt: serverTimestamp(),
        });
      }
    } catch {
      // ignore concurrent creation race
    }
  }, []);

  // Cleanup redundant empty overflow room when leaving
  const cleanupOverflowIfEmpty = useCallback(async (roomCode: string) => {
    const target = roomsMetaRef.current.get(roomCode);
    if (!target || target.isDefault || !target.seriesKey) return;
    const seriesRooms = [...roomsMetaRef.current.values()].filter(
      (r) => r.seriesKey === target.seriesKey && r.code !== roomCode,
    );
    const anotherEmptyExists = seriesRooms.some((r) => r.memberCount === 0);
    if (!anotherEmptyExists) return;
    try {
      await deleteDoc(doc(db, 'rooms', roomCode));
    } catch {
      // ignore if occupied or already deleted
    }
  }, []);

  // Live lobby listeners (rooms, public channels, joined private channels)
  useEffect(() => {
    if (!authReady) return;
    if (!userId) {
      setWsStatus('connecting');
      setRooms([]);
      setPublicChannels([]);
      setPrivateChannels([]);
      return;
    }

    setWsStatus('connected');
    void ensureDefaultsSeeded(userId);

    const roomsPath = 'rooms';
    const unsubRooms = onSnapshot(
      query(collection(db, roomsPath), limit(40)),
      (snap) => {
        const list: (RoomSummary & { seriesKey?: string })[] = [];
        const map = new Map<string, RoomSummary & { seriesKey?: string }>();
        for (const d of snap.docs) {
          const data = d.data();
          const summary: RoomSummary & { seriesKey?: string } = {
            code: typeof data.code === 'string' ? data.code : d.id,
            name: typeof data.name === 'string' ? data.name : d.id,
            game: typeof data.game === 'string' ? data.game : 'General',
            maxUsers: typeof data.maxUsers === 'number' ? data.maxUsers : 8,
            memberCount: typeof data.memberCount === 'number' ? data.memberCount : 0,
            isDefault: Boolean(data.isDefault),
            memberNames: Array.isArray(data.memberNames)
              ? data.memberNames.filter((n): n is string => typeof n === 'string')
              : [],
            createdAt: toMillis(data.createdAt),
            seriesKey: typeof data.seriesKey === 'string' ? data.seriesKey : '',
          };
          list.push(summary);
          map.set(summary.code, summary);
        }
        roomsMetaRef.current = map;
        setRooms(sortRooms(list));
      },
      (err) => {
        setErrorBanner(formatFirestoreUserError(err, 'No se pudieron cargar las salas.'));
        handleFirestoreError(err, OperationType.LIST, roomsPath);
      },
    );

    const pubPath = 'textChannels';
    const unsubPub = onSnapshot(
      query(collection(db, pubPath), where('isPrivate', '==', false), limit(30)),
      (snap) => {
        const list: TextChannelSummary[] = [];
        for (const d of snap.docs) {
          const data = d.data();
          list.push({
            id: typeof data.id === 'string' ? data.id : d.id,
            name: typeof data.name === 'string' ? data.name : d.id,
            topic: typeof data.topic === 'string' ? data.topic : '',
            messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
            isPrivate: false,
            isDefault: Boolean(data.isDefault),
          });
        }
        list.sort((a, b) => {
          const order = ['general', 'partidas', 'equipo'];
          const ai = order.indexOf(a.id);
          const bi = order.indexOf(b.id);
          if (ai !== -1 && bi !== -1) return ai - bi;
          if (ai !== -1) return -1;
          if (bi !== -1) return 1;
          return a.name.localeCompare(b.name);
        });
        setPublicChannels(list);
      },
      (err) => {
        setErrorBanner(formatFirestoreUserError(err, 'No se pudieron cargar los canales de texto.'));
        handleFirestoreError(err, OperationType.LIST, pubPath);
      },
    );

    const privPath = `users/${userId}/privateChannels`;
    const unsubPriv = onSnapshot(
      query(collection(db, privPath), limit(30)),
      (snap) => {
        const list: TextChannelSummary[] = [];
        for (const d of snap.docs) {
          const data = d.data();
          list.push({
            id: typeof data.channelId === 'string' ? data.channelId : d.id,
            name: typeof data.name === 'string' ? data.name : d.id,
            topic: typeof data.topic === 'string' ? data.topic : 'Chat privado con amigos',
            messageCount: 0,
            isPrivate: true,
            isDefault: false,
            code: typeof data.code === 'string' ? data.code : undefined,
          });
        }
        setPrivateChannels(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, privPath);
      },
    );

    return () => {
      unsubRooms();
      unsubPub();
      unsubPriv();
    };
  }, [authReady, ensureDefaultsSeeded, userId]);

  // Subscribe to messages for the currently open Discord text channel only
  useEffect(() => {
    if (!authReady || !userId || !activeChannelId) return;
    const path = `textChannels/${activeChannelId}/messages`;
    let isFirst = true;

    const unsub = onSnapshot(
      query(collection(db, path), orderBy('timestamp', 'asc'), limitToLast(100)),
      (snap) => {
        const msgs = snap.docs.map((d) => mapChatDoc(d.id, activeChannelId, d.data()));
        setChannelMessages((prev) => ({ ...prev, [activeChannelId]: msgs }));
        if (!isFirst && msgs.length > 0) {
          const latest = msgs[msgs.length - 1];
          if (latest.senderId !== userId) {
            playAudioCue('message', settingsRef.current.soundCues);
            notifyInBackground(
              `#${activeChannelId} · ${latest.senderName}`,
              latest.text,
              settingsRef.current.bgNotifications,
            );
          }
        }
        isFirst = false;
      },
      (err) => {
        setErrorBanner(formatFirestoreUserError(err, 'No se pudieron cargar los mensajes del chat.'));
        handleFirestoreError(err, OperationType.LIST, path);
      },
    );

    return unsub;
  }, [activeChannelId, authReady, userId]);

  const stopRoomListeners = useCallback(() => {
    for (const unsub of roomUnsubsRef.current) unsub();
    roomUnsubsRef.current = [];
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
  }, []);

  const leaveRoom = useCallback(async () => {
    const room = activeRoomRef.current;
    const uid = auth.currentUser?.uid;
    stopRoomListeners();
    cleanupAllPeers();
    stopLocalMedia();
    releaseWakeLock();
    setActiveRoom(null);
    activeRoomRef.current = null;
    setPeers([]);
    peersRef.current = [];
    setMessages([]);
    setAutoplayBlocked(false);

    if (settingsRef.current.soundCues && room) {
      playAudioCue('leave', settingsRef.current.soundCues);
    }

    if (room && uid) {
      const roomRef = doc(db, 'rooms', room.code);
      const peerRef = doc(db, 'rooms', room.code, 'peers', uid);
      try {
        await runTransaction(db, async (tx) => {
          const roomSnap = await tx.get(roomRef);
          tx.delete(peerRef);
          if (roomSnap.exists()) {
            const data = roomSnap.data();
            const currentNames = Array.isArray(data.memberNames)
              ? data.memberNames.filter((n): n is string => typeof n === 'string')
              : [];
            const myName = profileRef.current.displayName;
            const idx = currentNames.indexOf(myName);
            const nextNames =
              idx >= 0 ? [...currentNames.slice(0, idx), ...currentNames.slice(idx + 1)] : currentNames;
            const nextCount = Math.max(0, (typeof data.memberCount === 'number' ? data.memberCount : 1) - 1);
            tx.update(roomRef, {
              memberCount: nextCount,
              memberNames: nextNames.slice(0, 16),
            });
          }
        });
        void cleanupOverflowIfEmpty(room.code);
      } catch (err) {
        console.warn('Leave room cleanup failed:', err);
      }
    }
  }, [cleanupAllPeers, cleanupOverflowIfEmpty, releaseWakeLock, stopLocalMedia, stopRoomListeners]);

  // Best-effort cleanup when tab closes
  useEffect(() => {
    const onUnload = () => {
      const room = activeRoomRef.current;
      const uid = auth.currentUser?.uid;
      if (room && uid) {
        void deleteDoc(doc(db, 'rooms', room.code, 'peers', uid));
      }
    };
    window.addEventListener('pagehide', onUnload);
    return () => window.removeEventListener('pagehide', onUnload);
  }, []);

  const joinRoom = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
      const uid = auth.currentUser?.uid;
      if (!code || !uid) return;
      if (activeRoomRef.current?.code === code) return;

      setJoiningCode(code);
      setErrorBanner(null);
      lastJoinedAttemptRef.current = code;

      if (activeRoomRef.current) {
        await leaveRoom();
      }

      const roomRef = doc(db, 'rooms', code);
      const peerRef = doc(db, 'rooms', code, 'peers', uid);
      const cleanName = profileRef.current.displayName.trim().slice(0, 24) || 'Jugador';

      try {
        await acquireMicrophone();
        let joinedRoomDetail: RoomDetail | null = null;

        await runTransaction(db, async (tx) => {
          const snap = await tx.get(roomRef);
          if (!snap.exists()) {
            throw new Error('ROOM_NOT_FOUND');
          }
          const data = snap.data();
          const maxUsers = typeof data.maxUsers === 'number' ? data.maxUsers : 8;
          const memberCount = typeof data.memberCount === 'number' ? data.memberCount : 0;
          const currentNames = Array.isArray(data.memberNames)
            ? data.memberNames.filter((n): n is string => typeof n === 'string')
            : [];
          const peerSnap = await tx.get(peerRef);

          if (!peerSnap.exists() && memberCount >= maxUsers) {
            throw new Error('ROOM_FULL');
          }

          const nextNames = peerSnap.exists()
            ? currentNames
            : [...currentNames, cleanName].slice(0, 16);
          const nextCount = peerSnap.exists() ? memberCount : memberCount + 1;

          tx.update(roomRef, {
            memberCount: nextCount,
            memberNames: nextNames,
          });
          tx.set(peerRef, {
            id: uid,
            displayName: cleanName,
            color: profileRef.current.color,
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            hasMic: hasMicRef.current,
            joinedAt: serverTimestamp(),
            lastSeenAt: serverTimestamp(),
          });

          joinedRoomDetail = {
            code,
            name: typeof data.name === 'string' ? data.name : code,
            game: typeof data.game === 'string' ? data.game : 'General',
            maxUsers,
            isDefault: Boolean(data.isDefault),
            createdAt: toMillis(data.createdAt),
          };
        });

        if (!joinedRoomDetail) throw new Error('ROOM_NOT_FOUND');
        const detail = joinedRoomDetail as RoomDetail;

        setActiveRoom(detail);
        activeRoomRef.current = detail;
        setActiveChannelId(null);
        activeChannelIdRef.current = null;
        setJoiningCode(null);
        roomInitialMsgLoadRef.current = true;
        startAudioMetering();
        void acquireWakeLock();
        playAudioCue('join', settingsRef.current.soundCues);

        // Spawn overflow room if this series just filled up
        void ensureOverflowRoomIfFull(code);

        // 1. Peers listener
        const peersPath = `rooms/${code}/peers`;
        const unsubPeers = onSnapshot(
          query(collection(db, peersPath), limit(16)),
          (snap) => {
            const now = Date.now();
            const remotePeers: PeerState[] = [];
            const currentIds = new Set<string>();
            const allJoined: { id: string; joinedAt: number }[] = [];

            for (const d of snap.docs) {
              const data = d.data();
              const pId = typeof data.id === 'string' ? data.id : d.id;
              const lastSeen = toMillis(data.lastSeenAt);
              if (pId !== uid && now - lastSeen > PEER_STALE_MS) continue;
              const joinedAt = toMillis(data.joinedAt);
              allJoined.push({ id: pId, joinedAt });
              if (pId === uid) continue;
              currentIds.add(pId);
              remotePeers.push({
                id: pId,
                displayName: typeof data.displayName === 'string' ? data.displayName : 'Jugador',
                color: typeof data.color === 'string' ? data.color : '#5B7CFA',
                muted: Boolean(data.muted),
                deafened: Boolean(data.deafened),
                speaking: false,
                hasMic: Boolean(data.hasMic),
                joinedAt,
                isHost: false,
              });
            }

            allJoined.sort((a, b) => a.joinedAt - b.joinedAt);
            const hostId = allJoined[0]?.id;
            for (const p of remotePeers) {
              p.isHost = p.id === hostId;
            }

            // Connect new peers (deterministic tie-break avoids glare)
            for (const p of remotePeers) {
              if (!knownPeerIdsRef.current.has(p.id)) {
                knownPeerIdsRef.current.add(p.id);
                if (uid.localeCompare(p.id) > 0) {
                  void initiateOffer(code, p.id);
                }
              }
            }

            // Cleanup departed peers
            for (const oldId of [...knownPeerIdsRef.current]) {
              if (!currentIds.has(oldId)) {
                knownPeerIdsRef.current.delete(oldId);
                cleanupPeerConnection(oldId);
              }
            }

            peersRef.current = remotePeers;
            setPeers(remotePeers);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, peersPath),
        );

        // 2. WebRTC signals directed to this peer
        const sigPath = `rooms/${code}/signals`;
        const unsubSignals = onSnapshot(
          query(collection(db, sigPath), where('toPeerId', '==', uid), limit(50)),
          (snap) => {
            for (const change of snap.docChanges()) {
              if (change.type !== 'added') continue;
              const sigId = change.doc.id;
              if (processedSignalsRef.current.has(sigId)) continue;
              processedSignalsRef.current.add(sigId);

              const data = change.doc.data();
              const fromPeerId = typeof data.fromPeerId === 'string' ? data.fromPeerId : '';
              const signalType = data.signalType as 'offer' | 'answer' | 'ice';
              const payload = data.payload as Record<string, unknown> | undefined;

              // Delete consumed signal right away
              void deleteDoc(doc(db, sigPath, sigId)).catch(() => {});

              if (!fromPeerId || !payload) continue;

              void (async () => {
                try {
                  if (signalType === 'offer') {
                    const pc = createPeerConnection(code, fromPeerId);
                    await pc.setRemoteDescription(
                      new RTCSessionDescription({
                        type: 'offer',
                        sdp: typeof payload.sdp === 'string' ? payload.sdp : '',
                      }),
                    );
                    const pending = pendingIceRef.current.get(fromPeerId) ?? [];
                    pendingIceRef.current.delete(fromPeerId);
                    for (const cand of pending) {
                      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                    }
                    const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    await sendSignal(code, fromPeerId, 'answer', {
                      type: answer.type,
                      sdp: answer.sdp ?? '',
                    });
                  } else if (signalType === 'answer') {
                    const pc = peerConnectionsRef.current.get(fromPeerId);
                    if (pc && pc.signalingState === 'have-local-offer') {
                      await pc.setRemoteDescription(
                        new RTCSessionDescription({
                          type: 'answer',
                          sdp: typeof payload.sdp === 'string' ? payload.sdp : '',
                        }),
                      );
                      const pending = pendingIceRef.current.get(fromPeerId) ?? [];
                      pendingIceRef.current.delete(fromPeerId);
                      for (const cand of pending) {
                        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                      }
                    }
                  } else if (signalType === 'ice') {
                    const candidate: RTCIceCandidateInit = {
                      candidate: typeof payload.candidate === 'string' ? payload.candidate : '',
                      sdpMid: typeof payload.sdpMid === 'string' ? payload.sdpMid : undefined,
                      sdpMLineIndex:
                        typeof payload.sdpMLineIndex === 'number' ? payload.sdpMLineIndex : undefined,
                      usernameFragment:
                        typeof payload.usernameFragment === 'string'
                          ? payload.usernameFragment
                          : undefined,
                    };
                    const pc = peerConnectionsRef.current.get(fromPeerId);
                    if (pc && pc.remoteDescription) {
                      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
                    } else {
                      const arr = pendingIceRef.current.get(fromPeerId) ?? [];
                      arr.push(candidate);
                      pendingIceRef.current.set(fromPeerId, arr);
                    }
                  }
                } catch (err) {
                  console.warn('Signal processing error:', err);
                }
              })();
            }
          },
          (err) => handleFirestoreError(err, OperationType.LIST, sigPath),
        );

        // 3. Room chat messages
        const msgPath = `rooms/${code}/messages`;
        const unsubMsgs = onSnapshot(
          query(collection(db, msgPath), orderBy('timestamp', 'asc'), limitToLast(100)),
          (snap) => {
            const list = snap.docs.map((d) => mapChatDoc(d.id, code, d.data()));
            setMessages(list);
            if (!roomInitialMsgLoadRef.current && list.length > 0) {
              const latest = list[list.length - 1];
              if (latest.senderId !== uid) {
                playAudioCue('message', settingsRef.current.soundCues);
                notifyInBackground(
                  `${detail.name} · ${latest.senderName}`,
                  latest.text,
                  settingsRef.current.bgNotifications,
                );
              }
            }
            roomInitialMsgLoadRef.current = false;
          },
          (err) => handleFirestoreError(err, OperationType.LIST, msgPath),
        );

        roomUnsubsRef.current = [unsubPeers, unsubSignals, unsubMsgs];

        // Heartbeat every 30s
        heartbeatRef.current = window.setInterval(() => {
          void pushPeerPresenceUpdate();
        }, HEARTBEAT_MS);
      } catch (err) {
        setJoiningCode(null);
        stopLocalMedia();
        const rawMsg = err instanceof Error ? err.message : '';
        if (rawMsg === 'ROOM_NOT_FOUND') {
          setErrorBanner(`No encontramos ninguna sala con el código "${code}".`);
        } else if (rawMsg === 'ROOM_FULL') {
          setErrorBanner(`La sala "${code}" está llena.`);
        } else {
          setErrorBanner(formatFirestoreUserError(err, 'No se pudo entrar a la sala de voz.'));
          handleFirestoreError(err, OperationType.WRITE, `rooms/${code}`);
        }
      }
    },
    [
      acquireMicrophone,
      acquireWakeLock,
      cleanupPeerConnection,
      createPeerConnection,
      ensureOverflowRoomIfFull,
      initiateOffer,
      leaveRoom,
      pushPeerPresenceUpdate,
      sendSignal,
      startAudioMetering,
      stopLocalMedia,
    ],
  );

  const createRoom = useCallback(
    async (name: string, game: string, maxUsers: number) => {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      setErrorBanner(null);

      let code = generateCode(6);
      for (let i = 0; i < 6; i += 1) {
        const snap = await getDoc(doc(db, 'rooms', code));
        if (!snap.exists()) break;
        code = generateCode(6);
      }

      const cleanName = name.trim().slice(0, 40) || 'Nueva sala';
      const cleanGame = game.trim().slice(0, 32) || 'General';
      const clampedMax = Math.max(2, Math.min(16, Math.round(maxUsers)));
      const path = `rooms/${code}`;

      try {
        await setDoc(doc(db, path), {
          code,
          name: cleanName,
          game: cleanGame,
          maxUsers: clampedMax,
          isDefault: false,
          seriesKey: '',
          memberCount: 0,
          memberNames: [],
          creatorId: uid,
          createdAt: serverTimestamp(),
        });
        await joinRoom(code);
      } catch (err) {
        setErrorBanner(formatFirestoreUserError(err, 'No se pudo crear la sala.'));
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [joinRoom],
  );

  const createTextChannel = useCallback(
    (name: string, topic: string, isPrivate: boolean) => {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      const trimmed = name.trim().slice(0, 30);
      const slug = slugifyChannelName(trimmed);
      if (!slug || slug.length < 2) {
        setErrorBanner('El nombre del chat debe tener al menos 2 letras o números.');
        return;
      }
      setErrorBanner(null);

      void (async () => {
        const cleanTopic =
          topic.trim().slice(0, 80) ||
          (isPrivate ? 'Chat privado con amigos' : 'Canal de texto de la comunidad');

        try {
          if (isPrivate) {
            const channelId = `priv-${crypto.randomUUID().slice(0, 10)}`;
            let code = generateCode(6);
            for (let i = 0; i < 6; i += 1) {
              const s = await getDoc(doc(db, 'channelCodes', code));
              if (!s.exists()) break;
              code = generateCode(6);
            }

            const batch = writeBatch(db);
            batch.set(doc(db, 'textChannels', channelId), {
              id: channelId,
              name: trimmed,
              topic: cleanTopic,
              isPrivate: true,
              isDefault: false,
              code,
              messageCount: 0,
              creatorId: uid,
              createdAt: serverTimestamp(),
            });
            batch.set(doc(db, 'channelCodes', code), {
              channelId,
              creatorId: uid,
              createdAt: serverTimestamp(),
            });
            batch.set(doc(db, 'textChannels', channelId, 'members', uid), {
              userId: uid,
              joinCode: code,
              joinedAt: serverTimestamp(),
            });
            batch.set(doc(db, 'users', uid, 'privateChannels', channelId), {
              channelId,
              name: trimmed,
              topic: cleanTopic,
              code,
              joinedAt: serverTimestamp(),
            });
            await batch.commit();

            setActiveChannelId(channelId);
            activeChannelIdRef.current = channelId;
          } else {
            let channelId = slug;
            for (let suffix = 2; suffix < 10; suffix += 1) {
              const snap = await getDoc(doc(db, 'textChannels', channelId));
              if (!snap.exists()) break;
              channelId = `${slug}-${suffix}`;
            }
            await setDoc(doc(db, 'textChannels', channelId), {
              id: channelId,
              name: channelId,
              topic: cleanTopic,
              isPrivate: false,
              isDefault: false,
              code: '',
              messageCount: 0,
              creatorId: uid,
              createdAt: serverTimestamp(),
            });
            setActiveChannelId(channelId);
            activeChannelIdRef.current = channelId;
          }
        } catch (err) {
          setErrorBanner(formatFirestoreUserError(err, 'No se pudo crear el chat.'));
          handleFirestoreError(err, OperationType.CREATE, 'textChannels');
        }
      })();
    },
    [],
  );

  const joinPrivateChannel = useCallback((rawCode: string) => {
    const uid = auth.currentUser?.uid;
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!uid || !code) return;
    setErrorBanner(null);

    void (async () => {
      try {
        const lookupSnap = await getDoc(doc(db, 'channelCodes', code));
        if (!lookupSnap.exists()) {
          setErrorBanner(`No se encontró ningún chat privado con el código "${code}".`);
          return;
        }
        const channelId = String(lookupSnap.data().channelId || '');
        if (!channelId) {
          setErrorBanner(`El código "${code}" no es válido.`);
          return;
        }

        const memberRef = doc(db, 'textChannels', channelId, 'members', uid);
        const memberSnap = await getDoc(memberRef);
        if (!memberSnap.exists()) {
          await setDoc(memberRef, {
            userId: uid,
            joinCode: code,
            joinedAt: serverTimestamp(),
          });
        }

        const chSnap = await getDoc(doc(db, 'textChannels', channelId));
        if (!chSnap.exists()) {
          setErrorBanner('Este chat ya no está disponible.');
          return;
        }
        const chData = chSnap.data();
        await setDoc(doc(db, 'users', uid, 'privateChannels', channelId), {
          channelId,
          name: typeof chData.name === 'string' ? chData.name : 'Chat privado',
          topic: typeof chData.topic === 'string' ? chData.topic : 'Chat privado con amigos',
          code,
          joinedAt: serverTimestamp(),
        });

        setActiveChannelId(channelId);
        activeChannelIdRef.current = channelId;
      } catch (err) {
        setErrorBanner(formatFirestoreUserError(err, 'No se pudo entrar al chat privado.'));
        handleFirestoreError(err, OperationType.WRITE, 'channelCodes');
      }
    })();
  }, []);

  const openTextChannel = useCallback((channelId: string | null) => {
    setActiveChannelId(channelId);
    activeChannelIdRef.current = channelId;
    if (!channelId) return;
    setChannelUnread((prev) => {
      if (!prev[channelId]) return prev;
      const next = { ...prev };
      delete next[channelId];
      return next;
    });
  }, []);

  const sendMessageToCollection = useCallback(
    async (
      colPath: string,
      text: string,
      replySource: ChatMessage | undefined,
    ) => {
      const uid = auth.currentUser?.uid;
      const clean = text.trim().slice(0, 500);
      if (!uid || !clean) return;

      const payload: Record<string, unknown> = {
        senderId: uid,
        senderName: profileRef.current.displayName.trim().slice(0, 24) || 'Jugador',
        senderColor: profileRef.current.color,
        text: clean,
        timestamp: serverTimestamp(),
        reactions: {},
      };
      if (replySource) {
        payload.replyTo = {
          id: replySource.id,
          senderName: replySource.senderName.slice(0, 24),
          senderColor: replySource.senderColor,
          text: replySource.text.slice(0, 140),
        };
      }
      try {
        await addDoc(collection(db, colPath), payload);
      } catch (err) {
        setErrorBanner(formatFirestoreUserError(err, 'No se pudo enviar el mensaje.'));
        handleFirestoreError(err, OperationType.CREATE, colPath);
      }
    },
    [],
  );

  const toggleReactionOnDoc = useCallback(
    async (docPath: string, emoji: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !ALLOWED_REACTION_SET.has(emoji)) return;
      const ref = doc(db, docPath);
      try {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) return;
          const raw = (snap.data().reactions ?? {}) as Record<string, unknown>;
          const nextMap: Record<string, string[]> = {};
          for (const [k, v] of Object.entries(raw)) {
            if (ALLOWED_REACTION_SET.has(k) && Array.isArray(v)) {
              nextMap[k] = v.filter((id): id is string => typeof id === 'string');
            }
          }
          const current = nextMap[emoji] ?? [];
          if (current.includes(uid)) {
            const filtered = current.filter((id) => id !== uid);
            if (filtered.length > 0) nextMap[emoji] = filtered;
            else delete nextMap[emoji];
          } else {
            nextMap[emoji] = [...current, uid].slice(0, 50);
          }
          tx.update(ref, { reactions: nextMap });
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
      }
    },
    [],
  );

  const sendChatMessage = useCallback(
    (text: string, replyToId?: string) => {
      const room = activeRoomRef.current;
      if (!room) return;
      const replySource = replyToId ? messages.find((m) => m.id === replyToId) : undefined;
      void sendMessageToCollection(`rooms/${room.code}/messages`, text, replySource);
    },
    [messages, sendMessageToCollection],
  );

  const reactRoomMessage = useCallback(
    (messageId: string, emoji: string) => {
      const room = activeRoomRef.current;
      if (!room) return;
      void toggleReactionOnDoc(`rooms/${room.code}/messages/${messageId}`, emoji);
    },
    [toggleReactionOnDoc],
  );

  const deleteRoomMessage = useCallback((messageId: string) => {
    const room = activeRoomRef.current;
    if (!room) return;
    const path = `rooms/${room.code}/messages/${messageId}`;
    void deleteDoc(doc(db, path)).catch((err) => handleFirestoreError(err, OperationType.DELETE, path));
  }, []);

  const sendChannelMessage = useCallback(
    (channelId: string, text: string, replyToId?: string) => {
      const replySource = replyToId
        ? (channelMessages[channelId] ?? []).find((m) => m.id === replyToId)
        : undefined;
      void sendMessageToCollection(`textChannels/${channelId}/messages`, text, replySource);
    },
    [channelMessages, sendMessageToCollection],
  );

  const reactChannelMessage = useCallback(
    (channelId: string, messageId: string, emoji: string) => {
      void toggleReactionOnDoc(`textChannels/${channelId}/messages/${messageId}`, emoji);
    },
    [toggleReactionOnDoc],
  );

  const deleteChannelMessage = useCallback((channelId: string, messageId: string) => {
    const path = `textChannels/${channelId}/messages/${messageId}`;
    void deleteDoc(doc(db, path)).catch((err) => handleFirestoreError(err, OperationType.DELETE, path));
  }, []);

  // Typing notifications are kept local/no-op in Firestore mode to avoid per-keystroke write quota
  const notifyRoomTyping = useCallback(() => {}, []);
  const notifyChannelTyping = useCallback((_channelId: string) => {}, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !mutedRef.current;
    setMuted(nextMuted);
    mutedRef.current = nextMuted;
    if (!nextMuted && deafenedRef.current) {
      setDeafened(false);
      deafenedRef.current = false;
      applyRemoteAudioSettings();
    }
    applyTrackEnabledState();
    playAudioCue(nextMuted ? 'mute' : 'unmute', settingsRef.current.soundCues);
    void pushPeerPresenceUpdate({ muted: nextMuted, deafened: deafenedRef.current });
  }, [applyRemoteAudioSettings, applyTrackEnabledState, pushPeerPresenceUpdate]);

  const toggleDeafen = useCallback(() => {
    const nextDeafened = !deafenedRef.current;
    setDeafened(nextDeafened);
    deafenedRef.current = nextDeafened;
    applyRemoteAudioSettings();
    applyTrackEnabledState();
    playAudioCue(nextDeafened ? 'deafen' : 'undeafen', settingsRef.current.soundCues);
    void pushPeerPresenceUpdate({ deafened: nextDeafened });
  }, [applyRemoteAudioSettings, applyTrackEnabledState, pushPeerPresenceUpdate]);

  // Push-to-talk Space key handler
  useEffect(() => {
    if (!activeRoom || !settings.pushToTalk) {
      setPttActive(false);
      pttActiveRef.current = false;
      applyTrackEnabledState();
      return;
    }
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isTypingTarget(e.target)) {
        e.preventDefault();
        setPttActive(true);
        pttActiveRef.current = true;
        applyTrackEnabledState();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setPttActive(false);
        pttActiveRef.current = false;
        applyTrackEnabledState();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [activeRoom, applyTrackEnabledState, settings.pushToTalk]);

  const retryMicrophone = useCallback(async () => {
    const stream = await acquireMicrophone();
    if (stream) {
      const track = stream.getAudioTracks()[0];
      if (track) {
        for (const pc of peerConnectionsRef.current.values()) {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) await sender.replaceTrack(track).catch(() => {});
          else pc.addTrack(track, stream);
        }
      }
      void pushPeerPresenceUpdate({ hasMic: true });
    }
  }, [acquireMicrophone, pushPeerPresenceUpdate]);

  const updateSettings = useCallback(
    async (patch: Partial<AudioSettings>) => {
      const next = { ...settingsRef.current, ...patch };
      setSettings(next);
      settingsRef.current = next;

      if (patch.outputDeviceId !== undefined) applyRemoteAudioSettings();
      if (patch.pushToTalk !== undefined) applyTrackEnabledState();

      const needsMicRestart =
        patch.inputDeviceId !== undefined ||
        patch.echoCancellation !== undefined ||
        patch.noiseSuppression !== undefined ||
        patch.autoGainControl !== undefined;

      if (needsMicRestart && activeRoomRef.current) {
        const stream = await acquireMicrophone(next);
        const track = stream?.getAudioTracks()[0];
        if (track) {
          for (const pc of peerConnectionsRef.current.values()) {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (sender) await sender.replaceTrack(track).catch(() => {});
          }
        }
      }
    },
    [acquireMicrophone, applyRemoteAudioSettings, applyTrackEnabledState],
  );

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setPeerVolumes((prev) => ({ ...prev, [peerId]: clamped }));
    peerVolumesRef.current = { ...peerVolumesRef.current, [peerId]: clamped };
    const el = remoteAudioElsRef.current.get(peerId);
    if (el) el.volume = clamped;
  }, []);

  const syncProfileToServer = useCallback((displayName: string, color: string) => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const cleanName = displayName.trim().slice(0, 24) || 'Jugador';
    profileRef.current = { displayName: cleanName, color };
    void setDoc(doc(db, 'users', uid), {
      displayName: cleanName,
      color,
      updatedAt: serverTimestamp(),
    }).catch((err) => handleFirestoreError(err, OperationType.WRITE, `users/${uid}`));
    if (activeRoomRef.current) {
      void pushPeerPresenceUpdate();
    }
  }, [pushPeerPresenceUpdate]);

  const unlockAudioPlayback = useCallback(() => {
    ensureAudioContext();
    let anyBlocked = false;
    for (const el of remoteAudioElsRef.current.values()) {
      el.play()
        .then(() => setAutoplayBlocked(false))
        .catch(() => {
          anyBlocked = true;
        });
    }
    setAutoplayBlocked(anyBlocked);
  }, [ensureAudioContext]);

  return {
    wsStatus,
    rooms,
    textChannels,
    channelMessages,
    channelUnread,
    channelTyping,
    roomTyping,
    activeChannelId,
    activeRoom,
    selfId: userId,
    peers,
    messages,
    errorBanner,
    clearError: () => setErrorBanner(null),
    micWarning,
    autoplayBlocked,
    muted,
    deafened,
    hasMic,
    localSpeaking,
    localLevel,
    pttActive,
    peerVolumes,
    peerLevels,
    peerConnectionStates,
    joiningCode,
    settings,
    inputDevices,
    outputDevices,
    remoteAudioContainerRef,
    localStreamRef,
    joinRoom,
    createRoom,
    leaveRoom,
    toggleMute,
    toggleDeafen,
    retryMicrophone,
    updateSettings,
    setPeerVolume,
    sendChatMessage,
    reactRoomMessage,
    deleteRoomMessage,
    notifyRoomTyping,
    createTextChannel,
    joinPrivateChannel,
    openTextChannel,
    sendChannelMessage,
    reactChannelMessage,
    deleteChannelMessage,
    notifyChannelTyping,
    syncProfileToServer,
    unlockAudioPlayback,
    refreshDevices,
    lastJoinedAttemptRef,
  };
}

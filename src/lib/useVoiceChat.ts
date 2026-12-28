import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  ClientMessage,
  PeerState,
  RoomDetail,
  RoomSummary,
  ServerMessage,
  TextChannelSummary,
} from '../shared/protocol';
import { playAudioCue } from './audioCues';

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

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

const STORAGE_SETTINGS_KEY = 'vozsala_audio_settings_v1';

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
    window.setTimeout(() => n.close(), 4000);
  } catch {
    // ignore notification errors in restricted contexts
  }
}

function loadAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

interface PeerRuntime {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  stream: MediaStream | null;
  analyser: AnalyserNode | null;
  source: MediaStreamAudioSourceNode | null;
  makingOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
}

export function useVoiceChat(profile: { displayName: string; color: string }) {
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [textChannels, setTextChannels] = useState<TextChannelSummary[]>([]);
  const [channelMessages, setChannelMessages] = useState<Record<string, ChatMessage[]>>({});
  const [channelUnread, setChannelUnread] = useState<Record<string, number>>({});
  const [channelTyping, setChannelTyping] = useState<Record<string, Record<string, string>>>({});
  const [roomTyping, setRoomTyping] = useState<Record<string, string>>({});
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomDetail | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [peers, setPeers] = useState<PeerState[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const activeChannelIdRef = useRef<string | null>(null);
  const typingTimersRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
  }, [activeChannelId]);

  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [hasMic, setHasMic] = useState(true);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [localLevel, setLocalLevel] = useState(0);
  const [pttActive, setPttActive] = useState(false);
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [peerLevels, setPeerLevels] = useState<Record<string, number>>({});
  const [peerConnectionStates, setPeerConnectionStates] = useState<Record<string, RTCPeerConnectionState>>({});
  const [joiningCode, setJoiningCode] = useState<string | null>(null);

  const [settings, setSettings] = useState<AudioSettings>(() => loadAudioSettings());
  const [inputDevices, setInputDevices] = useState<AudioDeviceOption[]>([]);
  const [outputDevices, setOutputDevices] = useState<AudioDeviceOption[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const isUnmountedRef = useRef(false);

  const activeRoomRef = useRef<RoomDetail | null>(null);
  const selfIdRef = useRef<string | null>(null);
  const profileRef = useRef(profile);
  const mutedRef = useRef(muted);
  const deafenedRef = useRef(deafened);
  const hasMicRef = useRef(hasMic);
  const settingsRef = useRef(settings);
  const pttActiveRef = useRef(pttActive);
  const peerVolumesRef = useRef(peerVolumes);
  const lastJoinedAttemptRef = useRef<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const localSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const localSpeakHoldUntilRef = useRef(0);
  const lastSentSpeakingRef = useRef(false);
  const peerRuntimesRef = useRef<Map<string, PeerRuntime>>(new Map());
  const remoteAudioContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);
  useEffect(() => {
    selfIdRef.current = selfId;
  }, [selfId]);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);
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
    settingsRef.current = settings;
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);
  useEffect(() => {
    pttActiveRef.current = pttActive;
  }, [pttActive]);
  useEffect(() => {
    peerVolumesRef.current = peerVolumes;
  }, [peerVolumes]);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const sendWs = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs: AudioDeviceOption[] = [];
      const outputs: AudioDeviceOption[] = [];
      let inIdx = 1;
      let outIdx = 1;
      for (const d of devices) {
        if (d.kind === 'audioinput') {
          inputs.push({
            deviceId: d.deviceId,
            label: d.label || `Micrófono ${inIdx++}`,
          });
        } else if (d.kind === 'audiooutput') {
          outputs.push({
            deviceId: d.deviceId,
            label: d.label || `Altavoces ${outIdx++}`,
          });
        }
      }
      setInputDevices(inputs);
      setOutputDevices(outputs);
    } catch {
      // ignore device enumeration errors
    }
  }, []);

  const syncLocalTrackEnabled = useCallback((speakingNow?: boolean) => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const effectiveMuted = mutedRef.current || deafenedRef.current;
    const pttMode = settingsRef.current.pushToTalk;
    let enabled = !effectiveMuted;
    if (enabled && pttMode) {
      enabled = pttActiveRef.current;
    } else if (enabled && speakingNow === false) {
      // Keep track open in VAD mode so WebRTC doesn't clip word onset
      enabled = true;
    }
    for (const track of stream.getAudioTracks()) {
      track.enabled = enabled;
    }
  }, []);

  const stopLocalStream = useCallback(() => {
    if (localSourceRef.current) {
      try {
        localSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      localSourceRef.current = null;
    }
    localAnalyserRef.current = null;
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setLocalLevel(0);
    setLocalSpeaking(false);
  }, []);

  const startLocalStream = useCallback(async (customSettings?: AudioSettings): Promise<boolean> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicWarning('Tu navegador no permite acceso al micrófono. Entraste en modo solo escucha.');
      setHasMic(false);
      return false;
    }
    const cfg = customSettings ?? settingsRef.current;
    try {
      const constraints: MediaTrackConstraints = {
        echoCancellation: cfg.echoCancellation,
        noiseSuppression: cfg.noiseSuppression,
        autoGainControl: cfg.autoGainControl,
      };
      if (cfg.inputDeviceId) {
        constraints.deviceId = { ideal: cfg.inputDeviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints, video: false });
      stopLocalStream();
      localStreamRef.current = stream;
      setHasMic(true);
      setMicWarning(null);

      // Attach to analyser for real RMS level metering
      const ctx = ensureAudioContext();
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.6;
          source.connect(analyser);
          localSourceRef.current = source;
          localAnalyserRef.current = analyser;
        } catch {
          // ignore analyser failures
        }
      }

      // Replace tracks on any existing peer connections
      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !(mutedRef.current || deafenedRef.current) && (!cfg.pushToTalk || pttActiveRef.current);
        for (const runtime of peerRuntimesRef.current.values()) {
          const sender = runtime.pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            await sender.replaceTrack(audioTrack).catch(() => {});
          } else {
            runtime.pc.addTrack(audioTrack, stream);
          }
        }
      }

      await refreshDevices();
      return true;
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado. Entraste en modo solo escucha.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No se detectó ningún micrófono conectado. Puedes escuchar y usar el chat.'
            : 'No se pudo activar el micrófono. Entraste en modo solo escucha.';
      setMicWarning(message);
      setHasMic(false);
      return false;
    }
  }, [ensureAudioContext, refreshDevices, stopLocalStream]);

  const cleanupPeerRuntime = useCallback((peerId: string) => {
    const runtime = peerRuntimesRef.current.get(peerId);
    if (!runtime) return;
    try {
      runtime.source?.disconnect();
    } catch {
      // ignore
    }
    try {
      runtime.pc.close();
    } catch {
      // ignore
    }
    runtime.audioEl.srcObject = null;
    if (runtime.audioEl.parentNode) {
      runtime.audioEl.parentNode.removeChild(runtime.audioEl);
    }
    peerRuntimesRef.current.delete(peerId);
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
    for (const peerId of Array.from(peerRuntimesRef.current.keys())) {
      cleanupPeerRuntime(peerId);
    }
  }, [cleanupPeerRuntime]);

  const applyOutputSink = useCallback((audioEl: HTMLAudioElement, deviceId: string) => {
    const sinkEl = audioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof sinkEl.setSinkId === 'function' && deviceId) {
      sinkEl.setSinkId(deviceId).catch(() => {});
    }
  }, []);

  const getOrCreatePeerRuntime = useCallback(
    (peerId: string): PeerRuntime => {
      const existing = peerRuntimesRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.setAttribute('playsinline', 'true');
      const vol = peerVolumesRef.current[peerId] ?? 1;
      audioEl.volume = Math.min(1, Math.max(0, vol));
      audioEl.muted = deafenedRef.current;
      applyOutputSink(audioEl, settingsRef.current.outputDeviceId);

      if (remoteAudioContainerRef.current) {
        remoteAudioContainerRef.current.appendChild(audioEl);
      } else {
        document.body.appendChild(audioEl);
      }

      const runtime: PeerRuntime = {
        pc,
        audioEl,
        stream: null,
        analyser: null,
        source: null,
        makingOffer: false,
        pendingCandidates: [],
      };
      peerRuntimesRef.current.set(peerId, runtime);

      // Attach local audio track if available
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      } else {
        // Ensure we can receive audio even in listener-only mode
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'rtc:ice',
            toPeerId: peerId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        setPeerConnectionStates((prev) => ({ ...prev, [peerId]: pc.connectionState }));
      };

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0] || new MediaStream([event.track]);
        runtime.stream = remoteStream;
        audioEl.srcObject = remoteStream;
        audioEl.muted = deafenedRef.current;
        const pVol = peerVolumesRef.current[peerId] ?? 1;
        audioEl.volume = Math.min(1, Math.max(0, pVol));

        audioEl
          .play()
          .then(() => {
            setAutoplayBlocked(false);
          })
          .catch(() => {
            setAutoplayBlocked(true);
          });

        const ctx = ensureAudioContext();
        if (ctx) {
          try {
            runtime.source?.disconnect();
            const source = ctx.createMediaStreamSource(remoteStream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            analyser.smoothingTimeConstant = 0.65;
            source.connect(analyser);
            runtime.source = source;
            runtime.analyser = analyser;
          } catch {
            // ignore analyser error
          }
        }
      };

      return runtime;
    },
    [applyOutputSink, ensureAudioContext, sendWs],
  );

  const flushPendingCandidates = useCallback(async (runtime: PeerRuntime) => {
    while (runtime.pendingCandidates.length > 0) {
      const candidate = runtime.pendingCandidates.shift();
      if (candidate) {
        try {
          await runtime.pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // ignore stale candidate
        }
      }
    }
  }, []);

  const initiateOffer = useCallback(
    async (peerId: string) => {
      const runtime = getOrCreatePeerRuntime(peerId);
      try {
        runtime.makingOffer = true;
        const offer = await runtime.pc.createOffer({ offerToReceiveAudio: true });
        await runtime.pc.setLocalDescription(offer);
        if (runtime.pc.localDescription) {
          sendWs({
            type: 'rtc:offer',
            toPeerId: peerId,
            sdp: runtime.pc.localDescription.toJSON(),
          });
        }
      } catch {
        // ignore offer error on transient disconnect
      } finally {
        runtime.makingOffer = false;
      }
    },
    [getOrCreatePeerRuntime, sendWs],
  );

  const handleServerMessage = useCallback(
    async (data: ServerMessage) => {
      switch (data.type) {
        case 'rooms:list':
          setRooms(data.rooms);
          break;

        case 'room:created':
          // Automatically join after creating
          lastJoinedAttemptRef.current = data.room.code;
          sendWs({
            type: 'room:join',
            code: data.room.code,
            displayName: profileRef.current.displayName,
            color: profileRef.current.color,
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            hasMic: hasMicRef.current,
          });
          break;

        case 'room:joined': {
          setJoiningCode(null);
          setErrorBanner(null);
          cleanupAllPeers();
          setSelfId(data.selfId);
          setActiveRoom(data.room);
          setPeers(data.peers);
          setMessages(data.messages);
          lastJoinedAttemptRef.current = data.room.code;

          // Update URL query parameter without reload for easy link sharing
          const url = new URL(window.location.href);
          url.searchParams.set('sala', data.room.code);
          window.history.replaceState({}, '', url.toString());

          playAudioCue('join', settingsRef.current.soundCues);

          // Initiate WebRTC offers to all existing peers in the room
          for (const existingPeer of data.peers) {
            await initiateOffer(existingPeer.id);
          }
          break;
        }

        case 'room:left': {
          cleanupAllPeers();
          setActiveRoom(null);
          setSelfId(null);
          setPeers([]);
          setMessages([]);
          setJoiningCode(null);
          setLocalSpeaking(false);
          break;
        }

        case 'peer:joined': {
          setPeers((prev) => {
            if (prev.some((p) => p.id === data.peer.id)) return prev;
            return [...prev, data.peer];
          });
          playAudioCue('join', settingsRef.current.soundCues);
          notifyInBackground(
            'Jugador conectado',
            `${data.peer.displayName} entró a la sala ${activeRoomRef.current?.name ?? ''}.`,
            settingsRef.current.bgNotifications,
          );
          break;
        }

        case 'peer:left': {
          cleanupPeerRuntime(data.peerId);
          setPeers((prev) =>
            prev
              .filter((p) => p.id !== data.peerId)
              .map((p) =>
                data.newHostId ? { ...p, isHost: p.id === data.newHostId } : p,
              ),
          );
          playAudioCue('leave', settingsRef.current.soundCues);
          break;
        }

        case 'peer:updated': {
          setPeers((prev) =>
            prev.map((p) =>
              p.id === data.peerId
                ? {
                    ...p,
                    muted: data.muted,
                    deafened: data.deafened,
                    speaking: data.speaking,
                    hasMic: data.hasMic,
                  }
                : p,
            ),
          );
          break;
        }

        case 'rtc:offer': {
          const runtime = getOrCreatePeerRuntime(data.fromPeerId);
          const polite = (selfIdRef.current ?? '') < data.fromPeerId;
          const offerCollision =
            runtime.makingOffer || runtime.pc.signalingState !== 'stable';
          if (offerCollision && !polite) {
            return;
          }
          try {
            if (offerCollision && polite) {
              await runtime.pc.setLocalDescription({ type: 'rollback' });
            }
            await runtime.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
            await flushPendingCandidates(runtime);
            const answer = await runtime.pc.createAnswer();
            await runtime.pc.setLocalDescription(answer);
            if (runtime.pc.localDescription) {
              sendWs({
                type: 'rtc:answer',
                toPeerId: data.fromPeerId,
                sdp: runtime.pc.localDescription.toJSON(),
              });
            }
          } catch {
            // ignore transient negotiation errors
          }
          break;
        }

        case 'rtc:answer': {
          const runtime = peerRuntimesRef.current.get(data.fromPeerId);
          if (!runtime) return;
          try {
            await runtime.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
            await flushPendingCandidates(runtime);
          } catch {
            // ignore
          }
          break;
        }

        case 'rtc:ice': {
          const runtime = peerRuntimesRef.current.get(data.fromPeerId);
          if (!runtime) return;
          if (runtime.pc.remoteDescription && runtime.pc.remoteDescription.type) {
            try {
              await runtime.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
            } catch {
              // ignore
            }
          } else {
            runtime.pendingCandidates.push(data.candidate);
          }
          break;
        }

        case 'channels:list': {
          setTextChannels((prev) => {
            const incomingIds = new Set(data.channels.map((c) => c.id));
            const keptPrivate = prev.filter((c) => c.isPrivate && !incomingIds.has(c.id));
            return [...data.channels, ...keptPrivate];
          });
          setSelfId((prev) => prev ?? data.selfId);
          selfIdRef.current = selfIdRef.current ?? data.selfId;
          break;
        }

        case 'channel:created':
        case 'channel:joined': {
          setErrorBanner(null);
          setTextChannels((prev) => {
            if (prev.some((c) => c.id === data.channel.id)) {
              return prev.map((c) => (c.id === data.channel.id ? data.channel : c));
            }
            return [...prev, data.channel];
          });
          setChannelMessages((prev) => ({
            ...prev,
            [data.channel.id]: data.messages,
          }));
          setActiveChannelId(data.channel.id);
          activeChannelIdRef.current = data.channel.id;
          setChannelUnread((prev) => {
            if (!prev[data.channel.id]) return prev;
            const next = { ...prev };
            delete next[data.channel.id];
            return next;
          });
          break;
        }

        case 'channel:history': {
          setChannelMessages((prev) => ({
            ...prev,
            [data.channelId]: data.messages,
          }));
          break;
        }

        case 'channel:message': {
          setChannelMessages((prev) => {
            const list = prev[data.channelId] ?? [];
            if (list.some((m) => m.id === data.message.id)) return prev;
            const next = [...list, data.message];
            return {
              ...prev,
              [data.channelId]: next.length > 150 ? next.slice(-150) : next,
            };
          });
          setTextChannels((prev) =>
            prev.map((ch) =>
              ch.id === data.channelId ? { ...ch, messageCount: ch.messageCount + 1 } : ch,
            ),
          );
          if (data.message.senderId !== selfIdRef.current) {
            if (activeChannelIdRef.current !== data.channelId) {
              setChannelUnread((prev) => ({
                ...prev,
                [data.channelId]: (prev[data.channelId] ?? 0) + 1,
              }));
            }
            playAudioCue('message', settingsRef.current.soundCues);
            notifyInBackground(
              `${data.message.senderName} · #${data.channelId}`,
              data.message.text.slice(0, 120),
              settingsRef.current.bgNotifications,
            );
          }
          break;
        }

        case 'channel:updated': {
          setChannelMessages((prev) => {
            const list = prev[data.channelId] ?? [];
            return {
              ...prev,
              [data.channelId]: list.map((m) => (m.id === data.message.id ? data.message : m)),
            };
          });
          break;
        }

        case 'channel:deleted': {
          setChannelMessages((prev) => {
            const list = prev[data.channelId] ?? [];
            return {
              ...prev,
              [data.channelId]: list.filter((m) => m.id !== data.messageId),
            };
          });
          break;
        }

        case 'channel:typing': {
          if (data.peerId === selfIdRef.current) break;
          const timerKey = `ch:${data.channelId}:${data.peerId}`;
          const prevTimer = typingTimersRef.current.get(timerKey);
          if (prevTimer) window.clearTimeout(prevTimer);
          setChannelTyping((prev) => ({
            ...prev,
            [data.channelId]: {
              ...(prev[data.channelId] ?? {}),
              [data.peerId]: data.displayName,
            },
          }));
          const t = window.setTimeout(() => {
            setChannelTyping((prev) => {
              const group = { ...(prev[data.channelId] ?? {}) };
              delete group[data.peerId];
              return { ...prev, [data.channelId]: group };
            });
            typingTimersRef.current.delete(timerKey);
          }, 3200);
          typingTimersRef.current.set(timerKey, t);
          break;
        }

        case 'chat:message': {
          setMessages((prev) => {
            if (prev.some((m) => m.id === data.message.id)) return prev;
            const next = [...prev, data.message];
            return next.length > 100 ? next.slice(-100) : next;
          });
          if (data.message.senderId !== selfIdRef.current) {
            playAudioCue('message', settingsRef.current.soundCues);
            notifyInBackground(
              data.message.senderName,
              data.message.text.slice(0, 120),
              settingsRef.current.bgNotifications,
            );
          }
          break;
        }

        case 'chat:updated': {
          setMessages((prev) => prev.map((m) => (m.id === data.message.id ? data.message : m)));
          break;
        }

        case 'chat:deleted': {
          setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
          break;
        }

        case 'chat:typing': {
          if (data.peerId === selfIdRef.current) break;
          const timerKey = `room:${data.peerId}`;
          const prevTimer = typingTimersRef.current.get(timerKey);
          if (prevTimer) window.clearTimeout(prevTimer);
          setRoomTyping((prev) => ({ ...prev, [data.peerId]: data.displayName }));
          const t = window.setTimeout(() => {
            setRoomTyping((prev) => {
              const next = { ...prev };
              delete next[data.peerId];
              return next;
            });
            typingTimersRef.current.delete(timerKey);
          }, 3200);
          typingTimersRef.current.set(timerKey, t);
          break;
        }

        case 'error': {
          setJoiningCode(null);
          setErrorBanner(data.message);
          break;
        }
      }
    },
    [
      cleanupAllPeers,
      cleanupPeerRuntime,
      flushPendingCandidates,
      getOrCreatePeerRuntime,
      initiateOffer,
      sendWs,
    ],
  );

  // WebSocket lifecycle with auto-reconnect
  useEffect(() => {
    isUnmountedRef.current = false;

    const connect = () => {
      if (isUnmountedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (isUnmountedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setWsStatus('connected');

        sendWs({
          type: 'profile:update',
          displayName: profileRef.current.displayName.trim() || 'Jugador',
          color: profileRef.current.color,
        });

        if (activeChannelIdRef.current) {
          sendWs({ type: 'channel:open', channelId: activeChannelIdRef.current });
        }

        // Rejoin active room automatically if reconnecting
        const roomToRejoin = activeRoomRef.current?.code;
        if (roomToRejoin) {
          sendWs({
            type: 'room:join',
            code: roomToRejoin,
            displayName: profileRef.current.displayName,
            color: profileRef.current.color,
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            hasMic: hasMicRef.current,
          });
        }
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as ServerMessage;
          void handleServerMessage(parsed);
        } catch {
          // ignore invalid frame
        }
      };

      ws.onclose = () => {
        if (isUnmountedRef.current) return;
        setWsStatus('reconnecting');
        const delay = Math.min(8000, 1000 * Math.pow(2, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();
    void refreshDevices();

    return () => {
      isUnmountedRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
      cleanupAllPeers();
      stopLocalStream();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [cleanupAllPeers, handleServerMessage, refreshDevices, sendWs, stopLocalStream]);

  // Real-time audio level meter loop powered by a Web Worker timer so it keeps
  // running smoothly even when the tab is in the background or behind a game.
  useEffect(() => {
    if (!activeRoom) return;
    const localBuf = new Uint8Array(128);
    const remoteBuf = new Uint8Array(64);
    let lastTick = 0;

    const runMeterTick = () => {
      const now = performance.now();
      if (now - lastTick < 60) return;
      lastTick = now;

      // Keep AudioContext alive while active in a voice room
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }

      // Measure local microphone RMS level
      const analyser = localAnalyserRef.current;
      const canSpeak = hasMicRef.current && !mutedRef.current && !deafenedRef.current;
      let currentLocalRms = 0;
      let isSpeakingNow = false;

      if (analyser && canSpeak) {
        analyser.getByteTimeDomainData(localBuf);
        let sumSq = 0;
        for (let i = 0; i < localBuf.length; i++) {
          const sample = (localBuf[i] - 128) / 128;
          sumSq += sample * sample;
        }
        currentLocalRms = Math.min(1, Math.sqrt(sumSq / localBuf.length) * 2.4);

        if (settingsRef.current.pushToTalk) {
          isSpeakingNow = pttActiveRef.current && currentLocalRms > 0.015;
        } else {
          if (currentLocalRms >= settingsRef.current.vadThreshold) {
            localSpeakHoldUntilRef.current = now + 340;
          }
          isSpeakingNow = now < localSpeakHoldUntilRef.current;
        }
      }

      if (isSpeakingNow !== lastSentSpeakingRef.current) {
        lastSentSpeakingRef.current = isSpeakingNow;
        sendWs({ type: 'peer:update', speaking: isSpeakingNow });
      }

      // Update React UI meters only when visible to save CPU/battery in games
      if (!document.hidden) {
        setLocalLevel(canSpeak ? currentLocalRms : 0);
        setLocalSpeaking(isSpeakingNow);

        const updates: Record<string, number> = {};
        let hasUpdates = false;
        for (const [peerId, runtime] of peerRuntimesRef.current.entries()) {
          if (runtime.analyser && !deafenedRef.current) {
            runtime.analyser.getByteTimeDomainData(remoteBuf);
            let sumSq = 0;
            for (let i = 0; i < remoteBuf.length; i++) {
              const sample = (remoteBuf[i] - 128) / 128;
              sumSq += sample * sample;
            }
            updates[peerId] = Math.min(1, Math.sqrt(sumSq / remoteBuf.length) * 2.6);
            hasUpdates = true;
          } else {
            updates[peerId] = 0;
            hasUpdates = true;
          }
        }
        if (hasUpdates) {
          setPeerLevels(updates);
        }
      }
    };

    let worker: Worker | null = null;
    let workerUrl: string | null = null;
    let fallbackTimer: number | null = null;

    try {
      const workerCode = `let id = setInterval(() => postMessage(0), 90); onmessage = () => { clearInterval(id); close(); };`;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      worker.onmessage = runMeterTick;
    } catch {
      fallbackTimer = window.setInterval(runMeterTick, 90);
    }

    return () => {
      if (worker) {
        worker.postMessage('stop');
        worker.terminate();
      }
      if (workerUrl) {
        URL.revokeObjectURL(workerUrl);
      }
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
      }
    };
  }, [activeRoom, sendWs]);

  // Background continuity: keep AudioContext active, resume playback, Wake Lock & Media Session
  useEffect(() => {
    if (!activeRoom) {
      document.title = 'VozSala — Chat de voz para juegos';
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      }
      return;
    }

    let wakeLock: { release: () => Promise<void> } | null = null;

    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && !document.hidden) {
          wakeLock = await nav.wakeLock.request('screen');
        }
      } catch {
        // Wake lock optional / unsupported
      }
    };

    void requestWakeLock();

    const handleVisibilityOrFocus = () => {
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      for (const runtime of peerRuntimesRef.current.values()) {
        if (runtime.audioEl.paused && runtime.stream) {
          runtime.audioEl.play().catch(() => {});
        }
      }
      if (!document.hidden && !wakeLock) {
        void requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeRoom.name,
        artist: `${activeRoom.game} · En llamada`,
        album: 'VozSala',
      });
      navigator.mediaSession.playbackState = 'playing';
      try {
        navigator.mediaSession.setActionHandler('play', () => {
          if (mutedRef.current) {
            mutedRef.current = false;
            setMuted(false);
            syncLocalTrackEnabled();
            sendWs({ type: 'peer:update', muted: false });
          }
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          if (!mutedRef.current) {
            mutedRef.current = true;
            setMuted(true);
            syncLocalTrackEnabled();
            sendWs({ type: 'peer:update', muted: true, speaking: false });
          }
        });
      } catch {
        // ignore unsupported mediaSession actions
      }
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      if (wakeLock) {
        wakeLock.release().catch(() => {});
        wakeLock = null;
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      }
    };
  }, [activeRoom, sendWs, syncLocalTrackEnabled]);

  // Dynamic browser tab title showing live room status while multitasking
  useEffect(() => {
    if (!activeRoom) {
      document.title = 'VozSala — Chat de voz para juegos';
      return;
    }
    const prefix = deafened
      ? 'Ensordecido'
      : muted
        ? 'Silenciado'
        : localSpeaking
          ? 'Hablando'
          : 'En voz';
    document.title = `● ${prefix} · ${activeRoom.name} — VozSala`;
  }, [activeRoom, deafened, localSpeaking, muted]);

  // Apply volume & deafen state to all remote audio elements
  useEffect(() => {
    for (const [peerId, runtime] of peerRuntimesRef.current.entries()) {
      const vol = peerVolumes[peerId] ?? 1;
      runtime.audioEl.volume = Math.min(1, Math.max(0, vol));
      runtime.audioEl.muted = deafened;
    }
  }, [deafened, peerVolumes]);

  // Apply output sink device changes
  useEffect(() => {
    if (!settings.outputDeviceId) return;
    for (const runtime of peerRuntimesRef.current.values()) {
      applyOutputSink(runtime.audioEl, settings.outputDeviceId);
    }
  }, [applyOutputSink, settings.outputDeviceId]);

  // Keyboard shortcuts: M to toggle mute, Space for Push-to-Talk
  useEffect(() => {
    if (!activeRoom) return;

    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'KeyM' && !e.repeat) {
        e.preventDefault();
        setMuted((prev) => {
          const next = !prev;
          mutedRef.current = next;
          if (!next && deafenedRef.current) {
            setDeafened(false);
            deafenedRef.current = false;
          }
          syncLocalTrackEnabled();
          sendWs({
            type: 'peer:update',
            muted: next,
            deafened: deafenedRef.current,
            speaking: false,
          });
          playAudioCue(next ? 'mute' : 'unmute', settingsRef.current.soundCues);
          return next;
        });
      }
      if (e.code === 'Space' && settingsRef.current.pushToTalk && !e.repeat) {
        e.preventDefault();
        pttActiveRef.current = true;
        setPttActive(true);
        syncLocalTrackEnabled();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && settingsRef.current.pushToTalk) {
        pttActiveRef.current = false;
        setPttActive(false);
        syncLocalTrackEnabled();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [activeRoom, sendWs, syncLocalTrackEnabled]);

  const joinRoom = useCallback(
    async (code: string) => {
      const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!normalized) return;
      setErrorBanner(null);
      setJoiningCode(normalized);
      ensureAudioContext();

      // Acquire mic gracefully before joining (falls back to listener-only if unavailable)
      let micOk = hasMicRef.current && Boolean(localStreamRef.current);
      if (!micOk) {
        micOk = await startLocalStream();
      }

      sendWs({
        type: 'room:join',
        code: normalized,
        displayName: profileRef.current.displayName.trim() || 'Jugador',
        color: profileRef.current.color,
        muted: mutedRef.current,
        deafened: deafenedRef.current,
        hasMic: micOk,
      });
    },
    [ensureAudioContext, sendWs, startLocalStream],
  );

  const createRoom = useCallback(
    async (name: string, game: string, maxUsers: number) => {
      setErrorBanner(null);
      ensureAudioContext();
      if (!localStreamRef.current) {
        await startLocalStream();
      }
      setJoiningCode('NEW');
      sendWs({
        type: 'room:create',
        name: name.trim(),
        game: game.trim() || 'General',
        maxUsers,
      });
    },
    [ensureAudioContext, sendWs, startLocalStream],
  );

  const leaveRoom = useCallback(() => {
    playAudioCue('leave', settingsRef.current.soundCues);
    sendWs({ type: 'room:leave' });
    cleanupAllPeers();
    stopLocalStream();
    setActiveRoom(null);
    setSelfId(null);
    setPeers([]);
    setMessages([]);
    setMicWarning(null);
    setAutoplayBlocked(false);
    setLocalSpeaking(false);

    const url = new URL(window.location.href);
    url.searchParams.delete('sala');
    window.history.replaceState({}, '', url.toString());
  }, [cleanupAllPeers, sendWs, stopLocalStream]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (!next && deafenedRef.current) {
        setDeafened(false);
        deafenedRef.current = false;
      }
      syncLocalTrackEnabled();
      sendWs({
        type: 'peer:update',
        muted: next,
        deafened: deafenedRef.current,
        speaking: false,
      });
      playAudioCue(next ? 'mute' : 'unmute', settingsRef.current.soundCues);
      return next;
    });
  }, [sendWs, syncLocalTrackEnabled]);

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const next = !prev;
      deafenedRef.current = next;
      syncLocalTrackEnabled();
      sendWs({
        type: 'peer:update',
        muted: mutedRef.current,
        deafened: next,
        speaking: false,
      });
      playAudioCue(next ? 'deafen' : 'undeafen', settingsRef.current.soundCues);
      return next;
    });
  }, [sendWs, syncLocalTrackEnabled]);

  const retryMicrophone = useCallback(async () => {
    const ok = await startLocalStream();
    sendWs({ type: 'peer:update', hasMic: ok });
  }, [sendWs, startLocalStream]);

  const updateSettings = useCallback(
    async (patch: Partial<AudioSettings>) => {
      const next = { ...settingsRef.current, ...patch };
      settingsRef.current = next;
      setSettings(next);

      const needsMicRestart =
        patch.inputDeviceId !== undefined ||
        patch.echoCancellation !== undefined ||
        patch.noiseSuppression !== undefined ||
        patch.autoGainControl !== undefined;

      if (needsMicRestart && activeRoomRef.current) {
        const ok = await startLocalStream(next);
        sendWs({ type: 'peer:update', hasMic: ok });
      } else {
        syncLocalTrackEnabled();
      }
    },
    [sendWs, startLocalStream, syncLocalTrackEnabled],
  );

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.min(1, Math.max(0, volume));
    setPeerVolumes((prev) => ({ ...prev, [peerId]: clamped }));
  }, []);

  const sendChatMessage = useCallback(
    (text: string, replyToId?: string) => {
      const trimmed = text.trim();
      if (!trimmed || !activeRoomRef.current) return;
      sendWs({ type: 'chat:send', text: trimmed, replyToId });
    },
    [sendWs],
  );

  const reactRoomMessage = useCallback(
    (messageId: string, emoji: string) => {
      if (!activeRoomRef.current) return;
      sendWs({ type: 'chat:react', messageId, emoji });
    },
    [sendWs],
  );

  const deleteRoomMessage = useCallback(
    (messageId: string) => {
      if (!activeRoomRef.current) return;
      sendWs({ type: 'chat:delete', messageId });
    },
    [sendWs],
  );

  const notifyRoomTyping = useCallback(() => {
    if (!activeRoomRef.current) return;
    sendWs({ type: 'chat:typing' });
  }, [sendWs]);

  const createTextChannel = useCallback(
    (name: string, topic: string, isPrivate: boolean) => {
      setErrorBanner(null);
      sendWs({
        type: 'channel:create',
        name: name.trim(),
        topic: topic.trim(),
        isPrivate,
      });
    },
    [sendWs],
  );

  const joinPrivateChannel = useCallback(
    (code: string) => {
      const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!normalized) return;
      setErrorBanner(null);
      sendWs({ type: 'channel:join', code: normalized });
    },
    [sendWs],
  );

  const openTextChannel = useCallback(
    (channelId: string | null) => {
      setActiveChannelId(channelId);
      activeChannelIdRef.current = channelId;
      if (!channelId) return;
      setChannelUnread((prev) => {
        if (!prev[channelId]) return prev;
        const next = { ...prev };
        delete next[channelId];
        return next;
      });
      sendWs({ type: 'channel:open', channelId });
    },
    [sendWs],
  );

  const sendChannelMessage = useCallback(
    (channelId: string, text: string, replyToId?: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      sendWs({ type: 'channel:send', channelId, text: trimmed, replyToId });
    },
    [sendWs],
  );

  const reactChannelMessage = useCallback(
    (channelId: string, messageId: string, emoji: string) => {
      sendWs({ type: 'channel:react', channelId, messageId, emoji });
    },
    [sendWs],
  );

  const deleteChannelMessage = useCallback(
    (channelId: string, messageId: string) => {
      sendWs({ type: 'channel:delete', channelId, messageId });
    },
    [sendWs],
  );

  const notifyChannelTyping = useCallback(
    (channelId: string) => {
      sendWs({ type: 'channel:typing', channelId });
    },
    [sendWs],
  );

  const syncProfileToServer = useCallback(
    (displayName: string, color: string) => {
      sendWs({
        type: 'profile:update',
        displayName: displayName.trim() || 'Jugador',
        color,
      });
    },
    [sendWs],
  );

  // Sync profile changes to signaling server automatically
  useEffect(() => {
    if (wsStatus === 'connected' && profile.displayName.trim()) {
      sendWs({
        type: 'profile:update',
        displayName: profile.displayName.trim(),
        color: profile.color,
      });
    }
  }, [profile.color, profile.displayName, sendWs, wsStatus]);

  const unlockAudioPlayback = useCallback(() => {
    ensureAudioContext();
    let anyBlocked = false;
    for (const runtime of peerRuntimesRef.current.values()) {
      runtime.audioEl
        .play()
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
    selfId,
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

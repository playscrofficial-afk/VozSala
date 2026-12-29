import {
  AlertCircle,
  Check,
  Copy,
  Hash,
  HeadphoneOff,
  Headphones,
  Link2,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  Radio,
  SlidersHorizontal,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AudioSettingsModal } from './components/AudioSettingsModal';
import { CreateRoomModal } from './components/CreateRoomModal';
import { CreateTextChannelModal } from './components/CreateTextChannelModal';
import { DiscordChatFeed } from './components/DiscordChatFeed';
import { ParticipantCard } from './components/ParticipantCard';
import { RoomChatPanel } from './components/RoomChatPanel';
import { WelcomeScreen } from './components/WelcomeScreen';
import { auth, googleProvider } from './lib/firebase';
import { useVoiceChat } from './lib/useVoiceChat';
import { AVATAR_COLORS, type PeerState } from './shared/protocol';

const PROFILE_STORAGE_KEY = 'vozsala_profile_v1';
const ONBOARDED_STORAGE_KEY = 'vozsala_onboarded_v1';
const HERO_IMAGE_PATH = '/src/assets/images/lobby_gaming_desk_1798465417504.jpg';

interface UserProfile {
  displayName: string;
  color: string;
}

function loadProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      if (parsed.displayName && typeof parsed.displayName === 'string') {
        return {
          displayName: parsed.displayName.slice(0, 24),
          color:
            typeof parsed.color === 'string' && AVATAR_COLORS.includes(parsed.color as typeof AVATAR_COLORS[number])
              ? parsed.color
              : AVATAR_COLORS[0],
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  const randomColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  return {
    displayName: '',
    color: randomColor,
  };
}

function loadOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'J';
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export default function App() {
  const [profile, setProfile] = useState<UserProfile>(() => loadProfile());
  const [onboarded, setOnboarded] = useState<boolean>(() => {
    const initialProfile = loadProfile();
    return loadOnboarded() && initialProfile.displayName.trim().length >= 2;
  });
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftName, setDraftName] = useState(profile.displayName);
  const [draftColor, setDraftColor] = useState(profile.color);

  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createChatOpen, setCreateChatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | 'chat-code' | 'chat-link' | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);

  const [urlInviteCode] = useState<string | null>(() => {
    try {
      const code = new URLSearchParams(window.location.search).get('sala');
      return code ? code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) : null;
    } catch {
      return null;
    }
  });

  const [urlChatCode] = useState<string | null>(() => {
    try {
      const code = new URLSearchParams(window.location.search).get('chat');
      return code ? code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) : null;
    } catch {
      return null;
    }
  });
  const autoJoinedChatRef = useRef(false);

  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user?.displayName) {
        setProfile((prev) => {
          if (prev.displayName.trim().length >= 2) return prev;
          const clean = user.displayName!.trim().slice(0, 24);
          return { ...prev, displayName: clean };
        });
      }
    });
    return unsub;
  }, []);

  const voice = useVoiceChat(profile, {
    authReady,
    userId: authUser?.uid ?? null,
  });

  useEffect(() => {
    if (!authUser || !onboarded || !urlChatCode || autoJoinedChatRef.current) return;
    if (voice.wsStatus !== 'connected') return;
    autoJoinedChatRef.current = true;
    voice.joinPrivateChannel(urlChatCode);
  }, [authUser, onboarded, urlChatCode, voice.joinPrivateChannel, voice.wsStatus]);

  useEffect(() => {
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // ignore storage errors
    }
  }, [profile]);

  // Reset unread counter when chat is open
  useEffect(() => {
    if (chatOpen) {
      setUnreadMessages(0);
    }
  }, [chatOpen]);

  // Track unread messages while chat panel is closed
  const lastMsgCount = voice.messages.length;
  useEffect(() => {
    if (!voice.activeRoom) {
      setUnreadMessages(0);
      return;
    }
    if (!chatOpen && lastMsgCount > 0) {
      const latest = voice.messages[lastMsgCount - 1];
      if (latest && latest.senderId !== voice.selfId) {
        setUnreadMessages((prev) => prev + 1);
      }
    }
  }, [lastMsgCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError(null);
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          'Este dominio aún no está autorizado en Firebase Authentication (Configuración → Dominios autorizados).',
        );
      } else {
        setAuthError('No pudimos iniciar sesión con Google. Intenta de nuevo.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await voice.leaveRoom();
    voice.openTextChannel(null);
    await signOut(auth);
  };

  const handleOnboardingComplete = (name: string, color: string) => {
    const clean = name.trim().slice(0, 24) || 'Jugador';
    setProfile({ displayName: clean, color });
    setDraftName(clean);
    setDraftColor(color);
    setOnboarded(true);
    voice.syncProfileToServer(clean, color);
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ displayName: clean, color }));
      localStorage.setItem(ONBOARDED_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    if (urlInviteCode && !voice.activeRoom) {
      void voice.joinRoom(urlInviteCode);
    }
  };

  const saveProfile = (e?: FormEvent) => {
    e?.preventDefault();
    const clean = draftName.trim().slice(0, 24) || 'Jugador';
    setProfile({ displayName: clean, color: draftColor });
    setDraftName(clean);
    voice.syncProfileToServer(clean, draftColor);
    setEditingProfile(false);
  };

  const handleJoinByCode = (e: FormEvent) => {
    e.preventDefault();
    const code = joinCodeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return;
    void voice.joinRoom(code);
    setJoinCodeInput('');
    setMobileMenuOpen(false);
  };

  const copyToClipboard = async (
    text: string,
    type: 'code' | 'link' | 'chat-code' | 'chat-link',
  ) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedType(type);
    window.setTimeout(() => setCopiedType(null), 1800);
  };

  const inviteUrl = useMemo(() => {
    if (!voice.activeRoom) return '';
    const url = new URL(window.location.href);
    url.searchParams.delete('chat');
    url.searchParams.set('sala', voice.activeRoom.code);
    return url.toString();
  }, [voice.activeRoom]);

  const selfPeer: PeerState | null = useMemo(() => {
    if (!voice.activeRoom || !voice.selfId) return null;
    const isHost = voice.peers.every((p) => !p.isHost);
    return {
      id: voice.selfId,
      displayName: profile.displayName,
      color: profile.color,
      muted: voice.muted,
      deafened: voice.deafened,
      speaking: voice.localSpeaking,
      hasMic: voice.hasMic,
      joinedAt: 0,
      isHost,
    };
  }, [
    profile.color,
    profile.displayName,
    voice.activeRoom,
    voice.deafened,
    voice.hasMic,
    voice.localSpeaking,
    voice.muted,
    voice.peers,
    voice.selfId,
  ]);

  const totalMembersInRoom = voice.peers.length + (selfPeer ? 1 : 0);
  const activeTextChannel = useMemo(
    () => voice.textChannels.find((ch) => ch.id === voice.activeChannelId) ?? null,
    [voice.activeChannelId, voice.textChannels],
  );
  const chatInviteUrl = useMemo(() => {
    if (!activeTextChannel?.isPrivate || !activeTextChannel.code) return '';
    const url = new URL(window.location.href);
    url.searchParams.delete('sala');
    url.searchParams.set('chat', activeTextChannel.code);
    return url.toString();
  }, [activeTextChannel]);
  const activeChannelMessages = activeTextChannel
    ? voice.channelMessages[activeTextChannel.id] ?? []
    : [];
  const activeChannelTyping = activeTextChannel
    ? Object.values(voice.channelTyping[activeTextChannel.id] ?? {})
    : [];
  const roomTypingNames = Object.values(voice.roomTyping);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#11141C]/95 backdrop-blur-md border-r border-white/[0.08]">
      {/* Brand header */}
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/[0.07] shrink-0">
        <button
          type="button"
          onClick={() => {
            voice.openTextChannel(null);
            setMobileMenuOpen(false);
          }}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#5B7CFA]/18 border border-[#5B7CFA]/35 text-[#A5B4FC]">
            <svg
              viewBox="0 0 24 24"
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 12v0" />
              <path d="M8 8v8" />
              <path d="M12 5v14" />
              <path d="M16 9v6" />
              <path d="M20 12v0" />
            </svg>
          </span>
          <span className="font-display font-bold text-lg tracking-tight text-[#F5F7FA]">
            VozSala
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden w-8 h-8 flex items-center justify-center rounded-lg text-[#9BA1AE] hover:text-white cursor-pointer"
          aria-label="Cerrar menú"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Channels & Voice rooms list */}
      <div className="flex-1 overflow-y-auto studio-scroll px-3 py-4 space-y-5">
        {/* Discord-style Text Channels */}
        <div>
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-xs font-medium text-[#8D94A2]">Canales de texto</span>
            <button
              type="button"
              onClick={() => {
                setCreateChatOpen(true);
                setMobileMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#9DB2FF] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Nuevo
            </button>
          </div>
          <div className="space-y-0.5">
            {voice.textChannels.map((ch) => {
              const isSelected = voice.activeChannelId === ch.id;
              const unread = voice.channelUnread[ch.id] ?? 0;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    voice.openTextChannel(ch.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#5B7CFA]/18 text-white'
                      : unread > 0
                        ? 'text-white hover:bg-white/[0.06] font-semibold'
                        : 'text-[#9BA1AE] hover:text-[#E6E9F0] hover:bg-white/[0.05]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {ch.isPrivate ? (
                      <Lock
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#9DB2FF]' : 'text-[#8D94A2]'
                        }`}
                      />
                    ) : (
                      <Hash
                        className={`w-4 h-4 shrink-0 ${
                          isSelected ? 'text-[#9DB2FF]' : 'text-[#666E7F]'
                        }`}
                      />
                    )}
                    <span className="text-sm truncate">{ch.name}</span>
                  </span>
                  {unread > 0 && !isSelected && (
                    <span className="font-mono-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#EF4444] text-white leading-none shrink-0">
                      {unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Voice Rooms */}
        <div>
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-xs font-medium text-[#8D94A2]">Salas de voz</span>
            <button
              type="button"
              onClick={() => {
                setCreateOpen(true);
                setMobileMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#9DB2FF] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Nueva
            </button>
          </div>

          <div className="space-y-1">
            {voice.rooms.map((room) => {
              const isActive = voice.activeRoom?.code === room.code;
              const isJoining = voice.joiningCode === room.code;
              return (
                <div key={room.code}>
                  <button
                    type="button"
                    onClick={() => {
                      voice.openTextChannel(null);
                      if (!isActive) {
                        void voice.joinRoom(room.code);
                      }
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex flex-col gap-0.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                      isActive && !activeTextChannel
                        ? 'bg-[#5B7CFA]/15 text-white border border-[#5B7CFA]/35'
                        : isActive
                          ? 'bg-[#10B981]/10 text-white border border-[#10B981]/25'
                          : 'text-[#CBD1DC] hover:bg-white/[0.05] border border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0">
                        <Volume2
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-[#10B981]' : room.memberCount > 0 ? 'text-[#10B981]' : 'text-[#666E7F]'
                          }`}
                        />
                        <span className="text-sm font-medium truncate">{room.name}</span>
                      </span>
                      <span className="font-mono-tabular text-xs text-[#8D94A2] shrink-0">
                        {isJoining ? '...' : `${room.memberCount}/${room.maxUsers}`}
                      </span>
                    </div>
                    <div className="pl-6 flex items-center gap-1.5 text-[11px] text-[#7D8596] truncate">
                      <span className="truncate">{room.game}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{room.code}</span>
                    </div>
                  </button>
                  {/* Discord-style nested member list under occupied voice channels */}
                  {room.memberNames.length > 0 && (
                    <div className="pl-9 pr-3 py-1 space-y-1">
                      {room.memberNames.map((memberName, idx) => (
                        <div
                          key={`${room.code}-${memberName}-${idx}`}
                          className="flex items-center gap-2 text-xs text-[#9BA1AE] truncate"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
                          <span className="truncate">{memberName}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Join by code */}
        <form onSubmit={handleJoinByCode} className="px-2 pt-4 border-t border-white/[0.06]">
          <label htmlFor="sidebar-join-code" className="block text-xs font-medium text-[#8D94A2] mb-2">
            Entrar con código
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id="sidebar-join-code"
              type="text"
              maxLength={10}
              value={joinCodeInput}
              onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
              placeholder="Ej. ESCUAD"
              className="flex-1 min-w-0 rounded-lg bg-[#0F1115] border border-white/[0.1] px-3 py-2 text-xs font-mono-tabular text-[#F1F3F7] placeholder:text-[#5F6778] focus:outline-none focus:border-[#5B7CFA]"
            />
            <button
              type="submit"
              disabled={!joinCodeInput.trim()}
              className="px-3 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-medium text-white transition-colors shrink-0 cursor-pointer"
            >
              Ir
            </button>
          </div>
        </form>
      </div>

      {/* Discord-style Voice Connected Mini-Bar in sidebar when in a voice room */}
      {voice.activeRoom && (
        <div className="px-3 py-2.5 border-t border-white/[0.07] bg-[#0F1816] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              voice.openTextChannel(null);
              setMobileMenuOpen(false);
            }}
            className="min-w-0 flex-1 text-left cursor-pointer"
            title="Volver a la sala de voz"
          >
            <p className="text-xs font-semibold text-[#34D399] truncate">Voz conectada</p>
            <p className="text-[11px] text-[#9BA1AE] truncate">{voice.activeRoom.name}</p>
          </button>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={voice.toggleMute}
              className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                voice.muted || voice.deafened
                  ? 'text-[#FCD34D] bg-[#F59E0B]/15'
                  : 'text-[#CBD1DC] hover:bg-white/[0.08]'
              }`}
              title={voice.muted ? 'Activar mic' : 'Silenciar'}
              aria-label={voice.muted ? 'Activar mic' : 'Silenciar'}
            >
              {voice.muted || voice.deafened ? (
                <MicOff className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={voice.leaveRoom}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-[#F87171] hover:bg-[#EF4444]/15 transition-colors cursor-pointer"
              title="Salir de la sala"
              aria-label="Salir de la sala"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom user profile card */}
      <div className="p-3 border-t border-white/[0.07] bg-[#10131A] shrink-0">
        {editingProfile ? (
          <form onSubmit={saveProfile} className="space-y-3 p-1">
            <input
              type="text"
              maxLength={24}
              autoFocus
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="Tu apodo"
              className="w-full rounded-lg bg-[#0F1115] border border-white/[0.14] px-3 py-1.5 text-sm text-white focus:outline-none focus:border-[#5B7CFA]"
            />
            <div className="flex items-center gap-1.5">
              {AVATAR_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setDraftColor(color)}
                  className={`w-6 h-6 rounded-full transition-transform cursor-pointer ${
                    draftColor === color ? 'ring-2 ring-white ring-offset-2 ring-offset-[#10131A] scale-105' : 'opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: color }}
                  aria-label={`Color ${color}`}
                />
              ))}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftName(profile.displayName);
                  setDraftColor(profile.color);
                  setEditingProfile(false);
                }}
                className="px-2.5 py-1 text-xs text-[#9BA1AE] hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-3 py-1 text-xs font-semibold rounded-lg bg-[#5B7CFA] text-white cursor-pointer"
              >
                Guardar
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setDraftName(profile.displayName);
                setDraftColor(profile.color);
                setEditingProfile(true);
              }}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-xl p-1.5 hover:bg-white/[0.05] transition-colors cursor-pointer"
              title="Cambiar nombre o color"
            >
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center font-display font-semibold text-sm text-white shrink-0"
                style={{ backgroundColor: profile.color }}
              >
                {getInitials(profile.displayName)}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#F1F3F7] truncate">{profile.displayName}</p>
                <p className="text-xs text-[#8D94A2] truncate">Editar perfil</p>
              </div>
            </button>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="w-9 h-9 flex items-center justify-center rounded-xl text-[#9BA1AE] hover:text-white hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
                aria-label="Ajustes de audio"
                title="Ajustes de audio"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-9 h-9 flex items-center justify-center rounded-xl text-[#9BA1AE] hover:text-[#FCA5A5] hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (!authReady) {
    return (
      <div className="min-h-full w-full bg-[#0C0E13] text-[#F1F3F7] flex items-center justify-center p-6">
        <p className="text-sm text-[#9BA1AE]">Cargando VozSala...</p>
      </div>
    );
  }

  if (!authUser || !onboarded) {
    return (
      <>
        <div ref={voice.remoteAudioContainerRef} className="hidden" aria-hidden="true" />
        <WelcomeScreen
          initialName={profile.displayName || authUser?.displayName || ''}
          initialColor={profile.color}
          inviteCode={urlInviteCode}
          chatInviteCode={urlChatCode}
          isAuthenticated={Boolean(authUser)}
          authBusy={authBusy}
          authError={authError}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          onComplete={handleOnboardingComplete}
        />
      </>
    );
  }

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[#0C0E13] text-[#F1F3F7]">
      {/* Soft ambient lighting behind workspace */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div
          className="absolute -top-48 left-1/4 w-[520px] h-[360px] rounded-full opacity-[0.1] blur-[120px]"
          style={{ background: profile.color }}
        />
        <div className="absolute -bottom-48 right-10 w-[460px] h-[360px] rounded-full bg-[#5B7CFA] opacity-[0.07] blur-[130px]" />
      </div>

      {/* Hidden container for WebRTC remote audio elements */}
      <div ref={voice.remoteAudioContainerRef} className="hidden" aria-hidden="true" />

      {/* Desktop Sidebar */}
      <aside className="relative z-10 hidden lg:block w-[272px] shrink-0 h-full">{sidebarContent}</aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-[280px] max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/65"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 h-full">
        {/* Top bar */}
        <header className="h-16 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#0F1219]/80 backdrop-blur-md shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden w-9 h-9 flex items-center justify-center rounded-xl text-[#CBD1DC] hover:bg-white/[0.06] shrink-0 cursor-pointer"
              aria-label="Abrir salas"
            >
              <Menu className="w-5 h-5" />
            </button>
            {activeTextChannel ? (
              <div className="flex items-center gap-2.5 min-w-0">
                {activeTextChannel.isPrivate ? (
                  <Lock className="w-4 h-4 text-[#9DB2FF] shrink-0" />
                ) : (
                  <Hash className="w-5 h-5 text-[#8D94A2] shrink-0" />
                )}
                <div className="min-w-0">
                  <h1 className="font-display font-semibold text-base sm:text-lg text-[#F1F3F7] truncate">
                    {activeTextChannel.name}
                  </h1>
                  <p className="text-xs text-[#8D94A2] truncate">
                    {activeTextChannel.isPrivate
                      ? `Chat privado · Código ${activeTextChannel.code ?? ''}`
                      : activeTextChannel.topic}
                  </p>
                </div>
              </div>
            ) : voice.activeRoom ? (
              <div className="min-w-0">
                <h1 className="font-display font-semibold text-base sm:text-lg text-[#F1F3F7] truncate">
                  {voice.activeRoom.name}
                </h1>
                <div className="flex items-center gap-1.5 text-xs text-[#8D94A2] truncate">
                  <span className="truncate">{voice.activeRoom.game}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular whitespace-nowrap">
                    {totalMembersInRoom} / {voice.activeRoom.maxUsers} en sala
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular whitespace-nowrap">{voice.activeRoom.code}</span>
                  <span className="hidden md:inline" aria-hidden="true">·</span>
                  <span className="hidden md:inline whitespace-nowrap text-[#9CA3AF]">
                    Activa en segundo plano
                  </span>
                </div>
              </div>
            ) : (
              <div className="min-w-0">
                <span className="font-display font-semibold text-base sm:text-lg text-[#F1F3F7] whitespace-nowrap">
                  Inicio
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTextChannel ? (
              <>
                {activeTextChannel.isPrivate && activeTextChannel.code && (
                  <>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(activeTextChannel.code!, 'chat-code')}
                      className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-mono-tabular font-semibold text-[#E4E7EE] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      title="Copiar código del chat privado"
                    >
                      {copiedType === 'chat-code' ? (
                        <Check className="w-3.5 h-3.5 text-[#10B981]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[#9BA1AE]" />
                      )}
                      <span>{activeTextChannel.code}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(chatInviteUrl, 'chat-link')}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#5B7CFA]/18 hover:bg-[#5B7CFA]/28 border border-[#5B7CFA]/35 text-xs font-semibold text-[#C7D2FE] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedType === 'chat-link' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#10B981]" />
                          <span className="hidden sm:inline">Enlace copiado</span>
                          <span className="sm:hidden">Copiado</span>
                        </>
                      ) : (
                        <>
                          <Link2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Invitar amigos</span>
                          <span className="sm:hidden">Invitar</span>
                        </>
                      )}
                    </button>
                  </>
                )}
                {voice.activeRoom && (
                  <button
                    type="button"
                    onClick={() => voice.openTextChannel(null)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/35 text-xs font-semibold text-[#6EE7B7] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Ver voz</span>
                  </button>
                )}
              </>
            ) : voice.activeRoom ? (
              <>
                <button
                  type="button"
                  onClick={() => copyToClipboard(inviteUrl, 'link')}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-[#F1F3F7] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedType === 'link' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                      Enlace copiado
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Copiar invitación</span>
                      <span className="sm:hidden">Invitar</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setChatOpen((prev) => !prev)}
                  className={`relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    chatOpen
                      ? 'bg-[#5B7CFA] text-white'
                      : 'bg-white/[0.07] hover:bg-white/[0.12] text-[#F1F3F7]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Chat</span>
                  {unreadMessages > 0 && !chatOpen && (
                    <span className="font-mono-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#5B7CFA] text-white leading-none">
                      {unreadMessages}
                    </span>
                  )}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#5B7CFA] hover:bg-[#4C6DF0] text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Crear sala
              </button>
            )}
          </div>
        </header>

        {/* Live banners (only shown when relevant) */}
        {(voice.wsStatus === 'reconnecting' || voice.errorBanner || voice.micWarning || voice.autoplayBlocked) && (
          <div className="px-4 sm:px-6 pt-3 space-y-2 shrink-0">
            {voice.wsStatus === 'reconnecting' && (
              <div className="flex items-center gap-2.5 rounded-xl bg-[#F59E0B]/12 border border-[#F59E0B]/30 px-4 py-2.5 text-xs text-[#FCD34D]">
                <Radio className="w-4 h-4 shrink-0" />
                <span>Reconectando con el servidor de voz...</span>
              </div>
            )}
            {voice.errorBanner && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#EF4444]/12 border border-[#EF4444]/30 px-4 py-2.5 text-xs text-[#FCA5A5]">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{voice.errorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={voice.clearError}
                  className="text-[#FCA5A5] hover:text-white cursor-pointer"
                  aria-label="Cerrar aviso"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            {voice.activeRoom && voice.micWarning && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#1A1E27] border border-white/[0.1] px-4 py-2.5 text-xs text-[#CBD1DC]">
                <div className="flex items-center gap-2">
                  <MicOff className="w-4 h-4 text-[#F59E0B] shrink-0" />
                  <span>{voice.micWarning}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void voice.retryMicrophone()}
                  className="text-xs font-semibold text-[#9DB2FF] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  Reintentar micrófono
                </button>
              </div>
            )}
            {voice.activeRoom && voice.autoplayBlocked && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#5B7CFA]/15 border border-[#5B7CFA]/35 px-4 py-2.5 text-xs text-[#DCE4FF]">
                <span>Tu navegador pausó la reproducción del audio entrante.</span>
                <button
                  type="button"
                  onClick={voice.unlockAudioPlayback}
                  className="px-3 py-1 rounded-lg bg-[#5B7CFA] text-white font-semibold cursor-pointer whitespace-nowrap"
                >
                  Activar audio
                </button>
              </div>
            )}
          </div>
        )}

        {/* Main Viewport + Optional Right Chat */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main
            className={`flex-1 min-h-0 ${
              activeTextChannel ? 'flex flex-col overflow-hidden' : 'overflow-y-auto studio-scroll'
            }`}
          >
            {activeTextChannel ? (
              /* ---------- DISCORD TEXT CHANNEL VIEW ---------- */
              <DiscordChatFeed
                channelName={activeTextChannel.name}
                channelTopic={activeTextChannel.topic}
                isPrivate={activeTextChannel.isPrivate}
                messages={activeChannelMessages}
                selfId={voice.selfId}
                typingNames={activeChannelTyping}
                onSend={(text, replyToId) =>
                  voice.sendChannelMessage(activeTextChannel.id, text, replyToId)
                }
                onReact={(messageId, emoji) =>
                  voice.reactChannelMessage(activeTextChannel.id, messageId, emoji)
                }
                onDelete={(messageId) =>
                  voice.deleteChannelMessage(activeTextChannel.id, messageId)
                }
                onTyping={() => voice.notifyChannelTyping(activeTextChannel.id)}
              />
            ) : !voice.activeRoom ? (
              /* ---------- LOBBY VIEW ---------- */
              <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-8">
                {/* Direct invite banner when opened via ?sala=CODE */}
                {urlInviteCode && (
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#5B7CFA]/15 border border-[#5B7CFA]/35 p-4 sm:p-5">
                    <div>
                      <p className="text-sm font-semibold text-white">
                        Tienes una invitación a la sala{' '}
                        <span className="font-mono-tabular">{urlInviteCode}</span>
                      </p>
                      <p className="text-xs text-[#C7D2FE] mt-0.5">
                        Entra directamente con tu nombre actual ({profile.displayName}).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void voice.joinRoom(urlInviteCode)}
                      className="px-5 py-2.5 rounded-xl bg-[#5B7CFA] hover:bg-[#4C6DF0] text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Entrar a {urlInviteCode}
                    </button>
                  </div>
                )}

                {/* Hero card with studio photography */}
                <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151820] min-h-[300px] sm:min-h-[340px] flex items-end">
                  {!heroImgFailed && (
                    <img
                      src={HERO_IMAGE_PATH}
                      alt="Auriculares y micrófono de estudio en escritorio oscuro"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="absolute inset-0 w-full h-full object-cover object-center opacity-70"
                    />
                  )}
                  <div
                    className="absolute inset-0 bg-gradient-to-t from-[#0F1115] via-[#0F1115]/70 to-[#0F1115]/25"
                    aria-hidden="true"
                  />
                  <div className="relative z-10 w-full p-6 sm:p-8 lg:p-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                    <div className="max-w-xl">
                      <h1 className="font-display font-bold text-3xl sm:text-4xl lg:text-[42px] leading-[1.1] tracking-tight text-white [text-wrap:balance]">
                        Voz clara para cada partida
                      </h1>
                      <p className="mt-3 text-sm sm:text-base text-[#CBD1DC] leading-relaxed">
                        Crea una sala en segundos, comparte el enlace con tus amigos y hablen en
                        tiempo real sin descargas ni registros.
                      </p>
                      <div className="mt-6 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setCreateOpen(true)}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#5B7CFA] hover:bg-[#4C6DF0] text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-4 h-4" />
                          Crear sala
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreateChatOpen(true)}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <MessageSquare className="w-4 h-4" />
                          Crear chat
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingsOpen(true)}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-4 h-4" />
                          Probar micrófono
                        </button>
                      </div>
                    </div>

                    {/* Join specific room by code */}
                    <form
                      onSubmit={handleJoinByCode}
                      className="w-full lg:w-80 rounded-xl bg-[#11141B]/90 backdrop-blur-sm border border-white/[0.1] p-4 shrink-0"
                    >
                      <label htmlFor="lobby-join-code" className="block text-xs font-medium text-[#9BA1AE] mb-2">
                        Entrar a una sala con código
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="lobby-join-code"
                          type="text"
                          maxLength={10}
                          value={joinCodeInput}
                          onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                          placeholder="Ej. ESCUAD"
                          className="flex-1 min-w-0 rounded-lg bg-[#0F1115] border border-white/[0.12] px-3.5 py-2.5 text-sm font-mono-tabular tracking-wider text-white placeholder:text-[#5F6778] focus:outline-none focus:border-[#5B7CFA]"
                        />
                        <button
                          type="submit"
                          disabled={!joinCodeInput.trim()}
                          className="px-4 py-2.5 rounded-lg bg-[#5B7CFA] hover:bg-[#4B6BF0] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors shrink-0 cursor-pointer"
                        >
                          Entrar
                        </button>
                      </div>
                    </form>
                  </div>
                </section>

                {/* Active Rooms Grid */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <h2 className="font-display font-semibold text-lg text-[#F1F3F7]">
                      Salas disponibles
                    </h2>
                    <span className="text-xs text-[#8D94A2] font-mono-tabular">
                      {voice.rooms.length} {voice.rooms.length === 1 ? 'sala' : 'salas'}
                    </span>
                  </div>

                  {voice.rooms.length === 0 ? (
                    <div className="rounded-2xl border border-white/[0.07] bg-[#151820] p-10 text-center">
                      <p className="text-sm font-medium text-[#CBD1DC]">
                        Conectando con las salas de voz...
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {voice.rooms.map((room) => {
                        const isFull = room.memberCount >= room.maxUsers;
                        const isJoining = voice.joiningCode === room.code;
                        return (
                          <div
                            key={room.code}
                            className="group flex flex-col justify-between rounded-2xl bg-gradient-to-b from-[#191D28]/90 to-[#141720]/90 border border-white/[0.08] hover:border-[#5B7CFA]/45 p-5 transition-all duration-150 shadow-[0_6px_24px_rgba(0,0,0,0.22)]"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 text-xs text-[#8D94A2]">
                                <span className="truncate">{room.game}</span>
                                <span className="font-mono-tabular shrink-0">{room.code}</span>
                              </div>
                              <h3 className="mt-2.5 font-display font-semibold text-lg text-[#F5F7FA] truncate">
                                {room.name}
                              </h3>
                              <div className="mt-3 flex items-center gap-2 text-xs text-[#9BA1AE]">
                                <Users className="w-3.5 h-3.5 shrink-0" />
                                <span className="font-mono-tabular">
                                  {room.memberCount} / {room.maxUsers} jugadores
                                </span>
                              </div>
                              {room.memberNames.length > 0 && (
                                <p className="mt-2 text-xs text-[#7D8596] truncate">
                                  {room.memberNames.join(', ')}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={isFull || isJoining}
                              onClick={() => void voice.joinRoom(room.code)}
                              className="mt-5 w-full py-2.5 px-4 rounded-xl bg-white/[0.08] group-hover:bg-[#5B7CFA] hover:bg-[#4B6BF0] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold text-[#F5F7FA] group-hover:text-white transition-colors cursor-pointer"
                            >
                              {isJoining ? 'Entrando...' : isFull ? 'Sala llena' : 'Unirse a voz'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            ) : (
              /* ---------- ACTIVE VOICE ROOM STAGE ---------- */
              <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-8 space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {selfPeer && (
                    <ParticipantCard
                      peer={selfPeer}
                      isSelf
                      audioLevel={voice.localLevel}
                    />
                  )}
                  {voice.peers.map((peer) => (
                    <ParticipantCard
                      key={peer.id}
                      peer={peer}
                      isSelf={false}
                      audioLevel={voice.peerLevels[peer.id] ?? 0}
                      volume={voice.peerVolumes[peer.id] ?? 1}
                      connectionState={voice.peerConnectionStates[peer.id]}
                      onVolumeChange={(vol) => voice.setPeerVolume(peer.id, vol)}
                    />
                  ))}
                </div>

                {/* Calm invite panel when alone in room */}
                {voice.peers.length === 0 && (
                  <div className="rounded-2xl border border-white/[0.07] bg-[#151820] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div>
                      <h2 className="font-display font-semibold text-lg text-[#F1F3F7]">
                        Esperando a tu equipo
                      </h2>
                      <p className="mt-1 text-sm text-[#9BA1AE] max-w-lg">
                        Comparte el código o el enlace directo para que tus amigos entren a esta
                        sala de voz desde su navegador o móvil.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyToClipboard(voice.activeRoom!.code, 'code')}
                        className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#0F1115] border border-white/[0.12] hover:border-white/[0.25] transition-colors cursor-pointer"
                        title="Copiar código"
                      >
                        <span className="font-mono-tabular font-semibold text-base tracking-wider text-white">
                          {voice.activeRoom.code}
                        </span>
                        {copiedType === 'code' ? (
                          <Check className="w-4 h-4 text-[#10B981]" />
                        ) : (
                          <Copy className="w-4 h-4 text-[#8D94A2]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(inviteUrl, 'link')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#5B7CFA] hover:bg-[#4C6DF0] text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {copiedType === 'link' ? (
                          <>
                            <Check className="w-4 h-4" />
                            Enlace copiado
                          </>
                        ) : (
                          <>
                            <Link2 className="w-4 h-4" />
                            Copiar enlace
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Push-to-talk hint when enabled */}
                {voice.settings.pushToTalk && (
                  <p className="text-center text-xs text-[#8D94A2]">
                    Modo pulsar para hablar activo:{' '}
                    <span className={voice.pttActive ? 'text-[#10B981] font-medium' : 'text-[#CBD1DC]'}>
                      {voice.pttActive
                        ? 'Transmitiendo voz ahora'
                        : 'mantén presionada la barra Espaciadora para hablar'}
                    </span>
                  </p>
                )}
              </div>
            )}
          </main>

          {/* Right Room Chat Drawer */}
          {voice.activeRoom && !activeTextChannel && chatOpen && (
            <div className="fixed inset-y-0 right-0 z-30 w-full max-w-[360px] lg:static lg:w-[340px] lg:shrink-0 h-full shadow-2xl lg:shadow-none">
              <RoomChatPanel
                roomName={voice.activeRoom.name}
                messages={voice.messages}
                selfId={voice.selfId}
                typingNames={roomTypingNames}
                onSend={voice.sendChatMessage}
                onReact={voice.reactRoomMessage}
                onDelete={voice.deleteRoomMessage}
                onTyping={voice.notifyRoomTyping}
                onClose={() => setChatOpen(false)}
              />
            </div>
          )}
        </div>

        {/* Bottom Voice Control Dock (active room only, compact <= 15% mobile height) */}
        {voice.activeRoom && (
          <footer className="h-[76px] px-3 sm:px-6 border-t border-white/[0.08] bg-[#11141C]/90 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
            <div className="hidden md:flex items-center gap-2.5 min-w-0">
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center font-display font-semibold text-xs text-white shrink-0"
                style={{ backgroundColor: profile.color }}
              >
                {getInitials(profile.displayName)}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#F1F3F7] truncate">{profile.displayName}</p>
                <p className="text-[11px] text-[#8D94A2] truncate">
                  {voice.deafened
                    ? 'Audio silenciado'
                    : voice.muted
                      ? 'Micrófono cerrado'
                      : voice.settings.pushToTalk
                        ? 'Pulsar para hablar'
                        : 'Voz activa'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 sm:gap-2.5 mx-auto md:mx-0">
              <button
                type="button"
                onClick={voice.toggleMute}
                className={`inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  voice.muted || voice.deafened
                    ? 'bg-[#F59E0B]/18 text-[#FCD34D] border border-[#F59E0B]/35 hover:bg-[#F59E0B]/25'
                    : 'bg-white/[0.08] hover:bg-white/[0.14] text-white border border-transparent'
                }`}
                title="Atajo: tecla M"
              >
                {voice.muted || voice.deafened ? (
                  <>
                    <MicOff className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Activar mic</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Silenciar</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={voice.toggleDeafen}
                className={`inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  voice.deafened
                    ? 'bg-[#F59E0B]/18 text-[#FCD34D] border border-[#F59E0B]/35 hover:bg-[#F59E0B]/25'
                    : 'bg-white/[0.08] hover:bg-white/[0.14] text-white border border-transparent'
                }`}
                title="Silenciar audio entrante"
              >
                {voice.deafened ? (
                  <>
                    <HeadphoneOff className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Escuchar</span>
                  </>
                ) : (
                  <>
                    <Headphones className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Ensordecer</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center justify-center gap-2 h-11 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs sm:text-sm font-medium text-[#E4E7EE] transition-colors cursor-pointer whitespace-nowrap"
                aria-label="Ajustes de audio"
                title="Ajustes de audio"
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                <span className="hidden lg:inline">Audio</span>
              </button>

              <button
                type="button"
                onClick={voice.leaveRoom}
                className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                title="Salir de la sala"
              >
                <PhoneOff className="w-4 h-4 shrink-0" />
                <span>Salir</span>
              </button>
            </div>

            <div className="hidden md:flex items-center justify-end w-28">
              <button
                type="button"
                onClick={() =>
                  void voice.updateSettings({ pushToTalk: !voice.settings.pushToTalk })
                }
                className={`text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  voice.settings.pushToTalk
                    ? 'text-[#9DB2FF] hover:text-white'
                    : 'text-[#8D94A2] hover:text-white'
                }`}
              >
                {voice.settings.pushToTalk ? 'PTT activo' : 'Voz activa'}
              </button>
            </div>
          </footer>
        )}
      </div>

      {/* Modals */}
      <CreateRoomModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={(name, game, maxUsers) => {
          void voice.createRoom(name, game, maxUsers);
        }}
      />

      <CreateTextChannelModal
        open={createChatOpen}
        onClose={() => setCreateChatOpen(false)}
        onCreate={(name, topic, isPrivate) => {
          voice.createTextChannel(name, topic, isPrivate);
        }}
        onJoinPrivate={(code) => {
          voice.joinPrivateChannel(code);
        }}
      />

      <AudioSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={voice.settings}
        inputDevices={voice.inputDevices}
        outputDevices={voice.outputDevices}
        localLevel={voice.localLevel}
        localStreamRef={voice.localStreamRef}
        onUpdateSettings={(patch) => {
          void voice.updateSettings(patch);
        }}
        onRefreshDevices={() => {
          void voice.refreshDevices();
        }}
      />
    </div>
  );
}

import { HeadphoneOff, Headphones, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import type { PeerState } from '../shared/protocol';

interface ParticipantCardProps {
  peer: PeerState;
  isSelf: boolean;
  audioLevel: number; // 0..1
  volume?: number; // 0..1 (for remote peers)
  connectionState?: RTCPeerConnectionState;
  onVolumeChange?: (volume: number) => void;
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

export function ParticipantCard({
  peer,
  isSelf,
  audioLevel,
  volume = 1,
  connectionState,
  onVolumeChange,
}: ParticipantCardProps) {
  const isSpeaking = !peer.muted && !peer.deafened && peer.hasMic && (peer.speaking || audioLevel > 0.045);

  let statusText = 'En línea';
  let statusColor = 'text-[#9BA1AE]';
  if (peer.deafened) {
    statusText = 'Ensordecido';
    statusColor = 'text-[#F59E0B]';
  } else if (!peer.hasMic) {
    statusText = 'Solo escucha';
    statusColor = 'text-[#9BA1AE]';
  } else if (peer.muted) {
    statusText = 'Silenciado';
    statusColor = 'text-[#F59E0B]';
  } else if (isSpeaking) {
    statusText = 'Hablando';
    statusColor = 'text-[#10B981]';
  } else if (!isSelf && connectionState === 'connecting') {
    statusText = 'Conectando audio';
    statusColor = 'text-[#9BA1AE]';
  } else if (!isSelf && connectionState === 'failed') {
    statusText = 'Sin conexión directa';
    statusColor = 'text-[#EF4444]';
  }

  const ringScale = isSpeaking ? 1 + Math.min(0.08, audioLevel * 0.1) : 1;

  return (
    <div
      className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 border backdrop-blur-sm transition-all duration-150 ${
        isSpeaking
          ? 'border-[#10B981]/65 bg-gradient-to-b from-[#16231F] to-[#131919] shadow-[0_0_32px_rgba(16,185,129,0.12)]'
          : 'border-white/[0.08] bg-gradient-to-b from-[#191D28]/90 to-[#141720]/90 hover:border-white/[0.16]'
      }`}
    >
      {/* Subtle radial color wash behind avatar */}
      <div
        className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 w-40 h-40 rounded-full opacity-[0.12] blur-3xl transition-opacity duration-200"
        style={{ backgroundColor: isSpeaking ? '#10B981' : peer.color }}
        aria-hidden="true"
      />

      {/* Top quiet metadata row */}
      <div className="relative z-10 flex items-center justify-between gap-2 min-h-[20px]">
        <div className="flex items-center gap-1.5 text-xs text-[#9BA1AE] truncate">
          <span>{isSelf ? 'Tú' : 'Jugador'}</span>
          {peer.isHost && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#E2E6EE]">Anfitrión</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {peer.deafened ? (
            <HeadphoneOff className="w-4 h-4 text-[#F59E0B]" aria-label="Ensordecido" />
          ) : !peer.hasMic ? (
            <Headphones className="w-4 h-4 text-[#8D94A2]" aria-label="Solo escucha" />
          ) : peer.muted ? (
            <MicOff className="w-4 h-4 text-[#F59E0B]" aria-label="Silenciado" />
          ) : (
            <Mic
              className={`w-4 h-4 transition-colors ${isSpeaking ? 'text-[#10B981]' : 'text-[#8D94A2]'}`}
              aria-label="Micrófono activo"
            />
          )}
        </div>
      </div>

      {/* Center avatar with live audio ring */}
      <div className="relative z-10 flex flex-col items-center text-center my-6">
        <div className="relative flex items-center justify-center w-20 h-20">
          <div
            className="absolute inset-0 rounded-full transition-transform duration-100 pointer-events-none"
            style={{
              transform: `scale(${ringScale})`,
              boxShadow: isSpeaking
                ? '0 0 0 3px #10B981, 0 0 28px rgba(16, 185, 129, 0.35)'
                : `0 0 0 2px ${peer.color}55, 0 10px 24px rgba(0, 0, 0, 0.35)`,
            }}
          />
          <div
            className="flex items-center justify-center w-20 h-20 rounded-full font-display font-semibold text-2xl text-white select-none shadow-inner"
            style={{
              background: `linear-gradient(145deg, ${peer.color}, ${peer.color}CC)`,
            }}
          >
            {getInitials(peer.displayName)}
          </div>
        </div>

        <h3 className="mt-4 font-display font-semibold text-base text-[#F5F7FA] truncate max-w-full">
          {peer.displayName}
        </h3>
        <p className={`mt-0.5 text-xs font-medium ${statusColor}`}>{statusText}</p>
      </div>

      {/* Bottom control: self live mic level bar OR remote peer volume slider */}
      <div className="relative z-10 pt-3 border-t border-white/[0.06] min-h-[34px] flex items-center">
        {isSelf ? (
          <div className="w-full flex items-center gap-2.5">
            <span className="text-xs text-[#8D94A2] shrink-0">Entrada</span>
            <div className="flex-1 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full transition-transform duration-75 origin-left"
                style={{
                  transform: `scaleX(${Math.max(0.02, Math.min(1, audioLevel))})`,
                  backgroundColor: isSpeaking ? '#10B981' : '#5B7CFA',
                }}
              />
            </div>
          </div>
        ) : (
          <div className="w-full flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onVolumeChange?.(volume > 0 ? 0 : 1)}
              className="text-[#8D94A2] hover:text-white transition-colors shrink-0 cursor-pointer"
              aria-label={volume === 0 ? `Activar audio de ${peer.displayName}` : `Silenciar audio de ${peer.displayName}`}
              title={volume === 0 ? 'Reactivar volumen' : 'Silenciar para mí'}
            >
              {volume === 0 ? <VolumeX className="w-4 h-4 text-[#EF4444]" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(volume * 100)}
              onChange={(e) => onVolumeChange?.(Number(e.target.value) / 100)}
              className="studio-slider flex-1"
              aria-label={`Volumen de ${peer.displayName}`}
            />
            <span className="font-mono-tabular text-xs text-[#8D94A2] w-9 text-right shrink-0">
              {Math.round(volume * 100)}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

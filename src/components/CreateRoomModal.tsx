import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

interface CreateRoomModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, game: string, maxUsers: number) => void;
}

export function CreateRoomModal({ open, onClose, onCreate }: CreateRoomModalProps) {
  const [name, setName] = useState('');
  const [game, setGame] = useState('');
  const [maxUsers, setMaxUsers] = useState(8);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError('Escribe un nombre de al menos 2 caracteres.');
      return;
    }
    setError(null);
    onCreate(trimmed, game.trim() || 'General', maxUsers);
    setName('');
    setGame('');
    setMaxUsers(8);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-room-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#151820] border border-white/[0.1] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
          <h2 id="create-room-title" className="font-display font-semibold text-xl text-[#F1F3F7]">
            Crear sala de voz
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-lg text-[#9BA1AE] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div>
            <label htmlFor="room-name-input" className="block text-sm font-medium text-[#CBD1DC] mb-2">
              Nombre de la sala
            </label>
            <input
              id="room-name-input"
              type="text"
              maxLength={36}
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ej. Noche de Ranked"
              className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-4 py-2.5 text-sm text-[#F1F3F7] placeholder:text-[#666E7F] focus:outline-none focus:border-[#5B7CFA]"
            />
            {error && <p className="mt-1.5 text-xs text-[#EF4444]">{error}</p>}
          </div>

          <div>
            <label htmlFor="room-game-input" className="block text-sm font-medium text-[#CBD1DC] mb-2">
              Juego o actividad
            </label>
            <input
              id="room-game-input"
              type="text"
              maxLength={28}
              value={game}
              onChange={(e) => setGame(e.target.value)}
              placeholder="Escribe el juego (opcional)"
              className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-4 py-2.5 text-sm text-[#F1F3F7] placeholder:text-[#666E7F] focus:outline-none focus:border-[#5B7CFA]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="room-max-users" className="text-sm font-medium text-[#CBD1DC]">
                Capacidad máxima
              </label>
              <span className="font-mono-tabular text-sm text-[#F1F3F7]">{maxUsers} jugadores</span>
            </div>
            <input
              id="room-max-users"
              type="range"
              min={2}
              max={16}
              step={1}
              value={maxUsers}
              onChange={(e) => setMaxUsers(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-[#CBD1DC] hover:text-white rounded-xl hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5B7CFA] hover:bg-[#4C6DF0] rounded-xl transition-colors cursor-pointer"
            >
              Crear y entrar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

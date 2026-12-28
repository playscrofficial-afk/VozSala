import { Globe, Lock, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

interface CreateTextChannelModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, topic: string, isPrivate: boolean) => void;
  onJoinPrivate: (code: string) => void;
}

export function CreateTextChannelModal({
  open,
  onClose,
  onCreate,
  onJoinPrivate,
}: CreateTextChannelModalProps) {
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError('Escribe un nombre de al menos 2 caracteres.');
      return;
    }
    setError(null);
    onCreate(trimmed, topic.trim(), isPrivate);
    setName('');
    setTopic('');
    setIsPrivate(true);
    onClose();
  };

  const handleJoin = (e: FormEvent) => {
    e.preventDefault();
    const clean = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 4) {
      setError('Escribe un código válido de chat privado.');
      return;
    }
    setError(null);
    onJoinPrivate(clean);
    setJoinCode('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-chat-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#151820] border border-white/[0.1] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
          <h2 id="create-chat-title" className="font-display font-semibold text-xl text-[#F1F3F7]">
            Chat con amigos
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

        {/* Mode switch */}
        <div className="mt-4 grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0F1115] border border-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setTab('create');
              setError(null);
            }}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              tab === 'create' ? 'bg-[#5B7CFA] text-white' : 'text-[#9BA1AE] hover:text-white'
            }`}
          >
            Crear chat
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('join');
              setError(null);
            }}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              tab === 'join' ? 'bg-[#5B7CFA] text-white' : 'text-[#9BA1AE] hover:text-white'
            }`}
          >
            Entrar con código
          </button>
        </div>

        {tab === 'create' ? (
          <form onSubmit={handleCreate} className="mt-5 space-y-5">
            <div>
              <label htmlFor="chat-name-input" className="block text-sm font-medium text-[#CBD1DC] mb-2">
                Nombre del chat
              </label>
              <input
                id="chat-name-input"
                type="text"
                maxLength={30}
                autoFocus
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Ej. Grupo del finde"
                className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-4 py-2.5 text-sm text-[#F1F3F7] placeholder:text-[#666E7F] focus:outline-none focus:border-[#5B7CFA]"
              />
            </div>

            <div>
              <label htmlFor="chat-topic-input" className="block text-sm font-medium text-[#CBD1DC] mb-2">
                Descripción (opcional)
              </label>
              <input
                id="chat-topic-input"
                type="text"
                maxLength={80}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Para qué es este chat..."
                className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-4 py-2.5 text-sm text-[#F1F3F7] placeholder:text-[#666E7F] focus:outline-none focus:border-[#5B7CFA]"
              />
            </div>

            <div>
              <span className="block text-sm font-medium text-[#CBD1DC] mb-2">Privacidad</span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsPrivate(true)}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    isPrivate
                      ? 'bg-[#5B7CFA]/15 border-[#5B7CFA]/50 text-white'
                      : 'bg-[#0F1115] border-white/[0.08] text-[#9BA1AE] hover:border-white/[0.18]'
                  }`}
                >
                  <Lock className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold">Privado</p>
                    <p className="text-[11px] opacity-75 mt-0.5">Con código o enlace</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPrivate(false)}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    !isPrivate
                      ? 'bg-[#5B7CFA]/15 border-[#5B7CFA]/50 text-white'
                      : 'bg-[#0F1115] border-white/[0.08] text-[#9BA1AE] hover:border-white/[0.18]'
                  }`}
                >
                  <Globe className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold">Público</p>
                    <p className="text-[11px] opacity-75 mt-0.5">Visible para todos</p>
                  </div>
                </button>
              </div>
            </div>

            {error && <p className="text-xs text-[#EF4444]">{error}</p>}

            <div className="flex items-center justify-end gap-3 pt-1">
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
                Crear chat
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleJoin} className="mt-5 space-y-5">
            <div>
              <label htmlFor="chat-join-code" className="block text-sm font-medium text-[#CBD1DC] mb-2">
                Código del chat privado
              </label>
              <input
                id="chat-join-code"
                type="text"
                maxLength={10}
                autoFocus
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                  if (error) setError(null);
                }}
                placeholder="Ej. A7K9P2"
                className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-4 py-2.5 text-base font-mono-tabular tracking-wider text-white placeholder:text-[#666E7F] focus:outline-none focus:border-[#5B7CFA]"
              />
              {error && <p className="mt-1.5 text-xs text-[#EF4444]">{error}</p>}
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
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
                Entrar al chat
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

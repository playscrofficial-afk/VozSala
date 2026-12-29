import { ArrowRight, Link2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { AVATAR_COLORS } from '../shared/protocol';

const HERO_IMAGE_PATH = '/src/assets/images/lobby_gaming_desk_1798465417504.jpg';

interface WelcomeScreenProps {
  initialName: string;
  initialColor: string;
  inviteCode: string | null;
  chatInviteCode?: string | null;
  isAuthenticated: boolean;
  authBusy?: boolean;
  authError?: string | null;
  onGoogleSignIn: () => void;
  onComplete: (name: string, color: string) => void;
}

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'V';
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function WelcomeScreen({
  initialName,
  initialColor,
  inviteCode,
  chatInviteCode,
  isAuthenticated,
  authBusy = false,
  authError = null,
  onGoogleSignIn,
  onComplete,
}: WelcomeScreenProps) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!name.trim() && initialName.trim()) {
      setName(initialName.trim().slice(0, 24));
    }
  }, [initialName]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewName = name.trim() || 'Tu nombre';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = name.trim().slice(0, 24);
    if (cleaned.length < 2) {
      setError('Elige un nombre de al menos 2 caracteres.');
      return;
    }
    setError(null);
    onComplete(cleaned, color);
  };

  return (
    <div className="relative min-h-full w-full overflow-y-auto bg-[#0C0E13] text-[#F1F3F7] flex items-center justify-center p-4 sm:p-6 lg:p-10">
      {/* Soft atmospheric studio ambient glow */}
      <div
        className="pointer-events-none fixed inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="absolute -top-40 -left-32 w-[520px] h-[520px] rounded-full opacity-25 blur-[120px]"
          style={{ background: color }}
        />
        <div className="absolute -bottom-48 -right-24 w-[520px] h-[520px] rounded-full bg-[#3B5BDB] opacity-15 blur-[130px]" />
      </div>

      <div className="relative z-10 w-full max-w-5xl rounded-3xl overflow-hidden border border-white/[0.09] bg-[#13161E]/85 backdrop-blur-xl shadow-[0_24px_80px_rgba(0,0,0,0.55)] grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left Atmospheric Visual Panel */}
        <div className="relative lg:col-span-6 min-h-[240px] lg:min-h-[540px] flex flex-col justify-between p-7 sm:p-9 overflow-hidden bg-[#10131A]">
          {!imgFailed && (
            <img
              src={HERO_IMAGE_PATH}
              alt="Auriculares y micrófono de estudio sobre escritorio oscuro"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-75"
            />
          )}
          <div
            className="absolute inset-0 bg-gradient-to-t from-[#0C0E13]/95 via-[#0C0E13]/45 to-[#0C0E13]/55"
            aria-hidden="true"
          />

          {/* Brand mark */}
          <div className="relative z-10 flex items-center gap-2.5">
            <span className="flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.1] backdrop-blur-md border border-white/[0.14]">
              <svg
                viewBox="0 0 24 24"
                className="w-5 h-5 text-white"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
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
            <span className="font-display font-bold text-xl tracking-tight text-white">
              VozSala
            </span>
          </div>

          {/* Bottom live profile preview card */}
          <div className="relative z-10 mt-10 lg:mt-0 space-y-5">
            <div>
              <h1 className="font-display font-bold text-3xl sm:text-4xl leading-[1.08] tracking-tight text-white [text-wrap:balance]">
                Tu equipo te escucha claro en cada partida
              </h1>
              <p className="mt-3 text-sm text-[#CBD1DC] leading-relaxed max-w-md">
                Sin cuentas ni descargas. Sigue hablando incluso si cambias de pestaña o abres tu
                juego en pantalla completa.
              </p>
            </div>

            <div className="inline-flex items-center gap-3.5 rounded-2xl bg-[#0F1219]/80 backdrop-blur-md border border-white/[0.1] px-4 py-3 pr-5">
              <div className="relative">
                <div
                  className="absolute -inset-1 rounded-full opacity-55 transition-colors duration-200"
                  style={{ boxShadow: `0 0 0 2px ${color}` }}
                />
                <div
                  className="relative w-11 h-11 rounded-full flex items-center justify-center font-display font-semibold text-base text-white transition-colors duration-200"
                  style={{ backgroundColor: color }}
                >
                  {getInitials(previewName)}
                </div>
              </div>
              <div className="min-w-0">
                <p className="font-display font-semibold text-sm text-white truncate max-w-[180px]">
                  {previewName}
                </p>
                <p className="text-xs text-[#9BA1AE]">Así te verá tu equipo</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Name & Color Setup Form */}
        <div className="lg:col-span-6 p-7 sm:p-10 flex flex-col justify-center">
          {inviteCode ? (
            <div className="mb-6 rounded-2xl bg-[#5B7CFA]/14 border border-[#5B7CFA]/35 px-4 py-3 flex items-center gap-3">
              <Link2 className="w-4 h-4 text-[#A5B4FC] shrink-0" />
              <p className="text-xs sm:text-sm text-[#DCE4FF]">
                Te invitaron a la sala{' '}
                <span className="font-mono-tabular font-semibold text-white">{inviteCode}</span>.
                Elige tu nombre para entrar.
              </p>
            </div>
          ) : chatInviteCode ? (
            <div className="mb-6 rounded-2xl bg-[#5B7CFA]/14 border border-[#5B7CFA]/35 px-4 py-3 flex items-center gap-3">
              <Link2 className="w-4 h-4 text-[#A5B4FC] shrink-0" />
              <p className="text-xs sm:text-sm text-[#DCE4FF]">
                Te invitaron al chat privado{' '}
                <span className="font-mono-tabular font-semibold text-white">{chatInviteCode}</span>.
                Elige tu nombre para entrar.
              </p>
            </div>
          ) : null}

          {!isAuthenticated ? (
            <div className="space-y-6">
              <div>
                <h2 className="font-display font-bold text-2xl sm:text-[28px] tracking-tight text-white">
                  Inicia sesión para entrar
                </h2>
                <p className="mt-1.5 text-sm text-[#9BA1AE]">
                  Usa tu cuenta de Google para conectar con salas de voz y chats privados al
                  instante. Luego podrás elegir tu apodo de jugador.
                </p>
              </div>

              <button
                type="button"
                disabled={authBusy}
                onClick={onGoogleSignIn}
                className="w-full inline-flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-white hover:bg-[#F3F4F6] disabled:opacity-60 text-sm font-semibold text-[#111827] shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-all duration-150 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.58-5.15 3.58-8.83z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.87-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.29V6.6H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.4l4-3.11z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4 3.11c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <span>{authBusy ? 'Abriendo Google...' : 'Continuar con Google'}</span>
              </button>

              {authError && <p className="text-xs text-[#FCA5A5]">{authError}</p>}

              <p className="text-xs text-[#7D8596] leading-relaxed">
                Tu correo nunca se muestra ni se comparte en las salas; tus amigos solo ven el apodo
                y color que elijas.
              </p>
            </div>
          ) : (
            <>
              <div>
                <h2 className="font-display font-bold text-2xl sm:text-[28px] tracking-tight text-white">
                  Elige cómo te llamas
                </h2>
                <p className="mt-1.5 text-sm text-[#9BA1AE]">
                  Puedes cambiar tu apodo y color cuando quieras desde la barra lateral.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="mt-7 space-y-6">
                <div>
                  <label
                    htmlFor="welcome-name-input"
                    className="block text-xs font-medium text-[#CBD1DC] mb-2"
                  >
                    Tu apodo en sala
                  </label>
                  <input
                    id="welcome-name-input"
                    type="text"
                    autoFocus
                    maxLength={24}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Ej. Mate, Valen, Leo..."
                    className="w-full rounded-xl bg-[#0C0E13] border border-white/[0.12] px-4 py-3.5 text-base text-white placeholder:text-[#5F6778] focus:outline-none focus:border-[#5B7CFA] focus:ring-2 focus:ring-[#5B7CFA]/25 transition-all"
                  />
                  {error && <p className="mt-2 text-xs text-[#EF4444]">{error}</p>}
                </div>

                <div>
                  <span className="block text-xs font-medium text-[#CBD1DC] mb-3">
                    Color de tu avatar
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    {AVATAR_COLORS.map((swatch) => {
                      const selected = color === swatch;
                      return (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => setColor(swatch)}
                          className={`w-10 h-10 rounded-full transition-all duration-150 cursor-pointer ${
                            selected
                              ? 'ring-2 ring-white ring-offset-2 ring-offset-[#13161E] scale-110 shadow-lg'
                              : 'opacity-75 hover:opacity-100 hover:scale-105'
                          }`}
                          style={{ backgroundColor: swatch }}
                          aria-label={`Elegir color ${swatch}`}
                          aria-pressed={selected}
                        />
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl bg-[#5B7CFA] hover:bg-[#4B6BF0] text-sm font-semibold text-white shadow-[0_8px_24px_rgba(91,124,250,0.3)] transition-all duration-150 cursor-pointer"
                >
                  <span>{inviteCode ? `Entrar a ${inviteCode}` : 'Entrar a VozSala'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <p className="mt-6 text-xs text-[#7D8596] leading-relaxed">
                Consejo: una vez dentro de una sala, puedes minimizar o cambiar de pestaña y la voz
                seguirá funcionando en segundo plano.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

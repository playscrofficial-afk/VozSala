import { Mic, Play, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AudioDeviceOption, AudioSettings } from '../lib/useVoiceChat';

interface AudioSettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AudioSettings;
  inputDevices: AudioDeviceOption[];
  outputDevices: AudioDeviceOption[];
  localLevel: number;
  localStreamRef: React.RefObject<MediaStream | null>;
  onUpdateSettings: (patch: Partial<AudioSettings>) => void;
  onRefreshDevices: () => void;
}

export function AudioSettingsModal({
  open,
  onClose,
  settings,
  inputDevices,
  outputDevices,
  localLevel,
  localStreamRef,
  onUpdateSettings,
  onRefreshDevices,
}: AudioSettingsModalProps) {
  const [testState, setTestState] = useState<'idle' | 'recording' | 'playing'>('idle');
  const [testError, setTestError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const testAudioRef = useRef<HTMLAudioElement | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const tempUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      onRefreshDevices();
    } else {
      if (recordTimerRef.current) clearTimeout(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      if (testAudioRef.current) {
        testAudioRef.current.pause();
      }
      if (tempUrlRef.current) {
        URL.revokeObjectURL(tempUrlRef.current);
        tempUrlRef.current = null;
      }
      setTestState('idle');
      setTestError(null);
    }
  }, [open, onRefreshDevices]);

  if (!open) return null;

  const stopMicTest = () => {
    if (recordTimerRef.current) clearTimeout(recordTimerRef.current);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    if (testAudioRef.current) {
      testAudioRef.current.pause();
    }
    setTestState('idle');
  };

  const runMicTest = async () => {
    setTestError(null);
    if (testState !== 'idle') {
      stopMicTest();
      return;
    }

    let stream = localStreamRef.current;
    let shouldStopTempStream = false;

    if (!stream) {
      if (!navigator.mediaDevices?.getUserMedia) {
        setTestError('Tu navegador no permite probar el micrófono.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: settings.inputDeviceId ? { ideal: settings.inputDeviceId } : undefined,
            echoCancellation: settings.echoCancellation,
            noiseSuppression: settings.noiseSuppression,
            autoGainControl: settings.autoGainControl,
          },
        });
        shouldStopTempStream = true;
      } catch {
        setTestError('No se pudo acceder al micrófono. Revisa los permisos del navegador.');
        return;
      }
    }

    if (typeof MediaRecorder === 'undefined') {
      setTestError('Tu navegador no admite la prueba grabada de micrófono.');
      if (shouldStopTempStream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      return;
    }

    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      if (shouldStopTempStream) {
        stream?.getTracks().forEach((t) => t.stop());
      }
      if (chunks.length === 0) {
        setTestState('idle');
        return;
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (tempUrlRef.current) {
        URL.revokeObjectURL(tempUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      tempUrlRef.current = url;
      const audio = new Audio(url);
      testAudioRef.current = audio;
      setTestState('playing');
      audio.onended = () => setTestState('idle');
      audio.play().catch(() => {
        setTestError('No se pudo reproducir la grabación de prueba.');
        setTestState('idle');
      });
    };

    setTestState('recording');
    recorder.start();
    recordTimerRef.current = window.setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, 3000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audio-settings-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto studio-scroll rounded-2xl bg-[#151820] border border-white/[0.1] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
          <h2 id="audio-settings-title" className="font-display font-semibold text-xl text-[#F1F3F7]">
            Ajustes de audio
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

        <div className="mt-5 space-y-6">
          {/* Input / Output device selectors */}
          <div className="space-y-4">
            <div>
              <label htmlFor="mic-select" className="block text-sm font-medium text-[#CBD1DC] mb-1.5">
                Micrófono (entrada)
              </label>
              <select
                id="mic-select"
                value={settings.inputDeviceId}
                onChange={(e) => onUpdateSettings({ inputDeviceId: e.target.value })}
                className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F1F3F7] focus:outline-none focus:border-[#5B7CFA]"
              >
                <option value="">Predeterminado del sistema</option>
                {inputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="speaker-select" className="block text-sm font-medium text-[#CBD1DC] mb-1.5">
                Auriculares o altavoces (salida)
              </label>
              <select
                id="speaker-select"
                value={settings.outputDeviceId}
                onChange={(e) => onUpdateSettings({ outputDeviceId: e.target.value })}
                className="w-full rounded-xl bg-[#0F1115] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F1F3F7] focus:outline-none focus:border-[#5B7CFA]"
              >
                <option value="">Predeterminado del sistema</option>
                {outputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Mic Test & Sensitivity */}
          <div className="pt-4 border-t border-white/[0.07] space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#F1F3F7]">Prueba de micrófono</p>
                <p className="text-xs text-[#8D94A2] mt-0.5">
                  Graba 3 segundos y escúchate para confirmar tu voz.
                </p>
              </div>
              <button
                type="button"
                onClick={runMicTest}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  testState === 'recording'
                    ? 'bg-[#EF4444] text-white'
                    : testState === 'playing'
                      ? 'bg-[#10B981] text-[#0B1210]'
                      : 'bg-white/[0.08] hover:bg-white/[0.14] text-[#F1F3F7]'
                }`}
              >
                {testState === 'recording' ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Grabando...
                  </>
                ) : testState === 'playing' ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Reproduciendo
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    Probar 3s
                  </>
                )}
              </button>
            </div>
            {testError && <p className="text-xs text-[#EF4444]">{testError}</p>}

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="vad-threshold" className="text-xs font-medium text-[#CBD1DC]">
                  Sensibilidad de detección de voz
                </label>
                <span className="font-mono-tabular text-xs text-[#8D94A2]">
                  {Math.round(settings.vadThreshold * 100)}%
                </span>
              </div>
              <div className="relative h-2 rounded-full bg-white/[0.08] overflow-hidden mb-2">
                <div
                  className="h-full transition-transform duration-75 origin-left rounded-full"
                  style={{
                    transform: `scaleX(${Math.min(1, localLevel)})`,
                    backgroundColor: localLevel >= settings.vadThreshold ? '#10B981' : '#5B7CFA',
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white/80"
                  style={{ left: `${Math.min(100, settings.vadThreshold * 100)}%` }}
                />
              </div>
              <input
                id="vad-threshold"
                type="range"
                min={1}
                max={25}
                step={1}
                value={Math.round(settings.vadThreshold * 100)}
                onChange={(e) => onUpdateSettings({ vadThreshold: Number(e.target.value) / 100 })}
                className="studio-slider w-full"
              />
            </div>
          </div>

          {/* Mode & Processing toggles */}
          <div className="pt-4 border-t border-white/[0.07] space-y-3">
            <ToggleRow
              label="Pulsar para hablar (Espacio)"
              description="Mantiene tu micrófono cerrado hasta que sostienes la barra espaciadora."
              checked={settings.pushToTalk}
              onChange={(checked) => onUpdateSettings({ pushToTalk: checked })}
            />
            <ToggleRow
              label="Cancelación de ruido"
              description="Reduce teclados, ventiladores y ruido ambiente al jugar."
              checked={settings.noiseSuppression}
              onChange={(checked) => onUpdateSettings({ noiseSuppression: checked })}
            />
            <ToggleRow
              label="Cancelación de eco"
              description="Evita que el audio de tus altavoces vuelva al micrófono."
              checked={settings.echoCancellation}
              onChange={(checked) => onUpdateSettings({ echoCancellation: checked })}
            />
            <ToggleRow
              label="Control automático de ganancia"
              description="Equilibra el volumen de tu voz automáticamente."
              checked={settings.autoGainControl}
              onChange={(checked) => onUpdateSettings({ autoGainControl: checked })}
            />
            <ToggleRow
              label="Sonidos de aviso"
              description="Reproduce un tono discreto cuando alguien entra, sale o silencia."
              checked={settings.soundCues}
              onChange={(checked) => onUpdateSettings({ soundCues: checked })}
            />
            <ToggleRow
              label="Avisos en segundo plano"
              description="Muestra una notificación discreta si alguien entra o escribe mientras estás en otra pestaña."
              checked={settings.bgNotifications}
              onChange={(checked) => {
                if (checked && typeof Notification !== 'undefined' && Notification.permission === 'default') {
                  Notification.requestPermission()
                    .then((perm) => {
                      onUpdateSettings({ bgNotifications: perm === 'granted' });
                    })
                    .catch(() => {
                      onUpdateSettings({ bgNotifications: false });
                    });
                  return;
                }
                onUpdateSettings({ bgNotifications: checked });
              }}
            />
          </div>
          <p className="text-xs text-[#8D94A2] rounded-xl bg-[#0F1115] border border-white/[0.06] px-4 py-3 leading-relaxed">
            La voz sigue activa en segundo plano aunque cambies de pestaña o abras tu juego en otra
            ventana. Verás tu estado en vivo en el título de la pestaña.
          </p>
        </div>

        <div className="mt-6 pt-4 border-t border-white/[0.07] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5B7CFA] hover:bg-[#4C6DF0] rounded-xl transition-colors cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-4 py-1.5 cursor-pointer">
      <div>
        <span className="block text-sm font-medium text-[#F1F3F7]">{label}</span>
        <span className="block text-xs text-[#8D94A2] mt-0.5">{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={(e) => {
          e.preventDefault();
          onChange(!checked);
        }}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
          checked ? 'bg-[#5B7CFA]' : 'bg-white/[0.14]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </label>
  );
}

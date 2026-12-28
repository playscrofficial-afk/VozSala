// Subtle synthesized Web Audio notification cues for gaming voice sessions

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function playTone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  durationSec: number,
  delaySec: number,
  gainPeak = 0.08,
) {
  const now = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freqStart, now);
  osc.frequency.exponentialRampToValueAtTime(freqEnd, now + durationSec);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export type AudioCueType = 'join' | 'leave' | 'mute' | 'unmute' | 'deafen' | 'undeafen' | 'message';

export function playAudioCue(type: AudioCueType, enabled: boolean) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  switch (type) {
    case 'join':
      playTone(ctx, 440, 587, 0.11, 0, 0.065);
      playTone(ctx, 587, 784, 0.14, 0.09, 0.06);
      break;
    case 'leave':
      playTone(ctx, 520, 392, 0.11, 0, 0.06);
      playTone(ctx, 392, 293, 0.14, 0.08, 0.05);
      break;
    case 'mute':
      playTone(ctx, 460, 310, 0.09, 0, 0.05);
      break;
    case 'unmute':
      playTone(ctx, 360, 540, 0.09, 0, 0.05);
      break;
    case 'deafen':
      playTone(ctx, 380, 220, 0.12, 0, 0.06);
      break;
    case 'undeafen':
      playTone(ctx, 300, 480, 0.12, 0, 0.06);
      break;
    case 'message':
      playTone(ctx, 680, 680, 0.06, 0, 0.03);
      break;
  }
}

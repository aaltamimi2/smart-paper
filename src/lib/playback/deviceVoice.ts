let cancelledAt = -Infinity;

/** Stops the device voice, which reading and calls share. Use this instead of `speechSynthesis.cancel`. */
export function cancelVoice(): void {
  if (!('speechSynthesis' in window)) return;
  const { speaking, pending } = window.speechSynthesis;
  if (speaking || pending) cancelledAt = performance.now();
  window.speechSynthesis.cancel();
}

export const msSinceCancel = (): number => performance.now() - cancelledAt;

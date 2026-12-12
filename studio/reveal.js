import { REVEAL_INTRO_LENGTH, REVEAL_LENGTH, revealEntryStart } from '../src/reveal.js';

// Captions use the very same intro and portrait cue sheet as the original renderer.
export function revealSections(size, frames) {
  if (!size) return [{ phase: 'intro', start: 0, end: frames }];
  const duration = REVEAL_INTRO_LENGTH + size * REVEAL_LENGTH;
  const boundary = i => Math.min(frames, Math.ceil((revealEntryStart(i) * frames) / duration - 1e-8));
  return [
    { phase: 'intro', start: 0, end: boundary(0) },
    ...Array.from({ length: size }, (_, index) => ({
      phase: 'portrait',
      index,
      start: boundary(index),
      end: boundary(index + 1),
    })),
  ];
}

export function revealAt(size, frames, frame) {
  const sections = revealSections(size, frames);
  const section = sections.find(s => s.end > frame) || sections.at(-1);
  return {
    phase: section.phase,
    index: section.index,
    progress: (frame - section.start) / Math.max(1, section.end - section.start),
  };
}

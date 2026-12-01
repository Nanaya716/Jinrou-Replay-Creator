export function remapCuePositions(before, after, cues) {
  const oldChars = Array.from(before), newChars = Array.from(after);
  let prefix = 0, suffix = 0;
  while (prefix < oldChars.length && prefix < newChars.length && oldChars[prefix] === newChars[prefix]) prefix++;
  while (suffix < oldChars.length - prefix && suffix < newChars.length - prefix && oldChars.at(-1 - suffix) === newChars.at(-1 - suffix)) suffix++;
  const oldEnd = oldChars.length - suffix, newEnd = newChars.length - suffix;
  return cues.map(cue => {
    let at = cue.at;
    if (at >= oldEnd) at += newEnd - oldEnd;
    else if (at >= prefix) at = Math.min(newEnd, at);
    return { ...cue, at };
  });
}

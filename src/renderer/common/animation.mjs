// Which scene parts need continuous frames. Only explicit animations do: figure parts carry no
// `animate` at all, and a settled static scene must stop asking for frames.

const ANIMATED = Object.freeze(['spin', 'pulse']);

/** True when this part moves by itself (so the render loop must keep running). */
export function isAnimated(part) {
  return ANIMATED.includes(part?.userData?.animate);
}

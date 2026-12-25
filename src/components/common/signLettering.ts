/** Hangul syllables used by the catalog's place names that Do Hyeon does not draw. */
const MISSING_SYLLABLES = '찟댠귬꽌솁븡몐';
const DRAWN = /^[ -~\u00a0\u2010-\u2027\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]*$/;

/**
 * Class for text set in the sign face. A browser swaps fonts letter by letter,
 * which leaves one name in two typefaces, so a name the face cannot draw in
 * full is set entirely in the interface font.
 */
export function signLetteringClass(text: string): string | undefined {
  const name = text.normalize('NFC');
  const drawn = DRAWN.test(name) && ![...name].some((letter) => MISSING_SYLLABLES.includes(letter));
  return drawn ? undefined : 'is-plain-lettering';
}

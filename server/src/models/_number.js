/*
 * Reads a number from a request value.
 *
 * Number() turns "", "   ", null, false and [] into 0 and true into 1, so a
 * blank form field would silently be stored as zero. Only real numbers and
 * non-blank numeric text are accepted here; everything else gives NaN, which
 * the callers reject.
 */
export function toNumber(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return NaN;
}

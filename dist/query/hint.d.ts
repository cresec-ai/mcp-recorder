/**
 * What `query` says when it finds nothing.
 *
 * Almost every match is EXACT: an argument or result value is stored only as
 * the sha256 of the whole string, so only the whole string finds it — a host
 * does not find the URL it is part of — and names match whole. A zero is
 * therefore often "you asked for part of it", and without a word from the
 * tool it reads exactly like "this never happened", which for a blast-radius
 * lookup is the wrong conclusion to hand someone.
 */
/** Lines to print after a query that matched no event. */
export declare function zeroMatchHint(needle: string): string[];

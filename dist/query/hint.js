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
import { parseToolName } from '../hook/names.js';
/** Lines to print after a query that matched no event. */
export function zeroMatchHint(needle) {
    const lines = [
        'no event matched. query compares EXACT values:',
        '  - arguments and results are kept only as the sha256 of each whole value, so',
        '    a fragment never matches: ask for the full URL, path, email or token',
        '  - tool, method and server names match whole (case does not matter)',
        '  - only strings that were stored in clear match on a substring',
    ];
    const parsed = parseToolName(needle);
    if (parsed.isMcp) {
        lines.push(`  - '${needle}' is Claude Code's name for the tool; the recorded tool name is`, `    '${parsed.tool}' on server '${parsed.server}': try  mcp-recorder query ${parsed.tool}`);
    }
    lines.push('  mcp-recorder sessions --tools  lists every tool name that was recorded');
    return lines;
}
//# sourceMappingURL=hint.js.map
/** git-agent's proposal branches (git-agent/…): the list Spock shows and how it describes each. */

/** The URL listing every repo's git-agent branches. */
export const BRANCHES_PATH = '/api/repo/branches';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** How long ago an ISO date was: "under a minute", "5 minutes", "3 hours", "12 days". */
export function age(date, now = Date.now()) {
  const ms = now - Date.parse(date);
  if (!Number.isFinite(ms)) return '';
  const minutes = Math.floor(Math.max(0, ms) / MINUTE);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  return plural(Math.floor(hours / 24), 'day');
}

/** Where a branch stands against the branch it was made from. */
export function branchStatus(b) {
  if (!b.source) return 'source unknown';
  if (!b.sourceExists) return `${b.source} no longer exists`;
  if (b.merged) return `merged into ${b.source}`;
  return `${plural(b.ahead, 'commit')} ahead of ${b.source}`;
}

/** Whether a branch's last commit is at least {@code days} old (0: any age). */
export function olderThan(b, days, now = Date.now()) {
  return days === 0 || now - Date.parse(b.date) >= days * DAY;
}

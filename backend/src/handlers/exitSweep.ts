import { removeExpiredDrafts } from '../lib/drafts.ts';
import { applyDueExits } from '../lib/exits.ts';

/**
 * Daily scheduled-exit job (lib/exits.ts). EventBridge runs it every 24 hours just after
 * midnight IST; locally the dev server runs it at start and every 24 hours, and on
 * POST /local/exit-sweep.
 */
export const handler = async (event: { source?: string; today?: string }) => {
  const run = await applyDueExits(event.today, event.source === 'aws.events' ? 'schedule' : 'manual');
  // the same nightly run clears drafts (lib/drafts.ts, 10 Dec 2026): unfinished registrations and
  // drafts not sent to HO within 48 hours of their last change
  const drafts = await removeExpiredDrafts();
  // a Lambda error makes EventBridge retry; items that failed stay queued for tomorrow either way
  return { ...run, drafts };
};

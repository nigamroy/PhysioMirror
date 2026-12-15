/**
 * First-launch onboarding flag (AsyncStorage, non-secret).
 *
 * The home screen checks this once per app session and pushes the
 * /onboarding pager when the flag is unset; finishing or skipping the
 * pager writes it so onboarding never re-appears unprompted.
 */
import { getPref, setPref } from './storage';

export const PREF_ONBOARDING_SEEN = 'rc.pref.onboardingSeen';

/** True once the patient has finished or skipped the onboarding pager. */
export async function hasSeenOnboarding(): Promise<boolean> {
  return (await getPref(PREF_ONBOARDING_SEEN)) === 'yes';
}

/** Mark onboarding as seen — called on 'Skip' and on 'Get started'. */
export async function markOnboardingSeen(): Promise<void> {
  await setPref(PREF_ONBOARDING_SEEN, 'yes');
}

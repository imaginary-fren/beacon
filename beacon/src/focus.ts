/**
 * Kid Display (focus mode) resolution.
 *
 * A display is locked to one family member either by URL param
 * (?display=<memberId>, wins — survives kiosk-browser reboots) or by a
 * device-local localStorage key.
 *
 * Deliberately NOT part of BeaconSettings: settings sync across devices
 * via beacon-store, and the display assignment must stay per-device.
 */

const FOCUS_STORAGE_KEY = 'beacon_display_member';
const FOCUS_URL_PARAM = 'display';
const ADVENTURE_STORAGE_KEY = 'beacon_display_adventure';
const ADVENTURE_ANIMATIONS_STORAGE_KEY = 'beacon_display_adventure_animations';
const ADVENTURE_URL_PARAM = 'adventure';
const ADVENTURE_ANIMATIONS_URL_PARAM = 'adventureAnimations';

export interface FocusDisplayOptions {
  adventure: boolean;
  completionAnimations: boolean;
}

export interface FocusDisplay extends FocusDisplayOptions {
  memberId: string;
}

export function getFocusDisplay(): FocusDisplay | null {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get(FOCUS_URL_PARAM);
  if (fromUrl) {
    return {
      memberId: fromUrl,
      adventure: params.get(ADVENTURE_URL_PARAM) === '1',
      completionAnimations: params.get(ADVENTURE_ANIMATIONS_URL_PARAM) !== '0',
    };
  }
  try {
    const memberId = localStorage.getItem(FOCUS_STORAGE_KEY);
    if (!memberId) return null;
    return {
      memberId,
      adventure: localStorage.getItem(ADVENTURE_STORAGE_KEY) === '1',
      completionAnimations: localStorage.getItem(ADVENTURE_ANIMATIONS_STORAGE_KEY) !== '0',
    };
  } catch {
    return null;
  }
}

export function setDeviceFocusDisplay(display: FocusDisplay | null): void {
  try {
    if (display) {
      localStorage.setItem(FOCUS_STORAGE_KEY, display.memberId);
      localStorage.setItem(ADVENTURE_STORAGE_KEY, display.adventure ? '1' : '0');
      localStorage.setItem(ADVENTURE_ANIMATIONS_STORAGE_KEY, display.completionAnimations ? '1' : '0');
    } else {
      localStorage.removeItem(FOCUS_STORAGE_KEY);
      localStorage.removeItem(ADVENTURE_STORAGE_KEY);
      localStorage.removeItem(ADVENTURE_ANIMATIONS_STORAGE_KEY);
    }
  } catch {
    /* localStorage unavailable */
  }
}

export function clearFocusMode(): void {
  setDeviceFocusDisplay(null);
  const url = new URL(window.location.href);
  const focusParams = [FOCUS_URL_PARAM, ADVENTURE_URL_PARAM, ADVENTURE_ANIMATIONS_URL_PARAM];
  if (focusParams.some((param) => url.searchParams.has(param))) {
    focusParams.forEach((param) => url.searchParams.delete(param));
    window.history.replaceState({}, '', url);
  }
}

export function buildFocusUrl({ memberId, adventure, completionAnimations }: FocusDisplay): string {
  const url = new URL(window.location.href);
  url.searchParams.set(FOCUS_URL_PARAM, memberId);
  if (adventure) {
    url.searchParams.set(ADVENTURE_URL_PARAM, '1');
  } else {
    url.searchParams.delete(ADVENTURE_URL_PARAM);
  }
  if (adventure && !completionAnimations) {
    url.searchParams.set(ADVENTURE_ANIMATIONS_URL_PARAM, '0');
  } else {
    url.searchParams.delete(ADVENTURE_ANIMATIONS_URL_PARAM);
  }
  return url.toString();
}

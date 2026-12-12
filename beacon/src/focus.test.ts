import { afterEach, describe, expect, it } from 'vitest';
import { buildFocusUrl, clearFocusMode, getFocusDisplay, setDeviceFocusDisplay } from './focus';

describe('Kid Display preferences', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('opens existing device assignments in the standard style', () => {
    localStorage.setItem('beacon_display_member', 'sam');
    expect(getFocusDisplay()).toEqual({ memberId: 'sam', adventure: false, completionAnimations: true });
  });

  it('stores Adventure and animation preferences on this device', () => {
    const display = { memberId: 'sam', adventure: true, completionAnimations: false };
    setDeviceFocusDisplay(display);
    expect(getFocusDisplay()).toEqual(display);
  });

  it('uses the complete URL assignment ahead of device preferences', () => {
    setDeviceFocusDisplay({ memberId: 'sam', adventure: true, completionAnimations: false });
    window.history.replaceState({}, '', '/?display=riley');
    expect(getFocusDisplay()).toEqual({ memberId: 'riley', adventure: false, completionAnimations: true });
    window.history.replaceState({}, '', '/?display=riley&adventure=1');
    expect(getFocusDisplay()).toEqual({ memberId: 'riley', adventure: true, completionAnimations: true });
  });

  it('preserves unrelated parameters and clears both the kiosk URL and device assignment on exit', () => {
    const adventure = { memberId: 'sam & riley', adventure: true, completionAnimations: false };
    setDeviceFocusDisplay(adventure);
    window.history.replaceState({}, '', '/?theme=nord');
    const url = new URL(buildFocusUrl(adventure));
    expect(url.searchParams.get('display')).toBe(adventure.memberId);
    expect(url.searchParams.get('adventure')).toBe('1');
    expect(url.searchParams.get('adventureAnimations')).toBe('0');
    expect(url.searchParams.get('theme')).toBe('nord');

    window.history.replaceState({}, '', url);
    expect(getFocusDisplay()).toEqual(adventure);
    const classicUrl = new URL(buildFocusUrl({ ...adventure, adventure: false }));
    expect(classicUrl.searchParams.has('adventure')).toBe(false);
    expect(classicUrl.searchParams.has('adventureAnimations')).toBe(false);

    clearFocusMode();
    expect(getFocusDisplay()).toBeNull();
    expect(window.location.search).toBe('?theme=nord');
  });
});

import { useRef, useState, type FormEvent } from 'react';
import type { FamilyMember } from '../../types/family';
import { useRewardSession } from './RewardSession';

export function ProfileUnlock({ members, memberId, role, fixedProfile = false, onClose, onUnlocked }: {
  members: FamilyMember[];
  memberId?: string;
  role?: 'parent' | 'child';
  fixedProfile?: boolean;
  onClose?: () => void;
  onUnlocked?: () => void;
}) {
  const { unlock } = useRewardSession();
  const profiles = members.filter((member) => !role || member.role === role);
  const [selected, setSelected] = useState(memberId || profiles[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const profile = profiles.find((entry) => entry.id === selected);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!profile?.hasPin || !input.current || busy) return;
    setBusy(true);
    setError('');
    const pin = input.current.value;
    input.current.value = '';
    try {
      await unlock(selected, pin);
      onUnlocked?.();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not unlock that profile.');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="reward-unlock" aria-busy={busy} onSubmit={(event) => void submit(event)}>
      <h2>{role === 'parent' ? 'Unlock Parent Mode' : 'Choose your profile'}</h2>
      {fixedProfile ? <div>{profile?.name}</div> : (
        <label>Family member<select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Choose a profile</option>
          {profiles.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>
      )}
      {profile && !profile.hasPin && <p>Set a unique PIN for this profile in Family settings first.</p>}
      <label>Profile PIN<input ref={input} type="password" name="pin" inputMode="numeric" minLength={4} maxLength={6} autoComplete="off" pattern="[0-9]{4,6}" autoFocus={fixedProfile && profile?.hasPin} required /></label>
      {error && <p role="alert" className="reward-error">{error}</p>}
      <div className="reward-dialog-actions">
        {onClose && <button type="button" onClick={onClose} disabled={busy}>Back</button>}
        <button type="submit" disabled={!profile?.hasPin || busy}>Unlock</button>
      </div>
    </form>
  );
}

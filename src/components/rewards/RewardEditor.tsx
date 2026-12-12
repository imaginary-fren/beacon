import { useState, type FormEvent } from 'react';
import type { Reward, RewardShopAdminData } from '../../types/rewards';

function localDateField(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function RewardEditor({ reward, duplicate = false, data, currencySymbol, onSave, onClose }: {
  reward?: Reward;
  duplicate?: boolean;
  data: RewardShopAdminData;
  currencySymbol: string;
  onSave: (input: object) => Promise<boolean>;
  onClose: () => void;
}) {
  const [image, setImage] = useState(reward?.image || '');
  const [busy, setBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const categories = data.categories.includes(reward?.category ?? '') || !reward ? data.categories : [...data.categories, reward.category];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const fields = new FormData(event.currentTarget);
    const number = (name: string) => fields.get(name) ? Number(fields.get(name)) : undefined;
    const time = (name: string) => fields.get(name) ? new Date(String(fields.get(name))).toISOString() : undefined;
    try {
      const ok = await onSave({
        id: duplicate ? undefined : reward?.id, name: fields.get('name'), description: fields.get('description'),
        category: fields.get('category'), icon: fields.get('icon'), image: image || undefined,
        cost: number('cost'), stock: number('stock'), childLimit: number('childLimit'), globalLimit: number('globalLimit'),
        cooldownDays: number('cooldownDays'), startsAt: time('start'), endsAt: time('end'),
        featured: fields.has('featured'), requiresApproval: fields.has('approval'), archived: fields.has('archived'),
        eligibleIds: fields.getAll('eligible'),
      });
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  }

  function pickImage(file?: File) {
    if (!file) return;
    if (file.size > 350_000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setImageError('Choose a PNG, JPEG or WebP image under 350 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { setImage(String(reader.result)); setImageError(''); };
    reader.onerror = () => setImageError('Could not load that image.');
    reader.readAsDataURL(file);
  }

  return (
    <form className="reward-admin-fields" onSubmit={(event) => void submit(event)}>
      <h3>{duplicate ? 'Duplicate reward' : reward ? 'Edit reward' : 'New reward'}</h3>
      <div className="reward-admin-grid">
        <label>Name<input name="name" defaultValue={duplicate ? `${reward?.name} copy` : reward?.name} maxLength={100} required /></label>
        <label>Category<select name="category" defaultValue={reward?.category}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
        <label>Price ({currencySymbol})<input name="cost" type="number" min="0.01" max="1000000" step="0.01" defaultValue={reward?.cost ?? 10} required /></label>
        <label>Emoji<input name="icon" defaultValue={reward?.icon || '🎁'} maxLength={20} /></label>
        <label>Description<textarea name="description" defaultValue={reward?.description} maxLength={480} /></label>
        <label>Illustration<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => pickImage(event.target.files?.[0])} /></label>
        {image && <button type="button" onClick={() => setImage('')}>Remove image</button>}
        {imageError && <p role="alert">{imageError}</p>}
        <label>Available from<input name="start" type="datetime-local" defaultValue={localDateField(reward?.startsAt)} /></label>
        <label>Available until<input name="end" type="datetime-local" defaultValue={localDateField(reward?.endsAt)} /></label>
        <label>Stock<input name="stock" type="number" placeholder="Unlimited" min="1" max="100000" defaultValue={reward?.stock} /></label>
        <label>Global limit<input name="globalLimit" type="number" placeholder="Unlimited" min="1" max="100000" defaultValue={reward?.globalLimit} /></label>
        <label>Limit per child<input name="childLimit" type="number" placeholder="Unlimited" min="1" max="100000" defaultValue={reward?.childLimit} /></label>
        <label>Cooldown in days<input name="cooldownDays" type="number" placeholder="None" min="1" max="365" defaultValue={reward?.cooldownDays} /></label>
      </div>
      <fieldset><legend>Eligible children</legend>
        <p>Leave every profile unchecked to include all children.</p>
        {data.children.map(({ id, name }) => <label key={id}><input type="checkbox" name="eligible" value={id} defaultChecked={reward?.eligibleIds.includes(id)} /> {name}</label>)}
      </fieldset>
      <div className="reward-admin-actions">
        <label><input name="featured" type="checkbox" defaultChecked={reward?.featured} /> Featured</label>
        <label><input name="approval" type="checkbox" defaultChecked={reward?.requiresApproval ?? true} /> Parent approval required</label>
        {reward && !duplicate && <label><input name="archived" type="checkbox" defaultChecked={reward.archived} /> Archived</label>}
      </div>
      <div className="reward-admin-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" disabled={busy}>Save reward</button></div>
    </form>
  );
}

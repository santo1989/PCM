// Private settings, each in its own document so the general settings object (db.js settings()) never carries them:
//   users/{uid}/settings/secrets   { geminiKey: string }       the owner's own AI key; readable by the owner only (firestore.rules). Never log it.
//   users/{uid}/settings/profiles  { freelance: {name,address,phone,email,payment,footer}, augusta: {...} }   printed letterheads (VentureBilling::profile)
import { ref, batch, getDoc } from './store.js';
import { VENTURES } from '../engine/ventures.js';

const DEFAULT = { name: null, address: '', phone: '', email: '', payment: '', footer: 'Thanking you' };
let secrets = null, profiles = null;

export async function geminiKey() {
    secrets ??= (await getDoc(ref('settings', 'secrets'))).data() || {};
    return secrets.geminiKey || null;
}
export async function saveGeminiKey(key) {
    const k = String(key ?? '').trim();
    if (k.length > 200 || /\s/.test(k)) throw new Error('That does not look like an API key.');
    const b = batch(); b.set(ref('settings', 'secrets'), { geminiKey: k }); await b.commit();
    secrets = { geminiKey: k };
}

/** Letterhead of a venture, with defaults. */
export async function ventureProfile(key) {
    profiles ??= (await getDoc(ref('settings', 'profiles'))).data() || {};
    return { ...DEFAULT, name: VENTURES[key]?.label ?? key, ...(profiles[key] || {}) };
}
export async function saveVentureProfile(key, p) {
    if (!(key in VENTURES)) throw new Error('Unknown venture.');
    const clean = Object.fromEntries(['name', 'address', 'phone', 'email', 'payment', 'footer'].map((f) => [f, String(p[f] ?? '').slice(0, f === 'payment' ? 2000 : 500)]));
    if (!clean.name.trim()) throw new Error('Enter the name.');
    const b = batch(); b.set(ref('settings', 'profiles'), { [key]: clean }, { merge: true }); await b.commit();
    profiles = { ...(profiles || {}), [key]: clean };
}

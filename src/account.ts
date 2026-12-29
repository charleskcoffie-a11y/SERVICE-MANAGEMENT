import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, writeBatch, collection, getDoc, type Timestamp } from 'firebase/firestore';
import { auth, db } from './firebase';

// The database enforces this too; change it in firestore.rules at the same time.
export const TRIAL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Org {
  id: string;
  name: string;
  ownerUid: string;
  ownerEmail: string;
  createdAt: Timestamp;
  licenseKey: string | null;
}

export type Plan = 'monthly' | 'yearly';

export interface License {
  key: string;
  plan: Plan;
  note: string;
  createdAt: Timestamp;
  paidUntil: Timestamp;
  orgId: string | null;
  active: boolean;
}

export interface Access {
  allowed: boolean;
  kind: 'license' | 'trial';
  endsAt: Date;
  daysLeft: number;
}

export function getAccess(org: Org, license: License | null, now: number): Access {
  const describe = (kind: Access['kind'], endsAt: Date, allowed: boolean): Access => ({
    kind,
    endsAt,
    allowed,
    daysLeft: Math.max(0, Math.ceil((endsAt.getTime() - now) / DAY_MS)),
  });

  const trialEnd = new Date(org.createdAt.toMillis() + TRIAL_DAYS * DAY_MS);
  if (license) {
    const paidUntil = license.paidUntil.toDate();
    if (license.active && now < paidUntil.getTime()) return describe('license', paidUntil, true);
    if (now >= trialEnd.getTime()) return describe('license', paidUntil, false);
  }
  const trial = describe('trial', trialEnd, now < trialEnd.getTime());
  // This device's clock can be a little behind the server's.
  return { ...trial, daysLeft: Math.min(trial.daysLeft, TRIAL_DAYS) };
}

// Without this, a listener is not told when the server confirms a change made on this device.
const CONFIRMED = { includeMetadataChanges: true };

export interface Account {
  loading: boolean;
  error: boolean;
  user: User | null;
  isPlatformAdmin: boolean;
  org: Org | null;
  license: License | null;
}

const SIGNED_OUT: Account = { loading: false, error: false, user: null, isPlatformAdmin: false, org: null, license: null };

export function useAccount(): Account {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  // undefined means still loading; null means there is none.
  const [isPlatformAdmin, setIsPlatformAdmin] = useState<boolean | undefined>(undefined);
  const [orgId, setOrgId] = useState<string | null | undefined>(undefined);
  const [org, setOrg] = useState<Org | null | undefined>(undefined);
  const [license, setLicense] = useState<License | null | undefined>(undefined);
  const [error, setError] = useState(false);

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  useEffect(() => {
    setIsPlatformAdmin(undefined);
    setOrgId(undefined);
    setError(false);
    if (!user) return;

    const fail = (reason: unknown) => {
      console.error('Could not load the account:', reason);
      setError(true);
    };
    const stopAdmin = onSnapshot(doc(db, 'platform_admins', user.uid), (snap) => setIsPlatformAdmin(snap.exists()), fail);
    const stopUser = onSnapshot(doc(db, 'users', user.uid), CONFIRMED, (snap) => {
      // Wait for the server to accept a new organization before opening it.
      if (snap.metadata.hasPendingWrites) return;
      setOrgId(snap.exists() ? (snap.data().orgId as string) : null);
    }, fail);
    return () => { stopAdmin(); stopUser(); };
  }, [user]);

  useEffect(() => {
    setOrg(orgId === null ? null : undefined);
    if (!orgId) return;
    return onSnapshot(doc(db, 'orgs', orgId), CONFIRMED, (snap) => {
      if (snap.exists() && !snap.metadata.hasPendingWrites) setOrg({ id: snap.id, ...snap.data() } as Org);
    }, (reason) => { console.error('Could not load the organization:', reason); setError(true); });
  }, [orgId]);

  const licenseKey = org === null ? null : org?.licenseKey;
  useEffect(() => {
    setLicense(licenseKey === null ? null : undefined);
    if (!licenseKey) return;
    return onSnapshot(doc(db, 'licenses', licenseKey), (snap) => {
      setLicense(snap.exists() ? ({ key: snap.id, ...snap.data() } as License) : null);
    }, (reason) => { console.error('Could not load the license:', reason); setError(true); });
  }, [licenseKey]);

  if (user === null) return SIGNED_OUT;
  const loading = user === undefined || isPlatformAdmin === undefined || org === undefined || license === undefined;
  return { loading, error, user: user ?? null, isPlatformAdmin: Boolean(isPlatformAdmin), org: org ?? null, license: license ?? null };
}

export async function createOrg(user: User, name: string) {
  const orgRef = doc(collection(db, 'orgs'));
  const batch = writeBatch(db);
  batch.set(orgRef, {
    name: name.trim(),
    ownerUid: user.uid,
    ownerEmail: user.email,
    createdAt: serverTimestamp(),
    licenseKey: null,
  });
  batch.set(doc(db, 'users', user.uid), { orgId: orgRef.id });
  await batch.commit();
}

export async function activateLicense(org: Org, input: string): Promise<string | null> {
  const key = input.trim().toUpperCase();
  if (!/^BSA(-[A-Z2-9]{5}){4}$/.test(key)) return 'That does not look like a license key. It should start with BSA-.';
  const ref = doc(db, 'licenses', key);
  const snap = await getDoc(ref);
  if (!snap.exists()) return 'We could not find that license key. Please check it and try again.';

  const license = snap.data() as License;
  if (license.orgId === org.id) return 'You are already using that license key.';
  if (license.orgId) return 'That license key is already used by another organization.';
  if (!license.active || license.paidUntil.toMillis() <= Date.now()) return 'That license key has ended. Please ask for a new one.';

  const batch = writeBatch(db);
  batch.update(ref, { orgId: org.id });
  batch.update(doc(db, 'orgs', org.id), { licenseKey: key });
  await batch.commit();
  return null;
}

// Leaves out letters and numbers that are easy to mix up, such as O and 0.
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(length: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => CODE_LETTERS[byte % 32]).join('');
}

export function newLicenseKey(): string {
  return ['BSA', ...Array.from({ length: 4 }, () => randomCode(5))].join('-');
}

export function addPeriod(from: Date, plan: Plan): Date {
  const next = new Date(from);
  const day = next.getDate();
  next.setMonth(next.getMonth() + (plan === 'yearly' ? 12 : 1));
  // January 31 plus a month is the last day of February, not March 3.
  if (next.getDate() !== day) next.setDate(0);
  return next;
}

export const formatDate = (date: Date) =>
  date.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });

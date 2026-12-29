// Run with: npx firebase-tools emulators:exec --only firestore "npm run test:rules"
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';

const DAY = 24 * 60 * 60 * 1000;
const KEY = 'BSA-AAAAA-BBBBB-CCCCC-DDDDD';
const at = (days) => Timestamp.fromMillis(Date.now() + days * DAY);
let env;
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();
const tv = () => env.unauthenticatedContext().firestore();
const seed = (write) => env.withSecurityRulesDisabled((context) => write(context.firestore()));

const seedOrg = (id, uid, ageDays, licenseKey = null) => seed(async (db) => {
  await setDoc(doc(db, 'orgs', id), { name: id, ownerUid: uid, ownerEmail: `${uid}@example.com`, createdAt: at(-ageDays), licenseKey });
  await setDoc(doc(db, 'users', uid), { orgId: id });
  await setDoc(doc(db, 'orgs', id, 'service_items', 'item'), { title: 'SERMON', duration: 30, order: 1 });
});
const seedLicense = (days, orgId = null, active = true) => seed((db) =>
  setDoc(doc(db, 'licenses', KEY), { plan: 'monthly', note: '', createdAt: at(0), paidUntil: at(days), orgId, active }));

function signUp(db, uid, orgId, changes = {}) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'orgs', orgId), { name: 'Grace', ownerUid: uid, ownerEmail: `${uid}@example.com`, createdAt: serverTimestamp(), licenseKey: null, ...changes });
  batch.set(doc(db, 'users', uid), { orgId });
  return batch.commit();
}
function activate(db, orgId, key = KEY) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'licenses', key), { orgId });
  batch.update(doc(db, 'orgs', orgId), { licenseKey: key });
  return batch.commit();
}
const item = (db, orgId) => doc(db, 'orgs', orgId, 'service_items', 'item');

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-rules', firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') } });
});
beforeEach(() => env.clearFirestore());
after(() => env.cleanup());

test('a new login can start one trial, and only one', async () => {
  await assertSucceeds(signUp(as('ann'), 'ann', 'org1'));
  await assertFails(signUp(as('ann'), 'ann', 'org2'));
});

test('a sign-up cannot be back-dated, future-dated, pre-licensed or made for someone else', async () => {
  await assertFails(signUp(as('ann'), 'ann', 'org1', { createdAt: at(300) }));
  await assertFails(signUp(as('ann'), 'ann', 'org1', { licenseKey: KEY }));
  await assertFails(signUp(as('ann'), 'ann', 'org1', { ownerUid: 'bob' }));
  await assertFails(signUp(as('ann'), 'ann', 'org1', { ownerEmail: 'bob@example.com' }));
  await assertFails(signUp(tv(), 'ann', 'org1'));
});

test('one organization cannot see or change another', async () => {
  await seedOrg('org1', 'ann', 1);
  await seedOrg('org2', 'bob', 1);
  await assertSucceeds(updateDoc(item(as('ann'), 'org1'), { title: 'A' }));
  await assertFails(updateDoc(item(as('bob'), 'org1'), { title: 'B' }));
  await assertFails(getDoc(doc(as('bob'), 'orgs', 'org1')));
  await assertFails(getDocs(collection(as('bob'), 'orgs')));
  await assertFails(getDocs(collection(as('bob'), 'orgs', 'org1', 'service_logs')));
});

test('the trial stops after 30 days, but the operator can still read their data', async () => {
  await seedOrg('fresh', 'ann', 29.9);
  await seedOrg('old', 'bob', 30.1);
  await assertSucceeds(updateDoc(item(as('ann'), 'fresh'), { title: 'A' }));
  await assertFails(updateDoc(item(as('bob'), 'old'), { title: 'B' }));
  await assertSucceeds(getDoc(item(as('bob'), 'old')));
  await assertSucceeds(getDoc(item(tv(), 'fresh')));
  await assertFails(getDoc(item(tv(), 'old')));
});

test('an organization cannot extend its own trial', async () => {
  await seedOrg('org1', 'ann', 31);
  await assertFails(updateDoc(doc(as('ann'), 'orgs', 'org1'), { createdAt: serverTimestamp() }));
});

test('the monitor can look but not touch, and cannot see history', async () => {
  await seedOrg('org1', 'ann', 1);
  await assertSucceeds(getDocs(collection(tv(), 'orgs', 'org1', 'service_items')));
  await assertFails(updateDoc(item(tv(), 'org1'), { title: 'X' }));
  await assertFails(getDocs(collection(tv(), 'orgs', 'org1', 'service_logs')));
  await assertFails(getDoc(doc(tv(), 'orgs', 'org1')));
});

test('a license key reopens an ended trial', async () => {
  await seedOrg('org1', 'ann', 40);
  await seedLicense(20);
  await assertSucceeds(activate(as('ann'), 'org1'));
  await assertSucceeds(updateDoc(item(as('ann'), 'org1'), { title: 'A' }));
  await assertSucceeds(getDoc(item(tv(), 'org1')));
});

test('a license key works for one organization only', async () => {
  await seedOrg('org1', 'ann', 40, KEY);
  await seedLicense(20, 'org1');
  await seedOrg('org2', 'bob', 40);
  await assertFails(activate(as('bob'), 'org2'));
  await assertFails(updateDoc(doc(as('bob'), 'orgs', 'org2'), { licenseKey: KEY }));
});

test('ended and turned-off licenses stop working', async () => {
  await seedOrg('org1', 'ann', 40, KEY);
  await seedLicense(-1, 'org1');
  await assertFails(updateDoc(item(as('ann'), 'org1'), { title: 'A' }));
  await seedLicense(20, 'org1', false);
  await assertFails(updateDoc(item(as('ann'), 'org1'), { title: 'A' }));
});

test('customers cannot make, list, renew or invent license keys', async () => {
  await seedOrg('org1', 'ann', 40, KEY);
  await seedLicense(-1, 'org1');
  await assertFails(setDoc(doc(as('ann'), 'licenses', 'BSA-X'), { plan: 'yearly', orgId: null, active: true, paidUntil: at(999) }));
  await assertFails(getDocs(collection(as('ann'), 'licenses')));
  await assertFails(updateDoc(doc(as('ann'), 'licenses', KEY), { paidUntil: at(999) }));
  await assertFails(updateDoc(doc(as('ann'), 'orgs', 'org1'), { licenseKey: 'BSA-X' }));
  await assertFails(setDoc(doc(as('ann'), 'platform_admins', 'ann'), {}));
});

test('the owner can manage keys and see organizations, but not change programs', async () => {
  await seed((db) => setDoc(doc(db, 'platform_admins', 'boss'), {}));
  await seedOrg('org1', 'ann', 1);
  const boss = as('boss');
  await assertSucceeds(setDoc(doc(boss, 'licenses', KEY), { plan: 'monthly', note: '', createdAt: serverTimestamp(), paidUntil: at(30), orgId: null, active: true }));
  await assertSucceeds(updateDoc(doc(boss, 'licenses', KEY), { paidUntil: at(60) }));
  await assertSucceeds(getDocs(collection(boss, 'orgs')));
  await assertFails(updateDoc(item(boss, 'org1'), { title: 'X' }));
});

test('a TV code connects once, only to the operator\'s own organization, and only while fresh', async () => {
  await seedOrg('org1', 'ann', 1);
  await seedOrg('org2', 'bob', 1);
  const code = (db) => doc(db, 'monitor_codes', 'ABC234');
  await assertSucceeds(setDoc(code(tv()), { createdAt: serverTimestamp(), orgId: null }));
  await assertFails(updateDoc(code(tv()), { orgId: 'org1' }));
  await assertFails(updateDoc(code(as('ann')), { orgId: 'org2' }));
  await assertSucceeds(updateDoc(code(as('ann')), { orgId: 'org1' }));
  await assertFails(updateDoc(code(as('bob')), { orgId: 'org2' }));
  await assertSucceeds(getDoc(code(tv())));
  await assertFails(getDocs(collection(tv(), 'monitor_codes')));
  await seed((db) => setDoc(code(db), { createdAt: at(-1), orgId: 'org1' }));
  await assertFails(getDoc(code(tv())));
});

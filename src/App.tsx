/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Clock, 
  Play, 
  Pause, 
  RotateCcw, 
  Settings, 
  Plus, 
  Trash2, 
  ChevronUp, 
  ChevronDown,
  Monitor,
  LayoutDashboard,
  LogIn,
  LogOut,
  AlertCircle,
  History,
  Download,
  Calendar,
  Tv,
  Copy,
  Check
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  collection, 
  doc, 
  onSnapshot, 
  setDoc, 
  updateDoc, 
  deleteDoc, 
  query, 
  orderBy, 
  getDocs,
  writeBatch,
  getDocFromServer,
  addDoc,
  limit
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { ServiceItem, ServiceState, ServiceStatus, ServiceType, ServiceLog, CommonItem } from './types';
import { TimePicker } from './components/TimePicker';
import { InstallPrompt } from './components/InstallPrompt';
import { OfflineNotice } from './components/OfflineNotice';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: any[];
  }
}

const handleFirestoreError = (error: any, operationType: OperationType, path: string | null) => {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
};

const INITIAL_ITEMS = [
  "PROCESSING",
  "INTROIT",
  "PRESENTATION OF COLORS",
  "CALL TO WORSHIP",
  "PRAISE AND ADORATION",
  "BIBLE STUDIES",
  "BIBLE READING",
  "ANTHEM BY CHURCH CHOIR",
  "TITHE AND OFFERING",
  "THANKGIVING",
  "KOFR & AMA ANNOUNCEMENT"
];

const COMMON_ITEMS = [
  ...INITIAL_ITEMS,
  "OPENING PRAYER",
  "WELCOME ADDRESS",
  "SERMON",
  "COMMUNION",
  "BENEDICTION",
  "CLOSING PRAYER",
  "END OF SERVICE"
];

const DEFAULT_SERVICE_TYPES = [
  'Divine Service',
  'Communion Service',
  'Harvest',
  'Harvest Launching',
  'Prayer Service'
];

const STALE_ITEM_TIMER_MS = 1000 * 60 * 60 * 6;
const STALE_SERVICE_TIMER_MS = 1000 * 60 * 60 * 12;
const STALE_APP_STATE_MS = 1000 * 60 * 60 * 6;
const DEFAULT_SOCIETIES = ['GMCT', 'St Pauls Baltemore'];
const STATIC_MASTER_PASSWORD = (import.meta.env.VITE_MASTER_ADMIN_PASSWORD as string | undefined) || 'admin123';
const STATIC_SOCIETY_PASSWORDS = parseSocietyPasswordConfig(import.meta.env.VITE_SOCIETY_ADMIN_PASSWORDS_JSON as string | undefined);
const STATIC_ADMIN_SESSION_KEY = 'service-management-admin-session';
const STATIC_SELECTED_SOCIETY_KEY = 'service-management-selected-society';
const STATIC_ADMIN_UNLOCK_KEY = 'service-management-admin-unlocked';

type AdminRole = 'master' | 'society';

interface AdminSessionSnapshot {
  role: AdminRole;
  society: string | null;
}

function parseSocietyPasswordConfig(rawValue: string | undefined): Record<string, string> {
  if (!rawValue) return {};

  try {
    const parsed = JSON.parse(rawValue) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .map(([society, password]) => [society.trim(), String(password ?? '').trim()] as const)
        .filter(([society, password]) => society.length > 0 && password.length > 0)
    );
  } catch {
    return {};
  }
}

function normalizeSocietyName(value: string): string {
  return value.trim().toLowerCase();
}

function slugifySocietyName(value: string): string {
  return normalizeSocietyName(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveSocietyName(value: string, options: string[]): string {
  const normalizedValue = normalizeSocietyName(value);
  const match = options.find((option) => normalizeSocietyName(option) === normalizedValue);
  return match || value.trim();
}

async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode('svc-mgmt:' + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export default function App() {
  const isStaticPagesHost = typeof window !== 'undefined' && window.location.hostname.endsWith('github.io');
  const isTVMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'tv';
  const [items, setItems] = useState<ServiceItem[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [commonItems, setCommonItems] = useState<CommonItem[]>([]);
  const [logs, setLogs] = useState<ServiceLog[]>([]);
  const [state, setState] = useState<ServiceState>({
    activeItemId: null,
    activeServiceTypeId: null,
    startTime: null,
    serviceStartTime: null,
    updatedAt: Date.now(),
    status: 'idle',
    remainingSeconds: 0,
    timerThreshold: 120
  });
  const [isAdminUnlocked, setIsAdminUnlocked] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [isLoginLoading, setIsLoginLoading] = useState(false);
  const [loginMode, setLoginMode] = useState<'society' | 'master'>('society');
  const [availableSocieties, setAvailableSocieties] = useState<string[]>(DEFAULT_SOCIETIES);
  const [selectedSociety, setSelectedSociety] = useState(DEFAULT_SOCIETIES[0]);
  const [view, setView] = useState<'display' | 'control' | 'setup' | 'history'>('display');
  const [tvLinkCopied, setTvLinkCopied] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemSpeaker, setNewItemSpeaker] = useState('');
  const [newItemDuration, setNewItemDuration] = useState(5);
  const [newServiceTypeName, setNewServiceTypeName] = useState('');
  const [selectedServiceTypeOption, setSelectedServiceTypeOption] = useState('');
  const [newServiceTypeStart, setNewServiceTypeStart] = useState('09:00 AM');
  const [newServiceTypeEnd, setNewServiceTypeEnd] = useState('11:00 AM');
  const [newServiceTypeDuration, setNewServiceTypeDuration] = useState(120);
  const [newCommonItemTitle, setNewCommonItemTitle] = useState('');
  const [serviceTypeMessage, setServiceTypeMessage] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [passwordOverrides, setPasswordOverrides] = useState<Record<string, string>>({});
  const [changingPasswordSociety, setChangingPasswordSociety] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [passwordChangeError, setPasswordChangeError] = useState<string | null>(null);
  const [passwordChangeSaving, setPasswordChangeSaving] = useState(false);
  const [passwordChangeSuccess, setPasswordChangeSuccess] = useState<string | null>(null);
  const societyNamespace = useMemo(() => {
    if (normalizeSocietyName(selectedSociety) === 'gmct') {
      return null;
    }

    return slugifySocietyName(selectedSociety);
  }, [selectedSociety]);

  const scopeCollection = (...segments: string[]) => {
    const pathSegments = societyNamespace
      ? ['societies', societyNamespace, ...segments]
      : segments;

    return (collection as any)(db, ...pathSegments);
  };

  const scopeDoc = (...segments: string[]) => {
    const pathSegments = societyNamespace
      ? ['societies', societyNamespace, ...segments]
      : segments;

    return (doc as any)(db, ...pathSegments);
  };

  const [activePicker, setActivePicker] = useState<{
    type: 'time' | 'duration';
    title: string;
    onConfirm: (val: string) => void;
  } | null>(null);
  const lastAutoResetRef = useRef(0);
  const autoStopHandledRef = useRef(false);
  const latestAppliedUpdatedAtRef = useRef(state.updatedAt || Date.now());
  const forceIdleLockUntilRef = useRef(0);

  const serviceTypeOptions = useMemo(() => {
    const seen = new Set<string>();
    const merged = [...DEFAULT_SERVICE_TYPES, ...serviceTypes.map((type) => type.name)];

    return merged.filter((name) => {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [serviceTypes]);

  // Sync current time
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const societyFromQuery = new URLSearchParams(window.location.search).get('society')?.trim();
    const societyFromStorage = localStorage.getItem(STATIC_SELECTED_SOCIETY_KEY)?.trim();
    const initialSociety = societyFromQuery || societyFromStorage;

    if (initialSociety) {
      setSelectedSociety(initialSociety);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(STATIC_SELECTED_SOCIETY_KEY, selectedSociety);
  }, [selectedSociety]);

  useEffect(() => {
    if (isTVMode) {
      setIsAdminUnlocked(false);
      setAdminRole(null);
      return;
    }

    if (!isStaticPagesHost) {
      return;
    }

    const storedSessionRaw = localStorage.getItem(STATIC_ADMIN_SESSION_KEY);
    if (!storedSessionRaw) {
      setIsAdminUnlocked(false);
      setAdminRole(null);
      return;
    }

    try {
      const storedSession = JSON.parse(storedSessionRaw) as Partial<AdminSessionSnapshot>;
      const sessionRole = storedSession.role === 'master' ? 'master' : 'society';
      const sessionSociety = typeof storedSession.society === 'string' ? storedSession.society : null;
      const matchesSelectedSociety = sessionRole === 'master' || normalizeSocietyName(sessionSociety || '') === normalizeSocietyName(selectedSociety);

      setAdminRole(sessionRole);
      setIsAdminUnlocked(matchesSelectedSociety);
      if (sessionRole === 'society' && sessionSociety) {
        setSelectedSociety(sessionSociety);
      }
    } catch {
      localStorage.removeItem(STATIC_ADMIN_SESSION_KEY);
      setIsAdminUnlocked(false);
      setAdminRole(null);
    }
  }, [isStaticPagesHost, isTVMode, selectedSociety]);

  // Check server session on startup so admin state is not controlled by client storage.
  useEffect(() => {
    const loadSocieties = async () => {
      if (isStaticPagesHost) {
        const combinedSocieties = Array.from(
          new Set([...DEFAULT_SOCIETIES, ...Object.keys(STATIC_SOCIETY_PASSWORDS)])
        );
        setAvailableSocieties(combinedSocieties.length > 0 ? combinedSocieties : DEFAULT_SOCIETIES);
        setSelectedSociety((current) => resolveSocietyName(current, combinedSocieties.length > 0 ? combinedSocieties : DEFAULT_SOCIETIES));
        return;
      }

      try {
        const response = await fetch('/api/admin/societies', { credentials: 'include' });
        if (!response.ok) {
          setAvailableSocieties(DEFAULT_SOCIETIES);
          return;
        }

        const data = await response.json();
        const societies = Array.isArray(data.societies) && data.societies.length > 0
          ? data.societies.filter((society: unknown): society is string => typeof society === 'string' && society.trim().length > 0)
          : DEFAULT_SOCIETIES;
        setAvailableSocieties(societies);
        setSelectedSociety((current) => resolveSocietyName(current, societies));
      } catch {
        setAvailableSocieties(DEFAULT_SOCIETIES);
      }
    };

    void loadSocieties();
  }, [isStaticPagesHost]);

  // Load password overrides from Firestore (set by master admin in-app).
  useEffect(() => {
    if (isTVMode) return;
    const unsubscribe = onSnapshot(doc(db, 'config', 'passwords'), (snap) => {
      if (snap.exists()) {
        const raw = snap.data() as Record<string, unknown>;
        const overrides: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v === 'string') overrides[k.trim()] = v;
        }
        setPasswordOverrides(overrides);
      }
    }, () => { /* ignore permission errors */ });
    return unsubscribe;
  }, [isTVMode]);

  // Check server session on startup so admin state is not controlled by client storage.
  useEffect(() => {
    const checkSession = async () => {
      if (isTVMode) {
        setIsAdminUnlocked(false);
        setAdminRole(null);
        return;
      }

      if (isStaticPagesHost) {
        return;
      }

      try {
        const response = await fetch('/api/admin/session', { credentials: 'include' });
        if (!response.ok) {
          setIsAdminUnlocked(false);
          setAdminRole(null);
          return;
        }

        const data = await response.json();
        setIsAdminUnlocked(Boolean(data.authenticated));
        setAdminRole(data.authenticated ? data.role || null : null);
        if (typeof data.society === 'string' && data.society.trim()) {
          setSelectedSociety(data.society.trim());
        }
      } catch {
        setIsAdminUnlocked(false);
        setAdminRole(null);
      }
    };

    void checkSession();
  }, [isStaticPagesHost, isTVMode]);

  // Test Connection
  useEffect(() => {
    const testConnection = async () => {
      try {
        await getDocFromServer(scopeDoc('service_config', 'connection_test'));
      } catch (error) {
        if (error instanceof Error && error.message.includes('the client is offline')) {
          console.error("Please check your Firebase configuration. The client is offline.");
        }
      }
    };
    testConnection();
  }, [societyNamespace]);

  // Firestore sync: Items
  useEffect(() => {
    const q = query(scopeCollection('service_items'), orderBy('order', 'asc'));
    return onSnapshot(q, (snapshot: any) => {
      const newItems = snapshot.docs.map((doc: any) => ({
        id: doc.id,
        ...(doc.data() as Record<string, unknown>),
      } as ServiceItem));
      setItems(newItems);
      
      // Seed if empty
      if (newItems.length === 0 && isAdminUnlocked) {
        seedInitialItems();
      }
    }, (error: any) => {
      handleFirestoreError(error, OperationType.LIST, 'service_items');
    });
  }, [isAdminUnlocked, societyNamespace]);

  // Firestore sync: Service Types
  useEffect(() => {
    return onSnapshot(scopeCollection('service_types'), (snapshot: any) => {
      const types = snapshot.docs.map((doc: any) => ({
        id: doc.id,
        ...(doc.data() as Record<string, unknown>),
      } as ServiceType));
      setServiceTypes(types);

      if (isAdminUnlocked) {
        void ensureDefaultServiceTypes(types);
      }
    }, (error: any) => {
      handleFirestoreError(error, OperationType.LIST, 'service_types');
    });
  }, [isAdminUnlocked, societyNamespace]);

  // Firestore sync: State
  useEffect(() => {
    return onSnapshot(scopeDoc('service_config', 'current'), (snapshot: any) => {
      if (snapshot.exists()) {
        const incoming = snapshot.data() as ServiceState;
        const incomingUpdatedAt = incoming.updatedAt || 0;
        if (incomingUpdatedAt > 0 && incomingUpdatedAt < latestAppliedUpdatedAtRef.current) {
          return;
        }

        if (Date.now() < forceIdleLockUntilRef.current && incoming.status === 'running') {
          return;
        }

        const now = Date.now();
        const isItemTimerStale = incoming.status === 'running' && !!incoming.startTime && (now - incoming.startTime) > STALE_ITEM_TIMER_MS;
        const isServiceTimerStale = !!incoming.serviceStartTime && (now - incoming.serviceStartTime) > STALE_SERVICE_TIMER_MS;
        const lastActivity = incoming.updatedAt || incoming.startTime || incoming.serviceStartTime || 0;
        const isSessionStale = !!lastActivity && (now - lastActivity) > STALE_APP_STATE_MS;
        const hasNonIdleTimerState = incoming.status !== 'idle' || !!incoming.serviceStartTime || incoming.remainingSeconds < 0;

        if (!isAdminUnlocked) {
          if ((isItemTimerStale || isServiceTimerStale || (isSessionStale && hasNonIdleTimerState)) || (incoming.status !== 'running' && incoming.remainingSeconds < 0)) {
            setState({
              ...incoming,
              activeItemId: null,
              startTime: null,
              serviceStartTime: null,
              status: 'idle',
              remainingSeconds: 0,
              updatedAt: incomingUpdatedAt || now,
            });
            return;
          }

          latestAppliedUpdatedAtRef.current = incomingUpdatedAt || now;
          setState(incoming);
          return;
        }

        if ((isItemTimerStale || isServiceTimerStale || (isSessionStale && hasNonIdleTimerState)) && (now - lastAutoResetRef.current) > 5000) {
          const staleFix: Partial<ServiceState> = {};

          if (isItemTimerStale || (isSessionStale && incoming.status !== 'idle')) {
            staleFix.status = 'idle';
            staleFix.startTime = null;
            staleFix.remainingSeconds = 0;
            staleFix.activeItemId = null;
          }

          if (isServiceTimerStale || (isSessionStale && !!incoming.serviceStartTime)) {
            staleFix.serviceStartTime = null;
          }

          staleFix.updatedAt = now;
          latestAppliedUpdatedAtRef.current = now;

          lastAutoResetRef.current = now;
          setState({ ...incoming, ...staleFix });
          void setDoc(scopeDoc('service_config', 'current'), staleFix, { merge: true });
          return;
        }

        if (incoming.status !== 'running' && incoming.remainingSeconds < 0) {
          const normalized = {
            ...incoming,
            status: 'idle' as const,
            startTime: null,
            remainingSeconds: 0,
            activeItemId: null,
            updatedAt: now,
          };
          latestAppliedUpdatedAtRef.current = now;
          lastAutoResetRef.current = now;
          setState(normalized);
          void setDoc(scopeDoc('service_config', 'current'), normalized, { merge: true });
          return;
        }

        latestAppliedUpdatedAtRef.current = incomingUpdatedAt || now;
        setState(incoming);
      }
    }, (error: any) => {
      handleFirestoreError(error, OperationType.GET, 'service_config/current');
    });
  }, [isAdminUnlocked, societyNamespace]);

  // Firestore sync: Common Items
  useEffect(() => {
    const q = query(scopeCollection('common_items'), orderBy('title', 'asc'));
    return onSnapshot(q, (snapshot: any) => {
      const items = snapshot.docs.map((doc: any) => ({
        id: doc.id,
        ...(doc.data() as Record<string, unknown>),
      } as CommonItem));
      setCommonItems(items);
    }, (error: any) => {
      handleFirestoreError(error, OperationType.LIST, 'common_items');
    });
  }, [isAdminUnlocked, societyNamespace]);

  // Firestore sync: Logs
  useEffect(() => {
    if (!isAdminUnlocked) return;
    const q = query(scopeCollection('service_logs'), orderBy('startTime', 'desc'), limit(100));
    return onSnapshot(q, (snapshot: any) => {
      const newLogs = snapshot.docs.map((doc: any) => ({
        id: doc.id,
        ...(doc.data() as Record<string, unknown>),
      } as ServiceLog));
      setLogs(newLogs);
    }, (error: any) => {
      handleFirestoreError(error, OperationType.LIST, 'service_logs');
    });
  }, [isAdminUnlocked, societyNamespace]);

  const seedInitialItems = async () => {
    const batch = writeBatch(db);
    INITIAL_ITEMS.forEach((title, index) => {
      const newDoc = doc(scopeCollection('service_items'));
      batch.set(newDoc, {
        title,
        speaker: '',
        duration: 10,
        order: index + 1
      });
    });
    await batch.commit();
  };

  const seedCommonItems = async () => {
    // Prevent duplicates: fetch existing titles
    const snapshot = await getDocs(scopeCollection('common_items'));
    const existingTitles = new Set(snapshot.docs.map((doc: any) => (doc.data() as { title?: string }).title?.trim().toLowerCase()));
    const batch = writeBatch(db);
    COMMON_ITEMS.forEach((title) => {
      if (!existingTitles.has(title.trim().toLowerCase())) {
        const newDoc = doc(scopeCollection('common_items'));
        batch.set(newDoc, { title });
      }
    });
    await batch.commit();
  };

  const ensureDefaultServiceTypes = async (currentTypes: ServiceType[]) => {
    const existingNames = new Set(currentTypes.map((type) => type.name.trim().toLowerCase()));
    const missingDefaults = DEFAULT_SERVICE_TYPES.filter((name) => !existingNames.has(name.trim().toLowerCase()));

    if (missingDefaults.length === 0) {
      return;
    }

    const batch = writeBatch(db);
    missingDefaults.forEach((name) => {
      const newDoc = doc(scopeCollection('service_types'));
      batch.set(newDoc, {
        name,
        startTime: '09:00 AM',
        endTime: '11:00 AM',
        duration: 120,
      });
    });

    await batch.commit();
  };

  const addCommonItem = async () => {
    if (!newCommonItemTitle) return;
    const newDoc = doc(scopeCollection('common_items'));
    await setDoc(newDoc, { title: newCommonItemTitle });
    setNewCommonItemTitle('');
  };

  const deleteCommonItem = async (id: string) => {
    await deleteDoc(scopeDoc('common_items', id));
  };

  const handleLogin = async () => {
    setLoginError(null);
    setIsLoginLoading(true);
    const trimmedPassword = adminPasswordInput.trim();
    const trimmedSociety = selectedSociety.trim();

    if (!trimmedPassword) {
      setLoginError('Enter the admin password.');
      setIsLoginLoading(false);
      return;
    }

    if (isStaticPagesHost) {
      if (loginMode === 'master') {
        const masterHash = passwordOverrides['__master__'];
        const inputHash = masterHash ? await hashPassword(trimmedPassword) : null;
        const masterOk = masterHash ? inputHash === masterHash : trimmedPassword === STATIC_MASTER_PASSWORD;
        if (masterOk) {
          localStorage.setItem(STATIC_ADMIN_SESSION_KEY, JSON.stringify({ role: 'master', society: null }));
          setAdminRole('master');
          setIsAdminUnlocked(true);
          setAdminPasswordInput('');
        } else {
          setLoginError('Invalid master password.');
          setIsAdminUnlocked(false);
          setAdminRole(null);
        }
        setIsLoginLoading(false);
        return;
      }

      // Society login — check Firestore override hash first, then baked-in password.
      const societyHash = passwordOverrides[trimmedSociety];
      if (societyHash) {
        const inputHash = await hashPassword(trimmedPassword);
        if (inputHash === societyHash) {
          localStorage.setItem(STATIC_ADMIN_SESSION_KEY, JSON.stringify({ role: 'society', society: trimmedSociety }));
          setAdminRole('society');
          setIsAdminUnlocked(true);
          setAdminPasswordInput('');
        } else {
          setLoginError(`Invalid password for ${trimmedSociety}.`);
          setIsAdminUnlocked(false);
          setAdminRole(null);
        }
        setIsLoginLoading(false);
        return;
      }

      const expectedPassword = STATIC_SOCIETY_PASSWORDS[trimmedSociety];
      // If no society-specific password is configured, accept the master password as fallback.
      const effectivePassword = expectedPassword || STATIC_MASTER_PASSWORD;
      if (trimmedPassword === effectivePassword) {
        localStorage.setItem(STATIC_ADMIN_SESSION_KEY, JSON.stringify({ role: 'society', society: trimmedSociety }));
        setAdminRole('society');
        setIsAdminUnlocked(true);
        setAdminPasswordInput('');
      } else {
        setLoginError(`Invalid password for ${trimmedSociety}.`);
        setIsAdminUnlocked(false);
        setAdminRole(null);
      }
      setIsLoginLoading(false);
      return;
    }

    try {
      const requestBody: { password: string; society?: string } = { password: trimmedPassword };
      if (loginMode === 'society') {
        requestBody.society = trimmedSociety;
      }

      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setLoginError(data?.message || 'Invalid admin password.');
        setIsAdminUnlocked(false);
        setAdminRole(null);
        return;
      }

      const data = await response.json().catch(() => null);
      if (typeof data?.society === 'string' && data.society.trim()) {
        setSelectedSociety(data.society.trim());
      }

      setAdminRole(data?.role === 'master' ? 'master' : 'society');
      setIsAdminUnlocked(true);
      setAdminPasswordInput('');
    } catch {
      setLoginError('Cannot reach auth server. Start backend with npm run dev:server.');
      setIsAdminUnlocked(false);
      setAdminRole(null);
    } finally {
      setIsLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    if (isStaticPagesHost) {
      localStorage.removeItem(STATIC_ADMIN_SESSION_KEY);
      localStorage.removeItem(STATIC_ADMIN_UNLOCK_KEY);
      setIsAdminUnlocked(false);
      setAdminRole(null);
      setView('display');
      setLoginError(null);
      return;
    }

    try {
      await fetch('/api/admin/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Ignore network errors and still lock UI locally.
    }

    setIsAdminUnlocked(false);
    setAdminRole(null);
    setView('display');
    setLoginError(null);
  };

  const handleChangePassword = async (key: string) => {
    setPasswordChangeError(null);
    if (newPasswordInput.length < 4) {
      setPasswordChangeError('Password must be at least 4 characters.');
      return;
    }
    if (newPasswordInput !== newPasswordConfirm) {
      setPasswordChangeError('Passwords do not match.');
      return;
    }
    setPasswordChangeSaving(true);
    try {
      const hash = await hashPassword(newPasswordInput);
      await setDoc(doc(db, 'config', 'passwords'), { [key]: hash }, { merge: true });
      setChangingPasswordSociety(null);
      setNewPasswordInput('');
      setNewPasswordConfirm('');
      const label = key === '__master__' ? 'Master' : key;
      setPasswordChangeSuccess(`Password updated for ${label}.`);
      setTimeout(() => setPasswordChangeSuccess(null), 4000);
    } catch {
      setPasswordChangeError('Failed to save. Check your connection.');
    } finally {
      setPasswordChangeSaving(false);
    }
  };

  const updateServiceState = async (updates: Partial<ServiceState>) => {
    const nextUpdatedAt = Date.now();
    latestAppliedUpdatedAtRef.current = nextUpdatedAt;
    setState((prev) => ({ ...prev, ...updates, updatedAt: nextUpdatedAt }));
    await setDoc(scopeDoc('service_config', 'current'), { ...updates, updatedAt: nextUpdatedAt }, { merge: true });
  };

  const forceIdleState = async () => {
    const nextUpdatedAt = Date.now();
    forceIdleLockUntilRef.current = nextUpdatedAt + (1000 * 60 * 30);
    const nextState: ServiceState = {
      activeItemId: null,
      activeServiceTypeId: state.activeServiceTypeId ?? null,
      startTime: null,
      serviceStartTime: null,
      status: 'idle',
      remainingSeconds: 0,
      timerThreshold: state.timerThreshold || 120,
      updatedAt: nextUpdatedAt,
    };

    latestAppliedUpdatedAtRef.current = nextUpdatedAt;
    setState(nextState);
    await setDoc(scopeDoc('service_config', 'current'), nextState, { merge: false });
  };

  const recordLog = async (endTime: number) => {
    if (!state.activeItemId || !state.startTime) return;
    const item = items.find(i => i.id === state.activeItemId);
    const type = serviceTypes.find(t => t.id === state.activeServiceTypeId);
    if (!item) return;

    try {
      await addDoc(scopeCollection('service_logs'), {
        date: new Date().toISOString(),
        serviceType: type?.name || 'Unknown',
        activityName: item.title,
        speaker: item.speaker || null,
        startTime: state.startTime,
        endTime: endTime,
        durationSeconds: Math.floor((endTime - state.startTime) / 1000),
        totalServiceStartTime: state.serviceStartTime ?? null
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'service_logs');
    }
  };

  const safeRecordLog = async () => {
    try {
      await recordLog(Date.now());
    } catch (error) {
      console.error('Log write failed during timer transition, continuing state update.', error);
    }
  };

  const toggleTimer = async () => {
    if (state.status === 'running') {
      // Pause: calculate remaining time
      const now = Date.now();
      const elapsed = Math.floor((now - (state.startTime || now)) / 1000);
      const remaining = Math.max(0, state.remainingSeconds - elapsed);
      
      // Record log when pausing/stopping
      await safeRecordLog();
      
      await updateServiceState({ status: 'paused', remainingSeconds: remaining, startTime: null });
    } else {
      // Start/Resume — also auto-start service timer if not already running
      forceIdleLockUntilRef.current = 0;
      const autoStartSvcTimer = state.activeServiceTypeId && !state.serviceStartTime;
      await updateServiceState({
        status: 'running',
        startTime: Date.now(),
        ...(autoStartSvcTimer ? { serviceStartTime: Date.now() } : {})
      });
    }
  };

  const resetTimer = async () => {
    if (state.status === 'running' && state.startTime) {
      await safeRecordLog();
    }
    await forceIdleState();
  };

  const [serviceComplete, setServiceComplete] = useState(false);
  const selectItem = async (itemId: string) => {
    if (!isAdminUnlocked) return;
    const item = items.find(i => i.id === itemId);
    if (!item) return;

    // If there was an active item running, record it
    if (state.status === 'running' && state.startTime) {
      await safeRecordLog();
    }

    if (item.title && item.title.trim().toUpperCase() === 'END OF SERVICE') {
      await forceIdleState();
      setServiceComplete(true);
      setTimeout(() => setServiceComplete(false), 10000); // Hide after 10s
      return;
    }

    setServiceComplete(false);
    // Auto-start service timer if a service type is selected but session hasn't started yet.
    const autoStartService = state.activeServiceTypeId && !state.serviceStartTime;
    await updateServiceState({
      activeItemId: itemId,
      status: 'idle',
      startTime: null,
      remainingSeconds: item.duration * 60,
      ...(autoStartService ? { serviceStartTime: Date.now() } : {})
    });
  };

  const selectServiceType = async (typeId: string) => {
    if (!isAdminUnlocked) return;
    await updateServiceState({ activeServiceTypeId: typeId || null });
  };

  const startService = async () => {
    if (!isAdminUnlocked) return;
    try {
      forceIdleLockUntilRef.current = 0;
      await updateServiceState({ serviceStartTime: Date.now() });
    } catch (error) {
      console.error('startService failed:', error);
      alert('Failed to start service timer. Check console for details.');
    }
  };

  const resetService = async () => {
    if (!isAdminUnlocked) return;
    
    // Record final activity if running
    if (state.status === 'running' && state.startTime) {
      await safeRecordLog();
    }

    await forceIdleState();
  };

  const stopAllTimers = async () => {
    if (!isAdminUnlocked) return;

    if (state.status === 'running' && state.startTime) {
      await safeRecordLog();
    }

    await forceIdleState();
  };

  const addServiceType = async () => {
    if (!isAdminUnlocked) return;

    const normalizedName = newServiceTypeName.trim();
    if (!normalizedName) {
      setServiceTypeMessage('Enter or select a service type name.');
      return;
    }

    const alreadyExists = serviceTypes.some(
      (type) => type.name.trim().toLowerCase() === normalizedName.toLowerCase()
    );

    if (alreadyExists) {
      setServiceTypeMessage('Service type already exists. Please choose another name.');
      return;
    }

    try {
      const newDoc = doc(scopeCollection('service_types'));
      await setDoc(newDoc, {
        name: normalizedName,
        startTime: newServiceTypeStart,
        endTime: newServiceTypeEnd,
        duration: newServiceTypeDuration
      });
      setNewServiceTypeName(normalizedName);
      setSelectedServiceTypeOption(normalizedName);
      setServiceTypeMessage('Service type added.');
    } catch (error) {
      setServiceTypeMessage('Unable to add service type. Please try again.');
      console.error('Add service type failed', error);
    }
  };

  const deleteServiceType = async (id: string) => {
    await deleteDoc(scopeDoc('service_types', id));
  };

  const addItem = async () => {
    if (!newItemTitle) return;
    const newDoc = doc(scopeCollection('service_items'));
    await setDoc(newDoc, {
      title: newItemTitle,
      duration: newItemDuration,
      order: items.length + 1
    });
    setNewItemTitle('');
    setNewItemSpeaker('');
  };

  const moveItem = async (index: number, direction: 'up' | 'down') => {
    if (!isAdminUnlocked) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= items.length) return;

    // Swap items in a new array
    const newItems = [...items];
    const temp = newItems[index];
    newItems[index] = newItems[targetIndex];
    newItems[targetIndex] = temp;

    // Reassign order fields sequentially
    const batch = writeBatch(db);
    newItems.forEach((item, idx) => {
      batch.update(scopeDoc('service_items', item.id), { order: idx + 1 });
    });
    await batch.commit();
  };

  const updateItemDuration = async (id: string, newDuration: number) => {
    if (!isAdminUnlocked) return;
    await updateDoc(scopeDoc('service_items', id), { duration: newDuration });
    
    // If this is the active item and we're idle, update remaining time
    if (state.activeItemId === id && state.status === 'idle') {
      await updateServiceState({ remainingSeconds: newDuration * 60 });
    }
  };

  const quickStartByNumber = async (num: number) => {
    const item = items[num - 1];
    if (item) {
      // If there was an active item running, record it
      if (state.status === 'running' && state.startTime) {
        await safeRecordLog();
      }

      forceIdleLockUntilRef.current = 0;
      const autoStartSvc = state.activeServiceTypeId && !state.serviceStartTime;
      await updateServiceState({
        activeItemId: item.id,
        status: 'running',
        startTime: Date.now(),
        remainingSeconds: item.duration * 60,
        ...(autoStartSvc ? { serviceStartTime: Date.now() } : {})
      });
    }
  };

  const deleteItem = async (id: string) => {
    if (!isAdminUnlocked) return;
    
    // If deleting active item, record it first
    if (state.activeItemId === id && state.status === 'running' && state.startTime) {
      await safeRecordLog();
      await updateServiceState({ activeItemId: null, status: 'idle', startTime: null, remainingSeconds: 0 });
    }

    await deleteDoc(scopeDoc('service_items', id));
  };

  const exportLogsCSV = () => {
    if (logs.length === 0) return;

    const headers = ['Date', 'Service Type', 'Activity', 'Speaker', 'Start Time', 'End Time', 'Duration (s)', 'Total Service Duration (s)'];
    const csvContent = [
      headers.join(','),
      ...logs.map(log => {
        const date = new Date(log.date).toLocaleDateString();
        const start = new Date(log.startTime).toLocaleTimeString();
        const end = new Date(log.endTime).toLocaleTimeString();
        const totalDuration = log.totalServiceStartTime ? Math.floor((log.endTime - log.totalServiceStartTime) / 1000) : 0;
        
        return [
          `"${date}"`,
          `"${log.serviceType}"`,
          `"${log.activityName}"`,
          `"${log.speaker || ''}"`,
          `"${start}"`,
          `"${end}"`,
          log.durationSeconds,
          totalDuration
        ].join(',');
      })
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `service_report_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const currentRemaining = useMemo(() => {
    if (state.status === 'running' && state.startTime) {
      const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
      return state.remainingSeconds - elapsed;
    }
    return state.remainingSeconds;
  }, [state, currentTime]);

  useEffect(() => {
    if (!isAdminUnlocked) {
      return;
    }

    if (state.status !== 'running') {
      autoStopHandledRef.current = false;
      return;
    }

    // When time is up, just record the log once, but do NOT reset the timer or set to idle.
    if (currentRemaining <= 0 && !autoStopHandledRef.current) {
      autoStopHandledRef.current = true;
      void safeRecordLog();
    }
  }, [isAdminUnlocked, state.status, currentRemaining]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(Math.abs(seconds) / 60);
    const secs = Math.abs(seconds) % 60;
    const sign = seconds < 0 ? '-' : '';
    return `${sign}${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const activeItem = items.find(i => i.id === state.activeItemId);
  const activeServiceType = serviceTypes.find(t => t.id === state.activeServiceTypeId);
  const isCritical = currentRemaining <= 60 && currentRemaining > 0;
  const isFinalTwoMinutes = state.status === 'running' && currentRemaining <= 120 && currentRemaining > 0;
  const isTimeUp = currentRemaining <= 0 && state.status !== 'idle';
  // Show big countdown only when <= 90s left, otherwise show small time left indicator
  // Always show countdown when running
  const showCountdown = state.status === 'running' && currentRemaining !== null;

  const servicePlannedSeconds = activeServiceType ? activeServiceType.duration * 60 : null;

  const serviceTimeElapsed = useMemo(() => {
    if (state.serviceStartTime) {
      const elapsed = Math.floor((Date.now() - state.serviceStartTime) / 1000);
      if (servicePlannedSeconds !== null) {
        return Math.min(elapsed, servicePlannedSeconds);
      }
      return elapsed;
    }
    return 0;
  }, [state.serviceStartTime, currentTime, servicePlannedSeconds]);

  const serviceRemaining = useMemo(() => {
    if (activeServiceType && state.serviceStartTime) {
      return Math.max(0, (activeServiceType.duration * 60) - serviceTimeElapsed);
    }
    return 0;
  }, [activeServiceType, serviceTimeElapsed]);

  useEffect(() => {
    if (!isAdminUnlocked) {
      return;
    }

    if (!state.serviceStartTime) {
      return;
    }

    if (!activeServiceType) {
      return;
    }

    if (serviceRemaining <= 0) {
      void updateServiceState({ serviceStartTime: null });
    }
  }, [isAdminUnlocked, state.serviceStartTime, serviceRemaining, activeServiceType]);

  const copyTVLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'tv');
    if (selectedSociety.trim()) {
      url.searchParams.set('society', selectedSociety.trim());
    }
    const tvUrl = `${url.origin}${url.pathname}?${url.searchParams.toString()}`;
    navigator.clipboard.writeText(tvUrl).then(() => {
      setTvLinkCopied(true);
      setTimeout(() => setTvLinkCopied(false), 2000);
    });
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans selection:bg-emerald-500/30">
      {/* Top Navigation */}
      {!isFullscreen && !isTVMode && (
        <nav className="fixed top-0 left-0 right-0 h-16 border-b border-white/5 bg-zinc-950/80 backdrop-blur-md z-50 flex items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-emerald-500 rounded-lg flex items-center justify-center">
              <Clock className="w-5 h-5 text-black" />
            </div>
            <span className={`font-bold tracking-tight text-lg ${isAdminUnlocked ? 'hidden sm:inline' : ''}`}>SERVICE TIMER</span>
          </div>

          <div className="flex items-center gap-1 sm:gap-4">
            <button 
              onClick={() => setView('display')}
              className={`p-2 rounded-lg transition-colors ${view === 'display' ? 'bg-white/10 text-emerald-400' : 'text-zinc-400 hover:text-white'}`}
              title="Display View"
            >
              <Monitor className="w-5 h-5" />
            </button>
            <button 
              onClick={() => setView('control')}
              className={`p-2 rounded-lg transition-colors ${view === 'control' ? 'bg-white/10 text-emerald-400' : 'text-zinc-400 hover:text-white'}`}
              title="Control Panel"
            >
              <LayoutDashboard className="w-5 h-5" />
            </button>
            {isAdminUnlocked && (
              <>
                <button 
                  onClick={() => setView('history')}
                  className={`p-2 rounded-lg transition-colors ${view === 'history' ? 'bg-white/10 text-emerald-400' : 'text-zinc-400 hover:text-white'}`}
                  title="Service History"
                >
                  <History className="w-5 h-5" />
                </button>
                <button 
                  onClick={() => setView('setup')}
                  className={`p-2 rounded-lg transition-colors ${view === 'setup' ? 'bg-white/10 text-emerald-400' : 'text-zinc-400 hover:text-white'}`}
                  title="Setup & Order"
                >
                  <Settings className="w-5 h-5" />
                </button>
              </>
            )}
            
            <div className="hidden sm:block h-6 w-px bg-white/10 mx-2" />
            
            {isAdminUnlocked ? (
              <div className="flex items-center gap-3">
                <span className="hidden md:inline text-xs uppercase tracking-widest text-emerald-400">
                  {adminRole === 'master' ? 'Super Master' : `${selectedSociety || 'Society'} Admin`}
                </span>
                <button
                  onClick={copyTVLink}
                  title="Copy TV display URL — open this link on the TV"
                  className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-emerald-400 bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-full transition-colors"
                >
                  {tvLinkCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Tv className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{tvLinkCopied ? 'Copied!' : 'TV Link'}</span>
                </button>
                <button onClick={handleLogout} className="text-sm text-zinc-400 hover:text-white">Lock</button>
              </div>
            ) : view === 'display' ? (
              /* On display view when not logged in — show nothing */
              null
            ) : (
              /* On control/setup/history when not logged in — show login form */
              <div className="relative">
                <div className="absolute right-0 top-full mt-2 flex flex-col items-end gap-2 bg-zinc-950 border border-white/10 rounded-2xl p-3 shadow-2xl min-w-[280px]">
                  <div className="flex items-center gap-2 rounded-full bg-white/5 p-1 border border-white/10 w-full justify-center">
                    <button
                      type="button"
                      onClick={() => setLoginMode('society')}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${loginMode === 'society' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'}`}
                    >
                      Society Login
                    </button>
                    <button
                      type="button"
                      onClick={() => setLoginMode('master')}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${loginMode === 'master' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'}`}
                    >
                      Super Master
                    </button>
                  </div>
                  {loginMode === 'society' && (
                    <select
                      value={selectedSociety}
                      disabled={isAdminUnlocked && adminRole === 'society'}
                      onChange={(e) => setSelectedSociety(e.target.value)}
                      className="w-full bg-zinc-900 border border-white/10 rounded-full px-3 py-1.5 text-sm focus:outline-none focus:border-emerald-500"
                    >
                      {availableSocieties.map((society) => (
                        <option key={society} value={society}>{society}</option>
                      ))}
                    </select>
                  )}
                  <div className="flex items-center gap-2 w-full">
                    <input
                      type="password"
                      value={adminPasswordInput}
                      onChange={(e) => setAdminPasswordInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          void handleLogin();
                        }
                      }}
                      placeholder={loginMode === 'master' ? 'Super master password' : 'Society password'}
                      className="flex-1 bg-zinc-900 border border-white/10 rounded-full px-3 py-1.5 text-sm focus:outline-none focus:border-emerald-500"
                    />
                    <button 
                      onClick={handleLogin}
                      disabled={isLoginLoading}
                      className="flex items-center gap-2 bg-white text-black px-4 py-1.5 rounded-full text-sm font-semibold hover:bg-zinc-200 transition-colors whitespace-nowrap"
                    >
                      <LogIn className="w-4 h-4" />
                      {isLoginLoading ? 'Checking...' : 'Unlock'}
                    </button>
                  </div>
                  {loginError && (
                    <span className="text-[11px] leading-4 text-red-400 text-right w-full">
                      {loginError}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </nav>
      )}

      <main className={`${(!isFullscreen && !isTVMode) ? 'pt-24' : 'pt-0'} pb-12 px-6 max-w-7xl mx-auto min-h-screen flex flex-col justify-center`}>
        <AnimatePresence mode="wait">
          {(isTVMode || view === 'display') ? (
            <motion.div 
              key="display"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="flex flex-col items-center justify-center min-h-[70vh] text-center"
            >
              {/* Current Wall Clock & Service Duration */}
              <div className="flex flex-col items-center mb-12">
                <div className="text-zinc-500 font-mono text-xs md:text-sm tracking-[0.4em] uppercase mb-3">
                  Current Time
                </div>
                <div className="font-mono tabular-nums text-white bg-white/5 border border-emerald-500/40 rounded-2xl px-6 md:px-10 py-3 md:py-5 text-5xl sm:text-6xl md:text-7xl lg:text-8xl xl:text-9xl tracking-[0.08em] font-black leading-none shadow-[0_0_40px_rgba(16,185,129,0.15)]">
                  {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </div>
                {state.serviceStartTime && activeServiceType && serviceRemaining > 0 && (
                  <div className="mt-4 flex items-center gap-3 text-emerald-500/60 font-mono text-sm tracking-widest uppercase">
                    <span className="opacity-50">SERVICE DURATION:</span>
                    <span className="font-bold">{formatTime(serviceTimeElapsed)}</span>
                  </div>
                )}
              </div>

              {/* Service Type Info */}
              {activeServiceType && state.serviceStartTime && serviceRemaining > 0 && (
                <div className="mb-8 flex flex-col items-center">
                  <span className="text-zinc-500 font-mono text-xs tracking-widest uppercase mb-2">SERVICE TYPE</span>
                  <div className="bg-white/5 border border-white/10 px-6 py-2 rounded-full flex items-center gap-4">
                    <span className="text-emerald-400 font-bold uppercase">{activeServiceType.name}</span>
                    <div className="w-px h-4 bg-white/10" />
                    <span className={`font-mono font-bold ${serviceRemaining < 0 ? 'text-red-500' : 'text-zinc-400'}`}>
                      {serviceRemaining < 0 ? 'TIME OVER: ' : 'SERVICE LEFT: '}
                      {formatTime(serviceRemaining)}
                    </span>
                  </div>
                </div>
              )}

              {/* Active Activity */}
              <div className="mb-2">
                <span className="text-emerald-500 font-mono text-lg tracking-[0.4em] uppercase opacity-70">
                  CURRENTLY PROCEEDING
                </span>
                <h1 className={`text-6xl md:text-8xl font-black tracking-tighter mt-6 uppercase ${isTimeUp ? 'text-red-500' : ''}`}>
                  {isTimeUp ? "TIME IS UP" : (activeItem?.title || "NO ACTIVE ITEM")}
                </h1>
                {activeItem?.speaker && !isTimeUp && (
                  <div className="mt-4 text-emerald-500/60 font-mono text-xl tracking-[0.2em] uppercase">
                    BY: {activeItem.speaker}
                  </div>
                )}
              </div>


              {/* Big Countdown or Service Complete */}
              <div className="mt-4 min-h-[10vw] flex items-center justify-center">
                {serviceComplete ? (
                  <div className="flex flex-col items-center gap-3">
                    <span className="font-mono text-4xl md:text-6xl lg:text-7xl text-emerald-400 font-black tracking-widest uppercase">Service Complete</span>
                    <span className="text-lg text-zinc-400 mt-2">Thank you for worshipping with us!</span>
                  </div>
                ) : showCountdown ? (
                  <div className={`font-mono tabular-nums transition-colors duration-500 ${isTimeUp || isCritical ? 'text-red-500' : 'text-white'}`}>
                    <span className={`text-[18vw] leading-none font-bold ${isFinalTwoMinutes ? 'animate-pulse' : ''}`}>
                      {formatTime(currentRemaining)}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3 text-zinc-600">
                    <span className="font-mono text-lg tracking-[0.3em] uppercase">Timer Ready</span>
                  </div>
                )}
              </div>

              {isCritical && !isTimeUp && (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="mt-12 flex items-center gap-4 text-red-500 bg-red-500/10 px-8 py-4 rounded-full border border-red-500/20"
                >
                  <AlertCircle className="w-8 h-8" />
                  <span className="font-bold text-xl uppercase tracking-[0.3em]">Final Minute Warning</span>
                </motion.div>
              )}

              {/* Fullscreen Toggle for Projection */}
              {!isTVMode && <button 
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="fixed bottom-16 right-8 p-3 bg-white/5 hover:bg-white/10 rounded-full text-zinc-500 hover:text-white transition-all group"
                title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen for Projection"}
              >
                {isFullscreen ? <LayoutDashboard className="w-6 h-6" /> : <Monitor className="w-6 h-6" />}
                <span className="absolute right-full mr-4 top-1/2 -translate-y-1/2 bg-zinc-900 px-3 py-1 rounded text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity">
                  {isFullscreen ? "Show Controls" : "Fullscreen Projection Mode"}
                </span>
              </button>}
            </motion.div>
          ) : view === 'control' ? (
            <motion.div 
              key="control"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="grid grid-cols-1 lg:grid-cols-3 gap-8"
            >
              {!isAdminUnlocked && (
                <div className="lg:col-span-3 flex items-center gap-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl px-6 py-4">
                  <LogIn className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-emerald-400">Admin login required to control the service.</p>
                    <p className="text-xs text-zinc-400 mt-0.5">Click the login panel in the top-right corner to unlock. For public/TV display, use the <span className="text-white font-medium">Display tab</span> (monitor icon).</p>
                  </div>
                </div>
              )}
              {/* Left Column: Timer Controls */}
              <div className="lg:col-span-1 space-y-6">
                {/* Service Selection & Global Timer */}
                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-6">Service Session</h2>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="text-xs text-zinc-500 uppercase mb-1.5 block">Active Service</label>
                      <select
                        disabled={!isAdminUnlocked}
                        value={state.activeServiceTypeId || ''}
                        onChange={(e) => void selectServiceType(e.target.value)}
                        className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">Select Service Type...</option>
                        {serviceTypes.map((type) => (
                          <option key={type.id} value={type.id}>{type.name}</option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between p-4 bg-zinc-950 rounded-xl border border-white/5">
                      <div>
                        <div className="text-xs text-zinc-500 uppercase">Service Time</div>
                        <div className={`text-2xl font-mono font-bold ${serviceRemaining < 0 ? 'text-red-500' : 'text-white'}`}>
                          {formatTime(serviceRemaining)}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        {!state.serviceStartTime ? (
                          <button 
                            disabled={!state.activeServiceTypeId || !isAdminUnlocked}
                            onClick={startService}
                            className="bg-emerald-500 text-black p-2 rounded-lg hover:bg-emerald-400 disabled:opacity-50"
                            title="Start Service Session"
                          >
                            <Play className="w-5 h-5" />
                          </button>
                        ) : (
                          <button 
                            disabled={!isAdminUnlocked}
                            onClick={resetService}
                            className="bg-zinc-800 text-white p-2 rounded-lg hover:bg-zinc-700"
                            title="Reset Service Session"
                          >
                            <RotateCcw className="w-5 h-5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <button
                      disabled={!isAdminUnlocked}
                      onClick={stopAllTimers}
                      className="w-full bg-red-500/15 border border-red-500/30 text-red-400 py-3 rounded-xl font-bold hover:bg-red-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      STOP ALL TIMERS
                    </button>
                  </div>
                </div>

                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-6">Item Timer</h2>
                  
                  <div className="text-center mb-8">
                    <div className="text-5xl font-mono font-bold mb-2">
                      {formatTime(currentRemaining)}
                    </div>
                    <div className="text-emerald-500 text-sm font-bold uppercase tracking-widest">
                      {activeItem?.title || "Select an item"}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <button 
                      disabled={!activeItem || !isAdminUnlocked}
                      onClick={toggleTimer}
                      className={`flex items-center justify-center gap-2 py-4 rounded-xl font-bold transition-all ${
                        state.status === 'running' 
                        ? 'bg-zinc-800 text-white hover:bg-zinc-700' 
                        : 'bg-emerald-500 text-black hover:bg-emerald-400'
                      } disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-emerald-500/10`}
                    >
                      {state.status === 'running' ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                      {state.status === 'running' ? 'PAUSE' : 'START'}
                    </button>
                    <button 
                      disabled={!activeItem || !isAdminUnlocked}
                      onClick={resetTimer}
                      className="flex items-center justify-center gap-2 py-4 rounded-xl font-bold bg-zinc-800 text-white hover:bg-zinc-700 disabled:opacity-50"
                    >
                      <RotateCcw className="w-5 h-5" />
                      RESET
                    </button>
                  </div>
                </div>

                {/* Quick Start Combo Box */}
                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-4">Quick Start by Number</h2>
                  <select 
                    disabled={!isAdminUnlocked}
                    onChange={(e) => quickStartByNumber(parseInt(e.target.value))}
                    className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500 appearance-none cursor-pointer"
                    defaultValue=""
                  >
                    <option value="" disabled>Select Item Number...</option>
                    {items.map((_, i) => (
                      <option key={i} value={i + 1}>Item #{i + 1}: {items[i].title}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Right Column: Order of Service Preview */}
              <div className="lg:col-span-2">
                <div className="bg-zinc-900 border border-white/5 rounded-2xl overflow-hidden">
                  <div className="p-6 border-b border-white/5 flex items-center justify-between">
                    <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest">Live Order</h2>
                    <div className="flex gap-2">
                      <span className="text-xs bg-emerald-500/10 text-emerald-500 px-2 py-1 rounded font-bold">LIVE</span>
                      <span className="text-xs bg-white/5 px-2 py-1 rounded text-zinc-400">{items.length} ITEMS</span>
                    </div>
                  </div>
                  
                  <div className="divide-y divide-white/5 max-h-[60vh] overflow-y-auto">
                    {items.map((item, index) => (
                      <div 
                        key={item.id}
                        className={`group flex items-center gap-4 p-5 hover:bg-white/5 transition-colors ${state.activeItemId === item.id ? 'bg-emerald-500/10 border-l-4 border-emerald-500' : 'border-l-4 border-transparent'}`}
                      >
                        <div className="w-8 text-zinc-600 font-mono text-sm">{index + 1}</div>
                        <div className="flex-1">
                          <h3 className={`font-bold uppercase tracking-tight text-lg ${state.activeItemId === item.id ? 'text-emerald-400' : 'text-white'}`}>
                            {item.title}
                          </h3>
                          <div className="flex items-center gap-3 mt-1">
                            <span className="text-xs text-zinc-500 flex items-center gap-1">
                              <Clock className="w-3 h-3" /> {item.duration}m
                            </span>
                            {item.speaker && (
                              <span className="text-xs text-emerald-500/60 font-mono uppercase tracking-wider">
                                • {item.speaker}
                              </span>
                            )}
                            {state.activeItemId === item.id && (
                              <span className="text-[10px] bg-emerald-500 text-black px-1.5 py-0.5 rounded font-black animate-pulse">ACTIVE</span>
                            )}
                          </div>
                        </div>
                        
                        <button 
                          disabled={!isAdminUnlocked}
                          onClick={() => selectItem(item.id)}
                          className={`p-3 rounded-xl transition-all disabled:opacity-30 disabled:cursor-not-allowed ${state.activeItemId === item.id ? 'bg-emerald-500 text-black' : 'bg-white/5 text-zinc-400 hover:text-white hover:bg-white/10'}`}
                          title="Select for Timer"
                        >
                          <Play className="w-5 h-5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          ) : view === 'history' ? (
            <motion.div
              key="history"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="space-y-8"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-4xl font-black tracking-tight">SERVICE HISTORY</h1>
                  <p className="text-zinc-500 mt-2">Activity logs and timestamps for all services.</p>
                </div>
                <button 
                  onClick={exportLogsCSV}
                  className="flex items-center gap-2 bg-emerald-500 text-black px-6 py-3 rounded-xl font-bold hover:bg-emerald-400 transition-all shadow-lg shadow-emerald-500/20"
                >
                  <Download className="w-5 h-5" />
                  EXPORT CSV
                </button>
              </div>

              <div className="bg-zinc-900 border border-white/5 rounded-2xl overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-white/5 border-b border-white/5">
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">Date</th>
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">Service</th>
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">Activity</th>
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">Speaker</th>
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">Start</th>
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">End</th>
                      <th className="px-6 py-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {logs.map((log) => (
                      <tr key={log.id} className="hover:bg-white/5 transition-colors">
                        <td className="px-6 py-4 font-mono text-sm text-zinc-400">
                          {new Date(log.date).toLocaleDateString()}
                        </td>
                        <td className="px-6 py-4 font-bold text-emerald-400 uppercase text-sm">
                          {log.serviceType}
                        </td>
                        <td className="px-6 py-4 font-bold uppercase">
                          {log.activityName}
                        </td>
                        <td className="px-6 py-4 text-sm text-zinc-400">
                          {log.speaker || '-'}
                        </td>
                        <td className="px-6 py-4 font-mono text-sm">
                          {new Date(log.startTime).toLocaleTimeString()}
                        </td>
                        <td className="px-6 py-4 font-mono text-sm">
                          {new Date(log.endTime).toLocaleTimeString()}
                        </td>
                        <td className="px-6 py-4 font-mono text-sm text-zinc-400">
                          {Math.floor(log.durationSeconds / 60)}m {log.durationSeconds % 60}s
                        </td>
                      </tr>
                    ))}
                    {logs.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-6 py-12 text-center text-zinc-500 italic">
                          No history logs found yet. Start a service to begin recording.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </motion.div>
          ) : (
            <motion.div 
              key="setup"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="grid grid-cols-1 lg:grid-cols-3 gap-8"
            >
              {/* Left Column: Add New Item & Service Types */}
              <div className="lg:col-span-1 space-y-6">
                {/* Service Types Management */}
                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-6">Service Types</h2>
                  
                  <div className="space-y-4 mb-6">
                    {serviceTypes.map(type => (
                      <div 
                        key={type.id} 
                        className={`flex items-center justify-between p-3 rounded-xl border group transition-all ${state.activeServiceTypeId === type.id ? 'bg-emerald-500/10 border-emerald-500' : 'bg-zinc-950 border-white/5'}`}
                      >
                        <div>
                          <div className={`font-bold text-sm ${state.activeServiceTypeId === type.id ? 'text-emerald-400' : 'text-white'}`}>{type.name}</div>
                          <div className="text-[10px] text-zinc-500 font-mono uppercase tracking-widest">
                            {type.startTime} — {type.endTime} ({type.duration}m)
                          </div>
                        </div>
                        <button 
                          onClick={() => deleteServiceType(type.id)}
                          className="p-2 text-zinc-600 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3 pt-4 border-t border-white/5">
                    <select
                      value={selectedServiceTypeOption}
                      onChange={(e) => {
                        const nextValue = e.target.value;
                        setSelectedServiceTypeOption(nextValue);
                        setNewServiceTypeName(nextValue);
                        setServiceTypeMessage(null);
                      }}
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">Select a service type...</option>
                      {serviceTypeOptions.map((name) => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                    </select>
                    <input 
                      type="text" 
                      value={newServiceTypeName}
                      onChange={(e) => {
                        const nextValue = e.target.value;
                        setNewServiceTypeName(nextValue);
                        const matchedOption = serviceTypeOptions.find((name) => name.toLowerCase() === nextValue.trim().toLowerCase()) || '';
                        setSelectedServiceTypeOption(matchedOption);
                        setServiceTypeMessage(null);
                      }}
                      placeholder="Or type a custom service type"
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-emerald-500"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button 
                        onClick={() => setActivePicker({
                          type: 'time',
                          title: 'Set Start Time',
                          onConfirm: (val) => setNewServiceTypeStart(val)
                        })}
                        className="bg-zinc-950 border border-white/10 rounded-xl px-4 py-2 text-sm text-left flex flex-col"
                      >
                        <span className="text-[10px] text-zinc-500 uppercase">Start Time</span>
                        <span className="font-mono font-bold">{newServiceTypeStart}</span>
                      </button>
                      <button 
                        onClick={() => setActivePicker({
                          type: 'time',
                          title: 'Set End Time',
                          onConfirm: (val) => setNewServiceTypeEnd(val)
                        })}
                        className="bg-zinc-950 border border-white/10 rounded-xl px-4 py-2 text-sm text-left flex flex-col"
                      >
                        <span className="text-[10px] text-zinc-500 uppercase">End Time</span>
                        <span className="font-mono font-bold">{newServiceTypeEnd}</span>
                      </button>
                    </div>

                    <button 
                      onClick={() => setActivePicker({
                        type: 'duration',
                        title: 'Set Total Duration',
                        onConfirm: (val) => setNewServiceTypeDuration(parseInt(val))
                      })}
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-2 text-sm text-left flex flex-col"
                    >
                      <span className="text-[10px] text-zinc-500 uppercase">Total Duration</span>
                      <span className="font-mono font-bold">{newServiceTypeDuration} Minutes</span>
                    </button>
                    <button 
                      onClick={addServiceType}
                      disabled={!isAdminUnlocked}
                      className="w-full bg-white text-black font-bold py-2 rounded-xl hover:bg-zinc-200 transition-colors text-sm"
                    >
                      ADD SERVICE TYPE
                    </button>
                    {serviceTypeMessage && (
                      <div className={`text-xs ${serviceTypeMessage.includes('added') ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {serviceTypeMessage}
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-6">Add New Item</h2>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="text-xs text-zinc-500 uppercase mb-1.5 block font-bold">Common Items (Combo Box)</label>
                      <select 
                        onChange={(e) => setNewItemTitle(e.target.value)}
                        className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-2.5 focus:outline-none focus:border-emerald-500 mb-2"
                        value={newItemTitle}
                      >
                        <option value="">-- Select or type below --</option>
                        {commonItems.map(item => (
                          <option key={item.id} value={item.title}>{item.title}</option>
                        ))}
                      </select>
                      <input 
                        type="text" 
                        value={newItemTitle}
                        onChange={(e) => setNewItemTitle(e.target.value)}
                        placeholder="Or type custom title..."
                        className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-zinc-500 uppercase mb-1.5 block font-bold">Speaker / Lead</label>
                      <input 
                        type="text" 
                        value={newItemSpeaker}
                        onChange={(e) => setNewItemSpeaker(e.target.value)}
                        placeholder="Name of speaker..."
                        className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-zinc-500 uppercase mb-1.5 block font-bold">Duration (Minutes)</label>
                      <button 
                        onClick={() => setActivePicker({
                          type: 'duration',
                          title: 'Set Item Duration',
                          onConfirm: (val) => setNewItemDuration(parseInt(val))
                        })}
                        className="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-left flex flex-col"
                      >
                        <span className="font-mono font-bold">{newItemDuration} Minutes</span>
                      </button>
                    </div>
                    <button 
                      onClick={addItem}
                      className="w-full bg-emerald-500 text-black font-black py-4 rounded-xl hover:bg-emerald-400 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
                    >
                      <Plus className="w-5 h-5" />
                      ADD TO ORDER
                    </button>
                  </div>
                </div>

                {/* System Settings */}
                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-6">System Settings</h2>
                  <div className="space-y-4">
                    <div>
                      <label className="text-xs text-zinc-500 uppercase mb-1.5 block font-bold">Timer Display Threshold</label>
                      <div className="flex items-center gap-3">
                        <input 
                          type="range" 
                          min="30" 
                          max="600" 
                          step="30"
                          value={state.timerThreshold || 120}
                          onChange={(e) => updateServiceState({ timerThreshold: parseInt(e.target.value) })}
                          className="flex-1 accent-emerald-500"
                        />
                        <span className="font-mono font-bold text-emerald-400 w-16 text-right">
                          {Math.floor((state.timerThreshold || 120) / 60)}m
                        </span>
                      </div>
                      <p className="text-[10px] text-zinc-600 mt-2 uppercase">
                        Timer will only appear on projection when less than this time remains.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Change Passwords — master admin only */}
                {adminRole === 'master' && (
                  <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                    <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-4">Society Passwords</h2>
                    {passwordChangeSuccess && (
                      <p className="text-xs text-emerald-400 mb-3">{passwordChangeSuccess}</p>
                    )}
                    <div className="space-y-3">
                      {[...availableSocieties.map(s => ({ key: s, label: s })), { key: '__master__', label: 'Super Master' }].map(({ key, label }) => (
                        <div key={key}>
                          {changingPasswordSociety === key ? (
                            <div className="bg-white/5 rounded-xl p-4 space-y-3">
                              <p className="text-xs text-zinc-400 uppercase tracking-widest font-mono">{label}</p>
                              <input
                                type="password"
                                value={newPasswordInput}
                                onChange={(e) => { setNewPasswordInput(e.target.value); setPasswordChangeError(null); }}
                                placeholder="New password"
                                className="w-full bg-zinc-950 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                              />
                              <input
                                type="password"
                                value={newPasswordConfirm}
                                onChange={(e) => { setNewPasswordConfirm(e.target.value); setPasswordChangeError(null); }}
                                placeholder="Confirm password"
                                className="w-full bg-zinc-950 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                              />
                              {passwordChangeError && (
                                <p className="text-xs text-red-400">{passwordChangeError}</p>
                              )}
                              <div className="flex gap-2">
                                <button
                                  onClick={() => void handleChangePassword(key)}
                                  disabled={passwordChangeSaving}
                                  className="flex-1 bg-emerald-500 text-black px-3 py-2 rounded-lg text-xs font-bold hover:bg-emerald-400 transition-colors disabled:opacity-50"
                                >
                                  {passwordChangeSaving ? 'Saving…' : 'Save'}
                                </button>
                                <button
                                  onClick={() => { setChangingPasswordSociety(null); setNewPasswordInput(''); setNewPasswordConfirm(''); setPasswordChangeError(null); }}
                                  className="px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between bg-white/5 rounded-xl px-4 py-3">
                              <span className="text-sm font-medium">
                                {label}
                                {passwordOverrides[key] && (
                                  <span className="ml-2 text-[10px] text-emerald-500 uppercase tracking-widest">custom</span>
                                )}
                              </span>
                              <button
                                onClick={() => { setChangingPasswordSociety(key); setNewPasswordInput(''); setNewPasswordConfirm(''); setPasswordChangeError(null); }}
                                className="text-xs text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-lg transition-colors"
                              >
                                Change
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Common Items Management */}
                <div className="bg-zinc-900 border border-white/5 rounded-2xl p-6">
                  <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest mb-6">Manage Common Items</h2>
                  <div className="space-y-4">
                    <button
                      onClick={async () => { await seedCommonItems(); }}
                      className="mb-2 bg-emerald-500 text-black px-4 py-2 rounded-lg font-bold hover:bg-emerald-400 transition-colors text-xs uppercase tracking-widest"
                    >
                      Re-seed Common Items
                    </button>
                    <div className="flex gap-2">
                      <input 
                        type="text" 
                        value={newCommonItemTitle}
                        onChange={(e) => setNewCommonItemTitle(e.target.value)}
                        placeholder="New common item..."
                        className="flex-1 bg-zinc-950 border border-white/10 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-emerald-500"
                      />
                      <button 
                        onClick={addCommonItem}
                        className="bg-white text-black p-2 rounded-xl hover:bg-zinc-200 transition-colors"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-2 pr-2 custom-scrollbar">
                      {commonItems.map(item => (
                        <div key={item.id} className="flex items-center justify-between bg-white/5 px-3 py-2 rounded-lg group">
                          <span className="text-sm uppercase font-medium">{item.title}</span>
                          <button 
                            onClick={() => deleteCommonItem(item.id)}
                            className="text-zinc-600 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Manage Order & Times */}
              <div className="lg:col-span-2">
                <div className="bg-zinc-900 border border-white/5 rounded-2xl overflow-hidden">
                  <div className="p-6 border-b border-white/5 flex items-center justify-between bg-white/2">
                    <h2 className="text-sm font-mono text-zinc-500 uppercase tracking-widest">Setup Order of Service</h2>
                    <span className="text-xs text-zinc-500">Drag & Drop coming soon • Use arrows to reorder</span>
                  </div>
                  
                  <div className="divide-y divide-white/5">
                    {items.map((item, index) => (
                      <div 
                        key={item.id}
                        className={`flex items-center gap-4 p-5 hover:bg-white/5 transition-colors group border-l-4 ${state.activeItemId === item.id ? 'bg-emerald-500/5 border-emerald-500' : 'border-transparent'}`}
                      >
                        <div className="flex flex-col items-center gap-1 w-8">
                          <button 
                            disabled={index === 0}
                            onClick={() => moveItem(index, 'up')}
                            className="p-1 hover:text-emerald-500 disabled:opacity-20"
                          >
                            <ChevronUp className="w-4 h-4" />
                          </button>
                          <span className="text-xs font-mono text-zinc-600">{index + 1}</span>
                          <button 
                            disabled={index === items.length - 1}
                            onClick={() => moveItem(index, 'down')}
                            className="p-1 hover:text-emerald-500 disabled:opacity-20"
                          >
                            <ChevronDown className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex-1">
                          <input 
                            type="text"
                            value={item.title}
                            onChange={(e) => updateDoc(scopeDoc('service_items', item.id), { title: e.target.value })}
                            className={`bg-transparent border-none font-bold uppercase tracking-tight text-lg focus:ring-0 w-full p-0 ${state.activeItemId === item.id ? 'text-emerald-400' : 'text-white'}`}
                          />
                          <div className="flex items-center gap-4 mt-2">
                            <div className="flex items-center gap-2 bg-zinc-950 border border-white/5 rounded-lg px-3 py-1">
                              <Clock className="w-3 h-3 text-zinc-500" />
                              <input 
                                type="number"
                                value={item.duration}
                                onChange={(e) => updateItemDuration(item.id, parseInt(e.target.value))}
                                className="bg-transparent border-none w-12 p-0 text-sm focus:ring-0 font-mono"
                              />
                              <span className="text-[10px] text-zinc-600 uppercase">mins</span>
                            </div>
                            <div className="flex items-center gap-2 bg-zinc-950 border border-white/5 rounded-lg px-3 py-1 flex-1">
                              <span className="text-[10px] text-zinc-600 uppercase">Speaker:</span>
                              <input 
                                type="text"
                                value={item.speaker || ''}
                                onChange={(e) => updateDoc(scopeDoc('service_items', item.id), { speaker: e.target.value })}
                                placeholder="Add speaker..."
                                className="bg-transparent border-none flex-1 p-0 text-sm focus:ring-0 font-mono"
                              />
                            </div>
                            {state.activeItemId === item.id && (
                              <span className="text-[10px] bg-emerald-500 text-black px-1.5 py-0.5 rounded font-black animate-pulse">ACTIVE</span>
                            )}
                          </div>
                        </div>

                        <button 
                          onClick={() => deleteItem(item.id)}
                          className="p-3 text-zinc-600 hover:text-red-500 hover:bg-red-500/10 rounded-xl transition-all opacity-0 group-hover:opacity-100"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {items.length === 0 && (
                    <div className="p-20 text-center text-zinc-600">
                      <LayoutDashboard className="w-12 h-12 mx-auto mb-4 opacity-20" />
                      <p>No items in the order of service yet.</p>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Footer Info */}
      {!isFullscreen && !isTVMode && (
        <footer className="fixed bottom-0 left-0 right-0 h-12 border-t border-white/5 bg-zinc-950/80 backdrop-blur-md flex items-center justify-between px-6 text-[10px] text-zinc-600 uppercase tracking-[0.2em]">
          <div>System Status: Operational</div>
          <div className="flex gap-6">
            <span>{currentTime.toDateString()}</span>
            <span>Church Service Management v1.0</span>
          </div>
        </footer>
      )}

      {!isTVMode && <OfflineNotice />}
      {!isFullscreen && !isTVMode && view === 'display' && <InstallPrompt society={selectedSociety} />}

      {/* Global Time Picker Overlay */}
      <TimePicker 
        isOpen={!!activePicker}
        onClose={() => setActivePicker(null)}
        onConfirm={activePicker?.onConfirm || (() => {})}
        title={activePicker?.title || ''}
        type={activePicker?.type || 'duration'}
      />
    </div>
  );
}

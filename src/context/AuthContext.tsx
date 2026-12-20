import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
// Type-only import — stripped at build time, no runtime firebase dependency.
import type { User } from 'firebase/auth';
import { ensureAudienceCounterAndIncrement } from '../services/statsService';

export type UserRole  = 'user' | 'admin';

export interface UserProfile {
  displayName:     string;
  email:           string;
  phone:           string;
  preferredContact?: string[];   // multiselect: ['whatsapp', 'telegram'] — source of truth for contact method
  birthday?:         string;     // 'YYYY-MM-DD'
  // Legacy full profile URL — no longer written, kept only as a fallback source for instagramUsername.
  socialLink?:     string;
  instagramUsername?: string;
  facebookLinked?: boolean;
  photoURL?:       string;
  provider?:       'email' | 'google' | 'facebook';
  language?:       'ru' | 'fr';
  notifications:   boolean;
  role:            UserRole;
}

interface AuthContextType {
  user:             User | null;
  userProfile:      UserProfile | null;
  loading:          boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail:  (email: string, password: string) => Promise<void>;
  signUpWithEmail:  (email: string, password: string, name: string) => Promise<void>;
  logout:           () => Promise<void>;
  resetPassword:    (email: string) => Promise<void>;
  saveProfile:      (data: Partial<UserProfile>) => Promise<void>;
  linkFacebook:     () => Promise<{ name?: string; birthday?: string }>;
  clearBadSocialLink: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

// Firebase is loaded lazily after first paint to keep it out of the critical JS path.
// The 344KB firebase chunk becomes an async dependency instead of a synchronous one,
// which allows the main bundle to execute without waiting for Firebase to download.
type FirebaseConfig = typeof import('../firebase/config');
let _config: Promise<FirebaseConfig> | null = null;
// Уже загруженный модуль. Нужен входу через Google: попап должен открыться
// в том же синхронном обработчике клика. Любой await до signInWithPopup
// (даже на готовом промисе) рискует потерять «жест пользователя», и Safari
// на iPhone блокирует окно как непрошеное.
let _loaded: FirebaseConfig | null = null;

function loadFirebase(): Promise<FirebaseConfig> {
  return (_config ??= import('../firebase/config').then(m => (_loaded = m)));
}

function defaultProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    displayName: '', email: '', phone: '',
    birthday: '',
    facebookLinked: false,
    language: getStoredProfileLanguage(),
    notifications: true, role: 'user',
    ...overrides,
  };
}

function getStoredProfileLanguage(): UserProfile['language'] {
  if (typeof window === 'undefined') return 'ru';
  return localStorage.getItem('lang') === 'FR' ? 'fr' : 'ru';
}

// Не пишем в Firestore пустые/неинформативные значения — поле либо несёт
// реальные данные, либо отсутствует в документе вовсе.
function pruneEmpty<T extends Record<string, unknown>>(data: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    result[key] = value;
  }
  return result as Partial<T>;
}

function resolveProvider(firebaseUser: User): UserProfile['provider'] {
  const pid = firebaseUser.providerData[0]?.providerId;
  return pid === 'google.com' ? 'google' : 'email';
}

async function upsertProfile(uid: string, data: Partial<UserProfile> & Record<string, unknown>) {
  const { db, doc, setDoc, serverTimestamp } = await loadFirebase();
  await setDoc(
    doc(db, 'users', uid),
    { ...pruneEmpty(data), updatedAt: serverTimestamp() },
    { merge: true },
  );
}

async function ensureUserDocument(firebaseUser: User): Promise<UserProfile> {
  const { db, doc, getDoc, setDoc, serverTimestamp } = await loadFirebase();
  const ref  = doc(db, 'users', firebaseUser.uid);
  const snap = await getDoc(ref);

  if (snap.exists()) {
    const existing = snap.data() as UserProfile;
    const updates: Record<string, unknown> = { lastLoginAt: serverTimestamp() };
    if (!existing.photoURL && firebaseUser.photoURL) updates.photoURL  = firebaseUser.photoURL;
    if (!existing.provider)                          updates.provider   = resolveProvider(firebaseUser);
    if (!existing.language)                          updates.language   = getStoredProfileLanguage();
    // Отметку входа НЕ ждём: setDoc отвечает только после подтверждения сервера, и на
    // слабой сети (или при обрыве) спиннер админки, сканера и кабинета висел бы секундами.
    // Профиль уже прочитан — запись догонит сама, сбой отметки не критичен.
    void setDoc(ref, { ...updates, updatedAt: serverTimestamp() }, { merge: true })
      .catch((e: unknown) => console.warn('[auth] lastLoginAt not saved:', (e as Error)?.name));
    return { ...existing, ...(updates.language ? { language: updates.language as UserProfile['language'] } : {}) };
  }

  const profile = defaultProfile({
    displayName: firebaseUser.displayName ?? '',
    email:       firebaseUser.email ?? '',
    photoURL:    firebaseUser.photoURL ?? undefined,
    provider:    resolveProvider(firebaseUser),
  });
  // Создание профиля ждём не дольше 8 с: запись остаётся в очереди Firestore и дойдёт
  // сама, а страница не должна зависеть от медленного ответа сервера.
  await Promise.race([
    upsertProfile(firebaseUser.uid, {
      ...profile,
      createdAt:   serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    }),
    new Promise<void>(resolve => setTimeout(resolve, 8000)),
  ]);
  // Один вызов на созданный профиль. Сервер дополнительно защищён отметкой
  // audienceCounted/{uid}, поэтому повтор счётчик не увеличит.
  void ensureAudienceCounterAndIncrement(() => firebaseUser.getIdToken());
  return profile;
}

// Один запрос профиля на пользователя за раз. При входе профиль нужен и
// onAuthStateChanged, и самому обработчику входа — раньше каждый делал свои
// getDoc + setDoc, и новый пользователь создавался двумя гонящимися записями.
const profileRequests = new Map<string, Promise<UserProfile>>();

function loadUserProfile(firebaseUser: User): Promise<UserProfile> {
  const pending = profileRequests.get(firebaseUser.uid);
  if (pending) return pending;
  const request = ensureUserDocument(firebaseUser)
    .finally(() => profileRequests.delete(firebaseUser.uid));
  profileRequests.set(firebaseUser.uid, request);
  return request;
}

function parseFbBirthday(fb: string): string {
  const parts = fb.split('/');
  if (parts.length === 3) return `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
  return '';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user,        setUser]        = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading,     setLoading]     = useState(true);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let mounted = true;

    loadFirebase().then(({ auth, onAuthStateChanged }) => {
      if (!mounted) return;
      unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
        if (!mounted) return;
        setUser(firebaseUser);
        if (firebaseUser) {
          try {
            const profile = await loadUserProfile(firebaseUser);
            if (mounted) setUserProfile(profile);
          } catch (e) {
            // Профиль не загрузился — остаёмся без него, но не подвешиваем приложение.
            console.error('[auth] failed to load user profile:', (e as Error)?.name);
            if (mounted) setUserProfile(null);
          }
        } else {
          setUserProfile(null);
        }
        if (mounted) setLoading(false);
      });
    }).catch((e: unknown) => {
      // Firebase не загрузился (обрыв сети, блокировщик, устаревший чанк).
      // Без этого catch loading навсегда остаётся true и страницы админки
      // и проверки билетов показывают вечный спиннер.
      console.error('[auth] Firebase failed to load:', (e as Error)?.name ?? 'unknown');
      if (mounted) { setUser(null); setUserProfile(null); setLoading(false); }
    });

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  // Старые документы users/{uid} могут содержать поля, которых больше нет в
  // UserProfile (birthdayFromFb, phoneMessenger, phoneVerified) — реальной
  // миграции не делаем, просто стираем их при первом же обычном сохранении.
  async function saveProfile(data: Partial<UserProfile>) {
    if (!user) return;
    const { deleteField } = await loadFirebase();
    const merged = { ...(userProfile ?? defaultProfile()), ...data } as UserProfile;

    const cleanup: Record<string, unknown> = {
      birthdayFromFb: deleteField(),
      phoneMessenger: deleteField(),
      phoneVerified:  deleteField(),
    };
    const socialLinkStale = !merged.socialLink || !!merged.instagramUsername;
    if (socialLinkStale) cleanup.socialLink = deleteField();

    await upsertProfile(user.uid, { ...data, ...cleanup });
    setUserProfile(prev => {
      if (!prev) return defaultProfile(data);
      const next: UserProfile = { ...prev, ...data };
      if (socialLinkStale) next.socialLink = undefined;
      return next;
    });
  }

  // Вход через Google — стандартные scope Firebase (openid, email, profile):
  // имя, e-mail, аватар. Дату рождения и телефон у Google не запрашиваем —
  // это отдельные чувствительные scope People API с экраном согласия и
  // проверкой приложения, а сайту они не нужны.
  async function signInWithGoogle() {
    const fb = _loaded ?? await loadFirebase();
    const provider = new fb.GoogleAuthProvider();
    // Выбор аккаунта каждый раз: на семейном устройстве легко забронировать
    // не на тот e-mail, а билет уходит именно на него.
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await fb.signInWithPopup(fb.auth, provider);
    // Окно входа закрывается сразу после ответа Google, не дожидаясь Firestore:
    // профиль догружается тем же запросом, что и в onAuthStateChanged.
    setUser(result.user);
    loadUserProfile(result.user)
      .then(setUserProfile)
      .catch(e => console.error('[auth] failed to load user profile:', (e as Error)?.name));
  }

  async function signInWithEmail(email: string, password: string) {
    const { auth, signInWithEmailAndPassword } = await loadFirebase();
    const result  = await signInWithEmailAndPassword(auth, email, password);
    const profile = await loadUserProfile(result.user);
    setUserProfile(profile);
  }

  async function signUpWithEmail(email: string, password: string, name: string) {
    const { auth, createUserWithEmailAndPassword, firebaseUpdateProfile } = await loadFirebase();
    const result = await createUserWithEmailAndPassword(auth, email, password);
    await firebaseUpdateProfile(result.user, { displayName: name });
    const profile = defaultProfile({ displayName: name, email, provider: 'email' });
    await upsertProfile(result.user.uid, {
      ...profile,
      createdAt:   (await loadFirebase()).serverTimestamp(),
      lastLoginAt: (await loadFirebase()).serverTimestamp(),
    });
    // Счётчик зрителей увеличивает ТОЛЬКО ensureUserDocument — единственная точка
    // вызова. Раньше инкремент шёл и отсюда, и из onAuthStateChanged, который не
    // успевал увидеть только что созданный профиль, и один пользователь давал +2.
    setUserProfile(profile);
  }

  async function logout() {
    const { auth, firebaseSignOut } = await loadFirebase();
    await firebaseSignOut(auth);
  }

  async function resetPassword(email: string) {
    const { auth, sendPasswordResetEmail } = await loadFirebase();
    await sendPasswordResetEmail(auth, email);
  }

  // Старый баг: Facebook access token иногда сохранялся как socialLink.
  // deleteField() реально убирает поле из документа, а не оставляет пустую строку.
  async function clearBadSocialLink() {
    if (!user) return;
    const { db, doc, setDoc, deleteField, serverTimestamp } = await loadFirebase();
    await setDoc(
      doc(db, 'users', user.uid),
      { socialLink: deleteField(), updatedAt: serverTimestamp() },
      { merge: true },
    );
    setUserProfile(prev => (prev ? { ...prev, socialLink: undefined } : prev));
  }

  async function linkFacebook(): Promise<{ name?: string; birthday?: string }> {
    if (!user) throw new Error('Not authenticated');

    const { FacebookAuthProvider, linkWithPopup } = await loadFirebase();
    const fbProvider = new FacebookAuthProvider();
    fbProvider.addScope('user_birthday');
    fbProvider.addScope('public_profile');

    const result      = await linkWithPopup(user, fbProvider);
    const credential  = FacebookAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;

    let fbName:     string | undefined;
    let fbBirthday: string | undefined;

    if (accessToken) {
      try {
        const resp = await fetch(
          `https://graph.facebook.com/me?fields=name,birthday&access_token=${accessToken}`
        );
        if (resp.ok) {
          const data = await resp.json() as { name?: string; birthday?: string };
          fbName = data.name;
          if (data.birthday) fbBirthday = parseFbBirthday(data.birthday);
        }
      } catch {
        // Graph API недоступен — продолжаем без даты рождения
      }
    }

    const updates: Partial<UserProfile> = { facebookLinked: true };

    const resolvedName = fbName ?? result.user.displayName ?? undefined;
    if (resolvedName) updates.displayName   = resolvedName;
    if (fbBirthday)   updates.birthday      = fbBirthday;

    if (resolvedName && !user.displayName) {
      const { firebaseUpdateProfile } = await loadFirebase();
      await firebaseUpdateProfile(user, { displayName: resolvedName });
    }

    await saveProfile(updates);

    const currentSocial = userProfile?.socialLink ?? '';
    if (currentSocial.startsWith('https://facebook.com/EAA')) {
      await clearBadSocialLink();
    }

    return { name: resolvedName, birthday: fbBirthday };
  }

  return (
    <AuthContext.Provider value={{
      user, userProfile, loading,
      signInWithGoogle, signInWithEmail, signUpWithEmail,
      logout, resetPassword, saveProfile,
      linkFacebook, clearBadSocialLink,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

import React, { createContext, useContext, useState, useEffect } from 'react';
import { User, Role, Student, Teacher } from '../types';
import { INITIAL_USERS, SUPERVISOR_UID, TECH_SUPPORT_UID } from '../data/mockData';
import { repository, subscribeToDataChanges } from '../services/storageService';
import { auth, db } from '../lib/firebase';
import { reportAppError } from '../services/errorLogger';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged, User as FirebaseAuthUser } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';

interface AuthContextType {
  currentUser: User | null;
  login: (email: string, pass: string) => Promise<{ success: boolean; message?: string }>;
  logout: () => Promise<void>;
  switchUser: (role: Role, specificUserId?: string) => void;
  switchTeacherCircle: (circleId: string) => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_STORAGE_KEY = 'tartil_auth_user_v2';

const createSupervisorUser = (email?: string, id?: string): User => ({
  id: id || SUPERVISOR_UID,
  email: email || '',
  name: 'مدير المجمع',
  role: 'supervisor',
  createdAt: '2026-10-28T00:00:00Z',
});

const createTechSupportUser = (email?: string, id?: string): User => ({
  id: id || TECH_SUPPORT_UID,
  email: email || '',
  name: 'المهندس بسيل',
  role: 'admin',
  createdAt: '2026-10-28T00:00:00Z',
});

const normalizeLoadedUser = (raw: User, uid: string, fallbackEmail?: string): User => {
  const email = fallbackEmail || raw.email || '';
  if (raw.role === 'student') {
    const resolvedStudentId = raw.studentId || raw.id || uid;
    return {
      ...raw,
      id: raw.id || uid,
      studentId: resolvedStudentId,
      email,
    };
  }
  return {
    ...raw,
    id: raw.id || uid,
    email,
  };
};

async function resolveFirebaseUserProfile(
  firebaseUser: FirebaseAuthUser,
  options?: { syncUserDoc?: boolean; fallbackEmail?: string }
): Promise<User | null> {
  const uid = firebaseUser.uid;
  const effectiveEmail = firebaseUser.email || options?.fallbackEmail || '';
  const shouldSyncDoc = Boolean(options?.syncUserDoc);

  if (uid === SUPERVISOR_UID) {
    const supervisor = createSupervisorUser(effectiveEmail || undefined, uid);
    if (shouldSyncDoc) {
      try {
        await setDoc(doc(db, 'users', SUPERVISOR_UID), { ...supervisor, uid: SUPERVISOR_UID }, { merge: true });
      } catch {
        // Ignore
      }
    }
    return supervisor;
  }

  if (uid === TECH_SUPPORT_UID) {
    const techSupport = createTechSupportUser(effectiveEmail || undefined, uid);
    if (shouldSyncDoc) {
      try {
        await setDoc(doc(db, 'users', TECH_SUPPORT_UID), { ...techSupport, uid: TECH_SUPPORT_UID }, { merge: true });
      } catch {
        // Ignore
      }
    }
    return techSupport;
  }

  // 1. Always check Firestore users/{uid} first so admin edits to name/circle are authoritative
  try {
    const userDoc = await getDoc(doc(db, 'users', uid));
    if (userDoc.exists()) {
      return normalizeLoadedUser(userDoc.data() as User, uid, effectiveEmail);
    }
  } catch (e: any) {
    if (e?.code !== 'permission-denied') {
      console.warn('Firestore user fetch notice:', e);
    }
  }

  // 2. Fallback: Check students/{uid} directly (permitted for own UID) and self-heal users/{uid}
  try {
    const studentDoc = await getDoc(doc(db, 'students', uid));
    if (studentDoc.exists()) {
      const s = studentDoc.data() as Student;
      const studentUser: User = {
        id: uid,
        email: effectiveEmail || s.email || '',
        name: s.name || 'طالب',
        role: 'student',
        studentId: s.id || uid,
        circleId: s.circleId,
        createdAt: new Date().toISOString(),
      };
      try {
        await setDoc(
          doc(db, 'users', uid),
          {
            id: uid,
            uid,
            name: studentUser.name,
            ...(studentUser.email ? { email: studentUser.email } : {}),
            role: 'student',
            studentId: studentUser.studentId,
            ...(studentUser.circleId ? { circleId: studentUser.circleId } : {}),
            createdAt: studentUser.createdAt,
          },
          { merge: true }
        );
      } catch {
        // Ignore if rules/offline prevent immediate self-heal write
      }
      return studentUser;
    }
  } catch (e: any) {
    if (e?.code !== 'permission-denied') {
      console.warn('Firestore student fallback fetch notice:', e);
    }
  }

  // 3. Fallback: Check teachers/{uid} directly (permitted for own UID)
  try {
    const teacherDoc = await getDoc(doc(db, 'teachers', uid));
    if (teacherDoc.exists()) {
      const t = teacherDoc.data() as Teacher;
      const teacherUser: User = {
        id: uid,
        email: effectiveEmail || t.email || '',
        name: t.name || 'معلم',
        role: 'teacher',
        circleId: t.circleIds?.[0] || 'circle_othman',
        createdAt: new Date().toISOString(),
      };
      return teacherUser;
    }
  } catch (e: any) {
    if (e?.code !== 'permission-denied') {
      console.warn('Firestore teacher fallback fetch notice:', e);
    }
  }

  // 4. Offline / legacy fallback: INITIAL_USERS seed (only when no Firestore profile doc exists)
  const matchedTeacherUser = INITIAL_USERS.find((u) => u.id === uid && u.role === 'teacher');
  if (matchedTeacherUser) {
    const teacherUser: User = {
      ...matchedTeacherUser,
      email: effectiveEmail || matchedTeacherUser.email,
    };
    if (shouldSyncDoc) {
      try {
        await setDoc(doc(db, 'users', uid), { ...teacherUser, uid }, { merge: true });
      } catch {
        // Ignore
      }
    }
    return teacherUser;
  }

  const matchedStudentUser = INITIAL_USERS.find((u) => u.id === uid && u.role === 'student');
  if (matchedStudentUser) {
    const studentUser: User = {
      ...matchedStudentUser,
      studentId: matchedStudentUser.studentId || uid,
      email: effectiveEmail || matchedStudentUser.email,
    };
    if (shouldSyncDoc) {
      try {
        await setDoc(doc(db, 'users', uid), { ...studentUser, uid }, { merge: true });
      } catch {
        // Ignore
      }
    }
    return studentUser;
  }

  return null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const saved = localStorage.getItem(AUTH_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.role === 'supervisor') {
          parsed.name = 'مدير المجمع';
        }
        if (parsed.role === 'student' && !parsed.studentId && parsed.id) {
          parsed.studentId = parsed.id;
        }
        return parsed;
      }
    } catch (e) {
      console.error('Failed to load session:', e);
    }
    return null;
  });

  // Listen to Firebase Auth state & ensure supervisor, tech support, teacher, and student UIDs are mapped
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        if (firebaseUser.isAnonymous) {
          return;
        }
        const resolved = await resolveFirebaseUserProfile(firebaseUser, { syncUserDoc: false });
        if (resolved) {
          setCurrentUser(resolved);
          repository.setSessionUser(resolved);
        }
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (currentUser) {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(currentUser));
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
    repository.setSessionUser(currentUser);
  }, [currentUser]);

  // Keep header & session user name/circle synced with live Firestore student/teacher record (0 extra reads)
  useEffect(() => {
    if (!currentUser || (currentUser.role !== 'student' && currentUser.role !== 'teacher')) {
      return;
    }

    const syncFromLiveProfile = () => {
      if (currentUser.role === 'student') {
        const studentId = currentUser.studentId || currentUser.id;
        const liveStudent = studentId ? repository.getStudentById(studentId) : undefined;
        if (!liveStudent) return;
        const nextName = liveStudent.name?.trim();
        const nextCircleId = liveStudent.circleId || currentUser.circleId;
        if (
          (nextName && nextName !== currentUser.name) ||
          (nextCircleId && nextCircleId !== currentUser.circleId)
        ) {
          const updatedUser: User = {
            ...currentUser,
            name: nextName || currentUser.name,
            circleId: nextCircleId,
          };
          setCurrentUser(updatedUser);
          const fbUid = auth.currentUser?.uid;
          if (fbUid && !auth.currentUser?.isAnonymous && fbUid === updatedUser.id && nextName) {
            void setDoc(
              doc(db, 'users', fbUid),
              {
                name: nextName.slice(0, 200),
                ...(nextCircleId ? { circleId: nextCircleId } : {}),
              },
              { merge: true }
            ).catch(() => {});
          }
        }
      } else if (currentUser.role === 'teacher') {
        const liveTeacher = repository.getTeachers().find((t) => t.id === currentUser.id);
        const nextName = liveTeacher?.name?.trim();
        if (nextName && nextName !== currentUser.name) {
          setCurrentUser({ ...currentUser, name: nextName });
        }
      }
    };

    syncFromLiveProfile();
    return subscribeToDataChanges(syncFromLiveProfile);
  }, [currentUser]);

  const login = async (email: string, pass: string): Promise<{ success: boolean; message?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return { success: false, message: 'يرجى إدخال البريد الإلكتروني' };
    }

    // 1. Try Firebase Auth with email & password
    if (pass) {
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, pass);
        const resolved = await resolveFirebaseUserProfile(cred.user, {
          syncUserDoc: true,
          fallbackEmail: cleanEmail,
        });
        if (resolved) {
          setCurrentUser(resolved);
          return { success: true };
        }
      } catch (err: any) {
        console.warn('Firebase login attempt:', err?.message);
        const code = typeof err?.code === 'string' ? err.code : '';
        const ignoredAuthCodes = new Set([
          'auth/invalid-credential',
          'auth/wrong-password',
          'auth/user-not-found',
          'auth/invalid-email',
        ]);
        if (code && !ignoredAuthCodes.has(code)) {
          reportAppError({
            source: 'auth',
            severity: 'warning',
            error: err,
            code,
            context: 'Firebase signInWithEmailAndPassword',
          });
        }
      }
    }

    // 3. Check credentials against INITIAL_USERS
    const matchedUser = INITIAL_USERS.find(
      (u) => u.email.toLowerCase() === cleanEmail
    );
    if (matchedUser) {
      setCurrentUser(matchedUser);
      return { success: true };
    }

    // 4. Check local cache first, then targeted limit(1) Firestore lookup for newly added teachers/students
    const matchedDynamicUser = await repository.lookupUserByEmail(cleanEmail);
    if (matchedDynamicUser) {
      setCurrentUser(matchedDynamicUser);
      return { success: true };
    }

    return {
      success: false,
      message: 'بيانات الدخول غير مسجلة في النظام. يرجى التحقق من صحة البيانات.',
    };
  };

  const logout = async () => {
    repository.setSessionUser(null);
    try {
      await signOut(auth);
    } catch (e) {
      console.warn('SignOut error:', e);
    }
    setCurrentUser(null);
  };

  const switchUser = (role: Role, specificUserId?: string) => {
    if (specificUserId) {
      const matched = INITIAL_USERS.find((u) => u.id === specificUserId);
      if (matched) {
        setCurrentUser(matched);
        return;
      }
    }
    const matched = INITIAL_USERS.find((u) => u.role === role);
    if (matched) {
      setCurrentUser(matched);
    }
  };

  const switchTeacherCircle = (circleId: string) => {
    if (currentUser && currentUser.role === 'teacher') {
      setCurrentUser({ ...currentUser, circleId });
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        login,
        logout,
        switchUser,
        switchTeacherCircle,
        isAuthenticated: !!currentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

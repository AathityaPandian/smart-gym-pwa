import { getAuth, signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { getDatabase, ref, set, onValue, get } from 'firebase/database';
import { initializeApp } from 'firebase/app';

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAMernGwjyooNZU8_o2lgrwm-T9ptm67CI",
  authDomain: "smart-gym-pw.firebaseapp.com",
  databaseURL: "https://smart-gym-pw-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "smart-gym-pw",
  storageBucket: "smart-gym-pw.firebasestorage.app",
  messagingSenderId: "149203865665",
  appId: "1:149203865665:web:880fa664074f2531ec36c0",
  measurementId: "G-DP2N8RL6LQ"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const database = getDatabase(app);

export const signInWithGoogle = async () => {
  const provider = new GoogleAuthProvider();
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (error) {
    console.error('Authentication failed:', error);
    throw error;
  }
};

export const signInWithEmail = async (email: string, password: string) => {
  try {
    const result = await signInWithEmailAndPassword(auth, email, password);
    return result.user;
  } catch (error) {
    console.error('Email sign in failed:', error);
    throw error;
  }
};

export const signUpWithEmail = async (email: string, password: string, displayName: string) => {
  try {
    const result = await createUserWithEmailAndPassword(auth, email, password);
    if (result.user) {
      await updateProfile(result.user, { displayName });
    }
    return result.user;
  } catch (error) {
    console.error('Email sign up failed:', error);
    throw error;
  }
};

export const resetPassword = async (email: string) => {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (error) {
    console.error('Password reset failed:', error);
    throw error;
  }
};

export const updateEquipmentStatus = async (
  equipmentId: string,
  updates: {
    currentUser?: string | null;
    reservedQueue?: string[];
    timerStart?: number | null;
    timerEnd?: number | null;
    repCount?: number | null;
    lastRepTimestamp?: number | null;
  }
) => {
  try {
    console.log(`🔥 updateEquipmentStatus called for ${equipmentId}`);
    console.log(`🔥 Updates:`, updates);
    
    const equipmentRef = ref(database, `equipments/${equipmentId}`);
    
    // Get current data first
    console.log(`🔥 Fetching current data for ${equipmentId}...`);
    const snapshot = await get(equipmentRef);
    const currentData = snapshot.val() || {};
    console.log(`🔥 Current data:`, currentData);
    
    // Merge current data with updates
    const newData = {
      ...currentData,
      ...updates,
    };
    console.log(`🔥 New merged data:`, newData);
    
    console.log(`🔥 Writing to Firebase: equipments/${equipmentId}`);
    await set(equipmentRef, newData);
    console.log(`✅ Firebase write successful for ${equipmentId}`);
  } catch (error) {
    console.error(`❌ Firebase write failed for ${equipmentId}:`, error);
    throw error;
  }
};

export const subscribeToEquipment = (
  equipmentId: string,
  callback: (data: any) => void
) => {
  const equipmentRef = ref(database, `equipments/${equipmentId}`);
  return onValue(equipmentRef, (snapshot) => {
    callback(snapshot.val());
  });
};
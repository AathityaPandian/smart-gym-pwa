import { ref, set, get, update } from 'firebase/database';
import { database } from './firebaseService';

const initialEquipment = {
  'EQP001': {
    name: 'Chest Press',
    currentUser: null,
    reservedQueue: [],
    timerStart: null,
    timerEnd: null,
  },
  'EQP002': {
    name: 'Lat Pulldown',  // Fixed from "Leg Press"
    currentUser: null,
    reservedQueue: [],
    timerStart: null,
    timerEnd: null,
  },
  'EQP003': {
    name: 'Bicep Curl',
    currentUser: null,
    reservedQueue: [],
    timerStart: null,
    timerEnd: null,
  }
};

export const initializeEquipmentData = async () => {
  try {
    // Migration: Update each equipment individually to preserve existing data
    for (const [eqId, eqData] of Object.entries(initialEquipment)) {
      const eqRef = ref(database, `equipments/${eqId}`);
      const snapshot = await get(eqRef);
      
      if (snapshot.exists()) {
        // Equipment exists - update name only (preserve currentUser, timers, etc.)
        await update(eqRef, { name: eqData.name });
        console.log(`✓ Updated ${eqId} name to "${eqData.name}"`);
      } else {
        // Equipment doesn't exist - create it
        await set(eqRef, eqData);
        console.log(`✓ Created ${eqId}: ${eqData.name}`);
      }
    }
    
    console.log('✅ Equipment initialization/migration complete');
  } catch (error) {
    console.error('Error initializing equipment data:', error);
  }
};
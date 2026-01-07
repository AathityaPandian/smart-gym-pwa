import { motion } from 'framer-motion';
import { NotificationHandler } from '../components/NotificationHandler';
import { SmartGymBLE } from '../components/SmartGymBLE';
import { EquipmentGrid } from '../components/EquipmentGrid';
import { RepCounting } from './RepCounting';
import { auth, updateEquipmentStatus, database } from '../services/firebaseService';
import { useCallback, useRef, useState } from 'react';
import { ref, get } from 'firebase/database';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * SMARTGYM DASHBOARD - CLEAN STATE MACHINE IMPLEMENTATION
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * ARCHITECTURE:
 * - Arduino sends RAW EVENTS only (equipment ID + rep events)
 * - Web handles ALL decision logic via state machine
 * - Priority: REP DETECTION > ACTIVE EXERCISE > RFID > INACTIVITY
 * 
 * STATES:
 * - INACTIVE: No equipment active
 * - BICEP_ACTIVE: Bicep curl session (motion-based, no RFID)
 * - RFID_PENDING: RFID detected, waiting for rep confirmation (2s window)
 * - RFID_ACTIVE: RFID equipment active (Chest Press / Lat Pulldown)
 * 
 * KEY RULES:
 * 1. Each BLE rep notification = +1 increment (ignore numeric suffix)
 * 2. Bicep reps ALWAYS override RFID
 * 3. No equipment switch during active session
 * 4. Inactivity timer only starts AFTER first rep
 * 5. Rep deduplication prevents double-processing
 */

type DashboardView = 'menu' | 'equipment' | 'reps';
type State = 'INACTIVE' | 'BICEP_ACTIVE' | 'RFID_PENDING' | 'RFID_ACTIVE';

// Equipment mapping - MUST match Arduino firmware
const EQUIPMENT_MAP: { [key: number]: { id: string, name: string, letter: string } } = {
  1: { id: 'EQP001', name: 'Chest Press', letter: 'a' },
  3: { id: 'EQP002', name: 'Lat Pulldown', letter: 'b' },
  5: { id: 'EQP003', name: 'Bicep Curl', letter: 'c' },
};

export const Dashboard = () => {
  const user = auth.currentUser;
  const [currentView, setCurrentView] = useState<DashboardView>('menu');
  const [isBluetoothConnected, setIsBluetoothConnected] = useState(false);

  // ═══════════════════════════════════════════════════════════════════════════
  // STATE MACHINE
  // ═══════════════════════════════════════════════════════════════════════════
  const stateRef = useRef<State>('INACTIVE');
  const currentEquipmentRef = useRef<number>(0);
  const pendingRFIDRef = useRef<number>(0);
  
  // Deduplication & safety
  const lastProcessedRepRef = useRef<string>('');
  const repLockUntilRef = useRef<number>(0);
  
  // Timers
  const inactivityTimerRef = useRef<NodeJS.Timeout | null>(null);
  const rfidWaitTimerRef = useRef<NodeJS.Timeout | null>(null);
  const sessionTimerRef = useRef<NodeJS.Timeout | null>(null);

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════
  
  const clearAllTimers = useCallback(() => {
    if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
    if (rfidWaitTimerRef.current) clearTimeout(rfidWaitTimerRef.current);
    if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
    inactivityTimerRef.current = null;
    rfidWaitTimerRef.current = null;
    sessionTimerRef.current = null;
  }, []);

  const transitionToInactive = useCallback(async (reason: string) => {
    // Check rep lock - don't drop if recent activity
    if (Date.now() < repLockUntilRef.current) {
      console.log(`🔒 Rep lock active - blocking transition (${reason})`);
      return;
    }

    console.log(`🔴 INACTIVE ← ${stateRef.current} (${reason})`);
    clearAllTimers();

    // Release equipment if assigned
    const prevEquipment = EQUIPMENT_MAP[currentEquipmentRef.current];
    if (prevEquipment && user) {
      try {
        await updateEquipmentStatus(prevEquipment.id, {
          currentUser: null,
          timerStart: null,
          timerEnd: null,
          repCount: 0,
          lastRepTimestamp: null
        });
        console.log(`✓ Released ${prevEquipment.name}`);
      } catch (error) {
        console.error('Failed to release equipment:', error);
      }
    }

    // Reset state
    stateRef.current = 'INACTIVE';
    currentEquipmentRef.current = 0;
    pendingRFIDRef.current = 0;
  }, [user, clearAllTimers]);

  // ═══════════════════════════════════════════════════════════════════════════
  // EVENT HANDLERS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Handle Rep Event from BLE
   * CRITICAL: Each notification = +1 rep (ignore numeric suffix)
   */
  const handleRepData = useCallback(async (repData: string) => {
    const state = stateRef.current;
    console.log(`📡 Rep: ${repData} | State: ${state} | Equipment: ${currentEquipmentRef.current}`);

    // Validate format
    if (!repData || repData.length < 2) return;

    // Deduplicate
    if (lastProcessedRepRef.current === repData) {
      console.log('⚠️ Duplicate rep - ignoring');
      return;
    }
    lastProcessedRepRef.current = repData;

    // Parse letter only (ignore count)
    const repLetter = repData.charAt(0).toLowerCase();
    const repEquipmentEntry = Object.entries(EQUIPMENT_MAP).find(
      ([_, eq]) => eq.letter === repLetter
    );
    if (!repEquipmentEntry) return;

    const [equipmentIdStr, repEquipment] = repEquipmentEntry;
    const repEquipmentId = parseInt(equipmentIdStr);
    const isBicepRep = repEquipmentId === 5;

    console.log(`🔍 Rep for: ${repEquipment.name} (ID=${repEquipmentId}, Bicep=${isBicepRep})`);

    // ═══════════════════════════════════════════════════════════════════════════
    // STATE MACHINE TRANSITIONS
    // ═══════════════════════════════════════════════════════════════════════════

    if (state === 'INACTIVE') {
      // ─────────────────────────────────────────────────────────────────────────
      // INACTIVE → BICEP_ACTIVE or ignore
      // ─────────────────────────────────────────────────────────────────────────
      if (!isBicepRep) {
        console.log(`⚠️ Ignoring ${repEquipment.name} rep (needs RFID first)`);
        return;
      }

      console.log('🟢 BICEP_ACTIVE ← INACTIVE');
      stateRef.current = 'BICEP_ACTIVE';
      currentEquipmentRef.current = repEquipmentId;

      const now = Date.now();
      await updateEquipmentStatus(repEquipment.id, {
        currentUser: user?.displayName || user?.email || 'User',
        timerStart: now,
        timerEnd: now + 10 * 60 * 1000,
        repCount: 1,
        lastRepTimestamp: now
      });
      console.log(`✓ ${repEquipment.name} session started: 1 rep`);

      // Start 10-min session timer
      sessionTimerRef.current = setTimeout(() => {
        transitionToInactive('10-min session timeout');
      }, 10 * 60 * 1000);

      // NOTE: Inactivity timer starts on SECOND rep, not first
      console.log('⏳ Waiting for second rep (no inactivity timer yet)');

    } else if (state === 'BICEP_ACTIVE') {
      // ─────────────────────────────────────────────────────────────────────────
      // BICEP_ACTIVE → continue or ignore
      // ─────────────────────────────────────────────────────────────────────────
      if (!isBicepRep) {
        console.log(`⚠️ Ignoring ${repEquipment.name} rep (bicep active)`);
        return;
      }

      console.log('🟢 BICEP_ACTIVE → rep++');

      // Clear old timer, set 2s rep lock
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      repLockUntilRef.current = Date.now() + 2000;

      // Increment count
      const equipmentRef = ref(database, `equipments/${repEquipment.id}`);
      const snapshot = await get(equipmentRef);
      const currentCount = snapshot.val()?.repCount || 0;
      const newCount = currentCount + 1;

      await updateEquipmentStatus(repEquipment.id, {
        repCount: newCount,
        lastRepTimestamp: Date.now()
      });
      console.log(`✓ ${repEquipment.name} count: ${newCount}`);

      // Start 2s inactivity timer
      inactivityTimerRef.current = setTimeout(() => {
        transitionToInactive('Bicep 2s inactivity');
      }, 2000);

    } else if (state === 'RFID_PENDING') {
      // ─────────────────────────────────────────────────────────────────────────
      // RFID_PENDING → BICEP_ACTIVE or RFID_ACTIVE
      // ─────────────────────────────────────────────────────────────────────────
      if (isBicepRep) {
        // Bicep overrides RFID
        console.log('🟢 BICEP_ACTIVE ← RFID_PENDING (bicep overrides)');
        if (rfidWaitTimerRef.current) clearTimeout(rfidWaitTimerRef.current);
        
        stateRef.current = 'BICEP_ACTIVE';
        currentEquipmentRef.current = repEquipmentId;
        pendingRFIDRef.current = 0;

        const now = Date.now();
        await updateEquipmentStatus(repEquipment.id, {
          currentUser: user?.displayName || user?.email || 'User',
          timerStart: now,
          timerEnd: now + 10 * 60 * 1000,
          repCount: 1,
          lastRepTimestamp: now
        });
        console.log(`✓ ${repEquipment.name} session started: 1 rep`);

        sessionTimerRef.current = setTimeout(() => {
          transitionToInactive('10-min session timeout');
        }, 10 * 60 * 1000);

        console.log('⏳ Waiting for second rep (no inactivity timer yet)');

      } else if (repEquipmentId === pendingRFIDRef.current) {
        // Matching rep confirms RFID
        console.log(`🟢 RFID_ACTIVE ← RFID_PENDING (${repEquipment.name} confirmed)`);
        if (rfidWaitTimerRef.current) clearTimeout(rfidWaitTimerRef.current);

        stateRef.current = 'RFID_ACTIVE';
        currentEquipmentRef.current = repEquipmentId;

        const now = Date.now();
        await updateEquipmentStatus(repEquipment.id, {
          currentUser: user?.displayName || user?.email || 'User',
          timerStart: now,
          timerEnd: now + 10 * 60 * 1000,
          repCount: 1,
          lastRepTimestamp: now
        });
        console.log(`✓ ${repEquipment.name} session started: 1 rep`);

        sessionTimerRef.current = setTimeout(() => {
          transitionToInactive('10-min session timeout');
        }, 10 * 60 * 1000);

        console.log('⏳ Waiting for second rep (no inactivity timer yet)');

      } else {
        console.log(`⚠️ Ignoring ${repEquipment.name} rep (waiting for ${EQUIPMENT_MAP[pendingRFIDRef.current]?.name})`);
      }

    } else if (state === 'RFID_ACTIVE') {
      // ─────────────────────────────────────────────────────────────────────────
      // RFID_ACTIVE → continue or ignore
      // ─────────────────────────────────────────────────────────────────────────
      if (repEquipmentId !== currentEquipmentRef.current) {
        console.log(`⚠️ Ignoring ${repEquipment.name} rep (${EQUIPMENT_MAP[currentEquipmentRef.current]?.name} active)`);
        return;
      }

      console.log('🟢 RFID_ACTIVE → rep++');

      // Clear old timer, set 2s rep lock
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      repLockUntilRef.current = Date.now() + 2000;

      // Increment count
      const equipmentRef = ref(database, `equipments/${repEquipment.id}`);
      const snapshot = await get(equipmentRef);
      const currentCount = snapshot.val()?.repCount || 0;
      const newCount = currentCount + 1;

      await updateEquipmentStatus(repEquipment.id, {
        repCount: newCount,
        lastRepTimestamp: Date.now()
      });
      console.log(`✓ ${repEquipment.name} count: ${newCount}`);

      // Start 2s inactivity timer
      inactivityTimerRef.current = setTimeout(() => {
        transitionToInactive('RFID 2s inactivity');
      }, 2000);
    }
  }, [user, transitionToInactive]);

  /**
   * Handle Equipment Change from BLE
   */
  const handleEquipmentChange = useCallback(async (equipmentId: number) => {
    const state = stateRef.current;
    console.log(`📡 Equipment: ${equipmentId} | State: ${state}`);

    const equipment = EQUIPMENT_MAP[equipmentId];

    if (equipmentId === 0) {
      // ─────────────────────────────────────────────────────────────────────────
      // RFID removed
      // ─────────────────────────────────────────────────────────────────────────
      console.log('🔓 RFID removed');

      if (state === 'RFID_PENDING' || state === 'RFID_ACTIVE') {
        await transitionToInactive('RFID removed');
      }
      // Ignore if BICEP_ACTIVE or INACTIVE
      return;
    }

    if (!equipment) return;

    // ─────────────────────────────────────────────────────────────────────────
    // RFID detected
    // ─────────────────────────────────────────────────────────────────────────

    if (state === 'INACTIVE') {
      console.log(`🟡 RFID_PENDING ← INACTIVE (${equipment.name}, waiting for rep)`);
      stateRef.current = 'RFID_PENDING';
      pendingRFIDRef.current = equipmentId;

      // Start 2s wait timer
      rfidWaitTimerRef.current = setTimeout(() => {
        transitionToInactive('RFID 2s wait expired (no rep)');
      }, 2000);

    } else if (state === 'BICEP_ACTIVE') {
      console.log(`⚠️ Ignoring ${equipment.name} RFID (bicep active)`);

    } else if (state === 'RFID_PENDING') {
      if (equipmentId === pendingRFIDRef.current) {
        console.log(`🔄 ${equipment.name} RFID redetected (restarting timer)`);
        if (rfidWaitTimerRef.current) clearTimeout(rfidWaitTimerRef.current);
        rfidWaitTimerRef.current = setTimeout(() => {
          transitionToInactive('RFID 2s wait expired (no rep)');
        }, 2000);
      } else {
        console.log(`🔄 Switching pending: ${EQUIPMENT_MAP[pendingRFIDRef.current]?.name} → ${equipment.name}`);
        pendingRFIDRef.current = equipmentId;
        if (rfidWaitTimerRef.current) clearTimeout(rfidWaitTimerRef.current);
        rfidWaitTimerRef.current = setTimeout(() => {
          transitionToInactive('RFID 2s wait expired (no rep)');
        }, 2000);
      }

    } else if (state === 'RFID_ACTIVE') {
      if (equipmentId === currentEquipmentRef.current) {
        console.log(`🔄 ${equipment.name} RFID redetected (resetting inactivity)`);
        if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
        inactivityTimerRef.current = setTimeout(() => {
          transitionToInactive('RFID 2s inactivity');
        }, 2000);
      } else {
        console.log(`⚠️ Ignoring ${equipment.name} RFID (${EQUIPMENT_MAP[currentEquipmentRef.current]?.name} active)`);
      }
    }
  }, [transitionToInactive]);

  /**
   * Handle Bluetooth Connection
   */
  const handleConnectionChange = useCallback(async (connected: boolean) => {
    console.log(`🔵 BLE: ${connected ? 'Connected' : 'Disconnected'}`);
    setIsBluetoothConnected(connected);

    if (!connected) {
      clearAllTimers();
      if (stateRef.current !== 'INACTIVE') {
        await transitionToInactive('BLE disconnected');
      }
    }
  }, [clearAllTimers, transitionToInactive]);

  /**
   * Handle Reset
   */
  const handleReset = useCallback(async () => {
    console.log('🔄 Manual reset requested');
    clearAllTimers();

    for (const equipment of Object.values(EQUIPMENT_MAP)) {
      await updateEquipmentStatus(equipment.id, {
        currentUser: null,
        timerStart: null,
        timerEnd: null,
        repCount: 0,
        lastRepTimestamp: null
      });
    }

    stateRef.current = 'INACTIVE';
    currentEquipmentRef.current = 0;
    pendingRFIDRef.current = 0;
    lastProcessedRepRef.current = '';
    repLockUntilRef.current = 0;

    console.log('✓ System reset complete');
  }, [clearAllTimers]);

  // ═══════════════════════════════════════════════════════════════════════════
  // UI RENDER
  // ═══════════════════════════════════════════════════════════════════════════

  const renderContent = () => {
    if (currentView === 'equipment') {
      return (
        <>
          <button
            onClick={() => setCurrentView('menu')}
            className="mb-4 px-6 py-3 bg-gray-700 text-white rounded-lg hover:bg-gray-600 transition"
          >
            ← Back to Menu
          </button>
          <EquipmentGrid />
        </>
      );
    }

    if (currentView === 'reps') {
      return (
        <>
          <button
            onClick={() => setCurrentView('menu')}
            className="mb-4 px-6 py-3 bg-gray-700 text-white rounded-lg hover:bg-gray-600 transition"
          >
            ← Back to Menu
          </button>
          <RepCounting />
        </>
      );
    }

    return (
      <div className="max-w-6xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-12"
        >
          <h1 className="text-4xl font-bold mb-4 bg-gradient-to-r from-blue-400 to-cyan-400 bg-clip-text text-transparent">
            Welcome to SmartGym
          </h1>
          <p className="text-gray-400 text-lg">
            Select a feature to get started
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setCurrentView('equipment')}
            className="p-8 bg-gradient-to-br from-blue-600 to-cyan-600 rounded-xl shadow-lg hover:shadow-xl transition-all"
          >
            <div className="text-5xl mb-4">🏋️</div>
            <h2 className="text-2xl font-bold text-white mb-2">Equipment Status</h2>
            <p className="text-blue-100">View and manage gym equipment availability</p>
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setCurrentView('reps')}
            className="p-8 bg-gradient-to-br from-purple-600 to-pink-600 rounded-xl shadow-lg hover:shadow-xl transition-all"
          >
            <div className="text-5xl mb-4">💪</div>
            <h2 className="text-2xl font-bold text-white mb-2">Rep Counting</h2>
            <p className="text-purple-100">Track your workout reps in real-time</p>
          </motion.button>
        </div>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.3 }}
          className="mt-12 text-center"
        >
          <button
            onClick={handleReset}
            className="px-6 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 transition"
          >
            🔄 Reset All Equipment
          </button>
        </motion.div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-900 via-blue-900 to-gray-900">
      <NotificationHandler />
      <SmartGymBLE
        onRepData={handleRepData}
        onEquipmentChange={handleEquipmentChange}
        onConnectionChange={handleConnectionChange}
      />

      <div className="container mx-auto px-4 py-8">
        <div className="flex justify-between items-center mb-8">
          <div>
            <p className="text-gray-400">Logged in as: {user?.displayName || user?.email}</p>
          </div>
          <div className="flex items-center gap-4">
            <div className={`flex items-center gap-2 px-4 py-2 rounded-lg ${
              isBluetoothConnected ? 'bg-green-600/20 text-green-400' : 'bg-red-600/20 text-red-400'
            }`}>
              <div className={`w-2 h-2 rounded-full ${
                isBluetoothConnected ? 'bg-green-400 animate-pulse' : 'bg-red-400'
              }`} />
              {isBluetoothConnected ? 'Connected' : 'Disconnected'}
            </div>
            <button
              onClick={() => auth.signOut()}
              className="px-6 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition"
            >
              Logout
            </button>
          </div>
        </div>

        {renderContent()}
      </div>
    </div>
  );
};

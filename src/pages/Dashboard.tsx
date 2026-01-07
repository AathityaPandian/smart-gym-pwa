import { motion } from 'framer-motion';
import { NotificationHandler } from '../components/NotificationHandler';
import { SmartGymBLE } from '../components/SmartGymBLE';
import { EquipmentGrid } from '../components/EquipmentGrid';
import { RepCounting } from './RepCounting';
import { auth, updateEquipmentStatus } from '../services/firebaseService';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Dashboard Component - Post-Login Landing Screen
 * 
 * Clean Simplified Architecture:
 * - Arduino: Stateless event emitter (RFID scans + rep detections)
 * - Website: Owns ALL time-based decisions (adaptive timeout, session limits)
 * - Equipment ID: Numeric (1=Chest Press, 3=Lat Pulldown, 5=Bicep Curl, 0=Disconnect)
 * - Rep Data: Alphanumeric ("a5", "b12", "c3") - numeric suffix IGNORED
 * 
 * Logic Features:
 * ✅ Adaptive timeout: 5s with RFID present, 2s without RFID
 * ✅ Cross-equipment force switch: Allows switching between equipment (handles ML errors)
 * ✅ 3s RFID validation window: For rep-first scenarios with RFID equipment
 * ✅ Continuous scanning: Arduino scans freely, no blocking
 * ✅ Hybrid OR logic: RFID-first OR rep-first (whichever comes first)
 */

type DashboardView = 'menu' | 'equipment' | 'reps';

// Equipment mapping for numeric IDs - MUST MATCH FIRMWARE
const EQUIPMENT_MAP: { [key: number]: { id: string, name: string, letter: string } } = {
  1: { id: 'EQP001', name: 'Chest Press', letter: 'a' },    // RFID: 0x59ABF705
  3: { id: 'EQP002', name: 'Lat Pulldown', letter: 'b' },   // RFID: 0x7BCBA505
  5: { id: 'EQP003', name: 'Bicep Curl', letter: 'c' },     // Motion-based, no RFID
};

export const Dashboard = () => {
  const user = auth.currentUser;
  const [currentView, setCurrentView] = useState<DashboardView>('menu');
  
  // ═══════════════════════════════════════════════════════════════
  // SIMPLIFIED STATE - SINGLE SOURCE OF TRUTH
  // ═══════════════════════════════════════════════════════════════
  const activeEquipmentIdRef = useRef<number | null>(null);  // Currently locked equipment
  const rfidPresentRef = useRef<boolean>(false);             // Is RFID tag currently present?
  const lastRepTimeRef = useRef<number>(0);                  // Timestamp of last rep detection
  const repCountRef = useRef<number>(0);                     // Local rep counter
  
  const inactivityCheckerRef = useRef<NodeJS.Timeout | null>(null);  // 500ms interval checker
  const sessionTimerRef = useRef<NodeJS.Timeout | null>(null);        // 10-minute hard limit
  const rfidValidationWindowRef = useRef<NodeJS.Timeout | null>(null); // 3s RFID validation window
  const firebaseQueueRef = useRef<Promise<void>>(Promise.resolve());  // Sequential Firebase updates

  console.log('Dashboard rendering, user:', user?.displayName || user?.email, 'view:', currentView);

  /**
   * ═══════════════════════════════════════════════════════════════
   * DROP EQUIPMENT - Release all locks and reset to idle
   * ═══════════════════════════════════════════════════════════════
   */
  const dropEquipment = useCallback(async (reason: string) => {
    const currentEquipmentId = activeEquipmentIdRef.current;
    
    if (currentEquipmentId === null) {
      console.log(`🔴 DROP ignored (already inactive) - ${reason}`);
      return;
    }
    
    const equipment = EQUIPMENT_MAP[currentEquipmentId];
    console.log(`🔴 DROPPING ${equipment?.name} - ${reason}`);
    
    // Reset state IMMEDIATELY (but preserve rep count for display)
    activeEquipmentIdRef.current = null;
    rfidPresentRef.current = false;
    lastRepTimeRef.current = 0;
    // DON'T reset repCountRef.current - keep it displayed after drop
    
    // Clear session timer (keep inactivity checker running)
    if (sessionTimerRef.current) {
      clearTimeout(sessionTimerRef.current);
      sessionTimerRef.current = null;
    }
    
    // Clear RFID validation window
    if (rfidValidationWindowRef.current) {
      clearTimeout(rfidValidationWindowRef.current);
      rfidValidationWindowRef.current = null;
    }
    
    // Release Firebase lock (preserve rep count)
    if (equipment && user) {
      try {
        await updateEquipmentStatus(equipment.id, {
          currentUser: null,
          timerStart: null,
          timerEnd: null,
          // Keep repCount - don't reset to 0 (preserves session history)
          lastRepTimestamp: null
        });
        console.log(`  ✓ ${equipment.name} released in Firebase (reps preserved: ${repCountRef.current})`);
      } catch (error) {
        console.error('  ❌ Firebase release failed:', error);
      }
    }
    
    console.log('  ✅ System ready for new RFID or rep event');
  }, [user]);

  /**
   * ═══════════════════════════════════════════════════════════════
   * LOCK EQUIPMENT - Start new session
   * ═══════════════════════════════════════════════════════════════
   */
  const lockEquipment = useCallback(async (equipmentId: number, initialRepCount: number) => {
    const equipment = EQUIPMENT_MAP[equipmentId];
    if (!equipment || !user) return;
    
    console.log(`🔒 LOCKING ${equipment.name} (initial reps: ${initialRepCount})`);
    
    // Set state IMMEDIATELY
    activeEquipmentIdRef.current = equipmentId;
    repCountRef.current = initialRepCount;
    lastRepTimeRef.current = Date.now();
    
    // Lock in Firebase
    try {
      const now = Date.now();
      const tenMinutes = 10 * 60 * 1000;
      
      await updateEquipmentStatus(equipment.id, {
        currentUser: user.displayName || user.email || 'User',
        timerStart: now,
        timerEnd: now + tenMinutes,
        repCount: initialRepCount,
        lastRepTimestamp: now
      });
      
      console.log(`  ✓ ${equipment.name} locked in Firebase`);
      
      // Start 10-minute session timer
      if (sessionTimerRef.current) {
        clearTimeout(sessionTimerRef.current);
      }
      sessionTimerRef.current = setTimeout(async () => {
        console.log('  ⏰ 10-minute session expired');
        await dropEquipment('10-minute timeout');
      }, tenMinutes);
      
    } catch (error) {
      console.error('  ❌ Firebase lock failed:', error);
    }
  }, [user, dropEquipment]);

  /**
   * ═══════════════════════════════════════════════════════════════
   * INACTIVITY CHECKER - Runs every 500ms (ADAPTIVE TIMEOUT)
   * ═══════════════════════════════════════════════════════════════
   * Rule: Drop if (active equipment) AND timeout exceeded
   *   - 5s timeout if RFID present (generous rest time)
   *   - 2s timeout if no RFID (quick drop for abandoned sessions)
   */
  const startInactivityChecker = useCallback(() => {
    if (inactivityCheckerRef.current) return; // Already running
    
    console.log('⏱️ Starting adaptive inactivity checker (500ms interval)');
    
    inactivityCheckerRef.current = setInterval(() => {
      const activeId = activeEquipmentIdRef.current;
      const rfidPresent = rfidPresentRef.current;
      const lastRep = lastRepTimeRef.current;
      const now = Date.now();
      const timeSinceRep = now - lastRep;
      
      // Adaptive timeout based on RFID presence
      const timeoutThreshold = rfidPresent ? 5000 : 2000;
      
      // Check inactivity condition
      if (activeId !== null && timeSinceRep > timeoutThreshold) {
        const timeoutType = rfidPresent ? '5s (RFID present)' : '2s (no RFID)';
        console.log(`⏱️ Inactivity timeout detected:`);
        console.log(`  - Time since last update: ${timeSinceRep}ms`);
        console.log(`  - Timeout threshold: ${timeoutThreshold}ms (${timeoutType})`);
        console.log(`  - RFID present flag: ${rfidPresent}`);
        dropEquipment(`${timeoutType} inactivity`);
      }
    }, 500);
  }, [dropEquipment]);

  /**
   * ═══════════════════════════════════════════════════════════════
   * LIFECYCLE MANAGEMENT - Start/stop inactivity checker
   * ═══════════════════════════════════════════════════════════════
   */
  useEffect(() => {
    console.log('🔄 Dashboard mounted - starting inactivity checker');
    startInactivityChecker();
    
    return () => {
      console.log('🔄 Dashboard unmounting - cleaning up timers');
      if (inactivityCheckerRef.current) {
        clearInterval(inactivityCheckerRef.current);
        inactivityCheckerRef.current = null;
      }
      if (sessionTimerRef.current) {
        clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = null;
      }
      if (rfidValidationWindowRef.current) {
        clearTimeout(rfidValidationWindowRef.current);
        rfidValidationWindowRef.current = null;
      }
    };
  }, [startInactivityChecker]);

  /**
   * ═══════════════════════════════════════════════════════════════
   * RFID EVENT HANDLER - Arduino scans continuously
   * ═══════════════════════════════════════════════════════════════
   * equipmentId > 0: RFID tag present
   * equipmentId = 0: RFID tag removed
   */
  const handleEquipmentChange = useCallback(async (equipmentId: number) => {
    console.log(`📡 [RFID EVENT] ID=${equipmentId} | Active=${activeEquipmentIdRef.current} | RFID=${rfidPresentRef.current}`);
    
    // ──────────────────────────────────────────────────────────────
    // RFID TAG REMOVED (ID = 0)
    // ──────────────────────────────────────────────────────────────
    if (equipmentId === 0) {
      console.log('  🔓 RFID removed');
      rfidPresentRef.current = false;
      // DO NOT drop immediately - let inactivity checker handle it with 2s timeout
      return;
    }
    
    // ──────────────────────────────────────────────────────────────
    // RFID TAG DETECTED (ID > 0)
    // ──────────────────────────────────────────────────────────────
    const equipment = EQUIPMENT_MAP[equipmentId];
    if (!equipment) {
      console.warn('  ⚠️ Unknown equipment ID:', equipmentId);
      return;
    }
    
    console.log(`  🏷️ ${equipment.name} RFID detected`);
    rfidPresentRef.current = true;
    
    const activeId = activeEquipmentIdRef.current;
    
    // If no equipment active, lock this one
    if (activeId === null) {
      console.log(`  → No active equipment, locking ${equipment.name}`);
      await lockEquipment(equipmentId, 0);
      return;
    }
    
    // If same equipment, update RFID presence AND reset inactivity timer
    if (activeId === equipmentId) {
      console.log(`  → ${equipment.name} already active, RFID heartbeat received`);
      console.log(`  → Resetting inactivity timer to prevent auto-drop`);
      lastRepTimeRef.current = Date.now(); // Reset timer to prevent timeout while RFID present
      rfidPresentRef.current = true; // Ensure RFID flag is set
      return;
    }
    
    // ──────────────────────────────────────────────────────────────
    // CROSS-EQUIPMENT FORCE SWITCH (handles ML detection errors)
    // ──────────────────────────────────────────────────────────────
    const activeEquipment = EQUIPMENT_MAP[activeId];
    console.log(`  🔄 CROSS-EQUIPMENT: Switching ${activeEquipment?.name} → ${equipment.name}`);
    console.log(`  💡 Reason: ML may have misdetected reps, allowing switch`);
    
    // Drop current equipment and lock new one
    await dropEquipment(`Force switch to ${equipment.name}`);
    await lockEquipment(equipmentId, 0);
  }, [lockEquipment, dropEquipment]);

  /**
   * ═══════════════════════════════════════════════════════════════
   * REP EVENT HANDLER - Each BLE notification = +1 rep
   * ═══════════════════════════════════════════════════════════════
   * Format: "a5", "b12", "c3" → letter identifies equipment
   * Numeric suffix is IGNORED (Arduino debug counter only)
   */
  const handleRepData = useCallback(async (repData: string) => {
    console.log(`💪 [REP EVENT] ${repData}`);
    
    if (!repData || repData.length < 1) {
      console.warn('  ⚠️ Invalid rep format');
      return;
    }
    
    // ──────────────────────────────────────────────────────────────
    // PARSE: Extract equipment letter (ignore number)
    // ──────────────────────────────────────────────────────────────
    const repLetter = repData.charAt(0).toLowerCase();
    const repEquipmentEntry = Object.entries(EQUIPMENT_MAP).find(
      ([_, eq]) => eq.letter === repLetter
    );
    
    if (!repEquipmentEntry) {
      console.warn('  ⚠️ Unknown rep letter:', repLetter);
      return;
    }
    
    const [equipIdStr, repEquipment] = repEquipmentEntry;
    const repEquipmentId = parseInt(equipIdStr);
    
    console.log(`  🔍 Rep for ${repEquipment.name} (ID=${repEquipmentId})`);
    
    const activeId = activeEquipmentIdRef.current;
    
    // ──────────────────────────────────────────────────────────────
    // CASE 1: No equipment active → LOCK equipment and count this rep
    // ──────────────────────────────────────────────────────────────
    if (activeId === null) {
      console.log(`  → No active equipment, locking ${repEquipment.name} with 1 rep`);
      await lockEquipment(repEquipmentId, 1);
      
      // Start 3s RFID validation window for RFID-capable equipment
      if (repEquipmentId === 1 || repEquipmentId === 3) {
        console.log(`  ⏰ Starting 3s RFID validation window for ${repEquipment.name}`);
        rfidValidationWindowRef.current = setTimeout(() => {
          console.log(`  ⏱️ 3s RFID validation window closed`);
          rfidValidationWindowRef.current = null;
        }, 3000);
      }
      return;
    }
    
    // ──────────────────────────────────────────────────────────────
    // CASE 2: Wrong equipment → IGNORE
    // ──────────────────────────────────────────────────────────────
    if (activeId !== repEquipmentId) {
      const activeEquipment = EQUIPMENT_MAP[activeId];
      console.log(`  🚫 Rep ignored - ${repEquipment.name} blocked (${activeEquipment?.name} active)`);
      return;
    }
    
    // ──────────────────────────────────────────────────────────────
    // CASE 3: Correct equipment → INCREMENT
    // ──────────────────────────────────────────────────────────────
    repCountRef.current++;
    lastRepTimeRef.current = Date.now();
    const newCount = repCountRef.current;
    
    console.log(`  ✅ ${repEquipment.name} rep count: ${newCount}`);
    
    // Queue Firebase update (prevents race conditions)
    firebaseQueueRef.current = firebaseQueueRef.current.then(async () => {
      try {
        await updateEquipmentStatus(repEquipment.id, {
          repCount: newCount,
          lastRepTimestamp: Date.now()
        });
        console.log(`  ✓ Firebase synced: ${newCount}`);
      } catch (error) {
        console.error('  ❌ Firebase sync failed:', error);
      }
    });
  }, [lockEquipment]);

  /**
   * ═══════════════════════════════════════════════════════════════
   * RESET HANDLER - Clear all equipment data
   * ═══════════════════════════════════════════════════════════════
   */
  const handleReset = useCallback(async () => {
    console.log('🔄 Reset requested - Clearing all equipment data...');
    
    // Clear all timers
    if (sessionTimerRef.current) {
      clearTimeout(sessionTimerRef.current);
      sessionTimerRef.current = null;
    }
    if (rfidValidationWindowRef.current) {
      clearTimeout(rfidValidationWindowRef.current);
      rfidValidationWindowRef.current = null;
    }
    
    // Reset state
    activeEquipmentIdRef.current = null;
    rfidPresentRef.current = false;
    lastRepTimeRef.current = 0;
    repCountRef.current = 0;
    
    try {
      // Clear all equipment in Firebase
      const clearPromises = Object.values(EQUIPMENT_MAP).map(equipment => 
        updateEquipmentStatus(equipment.id, {
          currentUser: null,
          timerStart: null,
          timerEnd: null,
          repCount: 0,
          lastRepTimestamp: null
        })
      );
      
      await Promise.all(clearPromises);
      
      console.log('✓ All equipment data cleared - session fully reset');
    } catch (error) {
      console.error('❌ Failed to clear equipment data:', error);
    }
  }, []);

  /**
   * ═══════════════════════════════════════════════════════════════
   * CONNECTION HANDLER - Bluetooth connection state changes
   * ═══════════════════════════════════════════════════════════════
   */
  const handleConnectionChange = useCallback(async (connected: boolean) => {
    console.log('🔵 Bluetooth connection:', connected ? 'Connected' : 'Disconnected');
    
    if (connected) {
      console.log('✅ BLE connected - ready to receive events');
      startInactivityChecker();
    } else {
      console.log('🔌 BLE disconnected - cleaning up');
      
      const activeId = activeEquipmentIdRef.current;
      
      // Clear all timers
      if (inactivityCheckerRef.current) {
        clearInterval(inactivityCheckerRef.current);
        inactivityCheckerRef.current = null;
      }
      if (sessionTimerRef.current) {
        clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = null;
      }
      if (rfidValidationWindowRef.current) {
        clearTimeout(rfidValidationWindowRef.current);
        rfidValidationWindowRef.current = null;
      }
      
      // Reset state
      activeEquipmentIdRef.current = null;
      rfidPresentRef.current = false;
      lastRepTimeRef.current = 0;
      repCountRef.current = 0;
      
      // Release equipment in Firebase if assigned (preserve rep count)
      if (activeId !== null) {
        const equipment = EQUIPMENT_MAP[activeId];
        if (equipment) {
          try {
            await updateEquipmentStatus(equipment.id, {
              currentUser: null,
              timerStart: null,
              timerEnd: null,
              // DON'T reset repCount - keep it displayed after disconnect
              lastRepTimestamp: null
            });
            console.log(`  ✓ Released ${equipment.name} (rep count preserved)`);
          } catch (err) {
            console.error('  ❌ Failed to clean up:', err);
          }
        }
      }
    }
  }, [startInactivityChecker]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-background-light">
      <motion.header 
        className="p-4 border-b border-cyan-500/20 bg-gray-900/50"
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="max-w-7xl mx-auto flex justify-between items-center">
          {currentView !== 'menu' && (
            <button
              onClick={() => setCurrentView('menu')}
              className="text-cyan-400 hover:text-cyan-300 transition-colors flex items-center gap-2 font-rajdhani"
            >
              <span>←</span> Back to Menu
            </button>
          )}
          
          <h1 className="text-2xl font-orbitron text-cyan-400">
            Smart Gym
          </h1>
          
          {user && (
            <div className="flex items-center space-x-4">
              <span className="font-rajdhani text-purple-300">
                Welcome, {user.displayName || user.email}
              </span>
              <button
                onClick={() => auth.signOut()}
                className="text-sm bg-gradient-to-r from-cyan-600/50 to-purple-600/50 px-4 py-2 rounded-md hover:from-cyan-500/50 hover:to-purple-500/50 transition-all duration-300"
              >
                Sign Out
              </button>
            </div>
          )}
        </div>
      </motion.header>

      <main className="max-w-7xl mx-auto py-8 px-4">
        {currentView === 'menu' && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8"
          >
            <div className="text-center">
              <h2 className="text-3xl font-orbitron text-cyan-400 mb-2">
                Select Feature
              </h2>
              <p className="text-gray-400 font-rajdhani">
                Choose what you'd like to access
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto">
              <motion.button
                onClick={() => setCurrentView('equipment')}
                className="group relative p-8 rounded-lg bg-gradient-to-br from-cyan-900/40 to-blue-900/40 border-2 border-cyan-500/30 hover:border-cyan-500/60 transition-all duration-300 hover:shadow-lg hover:shadow-cyan-500/20"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
              >
                <div className="text-center space-y-4">
                  <div className="text-6xl">🏋️</div>
                  <h3 className="text-2xl font-orbitron text-cyan-400">
                    Equipment Vacancy
                  </h3>
                  <p className="text-gray-400 font-rajdhani text-sm">
                    Check equipment availability, reserve, and manage your gym session
                  </p>
                  <div className="flex items-center justify-center gap-2 text-cyan-300 text-sm font-rajdhani">
                    <span>View Equipment</span>
                    <span>→</span>
                  </div>
                </div>
                <div className="absolute inset-0 rounded-lg bg-cyan-500/10 opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
              </motion.button>

              <motion.button
                onClick={() => setCurrentView('reps')}
                className="group relative p-8 rounded-lg bg-gradient-to-br from-green-900/40 to-emerald-900/40 border-2 border-green-500/30 hover:border-green-500/60 transition-all duration-300 hover:shadow-lg hover:shadow-green-500/20"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
              >
                <div className="text-center space-y-4">
                  <div className="text-6xl">💪</div>
                  <h3 className="text-2xl font-orbitron text-green-400">
                    Rep Counting
                  </h3>
                  <p className="text-gray-400 font-rajdhani text-sm">
                    AI-powered exercise tracking for Bicep Curl, Chest Press, and Tricep Pulldown
                  </p>
                  <div className="flex items-center justify-center gap-2 text-green-300 text-sm font-rajdhani">
                    <span>Track Reps</span>
                    <span>→</span>
                  </div>
                </div>
                <div className="absolute inset-0 rounded-lg bg-green-500/10 opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
              </motion.button>
            </div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3 }}
              className="max-w-2xl mx-auto p-4 bg-gradient-to-r from-purple-900/20 to-pink-900/20 rounded-lg border border-purple-500/20"
            >
              <p className="text-center text-gray-400 font-rajdhani text-sm">
                💡 <span className="text-purple-300">Tip:</span> Connect Bluetooth before using Rep Counting for real-time tracking
              </p>
            </motion.div>
          </motion.div>
        )}

        {currentView === 'equipment' && (
          <div>
            <div className="mb-4 p-4 bg-cyan-900/30 rounded-lg">
              <h2 className="text-2xl font-orbitron text-cyan-400 text-center">
                🏋️ Equipment Status
              </h2>
            </div>
            <EquipmentGrid />
          </div>
        )}

        {currentView === 'reps' && <RepCounting />}
      </main>

      <SmartGymBLE 
        onEquipmentChange={handleEquipmentChange}
        onRepData={handleRepData}
        onConnectionChange={handleConnectionChange}
        onReset={handleReset}
      />
      <NotificationHandler onNotify={(equipmentName, userName) => {
        console.log(`Notification: ${userName}'s turn for ${equipmentName}`);
      }} />
    </div>
  );
};

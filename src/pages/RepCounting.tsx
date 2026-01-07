import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import { database, auth } from '../services/firebaseService';
import { ref, onValue } from 'firebase/database';

/**
 * Rep Counting Page - Dedicated view for AI-powered exercise tracking
 * 
 * This page displays real-time rep counts for all supported equipment
 * where the current user is actively performing exercises.
 * 
 * Supported Equipment:
 * - EQP001: Chest Press (Arduino ID 1)
 * - EQP002: Lat Pulldown (Arduino ID 3)
 * - EQP003: Bicep Curl (Arduino ID 5)
 * 
 * Data Source: Arduino Edge Impulse ML model via BLE
 */

interface RepCountData {
  equipmentId: string;
  equipmentName: string;
  currentUser: string | null;
  repCount: number;
  lastRepTimestamp: number | null;
  timerStart: number | null;
  timerEnd: number | null;
}

export const RepCounting = () => {
  const [repData, setRepData] = useState<RepCountData[]>([]);
  const [loading, setLoading] = useState(true);
  const user = auth.currentUser;
  const userIdentifier = user?.displayName || user?.email;

  // Equipment that supports rep counting (matches Arduino IDs: 1, 3, 5)
  const REP_COUNTING_EQUIPMENT = [
    { id: 'EQP001', name: 'Chest Press', icon: '🏋️', color: 'from-blue-900/40 to-cyan-900/40' },
    { id: 'EQP002', name: 'Lat Pulldown', icon: '🔽', color: 'from-purple-900/40 to-pink-900/40' },
    { id: 'EQP003', name: 'Bicep Curl', icon: '💪', color: 'from-green-900/40 to-emerald-900/40' },
  ];

  useEffect(() => {
    console.log('🏋️ RepCounting page mounted, subscribing to equipment data');
    console.log('  Current user:', userIdentifier);
    setLoading(true);
    
    const equipmentRef = ref(database, 'equipments');
    
    const unsubscribe = onValue(equipmentRef, (snapshot) => {
      const data = snapshot.val();
      if (data) {
        // Filter only rep-counting equipment
        const repEquipment = REP_COUNTING_EQUIPMENT.map(equipment => {
          const equipmentData = data[equipment.id];
          return {
            equipmentId: equipment.id,
            equipmentName: equipment.name,
            currentUser: equipmentData?.currentUser || null,
            repCount: equipmentData?.repCount || 0,
            lastRepTimestamp: equipmentData?.lastRepTimestamp || null,
            timerStart: equipmentData?.timerStart || null,
            timerEnd: equipmentData?.timerEnd || null,
          };
        });
        
        console.log('📊 Rep counting equipment data:', repEquipment);
        setRepData(repEquipment);
        setLoading(false);
      }
    }, (error) => {
      console.error('❌ Failed to load rep counting data:', error);
      setLoading(false);
    });

    return () => {
      console.log('🔌 RepCounting page unmounting');
      unsubscribe();
    };
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-cyan-500"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="text-center"
      >
        <h2 className="text-3xl font-orbitron text-cyan-400 mb-2">
          💪 AI-Powered Rep Counting
        </h2>
        <p className="text-gray-400 font-rajdhani">
          Real-time exercise tracking using Edge Impulse ML model
        </p>
      </motion.div>

      {/* Rep Count Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {REP_COUNTING_EQUIPMENT.map((equipment, index) => {
          const data = repData.find(d => d.equipmentId === equipment.id);
          const isCurrentUser = data?.currentUser?.toLowerCase().trim() === userIdentifier?.toLowerCase().trim();
          const isInUse = data?.currentUser !== null;
          
          // Debug logging
          if (data?.currentUser) {
            console.log(`[RepCounting] ${equipment.name}:`, {
              currentUser: data.currentUser,
              userIdentifier: userIdentifier,
              isCurrentUser: isCurrentUser,
              repCount: data.repCount
            });
          }
          
          // Calculate time remaining
          let timeRemaining = null;
          if (data?.timerStart && data?.timerEnd) {
            const remaining = Math.max(0, Math.floor((data.timerEnd - Date.now()) / 1000));
            timeRemaining = remaining;
          }

          return (
            <motion.div
              key={equipment.id}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: index * 0.1 }}
              className={`relative p-6 rounded-lg backdrop-blur-md border transition-all duration-300
                ${isCurrentUser && isInUse
                  ? `bg-gradient-to-r ${equipment.color} border-green-500/50 shadow-lg shadow-green-500/20`
                  : isInUse
                  ? 'bg-gradient-to-r from-gray-900/30 to-gray-800/30 border-gray-500/20'
                  : 'bg-gradient-to-r from-gray-900/20 to-gray-800/20 border-gray-500/10 opacity-60'
                }`}
            >
              {/* Equipment Header */}
              <div className="flex items-center gap-3 mb-4">
                <span className="text-4xl">{equipment.icon}</span>
                <div>
                  <h3 className="text-xl font-orbitron text-cyan-400">
                    {equipment.name}
                  </h3>
                  <p className="text-xs text-gray-500 font-rajdhani">
                    {equipment.id}
                  </p>
                </div>
              </div>

              {/* Status */}
              {isInUse ? (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400 font-rajdhani">
                    <span className="text-purple-300">In Use:</span> {data.currentUser}
                  </p>

                  {isCurrentUser && (
                    <>
                      {/* Rep Counter - Large Display */}
                      <motion.div 
                        className="text-center py-6 bg-gradient-to-r from-green-900/60 to-cyan-900/60 rounded-lg border border-green-500/30"
                        initial={{ scale: 0.9 }}
                        animate={{ scale: 1 }}
                      >
                        <p className="text-sm text-gray-300 font-rajdhani mb-2">
                          Reps Completed:
                        </p>
                        <motion.p 
                          className="text-6xl font-orbitron font-bold text-green-400"
                          key={data?.repCount}
                          initial={{ scale: 1.3, color: '#10b981' }}
                          animate={{ scale: 1, color: '#4ade80' }}
                          transition={{ duration: 0.3 }}
                        >
                          {data?.repCount || 0}
                        </motion.p>
                        <p className="text-xs text-yellow-400 font-rajdhani mt-3 flex items-center justify-center gap-1">
                          💪 AI-powered rep counting active
                        </p>
                      </motion.div>

                      {/* Timer */}
                      {timeRemaining !== null && (
                        <p className="text-center text-cyan-300 font-orbitron text-sm">
                          ⏱️ {Math.floor(timeRemaining / 60)}:{(timeRemaining % 60).toString().padStart(2, '0')} remaining
                        </p>
                      )}

                      {/* Last Rep Time */}
                      {data?.lastRepTimestamp && (
                        <p className="text-center text-gray-500 text-xs font-rajdhani">
                          Last rep: {new Date(data.lastRepTimestamp).toLocaleTimeString()}
                        </p>
                      )}
                    </>
                  )}

                  {!isCurrentUser && (
                    <p className="text-center text-yellow-400 text-sm font-rajdhani mt-4">
                      🔒 Another user is exercising
                    </p>
                  )}
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-gray-500 font-rajdhani mb-2">
                    Equipment Available
                  </p>
                  <p className="text-xs text-gray-600 font-rajdhani">
                    Start using equipment to track reps
                  </p>
                </div>
              )}

              {/* Active Indicator */}
              {isCurrentUser && isInUse && (
                <motion.div
                  className="absolute top-2 right-2 w-3 h-3 bg-green-500 rounded-full"
                  animate={{ scale: [1, 1.2, 1] }}
                  transition={{ repeat: Infinity, duration: 2 }}
                >
                  <span className="absolute inset-0 rounded-full bg-green-400 animate-ping opacity-75"></span>
                </motion.div>
              )}
            </motion.div>
          );
        })}
      </div>

      {/* Info Section */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5 }}
        className="mt-8 p-4 bg-gradient-to-r from-cyan-900/20 to-purple-900/20 rounded-lg border border-cyan-500/20"
      >
        <h4 className="text-lg font-orbitron text-cyan-400 mb-2">
          📱 How It Works
        </h4>
        <ul className="space-y-2 text-sm text-gray-400 font-rajdhani">
          <li>✓ Arduino Nano 33 BLE Sense detects motion via IMU sensor</li>
          <li>✓ Edge Impulse ML model classifies exercise movements</li>
          <li>✓ Rep counts update in real-time via Bluetooth</li>
          <li>✓ Only visible when you're actively using the equipment</li>
          <li>✓ Automatically resets when you finish your session</li>
        </ul>
      </motion.div>
    </div>
  );
};

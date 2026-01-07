import { useEffect, useState } from 'react';
import { EquipmentCard } from './EquipmentCard';
import { motion } from 'framer-motion';
import { ref, onValue } from 'firebase/database';
import { database } from '../services/firebaseService';

interface Equipment {
  id: string;
  name: string;
  currentUser: string | null;
  reservedQueue: string[];
  timerStart: number | null;
  timerEnd: number | null;
  repCount?: number;           // Rep count from Arduino ML model
  lastRepTimestamp?: number;   // Timestamp of last rep counted
}

export const EquipmentGrid = () => {
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    console.log('🎯 EquipmentGrid mounting...');
    setLoading(true);
    const equipmentRef = ref(database, 'equipments');
    
    const unsubscribe = onValue(equipmentRef, (snapshot) => {
      console.log('🔥 Firebase onValue triggered!');
      console.log('🔥 Raw Firebase data:', snapshot.val());
      const data = snapshot.val();
      if (data) {
        const equipmentList = Object.entries(data)
          .map(([id, details]) => ({
            id,
            ...(details as Omit<Equipment, 'id'>),
          }))
          .filter(eq => eq.name && eq.id); // Filter out invalid entries
        
        console.log('📊 Parsed Equipment list:', equipmentList);
        console.log('📊 Equipment states:', equipmentList.map(e => ({
          id: e.id,
          name: e.name,
          inUse: !!e.currentUser,
          user: e.currentUser
        })));
        
        if (equipmentList.length === 0) {
          console.warn('⚠️ All equipment entries are missing required fields (name or id)');
        }
        
        setEquipment(equipmentList);
        setError(null);
        setLoading(false);
      } else {
        console.log('⚠️ No equipment data found, initializing...');
        // Import and call initializeEquipmentData here
        import('../services/initializeData').then(module => {
          module.initializeEquipmentData()
            .then(() => {
              console.log('✅ Equipment data initialized');
            })
            .catch(err => {
              setError('Failed to initialize equipment data');
              console.error('❌ Init error:', err);
              setLoading(false);
            });
        });
      }
    }, (error) => {
      setError('Failed to load equipment data: ' + error.message);
      console.error('❌ Firebase error:', error);
      setLoading(false);
    });

    return () => {
      console.log('🔌 EquipmentGrid unmounting, unsubscribing from Firebase');
      unsubscribe();
    };
  }, []);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4">
        <div className="animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-cyan-500"></div>
        <p className="text-cyan-400 text-xl font-orbitron">Loading Equipment...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] text-red-400 space-y-4">
        <p className="text-xl">⚠️ Error Loading Equipment</p>
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  console.log('🎨 EquipmentGrid rendering with', equipment.length, 'equipment items');

  if (equipment.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[500px] bg-gradient-to-b from-red-900/20 to-orange-900/20 rounded-lg border-2 border-orange-500/50 p-8 space-y-6">
        <div className="text-8xl animate-pulse">📦</div>
        <p className="text-orange-400 text-3xl font-orbitron">No Equipment Found</p>
        <p className="text-gray-300 font-rajdhani text-lg text-center max-w-md">
          The equipment database appears to be empty. This might happen if:
        </p>
        <ul className="text-gray-400 font-rajdhani space-y-2 text-left">
          <li>• Firebase connection failed</li>
          <li>• Equipment data needs initialization</li>
          <li>• Database permissions issue</li>
        </ul>
        <button 
          onClick={() => window.location.reload()}
          className="px-6 py-3 bg-orange-600 hover:bg-orange-500 text-white font-orbitron rounded-lg transition-colors"
        >
          🔄 Refresh Page
        </button>
      </div>
    );
  }

  return (
    <motion.div 
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 p-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      {equipment.map((eq) => {
        console.log('🔧 Rendering equipment card:', eq.id, eq.name);
        return (
          <EquipmentCard
            key={eq.id}
            id={eq.id}
            name={eq.name}
            currentUser={eq.currentUser}
            reservedQueue={eq.reservedQueue}
            timerStart={eq.timerStart}
            timerEnd={eq.timerEnd}
            allEquipment={equipment}
            repCount={eq.repCount}
            lastRepTimestamp={eq.lastRepTimestamp}
          />
        );
      })}
    </motion.div>
  );
};
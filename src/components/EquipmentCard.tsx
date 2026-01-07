import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import { auth } from '../services/firebaseService';
import { updateEquipmentStatus } from '../services/firebaseService';

interface Equipment {
  id: string;
  name: string;
  currentUser: string | null;
  reservedQueue: string[];
  timerStart: number | null;
  timerEnd: number | null;
  repCount?: number;           // Current session rep count (from ML model)
  lastRepTimestamp?: number;   // Last time a rep was counted
}

interface EquipmentCardProps {
  id: string;
  name: string;
  currentUser: string | null;
  reservedQueue: string[];
  timerStart: number | null;
  timerEnd: number | null;
  allEquipment: Equipment[];
  repCount?: number;           // Rep count from Arduino ML model
  lastRepTimestamp?: number;   // Timestamp of last rep
}

const getEquipmentIcon = (name: string | undefined) => {
  // Safety check for undefined name
  if (!name) return '❓';
  
  // Convert equipment name to lowercase for comparison
  const lowerName = name.toLowerCase();
  if (lowerName.includes('chest')) return '🏋️';
  if (lowerName.includes('leg')) return '🦵';
  if (lowerName.includes('treadmill')) return '🏃';
  if (lowerName.includes('bicep') || lowerName.includes('curl')) return '💪';
  if (lowerName.includes('lat') || lowerName.includes('pulldown')) return '🔄';
  if (lowerName.includes('shoulder')) return '🤸';
  return '🎯';
};

export const EquipmentCard = ({
  id,
  name,
  currentUser,
  reservedQueue = [],
  timerStart,
  timerEnd,
  allEquipment,
  repCount = 0,
  lastRepTimestamp,
}: EquipmentCardProps) => {
  const [isReserving, setIsReserving] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);
  const [longPressTimer, setLongPressTimer] = useState<number | null>(null);
  const [displayRepCount, setDisplayRepCount] = useState(repCount);
  const user = auth.currentUser;

    console.log('EquipmentCard rendering:', { id, name, currentUser, reservedQueue, repCount });

  // Check if user is already using another equipment
  const isUserUsingOtherEquipment = () => {
    if (!currentUserIdentifier) return false;
    
    return allEquipment.some(eq => 
      eq.id !== id && // Not this equipment
      getUserIdentifier(eq.currentUser) === currentUserIdentifier && // User is using it
      eq.timerStart !== null // Timer is active
    );
  };

  // Get which equipment user is currently using
  const getUserCurrentEquipment = () => {
    if (!currentUserIdentifier) return null;
    
    const currentEq = allEquipment.find(eq => 
      getUserIdentifier(eq.currentUser) === currentUserIdentifier && 
      eq.timerStart !== null
    );
    
    return currentEq?.name || null;
  };

  // Get normalized user identifier (for comparison)
  const getUserIdentifier = (userName: string | null | undefined): string | null => {
    if (!userName || typeof userName !== 'string') return null;
    return userName.toLowerCase().trim();
  };

  const currentUserIdentifier = getUserIdentifier(user?.displayName || user?.email);

  // Check if this user is the current user of the equipment
  const isCurrentUser = currentUser && currentUserIdentifier === getUserIdentifier(currentUser);

  /**
   * Rep Counting Feature - AI-Powered Exercise Tracking
   * 
   * Equipment that supports ML-based rep counting:
   * - EQP001: Chest Press (detects forward-back motion via accelerometer)
   * - EQP002: Lat Pulldown (detects pull-down motion via accelerometer)
   * - EQP003: Bicep Curl (detects up-down motion via accelerometer)
   * 
   * How it works:
   * 1. Arduino Nano 33 BLE Sense reads LSM9DS1 IMU accelerometer data
   * 2. Edge Impulse ML model classifies movements in real-time
   * 3. Rep counts transmitted via BLE as "bicep,chest,tricep" string
   * 4. Dashboard parses and updates Firebase for respective equipment
   * 5. UI displays animated rep count only for current user
   * 
   * Rep count resets:
   * - When user finishes using equipment (handleFinishUsing)
   * - When equipment is released (no current user)
   * - When new user starts using equipment (handleStartUsing)
   */
  const supportsRepCounting = ['EQP001', 'EQP002', 'EQP003'].includes(id);

  // Rep count animation effect - smoothly update display when rep count changes
  useEffect(() => {
    if (repCount !== displayRepCount) {
      // Animate the change with a slight delay for visual effect
      const timer = setTimeout(() => {
        setDisplayRepCount(repCount);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [repCount, displayRepCount]);

  // Reset rep count when equipment is released (no current user)
  useEffect(() => {
    if (!currentUser) {
      setDisplayRepCount(0);
    }
  }, [currentUser]);

  // Timer countdown effect
  useEffect(() => {
    if (timerStart && timerEnd) {
      const interval = setInterval(() => {
        const now = Date.now();
        if (now >= timerEnd) {
          setTimeRemaining(0);
          // Don't auto-release via BLE - Arduino handles this
        } else {
          setTimeRemaining(Math.floor((timerEnd - now) / 1000));
        }
      }, 1000);

      return () => clearInterval(interval);
    } else {
      setTimeRemaining(null);
    }
    return undefined;
  }, [timerStart, timerEnd]);

  const handleStartUsing = async () => {
    if (!user) return;
    const userName = user.displayName || user.email;
    if (!userName) return;
    
    // Check if user is already using another equipment
    if (isUserUsingOtherEquipment()) {
      const currentEquipmentName = getUserCurrentEquipment();
      alert(`⚠️ You're already using ${currentEquipmentName}!\n\nPlease finish using it first, or join the queue for this equipment.`);
      return;
    }
    
    setIsProcessing(true);
    try {
      await updateEquipmentStatus(id, {
        currentUser: userName,
        reservedQueue: reservedQueue || [],
        timerStart: Date.now(),
        timerEnd: Date.now() + 10 * 60 * 1000, // 10 minutes
        repCount: 0,  // Start with 0 reps for new session
        lastRepTimestamp: null,
      });
      setIsReserving(false);
    } catch (error) {
      console.error('Failed to start using equipment:', error);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFinishUsing = async () => {
    if (!user) return;
    const userName = user.displayName || user.email;
    if (!userName) return;
    
    setIsProcessing(true);
    try {
      let nextUser = null;
      let newQueue = reservedQueue ? [...reservedQueue] : [];
      
      // If there's someone in queue, promote them
      if (newQueue.length > 0) {
        [nextUser, ...newQueue] = newQueue;
        
        // Notify the promoted user
        if (nextUser) {
          // Trigger notification
          if ((window as any).triggerEquipmentNotification) {
            (window as any).triggerEquipmentNotification(name, nextUser);
          }
          
          // Start timer for next user, reset rep count
          await updateEquipmentStatus(id, {
            currentUser: nextUser,
            reservedQueue: newQueue,
            timerStart: Date.now(),
            timerEnd: Date.now() + 10 * 60 * 1000, // 10 minutes
            repCount: 0,  // Reset rep count for next user
            lastRepTimestamp: null,
          });
        }
      } else {
        // No one in queue, mark as available and reset rep count
        await updateEquipmentStatus(id, {
          currentUser: null,
          reservedQueue: [],
          timerStart: null,
          timerEnd: null,
          repCount: 0,  // Reset rep count when equipment released
          lastRepTimestamp: null,
        });
      }
    } catch (error) {
      console.error('Failed to finish using equipment:', error);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleJoinQueue = async () => {
    if (!user) return;
    const userName = user.displayName || user.email;
    if (!userName) return;
    
    setIsProcessing(true);
    try {
      const newQueue = reservedQueue ? [...reservedQueue] : [];
      // Check if user is already in queue (using normalized comparison)
      const alreadyInQueue = newQueue.some(queueUser => 
        getUserIdentifier(queueUser) === getUserIdentifier(userName)
      );
      
      if (!alreadyInQueue) {
        newQueue.push(userName);
        await updateEquipmentStatus(id, {
          currentUser,
          reservedQueue: newQueue,
        });
      }
      setIsReserving(false);
    } catch (error) {
      console.error('Failed to join queue:', error);
    } finally {
      setIsProcessing(false);
    }
  };

  // Handle long press for reservation
  const handleTouchStart = () => {
    if (!isCurrentUser) {
      const timer = setTimeout(() => {
        setIsReserving(true);
      }, 800); // 0.8 seconds for long press
      setLongPressTimer(timer as any);
    }
  };

  const handleTouchEnd = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      setLongPressTimer(null);
    }
  };

  const handleLeaveQueue = async () => {
    if (!user) return;
    const userName = user.displayName || user.email;
    if (!userName) return;
    
    setIsProcessing(true);
    try {
      // Remove user from queue using normalized comparison
      const newQueue = reservedQueue ? reservedQueue.filter(queueUser => 
        getUserIdentifier(queueUser) !== getUserIdentifier(userName)
      ) : [];
      await updateEquipmentStatus(id, {
        currentUser: currentUser,
        reservedQueue: newQueue,
      });
    } catch (error) {
      console.error('Failed to leave queue:', error);
    } finally {
      setIsProcessing(false);
    }
  };

  const isInQueue = user && reservedQueue ? reservedQueue.some(queueUser => 
    getUserIdentifier(queueUser) === currentUserIdentifier
  ) : false;
  
  const handlePress = () => {
    if (!user) return;
    setIsReserving(!isReserving);
  };

  return (
    <motion.div
      data-equipment-id={id}
      className={`relative p-6 rounded-lg backdrop-blur-md border transition-all duration-300
        ${currentUser 
          ? 'bg-gradient-to-r from-cyan-900/30 to-purple-900/30 border-cyan-500/40 animate-pulse-glow'
          : 'bg-gradient-to-r from-gray-900/30 to-gray-800/30 border-gray-500/20'
        }`}
      onClick={handlePress}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onMouseDown={handleTouchStart}
      onMouseUp={handleTouchEnd}
      onMouseLeave={handleTouchEnd}
      whileHover={{ scale: 1.05 }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      <div className="flex items-center gap-4 mb-4">
        <span className="text-3xl">{getEquipmentIcon(name)}</span>
        <h3 className="text-2xl font-orbitron text-cyan-400">{name}</h3>
      </div>
      
      {currentUser ? (
        <div className="space-y-2">
          <p className="text-purple-300 font-rajdhani">
            <span className="text-sm text-gray-400">In Use:</span> {currentUser}
          </p>
          {timeRemaining !== null && (
            <p className="text-cyan-300 font-orbitron">
              {Math.floor(timeRemaining / 60)}:{(timeRemaining % 60).toString().padStart(2, '0')} left
            </p>
          )}
          
          {/* Rep Counter Display - Only show for supported equipment when in use */}
          {supportsRepCounting && isCurrentUser && (
            <motion.div 
              className="mt-3 p-3 bg-gradient-to-r from-green-900/40 to-cyan-900/40 rounded-md border border-green-500/30"
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.3 }}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm text-gray-300 font-rajdhani">Reps Completed:</span>
                <motion.span 
                  className="text-2xl font-orbitron text-green-400 font-bold"
                  key={displayRepCount}
                  initial={{ scale: 1.5, color: '#10b981' }}
                  animate={{ scale: 1, color: '#4ade80' }}
                  transition={{ duration: 0.3 }}
                >
                  {displayRepCount}
                </motion.span>
              </div>
              <p className="text-xs text-gray-500 mt-1 font-rajdhani">
                💪 AI-powered rep counting active
              </p>
            </motion.div>
          )}
        </div>
      ) : (
        <p className="text-green-400 font-rajdhani font-semibold tracking-wider">Available</p>
      )}

      {reservedQueue && reservedQueue.length > 0 && (
        <div className="mt-4 border-t border-purple-500/20 pt-2">
          <p className="text-sm">
            <span className="text-gray-400 font-rajdhani">Next:</span>{' '}
            <span className="text-purple-300 font-rajdhani">{reservedQueue.join(', ')}</span>
          </p>
        </div>
      )}

      {/* Action Modal */}
      {isReserving && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="absolute inset-0 bg-black/80 backdrop-blur-sm rounded-lg flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="text-center p-6">
            <h4 className="text-xl font-orbitron text-cyan-400 mb-4">{name}</h4>
            
            {/* Warning if user is already using another equipment */}
            {isUserUsingOtherEquipment() && !currentUser && (
              <div className="mb-4 p-3 bg-yellow-900/30 border border-yellow-500/50 rounded-md">
                <p className="text-yellow-300 text-sm font-rajdhani">
                  ⚠️ You're currently using {getUserCurrentEquipment()}
                </p>
                <p className="text-yellow-400/70 text-xs mt-1">
                  Finish using it first or join queue instead
                </p>
              </div>
            )}
            
            <div className="space-y-4">
              {!currentUser && !isInQueue && (
                <button
                  onClick={handleStartUsing}
                  disabled={isProcessing}
                  className="w-full px-4 py-2 bg-green-600 rounded-md hover:bg-green-700 disabled:opacity-50"
                >
                  {isProcessing ? 'Processing...' : 'Start Using'}
                </button>
              )}
              
              {isCurrentUser && (
                <button
                  onClick={handleFinishUsing}
                  disabled={isProcessing}
                  className="w-full px-4 py-2 bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50"
                >
                  {isProcessing ? 'Processing...' : 'Finish Using'}
                </button>
              )}

              {currentUser && !isCurrentUser && !isInQueue && (
                <button
                  onClick={handleJoinQueue}
                  disabled={isProcessing}
                  className="w-full px-4 py-2 bg-purple-600 rounded-md hover:bg-purple-700 disabled:opacity-50"
                >
                  {isProcessing ? 'Processing...' : 'Join Queue'}
                </button>
              )}

              {isInQueue && (
                <button
                  onClick={handleLeaveQueue}
                  disabled={isProcessing}
                  className="w-full px-4 py-2 bg-yellow-600 rounded-md hover:bg-yellow-700 disabled:opacity-50"
                >
                  {isProcessing ? 'Processing...' : 'Leave Queue'}
                </button>
              )}

              <button
                onClick={() => setIsReserving(false)}
                disabled={isProcessing}
                className="w-full px-4 py-2 bg-gray-600 rounded-md hover:bg-gray-700 disabled:opacity-50"
              >
                Close
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </motion.div>
  );
};
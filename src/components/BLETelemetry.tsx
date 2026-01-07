/**
 * BLE Telemetry Component
 * 
 * Displays live BLE events in real-time for debugging and monitoring.
 * Shows all equipment changes, rep counting, and state transitions.
 */

import { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export interface TelemetryEvent {
  id: string;
  timestamp: Date;
  type: 'BLE' | 'RFID' | 'REP' | 'STATE' | 'CMD';
  message: string;
  data?: any;
}

interface BLETelemetryProps {
  maxEvents?: number;
}

export const BLETelemetry = ({ maxEvents = 50 }: BLETelemetryProps) => {
  const [events, setEvents] = useState<TelemetryEvent[]>([]);
  const [isExpanded, setIsExpanded] = useState(true);
  const eventsEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom when new events arrive
  useEffect(() => {
    if (isExpanded) {
      eventsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [events, isExpanded]);

  // Expose addEvent function globally for BLE service to use
  useEffect(() => {
    (window as any).addTelemetryEvent = (
      type: TelemetryEvent['type'],
      message: string,
      data?: any
    ) => {
      const event: TelemetryEvent = {
        id: `${Date.now()}-${Math.random()}`,
        timestamp: new Date(),
        type,
        message,
        data,
      };

      setEvents((prev) => {
        const newEvents = [...prev, event];
        // Keep only the last maxEvents
        return newEvents.slice(-maxEvents);
      });
    };

    return () => {
      delete (window as any).addTelemetryEvent;
    };
  }, [maxEvents]);

  const clearEvents = () => {
    setEvents([]);
  };

  const getEventIcon = (type: TelemetryEvent['type']) => {
    switch (type) {
      case 'BLE':
        return '🔵';
      case 'RFID':
        return '📡';
      case 'REP':
        return '💪';
      case 'STATE':
        return '🔄';
      case 'CMD':
        return '⚙️';
      default:
        return '📋';
    }
  };

  const getEventColor = (type: TelemetryEvent['type']) => {
    switch (type) {
      case 'BLE':
        return 'text-blue-400 border-blue-500/30 bg-blue-500/10';
      case 'RFID':
        return 'text-purple-400 border-purple-500/30 bg-purple-500/10';
      case 'REP':
        return 'text-green-400 border-green-500/30 bg-green-500/10';
      case 'STATE':
        return 'text-yellow-400 border-yellow-500/30 bg-yellow-500/10';
      case 'CMD':
        return 'text-orange-400 border-orange-500/30 bg-orange-500/10';
      default:
        return 'text-gray-400 border-gray-500/30 bg-gray-500/10';
    }
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="fixed bottom-4 right-4 w-96 max-h-96 bg-gray-900/95 backdrop-blur-sm border border-cyan-500/30 rounded-lg shadow-2xl overflow-hidden z-50"
    >
      {/* Header */}
      <div className="flex items-center justify-between p-3 border-b border-cyan-500/30 bg-gray-800/50">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse" />
          <h3 className="text-sm font-rajdhani font-bold text-cyan-400">
            BLE TELEMETRY
          </h3>
          <span className="text-xs text-gray-500">({events.length})</span>
        </div>
        <div className="flex gap-2">
          <button
            onClick={clearEvents}
            className="px-2 py-1 text-xs text-gray-400 hover:text-white transition-colors"
            title="Clear events"
          >
            🗑️
          </button>
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="px-2 py-1 text-xs text-gray-400 hover:text-white transition-colors"
            title={isExpanded ? 'Collapse' : 'Expand'}
          >
            {isExpanded ? '▼' : '▲'}
          </button>
        </div>
      </div>

      {/* Events List */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            className="overflow-y-auto max-h-80 scrollbar-thin scrollbar-thumb-cyan-500/30 scrollbar-track-gray-800"
          >
            {events.length === 0 ? (
              <div className="p-4 text-center text-gray-500 text-sm">
                Waiting for BLE events...
              </div>
            ) : (
              <div className="p-2 space-y-1">
                {events.map((event) => (
                  <motion.div
                    key={event.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    className={`p-2 rounded border text-xs font-mono ${getEventColor(
                      event.type
                    )}`}
                  >
                    <div className="flex items-start gap-2">
                      <span className="text-base">{getEventIcon(event.type)}</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-bold">[{event.type}]</span>
                          <span className="text-gray-500 text-[10px]">
                            {formatTime(event.timestamp)}
                          </span>
                        </div>
                        <div className="text-white/90 break-words">
                          {event.message}
                        </div>
                        {event.data && (
                          <div className="mt-1 text-gray-400 text-[10px]">
                            {JSON.stringify(event.data)}
                          </div>
                        )}
                      </div>
                    </div>
                  </motion.div>
                ))}
                <div ref={eventsEndRef} />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

// Utility function to add telemetry events from anywhere in the app
export const addTelemetryEvent = (
  type: TelemetryEvent['type'],
  message: string,
  data?: any
) => {
  if ((window as any).addTelemetryEvent) {
    (window as any).addTelemetryEvent(type, message, data);
  }
};

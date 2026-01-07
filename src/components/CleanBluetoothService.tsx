/**
 * ═══════════════════════════════════════════════════════════════
 * SMARTGYM - CLEAN WEB BLUETOOTH SERVICE
 * ═══════════════════════════════════════════════════════════════
 * 
 * This service connects to Arduino Nano 33 BLE Sense running
 * SmartGym firmware with clean BLE architecture.
 * 
 * Service UUID: 19b10000-e8f2-537e-4f6c-d104768a1214
 * 
 * Characteristics:
 * - Equipment ID (19b10001): Byte (1, 3, 5, 0=disconnect)
 * - Rep Data (19b10002): String ("a5", "b3", etc.)
 * 
 * Error Prevention:
 * ✓ Explicit service UUID in requestDevice filter
 * ✓ Proper GATT connection with retry logic
 * ✓ Service discovery error handling
 * ✓ Characteristic discovery validation
 * ✓ Notification subscription checks
 * ✓ Disconnect event handling with cleanup
 * ✓ Reconnection support
 * 
 * State Management:
 * - Tracks current equipment ID
 * - Auto-drops equipment on disconnect with no reps
 * - Maintains connection state
 */

import { useState, useRef } from 'react';
import { addTelemetryEvent } from './BLETelemetry';

interface BluetoothServiceProps {
  onEquipmentChange: (equipmentId: number) => void;
  onRepData: (repData: string) => void;
  onConnectionChange: (connected: boolean) => void;
  onReset?: () => void;  // Callback when reset button is clicked
}

// ═══════════════════════════════════════════════════════════════
// BLE UUID CONFIGURATION
// ═══════════════════════════════════════════════════════════════
const SERVICE_UUID = '19b10000-e8f2-537e-4f6c-d104768a1214';
const EQUIPMENT_CHAR_UUID = '19b10001-e8f2-537e-4f6c-d104768a1214';
const REP_CHAR_UUID = '19b10002-e8f2-537e-4f6c-d104768a1214';

export const CleanBluetoothService = ({ 
  onEquipmentChange, 
  onRepData,
  onConnectionChange,
  onReset
}: BluetoothServiceProps) => {
  
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState<string>('');
  
  // Refs to maintain BLE objects across renders
  const deviceRef = useRef<BluetoothDevice | null>(null);
  const gattServerRef = useRef<BluetoothRemoteGATTServer | null>(null);
  const equipmentCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const repCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  
  // Track state
  const currentEquipmentRef = useRef<number>(0);
  const repCountRef = useRef<number>(0);

  /**
   * ═══════════════════════════════════════════════════════════════
   * CONNECT TO DEVICE
   * ═══════════════════════════════════════════════════════════════
   */
  const connect = async () => {
    try {
      setIsConnecting(true);
      setError(null);
      console.log('🔵 Starting BLE connection...');
      addTelemetryEvent('BLE', 'Connection requested');
      
      // STEP 1: Check Web Bluetooth support
      if (!navigator.bluetooth) {
        throw new Error('Web Bluetooth not supported. Use Chrome/Edge on desktop.');
      }
      
      // STEP 2: Request device with explicit service filter
      console.log('📡 Requesting device...');
      console.log('  Service UUID:', SERVICE_UUID);
      
      const device = await navigator.bluetooth.requestDevice({
        filters: [{
          services: [SERVICE_UUID]
        }],
        optionalServices: [SERVICE_UUID]  // Explicitly grant permission
      });
      
      console.log('✓ Device selected:', device.name || device.id);
      addTelemetryEvent('BLE', `Device selected: ${device.name || device.id}`);
      setDeviceName(device.name || 'SmartGym');
      deviceRef.current = device;
      
      // STEP 3: Add disconnect listener BEFORE connecting
      device.addEventListener('gattserverdisconnected', handleDisconnect);
      
      // STEP 4: Connect to GATT server with retry logic
      console.log('🔌 Connecting to GATT server...');
      const gattServer = await connectWithRetry(device, 3);
      
      if (!gattServer) {
        throw new Error('Failed to connect to GATT server after 3 attempts');
      }
      
      console.log('✓ GATT connected');
      addTelemetryEvent('BLE', 'GATT server connected');
      gattServerRef.current = gattServer;
      
      // STEP 5: Discover service
      console.log('🔍 Discovering service...');
      const service = await gattServer.getPrimaryService(SERVICE_UUID);
      console.log('✓ Service found');
      addTelemetryEvent('BLE', 'Service discovered', { uuid: SERVICE_UUID });
      
      // STEP 6: Discover characteristics
      console.log('🔍 Discovering characteristics...');
      const equipmentChar = await service.getCharacteristic(EQUIPMENT_CHAR_UUID);
      const repChar = await service.getCharacteristic(REP_CHAR_UUID);
      console.log('✓ Characteristics found');      addTelemetryEvent('BLE', 'Characteristics ready');      
      equipmentCharRef.current = equipmentChar;
      repCharRef.current = repChar;
      
      // STEP 7: Subscribe to notifications
      console.log('📡 Starting notifications...');
      
      // Equipment notifications
      equipmentChar.addEventListener('characteristicvaluechanged', handleEquipmentNotification);
      await equipmentChar.startNotifications();
      console.log('  ✓ Equipment notifications active');
      addTelemetryEvent('BLE', 'Equipment notifications active');
      
      // Rep data notifications
      repChar.addEventListener('characteristicvaluechanged', handleRepNotification);
      await repChar.startNotifications();
      console.log('  ✓ Rep notifications active');
      addTelemetryEvent('BLE', 'Rep notifications active');
      
      // STEP 8: Connection complete
      setIsConnected(true);
      setIsConnecting(false);
      onConnectionChange(true);
      console.log('✅ Connection complete!');
      addTelemetryEvent('BLE', '✅ CONNECTED - System ready', { device: deviceRef.current?.name });
      
    } catch (err) {
      console.error('❌ Connection failed:', err);
      addTelemetryEvent('BLE', `❌ Connection failed: ${err}`);
      handleConnectionError(err);
      cleanup();
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * GATT CONNECTION WITH RETRY
   * ═══════════════════════════════════════════════════════════════
   */
  const connectWithRetry = async (
    device: BluetoothDevice, 
    maxAttempts: number
  ): Promise<BluetoothRemoteGATTServer | null> => {
    
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        console.log(`  Attempt ${attempt}/${maxAttempts}...`);
        
        if (!device.gatt) {
          throw new Error('GATT not available on device');
        }
        
        const server = await device.gatt.connect();
        console.log(`  ✓ Connected on attempt ${attempt}`);
        return server;
        
      } catch (err) {
        console.error(`  ❌ Attempt ${attempt} failed:`, err);
        
        if (attempt === maxAttempts) {
          return null;
        }
        
        // Wait 1 second before retry
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    
    return null;
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * EQUIPMENT NOTIFICATION HANDLER
   * ═══════════════════════════════════════════════════════════════
   */
  const handleEquipmentNotification = (event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    if (!target.value) return;
    
    const equipmentId = target.value.getUint8(0);
    console.log('🔔 Equipment notification:', equipmentId);
    
    // Equipment disconnected
    if (equipmentId === 0) {
      console.log('🔓 Equipment disconnected');
      addTelemetryEvent('RFID', 'Equipment DISCONNECTED', { equipmentId: 0 });
      
      // Check if auto-drop should occur (no reps)
      if (repCountRef.current === 0) {
        console.log('⚠️  Auto-dropping equipment (no reps detected)');
        addTelemetryEvent('STATE', '⚠️ Auto-drop: No reps detected');
      }
      
      currentEquipmentRef.current = 0;
      repCountRef.current = 0;
    } else {
      // New equipment connected
      console.log('✓ Equipment connected:', equipmentId);
      addTelemetryEvent('RFID', `Equipment CONNECTED: ID ${equipmentId}`, { equipmentId });
      addTelemetryEvent('STATE', `Equipment=${equipmentId}, Reps=0`);
      currentEquipmentRef.current = equipmentId;
      repCountRef.current = 0;
    }
    
    onEquipmentChange(equipmentId);
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * REP DATA NOTIFICATION HANDLER
   * ═══════════════════════════════════════════════════════════════
   */
  const handleRepNotification = (event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    if (!target.value) return;
    
    const decoder = new TextDecoder('utf-8');
    const repData = decoder.decode(target.value).trim();
    console.log('🔔 Rep notification:', repData);
    
    // Parse rep data (e.g., "a5" = equipment 'a', 5 reps)
    if (repData.length >= 2) {
      const letter = repData.charAt(0);
      const count = parseInt(repData.substring(1));
      if (!isNaN(count)) {
        repCountRef.current = count;
        addTelemetryEvent('REP', `Rep detected: ${repData}`, { letter, count });
        addTelemetryEvent('STATE', `Equipment=${letter}, Reps=${count}`);
      }
    }
    
    onRepData(repData);
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * DISCONNECT HANDLER
   * ═══════════════════════════════════════════════════════════════
   */
  const handleDisconnect = (event: Event) => {
    console.log('🔴 Device disconnected');
    addTelemetryEvent('BLE', '❌ DISCONNECTED');
    
    // Auto-drop equipment if disconnected with no reps
    if (currentEquipmentRef.current > 0 && repCountRef.current === 0) {
      console.log('⚠️  Auto-dropping equipment (disconnected with no reps)');
      addTelemetryEvent('STATE', '⚠️ Auto-drop on disconnect (no reps)');
      onEquipmentChange(0);
    }
    
    cleanup();
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * MANUAL DISCONNECT
   * ═══════════════════════════════════════════════════════════════
   */
  const disconnect = () => {
    console.log('🔌 Manual disconnect requested');
    addTelemetryEvent('BLE', 'Manual disconnect requested');
    
    if (deviceRef.current?.gatt?.connected) {
      deviceRef.current.gatt.disconnect();
    }
    
    cleanup();
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * RESET REPS
   * ═══════════════════════════════════════════════════════════════
   */
  const resetReps = async () => {
    if (!repCharRef.current) {
      setError('Not connected to device');
      return;
    }
    
    try {
      console.log('🔄 Sending RESET command...');
      addTelemetryEvent('CMD', 'RESET command sent');
      const encoder = new TextEncoder();
      await repCharRef.current.writeValue(encoder.encode('RESET'));
      console.log('✓ Reset command sent');
      addTelemetryEvent('CMD', '✓ RESET confirmed');
      
      // Clear local state
      repCountRef.current = 0;
      currentEquipmentRef.current = 0;
      
      // Notify Dashboard to clear Firebase data
      if (onReset) {
        console.log('📡 Notifying Dashboard of reset...');
        onReset();
      }
      
      addTelemetryEvent('STATE', 'All data cleared');
    } catch (err) {
      console.error('❌ Reset failed:', err);
      setError('Failed to reset reps');
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * ERROR HANDLING
   * ═══════════════════════════════════════════════════════════════
   */
  const handleConnectionError = (err: any) => {
    setIsConnecting(false);
    
    const errorMsg = err instanceof Error ? err.message : String(err);
    
    // User-friendly error messages
    if (errorMsg.includes('User cancelled')) {
      setError('Connection cancelled');
      return;
    }
    
    if (errorMsg.includes('not supported')) {
      setError('Web Bluetooth not supported. Use Chrome/Edge on desktop.');
      return;
    }
    
    if (errorMsg.includes('GATT') || errorMsg.includes('connect')) {
      setError(
        'Connection failed. Troubleshooting:\n' +
        '1. Check Arduino is powered on\n' +
        '2. Check Serial Monitor shows "Ready!"\n' +
        '3. Unpair from Windows Bluetooth settings\n' +
        '4. Reset Arduino and try again'
      );
      return;
    }
    
    if (errorMsg.includes('Service') || errorMsg.includes('Characteristic')) {
      setError(
        'Cannot find SmartGym service. Steps:\n' +
        '1. Re-upload Arduino firmware\n' +
        '2. Check Serial Monitor shows correct UUIDs\n' +
        '3. Press Arduino RESET button\n' +
        '4. Try connecting again'
      );
      return;
    }
    
    setError(`Connection error: ${errorMsg}`);
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * CLEANUP
   * ═══════════════════════════════════════════════════════════════
   */
  const cleanup = () => {
    setIsConnected(false);
    setIsConnecting(false);
    onConnectionChange(false);
    
    // Clear refs
    gattServerRef.current = null;
    equipmentCharRef.current = null;
    repCharRef.current = null;
    
    // Reset state
    currentEquipmentRef.current = 0;
    repCountRef.current = 0;
    
    console.log('✓ Cleanup complete');
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * UI COMPONENT
   * ═══════════════════════════════════════════════════════════════
   */
  return (
    <div className="fixed top-6 left-6 flex flex-col gap-3 z-50">{/* Connection Status */}
      {!isConnected && !isConnecting && (
        <button
          onClick={connect}
          className="px-6 py-3 rounded-full font-orbitron text-sm font-semibold
            bg-gradient-to-r from-cyan-600 to-blue-600 
            hover:from-cyan-500 hover:to-blue-500
            transition-all duration-300 shadow-lg hover:shadow-cyan-500/50
            flex items-center gap-2"
        >
          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
            <path d="M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z"/>
          </svg>
          Connect Bluetooth
        </button>
      )}
      
      {/* Connecting State */}
      {isConnecting && (
        <div className="px-6 py-3 rounded-full font-orbitron text-sm
          bg-yellow-600 flex items-center gap-2">
          <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"/>
          </svg>
          Connecting...
        </div>
      )}
      
      {/* Connected State */}
      {isConnected && (
        <>
          <button
            onClick={disconnect}
            className="px-6 py-3 rounded-full font-orbitron text-sm font-semibold
              bg-green-600 hover:bg-green-500
              transition-all duration-300 shadow-lg
              flex items-center gap-2 relative"
          >
            <span className="absolute inset-0 rounded-full animate-ping bg-green-400 opacity-20"/>
            <svg className="w-5 h-5 relative z-10" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
            </svg>
            <span className="relative z-10">Connected: {deviceName}</span>
          </button>
          
          <button
            onClick={resetReps}
            className="px-6 py-3 rounded-full font-orbitron text-sm font-semibold
              bg-gradient-to-r from-orange-600 to-red-600
              hover:from-orange-500 hover:to-red-500
              transition-all duration-300 shadow-lg
              flex items-center gap-2"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>
            </svg>
            Reset Reps
          </button>
        </>
      )}
      
      {/* Error Message */}
      {error && (
        <div className="bg-red-900/80 backdrop-blur-sm text-red-200 text-xs 
          px-4 py-3 rounded-lg max-w-xs whitespace-pre-line border border-red-700">
          {error}
        </div>
      )}
    </div>
  );
};

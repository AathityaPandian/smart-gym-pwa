/**
 * SmartGym BLE Service - Error-Proof Web Bluetooth
 * 
 * This service implements all error prevention strategies from BLE_ARCHITECTURE.md
 * 
 * Service: 19b10000-e8f2-537e-4f6c-d104768a1214
 * Equipment: 19b10001-e8f2-537e-4f6c-d104768a1214 (Byte)
 * Rep Data:  19b10002-e8f2-537e-4f6c-d104768a1214 (String)
 */

import { useState, useRef } from 'react';

interface BLEServiceProps {
  onEquipmentChange: (id: number) => void;
  onRepData: (data: string) => void;
  onConnectionChange: (connected: boolean) => void;
  onReset?: () => void;
}

const SERVICE_UUID = '19b10000-e8f2-537e-4f6c-d104768a1214';
const EQUIPMENT_UUID = '19b10001-e8f2-537e-4f6c-d104768a1214';
const REP_UUID = '19b10002-e8f2-537e-4f6c-d104768a1214';

export const SmartGymBLE = ({ 
  onEquipmentChange, 
  onRepData,
  onConnectionChange,
  onReset
}: BLEServiceProps) => {
  
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('');
  
  const deviceRef = useRef<BluetoothDevice | null>(null);
  const gattRef = useRef<BluetoothRemoteGATTServer | null>(null);
  const equipmentCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const repCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  
  const currentEquipmentRef = useRef(0);
  const repCountRef = useRef(0);

  /**
   * ═══════════════════════════════════════════════════════════════
   * CONNECT - With 10-Error Prevention
   * ═══════════════════════════════════════════════════════════════
   */
  const connect = async () => {
    try {
      setConnecting(true);
      setError(null);
      
      // ERROR 1: Web Bluetooth API Not Supported
      if (!navigator.bluetooth) {
        throw new Error('Web Bluetooth not supported. Use Chrome/Edge on desktop.');
      }
      
      console.log('🔵 Requesting device...');
      
      // ERROR 5 & 10: Scan timeout + Filter incompatible devices
      const device = await Promise.race([
        navigator.bluetooth.requestDevice({
          filters: [{ services: [SERVICE_UUID] }],
          optionalServices: [SERVICE_UUID]  // ERROR 4: Grant permission
        }),
        new Promise<never>((_, reject) => 
          setTimeout(() => reject(new Error('Scan timeout after 30s')), 30000)
        )
      ]);
      
      console.log('✓ Device:', device.name);
      setDeviceName(device.name || 'SmartGym');
      deviceRef.current = device;
      
      // Add disconnect listener BEFORE connecting
      device.addEventListener('gattserverdisconnected', handleDisconnect);
      
      // ERROR 2 & 3: Connection retry with GATT timeout prevention
      console.log('🔌 Connecting GATT...');
      const gatt = await connectWithRetry(device, 3);
      
      if (!gatt) {
        throw new Error('GATT connection failed after 3 attempts');
      }
      
      console.log('✓ GATT connected');
      gattRef.current = gatt;
      
      // ERROR 6: Service discovery
      console.log('🔍 Finding service...');
      const service = await gatt.getPrimaryService(SERVICE_UUID);
      console.log('✓ Service found');
      
      // ERROR 7: Characteristic discovery
      console.log('🔍 Finding characteristics...');
      const equipmentChar = await service.getCharacteristic(EQUIPMENT_UUID);
      const repChar = await service.getCharacteristic(REP_UUID);
      console.log('✓ Characteristics found');
      
      equipmentCharRef.current = equipmentChar;
      repCharRef.current = repChar;
      
      // ERROR 8 & 9: Subscribe to notifications
      console.log('📡 Starting notifications...');
      
      equipmentChar.addEventListener('characteristicvaluechanged', handleEquipmentNotification);
      await equipmentChar.startNotifications();
      console.log('  ✓ Equipment notifications');
      
      repChar.addEventListener('characteristicvaluechanged', handleRepNotification);
      await repChar.startNotifications();
      console.log('  ✓ Rep notifications');
      
      // Success!
      setConnected(true);
      setConnecting(false);
      onConnectionChange(true);
      console.log('✅ BLE Connected');
      
    } catch (err: any) {
      console.error('❌ Connection failed:', err);
      handleError(err);
      cleanup();
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * GATT RETRY LOGIC - ERROR 2 Prevention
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
          throw new Error('GATT not available');
        }
        
        const gatt = await device.gatt.connect();
        console.log(`  ✓ Connected (attempt ${attempt})`);
        return gatt;
        
      } catch (err) {
        console.error(`  ❌ Attempt ${attempt} failed:`, err);
        
        if (attempt < maxAttempts) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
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
    const target = event.target as unknown as BluetoothRemoteGATTCharacteristic;
    if (!target.value) return;
    
    const id = target.value.getUint8(0);
    console.log('📡 Equipment:', id);
    
    if (id === 0) {
      console.log('  → Disconnected');
      if (repCountRef.current === 0) {
        console.log('  → Auto-drop (no reps)');
      }
      currentEquipmentRef.current = 0;
      repCountRef.current = 0;
    } else {
      console.log('  → Connected');
      currentEquipmentRef.current = id;
      repCountRef.current = 0;
    }
    
    onEquipmentChange(id);
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * REP NOTIFICATION HANDLER
   * ═══════════════════════════════════════════════════════════════
   */
  const handleRepNotification = (event: Event) => {
    console.log('🔔 REP NOTIFICATION RECEIVED!');
    const target = event.target as unknown as BluetoothRemoteGATTCharacteristic;
    if (!target.value) {
      console.log('  ⚠️ No value in notification');
      return;
    }
    
    const decoder = new TextDecoder('utf-8');
    const data = decoder.decode(target.value).trim();
    console.log('📡 Rep:', data);
    console.log('  Raw bytes:', Array.from(new Uint8Array(target.value.buffer)));
    
    if (data.length >= 2) {
      const count = parseInt(data.substring(1));
      if (!isNaN(count)) {
        repCountRef.current = count;
        console.log('  ✓ Rep count updated to:', count);
      }
    }
    
    console.log('  → Calling onRepData handler');
    onRepData(data);
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * DISCONNECT HANDLER - ERROR 3 Prevention
   * Handles both manual and unexpected disconnects with proper cleanup
   * ═══════════════════════════════════════════════════════════════
   */
  const handleDisconnect = () => {
    console.log('🔴 Device disconnected');
    
    // Check if equipment was active without reps (auto-drop scenario)
    if (currentEquipmentRef.current > 0 && repCountRef.current === 0) {
      console.log('  → Auto-drop triggered (no reps detected)');
      onEquipmentChange(0);
    } else if (currentEquipmentRef.current > 0) {
      console.log(`  → Equipment ${currentEquipmentRef.current} had ${repCountRef.current} reps`);
      onEquipmentChange(0); // Clear equipment on disconnect
    }
    
    cleanup();
    setError('Device disconnected. You can reconnect anytime.');
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * MANUAL DISCONNECT
   * ═══════════════════════════════════════════════════════════════
   */
  const disconnect = () => {
    console.log('🔌 Manual disconnect');
    
    if (deviceRef.current?.gatt?.connected) {
      deviceRef.current.gatt.disconnect();
    }
    
    cleanup();
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * RESET COMMAND
   * ═══════════════════════════════════════════════════════════════
   */
  const reset = async () => {
    // Check connection state
    if (!connected || !repCharRef.current) {
      setError('Not connected to device');
      return;
    }
    
    if (!deviceRef.current?.gatt?.connected) {
      setError('Device disconnected');
      cleanup();
      return;
    }
    
    try {
      console.log('🔄 Sending RESET command to Arduino...');
      
      // Send RESET command to Arduino via rep characteristic
      const encoder = new TextEncoder();
      await repCharRef.current.writeValue(encoder.encode('RESET'));
      
      console.log('✓ Reset command sent successfully');
      
      // Optimistically update local state
      repCountRef.current = 0;
      currentEquipmentRef.current = 0;
      
      // Notify parent component
      if (onReset) {
        onReset();
      }
      
      // Arduino will send equipment=0 notification, which will trigger
      // onEquipmentChange(0) via handleEquipmentNotification
      
    } catch (err: any) {
      console.error('❌ Reset failed:', err);
      
      const msg = err?.message || String(err);
      
      if (msg.includes('GATT') || msg.includes('disconnected')) {
        setError('Device disconnected during reset');
        cleanup();
      } else if (msg.includes('characteristic')) {
        setError('Reset unavailable - reconnect device');
      } else {
        setError(`Reset failed: ${msg}`);
      }
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * ERROR HANDLING
   * ═══════════════════════════════════════════════════════════════
   */
  const handleError = (err: any) => {
    setConnecting(false);
    
    const msg = err?.message || String(err);
    
    if (msg.includes('User cancelled')) {
      setError('Connection cancelled');
      return;
    }
    
    if (msg.includes('not supported')) {
      setError('Web Bluetooth not supported. Use Chrome/Edge on desktop.');
      return;
    }
    
    if (msg.includes('timeout')) {
      setError('Connection timeout. Check Arduino is powered and advertising.');
      return;
    }
    
    if (msg.includes('GATT') || msg.includes('connect')) {
      setError(
        'Connection failed:\n' +
        '1. Check Arduino Serial shows "Ready"\n' +
        '2. Unpair from Windows Bluetooth\n' +
        '3. Reset Arduino and try again'
      );
      return;
    }
    
    if (msg.includes('Service') || msg.includes('Characteristic')) {
      setError(
        'Service not found:\n' +
        '1. Re-upload Arduino firmware\n' +
        '2. Check UUIDs match\n' +
        '3. Press Arduino RESET'
      );
      return;
    }
    
    setError(`Error: ${msg}`);
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * CLEANUP
   * ═══════════════════════════════════════════════════════════════
   */
  const cleanup = () => {
    setConnected(false);
    setConnecting(false);
    onConnectionChange(false);
    
    gattRef.current = null;
    equipmentCharRef.current = null;
    repCharRef.current = null;
    
    currentEquipmentRef.current = 0;
    repCountRef.current = 0;
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * UI COMPONENT
   * ═══════════════════════════════════════════════════════════════
   */
  return (
    <div className="fixed bottom-6 right-6 flex flex-col gap-3 z-50">
      {/* Disconnected */}
      {!connected && !connecting && (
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
      
      {/* Connecting */}
      {connecting && (
        <div className="px-6 py-3 rounded-full font-orbitron text-sm
          bg-yellow-600 flex items-center gap-2">
          <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"/>
          </svg>
          Connecting...
        </div>
      )}
      
      {/* Connected */}
      {connected && (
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
            onClick={reset}
            className="px-6 py-3 rounded-full font-orbitron text-sm font-semibold
              bg-gradient-to-r from-orange-600 to-red-600
              hover:from-orange-500 hover:to-red-500
              transition-all duration-300 shadow-lg
              flex items-center gap-2"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>
            </svg>
            Reset
          </button>
        </>
      )}
      
      {/* Error */}
      {error && (
        <div className="bg-red-900/80 backdrop-blur-sm text-red-200 text-xs 
          px-4 py-3 rounded-lg max-w-xs whitespace-pre-line border border-red-700">
          {error}
        </div>
      )}
    </div>
  );
};

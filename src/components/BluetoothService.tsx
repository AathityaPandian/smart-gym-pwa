/**
 * ═══════════════════════════════════════════════════════════════
 * SmartGym Bluetooth Service - Web Bluetooth Compatible
 * ═══════════════════════════════════════════════════════════════
 * 
 * Reference: Chrome Web Bluetooth Samples (googlechrome.github.io)
 * Pattern: Heart Rate Sensor example + Notifications sample
 * 
 * This component handles BLE connection to Arduino Nano 33 BLE Sense
 * 
 * UUID ALIGNMENT (CRITICAL - Must match Arduino firmware exactly):
 * ----------------------------------------------------------------
 * Service: "SmartGym Fitness Tracker"
 * UUID: 468c28f3-35a2-4fe8-9e68-be7942c4f152
 * 
 * Characteristic 1: "Rep Counter" (String, BLENotify)
 * UUID: bd38d6a4-d815-4e50-a9c0-7b9420043151
 * 
 * Characteristic 2: "RFID Tracker" (Byte, BLENotify)  
 * UUID: 19b10001-e8f2-537e-4f6c-d104768a1214
 * ═══════════════════════════════════════════════════════════════
 */

import { useState } from 'react';

interface BluetoothServiceProps {
  onDataReceived: (data: string) => void;
}

// ═══════════════════════════════════════════════════════════════
// UUID CONFIGURATION (Must match Arduino firmware EXACTLY)
// ═══════════════════════════════════════════════════════════════
const SMARTGYM_SERVICE_UUID = '468c28f3-35a2-4fe8-9e68-be7942c4f152';
const REP_COUNTER_CHAR_UUID = 'bd38d6a4-d815-4e50-a9c0-7b9420043151';
const RFID_CHAR_UUID = '19b10001-e8f2-537e-4f6c-d104768a1214';

export const BluetoothService = ({ onDataReceived }: BluetoothServiceProps) => {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<BluetoothDevice | null>(null);
  const [gattServer, setGattServer] = useState<BluetoothRemoteGATTServer | null>(null);
  const [repCharacteristic, setRepCharacteristic] = useState<BluetoothRemoteGATTCharacteristic | null>(null);

  /**
   * ═══════════════════════════════════════════════════════════════
   * Connect to SmartGym Device
   * ═══════════════════════════════════════════════════════════════
   */
  const connectToDevice = async () => {
    try {
      console.log('🔵 Starting Bluetooth connection...');
      setError(null);

      // Check if Web Bluetooth is supported
      if (!navigator.bluetooth) {
        throw new Error('Web Bluetooth API not supported in this browser. Use Chrome/Edge.');
      }

      // STEP 1: Request Device
      // CRITICAL: Must be called synchronously from user gesture
      console.log('📡 Requesting device...');
      console.log(`   Service UUID: ${SMARTGYM_SERVICE_UUID}`);
      
      const requestedDevice = await navigator.bluetooth.requestDevice({
        filters: [{
          services: [SMARTGYM_SERVICE_UUID]
        }],
        optionalServices: [SMARTGYM_SERVICE_UUID, 'battery_service', 'device_information']
      });

      console.log('✓ Device selected:', requestedDevice.name || 'Unnamed');
      console.log('   Device ID:', requestedDevice.id);
      setDevice(requestedDevice);
      
      // Add disconnect listener early
      requestedDevice.addEventListener('gattserverdisconnected', onDisconnected);

      // STEP 2: Connect to GATT Server (with retry)
      console.log('🔌 Connecting to GATT server...');
      if (!requestedDevice.gatt) {
        throw new Error('GATT not available on device');
      }

      let connectedGattServer: BluetoothRemoteGATTServer | undefined;
      const maxRetries = 3;
      
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          console.log(`  Attempt ${attempt}/${maxRetries}...`);
          connectedGattServer = await requestedDevice.gatt!.connect();
          
          // Verify connection is actually established
          if (connectedGattServer && connectedGattServer.connected) {
            console.log(`  ✓ GATT connected on attempt ${attempt}`);
            break;
          } else {
            throw new Error('GATT server connected but not in connected state');
          }
        } catch (connErr) {
          console.error(`  ❌ Attempt ${attempt} failed:`, connErr);
          
          // Disconnect any partial connection
          try {
            if (requestedDevice.gatt?.connected) {
              await requestedDevice.gatt.disconnect();
            }
          } catch (e) {
            // Ignore disconnect errors
          }
          
          if (attempt === maxRetries) {
            throw new Error(`GATT connection failed after ${maxRetries} attempts: ${connErr instanceof Error ? connErr.message : 'Unknown error'}`);
          }
          
          // Exponential backoff: 1s, 2s, 4s
          const waitTime = Math.pow(2, attempt - 1) * 1000;
          console.log(`  ⏳ Waiting ${waitTime}ms before retry...`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
        }
      }
      
      if (!connectedGattServer || !connectedGattServer.connected) {
        throw new Error('Failed to establish stable GATT connection');
      }
      
      setGattServer(connectedGattServer);
      console.log('✓ GATT connection stable');
      console.log('   Connected:', connectedGattServer.connected);
      console.log('   Device:', connectedGattServer.device.name);

      // STEP 3: Get Service (with retry)
      console.log(`🔍 Getting service ${SMARTGYM_SERVICE_UUID}...`);
      let service: BluetoothRemoteGATTService | undefined;
      
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          service = await connectedGattServer.getPrimaryService(SMARTGYM_SERVICE_UUID);
          console.log(`  ✓ Service found on attempt ${attempt}`);
          break;
        } catch (svcErr) {
          console.error(`  ❌ Service discovery attempt ${attempt} failed:`, svcErr);
          if (attempt === 3) {
            throw new Error(`Service not found after 3 attempts. Make sure Arduino is advertising service UUID: ${SMARTGYM_SERVICE_UUID}`);
          }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      
      if (!service) {
        throw new Error('Service discovery failed');
      }

      // STEP 4: Get Characteristics
      console.log('🔍 Getting characteristics...');
      const repCharacteristic = await service.getCharacteristic(REP_COUNTER_CHAR_UUID);
      console.log('  ✓ Rep Counter characteristic found');
      console.log('     Properties:', repCharacteristic.properties);
      
      const rfidCharacteristic = await service.getCharacteristic(RFID_CHAR_UUID);
      console.log('  ✓ RFID characteristic found');
      console.log('     Properties:', rfidCharacteristic.properties);

      // STEP 5: Store characteristic reference for reset functionality
      setRepCharacteristic(repCharacteristic);

      // STEP 6: Subscribe to Notifications
      console.log('📡 Starting notifications...');

      // Rep Counter notifications
      const handleRepData = (event: Event) => {
        const target = event.target as BluetoothRemoteGATTCharacteristic;
        if (target?.value) {
          const decoder = new TextDecoder('utf-8');
          const repData = decoder.decode(target.value).trim();
          console.log('🔔 Rep data:', repData);
          onDataReceived('REP:' + repData);
        }
      };
      
      repCharacteristic.addEventListener('characteristicvaluechanged', handleRepData);
      await repCharacteristic.startNotifications();
      console.log('  ✓ Rep Counter notifications started');
      console.log('     Subscribed:', repCharacteristic.properties.notify);

      // RFID notifications
      const handleRfidData = (event: Event) => {
        const target = event.target as BluetoothRemoteGATTCharacteristic;
        if (target?.value) {
          const code = target.value.getUint8(0);
          console.log('🔔 RFID code:', code);
          onDataReceived(code.toString());
        }
      };
      
      rfidCharacteristic.addEventListener('characteristicvaluechanged', handleRfidData);
      await rfidCharacteristic.startNotifications();
      console.log('  ✓ RFID notifications started');
      console.log('     Subscribed:', rfidCharacteristic.properties.notify);

      setIsConnected(true);
      setError(null);
      console.log('✅ Connection complete!');
      console.log('═══════════════════════════════════════');
      console.log('📊 Connection Summary:');
      console.log('   Device:', requestedDevice.name);
      console.log('   GATT Connected:', connectedGattServer.connected);
      console.log('   Service UUID:', SMARTGYM_SERVICE_UUID);
      console.log('   Characteristics: 2 (Rep Counter, RFID)');
      console.log('   Notifications: Active');
      console.log('═══════════════════════════════════════');

    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('❌ Connection failed:', errorMsg);
      console.error('Full error:', error);
      
      // Clean up any partial connections
      try {
        if (device?.gatt?.connected) {
          device.gatt.disconnect();
        }
      } catch (e) {
        console.error('Error during cleanup:', e);
      }
      
      setError(errorMsg);
      setIsConnected(false);
      setDevice(null);
      setGattServer(null);
      setRepCharacteristic(null);

      // User-friendly error messages
      if (errorMsg.includes('User cancelled')) {
        alert('❌ Connection cancelled');
      } else if (errorMsg.includes('GATT') || errorMsg.includes('Service not found') || errorMsg.includes('Service')) {
        alert(
          `❌ Cannot connect to SmartGym!\n\n` +
          `TROUBLESHOOTING STEPS:\n\n` +
          `1. Arduino Serial Monitor (115200 baud):\n` +
          `   Must show: "✓ BLE initialized"\n` +
          `   UUID: 468c28f3-35a2-4fe8-9e68-be7942c4f152\n` +
          `   "Ready! Waiting for connection..."\n\n` +
          `2. Windows Bluetooth Settings:\n` +
          `   → Check if "SmartGym" is paired\n` +
          `   → If YES: Remove/Unpair it!\n` +
          `   → Clear browser cache (Ctrl+Shift+Delete)\n` +
          `   → Restart browser\n\n` +
          `3. Arduino Reset:\n` +
          `   → Re-upload firmware\n` +
          `   → Press physical RESET button\n` +
          `   → Wait for "Ready!" in Serial Monitor\n\n` +
          `4. Distance: Keep device within 2 meters\n\n` +
          `ERROR: ${errorMsg}`
        );
      } else if (errorMsg.includes('connect')) {
        alert(
          `❌ Connection Failed\n\n` +
          `Possible causes:\n` +
          `• Arduino not powered on\n` +
          `• BLE not advertising (check Serial Monitor)\n` +
          `• Device out of range\n` +
          `• Browser Bluetooth disabled\n\n` +
          `ERROR: ${errorMsg}`
        );
      } else {
        alert(`❌ Connection Error:\n\n${errorMsg}\n\nCheck console for details.`);
      }
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * Disconnect Handler
   * ═══════════════════════════════════════════════════════════════
   */
  const onDisconnected = () => {
    console.log('🔴 Device disconnected');
    setIsConnected(false);
    setGattServer(null);
    setRepCharacteristic(null);
    setError('Device disconnected');
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * Disconnect Device
   * ═══════════════════════════════════════════════════════════════
   */
  const disconnectDevice = () => {
    console.log('🔌 Disconnecting...');
    
    try {
      if (device?.gatt?.connected) {
        device.gatt.disconnect();
        console.log('  ✓ GATT disconnected');
      }
      
      // Remove event listener
      if (device) {
        device.removeEventListener('gattserverdisconnected', onDisconnected);
        console.log('  ✓ Event listener removed');
      }
    } catch (error) {
      console.error('Error during disconnect:', error);
    }
    
    // Clean up all state
    setDevice(null);
    setGattServer(null);
    setIsConnected(false);
    setRepCharacteristic(null);
    setError(null);
    console.log('✓ Disconnected and cleaned up');
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * Reset Rep Counts
   * ═══════════════════════════════════════════════════════════════
   */
  const resetRepCounts = async () => {
    if (!repCharacteristic || !isConnected || !gattServer?.connected) {
      alert('❌ Not connected to device');
      return;
    }

    try {
      console.log('🔄 Sending reset command to Arduino...');
      const encoder = new TextEncoder();
      const resetCommand = encoder.encode('RESET');
      console.log('   Command bytes:', Array.from(resetCommand));
      
      await repCharacteristic.writeValue(resetCommand);
      console.log('✓ Reset command sent successfully');
      console.log('⏳ Waiting for Arduino response...');
      
      // Give Arduino time to process and send notification back
      await new Promise(resolve => setTimeout(resolve, 500));
      
      alert('✅ Rep counts reset successfully!');
    } catch (error) {
      console.error('❌ Failed to send reset command:', error);
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      alert(`❌ Failed to reset rep counts\n\nError: ${errorMsg}\n\nCheck connection and try again.`);
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * UI Component
   * ═══════════════════════════════════════════════════════════════
   */
  return (
    <div className="fixed bottom-6 right-6 flex flex-col gap-2">
      {/* Connect/Disconnect Button */}
      {!isConnected ? (
        <button
          onClick={connectToDevice}
          className="px-6 py-3 rounded-full font-orbitron text-sm flex items-center gap-2
            bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-500 hover:to-purple-500
            transition-all duration-300 shadow-lg hover:shadow-cyan-500/20"
        >
          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
            <path d="M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z"/>
          </svg>
          <span>Connect Bluetooth</span>
        </button>
      ) : (
        <>
          <button
            onClick={disconnectDevice}
            className="px-6 py-3 rounded-full font-orbitron text-sm flex items-center gap-2 relative
              bg-green-600 hover:bg-green-500 bluetooth-connected-glow
              transition-all duration-300 shadow-lg"
          >
            <span className="absolute inset-0 rounded-full animate-ping bg-green-400 opacity-30"></span>
            <svg className="w-5 h-5 animate-pulse" fill="currentColor" viewBox="0 0 24 24">
              <path d="M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z"/>
            </svg>
            <span className="relative z-10">Connected</span>
          </button>
          
          {/* Reset Rep Counts Button */}
          <button
            onClick={resetRepCounts}
            className="px-6 py-3 rounded-full font-orbitron text-sm flex items-center gap-2
              bg-gradient-to-r from-orange-600 to-red-600 hover:from-orange-500 hover:to-red-500
              transition-all duration-300 shadow-lg"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>
            </svg>
            <span>Reset Reps</span>
          </button>
        </>
      )}

      {/* Error Message */}
      {error && (
        <div className="bg-red-500/20 text-red-300 text-xs px-3 py-2 rounded-lg max-w-xs">
          {error}
        </div>
      )}
    </div>
  );
};

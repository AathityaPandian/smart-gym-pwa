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

      // STEP 1: Request Device (with service filter)
      console.log('📡 Requesting device with service filter...');
      console.log(`   Service UUID: ${SMARTGYM_SERVICE_UUID}`);
      
      const requestedDevice = await navigator.bluetooth.requestDevice({
        filters: [{
          services: [SMARTGYM_SERVICE_UUID]
        }],
        optionalServices: ['battery_service', 'device_information']
      });

      console.log('✓ Device selected:', requestedDevice.name || 'Unnamed');
      setDevice(requestedDevice);

      // STEP 2: Connect to GATT Server
      console.log('🔌 Connecting to GATT server...');
      if (!requestedDevice.gatt) {
        throw new Error('GATT not available on device');
      }

      const gattServer = await requestedDevice.gatt.connect();
      console.log('✓ GATT connected');

      // STEP 3: Get Service
      console.log(`🔍 Getting service ${SMARTGYM_SERVICE_UUID}...`);
      const service = await gattServer.getPrimaryService(SMARTGYM_SERVICE_UUID);
      console.log('✓ Service found');

      // STEP 4: Get Characteristics
      console.log('🔍 Getting characteristics...');
      const repCharacteristic = await service.getCharacteristic(REP_COUNTER_CHAR_UUID);
      const rfidCharacteristic = await service.getCharacteristic(RFID_CHAR_UUID);
      console.log('✓ Characteristics found');

      // STEP 5: Add Disconnect Listener
      requestedDevice.addEventListener('gattserverdisconnected', () => {
        console.log('🔴 Device disconnected');
        setIsConnected(false);
        setError('Device disconnected');
      });

      // STEP 6: Subscribe to Notifications
      console.log('📡 Starting notifications...');

      // Rep Counter notifications
      repCharacteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
        const target = event.target as { value?: DataView };
        if (target?.value) {
          const decoder = new TextDecoder('utf-8');
          const repData = decoder.decode(target.value).trim();
          console.log('🔔 Rep data:', repData);
          onDataReceived('REP:' + repData);
        }
      });
      await repCharacteristic.startNotifications();
      console.log('  ✓ Rep Counter notifications started');

      // RFID notifications
      rfidCharacteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
        const target = event.target as { value?: DataView };
        if (target?.value) {
          const code = target.value.getUint8(0);
          console.log('🔔 RFID code:', code);
          onDataReceived(code.toString());
        }
      });
      await rfidCharacteristic.startNotifications();
      console.log('  ✓ RFID notifications started');

      setIsConnected(true);
      setError(null);
      console.log('✅ Connection complete!');

    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('❌ Connection failed:', errorMsg);
      setError(errorMsg);
      setIsConnected(false);
      setDevice(null);

      // User-friendly error messages
      if (errorMsg.includes('User cancelled')) {
        alert('❌ Connection cancelled');
      } else if (errorMsg.includes('GATT Server') || errorMsg.includes('Service not found')) {
        alert(
          `❌ Cannot find SmartGym service!\n\n` +
          `TROUBLESHOOTING:\n\n` +
          `1. Check Arduino Serial Monitor (115200 baud):\n` +
          `   Should show: "✓ BLE initialized"\n` +
          `   UUID: 468c28f3-35a2-4fe8-9e68-be7942c4f152\n\n` +
          `2. If device paired in Windows Bluetooth Settings:\n` +
          `   → UNPAIR it first!\n` +
          `   → Restart browser\n\n` +
          `3. Re-upload Arduino firmware and press RESET button\n\n` +
          `4. Make sure device is "SmartGym" and within 2 meters`
        );
      } else {
        alert(`❌ Connection Error:\n\n${errorMsg}\n\nCheck Arduino is powered on and advertising.`);
      }
    }
  };

  /**
   * ═══════════════════════════════════════════════════════════════
   * Disconnect Device
   * ═══════════════════════════════════════════════════════════════
   */
  const disconnectDevice = () => {
    if (device && device.gatt && device.gatt.connected) {
      console.log('🔌 Disconnecting...');
      device.gatt.disconnect();
    }
    setDevice(null);
    setIsConnected(false);
    setError(null);
    console.log('✓ Disconnected');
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

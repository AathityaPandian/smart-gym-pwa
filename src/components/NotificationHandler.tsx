import { useEffect } from 'react';
import { playNotificationSound } from '../services/soundService';

interface NotificationHandlerProps {
  onNotify?: (equipmentName: string, userName: string) => void;
}

export const NotificationHandler = ({ onNotify }: NotificationHandlerProps) => {
  useEffect(() => {
    // Request notification permission
    if ('Notification' in window) {
      Notification.requestPermission();
    }
  }, []);

  const handleNotification = (equipmentName: string, userName: string) => {
    // Vibration pattern: [vibrate, pause, vibrate]
    if ('vibrate' in navigator) {
      navigator.vibrate([300, 100, 300]);
    }

    // Play notification sound
    playNotificationSound();

    // System Notification
    if (Notification.permission === 'granted') {
      const notification = new Notification(`Equipment Ready!`, {
        body: `${userName}, your turn for ${equipmentName} is now available!`,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-72x72.png',
        tag: 'equipment-ready',
        requireInteraction: true
      });

      // Close notification after 10 seconds if not interacted with
      setTimeout(() => notification.close(), 10000);
    }

    // Voice Alert with customized speech
    if ('speechSynthesis' in window) {
      const speech = new SpeechSynthesisUtterance();
      speech.text = `${userName}, your turn for ${equipmentName} is now available!`;
      speech.rate = 1.0;  // Normal speed
      speech.pitch = 1.2; // Slightly higher pitch for attention
      speech.volume = 0.8;
      window.speechSynthesis.speak(speech);
    }

    // Call the onNotify callback if provided
    onNotify?.(equipmentName, userName);
  };

  // Expose handleNotification globally for EquipmentCard to use
  useEffect(() => {
    (window as any).triggerEquipmentNotification = handleNotification;
    return () => {
      delete (window as any).triggerEquipmentNotification;
    };
  }, []);

  return null;
};
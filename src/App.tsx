import { useState, useEffect } from "react";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { BluetoothTest } from "./pages/BluetoothTest";
import type { User } from "firebase/auth";
import { auth } from "./services/firebaseService";
import "./App.css";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // Check if on test page
  const isTestPage = window.location.pathname === '/bluetooth-test';

  useEffect(() => {
    console.log('App mounting, setting up auth listener...');
    const unsubscribe = auth.onAuthStateChanged((user) => {
      console.log('Auth state changed:', user?.email);
      setUser(user);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  console.log('App rendering - loading:', loading, 'user:', user?.email);

  // Show test page without auth
  if (isTestPage) {
    return <BluetoothTest />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-background to-background-light flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-cyan-500"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-background-light flex flex-col">
      {user ? <Dashboard /> : <Login />}
    </div>
  );
}

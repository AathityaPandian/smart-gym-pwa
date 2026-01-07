import { useState } from 'react';
import { signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword } from '../services/firebaseService';
import { motion } from 'framer-motion';

export const Login = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSignUp, setIsSignUp] = useState(false);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  const handleGoogleSignIn = async () => {
    try {
      setLoading(true);
      setError(null);
      await signInWithGoogle();
    } catch (err) {
      setError('Failed to sign in. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      setError(null);
      setSuccess(null);
      if (isSignUp) {
        await signUpWithEmail(email, password, displayName);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err: any) {
      setError(err.message || 'Authentication failed. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      setError('Please enter your email address');
      return;
    }
    try {
      setLoading(true);
      setError(null);
      setSuccess(null);
      await resetPassword(email);
      setSuccess('Password reset email sent! Check your inbox.');
    } catch (err: any) {
      setError(err.message || 'Failed to send reset email. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-background-light flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md p-8 rounded-lg bg-gradient-to-r from-cyan-900/30 to-purple-900/30 backdrop-blur-md border border-cyan-500/20"
      >
        <h1 className="text-4xl font-orbitron text-center mb-2 text-cyan-400">
          Smart Gym
        </h1>
        <p className="text-center text-cyan-300/60 font-rajdhani mb-8">
          {isForgotPassword ? 'Reset your password' : isSignUp ? 'Create your account' : 'Sign in to continue'}
        </p>

        {isForgotPassword ? (
          /* Forgot Password Form */
          <form onSubmit={handleForgotPassword} className="space-y-4 mb-4">
            <input
              type="email"
              placeholder="Enter your email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-4 py-3 rounded-md bg-gray-900/50 border border-cyan-500/20 text-white font-rajdhani focus:outline-none focus:border-cyan-500/50"
              required
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 bg-gradient-to-r from-purple-600 to-pink-600 rounded-md font-rajdhani text-lg hover:from-purple-500 hover:to-pink-500 transition-all duration-300 disabled:opacity-50"
            >
              {loading ? (
                <span className="animate-spin">⭮</span>
              ) : (
                'Send Reset Email'
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsForgotPassword(false);
                setError(null);
                setSuccess(null);
              }}
              className="w-full text-sm text-cyan-400 hover:text-cyan-300 font-rajdhani"
            >
              Back to Sign In
            </button>
          </form>
        ) : (
          /* Email/Password Form */
          <>
            <form onSubmit={handleEmailAuth} className="space-y-4 mb-4">
              {isSignUp && (
                <input
                  type="text"
                  placeholder="Display Name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-4 py-3 rounded-md bg-gray-900/50 border border-cyan-500/20 text-white font-rajdhani focus:outline-none focus:border-cyan-500/50"
                  required
                />
              )}
              <input
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3 rounded-md bg-gray-900/50 border border-cyan-500/20 text-white font-rajdhani focus:outline-none focus:border-cyan-500/50"
                required
              />
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-3 rounded-md bg-gray-900/50 border border-cyan-500/20 text-white font-rajdhani focus:outline-none focus:border-cyan-500/50"
                required
                minLength={6}
              />
              
              {/* Forgot Password Link */}
              {!isSignUp && (
                <button
                  type="button"
                  onClick={() => setIsForgotPassword(true)}
                  className="text-xs text-cyan-400 hover:text-cyan-300 font-rajdhani text-right w-full"
                >
                  Forgot password?
                </button>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 bg-gradient-to-r from-purple-600 to-pink-600 rounded-md font-rajdhani text-lg hover:from-purple-500 hover:to-pink-500 transition-all duration-300 disabled:opacity-50"
              >
                {loading ? (
                  <span className="animate-spin">⭮</span>
                ) : (
                  isSignUp ? 'Sign Up' : 'Sign In'
                )}
              </button>
            </form>

            {/* Toggle Sign Up / Sign In */}
            <button
              onClick={() => setIsSignUp(!isSignUp)}
              className="w-full text-sm text-cyan-400 hover:text-cyan-300 font-rajdhani mb-4"
            >
              {isSignUp ? 'Already have an account? Sign In' : "Don't have an account? Sign Up"}
            </button>

            <div className="relative mb-4">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-cyan-500/20"></div>
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-transparent text-cyan-300/60 font-rajdhani">Or continue with</span>
              </div>
            </div>

            {/* Google Sign In */}
            <div className="space-y-4">
              <button
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full py-3 px-4 bg-gradient-to-r from-cyan-600 to-purple-600 rounded-md font-rajdhani text-lg hover:from-cyan-500 hover:to-purple-500 transition-all duration-300 flex items-center justify-center space-x-2 disabled:opacity-50"
              >
                {loading ? (
                  <span className="animate-spin">⭮</span>
                ) : (
                  <>
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12.545,12.151L12.545,12.151c0,1.054,0.855,1.909,1.909,1.909h3.536c-0.447,1.723-1.502,3.178-2.945,4.181c-1.445,1.003-3.236,1.518-5.045,1.518c-2.478,0-4.852-0.992-6.607-2.758c-1.755-1.766-2.738-4.151-2.738-6.635c0-2.484,0.983-4.869,2.738-6.635c1.755-1.766,4.129-2.758,6.607-2.758c2.917,0,5.605,1.343,7.384,3.674l2.694-2.694C18.364,3.037,15.354,1.5,12,1.5C5.649,1.5,0.5,6.649,0.5,13c0,6.351,5.149,11.5,11.5,11.5c3.354,0,6.364-1.537,8.368-3.952c2.004-2.415,3.132-5.685,3.132-9.048v-1.909H14.454C13.4,9.591,12.545,10.446,12.545,12.151z" />
                    </svg>
                    <span>Google</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}

        {/* Error/Success Messages */}
        {error && (
          <p className="text-red-400 text-sm text-center mt-4">{error}</p>
        )}
        {success && (
          <p className="text-green-400 text-sm text-center mt-4">{success}</p>
        )}

        <p className="mt-8 text-center text-cyan-300/60 font-rajdhani text-sm">
          {isForgotPassword ? 'Enter your email to receive a password reset link' : 'Sign in to manage equipment and reservations'}
        </p>
      </motion.div>
    </div>
  );
};
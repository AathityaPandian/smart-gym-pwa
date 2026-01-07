/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        'orbitron': ['Orbitron', 'sans-serif'],
        'rajdhani': ['Rajdhani', 'sans-serif'],
      },
      colors: {
        background: '#050816',
        'background-light': '#0C1F33',
      },
      animation: {
        'pulse-glow': 'pulse-glow 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'holographic': 'holographic-shift 3s infinite',
      },
      keyframes: {
        'pulse-glow': {
          '0%, 100%': { 
            boxShadow: '0 0 15px rgba(6, 182, 212, 0.5), 0 0 30px rgba(168, 85, 247, 0.3)',
          },
          '50%': { 
            boxShadow: '0 0 30px rgba(6, 182, 212, 0.8), 0 0 60px rgba(168, 85, 247, 0.5)',
          },
        },
        'holographic-shift': {
          '0%, 100%': {
            filter: 'hue-rotate(0deg) brightness(1)',
            borderColor: 'rgba(6, 182, 212, 0.4)',
          },
          '50%': {
            filter: 'hue-rotate(30deg) brightness(1.2)',
            borderColor: 'rgba(168, 85, 247, 0.4)',
          },
        },
      },
    },
  },
  plugins: [],
}
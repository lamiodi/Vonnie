/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#f7f7f7',
          100: '#e3e3e3',
          200: '#c8c8c8',
          300: '#a4a4a4',
          400: '#818181',
          500: '#666666',
          600: '#1f1f1f',
          700: '#141414',
          800: '#0a0a0a',
          900: '#000000',
        },
        secondary: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#475569',
          700: '#334155',
          800: '#1e293b',
          900: '#0f172a',
        },
        // Public booking palette. Channels only, so opacity modifiers work (bg-vb-accent/90).
        // The values live in src/components/public-booking/theme.css.
        vb: {
          bg: 'rgb(var(--vb-bg) / <alpha-value>)',
          surface: 'rgb(var(--vb-surface) / <alpha-value>)',
          raise: 'rgb(var(--vb-raise) / <alpha-value>)',
          field: 'rgb(var(--vb-field) / <alpha-value>)',
          border: 'rgb(var(--vb-border) / <alpha-value>)',
          line: 'rgb(var(--vb-line) / <alpha-value>)',
          ink: 'rgb(var(--vb-ink) / <alpha-value>)',
          soft: 'rgb(var(--vb-soft) / <alpha-value>)',
          mute: 'rgb(var(--vb-mute) / <alpha-value>)',
          faint: 'rgb(var(--vb-faint) / <alpha-value>)',
          accent: 'rgb(var(--vb-accent) / <alpha-value>)',
          'accent-hover': 'rgb(var(--vb-accent-hover) / <alpha-value>)',
          'on-accent': 'rgb(var(--vb-on-accent) / <alpha-value>)',
          gold: 'rgb(var(--vb-gold) / <alpha-value>)',
          'on-gold': 'rgb(var(--vb-on-gold) / <alpha-value>)',
          success: 'rgb(var(--vb-success) / <alpha-value>)',
          error: 'rgb(var(--vb-error) / <alpha-value>)',
        }
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui'],
      },
      animation: {
        'fade-in': 'fadeIn 0.5s ease-in-out',
        'slide-up': 'slideUp 0.3s ease-out',
        'bounce-in': 'bounceIn 0.6s ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(10px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        bounceIn: {
          '0%': { transform: 'scale(0.3)', opacity: '0' },
          '50%': { transform: 'scale(1.05)' },
          '70%': { transform: 'scale(0.9)' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
}
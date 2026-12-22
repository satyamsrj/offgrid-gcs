/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // ── Obsidian Aqua Surfaces ──
        bg:        '#0B0C10',
        surface:   '#1F2833',
        surface2:  '#141A22',
        border:    '#2D3A47',

        // ── Soft Silver Typography ──
        text:      '#C5C6C7',
        muted:     '#8A929A',
        disabled:  '#5C6570',
        warn:      '#F59E0B',
        ok:        '#34D399',
        critical:  '#EF4444',

        // ── Semantic Accents ──
        cyan:   '#66FCF1',
        teal:   '#45A29E',
        amber:  '#F59E0B',
        green:  '#34D399',
        red:    '#EF4444',
        orange: '#F59E0B',
      },
      fontFamily: {
        display: ['Barlow Condensed', 'IBM Plex Sans', 'sans-serif'],
        ui:      ['IBM Plex Sans', 'system-ui', 'sans-serif'],
        mono:    ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.625rem', { lineHeight: '0.875rem' }],
      },
      borderColor: {
        DEFAULT: '#2D3A47',
      },
      keyframes: {
        pulse_slow: {
          '0%, 100%': { opacity: '1' },
          '50%':       { opacity: '0.4' },
        },
        scan: {
          '0%':   { transform: 'translateY(-100%)' },
          '100%': { transform: 'translateY(100%)' },
        },
        blink: {
          '0%, 100%': { opacity: '1' },
          '50%':       { opacity: '0' },
        },
      },
      animation: {
        pulse_slow: 'pulse_slow 2s ease-in-out infinite',
        scan:       'scan 3s linear infinite',
        blink:      'blink 1s step-end infinite',
      },
    },
  },
  plugins: [],
};

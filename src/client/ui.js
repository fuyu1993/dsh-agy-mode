    const React = require('react')
    const h = React.createElement
    /** Inline stroke glyphs: weights and baselines no longer depend on platform fonts. */
    const AGY_ICON_PATHS = {
      spark: ['M8 1.6l1.9 4.5 4.5 1.9-4.5 1.9L8 14.4l-1.9-4.5L1.6 8l4.5-1.9z'],
      chevron: ['M6 3.6 10.4 8 6 12.4'],
      close: ['M4.2 4.2l7.6 7.6', 'M11.8 4.2l-7.6 7.6'],
      activity: ['M1.6 8h2.9l2-4.6 3 9.2 2-4.6h2.9'],
      shield: ['M8 1.6l4.9 1.9v4.1c0 3-2 5.1-4.9 6.4-2.9-1.3-4.9-3.4-4.9-6.4V3.5z'],
      gauge: ['M2.6 12.2a5.4 5.4 0 1 1 10.8 0', 'M8 10.2l2.6-3.2'],
      check: ['M3.2 8.4l3.1 3.1 6.5-7'],
      alert: ['M8 2.1 14 12.8H2z', 'M8 6.4v3', 'M8 11.2h.01'],
      sliders: ['M2 4h6', 'M8 4h6', 'M2 12h3', 'M5 12h9', 'M2 8h9', 'M11 8h3'],
      search: ['M7 12.2a5.2 5.2 0 1 0 0-10.4 5.2 5.2 0 0 0 0 10.4z', 'M10.9 10.9 14 14'],
      copy: ['M5.5 5.5h7v8h-7z', 'M3.5 10.5v-7h7'],
      refresh: ['M13.2 6.4A5.7 5.7 0 1 0 13 10.8', 'M13.2 2.7v3.8h-3.8'],
      power: ['M12.24 4.43a6 6 0 1 1-8.49 0', 'M8 1.33v6.67'],
      play: ['M5.2 3.4 12 8l-6.8 4.6z'],
    }

    /** One decorative inline SVG icon (16-unit grid, currentColor stroke). */
    function AgyIcon({ name, size = 16, className }) {
      const paths = AGY_ICON_PATHS[name] ?? []
      return h('svg', {
        className: className === undefined ? 'agy-icon' : `agy-icon ${className}`,
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, ...paths.map((d, index) => h('path', { key: index, d })))
    }
    /**
     * Small bilingual eyebrow. The trailing English subtitle gets its own span
     * so the display typography can style it independently from the Chinese
     * label.
     */
    function Eyebrow({ text }) {
      const raw = String(text ?? '')
      const split = raw.indexOf(' · ')
      if (split < 0) return h('span', { className: 'agy-eyebrow' }, raw)
      return h('span', { className: 'agy-eyebrow' },
        h('span', { className: 'agy-eyebrow-cn' }, raw.slice(0, split)),
        ' · ',
        h('span', { className: 'agy-eyebrow-en' }, raw.slice(split + 3)),
      )
    }
    const { useState, useCallback, useEffect, useRef, useSyncExternalStore } = React

    export { AGY_ICON_PATHS, AgyIcon, Eyebrow, React, h, useCallback, useEffect, useRef, useState, useSyncExternalStore }

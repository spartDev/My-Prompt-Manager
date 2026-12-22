/** @type {import('tailwindcss').Config} */
export default {
  // No `content`: src/popup.css says which files Tailwind scans (source('../src')). A `content` glob here
  // would also override an `@source not` there for the files it matches
  darkMode: 'class',
  theme: {
    extend: {},
  },
  plugins: [
    function({ addComponents }) {
      addComponents({
        // Focus rings: a 2px accent outline, offset by a transparent gap that shows the surface behind
        '.focus-primary': {
          '@apply focus:outline-2 focus:outline-offset-2 focus:outline-accent': {},
        },
        '.focus-secondary': {
          '@apply focus:outline-2 focus:outline-offset-1 focus:outline-accent': {},
        },
        '.focus-danger': {
          '@apply focus:outline-2 focus:outline-offset-2 focus:outline-danger': {},
        },
        // Fields: the ring hugs the field and its border takes the same accent. The ring is a box-shadow,
        // which forced colors compute to none: there a 2px outline in Highlight takes its place
        // (My-Prompt-Manager-uqdb; Forced Colors in docs/DESIGN_GUIDELINES.md)
        '.focus-input': {
          '@apply focus:outline-none focus:ring-2 focus:ring-accent focus:border-focus forced-colors:focus:outline-solid forced-colors:focus:outline-2 forced-colors:focus:outline-[Highlight]': {},
        },
        // Interactive element base focus
        '.focus-interactive': {
          '@apply focus:outline-2 focus:outline-offset-1 focus:outline-accent': {},
        }
      })
    }
  ],
}
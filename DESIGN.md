# Design notes
Palette: midnight navy #101B35, Alipur gold #EFBF24, electric blue #087EFF. Blue/gold are fills and accents; text on light uses blue-600 / gold-700 for contrast. Fonts: Manrope (display), DM Sans (body), Noto Nastaliq Urdu, Noto Sans Kannada.
Motion: custom ease-out curves, press scale .97, hover only on fine pointers, transform/opacity only, `prefers-reduced-motion` and an in-app Reduced setting both respected. Inputs are 16 px (no iOS zoom); layout uses dvh/svh and safe-area insets.
Visual system: space palette (#050B18 / #0A1730, cyan #64D9FF, silver #AAB6C8) with gold/blue accents; glass tokens (`--glass-*`, `--blur`) in `tokens.css`, components in `glass.css`. Theme via `html[data-theme]`. Hero in `src/components/hero/` (globe canvas, SVG architecture, rings); parallax through CSS variables only.
Skills applied: emil-design-eng, apple-design, mobile-native, animation-performance (from github.com/emilkowalski/skills).

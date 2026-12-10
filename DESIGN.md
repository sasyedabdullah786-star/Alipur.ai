# Design notes
Palette: midnight navy #101B35, Alipur gold #EFBF24, electric blue #087EFF. Blue/gold are fills and accents; text on light uses blue-600 / gold-700 for contrast. Fonts: Manrope (display), DM Sans (body), Noto Nastaliq Urdu, Noto Sans Kannada.
Motion: custom ease-out curves, press scale .97, hover only on fine pointers, transform/opacity only, `prefers-reduced-motion` and an in-app Reduced setting both respected. Inputs are 16 px (no iOS zoom); layout uses dvh/svh and safe-area insets.
Story choreography lives in `src/lib/choreography.ts` (pure, unit-tested); rendering in `src/components/story/`.
Skills applied: emil-design-eng, apple-design, mobile-native, animation-performance (from github.com/emilkowalski/skills).

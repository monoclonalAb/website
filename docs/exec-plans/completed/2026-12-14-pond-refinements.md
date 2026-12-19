# Recheck how the koi share the pond

## Purpose

Decide which of nine proposed refinements improve Home without disrupting ordinary swimming or reading. Compare at real page size, from the same starting poses.

## Context

`public/js/koi.js` controls the pose and stroke. `public/js/waves.js` renders one shared water grid. The motion study and pond audit in the local artifact store have the previous replays.

## Plan

1. Recheck the proposed behaviours against what is already on screen. Test the room needed for turns and passes.
2. Keep changes that make an existing movement clearer. Check contact, pace, reactions and wakes on the real grid.
3. Update the comparisons and `docs/design.md`, then run `make check`.

## Progress

- [x] (2026-12-14 12:25) Reviewed the existing stroke, pressure, avoidance, wake and current code.
- [x] (2026-12-14 12:48) Tested early turns, fin positions and long glides. Kept the original swim and added three responses.
- [x] (2026-12-14 13:33) Checked the comparisons, Home and About at 1440px and 390px, dark and light reading, Back and Forward, still water and reduced motion. `make check` passed.

## Decision log

- Fold the fin nearest the other fish rather than steering into formation. Keep both tails apart and retain independent speed and rest choices. (2026-12-14)
- Let fins show real deceleration. Only a long, unobstructed glide can start a dive. Give the markings more contrast than the body. Only weaken the new wake from the dipping fish. (2026-12-14)
- Leave out overtaking and facing the ambient drift. The former crowds the next turn, the latter adds steering at rest. Both fish already slow below 10 units/s together for 9.5% of the time. Don’t force shared pauses. (2026-12-14)
- Don’t add separate effects for interference, a bow wave or slow currents. They are already in the shared simulation. (2026-12-14)

## Surprises

The early turn trials which brought the noses alongside each other also produced shared cells or long stalls. Moving only the faint tips of the paired fins was too subtle. Including the darker fin strokes made braking and folding visible without touching the markings.

## Outcome

Home and the reading gutters now show fin braking, a one-sided tuck on close passes and occasional deeper glides. The original head paths and stroke rhythm remain. No forced pairing, overtaking or extra water effects.

The 12 three-minute Chrome replays still gave 34 reverse crossings in 176 and no shared cells in 129,600 frames. There were 23 full dips for red and 32 for ink. A separate fixed-step comparison matched speed, bearing and all spine joints before and after. Close passes are not side-by-side swimming. Rare outer marks still leave the bank.

Open `artifact open 2026-12-13-koi-responses` for Braking fins, Close pass and Deep glide. The Decisions section of `artifact open 2026-12-14-home-pond-audit` covers all nine proposals with matching Home screenshots.

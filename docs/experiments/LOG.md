# Experiment log

Newest first. One entry per concluded experiment. Copy the numbers from `npm run experiment:report`.

## radar-free-with-account (2026-11-18 → 2026-12-06): no_difference
- Hypothesis: Boden-Radar free with a free account plus one well-timed popup instead of three: logged-out visitors engage more and sign up more than with the Supporter paywall framing and on-load popups.
- Season / conditions: late November to early December, mud season, ~40 human visits/day (CN bots excluded, 1066 in window); 4-week signup promo ended 30.11.
- Visits per variant: a=352, b=350
- Engaged rate: a=24.1%, b=22.3% (diff -1.9 pp, lift -7.7%, 95% CI [-8.1, 4.4] pp, z=-0.58, p=0.5591)
- Active time median: a=18.7s, b=1.3s · mean: a=125s, b=95s · bounce: a=48.3%, b=51.7% · spot views/visit: a=1.20, b=1.02
- Signups: 3 `signup_done` sitewide in the window, too few to compare arms.
- Decision: kept control (Supporter framing, existing popups); removed B.
- Learning: making the radar free with an account did not lift engagement, and the secondary metrics leaned towards control. Account-gated radar is no signup driver at this traffic; revisit `radar-free-today` (no account at all) only once the backend endpoint exists.

## aa-baseline-2 (2026-11-10 → 2026-11-18): no_difference
- Hypothesis: A/A test, two identical variants; validates the tagging/report pipeline and measures noise.
- Season / conditions: November, mud season, ~90 visits/day; signup promo (4 weeks free Supporter) active.
- Visits per variant: a=364, b=376
- Engaged rate: a=18.7%, b=21.0% (diff +2.3 pp, 95% CI [-3.4, 8.1] pp, z=0.79, p=0.4272)
- Decision: pipeline validated; kept control.
- Learning: noise band is about ±6 pp at ~350 visits per arm, so only bold variants are detectable.

<!-- template
## <id> (<startedAt> → <endedAt>): <winner|loser|no_difference>
- Hypothesis: …
- Season / conditions: …  (winter verdicts on "ride now" features: recheck in spring)
- Visits per variant: a=…, b=…
- Engaged rate: a=…%, b=…% (lift …%, p=…)
- Avg visit time: a=…s, b=…s · spot_open/visit: a=…, b=…
- Decision: shipped B as default | kept control | …
- Learning: …
-->

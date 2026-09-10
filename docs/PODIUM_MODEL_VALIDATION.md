# Model validation checkpoint

Status: **V2 is not approved for live publication. V1 remains the default.** Results below are exploratory and do not establish predictive improvement.

## Projection experiment

Input: read-only export of configured Podium sports data, 2026-09-08 10:56 UTC. The 2025 rolling-origin development range is weeks 1–14 and holdout is weeks 15–18. No holdout-driven parameter tuning was performed.

Reproducible artifacts (local, ignored): `outputs/projection-input-2026-1.json`, `outputs/backtest-2025-verified-dates.json` and `.md`. The verified-dates report supersedes the earlier zero-row exploratory report produced during adapter debugging.

| Holdout metric | Value |
| --- | ---: |
| Scored forecasts / eligible labels | 587 / 647 |
| Label coverage | 90.7% |
| MAE | 4.914 |
| RMSE | 7.074 |
| Bias (prediction minus actual) | −0.319 |
| Pearson correlation | 0.627 |
| Spearman correlation | 0.644 |

| Position | Scored labels | MAE | RMSE | Bias |
| --- | ---: | ---: | ---: | ---: |
| QB | 68 | 7.531 | 9.396 | 0.158 |
| RB | 141 | 5.206 | 7.331 | −0.599 |
| WR | 216 | 4.561 | 6.416 | 0.135 |
| TE | 162 | 4.031 | 6.528 | −0.881 |
| DST | 0 | unavailable | unavailable | unavailable |

On the **same 564 rows**, the PPG baseline MAE is 4.889 and V2 MAE is 4.962 (about 1.5% worse). Do not compare the full V2 sample directly to a baseline with different coverage. Dated 2025 external-consensus and V1 inputs are unavailable, so those comparisons cannot be fabricated.

Ablation MAEs on their reported holdout rows: without recent 4.911, without opportunity 4.915, without matchup 4.913. Differences are tiny and do not establish useful incremental signal. There is no basis to approve or tune these factors against this incomplete holdout; require a predeclared development/holdout experiment with valid inputs before selecting the release parameters.

## Why projection gates fail

- 3,117 history rows have repeated cross-week placeholder kickoffs and are excluded. An independent season/week cutoff also prevents future-week leakage.
- Retrieval timestamps for 2025 history are from September 2026. Event-time reconstruction is explicitly retrospective, not a strict as-of simulation.
- Offensive labels lack reliable fumbles lost; the remaining 255 dated DST rows are still partial and excluded.
- Historical candidate pools are inferred from observed participants, not archived pregame eligible-player snapshots. This selection bias blocks release validation.
- There are no usable current canonical DST sources from complete historical scoring or external projections. The 2026 Week 1 dry-run has QB 50, RB 59, WR 109, TE 72 and DST 0 after excluding unreviewed/unsourced rows.

## Salary experiment and specification correction

The literal salary formula maps position P90 to the hard band maximum. A saturated QB/RB/RB/WR/WR/WR/TE/FLEX/DST roster costs $78,000 with RB/WR FLEX ($76,000 with TE FLEX). At minimum alpha 0.90 the independently rounded salaries still cost $73,200/$71,300. This cannot satisfy the required $54,000–$62,000 top-lineup gate.

Both literal and reference configurations are implemented and versioned. The opt-in `podium_salary_v2_reference_provisional_1` maps P90 to `minimum + (63/103) × (maximum − minimum)`, targeting $58,000 for the saturated RB/WR FLEX roster before rounding. It keeps the hard salary bands, nonlinear curve, alpha range 0.90–1.10, movement caps and all publication gates. This correction is **algebraic, not empirical calibration**. Both built-in configurations explicitly fail the salary-configuration validation gate.

Real-input reference review: `outputs/salaries-v2-reference-review.json`. It contains synthetic projection IDs and cannot authorize publication. No previous salaries are supplied; these are first-publication economics, not a weekly-movement backtest. No complete lineup or alpha calibration is possible without DST.

| Position | Selectable count | Min | Median | Max | Minimum share | Top-decile / median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| QB | 50 | $4,000 | $5,050 | $6,800 | 24.0% | 1.347 |
| RB | 59 | $3,000 | $3,900 | $7,000 | 20.3% | 1.795 |
| WR | 109 | $3,000 | $4,100 | $7,000 | 20.2% | 1.707 |
| TE | 72 | $2,500 | $2,800 | $5,600 | 26.4% | 2.000 |
| DST | 0 | unavailable | unavailable | unavailable | unavailable | unavailable |

All offensive positions exceed the 15% minimum-price frequency gate, and QB misses the 1.40 top-decile separation gate. No waiver or individual-player override was used. These are required calibration problems, not cosmetic report warnings.

Movement exceptions consume `opportunityRatioRaw`, because the bounded projection ratio 0.75–1.25 can never cross the specified 0.70/1.30 thresholds. Week 1 is unsmoothed. Final rounded prices must still obey the applicable movement limit.

## Required before cutover

1. Obtain verified historical kickoffs, complete scoring labels including DST, dated provider forecasts and archived pregame eligible-player/status snapshots.
2. Re-run a predeclared rolling-origin development and untouched holdout comparison against all simple baselines, with adequate per-position and tier coverage. Investigate any material regression before approval.
3. Validate salary reference maxima/fallback anchors, minimum-price shares, elite separation, weekly movement and exact lineup economics on multiple historical slates. Create a new reviewed configuration version with the evidence identifier; do not relabel built-in provisional configurations.
4. Verify staged migration, RLS, authenticated lifecycle and restore procedures before hosted publication. Never rewrite the already-published Week 1 slate.

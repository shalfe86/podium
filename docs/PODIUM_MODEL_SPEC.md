# Podium projection and salary model specification

> Implementation checkpoint: V2 remains gated off. See `PODIUM_MODEL_VALIDATION.md` for measured evidence and the explicit provisional reference-envelope correction to the infeasible literal salary calibration. Both built-in salary configurations remain provisional. Historical placeholder kickoffs and partial DST labels are excluded; raw opportunity ratios drive salary movement exceptions. The formulas below retain the original intended specification for traceability.

## Versioning and reproducibility

Initial new versions:

- Projection: `podium_projection_v2`
- Salary: `podium_salary_v2`

Each run records model version, source cutoff, parameters, input hash, generated time, diagnostics, and source coverage. A salary row links to exactly one weekly projection row. A rerun creates new rows; it does not mutate a published slate.

## Available and excluded inputs

Available after an approved import pipeline: prior/current weekly fantasy points, rushing attempts, targets, snap count, game played/status, opponent, team, position, 2026 external season projections, schedule/home-away, historical team/DST fantasy points, and defense-versus-position derivable from player rows. The workbook also has explicit DvP sheets that can validate derived aggregates.

Known limitations: the selected historical source lacks reliable fumbles lost; DST historical rows are partly incomplete; passing attempts, red-zone usage, team total snaps, weather, betting totals, and reliable depth-chart role are not currently normalized. V2 must not invent or silently treat these as zero.

## Weekly projection model

### Eligibility

- `out`, `inactive`, `injured_reserve`, `suspended`, and `doubtful`: exclude from publishable player pool.
- `active`: include.
- `questionable`: include with injury multiplier 0.97 and lower confidence.
- `unknown`: include with injury multiplier 0.98 and an operator warning.
- A player must map to the slate game and canonical team/player identity.

### Source projections

For each player, convert each season projection total to per-game using its provider's expected-games value when supplied; otherwise use 17, matching current behavior. Weekly projections stay weekly. Use the median of valid providers to resist one-provider outliers. Reject values outside 0–60 offensive FP or 0–30 DST FP and record rejection diagnostics.

### Performance baselines

Use games strictly before `source_cutoff` where `game_played=true`.

- `current_mean`: arithmetic mean current-season fantasy points.
- `prior_mean`: arithmetic mean prior-season fantasy points.
- `recent_ewma`: up to four most recent games with oldest-to-newest weights 0.10, 0.20, 0.30, 0.40, renormalized when fewer games exist.
- Winsorize individual historical game fantasy points at position-specific historical P2/P98 before means. Do not winsorize final observed labels in backtests.

Base weights by current-season games played:

| Current games | External consensus | Current mean | Prior mean |
|---|---:|---:|---:|
| 0–2 | 0.65 | 0.15 | 0.20 |
| 3–7 | 0.50 | 0.30 | 0.20 |
| 8+ | 0.35 | 0.50 | 0.15 |

Missing components are removed and remaining weights renormalized. A component with fewer than three games is shrunk toward the position median with `w = games / (games + 4)` before blending.

### Recent-performance modifier

When at least three historical games exist and the longer baseline is positive:

`recent_ratio = clamp(recent_ewma / long_term_mean, 0.85, 1.15)`

`recent_multiplier = 1 + 0.20 * (recent_ratio - 1)`

This bounds form impact to approximately ±3%. Do not apply it when recent games are already the only available baseline.

### Opportunity modifier

Build comparable player-level opportunity values:

- RB: `rushing_attempts + 1.5 * targets`
- WR/TE: `targets`
- QB: `rushing_attempts`; use low elasticity because passing attempts are unavailable.
- DST: no opportunity modifier.

Compare the last up-to-four-game weighted average with the season/prior average. Require at least three recent games and a positive baseline.

`opportunity_ratio = clamp(recent_opportunity / baseline_opportunity, 0.75, 1.25)`

- RB/WR/TE: `opportunity_multiplier = clamp(1 + 0.24 * (ratio - 1), 0.94, 1.06)`
- QB: `opportunity_multiplier = clamp(1 + 0.08 * (ratio - 1), 0.98, 1.02)`
- DST or insufficient data: 1.00

Snap count changes confidence and acts as a data-quality check, but V2 does not use raw snaps as share because team offensive snaps are absent.

### Defense-versus-position matchup

Derive each defense's FP allowed from `historical_player_game_stats`: group opponent player fantasy points by `opponent_team_id`, game, and `nfl_players.position`. For DST matchup, group opposing DST fantasy points by the offense faced using `historical_team_game_stats`/DST player history. Validate aggregates against the workbook DvP sheets during bootstrap.

For prior and current seasons separately:

1. Compute season FP allowed per game.
2. If at least four current games exist, compute a last-four rate and blend `0.65 * season_rate + 0.35 * recent_rate`.
3. Shrink each rate to the matching league/position average: `shrunk = n/(n+k)*rate + k/(n+k)*league_average`, with `k=8` prior season and `k=6` current season.
4. Blend prior/current with `current_weight = min(current_games / 8, 0.70)`.
5. `matchup_ratio = clamp(blended_allowed / league_average, 0.85, 1.15)`.
6. `matchup_multiplier = 1 + 0.35 * (matchup_ratio - 1)`, yielding an effective bound of 0.9475–1.0525.

Do not add a separate home/away multiplier in V2. Store home/away as a feature and introduce a factor only if rolling backtests show stable improvement.

### Final projection

`projected_fp = max(0, base_projection * recent_multiplier * opportunity_multiplier * matchup_multiplier * injury_multiplier)`

Cap only implausible upper outputs using historical position P99 with hard safeguards: QB 45, RB 42, WR 42, TE 35, DST 28. Round display/persistence to two decimals. Do not impose a positive floor on the projection.

### Missing data and rookies

- External only: use it, confidence at most 0.55.
- History only: use renormalized history, confidence at most 0.50.
- Rookie/new player with external projection: use external consensus plus a 10% shrink toward position median; no recent/opportunity modifier until three games.
- No external and no history: use the slate position replacement prior (25th percentile of sourced active players), mark `fallback=no_source_replacement`, confidence at most 0.20, and fail the publish gate until an operator reviews the row. Never infer starter status from name/team alone.
- Team or position changes retain player history but reduce prior-history weight by 50% and confidence by 0.10.

### Confidence score

Additive, capped at 1.00: external consensus 0.40; current history at least 3 games 0.15 and at least 8 games another 0.10; prior history at least 8 games 0.15; opportunity data at least 3 games 0.10; matchup sample at least 6 games 0.05; known active status 0.05. Subtract 0.10 for questionable/unknown and 0.10 for team/position change. Confidence is explanatory and a publication gate, not a direct projection multiplier.

## Salary model

### Position bands

Keep existing bands initially to preserve roster economics:

| Position | Minimum | Maximum |
|---|---:|---:|
| QB | $4,000 | $8,500 |
| RB | $3,000 | $9,500 |
| WR | $3,000 | $9,500 |
| TE | $2,500 | $7,500 |
| DST | $2,000 | $5,000 |

### Raw price

For each position among available slate players, calculate projection anchors `L=P10` and `H=P90`. If a position has fewer than ten sourced players or `H-L < 2 FP`, use stored model configuration anchors derived from backtests.

`q = clamp((projected_fp - L) / (H - L), 0, 1)`

`curve(q) = 0.20*q + 0.80*q^1.35`

`raw_salary = position_min + (position_max - position_min) * curve(q)`

This gives stronger separation at the top while retaining position-specific economics. Players below P10 receive the minimum before smoothing; minimum-price frequency is a validation gate.

### Week-over-week smoothing

If a previous published salary exists:

`smoothed = 0.75 * raw_salary + 0.25 * previous_salary`

Cap ordinary movement to the smaller of $1,500 or 20% of previous salary. Permit up to $2,500 only when the opportunity ratio is outside 0.70–1.30, the player changed teams/position, or the player returned from an excluded status. Record the reason. Week 1 uses raw salary.

### Slate calibration

Build the highest-projected valid unconstrained lineup. Target a cost of $58,000 so users must make tradeoffs. Apply one `alpha` to every above-minimum component:

`calibrated = minimum + alpha * (smoothed - minimum)`

Choose alpha analytically or by binary search, bounded to 0.90–1.10, then clamp to position maximum. This preserves within-position ordering. If the target cannot be approached within the bound, keep the bounded value and fail the distribution gate for model review instead of silently using a large correction.

Round to nearest $100 after calibration and clamp to the position band. Equal projections may have equal salary; do not add arbitrary tie noise.

### Salary publication gates

- Every salary links to the selected published projection run and canonical slate game/player.
- All roster positions have available players.
- Cheapest valid lineup is at most $44,000.
- Highest-projected unconstrained lineup costs $54,000–$62,000.
- At least one valid lineup exists under $50,000.
- Minimum salary frequency is at most 15% for QB/RB/WR/TE and 25% for DST, unless explicitly waived with a stored reason.
- Position top-decile median salary is at least 40% above position median salary.
- No ordinary week-over-week move exceeds its cap.
- No unavailable player is published as selectable.
- No-source replacement rows are reviewed or excluded.

## Validation methodology

Use rolling-origin backtests: for each historical week, train/build features only from earlier games and compare with actual next-week fantasy points.

Projection metrics: MAE, RMSE, mean bias, Pearson and Spearman correlation, decile calibration, coverage, and metrics by position, projected tier, confidence tier, and weeks played. Compare against (a) external consensus alone, (b) prior/current PPG baseline, and (c) existing v1 75/25 blend. V2 may publish only if overall MAE beats the best simple baseline and does not worsen MAE by more than 3% in any position without a documented reason; matchup and opportunity factors must improve out-of-sample error or be removed.

Salary metrics: position distributions, P10/P50/P90 and spread, projection-salary rank correlation, top-player separation, minimum/maximum frequency, week-over-week median/P95 movement, injury/no-source outliers, cheapest lineup, top-projection lineup cost, number of feasible high-projection combinations, and manual outlier review. Backtest salary decisions without using actual-week outcomes as inputs.

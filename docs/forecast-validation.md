# Forecast validation

## Machine learning & prediction

The supervised forecasting pipeline uses a 60-tree `RandomForestRegressor` to estimate a bus's north/east displacement three minutes ahead.

- **Inputs:** latitude, longitude, speed, four preceding GPS lags (displacement, elapsed time and speed), and cyclical time-of-day and weekday features in IST.
- **Training:** real subsequent GPS fixes nearest the 180-second horizon, within ±90 seconds, provide the targets.
- **Validation:** chronological split with training targets before an approximately 80% time cutoff and validation origins at or after it.
- **Promotion:** mean Euclidean position error must be at least 3% lower than a linear-motion baseline.

### Recorded validation benchmark

| Metric | Result |
| :--- | ---: |
| Training samples | 2,034 |
| Validation samples | 340 |
| Random Forest mean position error | 0.5381 km |
| Linear-motion baseline error | 0.6753 km |
| Relative error reduction | **20.32%** |

Source: retained legacy Supabase model artifact trained on 1 December 2026 at 09:31 UTC. This historical benchmark is not a fresh evaluation of the current Aiven artifact.

ETA is a separate deterministic estimate using distance to a likely next landmark, a 1.2 distance factor and reliable speed; it is not the Random Forest's prediction target. Median ETA error has not yet been measured against actual arrivals. Forecasts may be unreliable near turns, detours and GPS signal gaps.

[Forecast implementation](../Backend/services/forecast_training_service.py) · [API and ETA implementation](../Backend/main.py)

## Limitations and current evidence

The historical 20.32% reduction is a legacy-artifact result, not an Aiven rerun or an all-day performance guarantee. The 30–45 minute rolling window contains little variation in time-of-day and essentially none in weekday. Many samples can come from different buses in one short window; 2,034 training samples do not prove a long history. The split uses an 80% cutoff of distinct target timestamps, not an exact 80% wall-clock duration; a gap is excluded so training targets precede validation origins. Validation may cover only a few minutes. The model uses actual subsequent fixes nearest the horizon with tolerance, not ground-truth exact 180-second positions. Report mean and median Euclidean position error, actual evaluation dates, bus counts, time boundaries and sample counts for each candidate, including rejected candidates. The first successful Aiven evaluation is automatically attempted by the deployed trainer if no dated evaluation exists; insufficient data can delay it. Existing artifact metrics are preserved and marked as legacy/unattributed until a new model is promoted. No measured Aiven benchmark is asserted here.

For generalization, repeat nonoverlapping chronological evaluations during morning/evening peaks, midday and weekdays/weekends; compare baseline and calendar-feature ablations on the same holdouts. Aggregate error distributions across windows rather than treating correlated bus fixes as independent. This can be done without increasing the GPS retention period by retaining nonidentifying aggregate metrics. Until then label metrics short-window validation only. Median position error is distinct from median ETA error, which requires actual arrival observations.

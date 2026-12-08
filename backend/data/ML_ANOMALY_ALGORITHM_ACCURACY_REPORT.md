# FloatChat AI ML Report
```text
================================================================================
FLOATCHAT AI - ADVANCED TSUNAMI, FLOOD & ANOMALY PREDICTION REPORT
================================================================================
Generated At          : 2026-12-08T21:32:12.204Z
Dataset Size          : 117 Records
Algorithm Architecture: Profile-Median Robust MAD Screening by Float and 100 m Depth Band
Disaster Target       : ARGO Ocean-Condition Anomaly Screening
Tsunami / Flood Risk  : Experimental hydrodynamic indicators (18 floats; peak tsunami=67% [ELEVATED], peak flood=85% [ELEVATED])
================================================================================

1. METHODOLOGY & MATHEMATICAL ARCHITECTURE
--------------------------------------------------------------------------------
A. Robust Depth-Aware Screening
   Per-measurement robust z = (x - median) / (1.4826 * MAD), using a float/depth
   band baseline when it has enough samples, otherwise a same-depth regional baseline.
   A record is flagged when an available ocean variable has absolute robust z >= 3.5.
   Combined Euclidean distance is a unitless screening score, not a probability.
   Each profile contributes one median per feature and depth band. No Isolation Forest,
   PCA, Mahalanobis covariance model, or trained classifier is implemented.

B. Tsunami / Coastal Flood Hydrodynamic Indicators
   Calculated from ARGO float profile depth (v = sqrt(g * depth)), Haversine distance
   to regional coastal references, hydrostatic pressure Z-score, and near-surface
   temperature/salinity storm-surge indicators. These are experimental indicators;
   ARGO floats lack seafloor DART bottom-pressure sensors.

C. Predictive Ocean Intelligence
   Future estimates are generated separately for each live float and comparable depth
   band. Trend projections use QC-accepted profile timestamps; persistence references
   are shown when trend support is insufficient. Chronological holdout skill is reported
   separately and does not suppress experimental projections. Profile levels are never
   treated as time steps. This SQLite screening report does not evaluate live forecasts.

D. SCIENTIFIC LIMITATION NOTICE:
   ARGO oceanographic profile measurements alone do not predict earthquakes or tsunamis.
   Official tsunami and flood warnings are issued exclusively by INCOIS, PTWC, or
   national meteorological authorities.


2. MODEL EVALUATION & ACCURACY METRICS
--------------------------------------------------------------------------------
Evaluation Status         : ARGO_QC_EVALUATED
Overall Model Accuracy    : 86.5%
Precision Score           : 100.0%
Recall Score              : 28.6%
F1 Score                  : 44.4%
ROC-AUC Benchmark         : 0.681
Total Telemetry Evaluated : 117 records (37 scored, 80 unscored)
Anomalies Detected        : 2 records

Confusion Matrix         : TP=2, FP=0, FN=5, TN=30
Evaluation Note          : Evaluated 37 scored Argovis observations against native Argo QC flags (flags 3/4 = anomaly, 1/2/5 = normal; 7 QC-flagged anomalies in sample).
Labeled Records          : 37


3. ACTUAL DATA COVERAGE
--------------------------------------------------------------------------------
Floats                  : 18
Distinct Profiles       : 18
First Observation      : 2026-12-07T21:33:33.000Z
Last Observation       : 2026-12-08T03:43:09.000Z
Depth Range            : -0.1–2015.1 m
Profile Intervals      : N/A
Available Values       : temperature=117, salinity=117, pressure=117, depth=117, oxygenContent=0, ph=0

4. PREDICTIVE OCEAN INTELLIGENCE
--------------------------------------------------------------------------------
Forecast Status        : Run per float and depth band against live Argovis history.
Forecast MAE / RMSE    : Reported in each live forecast response when matched holdouts exist.
Prediction Intervals   : Empirical holdout residual ranges are shown only with enough cases;
                          this cache screening report does not calculate live intervals.
ARGO profiles alone do not support rainfall, clouds, cyclones, atmospheric pressure,
or conventional weather forecasts.

5. BASELINE OCEANOGRAPHIC FEATURE DISTRIBUTIONS
--------------------------------------------------------------------------------
- Temperature        : Mean = 9.01 °C | StdDev = 7.88 °C
- Dissolved Oxygen   : Mean = N/A
- Salinity           : Mean = 34.49 PSU | StdDev = 1.48 PSU
- Pressure           : Mean = 1027.78 dbar | StdDev = 710.60 dbar
- pH Level           : Mean = N/A
- Battery Level      : Mean = N/A

================================================================================
Report generated automatically by FloatChat AI Predictive Engine.
================================================================================

```
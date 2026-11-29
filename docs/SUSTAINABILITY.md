# Sustainability metrics: definitions and method

All figures come from database records. Each figure in the UI is labelled **Recorded**, **Estimate**,
**Prediction** or **Demo data**.

| Metric | Type | Definition |
|---|---|---|
| Stock approaching expiry | Recorded | Units in active batches with 0–90 days to recorded expiry |
| Surplus redistributed (sent / received) | Recorded | Units in transfers with status `received` |
| Medicine waste recorded | Recorded | Units in `disposal` transactions (plus the expired-stock-still-held line in the waste report) |
| 30-day utilisation | Recorded | dispensed ÷ (dispensed + disposed) over the last 30 days |
| Estimated waste prevented | Estimate | See below |

## Estimated waste prevented

When a batch is listed as surplus, the system stores `projected_unused_at_listing`:

```
avg_daily   = units dispensed for this medicine in the last 90 days ÷ 90
capacity    = max(0, avg_daily × days_to_expiry − units in active batches that expire earlier)
projected   = max(0, batch_quantity − floor(capacity))
```

That is, the number of units the supplying facility was not expected to use before expiry, given that FEFO consumes
earlier-expiring stock first.

For each listing, units later **received** through documented transfers count as prevented waste, capped at that
listing's projection. Transfers are applied in order of receipt.

Assumptions and limitations:

- Past dispensing is assumed to predict future use (forecasts can refine this).
- Units that would have been used anyway are not counted, because of the cap.
- The receiving facility is assumed to use what it receives. Damaged arrivals are still counted as received.

## Not calculated

No financial value or carbon (CO₂e) savings are reported. The system records no unit costs, and there is no validated
per-unit emission factor for pharmaceuticals in this context. Adding unit cost per batch would make a recorded
"value of stock redistributed" possible. That can be added as a separately labelled metric.

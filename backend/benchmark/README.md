# AI Evaluation benchmark

`ground-truth.json` is intentionally **empty**: the 15-product Buildathon test set
was not available while the backend was built, and no ground-truth data was invented.

## Fill the ground truth (manual, per product)
Follow `ground-truth.example.json` (format: `src/services/evaluation.service.ts` → `groundTruthProduct`):
- `productUrl` and the verified `brand` / `model` / `variant`
- `listings`: the product page plus ≥ 2 other store pages, with the **manually checked** price,
  currency, stock status and whether it is the *same product and variant* (`sameProduct`)
- `reviews`: 20–30 review texts copied verbatim from the pages, labelled with sentiment and aspects
  (`product_quality, performance, durability, ease_of_use, design, price_performance, battery_power,
  customer_support, delivery_experience, installation_setup, reliability, other`)

Capture the labels close to the time of the run: prices and stock change.

## Run
```bash
npm run eval -- --truth benchmark/ground-truth.json --run          # new live analyses (uses API credits)
npm run eval -- --truth benchmark/ground-truth.json --analysis id1,id2,...  # evaluate existing analyses
```
Results are written to `benchmark/results/<timestamp>.json` and `.md` (per-agent report).

## Metrics (targets are acceptance goals, not measured results)
| Module | Metric | Target |
|---|---|---|
| Product | Product Matching Precision (+ recall, F1) | ≥ 0.95 |
| Product | Variant Accuracy (+ brand/model/variant exact match) | ≥ 0.95 |
| Market | Price Extraction Accuracy (±1 %, same currency) | ≥ 0.95 |
| Market | Stock Classification Accuracy | ≥ 0.90 |
| Customer | Sentiment Macro-F1 | ≥ 0.80 |
| Customer | Aspect F1 (micro; macro also reported) | ≥ 0.80 |
| Decision | Evidence Grounding Ratio | ≥ 0.95 |
| System | Valid JSON Schema Rate | 1.00 |

Macro-F1 is used for sentiment because positive reviews usually dominate; accuracy alone would hide
failures on negative reviews. The system's confidence score is never used as an accuracy measure.

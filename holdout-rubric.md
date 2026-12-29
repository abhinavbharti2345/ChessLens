# Independent chess coach holdout rubric

Grade each answer independently on a 1–5 scale. Do not see model names, automated checker output, or the other evaluator's grades before submitting.

| Dimension | 1 | 3 | 5 |
|---|---|---|---|
| Factual accuracy | Materially false board, move, side, evaluation, or line claims | Mostly right with a meaningful omission or minor error | Claims match the supplied position and engine evidence; no invented facts |
| Tactical insight | Misses a decisive threat or gives unsafe advice | Identifies the main idea but misses a key consequence | Explains forcing moves, threats, and concrete consequences accurately |
| Strategic insight | Misstates plans or gives generic advice unrelated to position | Gives a plausible plan with limited positional support | Explains relevant plans, imbalances, and alternatives grounded in the position |
| Educational usefulness | Confusing, unhelpful, or inappropriate to requested level | Understandable but only partly actionable | Clear, level-appropriate, concise, and gives a useful next-step or principle |
| Instruction following | Ignores mode, question, or constraints | Partially follows the request | Directly answers the request and respects mode and level constraints |

For each dimension record a 1–5 score and a short evidence note. Also record factual severity (none/minor/major/critical), whether a recommended move is objectively supported by the engine facts (yes/no/unclear), and overall preference (A/B/tie). A legal move is not automatically a strong move. Treat engine lines as sampled evidence, not proof that all alternatives are inferior.

## Blind procedure

Keep the answer-to-model mapping in a separate access-controlled key. Randomize A/B independently per position. Freeze the rubric, positions, engine facts, prompts, and mapping before inference. Do not revise this rubric after viewing holdout answers. At least two human graders are recommended; resolve disagreements only after independent scoring.

## Uncertainty reporting

Report paired per-position score differences (B−A) and preference counts. Use position as the resampling unit, not individual repeated generations. With 30 positions, provide a paired bootstrap 95% interval for mean composite difference and an exact or bootstrap interval for preference share. Show individual position results and avoid interpreting overlapping uncertainty as a definitive win.

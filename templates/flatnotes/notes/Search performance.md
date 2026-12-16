Our initial query scans every note. Try a local index for keywords, then compare results using the same test set.

## Goal

Show the first result within 200 ms.

## Benchmark plan

- [x] Generate a notebook with 10,000 sample notes.
- [x] Pick ten queries from the engineering glossary.
- [ ] Compare exact matches and prefix searches.
- [ ] Measure the cost of rebuilding the index after a large edit.

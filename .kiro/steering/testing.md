---
inclusion: always
---

# Testing

- No unit tests and no property-based tests. No "Correctness Properties" section in a spec.
- Tests are end-to-end only: run the real command, flow or page on a small fixture and check the result. One end-to-end test per feature, not per function. Keep the number of tests small.
- Write the end-to-end tests at a real milestone or at the end of the spec, usually the last task or two. Between milestones, a task ends with typecheck, lint and build.
- Expected values are plain fixed values. Never use Node's own comparison functions, such as util.isDeepStrictEqual, as the oracle. The tests must pass on Node 22 and Node 24 alike.
- Keep the tasks small and the code direct. The deadline is 4 Dec 2026.

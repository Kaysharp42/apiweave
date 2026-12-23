---
name: react-doctor
description: Scan the renderer's React code for security, performance, correctness and architecture problems. Use after a large React change, or when asked to run react-doctor or clean up React diagnostics.
---

# React Doctor

Run the version pinned in `app/package.json`, from `app/`:

- **After a change:** `npm run doctor -- --verbose --scope changed --base <branch this one is stacked on, or main>` reports only the issues the change introduced. Fix those before committing.
- **For a cleanup:** `npm run doctor -- --verbose` scans everything. Fix errors first, then warnings.

`doctor.config.json` holds the rules this project ignores on purpose. If a finding is wrong for this codebase, say so instead of bending the code to satisfy it.

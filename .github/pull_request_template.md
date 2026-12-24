## What changed

<!-- Describe the user-visible or internal change and why it is needed. -->

## How it was verified

- [ ] `node scripts/test-allocation.mjs`
- [ ] Host integration modes listed in `.github/workflows/ci.yml`
- [ ] `node scripts/check-client.mjs .`
- [ ] `node scripts/render-client.mjs .`
- [ ] `node scripts/validate-package.mjs .`
- [ ] `node scripts/import-check.mjs .`
- [ ] Tested with DSH version/profile: 

## Checklist

- [ ] This PR is focused on one topic.
- [ ] User-facing strings exist in both `zh` and `en` locales.
- [ ] README / DETAIL / CHANGELOG / tests updated for behavior changes.
- [ ] UI changes include a screenshot or static preview (and note what was not visually verified).
- [ ] No API keys, cookies, real task content, session IDs or other private data are included.
- [ ] Native DSH permissions, sandbox, preset, depth and capacity limits are not bypassed.

## Screenshots / notes

<!-- Optional: attach screenshots or describe follow-up work / known limitations. -->

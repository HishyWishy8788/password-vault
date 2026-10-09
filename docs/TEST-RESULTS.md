# Test Results

Generated: 2026-10-09T06:15:43Z
Environment: macOS (darwin), Node v24.15.0, npm 11.12.1, Electron v44.7.0

## Typecheck (tsc --noEmit)
```
PASS: no type errors
```

## Unit tests (vitest)
```

 RUN  v2.1.8 /Users/hishywishy/cybersec-projects/password-vault

 ✓ test/autolock.test.ts (4 tests) 2ms
 ✓ test/validate.test.ts (6 tests) 2ms
 ✓ test/aad.fixtures.test.ts (3 tests) 1ms
 ✓ test/generator.test.ts (5 tests) 22ms
 ✓ test/sender.test.ts (5 tests) 2ms
 ✓ test/vault.test.ts (14 tests) 564ms
 ✓ test/service.security.test.ts (4 tests) 677ms
 ✓ test/service.test.ts (6 tests) 1145ms
   ✓ VaultService boundary behavior > supports a full change-password cycle through the service 605ms

 Test Files  8 passed (8)
      Tests  47 passed (47)
   Start at  02:15:44
   Duration  1.50s (transform 463ms, setup 0ms, collect 867ms, tests 2.41s, environment 1ms, prepare 361ms)

```

## End-to-end smoke test (real Electron app via playwright-core)
Launches dist/main.js twice with a throwaway --user-data-dir and dummy credentials;
drives the real preload + IPC path and verifies persistence across restart.
```
PASS  fresh launch reports no vault  — {"exists":false,"unlocked":false}
PASS  vault created and unlocked
PASS  addEntry returns metadata without password  — id,createdAt,updatedAt,title,username,url,notes
PASS  listEntries returns the entry (metadata only)
PASS  revealEntry returns the real password
PASS  copyPassword (main-process clipboard) succeeds
PASS  unlock with wrong password is rejected
PASS  after lock, vault reports locked
PASS  listing while locked is rejected
PASS  reopened app finds the persisted vault  — {"exists":true,"unlocked":false}
PASS  entry persisted across restart  — [{"id":"4be1be3d-7f5e-40bf-98bd-4c9afa0e7821","createdAt":"2026-10-09T06:15:46.924Z","updatedAt":"2026-10-09T06:15:46.924Z","title":"GitHub","username":"octocat","url":"https://github.com","notes":""}]
PASS  persisted password decrypts correctly

12/12 checks passed
```

# RAD-226 – RAD-238 delivery plan

Branch: `feat/rad-226-238-commission-improvements` (from latest `main`).

## Phased pull requests

1. **Design system (RAD-234, RAD-231 foundation)** — `@rad/ui` Tabs/NativeSelect/TextArea/FileInput, AGENTS.md §15, CI guard, docs, skills.
2. **Commission SMS ops (RAD-226)** — documentation and worker verification commands only; no production activation in code.
3. **Storefront commission UX (RAD-227–232, RAD-230)** — confirmation, summary, journey, header/tabs, uploader in conversation composer.
4. **Admin UI + localization (RAD-233, RAD-237)** — notification labels, commission card layout; broader admin audit continues incrementally.
5. **Staff SMS invite + Admin OTP (RAD-235, RAD-236)** — separate security-focused PR with tests; not merged with visual-only work.
6. **QA hardening (RAD-238)** — `rad-commission-qa` skill, capture spec viewport matrix.

## Still open after this branch

- Full admin route audit (native controls in `admin-commissions.tsx`, product dialogs, tags, etc.).
- Replacing every remaining file input in payment/production panels with `FileInput`.
- RAD-235 staff SMS invitations and RAD-236 admin OTP login (reuse storefront OTP UI + distinct auth context).
- End-to-end browser re-capture at all listed breakpoints for before/after evidence.
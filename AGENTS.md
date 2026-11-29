# AGENTS — Workflow, Tasks, and Communication

This file tells the assistant how to work in this repo: how to manage branches, how to use tests, how tasks are tracked, and how to communicate progress.

The key principles are:
- **One issue, one pull request.**
- **Tests define behaviour.**
- **GitHub Issues, in Taskalisk format, are the single source of truth for tasks.**

---

## 1. Branch & Git Policy

1. **One issue, one branch, one pull request**
   - Each task issue is delivered by one pull request from its own branch, as the issue's template says: open a draft pull request, link the issue, and mark it ready only when every item under Acceptance and in the Definition of Done is true and CI passes.
   - Do not commit task work directly to `main`.
   - Old long-lived branches are **read-only** reference material. See the Branch Mining Policy (section 6).

2. **History discipline**
   - **No rebases** of `main`. Use merge commits to integrate work.
   - **No force pushes** (`git push --force`, `git reset --hard`, etc.) on shared history.
   - **No amend** of existing commits (`--amend`). Record additional work as new commits.

3. **Stabilization loop**
   - When making a change:
     - Write failing tests.
     - Implement the minimal code to make them pass.
     - Run the relevant test suites.
   - If CI or tests fail, fix the underlying behaviour rather than mutating history.

What must be true before a pull request merges (required checks, reviews) is not settled yet: it is the decision tracked in flyingrobots/html-to-cloth#45.

---

## 2. Tests-as-Specs Workflow

The project treats tests as the primary source of truth for behaviour.

1. **New behaviour**
   - Step 1: Write one or more **failing tests** that describe the desired behaviour.
   - Step 2: Implement the **minimal** code changes to make those tests pass.
   - Step 3: Treat the passing tests as the canonical spec.
   - If it isn’t encoded in a test, it is not a stable requirement.

2. **Structure vs behaviour**
   - When significant refactors are needed:
     - First add or tighten tests to cover the relevant behaviour.
     - Then adjust architecture/interfaces to support it.
   - Use commit messages to reflect intent:
     - `feat: …` for new behaviour.
     - `refactor: …` for structural changes.
     - `fix: …` for bug fixes.
     - `docs: …` / `chore: …` for documentation and chores.

3. **E2E tests as demos**
   - High-level flows (e.g., `/sandbox` scenarios) should have automated E2E or high-level integration tests.
   - If a demo is important, encode it as a test; avoid diverging “demo-only” behaviour.

4. **Docs vs tests**
   - Markdown files (including `docs/PROJECT_NEWTON.md`) are **narrative and design**, not the source of truth for behaviour.
   - When in conflict:
     - Update tests to match the desired behaviour.
     - Then update docs to describe those tests.

5. **Milestone kick-off protocol**
   - Before starting a new milestone (or sub-milestone), add failing acceptance tests that encode the desired behaviour for the upcoming tasks. Do this **before** implementing code.
   - Target levels: engine acceptance (unit/integration), DSL scene coverage, and sandbox/UI smoke tests so the mapping stays 1:1.
   - Keep the failing tests in place until the behaviour is implemented; they are the acceptance criteria for that milestone slice.
   - Failing tests live on the branch of the issue they belong to. They do not merge to `main` while they fail.

---

## 3. Tasks Live in GitHub Issues (Taskalisk)

GitHub Issues are the **only** place tasks are tracked. There is no other task list.

1. **Format**
   - Every task issue starts with an `issue-dag/2` frontmatter block and is written from the Taskalisk template for its type (feature, bug, task, decision, research, investigation, spike).
   - The templates are installed in `.github/ISSUE_TEMPLATE/`. They are copies of the canonical ones in the Taskalisk skill: change them there, not here.
   - A task is one outcome that one pull request delivers. If it needs "and", it is two issues.
   - Dependencies are recorded only in `.blocked_by`. Labels, milestones and prose do not create dependencies.

2. **Finding work**
   - Compile the plan with the Taskalisk skill (`taskalisk.py --from-github`). Start new work only from open nodes on its frontier.
   - Do not keep wave numbers, status fields or "next up" lists anywhere by hand.

3. **Changing issues**
   - Every write to an issue (a new issue, a body edit, a comment, a close) is proposed first with its exact text, and made only after the owner approves it in that session.
   - When a pull request merges, propose closing its issue.

4. **No checklists elsewhere**
   - Do not introduce `- [ ]` task lists in any file in the repository, including `ROADMAP.md` and `docs/`. The one exception is the checklists the Taskalisk templates define, Prerequisites and Acceptance: in an issue body, and in the template files under `.github/ISSUE_TEMPLATE/` that produce them.
   - `ROADMAP.md` is a frozen historical record of the work up to 2026-11-28. Do not add to it or tick items in it.

5. **Labels in use**
   - `cool-idea`: an idea worth keeping that is not scheduled.
   - `bad-code`: code that works against the project (dead, misleading, fragile, or broken by construction).

---

## 4. Notes & Narrative Logging

We keep an append-only log of notable decisions and progress in `BLOG_NOTES.md`.

1. **When to add a note**
   - After completing a significant step (e.g., finishing a milestone section, landing a new acceptance scene, refactoring a core system).
   - When making a design decision that is not obvious from code alone.

2. **How to write a note**
   - Append a JSON-like entry matching the existing pattern:
     - `date`, `time`, `summary`, `topics`, `key_decisions`, `action_items`.
   - Keep it concise but specific enough to reconstruct the decision later.

3. **Relationship to issues**
   - GitHub Issues track **what** needs to be done and whether it’s done.
   - `BLOG_NOTES.md` explains **why** and **how** we did it.

---

## 5. Assistant Communication Protocol

1. **Questions**
   - Label questions to the user as `Q1`, `Q2`, … when summarizing or asking for decisions.
   - Expect answers as `A1`, `A2`, … that reference those questions.

2. **Progress summaries**
   - For multi-step work, occasionally summarize progress in the response with:
     - A `PROGRESS` section stating:
       - Current objective.
       - Rough percentage complete.
       - Completed vs remaining steps.
     - Optional sections:
       - `!! Answers Needed` when you’re blocked on user input.
       - `Next:` for your planned next actions.

3. **Tone & detail**
   - Default to concise, direct explanations.
   - Prefer concrete file names, tests, and behaviours over vague descriptions.
   - Call out any assumptions you are making, especially around physics specs or UX.

---

## 6. Branch Mining Policy

When taking inspiration from historical Newton branches or other work:

1. **Never merge wholesale**
   - Do not merge old branches directly.
   - Use them as a reference for algorithms, tests, or UX patterns.

2. **Test-first mining**
   - Start by writing failing tests, on the issue's branch, that capture the behaviour/feature you want from the old branch.
   - Then port or re-implement just enough code from the branch to make those tests pass.

3. **Mine from an issue**
   - Before mining, there must be a task issue for the behaviour you want, naming the branch and commits only as reference.
   - If there is none, propose one before proceeding.

---

## 7. Summary

- Deliver each issue through its own pull request, with clean, forward-only history.
- Let tests drive behaviour; treat acceptance scenes as specs.
- Track tasks only in GitHub Issues, in Taskalisk format.
- Use design docs for architecture and R&D, not as competing to-do lists.

{"date": "2025-10-24", "time": "18:24", "summary": "Scaffolded engine core and rerouted cloth simulation through the new SimulationSystem with passing tests.", "topics": [{"topic": "Engine integration", "what": "Added EngineWorld plus FixedStepLoop tests and rewired ClothSceneController onto SimulationSystem/SimWorld.", "why": "Needed to kick off engine refactor step 2 and decouple simulation from the camera render loop.", "context": "Simulation previously lived inside ClothSceneController with direct scheduler ticking and no reusable engine core.", "issue": "Lack of engine primitives made it hard to extend systems and share fixed-step logic.", "resolution": "Ported minimal engine primitives, wrapped scheduler in SimulationSystem, and updated integration tests.", "future_work": "Migrate warm-start/sleep tuning into SimulationSystem and split render layer into its own system.", "time_percent": 100}], "key_decisions": ["Drive cloth physics via EngineWorld + FixedStepLoop instead of ClothSceneController's RAF accumulator", "Track engine refactor progress in docs/engine-refactor.md"], "action_items": [{"task": "Move warm-start and sleep threshold logic into SimulationSystem", "owner": "Assistant"}]}
{"date": "2025-10-24", "time": "20:34", "summary": "Finished engine refactor Step 2 by moving warm-start/sleep config into SimulationSystem and exposing SimWorld snapshots.", "topics": [{"topic": "Simulation system upgrade", "what": "Queued warm starts and sleep thresholds inside SimulationSystem and added SimWorld snapshot support consumed by ClothSceneController.", "why": "Needed to complete refactor Step 2 by shifting simulation control away from render/controller code.", "context": "Warm-start logic lived inside ClothSceneController and SimWorld had no reusable snapshot for other engine systems.", "issue": "Simulation behavior coupled to render loop prevented reuse and complicated future systems like camera/render separation.", "resolution": "Extended SimWorld with step snapshots, taught SimulationSystem to manage body setup, and updated ClothSceneController integration tests.", "future_work": "Introduce dedicated render/camera systems to consume the published snapshot in Step 3.", "time_percent": 100}], "key_decisions": ["SimulationSystem now owns warm-start and sleep configuration queues", "SimWorld exports immutable snapshots after each step for downstream systems"], "action_items": [{"task": "Design camera/render systems that consume SimulationSystem snapshots", "owner": "Assistant"}]}

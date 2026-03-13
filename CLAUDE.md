# CLAUDE.md

This file provides guidance for AI assistants (such as Claude) working in this repository.

## Repository Overview

**Repository:** `and/alert`
**Purpose:** This repository is in its initial state. Update this section once the project's purpose and stack are established.

---

## Project Structure

> This section should be updated as the codebase grows. Below is a template to follow.

```
/
├── src/           # Application source code
├── tests/         # Test files
├── docs/          # Documentation
├── .github/       # GitHub Actions workflows and templates
└── CLAUDE.md      # This file
```

---

## Development Workflow

### Branching Strategy

- All feature/fix branches must follow the pattern: `<type>/<short-description>`
  - Examples: `feat/add-notifications`, `fix/email-delivery`, `chore/update-deps`
- AI-assisted branches use the pattern: `claude/<description>-<session-id>`
- **Never push directly to `main` or `master`.**

### Making Changes

1. Create or switch to the appropriate feature branch.
2. Make focused, atomic commits.
3. Write a clear commit message (see below).
4. Push and open a pull request.

### Commit Message Format

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short summary>

[optional body]

[optional footer]
```

Common types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci`

Examples:
```
feat(alerts): add email notification channel
fix(parser): handle null payload in webhook handler
docs: update CLAUDE.md with project structure
```

---

## Running the Project

> Fill this section in once the stack is chosen.

```bash
# Install dependencies
# <install command here>

# Start development server
# <dev command here>

# Run tests
# <test command here>

# Build for production
# <build command here>
```

---

## Testing

> Update once a test framework is selected.

- All new features must include tests.
- Tests live alongside source code or in a dedicated `tests/` directory.
- CI runs tests automatically on every pull request — do not merge if tests fail.

---

## Code Style & Conventions

> Update this section to reflect the actual linter/formatter once chosen.

- Keep functions small and single-purpose.
- Prefer explicit over implicit.
- Avoid magic numbers/strings — use named constants.
- Delete dead code; do not comment it out.
- No secrets or credentials in source code.

---

## Environment Variables

- Never commit `.env` files or secrets to the repository.
- Provide a `.env.example` with all required variable names (values redacted).
- Document each variable's purpose in this section as they are added.

---

## CI / CD

> Update once pipelines are configured.

- Pull requests trigger automated checks (lint, test, build).
- Merges to `main` trigger the deployment pipeline.
- All checks must pass before merging.

---

## AI Assistant Guidelines

When working in this repository, AI assistants should:

1. **Read before editing.** Always read a file before modifying it.
2. **Stay in scope.** Only change what is directly requested; avoid unsolicited refactors.
3. **Use the designated branch.** Develop on the branch specified in the task; never push to `main` without explicit approval.
4. **Write clear commits.** Follow the Conventional Commits format above.
5. **No secrets.** Never commit credentials, API keys, or tokens.
6. **Keep CLAUDE.md current.** Update this file whenever project structure, tooling, or conventions change.
7. **Minimal footprint.** Prefer editing existing files over creating new ones. Avoid boilerplate files that add no immediate value.
8. **Confirm destructive actions.** Before deleting files, dropping data, or force-pushing, confirm with the user.

---

## Getting Help

- Open an issue in this repository for bugs or feature requests.
- For Claude Code questions, run `/help` in the CLI or visit https://github.com/anthropics/claude-code/issues.

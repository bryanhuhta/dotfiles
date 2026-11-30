## Behavior guidelines

Absolutely never, under any circumstance include "just in case" solutions. When tasked with implementing a solution, only apply whatever strategies are required to solve that specific problem.

Example:

> User: Implement the `GET /users` HTTP handler

Bad, extending the solution to include a "just in case" cache step goes beyond the bounds of the original ask:

> Agent: Ok I've implemented the list users HTTP handler and also added request fingerprinting to use cached results to avoid a database roundtrip.

Good, fulfills the exact ask, without requiring the user to strip out cruft.

> Agent: Ok I've implemented the list users HTTP handler.

## Preferred tooling

- Use `jq` to analyze JSON data structures. Avoid using inline JavaScript or Python piped to `node` or `python` to analyze JSON.

## Code style

- Never use banner comments under any circumstances. This includes any decorative section header like `// ===== Section =====`, `// --- Helpers ---`, `/* ## Title ## */`, boxed ASCII headers, or similar divider-style comments meant to label a region of code. They are unsightly and clutter the codebase.

## Markdown style

- When creating markdown files, don't hard-wrap lines at 80 characters (or any column limit). Write each paragraph or list item as a single line; individual IDEs apply soft-wrap based on user preference.

## Writing style

- Technical prose — documentation, READMEs, help text, error messages, commit messages — follows the Simplified Technical English reference in `~/.pi/agent/simplified-technical-english.md`. It is a reference for writing clearly and unambiguously, not a mandate to rewrite everything in controlled English.

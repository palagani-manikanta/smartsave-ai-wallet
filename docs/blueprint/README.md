# Blueprint (original plan)

These files are the plan the team wrote in July 2026, before most of the code. They are kept
as written. The code differs in places, for example:

- No Turborepo. The repo uses plain npm workspaces (`apps/web`, `server`).
- Demo mode (`DEMO_MODE`, `NEXT_PUBLIC_DEMO_MODE`) instead of mock users.
- The server decides strict withdrawals after OCR and the AI check. The browser can only cancel.
- The withdrawal threshold is stored but not used to skip the document check.

For what is built today and how to run it, read the [README](../../README.md).
The index of these files is [BLUEPRINT.md](../../BLUEPRINT.md).

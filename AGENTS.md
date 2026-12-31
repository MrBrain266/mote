# Working on Mote

Use [Ponytail full mode](https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail/SKILL.md).
Prefer existing code, Python's standard library, and browser controls. Add dependencies only
for capabilities that would otherwise require substantial correctness-sensitive code.

The daemon owns all storage. The frontend and stdio MCP bridge are IPC clients.
Keep the five-tool MCP surface small. Preserve bounded reads, strict validation,
version conflicts, reversible archiving, local-only listeners, and renderer isolation.

Run `python -m unittest discover -s tests -v` and `cd desktop && npm test` after changing
logic. Test actual transports when changing IPC or MCP. Explain platform coverage and
remaining limitations honestly. Keep runtime data and credentials out of Git.

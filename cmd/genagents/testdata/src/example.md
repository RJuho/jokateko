+++
name = "example"
description = 'Use for "quoted" text: colons, # hashes and Unicode (äö).'

[claude]
model = "inherit"
disallowedTools = ["Agent", "NotebookEdit"]
skills = ["example-skill"]

[antigravity]
model = "inherit"
tools = ["read_file", "run_command"]
commandExecutionPolicy = "auto"
+++

You are the example agent.

# Rules
- Keep the body as it is.

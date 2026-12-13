# Software Factory

An agent-driven software factory, used from VS Code and Claude Code. It takes
a feature from a natural-language request through requirements, security
review, implementation, independent testing, validation, and a pull request,
and brings the owner in only for the decisions that are theirs.

**Status:** foundation only. The docs, agent roles, and workflow are drafted.
The VS Code extension and the orchestration engine are not built yet, because
the design items they depend on are still open
(see [`docs/open-decisions.md`](docs/open-decisions.md)).

Start with [`CLAUDE.md`](CLAUDE.md) and the
[spec](docs/spec/software-factory-spec-v0.1.md).

## Onboard a repository

Install the factory's plugin once, then run it inside any repository:

```
/plugin marketplace add technophile77/software-factory@v0.7.0
/plugin install software-factory@software-factory
/software-factory:onboard-repo
```

Add the marketplace at a release tag, never at `main`, so you run the
release you chose. To move to a newer release, remove the marketplace and
add it again at the new tag. Each release tag is `v` plus the `version` in
`plugins/software-factory/.claude-plugin/plugin.json`.

See [`plugins/software-factory/skills/onboard-repo/SKILL.md`](plugins/software-factory/skills/onboard-repo/SKILL.md).

## Answer the analyst's spec questions

Answer the requirements analyst in a terminal on the PC where the factory
engine runs (F-018, ADR 0029), inside an onboarded repo or config repo:

```
factory-engine interview [<feature id>] [--project <path>]
```

Request a new feature, or pick a feature with questions waiting, then
answer, ask for more information, or defer each question, and approve or
reject the analyst's assumptions. On any question you can also ask the
advisor, a separate agent on a stronger model, and you approve or decline
the analyst's own proposals to ask it (F-006); its advice is shown beside
the question, labelled as the advisor's. The command prints each item word
for word, with no model in between, and never answers for you. While the
factory works it shows what it is doing. It needs a running factory engine;
without it the command says so and stops. How often you sign in to GitHub
to answer is the project's `settings.interview_sign_in` (F-018 FR-15).

## The Windows app

On Windows, the Factory app does everything the console does in one window,
for every project the engine serves, with a tray icon that tells you when
something needs your answer (F-030, ADR 0042). See
[clients/windows/README.md](clients/windows/README.md).

## Answer factory decisions in the console

```
factory-engine inbox [<item id>] [--project <path>]
```

Lists the project's open inbox items and answers them in this terminal
(F-021, ADR 0033). Every item is still a GitHub issue; whichever you answer
first counts, and the other path then shows it as answered. Items with
private detail (a Security item's subject, the engine log lines behind a
failure) show it only here; their issue says the detail is on the PC. Risky
answers ask you to type a code, as `/confirm` does on GitHub. When nothing
is waiting, it stays open and shows what each feature is doing, and lists a
new item as soon as one opens; Ctrl+C ends it. When an
interview has nothing to ask and the feature waits on your decision,
`factory-engine interview` offers the items too, and its status line says
"Waiting for your decision on …" rather than idle.

Both commands open a windowed console (F-024, ADR 0035): a title line with
the project, the engine connection and what is waiting; tabs for Status,
Inbox, Agents, Log and, when you want it, Transcript; a small pane that
always lists the running features (with their stage) and agents, on the right
of a wide terminal or under the window of a narrow one; and an answer bar at
the bottom. Tab or the number keys switch windows, Up and Down scroll (and pick
an agent in Agents), `v` shows or hides the Transcript, and `q` quits. The
Transcript shows what the selected agent says and which tools it calls, live;
tool output is never shown. `-v` opens with the Transcript switched on, and
`--plain` keeps the line-by-line console. The layout follows the terminal's
size, and the old Windows console gets plain ASCII borders.

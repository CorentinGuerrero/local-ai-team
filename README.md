# Local AI Team

**A team of AI coding agents that runs on your machine and remembers your project.**

[Français](README.fr.md) · [Website](https://corentinguerrero.github.io/local-ai-team/) (French) · [Documentation](docs/README.md) (French) · [MIT license](LICENSE)

You describe a change. An agent writes it, your tests run, and you read the diff. For a sensitive change, a whole team steps in: one agent plans, another writes, a different one reviews. What the team learns about your code is kept for the next mission.

It works with the engines you already use: **Claude Code, Codex, GitHub Copilot** or local models with **Ollama**.

![Home page: what changed since the last visit and what needs a decision](docs/images/home.png)

> The interface and the detailed documentation are in French for now. Issues and pull requests are welcome in English or French.

## Why use it

- **A real workflow, not one long chat.** Plan, development, tests, review and corrections are separate steps. A mission resumes at its current step after a restart.
- **Memory you control.** Agents propose lessons about your project and you accept or reject them. Relevant ones are sent with each mission. The review then says which ones the change applied, or missed.
- **One memory for every engine.** Claude Code and Codex sessions you start yourself can read the same memory through MCP.
- **The right size for the job.** One agent develops by default. Choose the whole team when a plan and a review are worth their cost.
- **Checks that cost no tokens.** Before anything is published, added lines are searched for passwords and keys. Added packages must exist and have no known serious vulnerability. A check that cannot finish never counts as a success.
- **You keep the last word.** By default, nothing is published without your approval. On GitHub you can allow draft pull requests, or merging once your checks pass.
- **Local first.** The service, its database and the memory stay on your machine. Prompts and code excerpts go to the engine you choose, and the names of added packages to the public registries and [OSV.dev](https://osv.dev), which you can turn off. With Ollama, the model runs locally too.

| A mission, from request to diff | The project memory |
| --- | --- |
| ![Mission page with its steps, tests, review and diff](docs/images/mission.png) | ![Memory page with lessons to approve and accepted lessons](docs/images/memory.png) |

The screenshots use fictional data.

## Install

You need [Node.js](https://nodejs.org) 22.13 or later, Git, and at least one engine installed and signed in. Docker or Podman is recommended to run tests without network access. [GitHub CLI](https://cli.github.com) is needed for issues and pull requests.

```sh
git clone https://github.com/CorentinGuerrero/local-ai-team.git
cd local-ai-team
npm ci
npm run doctor   # checks the tools on this machine
npm start
```

Open <http://127.0.0.1:4317>. If the port is taken, run `PORT=4400 npm start` and open that port instead.

The `doctor` command lists every supported engine. You only need one of them.

## Your first mission

Try it on a small practice repository before using your own:

1. Run `npm run exercise`. It creates a temporary repository with one failing test and prints its path.
2. In the app, close the welcome window with **Passer** (skip). Click **Créer mon projet** (create my project), keep **Dossier Git existant** (existing Git folder) and paste the path.
3. Click **Préparer le projet** (prepare the project) and choose your engine. The test command is already detected. Pick **Sur cette machine** (on this machine) if you have no Docker or Podman. A short message is sent to the engine to check it.
4. In **Que veux-tu faire ?** (what do you want to do?), write: `Afficher « Jour de repos » quand le planning est vide`. It asks for a "rest day" label when the schedule is empty.
5. When the mission is ready, read the diff and click **Intégrer dans le dépôt** (add to the repository).

To see the whole team at work, pick **Avec l’équipe : plan et revue** (with the team: plan and review) next to the field. It makes more calls to your engine: plan, development, review and possible corrections. All calls count toward your subscription or API usage. You can set a daily limit per project.

## Good to know

- **Early project.** It is developed in the open and changes often. Read the [changelog](CHANGELOG.md) (French) and back up your data before updating.
- **One user per installation.** There are no separate accounts or roles.
- **Isolation depends on the settings.** Tests run in a container without network access, or directly on your machine if you choose so. Read the [security notes](SECURITY.md) before opening the service to a network.
- **Development and memory come first.** The Communication and Assistant modules (posts, videos, mail and calendar) are still available but are not the current focus.

## Documentation

The guides are in French: [install and deploy](docs/installation.md), [use](docs/utilisation.md), [workflow and autonomy](docs/workflow.md), [memory](docs/memoire.md), [architecture](docs/architecture.md), [other modules](docs/modules.md).

## Contributing

Run `npm run dev` to work on the project with live reload and separate data. See the [contribution guide](CONTRIBUTING.md), and report vulnerabilities [privately](SECURITY.md).

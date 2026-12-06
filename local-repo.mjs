// Repositories created by Local AI Team, and delivery into a repository without GitHub.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { githubOrigin, localGit, revisionPattern } from './git.mjs';
import { command } from './process.mjs';

export const repoNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/** Folder where new repositories go when the person does not choose one. */
export const projectsDir = (env = process.env) => env.LOCAL_AI_TEAM_PROJECTS_DIR || join(homedir(), 'LocalAITeam');

/** A repository name GitHub accepts, from a project name: "Mon Projet !" becomes "mon-projet". */
export function repoSlug(name) {
  return String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100);
}

const test = (name, body) => ({ name, body });

/**
 * Starter stacks: the files of the first commit and the test command set on the repository, run on this
 * machine. Each one comes with a first passing test, so the first mission has a test suite to extend.
 */
export const starterStacks = {
  none: { label: 'Aucune · un README et un .gitignore', ignore: [], command: '', files: () => ({}) },
  node: { label: 'Node.js · package.json et node --test', ignore: ['node_modules/', 'coverage/'], command: 'npm test',
    files: slug => ({
      'package.json': JSON.stringify({ name: slug, version: '0.1.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
      'test/projet.test.mjs': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n\ntest('le projet démarre', () => {\n  assert.ok(true);\n});\n",
    }) },
  python: { label: 'Python · pyproject.toml et unittest', ignore: ['__pycache__/', '*.pyc', '.venv/', 'dist/'], command: 'python3 -m unittest discover -s tests',
    files: slug => {
      const module = slug.replace(/[^a-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'projet';
      return {
        'pyproject.toml': '[project]\nname = "' + slug + '"\nversion = "0.1.0"\nrequires-python = ">=3.10"\n',
        [module + '/__init__.py']: '',
        'tests/__init__.py': '',
        'tests/test_projet.py': 'import unittest\n\nimport ' + module + '\n\n\nclass ProjetTest(unittest.TestCase):\n    def test_demarre(self):\n        self.assertIsNotNone(' + module + ')\n\n\nif __name__ == "__main__":\n    unittest.main()\n',
      };
    } },
  go: { label: 'Go · go.mod et go test', ignore: ['/bin/'], command: 'go test ./...',
    files: slug => ({
      'go.mod': 'module ' + slug + '\n\ngo 1.22\n',
      'main.go': 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println(message())\n}\n\nfunc message() string {\n\treturn "Le projet démarre."\n}\n',
      'main_test.go': 'package main\n\nimport "testing"\n\nfunc TestMessage(t *testing.T) {\n\tif message() == "" {\n\t\tt.Fatal("message vide")\n\t}\n}\n',
    }) },
  rust: { label: 'Rust · Cargo et cargo test', ignore: ['target/'], command: 'cargo test',
    files: slug => ({
      'Cargo.toml': '[package]\nname = "' + (slug.replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z]+/, '') || 'projet') + '"\nversion = "0.1.0"\nedition = "2021"\n',
      'src/lib.rs': 'pub fn message() -> &\'static str {\n    "Le projet démarre."\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn message_non_vide() {\n        assert!(!super::message().is_empty());\n    }\n}\n',
    }) },
  java: { label: 'Java · Maven et JUnit 5', ignore: ['target/'], command: 'mvn -q test',
    files: slug => {
      const pkg = slug.replace(/[^a-z0-9]/g, '').replace(/^(\d)/, 'p$1') || 'projet';
      return {
        'pom.xml': ['<?xml version="1.0" encoding="UTF-8"?>',
          '<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
          '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
          '  <modelVersion>4.0.0</modelVersion>', '  <groupId>' + pkg + '</groupId>', '  <artifactId>' + slug + '</artifactId>', '  <version>0.1.0</version>',
          '  <properties>', '    <maven.compiler.release>17</maven.compiler.release>', '    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>', '  </properties>',
          '  <dependencies>', '    <dependency>', '      <groupId>org.junit.jupiter</groupId>', '      <artifactId>junit-jupiter</artifactId>',
          '      <version>5.11.4</version>', '      <scope>test</scope>', '    </dependency>', '  </dependencies>',
          '  <build>', '    <plugins>', '      <plugin>', '        <groupId>org.apache.maven.plugins</groupId>', '        <artifactId>maven-surefire-plugin</artifactId>',
          '        <version>3.5.2</version>', '      </plugin>', '    </plugins>', '  </build>', '</project>', ''].join('\n'),
        ['src/main/java/' + pkg + '/App.java']: 'package ' + pkg + ';\n\npublic class App {\n    public static String message() {\n        return "Le projet démarre.";\n    }\n\n    public static void main(String[] args) {\n        System.out.println(message());\n    }\n}\n',
        ['src/test/java/' + pkg + '/AppTest.java']: 'package ' + pkg + ';\n\nimport static org.junit.jupiter.api.Assertions.assertFalse;\n\nimport org.junit.jupiter.api.Test;\n\nclass AppTest {\n    @Test\n    void messageNonVide() {\n        assertFalse(App.message().isEmpty());\n    }\n}\n',
      };
    } },
  web: { label: 'Site statique · HTML, CSS et JavaScript, sans test', ignore: [], command: '',
    files: () => ({
      'index.html': '<!doctype html>\n<html lang="fr">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Projet</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <main id="app"></main>\n  <script src="script.js" type="module"></script>\n</body>\n</html>\n',
      'style.css': 'body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n',
      'script.js': "document.querySelector('#app').textContent = 'Le projet démarre.';\n",
    }) },
};

/** The test configuration of a new repository, as saved by « Tests et CI ». */
export const stackTests = stack => starterStacks[stack]?.command ? { mode: 'local', image: '', command: starterStacks[stack].command, checks: [] } : undefined;

// The first commit: missions always start from a commit, so a repository is never left empty.
function starterFiles(name, description, stack) {
  const { ignore, files } = starterStacks[stack];
  return {
    'README.md': '# ' + name + '\n' + (description ? '\n' + description.trim() + '\n' : ''),
    '.gitignore': ['.DS_Store', '.env', '.env.*', '*.log', ...ignore].join('\n') + '\n',
    ...files(repoSlug(name) || 'projet'),
  };
}

// The person's Git identity signs the first commit; Local AI Team's own when Git has none.
async function identity() {
  const read = key => command('git', ['config', '--get', key]).then(text => text.trim(), () => '');
  const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
  return name && email ? { name, email } : { name: 'Local AI Team', email: 'local-ai-team@users.noreply.github.com' };
}

/**
 * Creates `parent/name` with a first commit on main, and optionally a private GitHub repository it is pushed to.
 * The folder must not exist; it is removed again if anything fails, so a failure leaves nothing behind.
 * Returns the path and, with GitHub, the `owner/name` origin.
 */
export async function createRepository({ parent, name, description = '', stack = 'none', github = false }) {
  if (!repoNamePattern.test(name)) throw new Error('Nom de dépôt invalide : lettres, chiffres, point, tiret ou tiret bas, sans espace.');
  if (!Object.hasOwn(starterStacks, stack)) throw new Error('Stack de départ inconnue.');
  const path = join(parent, name);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Le dossier ' + path + ' existe déjà. Choisis un autre nom ou un autre emplacement.');
    throw new Error('Impossible de créer le dossier ' + path + ' : ' + error.message);
  }
  try {
    await localGit(path, ['init', '--quiet', '--initial-branch=main']);
    for (const [file, content] of Object.entries(starterFiles(name, description, stack))) {
      await mkdir(join(path, file, '..'), { recursive: true });
      await writeFile(join(path, file), content);
    }
    const { name: author, email } = await identity();
    await localGit(path, ['add', '--all']);
    await localGit(path, ['-c', 'user.name=' + author, '-c', 'user.email=' + email, 'commit', '--quiet', '-m', 'Création du projet']);
    if (!github) return { path, origin: '' };
    await command('gh', ['repo', 'create', name, '--private', '--source', path, '--remote', 'origin', '--push'], { cwd: path, timeout: 120_000 })
      .catch(error => { throw new Error('La création du dépôt GitHub a échoué : ' + error.message + ' Vérifie gh auth status.'); });
    const origin = githubOrigin(await localGit(path, ['config', '--get', 'remote.origin.url']).then(text => text.trim(), () => ''));
    if (!origin) throw new Error('Le dépôt GitHub a été créé, mais son adresse est illisible.');
    return { path, origin };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Delivers a validated proposal into a repository without GitHub: its branch moves forward to the reviewed
 * commit, like a merged pull request. Only a fast-forward is allowed, so nothing written since is lost; a
 * repository that moved on, or local edits in the way, stop the delivery with an explanation.
 * Returns the outcome recorded on the mission. Running it again after success changes nothing.
 */
export async function deliverLocally(repoPath, patch) {
  if (!revisionPattern.test(patch.sha) || !revisionPattern.test(patch.base) || !patch.branch) throw new Error('Proposition locale invalide.');
  const head = await localGit(repoPath, ['symbolic-ref', '--quiet', 'HEAD']).then(text => text.trim(), () => '');
  if (head !== 'refs/heads/' + patch.branch) throw new Error('Place le dépôt ' + repoPath + ' sur sa branche ' + patch.branch + ' pour intégrer la proposition.');
  const current = (await localGit(repoPath, ['rev-parse', 'HEAD'])).trim();
  const outcome = { state: 'merged', sha: patch.sha, head: patch.sha, local: true };
  if (current === patch.sha) return outcome;
  if (current !== patch.base) throw new Error('La branche ' + patch.branch + ' a avancé depuis la proposition. Relance la mission pour repartir du dernier commit.');
  await localGit(repoPath, ['fetch', '--no-tags', '--quiet', patch.path, patch.sha]);
  await localGit(repoPath, ['merge', '--ff-only', '--quiet', patch.sha]).catch(error => {
    throw new Error('Git a refusé l’intégration, sans doute à cause de modifications locales non enregistrées : ' + error.message);
  });
  return outcome;
}

/**
 * Links a local repository to GitHub afterwards: a new private repository created with gh, or an existing
 * empty one given by its URL. The current branch is pushed and becomes the GitHub default branch.
 * On failure the remote is removed again, so the repository stays local as before.
 */
export async function linkGithub(path, { name, url = '' }) {
  if (await localGit(path, ['config', '--get', 'remote.origin.url']).then(() => true, () => false)) {
    throw new Error('Ce dépôt a déjà un remote origin.');
  }
  const branch = (await localGit(path, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim();
  if (!branch) throw new Error('Place le dépôt sur une branche avant de le relier à GitHub.');
  if (!url) {
    if (!repoNamePattern.test(name)) throw new Error('Nom de dépôt invalide : lettres, chiffres, point, tiret ou tiret bas, sans espace.');
    await command('gh', ['repo', 'create', name, '--private', '--source', path, '--remote', 'origin', '--push'], { cwd: path, timeout: 120_000 })
      .catch(async error => {
        await localGit(path, ['remote', 'remove', 'origin']).catch(() => {});
        throw new Error('La création du dépôt GitHub a échoué : ' + error.message + ' Vérifie gh auth status.');
      });
  } else {
    const origin = githubOrigin(url);
    if (!origin) throw new Error('Indique une URL de dépôt github.com valide.');
    await localGit(path, ['remote', 'add', 'origin', 'https://github.com/' + origin + '.git']);
    await localGit(path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
      'push', '--quiet', '--set-upstream', 'origin', branch], { timeout: 120_000 }).catch(async error => {
      await localGit(path, ['remote', 'remove', 'origin']).catch(() => {});
      throw new Error('L’envoi vers ' + origin + ' a échoué. Le dépôt GitHub doit exister et être vide : ' + error.message);
    });
  }
  const origin = githubOrigin(await localGit(path, ['config', '--get', 'remote.origin.url']).then(text => text.trim(), () => ''));
  if (!origin) throw new Error('Le dépôt a été relié à GitHub, mais son adresse est illisible.');
  return origin;
}

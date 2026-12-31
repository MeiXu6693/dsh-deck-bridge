"""Prepare one bundle from newer published components. CI owns tests and tags."""
import json
import os
from pathlib import Path
import re
import subprocess


def tags(name):
    return json.loads(subprocess.check_output(
        ['npm', 'view', name, 'dist-tags', '--json', '--prefer-online']))


def version(value):
    # Only stable and numbered Deck dev releases are eligible.
    match = re.fullmatch(r'(\d+)\.(\d+)\.(\d+)(?:-dev\.(\d+))?', value)
    if not match:
        raise ValueError(f'Unexpected Deck version {value!r}')
    return (*map(int, match.groups()[:3]), match[4] is None, int(match[4] or 0))


def prepare(channel):
    package = json.loads(Path('package.json').read_text())
    lock = json.loads(Path('package-lock.json').read_text())['packages']
    changes = {}
    for name in package['bundleDependencies']:
        published = tags(name)
        latest = published.get('latest')
        # npm reserves latest=0.0.0-stage until a new package publishes its first stable build.
        if name == 'dsh-deck-workflow' and latest in (None, '0.0.0-stage') and channel == 'dev':
            latest = '0.0.0'
        if not version(latest)[3]:
            raise ValueError(f'{name}@latest is a prerelease')
        candidate = latest
        if channel == 'dev' and 'dev' in published:
            candidate = max(latest, published['dev'], key=version)
        current = lock['node_modules/' + name]['version']
        if channel == "latest" and not version(current)[3]:
            raise RuntimeError(f"Refusing to publish prerelease {name} on latest")
        if version(candidate) > version(current):
            changes[name] = candidate
    if not changes:
        print('Components are current.')
        return

    current = package['version']
    current_stable = version(current)[3]
    if channel == "latest" and not current_stable:
        raise RuntimeError("Promote Bridge to a stable version first")
    published = tags(package['name'])
    if current != published.get(channel, published['latest']):
        # With a single main branch, a stable main can start the next dev line.
        if not (channel == 'dev' and current_stable and current == published['latest']):
            raise RuntimeError('Finish the pending Bridge release first')
    # Do not auto-publish unrelated work in progress on main.
    subprocess.run(['git', 'diff', '--exit-code', '--quiet', 'v' + current, 'HEAD',
                    '--', '.', ':(exclude).github', ':(exclude)tools',
                    ':(exclude)*.md'], check=True)
    major, minor, patch, stable, dev = max(version(current), version(published['latest']))
    target = f'{major}.{minor}.{patch + int(stable)}'
    if channel == 'dev':
        target += f'-dev.{dev + 1}'
    package['version'] = target
    package['dependencies'].update(changes)
    Path('package.json').write_text(json.dumps(package, indent=2, ensure_ascii=False) + '\n')
    subprocess.run(['npm', 'install', '--package-lock-only', '--ignore-scripts',
                    '--no-audit', '--no-fund'], check=True)
    notes = '、'.join(f'{name} {v}' for name, v in changes.items())
    log = Path('CHANGELOG.md')
    title, body = log.read_text().split('\n', 1)
    log.write_text(f'{title}\n\n## {target}\n\n- 更新 {notes}。\n{body}')
    print(f'v{target} — {notes}')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        print(f'tag=v{target}', file=output)


if __name__ == '__main__':
    prepare(os.environ['CHANNEL'])

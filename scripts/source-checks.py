"""Trusted source-only checks. Node --check parses files; it does not import/evaluate them."""
from pathlib import Path
from html.parser import HTMLParser
import hashlib, json, os, re, subprocess

target = Path(__file__).resolve().parents[1]
run = target / 'artifacts/review'
run.mkdir(parents=True, exist_ok=True)
env = {k: v for k, v in os.environ.items() if k.upper() in {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'}}
files = sorted(p for folder in ['src', 'test', 'scripts'] for p in (target / folder).rglob('*') if p.is_file() and not p.is_symlink())
errors = []
js = [p for p in files if p.suffix in {'.js', '.mjs'}]
for p in js:
    result = subprocess.run(['node', '--check', str(p)], cwd=target, env=env, capture_output=True, text=True, timeout=10)
    if result.returncode: errors.append({'file': p.relative_to(target).as_posix(), 'kind': 'syntax', 'detail': result.stderr[:2000]})
class IDs(HTMLParser):
    def __init__(self): super().__init__(); self.ids = set(); self.duplicates = []
    def handle_starttag(self, tag, attrs):
        value = dict(attrs).get('id')
        if value:
            if value in self.ids: self.duplicates.append(value)
            self.ids.add(value)

imports = 0
for p in files:
    if p.suffix not in {'.js', '.mjs'}: continue
    s = p.read_text(encoding='utf-8-sig')
    for match in re.finditer(r'''(?:require\(\s*['"]([^'"]+)['"]\s*\)|from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"])''', s):
        name = next(v for v in match.groups() if v is not None)
        if not name.startswith('.'): continue
        imports += 1
        dest = p.parent / name
        if not any(q.exists() for q in [dest, Path(str(dest) + '.js'), dest / 'index.js']): errors.append({'file': p.relative_to(target).as_posix(), 'kind': 'missing literal import', 'detail': name})
html = [p for p in files if p.suffix == '.html']
for p in html:
    parser = IDs(); parser.feed(p.read_text(encoding='utf-8-sig'))
    if parser.duplicates: errors.append({'file': p.relative_to(target).as_posix(), 'kind': 'duplicate DOM id', 'detail': parser.duplicates})
    renderer = p.with_suffix('.js')
    if renderer.exists():
        for id in re.findall(r'''\$\(['"]([A-Za-z][\w-]*)['"]\)''', renderer.read_text(encoding='utf-8-sig')):
            if id not in parser.ids: errors.append({'file': renderer.relative_to(target).as_posix(), 'kind': 'missing literal DOM id', 'detail': id})
json.loads((target / 'package.json').read_text())
powershell = [p for p in files if p.suffix == '.ps1']
for p in powershell:
    quoted = str(p).replace("'", "''")
    command = "$tokens=$null; $errors=$null; [System.Management.Automation.Language.Parser]::ParseFile('" + quoted + "', [ref]$tokens, [ref]$errors) | Out-Null; if ($errors.Count) { $errors | ForEach-Object { $_.Message }; exit 1 }"
    result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command], env=env, capture_output=True, text=True, timeout=15)
    if result.returncode: errors.append({'file': p.relative_to(target).as_posix(), 'kind': 'PowerShell syntax', 'detail': (result.stdout + result.stderr)[:2000]})
manifest = {p.relative_to(target).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
for name in ['package.json', 'package-lock.json']:
    manifest[name] = hashlib.sha256((target / name).read_bytes()).hexdigest()
(run / 'source-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
report = {'method': 'trusted source-only parsing; no app/test/module execution', 'javascript_files_parsed': len(js), 'literal_relative_imports_checked': imports, 'html_files_checked': len(html), 'powershell_files_parsed': len(powershell), 'errors': errors, 'runtime_tests_run': False, 'source_manifest_sha256': hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()}
(run / 'static-checks.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report))
raise SystemExit(bool(errors))

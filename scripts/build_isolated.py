"""Reproducible, isolated Antigravity app.asar localizer builder."""
import sys
sys.dont_write_bytecode = True
import argparse, copy, hashlib, json, os, re, shutil, struct, subprocess
from pathlib import Path

CAPSULE_GUARD_JS = (
    "        try {\n"
    "            var rn = element.getRootNode && element.getRootNode();\n"
    "            var sh = rn && rn.host;\n"
    "            var hid = (sh && sh.id) || (element.id || '');\n"
    "            if (hid === 'ag-usage-monitor-capsule' || hid === 'ag-usage-monitor-portal' || "
    "hid === 'ag-codex-quota-capsule' || hid === 'ag-codex-quota-portal') return true;\n"
    "            if (element.closest && element.closest('#ag-usage-monitor-capsule,#ag-usage-monitor-portal,#ag-codex-quota-capsule,#ag-codex-quota-portal')) return true;\n"
    "        } catch (_) {}\n"
)


def sha(data):
    return hashlib.sha256(data).hexdigest().upper()


def dump(path, obj):
    Path(path).write_text(json.dumps(obj, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def entries(node, prefix=''):
    for name, value in node.get('files', {}).items():
        rel = prefix + name
        if 'files' in value:
            yield from entries(value, rel + '/')
        else:
            yield rel, value


def find_node_exe():
    found = shutil.which('node')
    if found:
        return Path(found)
    candidates = []
    for env_key, sub in (
        ('ProgramFiles', 'nodejs/node.exe'),
        ('ProgramFiles(x86)', 'nodejs/node.exe'),
        ('LOCALAPPDATA', 'Programs/nodejs/node.exe'),
    ):
        base = os.environ.get(env_key)
        if base:
            candidates.append(Path(base) / sub)
    candidates.extend([Path('/usr/local/bin/node'), Path('/opt/homebrew/bin/node'), Path('/usr/bin/node')])
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def build_engine_source(engine_path):
    src = Path(engine_path).read_text('utf-8')
    anchor = "if (element.hasAttribute && element.hasAttribute('data-ag-localization-skip')) return true;"
    if anchor in src and 'ag-usage-monitor-capsule' not in src:
        src = src.replace(anchor, anchor + '\n' + CAPSULE_GUARD_JS, 1)
    return src


def read_packed_file(asar_bytes, header, base, rel_path):
    node = header
    for part in rel_path.split('/'):
        node = (node.get('files') or {}).get(part)
        if node is None:
            return None
    if node.get('unpacked') or 'link' in node:
        return None
    off = base + int(node['offset'])
    return asar_bytes[off:off + int(node['size'])]


def merge_additions(data, additions_path):
    if not additions_path or not Path(additions_path).is_file():
        return
    extra = json.loads(Path(additions_path).read_text('utf-8'))
    data.setdefault('exact', {})
    for k, v in (extra.get('exact') or {}).items():
        data['exact'].setdefault(k, v)
    data.setdefault('menuMap', {})
    for k, v in (extra.get('menuMap') or {}).items():
        data['menuMap'].setdefault(k, v)
    data.setdefault('staticPatches', {})
    for rel, rows in (extra.get('staticPatches') or {}).items():
        target = data['staticPatches'].setdefault(rel, [])
        for row in rows:
            find_text = row.get('find')
            if find_text and not any(x.get('find') == find_text for x in target):
                target.append({'find': find_text, 'replace': row.get('replace', '')})


def main():
    script_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description='Isolated Antigravity app.asar localizer builder')
    parser.add_argument('--work-dir', default=str(script_dir.parent / '_runtime'), help='Directory containing upstream engine.js/localize.py/zh_data.json')
    parser.add_argument('--additions', default=str(script_dir.parent / 'config' / 'additions.json'), help='Optional incremental dictionary JSON')
    parser.add_argument('--input', required=True, help='Original unmodified app.asar path')
    parser.add_argument('--output', required=True, help='Patched output app.asar path')
    parser.add_argument('--report', default='', help='Optional build_report.json output path')
    args = parser.parse_args()

    work_dir = Path(args.work_dir).resolve()
    input_path = Path(args.input).resolve()
    output_path = Path(args.output).resolve()
    report_path = Path(args.report).resolve() if args.report else (work_dir / 'build_report.json')

    for required in ('localize.py', 'engine.js', 'zh_data.json'):
        if not (work_dir / required).is_file():
            raise FileNotFoundError(f'Missing upstream runtime file: {work_dir / required}')
    if not input_path.is_file():
        raise FileNotFoundError(f'Input app.asar not found: {input_path}')

    sys.path.insert(0, str(work_dir))
    os.chdir(work_dir)
    import localize as loc

    if loc.asar_is_localized(str(input_path)):
        raise RuntimeError(f'Refusing to patch an already localized archive: {input_path}')

    original = input_path.read_bytes()
    orig_sha = sha(original)

    zh_file = work_dir / 'zh_data.json'
    orig_zh_file = work_dir / 'zh_data.orig.json'
    base_source = orig_zh_file if orig_zh_file.is_file() else zh_file
    data = json.loads(base_source.read_text('utf-8'))
    merge_additions(data, args.additions)

    compact = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    zh_file.write_text(compact(data) + '\n', encoding='utf-8', newline='')

    magic, hsize, payload_size, json_size = struct.unpack('<4I', original[:16])
    header = json.loads(original[16:16 + json_size])
    old_header = copy.deepcopy(header)
    orig_base = 8 + hsize

    menu_raw = read_packed_file(original, header, orig_base, 'dist/menu.js')
    menu_labels = sorted(set(re.findall(r"\blabel:\s*'([^']+)'", menu_raw.decode('utf-8', 'replace')))) if menu_raw else []
    unmapped_menu_labels = [x for x in menu_labels if x not in data.get('menuMap', {})]

    pkg_raw = read_packed_file(original, header, orig_base, 'package.json')
    pkg_ver = json.loads(pkg_raw.decode('utf-8')).get('version', 'unknown') if pkg_raw else 'unknown'

    build = work_dir / '_build' / 'patched'
    if build.exists():
        shutil.rmtree(build)
    extracted, missing, links = loc.asar_extract_py(str(input_path), str(build))
    if links:
        raise RuntimeError(f'Unexpected symlinks in app.asar: {links}')

    report = []
    engine_src = build_engine_source(work_dir / 'engine.js')
    try:
        changed = loc.patch_all(str(build), engine_src, data, report, original_sha=orig_sha.lower())
    except TypeError:
        changed = loc.patch_all(str(build), engine_src, data, report)

    unmatched = [label for kind, label, ok in report if not ok]
    failed_non_miss = [(kind, label) for kind, label, ok in report if not ok and kind != '未命中']
    if failed_non_miss:
        raise RuntimeError(f'Critical patch failures: {failed_non_miss}')

    payload = bytearray(original[orig_base:])
    modified = []
    for name in changed:
        p = Path(name)
        rel = p.relative_to(build).as_posix()
        content = p.read_bytes()
        node = header
        for part in rel.split('/'):
            node = node['files'][part]
        if node.get('unpacked'):
            raise RuntimeError(f'Modified file unexpectedly marked unpacked: {rel}')
        node['offset'] = str(len(payload))
        node['size'] = len(content)
        node['integrity'] = loc.asar_file_integrity(str(p))[0]
        payload.extend(content)
        modified.append(rel)

    raw = json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    padded = (len(raw) + 3) & ~3
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(
        struct.pack('<4I', 4, 8 + padded, 4 + padded, len(raw)) + raw + b'\0' * (padded - len(raw)) + payload
    )

    actual = output_path.read_bytes()
    newbase = 16 + padded
    if set(dict(entries(header))) != set(dict(entries(old_header))):
        raise RuntimeError('Archive file tree mismatch after patching')
    oldentries = dict(entries(old_header))
    verified = 0
    checks = []
    verify = work_dir / '_build' / 'verify'
    if verify.exists():
        shutil.rmtree(verify)
    verify.mkdir(parents=True, exist_ok=True)
    node_exe = find_node_exe()

    for rel, node in entries(header):
        if node.get('unpacked') or 'link' in node:
            if node != oldentries[rel]:
                raise RuntimeError(f'Unpacked entry changed: {rel}')
            continue
        blob = actual[newbase + int(node['offset']):newbase + int(node['offset']) + node['size']]
        if rel in modified:
            if blob != (build / rel).read_bytes():
                raise RuntimeError(f'Patched blob mismatch: {rel}')
            if hashlib.sha256(blob).hexdigest() != node['integrity']['hash']:
                raise RuntimeError(f'Integrity hash mismatch: {rel}')
            if rel.endswith('.js') and node_exe:
                dest = verify / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(blob)
                result = subprocess.run([str(node_exe), '--check', str(dest)], capture_output=True, text=True)
                checks.append({'file': rel, 'exit_code': result.returncode, 'stderr': result.stderr})
                if result.returncode != 0:
                    raise RuntimeError(f'node --check failed on {rel}: {result.stderr}')
        else:
            old = oldentries[rel]
            if node != old or blob != original[orig_base + int(old['offset']):orig_base + int(old['offset']) + old['size']]:
                raise RuntimeError(f'Unmodified entry changed: {rel}')
        verified += 1

    if not loc.asar_is_localized(str(output_path)):
        raise RuntimeError('Output app.asar missing AGY_ZH_ENGINE_START marker')
    orig_unpacked = loc.get_unpacked_set(str(input_path))
    if loc.get_unpacked_set(str(output_path)) != orig_unpacked:
        raise RuntimeError('Unpacked file set changed unexpectedly')

    try:
        problems = loc.asar_verify_archive(str(output_path), str(build), expect_unpacked=orig_unpacked)
    except TypeError:
        problems = loc.asar_verify_archive(str(output_path), str(build))
    if not all(any(msg.startswith(rel + '：') for rel in missing) for msg in problems):
        raise RuntimeError(f'asar_verify_archive failed: {problems}')

    patched_sha = sha(actual)
    dump(report_path, {
        'exit_code': 0,
        'app_version': pkg_ver,
        'original_size': len(original),
        'original_sha256': orig_sha,
        'size': len(actual),
        'sha256': patched_sha,
        'marker': True,
        'packed_files_verified': verified,
        'unpacked_references_preserved': len(missing),
        'missing_unpacked': missing,
        'menu_labels': menu_labels,
        'unmapped_menu_labels': unmapped_menu_labels,
        'modified_files': modified,
        'node_checks': checks,
        'patch_report': report,
        'unmatched_anchors': unmatched,
        'original_unchanged': sha(input_path.read_bytes()) == orig_sha,
    })
    print(json.dumps({
        'exit_code': 0,
        'app_version': pkg_ver,
        'original_sha256': orig_sha,
        'size': len(actual),
        'sha256': patched_sha,
        'JS_checked': len(checks),
        'unmapped_menu_labels': unmapped_menu_labels,
        'unmatched_anchors': unmatched,
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()

"""Fetch pinned inputs from Maven Central and Google Maven."""
import hashlib
import subprocess
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZipFile

root = Path('dist/android/lib')
root.mkdir(parents=True, exist_ok=True)
cache = Path.home()/'.gradle/caches/modules-2/files-2.1'
paths = [
    ('computer.iroh','iroh-android','1.1.0','aar'),
    ('computer.iroh','iroh','1.1.0','jar'),
    ('net.java.dev.jna','jna','5.15.0','aar'),
    ('org.jetbrains.kotlin','kotlin-stdlib','2.2.21','jar'),
    ('org.jetbrains.kotlinx','kotlinx-coroutines-core-jvm','1.9.0','jar'),
    ('org.jetbrains','annotations','13.0','jar'),
    *[('org.jetbrains.kotlin',n,'2.3.10','jar') for n in
      ('kotlin-compiler-embeddable','kotlin-stdlib','kotlin-script-runtime','kotlin-daemon-embeddable')],
    ('org.jetbrains.kotlin','kotlin-reflect','1.6.10','jar'),
    ('org.jetbrains.kotlinx','kotlinx-coroutines-core-jvm','1.8.0','jar')
]
pins = {name:digest for digest,name in (line.split() for line in Path('android/dependencies.sha256').read_text().splitlines())}

def verified(path, expected):
    if not path.is_file():
        return False
    with path.open('rb') as f:
        digest = hashlib.sha256()
        for chunk in iter(lambda: f.read(1048576), b''):
            digest.update(chunk)
    if digest.hexdigest() == expected:
        return True
    print(f'Ignoring mismatched {path.name} ({path.stat().st_size} bytes, {digest.hexdigest()})', flush=True)
    return False


def fetch(target, urls, cached=()):
    """Never install partial downloads or trust a cache without checking the pin."""
    expected = pins[target.name]
    if verified(target, expected):
        return
    with NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        part = Path(tmp.name)
    try:
        for candidate in cached:
            if verified(candidate, expected):
                shutil.copyfile(candidate, part)
                if verified(part, expected):
                    part.replace(target)
                    return
        for url in urls:
            print('Downloading', url, flush=True)
            result = subprocess.run(['curl', '--fail', '--retry', '2', '--max-time', '120',
                                     '-sSL', '--proto', '=https', url, '-o', str(part)])
            if result.returncode == 0 and verified(part, expected):
                part.replace(target)
                return
        raise ValueError('No verified download for ' + target.name)
    finally:
        part.unlink(missing_ok=True)


for idx,(group,name,ver,ext) in enumerate(paths):
    artifact=f'{name}-{ver}.{ext}'
    folder=root/('runtime' if idx<6 else 'compiler')
    folder.mkdir(exist_ok=True)
    target=folder/artifact
    key = f"{group.replace('.', '/')}/{name}/{ver}/{artifact}"
    fetch(target, [
        'https://repo.maven.apache.org/maven2/' + key,
        'https://maven-central.storage-download.googleapis.com/maven2/' + key,
        'https://repo1.maven.org/maven2/' + key,
    ], (cache/group/name/ver).glob('*/'+artifact))
    if ext=='aar':
        with ZipFile(target) as bundle:
            (folder/(name+'.jar')).write_bytes(bundle.read('classes.jar'))
            for item in bundle.namelist():
                if item.startswith('jni/') and item.endswith('.so') and item.split('/')[1] in ('arm64-v8a','armeabi-v7a','x86_64','x86'):
                    dest=root/('lib/'+item[4:])
                    dest.parent.mkdir(parents=True,exist_ok=True)
                    dest.write_bytes(bundle.read(item))
shutil.copyfile(root/'runtime/annotations-13.0.jar', root/'compiler/annotations-13.0.jar')

# Use a D8 version that understands the Kotlin metadata in the native client.
fetch(root/'r8.jar', ['https://dl.google.com/dl/android/maven2/com/android/tools/r8/9.6.3/r8-9.6.3.jar'])

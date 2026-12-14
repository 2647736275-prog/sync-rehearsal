"""Run inside a clean Windows venv with requirements and PyInstaller installed."""
from importlib import metadata
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

root = Path(__file__).resolve().parent
target = root / "dist" / "SyncRehearsal"
subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir",
                "--name", target.name, "--add-data", "docs;docs",
                "--collect-all", "pypdfium2_raw", "--collect-submodules", "mido.midifiles",
                "--exclude-module", "pytest", "--exclude-module", "playwright",
                "main.py"], cwd=root, check=True)
for name in ("README.md","LICENSE","THIRD_PARTY.md"):
    shutil.copy(root/name, target/name)
licenses = target/"licenses"
licenses.mkdir(exist_ok=True)
shutil.copy(Path(sys.base_prefix)/"LICENSE.txt", licenses/"Python.txt")
for package in metadata.distributions():
    name = package.metadata['Name']
    if name in {"pip","pytest","playwright"}:
        continue
    for f in package.files or []:
        if ".dist-info" in f.parts[0] and any(tag in str(f).lower() for tag in ("license","copying","notice")):
            out = licenses/name/Path(*f.parts[1:])
            out.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy(package.locate_file(f),out)
with zipfile.ZipFile(target.parent/"SyncRehearsal-Windows-x64.zip","w",zipfile.ZIP_DEFLATED) as z:
    for f in target.rglob("*"):
        if f.is_file():
            z.write(f,f.relative_to(target.parent))

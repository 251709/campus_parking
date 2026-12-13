import os
import subprocess
import sys
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_campus_parking_data_dir_overrides_default(tmp_path):
    env = os.environ.copy()
    env["CAMPUS_PARKING_DATA_DIR"] = str(tmp_path)
    env["PYTHONPATH"] = os.pathsep.join(
        filter(None, [str(BACKEND_DIR), env.get("PYTHONPATH", "")])
    )
    result = subprocess.run(
        [sys.executable, "-c", "import routes; print(routes.DATA_DIR)"],
        cwd=BACKEND_DIR,
        env=env,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )

    assert Path(result.stdout.strip()) == tmp_path

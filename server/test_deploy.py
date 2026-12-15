"""deploy.sh against a made-up server: ssh, sv, curl, tailscale and sv-guard are stand-ins that run here.

    python3 -m unittest server/test_deploy.py

It installs a fresh service and is run again on top of it, reading back what it wrote on the
"phone". It runs from a made-up repo: the server's own tests and the page's, which deploy.sh runs
first, are stand-ins there that pass, or fail when a test says so.
"""
import os
import shutil
import stat
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PYTHON3 = shutil.which("python3")

FAKES = {
    # ssh HOST SCRIPT: the script runs here, in the made-up home, as it would on the phone.
    "ssh": '#!/bin/sh\nshift\nexec sh -c "$*"\n',
    # runit's sv, with no runsv running: `status` fails as it does once one has exited, and a
    # service it is told about must be there.
    "sv": """#!/bin/sh
echo "sv $*" >> "$HOME/calls"
while [ "${1#-}" != "$1" ]; do
    if [ "$1" = -w ]; then shift; fi
    shift
done
command=$1
shift
[ "$command" = status ] && exit 1
for service; do
    case $service in
        /*) [ -d "$service" ] || exit 1 ;;
        *) [ -d "$SVDIR/$service" ] || exit 1 ;;
    esac
done
exit 0
""",
    "curl": "#!/bin/sh\nprintf ok\n",
    # Funnel's paths, one "<path> <target>" a line in $HOME/funnel.
    "tailscale": """#!/bin/sh
echo "tailscale $*" >> "$HOME/calls"
paths=$HOME/funnel
touch "$paths"
case "$*" in
    "funnel status --json")
        echo '{"Web": {"host.example:443": {"Handlers": {'
        sed 's/^\\([^ ]*\\) \\(.*\\)$/  "\\1": {"Proxy": "\\2"},/' "$paths"
        echo '}}}}' ;;
    "funnel status") echo "Funnel on"; cat "$paths" ;;
    "funnel --bg --set-path "*)
        grep -v "^$4 " "$paths" > "$paths.new" || true
        echo "$4 $5" >> "$paths.new"
        mv "$paths.new" "$paths" ;;
    *) exit 1 ;;
esac
""",
    "python": '#!/bin/sh\nexec python3 "$@"\n',
}
PASSING = "import unittest\n\n\nclass Stand(unittest.TestCase):\n    def test_in(self):\n        pass\n"
FAILING = "import unittest\n\n\nclass Stand(unittest.TestCase):\n    def test_in(self):\n        self.fail('made up')\n"

# The home-server's sv-guard: says what it was asked, and fails as one that found the port taken
# when $HOME/port-taken is there.
GUARD = '#!/bin/sh\necho "sv-guard $*" >> "$HOME/calls"\n[ -e "$HOME/port-taken" ] && exit 1\nexit 0\n'


def write(path, text, mode=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)
    if mode is not None:
        os.chmod(path, mode)


def read(path):
    with open(path) as f:
        return f.read()


@unittest.skipUnless(shutil.which("sh") and shutil.which("tar") and PYTHON3 and shutil.which("node"),
                     "needs sh, tar, python3 and node")
class Deploy(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="xrnwal-deploy-")
        self.home = os.path.join(self.root, "home")
        self.prefix = os.path.join(self.root, "usr")
        self.bin = os.path.join(self.root, "bin")
        self.repo = os.path.join(self.root, "repo")
        self.services = os.path.join(self.prefix, "var", "service")
        for d in (self.home, self.services, self.bin, os.path.join(self.repo, "server")):
            os.makedirs(d)
        for name, body in FAKES.items():
            write(os.path.join(self.bin, name), body, stat.S_IRWXU)
        write(self.guard, GUARD, stat.S_IRWXU)
        for name in ("deploy.sh", "xrnwal-sync.py"):
            shutil.copy(os.path.join(HERE, name), os.path.join(self.repo, "server", name))
        write(os.path.join(self.repo, "server", "test_xrnwal_sync.py"), PASSING)

    def add_page(self, version="2"):
        web = os.path.join(self.repo, "web")
        write(os.path.join(web, "index.html"), f"<!doctype html><title>made up {version}</title>")
        write(os.path.join(web, "app.js"), f"export const v = {version}\n")
        write(os.path.join(web, "lib", "wallet.js"), "export {}\n")
        write(os.path.join(web, "fonts", "MiSansLatinVF.woff2"), "not really a font")
        write(os.path.join(web, "test", "page.test.mjs"), "import { test } from 'node:test'\ntest('made up', () => {})\n")
        write(os.path.join(web, "e2e", "page.e2e.mjs"), "// the browser suite\n")

    def tearDown(self):
        shutil.rmtree(self.root)

    guard = property(lambda self: os.path.join(self.home, ".local", "bin", "sv-guard"))
    new = property(lambda self: os.path.join(self.home, "xrnwal-sync"))

    def deploy(self):
        open(os.path.join(self.home, "calls"), "w").close()
        env = {**os.environ, "HOME": self.home, "PREFIX": self.prefix, "PATH": f"{self.bin}:{os.environ['PATH']}",
               "PYTHONDONTWRITEBYTECODE": "1"}
        return subprocess.run(["sh", os.path.join(self.repo, "server", "deploy.sh"), "phone"], env=env,
                              capture_output=True, text=True, timeout=120)

    def calls(self):
        return read(os.path.join(self.home, "calls")).splitlines()

    def funnel(self):
        path = os.path.join(self.home, "funnel")
        return read(path).splitlines() if os.path.exists(path) else []

    def assert_no_half_built_service(self):
        self.assertEqual([n for n in os.listdir(self.services) if n.startswith(".")], [])

    def test_a_fresh_install_writes_the_service_and_publishes_the_path(self):
        write(os.path.join(self.home, "funnel"), "/ http://127.0.0.1:5232\n")
        done = self.deploy()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(os.path.isfile(os.path.join(self.new, "xrnwal-sync.py")))
        self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.new, "data")).st_mode), 0o700)
        service = os.path.join(self.services, "xrnwal-sync")
        run = read(os.path.join(service, "run"))
        self.assertTrue(run.startswith(f"#!{self.prefix}/bin/sh\n"))
        self.assertIn(f"\n{self.home}/.local/bin/sv-guard 5237 {self.home}/xrnwal-sync/xrnwal-sync.py || exit 1\n"
                      f"exec python {self.home}/xrnwal-sync/xrnwal-sync.py \\\n  --port 5237 "
                      f"--data {self.home}/xrnwal-sync/data \\\n  --users {self.home}/.config/xrn-sync/users 2>&1\n", run)
        self.assertEqual(read(os.path.join(service, "log", "run")),
                         f'#!{self.prefix}/bin/sh\nmkdir -p "{self.prefix}/var/log/sv/xrnwal-sync"\n'
                         f'exec svlogd -tt "{self.prefix}/var/log/sv/xrnwal-sync"\n')
        self.assert_no_half_built_service()
        # The calendar's path is left as it was.
        self.assertEqual(sorted(self.funnel()), ["/ http://127.0.0.1:5232", "/xrnwal http://127.0.0.1:5237"])
        self.assertNotIn("serve", " ".join(self.calls()))
        said = done.stdout.split("What it did:")[1]
        for line in ("installed the xrnwal-sync service", "published /xrnwal"):
            self.assertIn(line, said)

    def test_without_a_page_the_program_goes_alone(self):
        done = self.deploy()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(os.path.isfile(os.path.join(self.new, "xrnwal-sync.py")))
        self.assertFalse(os.path.exists(os.path.join(self.new, "web")))

    def test_the_page_goes_with_the_program_and_its_tests_stay_behind(self):
        self.add_page()
        done = self.deploy()
        self.assertEqual(done.returncode, 0, done.stderr)
        for path in (("index.html",), ("lib", "wallet.js"), ("fonts", "MiSansLatinVF.woff2")):
            self.assertTrue(os.path.isfile(os.path.join(self.new, "web", *path)), path)
        self.assertFalse(os.path.exists(os.path.join(self.new, "web", "test")), "the page's tests stay on the laptop")
        self.assertFalse(os.path.exists(os.path.join(self.new, "web", "e2e")), "and its browser suite")
        self.assertEqual([], [n for n in os.listdir(self.new) if n.startswith(".") or n.endswith(".old")])

    def test_running_it_again_restarts_it_and_keeps_the_data(self):
        self.add_page("1")
        self.assertEqual(self.deploy().returncode, 0)
        alex = os.path.join(self.new, "data", "users", "alex")
        write(os.path.join(alex, "state.json"), '{"version": 3, "bills": [1, 2, 3, 4]}')
        write(os.path.join(alex, "photos", "receipt.jpg"), "jpeg")
        write(os.path.join(self.new, "web", "gone.js"), "a file the new page doesn't have\n")
        run = os.path.join(self.services, "xrnwal-sync", "run")
        write(run, "#!/bin/sh\nexec python an-old-run-script.py\n", 0o755)
        self.add_page("2")
        done = self.deploy()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(read(os.path.join(alex, "state.json")), '{"version": 3, "bills": [1, 2, 3, 4]}')
        self.assertEqual(read(os.path.join(alex, "photos", "receipt.jpg")), "jpeg")
        self.assertEqual(read(os.path.join(self.new, "web", "app.js")), "export const v = 2\n", "the new page")
        self.assertFalse(os.path.exists(os.path.join(self.new, "web", "gone.js")), "swapped whole")
        self.assertIn("sv restart xrnwal-sync", self.calls())
        self.assertIn("sv-guard 5237", read(run))
        self.assert_no_half_built_service()
        self.assertIn("restarted xrnwal-sync", done.stdout.split("What it did:")[1])

    def assert_nothing_changed(self):
        self.assertFalse(os.path.exists(self.new))
        self.assertFalse(os.path.exists(os.path.join(self.services, "xrnwal-sync")))
        self.assertFalse([c for c in self.calls() if c.startswith(("sv ", "tailscale "))])

    def test_without_sv_guard_nothing_changes(self):
        os.remove(self.guard)
        done = self.deploy()
        self.assertEqual(done.returncode, 1)
        self.assertIn("sv-guard is missing", done.stderr)
        self.assert_nothing_changed()

    def test_failing_server_tests_change_nothing(self):
        write(os.path.join(self.repo, "server", "test_xrnwal_sync.py"), FAILING)
        done = self.deploy()
        self.assertEqual(done.returncode, 1)
        self.assertIn("The server tests failed", done.stderr)
        self.assert_nothing_changed()

    def test_failing_page_tests_change_nothing(self):
        self.add_page()
        write(os.path.join(self.repo, "web", "test", "page.test.mjs"),
              "import { test } from 'node:test'\ntest('made up', () => { throw new Error('no') })\n")
        done = self.deploy()
        self.assertEqual(done.returncode, 1)
        self.assertIn("The page's tests failed, so nothing was changed", done.stderr)
        self.assert_nothing_changed()


if __name__ == "__main__":
    unittest.main()

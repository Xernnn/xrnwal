#!/usr/bin/env python3
"""xrnwal sync server: the home server's copy of the wallet, behind HTTP Basic auth.

One JSON document per user (the app's backup format, with each bill's photo named by its file name
and the app lock left out) plus the photos themselves. A phone sends the whole document after a
change, with If-Match, so a phone that never synced (or was reinstalled) can't wipe the copy here
by accident: it has to take this copy, or say on purpose that its own replaces it (If-Match: *).
Made to run on a small home server beside the other xrn sync services, published under a path
(/xrnwal) by a reverse proxy such as Tailscale Funnel, which may or may not strip that prefix.
Standard library only, plus `bcrypt` to read the htpasswd file the xrn sync services share.

    GET  /state               200, the document; ETag: "<version>" (0 while there is none)
                              If-None-Match: "<version>" -> 304 when unchanged
    PUT  /state               needs If-Match: "<version>" (or "*"); 200 with the new ETag, or
                              412 if the copy here isn't the one the phone last saw, 409 if it
                              is copy version 4 or later and the body is older. The body
                              may come gzipped (Content-Encoding: gzip), and /state answers
                              say so (Accept-Encoding: gzip) for a phone to know it can.
                              Logged as the changes it makes to the copy it replaces
    POST /changes             {"base", "tag", "changes", "copyVersion"}: only what a device
                              changed, merged into the newest copy; 200 {"version", "tag",
                              "applied", "gone", "others"}, 409 with no copy here or from an
                              app older than it (a copyVersion below the copy's version 4 or
                              later), 410 when the log doesn't reach back to base (the device
                              reads /state)
    GET  /changes?after=<version>&tag=<tag>&wait=<seconds>
                              the changes after that version, as soon as there are any, waiting
                              up to 25 s: 200 {"version", "tag", "changes"}, 204 when none came,
                              410 when the log doesn't reach back to it
    GET  /rates?day=&codes=&base=
                              a day's exchange rates (the nearest earlier day's when it has none),
                              as one unit of each in the base, the wallet's own by default
    GET  /rates/series?code=&from=&to=&base=
                              one currency's rate on each day kept between two days
    GET  /prices?symbol=&from=&to=
                              the closing prices the user's copy holds for a symbol
    GET  /versions            the earlier copies kept here, newest written first, as a JSON list
                              of {id, version, updated, by, bills}
    GET  /versions/<id>       one earlier copy
    GET  /photos              the names of the photos kept here, as a JSON list
    PUT  /photos/<name>       a photo's bytes
    GET  /photos/<name>       a photo
    GET  /health              200 "ok", no login (for monitoring)
    POST   /api/session       with Basic auth: the laptop page's login cookie (a device token can't
                              make one)
    DELETE /api/session       signs that cookie out here and on every server that takes it
    GET  /, /app.js, ...      the laptop page, from --web (no login; the data needs one)
    HEAD                      any GET above, answered without its body

The laptop page sends X-Xrn-Client with every call and signs in with the cookie the other
home-server pages share (xrn_session, signed with session.key beside the users file), so a window
that holds it opens the page signed in. It reads and writes the same /state and /photos as the
phone, by the same rules; a 401 to it has no WWW-Authenticate, so the browser asks nothing itself.

/state answers carry X-Content-SHA256, the hash of the body as it was sent. When an upload's answer
is lost the phone is left a version behind what it sent, and its next write gets a 412. Comparing
this hash with what it tried to send tells that apart from someone else having written here.

They also carry X-Tag, a name each write gets at random, and every copy keeps the tags of the ones
it was written on top of. A version number alone can't tell copies apart: once the data here is
restored from a backup and written to again, the same numbers come back for different copies. So a
phone sends the tag of the copy it last saw as X-Base-Tag, beside If-None-Match or If-Match, and
then a 304 or a write needs that same copy, and a 200 says in X-Follows (1 or 0) whether its copy
was written on top of the phone's. Without a tag on either side, as from an older app or a copy
from before tags, the number decides alone. The ETag stays a bare number for those older apps.

A phone may sign in with a device token instead of the password, `Authorization: Bearer
xrndev_...`: a login of its own for one device and the services it names, which the server's
owner makes and revokes in device-tokens.json beside the users file (see DeviceTokens). A token
for other services only is answered 403.

Every write keeps the copy it replaces: the last KEEP_VERSIONS of them in history/, and the first
of each day in daily/ for KEEP_DAYS. A photo goes once none of those name it any more.

Beside them, changes/ logs what each version changed, a file a day, for LOG_KEEP_DAYS and no
more than LOG_KEEP_VERSIONS versions: a device sends only its own changes, which are merged with
the others' (by row, by field, the later change winning), and every device listening hears of a
change as it is made. docs/feature-spec.md, "Sync", has the protocol.

A thread fetches each day's exchange rates against the US dollar, a file a day in <data>/rates/
shared by every user, filling past days from 2024-03-02; and once a day the closing prices of the
shares, funds and coins each wallet holds, written into its copy as changes by "server". No
source is asked more than once a second; --no-fetch turns it off.

    python3 xrnwal-sync.py --data ~/xrnwal-sync/data --users ~/.config/xrn-sync/users
"""
import argparse
import gzip
import hashlib
import json
import os
import re
import secrets
import shutil
import sys
import threading
import time
import urllib.parse
import urllib.request
import zlib
from bisect import bisect_right
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY = 8 * 1024 * 1024
MAX_PHOTO = 15 * 1024 * 1024
# How many lists and objects deep a document may go. The app's own nest a handful; json.dump gives
# up near a thousand (the recursion limit), while json.loads takes thousands, more on Python 3.14.
MAX_DEPTH = 64
KEEP_VERSIONS = 20
KEEP_DAYS = 60
KEEP_TAGS = 1000  # a phone this many writes behind is asked, as it can't be told it's on the same line
PRUNE_EVERY_S = 600  # photos are swept at most this often per user
PHOTO_GRACE_S = 86400  # a photo this new stays even if nothing names it yet
# The path a proxy may pass on.
PREFIXES = ("/xrnwal",)
# The same rule as the app's isSafePhotoName: a plain file name, no path, no leading dot.
PHOTO_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
# <version>, or <version>-<n> for another copy with a number already filed (see keep_old).
HISTORY_ID = re.compile(r"\d{1,12}(?:-\d{1,6})?")
DAILY_ID = re.compile(r"\d{4}-\d{2}-\d{2}")
PHOTO_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".gif": "image/gif",
}
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}
DATA_POLICY = "default-src 'none'; frame-ancestors 'none'"
# The laptop page: its own files only, no inline script, and no HTML from strings (Trusted Types),
# since the wallet lives in its memory and every page on this host shares its origin. Photos come
# as blob: addresses, fetched with the login header.
PAGE_POLICY = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; "
               "font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; "
               "form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'")
# The page's files, by extension; anything else in --web isn't served.
WEB_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".txt": "text/plain; charset=utf-8",
}
STATIC_SETTLE_NS = 2 * 10**9  # a file changed this recently may still be being written: not cached

args = None
logins = None  # the SharedLogin of the users file in use
lock = threading.Lock()  # state.json, history/ and daily/
photo_lock = threading.Lock()
pruned = {}  # user -> time.monotonic() of the last photo sweep
kept_facts = {}  # user -> {path of an earlier copy: (its stamp, its facts)}, see facts_of
static_files = {}  # path -> ((inode, mtime_ns, size), bytes, etag)


# ---- login ---------------------------------------------------------------------------------

# >>> xrn shared login, sha256 d9a75f11cf2257b0d5dab2130898b3c85242ae61455e340052b343e774ced20c >>>
# This block is one for every xrn server. Its master is shared/xrn_login.py in the home-server repo:
# change it there, then run shared/login-sync, which writes it here and puts its SHA-256 on the line
# above. A block edited here fails this repo's tests.
#
# What no guess can reach (a login cookie, a device token) is looked at before the count of wrong
# logins and never touches it. A password is the one thing worth guessing, so only that is counted,
# and the same wrong one once: see SharedLogin.reserve_guess.
import base64
import fcntl
import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import sys
import threading
import time
from typing import NamedTuple

AUTH_CACHE_S = 600  # a password found right needs no bcrypt (~0.3s on a phone) this long after it was last sent
FAIL_DELAY_S = 2  # how long a wrong login waits for its answer, as Radicale does
MAX_HELD = 8  # wrong logins made to wait at once, each a thread; any more are answered at once
FAIL_LIMIT = 10  # wrong logins from one address within FAIL_WINDOW_S, then 429 until they age out
FAIL_WINDOW_S = 15 * 60
SESSION_S = 30 * 86400
USER_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")  # it names a folder in most servers
DEVICE_TOKEN = re.compile(r"xrndev_([0-9a-f]{8})_([A-Za-z0-9_-]{43})")
DEVICE_HASH = re.compile(r"[0-9a-f]{64}")
DEVICE_SEEN_S = 600  # when a device was last here is written down at most this often
DEVICE_SPARE = "0" * 64  # what a token whose id isn't listed is held against, so it takes as long


def client_address(handler):
    """Who a wrong login is counted for. Behind the local proxy (Funnel) that's the last
    X-Forwarded-For hop, the one the proxy added: anything before it came from the caller, who could
    make up a new address for every guess. Only trusted from a loopback peer, for the same reason."""
    peer = handler.client_address[0]
    forwarded = (handler.headers.get_all("X-Forwarded-For") or [""])[-1].split(",")[-1].strip()
    return guesser(forwarded if forwarded and peer in ("127.0.0.1", "::1") else peer)


def guesser(addr):
    """An IPv4 address as it is, an IPv6 one as its /64: a line comes with at least that many, so
    counted one by one its owner had a new address for every guess."""
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return addr
    if ip.version == 4:
        return addr
    if ip.ipv4_mapped:
        return str(ip.ipv4_mapped)
    return f"{ipaddress.IPv6Address(int(ip) >> 64 << 64)}/64"


def basic_login(header):
    """(user, password) from `Authorization: Basic ...`, or (None, None)."""
    if not header or not header.startswith("Basic "):
        return None, None
    try:
        user, _, password = base64.b64decode(header[6:]).decode("utf-8").partition(":")
    except ValueError:  # also a bad base64 or UTF-8
        return None, None
    return user, password


def file_stamp(path):
    """Which version of a file this is, or None with no file: read again only when this changes."""
    try:
        st = os.stat(path)
    except FileNotFoundError:
        return None
    except OSError as e:
        return "unreadable", e.errno
    return st.st_ino, st.st_mtime_ns, st.st_size


def read_object(path):
    """The JSON object a file holds, {} with no file. OSError or ValueError when it can't be read."""
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
    except FileNotFoundError:
        return {}
    except RecursionError as e:
        raise ValueError("nested too deep") from e
    if not isinstance(doc, dict):
        raise ValueError("not a JSON object")
    return doc


def replace_object(path, doc):
    """Writes a JSON object whole to a new file, which then takes the old one's place."""
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(doc, f, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except OSError:
        os.unlink(tmp)
        raise


def load_session_key(path):
    """The key that signs login cookies: random, made by whichever server starts first beside the
    users file, so each server that reads that file takes the others' cookies."""
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        pass
    else:
        with os.fdopen(fd, "wb") as f:
            f.write(os.urandom(32))
    for _ in range(50):  # another server may be writing it this very moment
        with open(path, "rb") as f:
            key = f.read()
        if len(key) >= 32:
            return key
        time.sleep(0.1)
    raise SystemExit(f"{path} is too short to sign with")


class SignedOut:
    """The cookies signed out on any server that shares the users file: signed-out.json beside it,
    {SHA-256 of the cookie: when it would have run out}. Every server refuses what it lists."""

    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.seen = None  # the file_stamp [listed] was read at
        self.said = None  # the fault last written to the log: a line for each, not for each request
        self.listed = {}

    def read(self):
        doc = read_object(self.path)
        return {k: v for k, v in doc.items() if isinstance(v, (int, float))}

    def complain(self, now, e):
        if self.said != (now, str(e)):
            self.said = (now, str(e))
            sys.stderr.write(f"{self.path} can't be read, so the sign-outs read before it hold: {e}\n")

    def hashes(self):
        """The list as the file has it now, so a sign-out on another server counts here from the
        next request. One that can't be read keeps the last list: the safe side here."""
        now = file_stamp(self.path)
        with self.lock:
            if now != self.seen:
                try:
                    self.listed = self.read()
                    self.seen = now
                except ValueError as e:
                    self.seen = now
                    self.complain(now, e)
                except OSError as e:  # the machine's trouble, not the file's: tried again next time
                    self.complain(now, e)
            return self.listed

    def add(self, entries):
        """Puts {sha256: when it runs out} on the list, dropping what has run out. Under a lock on
        signed-out.json.lock, and the file read again inside it, so two servers signing out at once
        both keep theirs."""
        lock = os.open(f"{self.path}.lock", os.O_RDWR | os.O_CREAT, 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                listed = self.read()
            except (OSError, ValueError) as e:
                with self.lock:
                    self.complain(file_stamp(self.path), e)
                    listed = self.listed
            now = time.time()
            kept = {k: v for k, v in {**listed, **entries}.items() if v >= now}  # run out: refused anyway
            replace_object(self.path, kept)
            with self.lock:
                self.seen, self.listed = file_stamp(self.path), kept
        finally:
            os.close(lock)  # and with it the flock


class DeviceTokens:
    """Device logins: `Authorization: Bearer xrndev_<id>_<secret>`, one per device, each for the
    services it names. The server's owner makes and revokes them in device-tokens.json, beside the
    users file, which no server writes:

        {"tokens": [{"id": "<8 hex>", "user": "alex", "device": "laptop",
                     "services": ["xrnloop", "xrnrule"], "sha256": "<SHA-256 of the secret, hex>",
                     "created": <unix seconds>}]}

    Only the secret's SHA-256 is kept, so a copy of the file signs no one in; the secret is 32
    random bytes, which no guessing reaches, so no bcrypt is paid per request. The file is read
    again whenever it (or the users file) changes, so a revoked token is refused from its next
    request on. One that can't be read lets no token in; the password still works. A token signs
    in as its user only while the users file lists them, and only to the services it names. When
    each was last used here goes to device-seen/<service>.json beside it, at most every
    DEVICE_SEEN_S, never on every request."""

    def __init__(self, users_path, service, old_names=()):
        folder = os.path.dirname(os.path.abspath(users_path))
        self.path = os.path.join(folder, "device-tokens.json")
        self.seen_path = os.path.join(folder, "device-seen", f"{service}.json")
        self.users_path = users_path
        self.names = {service, *old_names}  # a token naming any of them signs in here
        self.lock = threading.Lock()
        self.stamps = None  # the two files' stamps [tokens] was read at
        self.fault = None  # why the file couldn't be read then
        self.tokens = {}  # id -> entry, of users the users file lists
        self.seen = None  # id -> unix seconds, as device-seen/<service>.json has them

    def read(self):
        listed = read_object(self.path).get("tokens")
        if not isinstance(listed, list):
            raise ValueError("not a list of tokens")
        with open(self.users_path, encoding="utf-8") as f:
            users = {name for name, _, hashed in (line.strip().partition(":") for line in f) if hashed}
        tokens = {}
        for t in listed:
            if not isinstance(t, dict):
                continue
            token_id, user, services, digest = t.get("id"), t.get("user"), t.get("services"), t.get("sha256")
            if (isinstance(token_id, str) and isinstance(digest, str) and DEVICE_HASH.fullmatch(digest)
                    and isinstance(user, str) and USER_NAME.fullmatch(user) and user in users
                    and isinstance(services, list)):
                device = t.get("device")
                tokens[token_id] = {"user": user, "sha256": digest,
                                    "services": {s for s in services if isinstance(s, str)},
                                    "device": device if isinstance(device, str) else ""}
        return tokens

    def current(self):
        """The tokens as the files say now, read again only when one of them has changed."""
        stamps = (file_stamp(self.path), file_stamp(self.users_path))
        with self.lock:
            if stamps == self.stamps:
                return self.tokens
            said = self.fault
        tokens, fault = {}, None
        if stamps[0] is not None:
            try:
                tokens = self.read()
            except (OSError, ValueError) as e:
                fault = f"{self.path} can't be read, so no device token signs in: {e}"
                if isinstance(e, OSError):  # the machine's trouble, not the file's: tried again next time
                    stamps = None
                if stamps or fault != said:  # a line for each, not for each request
                    sys.stderr.write(fault + "\n")
        with self.lock:
            self.stamps, self.tokens, self.fault = stamps, tokens, fault
        return tokens

    def check(self, header):
        """(user, device, False) for a device token that signs in here, [device] the name it was made
        for, "" for none; (None, None, True) for a right one that is for other services only;
        (None, None, False) for anything else: no device token, or a wrong or revoked one."""
        m = DEVICE_TOKEN.fullmatch(header[7:].strip()) if header.startswith("Bearer ") else None
        if not m:
            return None, None, False
        token_id, secret = m.groups()
        entry = self.current().get(token_id)
        right = hmac.compare_digest(hashlib.sha256(secret.encode()).hexdigest(),
                                    entry["sha256"] if entry else DEVICE_SPARE)
        if not (entry and right):
            return None, None, False
        if not self.names & entry["services"]:
            return None, None, True
        self.note(token_id)
        return entry["user"], entry["device"], False

    def note(self, token_id):
        """Writes down that [token_id] was here now, if it last was DEVICE_SEEN_S ago or more."""
        now = int(time.time())
        with self.lock:
            if self.seen is None:
                try:
                    self.seen = {k: v for k, v in read_object(self.seen_path).items() if isinstance(v, int)}
                except (OSError, ValueError):
                    self.seen = {}
            if now - self.seen.get(token_id, 0) < DEVICE_SEEN_S:
                return
            # Revoked ones go; the file holds no more than the tokens there are.
            self.seen = {k: v for k, v in self.seen.items() if k in self.tokens}
            self.seen[token_id] = now
            try:
                os.makedirs(os.path.dirname(self.seen_path), mode=0o700, exist_ok=True)
                replace_object(self.seen_path, self.seen)
            except OSError as e:  # the login counts all the same
                sys.stderr.write(f"{self.seen_path} not written: {e}\n")


class LoginAnswer(NamedTuple):
    """What SharedLogin.check found: a user, or what to answer in place of what was asked for."""
    user: str | None = None
    device: str | None = None  # the name a device token was made for ("" when it has none), None for any other login
    code: int = 200
    text: str = ""
    headers: dict | None = None


class SharedLogin:
    """Who a request is from. [users_path] is the htpasswd file (bcrypt) the servers share; the
    cookies' key, their sign-outs and the device tokens lie beside it.

    service        what device-tokens.json calls this server; [old_names]: what it did before
    tokens_beside  the users file device-tokens.json lies beside and whose users it names, if another
    realm          what a browser's own password box says, the service unless given
    cookie         the login cookie's name, or None for a server no page signs in to
    client_header  the header a page sends with the cookie, which another site's page can't"""

    def __init__(self, users_path, service, *, old_names=(), tokens_beside=None, realm=None,
                 cookie="xrn_session", client_header="X-Xrn-Client"):
        folder = os.path.dirname(users_path)
        self.users_path = users_path
        self.service = service
        self.realm = realm or service
        self.cookie = cookie
        self.client_header = client_header
        self.devices = DeviceTokens(tokens_beside or users_path, service, old_names)
        if cookie:
            self.session_key = load_session_key(os.path.join(folder, "session.key"))
            self.signed_out = SignedOut(os.path.join(folder, "signed-out.json"))
        self.secret = os.urandom(32)  # what login_key is made with, this process's only
        self.fail_lock = threading.Lock()
        self.fail_settled = threading.Condition(self.fail_lock)  # a password being checked has been settled
        self.cache = {}  # login_key of a right password -> (user, users-file stamp, {address: until when})
        self.failures = {}  # address -> {login_key: (when, user name tried, users-file stamp)}, its recent wrong logins
        self.checking = {}  # address -> [login_key] of its logins being checked right now
        self.looked = {}  # address -> {login_key looked up with no place left: when}; see remembered()
        self.held = threading.BoundedSemaphore(MAX_HELD)
        self.said = None  # the users file's fault last written to the log

    # ---- who it is

    def check(self, handler, cookie_alone=False, also=None):
        """The LoginAnswer for the request a BaseHTTPRequestHandler is answering.

        cookie_alone  the cookie counts without the client's header: only for a GET that a browser
                      makes by itself, for a picture or a page
        also          a server's own kind of token: given the Authorization header, it answers
                      (user, None), (None, the text of a 403) or (None, None)"""
        header = handler.headers.get("Authorization")
        page = bool(self.cookie) and (cookie_alone or bool(handler.headers.get(self.client_header)))
        # A page has a sign-in form of its own: a challenge would pop up the browser's box.
        challenge = None if page else {"WWW-Authenticate": f'Basic realm="{self.realm}"'}
        required = LoginAnswer(code=401, text="login required", headers=challenge)
        if not header and page:
            user = self.check_session(handler.headers.get("Cookie"))
            fault = None if user else self.users()[1]
            return LoginAnswer(user) if user else self.unsure() if fault else required
        addr = client_address(handler)
        if not header:  # it guessed nothing, so it isn't held
            return self.too_many(addr) if self.locked_out(addr) else required

        if header.startswith("Bearer "):
            # Before the count: a token's 256-bit secret is out of any guesser's reach, so a right
            # one is never refused for the wrong logins others sent from its address (one app with an
            # old password locked out every device at home), and it settles nothing either.
            user, device, elsewhere = self.devices.check(header)
            if elsewhere:  # its secret was right: a 401 would say that it's wrong
                return LoginAnswer(code=403, text=f"this device's login doesn't reach {self.service}")
            if not user and also:
                user, outside = also(header)
                if outside:
                    return LoginAnswer(code=403, text=outside)
            if user:
                return LoginAnswer(user, device)
            if header.startswith("Bearer xrndev_") and self.devices.fault:
                self.hold()
                return self.unsure()

        name, password = basic_login(header)
        key = self.login_key(name, header if name is None else password)
        user, way = self.reserve_guess(addr, name, key)
        if user:
            return LoginAnswer(user)
        if way != "check":  # said and held alike whether the password was right or not
            self.hold()
            return self.too_many(addr) if way == "full" else required
        right, fault, stamp = None, None, None
        try:
            stamp = file_stamp(self.users_path)
            users, fault = self.users()
            if not fault:
                right = name is not None and self.check_password(users, name, password)
        finally:
            self.settle_guess(addr, name, right, key, stamp)
        if right:
            return LoginAnswer(name)
        self.hold()
        return self.unsure() if fault else required

    def too_many(self, addr):
        return LoginAnswer(code=429, text="too many wrong passwords; try again later",
                           headers={"Retry-After": str(self.retry_after(addr))})

    @staticmethod
    def unsure():
        """For a login that can't be checked: it may be right, and a 401 has a device drop it."""
        return LoginAnswer(code=503, text="logins can't be checked here now; yours may be right")

    def hold(self):
        """Holds the answer to a wrong login FAIL_DELAY_S, to slow a guesser down. Each is a thread,
        so past MAX_HELD they are answered at once, and the count is what stops a guesser."""
        if self.held.acquire(blocking=False):
            try:
                time.sleep(FAIL_DELAY_S)
            finally:
                self.held.release()

    # ---- passwords

    def users(self):
        """([(name, bcrypt hash)], None), or ([], why) when the users file can't say."""
        found, fault = [], None
        try:
            with open(self.users_path, encoding="utf-8") as f:
                lines = [line.strip().partition(":") for line in f]
            found = [(name, hashed) for name, _, hashed in lines if hashed]
            if not found:
                fault = f"{self.users_path} names no one"
        except (OSError, ValueError) as e:  # ValueError: bad UTF-8
            fault = f"{self.users_path} can't be read: {e}"
        if fault and fault != self.said:  # a line for each, not for each request
            sys.stderr.write(f"no login can be checked: {fault}\n")
        self.said = fault
        return found, fault

    def login_key(self, name, password):
        """What a login is remembered by, right or wrong ([name] None: no password, but a whole
        header): keyed, so no one can try passwords against it elsewhere."""
        return hmac.digest(self.secret, repr((name, password)).encode(), "sha256")

    @staticmethod
    def check_password(users, name, password):
        """Whether [password] is [name]'s, by bcrypt."""
        import bcrypt  # only needed once someone logs in

        if not USER_NAME.fullmatch(name):
            return False
        mine = [hashed for user, hashed in users if user == name]
        # A name that isn't there takes as long as a wrong password for one that is, or the time an
        # answer takes says which names exist. What the spare hash says is never used.
        for hashed in mine or [users[-1][1]]:
            try:
                if bcrypt.checkpw(password.encode(), hashed.encode()) and mine:
                    return True
            except ValueError:  # longer than bcrypt takes, or a line that holds no bcrypt hash
                pass
        return False

    # ---- the count of wrong passwords

    def recent_failures(self, addr, now):
        """This address's wrong logins within FAIL_WINDOW_S; older ones are forgotten. Under fail_lock."""
        recent = {k: f for k, f in self.failures.get(addr, {}).items() if now - f[0] < FAIL_WINDOW_S}
        if recent:
            self.failures[addr] = recent
        else:
            self.failures.pop(addr, None)
        return recent

    def recent_looks(self, addr, now):
        """The passwords looked up for this address with no place left (remembered). Under fail_lock."""
        recent = {k: t for k, t in self.looked.get(addr, {}).items() if now - t < FAIL_WINDOW_S}
        if recent:
            self.looked[addr] = recent
        else:
            self.looked.pop(addr, None)
        return recent

    def locked_out(self, addr):
        """Whether this address has used up its wrong logins for now."""
        with self.fail_lock:
            return len(self.recent_failures(addr, time.monotonic())) >= FAIL_LIMIT

    def retry_after(self, addr):
        """Seconds until the oldest of this address's wrong logins ages out."""
        with self.fail_lock:
            now = time.monotonic()
            recent = self.recent_failures(addr, now)
            oldest = min((when for when, _, _ in recent.values()), default=now - FAIL_WINDOW_S)
            return max(1, math.ceil(FAIL_WINDOW_S - (now - oldest)))

    def remembered(self, addr, key, place, now, today):
        """The user of a password already found right, which needs no guess, or None. Under fail_lock.
        [today]: the users file's stamp, which it was found right at if it is to count.

        With a place left any address may use what the last check found. With none (a lockout, or
        every place taken), a look here would answer a guesser at the speed of a hash, where bcrypt
        and the count allow ten tries. So then a password counts as known only at an address it was
        found right at, and only until FAIL_LIMIT different ones have been looked up there: a
        device goes on syncing while an app beside it repeats an old password, and a guesser
        behind the same address gets ten more tries in 15 minutes, not thousands."""
        looks = self.recent_looks(addr, now)
        user, stamp, until = self.cache.get(key, (None, None, {}))
        known = {a: t for a, t in until.items() if t > now and stamp == today}
        if user and not known:
            del self.cache[key]
        if known and (place or (addr in known and len(looks) < FAIL_LIMIT)):
            self.cache[key] = (user, stamp, {**known, addr: now + AUTH_CACHE_S})
            return user
        if not place and len(looks) < FAIL_LIMIT:
            self.looked.setdefault(addr, {}).setdefault(key, now)
        return None

    def reserve_guess(self, addr, name, key):
        """What to do with a login that has to be right to get in: (user, None) when its password
        was found right before, and otherwise (None, one of these).

        "check"  check it: it holds a place in the address's count until settle_guess. Counted only
                 afterwards, guesses sent at once all passed the limit while the first were still
                 in bcrypt. Being checked isn't being wrong, though: a login that finds no place
                 waits for one to be settled rather than being turned away, so two devices signing
                 in at once never lock each other out.
        "again"  this very login was wrong here within FAIL_WINDOW_S, and the users file hasn't
                 changed since: refused as it was then, neither checked nor counted again. That is
                 an app still sending the password from before a change, every minute and for days,
                 not someone guessing. Counted each time, it locked out every device beside it;
                 checked each time, it kept the phone at bcrypt. Only this address's own are known:
                 elsewhere the quicker answer would tell a guesser what someone else has tried.
        "full"   the address has used up its wrong logins."""
        with self.fail_settled:
            now = time.monotonic()
            if len(self.failures) > 10000 or len(self.looked) > 10000:  # a flood from many addresses
                for a in list(self.failures):
                    self.recent_failures(a, now)
                for a in list(self.looked):
                    self.recent_looks(a, now)
            while True:
                now = time.monotonic()
                today = file_stamp(self.users_path)
                wrong, checking = self.recent_failures(addr, now), self.checking.get(addr, [])
                full = len(wrong) >= FAIL_LIMIT
                place = len(wrong) + len(checking) < FAIL_LIMIT
                user, way = None, "full" if full else "check"
                if key in wrong and wrong[key][2] == today:
                    way = "full" if full else "again"
                else:
                    if name is not None:  # a token is never remembered, so looking for one tells nothing
                        user = self.remembered(addr, key, place, now, today)
                    if user:
                        way = None
                    elif not full and (key in checking or not place):
                        self.fail_settled.wait(1)
                        continue
                if way == "check":
                    self.checking[addr] = [*checking, key]
                if way != "full":  # it may have waited, and been looked up as it did
                    looks = self.looked.get(addr, {})
                    if looks.pop(key, None) and not looks:
                        del self.looked[addr]
                return user, way

    def settle_guess(self, addr, name, right, key, stamp):
        """A login reserve_guess had checked is [right], or wrong: that counts against the address,
        once for each login, from when it was first wrong, under the name it tried. A right one
        clears that name's mistakes from this address, and no one else's: a device signing in
        mustn't give a guesser behind the same address its guesses back. Either is remembered with
        the users file's [stamp] from before the check. None, a check that broke, settles nothing."""
        name = (name or "")[:64]
        if not stamp or stamp[0] == "unreadable":
            stamp = ()  # which no file has, so it is checked again
        with self.fail_settled:
            checking = self.checking.get(addr, [])
            if key in checking:
                checking.remove(key)
            if not checking:
                self.checking.pop(addr, None)
            now = time.monotonic()
            wrong = self.recent_failures(addr, now)
            if right is False:
                self.failures[addr] = {**wrong, key: (wrong[key][0] if key in wrong else now, name, stamp)}
            elif right:
                kept = {k: f for k, f in wrong.items() if f[1] != name}
                if kept:
                    self.failures[addr] = kept
                else:
                    self.failures.pop(addr, None)
                self.cache = {k: v for k, v in self.cache.items() if v[1] == stamp and max(v[2].values()) > now}
                if stamp:
                    until = self.cache[key][2] if key in self.cache else {}
                    self.cache[key] = (name, stamp, {**until, addr: now + AUTH_CACHE_S})
            self.fail_settled.notify_all()

    # ---- the login cookie

    def password_tag(self, user):
        """A fingerprint of [user]'s hash, so a new password ends the old sessions."""
        for name, hashed in self.users()[0]:
            if name == user:
                return hashlib.sha256(hashed.encode()).hexdigest()
        return None

    def session_mac(self, body, tag):
        return hmac.new(self.session_key, f"{body}|{tag}".encode(), hashlib.sha256).hexdigest()

    def make_session(self, user):
        """A login cookie's value for [user]: who, until when, and a signature over both."""
        who = base64.urlsafe_b64encode(user.encode()).decode().rstrip("=")
        tag = self.password_tag(user)
        expires = int(time.time()) + SESSION_S
        # A cookie is made from the name, the second it runs out and the password alone, so one made
        # in the second another was signed out would be that signed-out cookie. It runs out a second
        # later instead, which keeps the format every server reads.
        listed = self.signed_out.hashes()
        while True:
            body = f"{who}.{expires}"
            token = f"{body}.{self.session_mac(body, tag)}"
            if hashlib.sha256(token.encode()).hexdigest() not in listed:
                return token
            expires += 1

    def session_token(self, cookie_header):
        """The login cookie's value in a Cookie header, or ""."""
        token = ""
        for part in (cookie_header or "").split(";"):
            name, _, value = part.strip().partition("=")
            if name == self.cookie:
                token = value
        return token

    def check_session(self, cookie_header):
        """The user a request's login cookie names, if it's ours, unexpired, not signed out and the
        password unchanged."""
        token = self.session_token(cookie_header)
        try:
            who, expires, mac = token.split(".")
            user = base64.urlsafe_b64decode(who + "=" * (-len(who) % 4)).decode("utf-8")
            if int(expires) < time.time():
                return None
        except ValueError:  # also a bad base64 or UTF-8
            return None
        if not USER_NAME.fullmatch(user) or hashlib.sha256(token.encode()).hexdigest() in self.signed_out.hashes():
            return None
        tag = self.password_tag(user)
        if tag is None or not hmac.compare_digest(self.session_mac(f"{who}.{expires}", tag).encode(), mac.encode()):
            return None
        return user

    def end_session(self, cookie_header):
        """Signs out the session a request's cookie carries, on every server that takes it, until it
        would have run out anyway. The user it was, or None when it was no session of ours."""
        user = self.check_session(cookie_header)
        if not user:
            return None
        token = self.session_token(cookie_header)
        try:
            self.signed_out.add({hashlib.sha256(token.encode()).hexdigest(): int(token.split(".")[1])})
        except OSError as e:
            sys.stderr.write(f"sign-out not kept: {e!r}\n")
        return user

    def session_cookie(self, value, max_age):
        """The Set-Cookie that signs a browser in, or out with "" and 0. Path=/: the servers share a
        host, and a sign-in."""
        return f"{self.cookie}={value}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Strict"
# <<< xrn shared login <<<


# ---- page logins ------------------------------------------------------------------------------
# The same block is in every xrn sync server whose page signs in with the shared cookie.

def signed_out_path():
    """The cookies signed out on any server sharing the users file and session.key:
    {sha256 of the cookie: when it would have run out}, beside them."""
    return os.path.join(os.path.dirname(args.users), "signed-out.json")


def from_another_site(headers):
    """Whether a request came from another site's page. A browser that was once given the password
    in its own sign-in box sends it again with a form any site posts here, and a text/plain form
    body can be JSON. The browser says where the page was in Sec-Fetch-Site; one too old for that
    still sends Origin with a POST, held against this host's name (or the proxy's X-Forwarded-Host).
    The app sends neither."""
    origin = (headers.get("Origin") or "").strip().lower()
    if origin.startswith(("chrome-extension://", "moz-extension://")):
        return False
    site = (headers.get("Sec-Fetch-Site") or "").strip().lower()
    if site:
        return site in ("cross-site", "same-site")
    scheme, _, host = origin.partition("://")
    if scheme not in ("http", "https"):
        return False  # no Origin, or "null"
    ours = [headers.get("Host") or "", *(headers.get("X-Forwarded-Host") or "").split(",")]
    return host_key(host) not in {host_key(h) for h in ours if h.strip()}


def host_key(host):
    """A host as Origin and Host both write it: lower case, without the default port."""
    return host.strip().lower().removesuffix(":443").removesuffix(":80")


def user_dir(user, *parts):
    return os.path.join(args.data, "users", user, *parts)


def read_doc(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def is_state(doc):
    return isinstance(doc, dict) and type(doc.get("version")) is int


def newest_kept(user):
    """The newest copy history/ (or failing that daily/) keeps, or None. Newest by when it was
    filed, as keep_old counts: after state.json is put back from an older copy, the numbers in
    history/ go backwards."""
    for sub, pattern in (("history", HISTORY_ID), ("daily", DAILY_ID)):
        d = user_dir(user, sub)
        names = [n for n in os.listdir(d) if n.endswith(".json") and pattern.fullmatch(n[:-5])] \
            if os.path.isdir(d) else []
        if sub == "history":
            names.sort(key=lambda n: (os.stat(os.path.join(d, n)).st_mtime_ns, filed_number(n)), reverse=True)
        else:
            names.sort(reverse=True)
        for n in names:
            doc = read_doc(os.path.join(d, n))
            if is_state(doc):
                return doc
    return None


def read_state(user):
    """The user's copy: {"version", "tag", "trail", "updated", "by", "sha256", "data"}, version 0
    while there is none. Under `lock`. One that can't be read (a power cut mid-write, a damaged
    disk) used to read as "version 0, empty": the next write from a phone saying If-Match: * went
    over it, the count started again and took the numbers of the copies in history/. It is moved
    aside now, said in the log, and the newest kept copy put in its place, older than what the
    phones have seen, so each of them asks before it follows."""
    path = user_dir(user, "state.json")
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
    except FileNotFoundError:
        return {"version": 0, "data": {}}
    except (OSError, ValueError, RecursionError):
        doc = None
    if is_state(doc):
        return doc
    aside = f"{path}.damaged-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')}"
    try:
        os.replace(path, aside)
    except OSError:
        aside = path
    kept = newest_kept(user)
    if kept and aside != path:  # never over the only copy of what couldn't be read
        write_json(path, kept)
    sys.stderr.write(f"{user}: state.json can't be read; kept as {os.path.basename(aside)}, "
                     f"and version {kept['version'] if kept else 0} put in its place\n")
    return kept or {"version": 0, "data": {}}


def nested_within(value, limit):
    """Whether no list or object in [value] sits more than [limit] deep, the outermost being 1.
    Walked with a list of its own, not by recursion, so any depth is measured without a stack."""
    todo = [(value, 1)] if isinstance(value, (dict, list)) else []
    while todo:
        value, depth = todo.pop()
        if depth > limit:
            return False
        for v in value.values() if isinstance(value, dict) else value:
            if isinstance(v, (dict, list)):
                todo.append((v, depth + 1))
    return True


def write_json(path, doc):
    # json.dumps, not json.dump: dump writes through the encoder written in Python, several times
    # slower than dumps' for a big copy, and every change now writes the copy.
    write_bytes(path, json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode())


def write_bytes(path, raw):
    """[raw] as the file [path], whole or not at all, through a new file that takes its place."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(raw)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def write_state(user, doc, body):
    """The user's copy, [doc], as state.json, with [body] its data already written as JSON: a big
    wallet is turned into text once for its hash and its file. Its head is known from here on, so
    the devices listening are answered without reading it all back. Under `lock`."""
    meta = {k: v for k, v in doc.items() if k != "data"}
    text = json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode()
    write_bytes(user_dir(user, "state.json"), text[:-1] + b',"data":' + body + b"}")
    heads[user] = (state_stamp(user), head_of(doc))


def filed_number(name):
    """A history/ file's name as numbers, "12-2.json" as (12, 2), to sort by."""
    return tuple(int(part) for part in name[:-5].split("-"))


def copy_key(doc):
    """What tells two kept copies apart. The version number alone doesn't: once the copy here is
    put back from an older one, the same numbers come round again for other copies."""
    return (doc.get("version"), *(str(doc.get(k, "")) for k in ("tag", "updated", "sha256")))


def history_path(history, cur):
    """Where [cur] is filed: <version>.json, unless that holds another copy with the same number,
    then <version>-2.json, -3 and so on. Written over, the other copy was lost."""
    path = os.path.join(history, f"{cur['version']}.json")
    n = 1
    while os.path.exists(path):
        doc = read_doc(path)
        if is_state(doc) and copy_key(doc) == copy_key(cur):
            break
        n += 1
        path = os.path.join(history, f"{cur['version']}-{n}.json")
    return path


def keep_old(user, cur):
    """Files away the copy a write is about to replace, and drops what's past keeping."""
    if not cur.get("version"):
        return
    history = user_dir(user, "history")
    # The file as it is, when it is one written here (its version comes first): the same as [cur]
    # written out again, for a fraction of the time.
    with open(user_dir(user, "state.json"), "rb") as f:
        raw = f.read()
    if not raw.startswith(b'{"version":%d,' % cur["version"]):
        raw = json.dumps(cur, ensure_ascii=False, separators=(",", ":")).encode()
    write_bytes(history_path(history, cur), raw)
    # The oldest filed go, not the lowest numbers: once state.json is put back from an older copy
    # the numbers go backwards, and the copy just filed was the lowest, so it went at once.
    names = [n for n in os.listdir(history) if n.endswith(".json") and HISTORY_ID.fullmatch(n[:-5])]
    names.sort(key=lambda n: (os.stat(os.path.join(history, n)).st_mtime_ns, filed_number(n)))
    for n in names[:-KEEP_VERSIONS]:
        os.remove(os.path.join(history, n))

    daily = user_dir(user, "daily")
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if not os.path.exists(os.path.join(daily, f"{day}.json")):
        write_bytes(os.path.join(daily, f"{day}.json"), raw)
    days = sorted(n for n in os.listdir(daily) if re.fullmatch(r"\d{4}-\d{2}-\d{2}\.json", n))
    for n in days[:-KEEP_DAYS]:
        os.remove(os.path.join(daily, n))


def bills_of(doc):
    data = (doc or {}).get("data")
    bills = data.get("bills") if isinstance(data, dict) else None
    return bills if isinstance(bills, list) else []


def photos_named(doc):
    return {b["photo"] for b in bills_of(doc) if isinstance(b, dict) and isinstance(b.get("photo"), str)}


def facts_of(user, folder, name, held):
    """What the list of earlier copies and the photo sweep want of one: {"key": copy_key, "entry": its
    line in the list, "photos": those it names}, or None for one that can't be read. A kept copy is
    never written again, so it is read once and known by its file's stamp from then on. Read every
    time, the 80 of them took a phone's processor the better part of a minute, with every device
    waiting on `lock` meanwhile."""
    path = os.path.join(folder, name)
    try:
        st = os.stat(path)
    except OSError:
        return None
    stamp = (st.st_ino, st.st_mtime_ns, st.st_size)
    hit = kept_facts.get(user, {}).get(path)
    if not hit or hit[0] != stamp:
        doc = read_doc(path)
        facts = None
        if is_state(doc):
            facts = {
                "key": copy_key(doc),
                "photos": photos_named(doc),
                "entry": {
                    "id": name[:-5],
                    "version": doc["version"],
                    "updated": doc.get("updated", ""),
                    "by": doc.get("by", ""),
                    "bills": len(bills_of(doc)),
                    # With its version, names the copy a device last had (a phone updating from 1.7.2).
                    "tag": doc.get("tag", ""),
                },
            }
        hit = (stamp, facts)
    held[path] = hit
    return hit[1]


def kept_copies(user):
    """The facts of every copy in daily/, then history/ (facts_of). What has gone is forgotten."""
    held, found = {}, []
    for sub, pattern in (("daily", DAILY_ID), ("history", HISTORY_ID)):
        folder = user_dir(user, sub)
        for n in os.listdir(folder) if os.path.isdir(folder) else ():
            if n.endswith(".json") and pattern.fullmatch(n[:-5]):
                facts = facts_of(user, folder, n, held)
                if facts:
                    found.append(facts)
    kept_facts[user] = held
    return found


def earlier_copies(user):
    """What's kept, newest written first. A copy in both folders is listed once, by its history
    name, since that's the one that goes first and its daily twin is still there when it does. Told
    apart by more than their number (copy_key): after a rollback a copy with the number of another
    was left out of the list."""
    found = {facts["key"]: facts["entry"] for facts in kept_copies(user)}
    return sorted(found.values(), key=lambda e: (str(e["updated"]), e["version"]), reverse=True)


def earlier_path(user, name):
    if HISTORY_ID.fullmatch(name):
        return user_dir(user, "history", f"{name}.json")
    if DAILY_ID.fullmatch(name):
        return user_dir(user, "daily", f"{name}.json")
    return None


def prune_photos(user, force=False):
    """Deletes the photos that no kept copy names (and that aren't brand new)."""
    if not force and time.monotonic() - pruned.get(user, -PRUNE_EVERY_S) < PRUNE_EVERY_S:
        return
    pruned[user] = time.monotonic()
    folder = user_dir(user, "photos")
    if not os.path.isdir(folder) or not os.listdir(folder):
        return
    kept_copies(user)  # read before the lock is taken, so that under it only what is new since is
    with lock:
        named = photos_named(read_state(user)).union(*(facts["photos"] for facts in kept_copies(user)))
    now = time.time()
    with photo_lock:
        for n in os.listdir(folder):
            path = os.path.join(folder, n)
            try:
                if n not in named and now - os.stat(path).st_mtime > PHOTO_GRACE_S:
                    os.remove(path)
            except OSError:
                pass


def not_json_number(name):
    raise ValueError(f"{name} is no number JSON has")


def as_kept(value):
    """[value] as the text it is kept as. ValueError for what can't be written, or not so that every
    device can read it back: half a character (an emoji cut in two), a number such as 1e999."""
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def etag_version(header):
    return (header or "").strip().removeprefix("W/").strip('"')


def doc_headers(doc):
    return {
        "ETag": f'"{doc["version"]}"',
        "X-Content-SHA256": doc.get("sha256", ""),
        "X-Updated": doc.get("updated", ""),
        "X-Tag": doc.get("tag", ""),
    }


def same_copy(doc, tag):
    """Whether the copy a phone names by its X-Base-Tag is this one, as far as the tags can tell."""
    here = doc.get("tag", "")
    return not tag or not here or tag == here


def base_tag(handler):
    return (handler.headers.get("X-Base-Tag") or "").strip()


# ---- sync by changes --------------------------------------------------------------------------
# A device sends only what it changed (POST /changes) and hears of other devices' changes as they
# come (GET /changes, held open until there are some). The whole copy is still kept here, as
# xrnhub reads it and earlier copies are whole copies; beside it a log says what each version
# changed, so changes made on two devices at once both stay: to other rows, to other fields of one
# row, and to one field the later one. docs/feature-spec.md, "Sync", is the protocol.

MISSING = object()
# The fields that name a row, per table, as the phone's tables are keyed. Any other table's by id.
ROW_KEYS = {
    "rates": ("code",),
    "billTags": ("billId", "tagId"),
    "billParts": ("billId", "categoryId"),
    "billShares": ("billId", "accountId"),
    "valuations": ("holdingId", "epochDay"),
    "prices": ("symbol", "epochDay"),
}
# What a row's delete does to the rows naming it, as the phone does it (Repository: deleteLedger,
# deleteBill, deleteTag, deleteAccount, the category's delete, deleteChecklist, deletePlan) and as
# the new tables belong to theirs: parent table -> [(child table, the child's field holding the
# parent's id, DELETE the child or DETACH it, setting the field to null)]. A device sends these
# changes with the delete; the server makes those it didn't know of (rows made meanwhile
# elsewhere), drops a row made for a parent that isn't here, and detaches one made or moved to it.
DELETE, DETACH = "delete", "detach"
CASCADES = {
    "ledgers": [("bills", "ledgerId", DELETE), ("recurring", "ledgerId", DELETE)],
    "bills": [("billTags", "billId", DELETE), ("billParts", "billId", DELETE), ("billShares", "billId", DELETE)],
    "tags": [("billTags", "tagId", DELETE)],
    "categories": [("categories", "parentId", DELETE), ("budgets", "categoryId", DELETE)],
    "accounts": [("adjustments", "accountId", DELETE), ("billShares", "accountId", DELETE), ("bills", "accountId", DETACH), ("bills", "toAccountId", DETACH)],
    "checklists": [("checklistItems", "checklistId", DELETE)],
    "plans": [("deposits", "planId", DELETE)],
    "holdings": [("lots", "holdingId", DELETE), ("valuations", "holdingId", DELETE)],
}
PARENTS = {}  # child table -> [(field, parent table, DELETE or DETACH)]
for _parent, _children in CASCADES.items():
    for _child, _field, _action in _children:
        PARENTS.setdefault(_child, []).append((_field, _parent, _action))
TABLE_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,63}")
RATE_CODE = re.compile(r"[A-Za-z]{3}")  # a currency's code
NOT_TABLES = ("settings", "version", "photos")  # keys of a copy that hold no rows
LOG_FILE = re.compile(r"\d{4}-\d{2}-\d{2}\.jsonl")
LOG_KEEP_DAYS = 30
LOG_KEEP_VERSIONS = 20000
LOG_TRIM_STEP = 1000  # the log is cut back to LOG_KEEP_VERSIONS once it is this many past it
LOG_CACHE = 16  # the newest entries, kept in memory for the devices listening
WAIT_MAX_S = 25
# Changes since a device's version past this size are more to send than the copy itself: it is
# told to read /state instead (410).
ANSWER_MAX_BYTES = 4 * 1024 * 1024
clock = time.time  # the wall clock the log and the daily fetches read; tests set their own

logs = {}  # user -> ChangeLog, under `lock`
heads = {}  # user -> (state.json's stamp, {"version", "tag", "base"}), under `lock`
listen_lock = threading.Lock()
listeners = {}  # user -> Listeners
prices_due_lock = threading.Lock()
prices_due = set()  # users whose holdings changed since the daily job last looked


class Refused(Exception):
    """A request that changes nothing: its status and a short reason."""

    def __init__(self, status, reason):
        super().__init__(reason)
        self.status, self.reason = status, reason


def now_ms():
    return int(clock() * 1000)


def utc_day(seconds):
    return time.strftime("%Y-%m-%d", time.gmtime(seconds))


def key_fields(table):
    return ROW_KEYS.get(table, ("id",))


def is_key_value(value):
    return isinstance(value, str) or (isinstance(value, int) and not isinstance(value, bool))


def key_of_id(table, ident):
    """A change's `id` as the tuple of its key's values, or None when it can't name a row of
    [table]: a bare value for a table keyed by one field (an id, a rate's code), an object of the
    fields for one keyed by two ({"billId": 7, "tagId": 2})."""
    fields = key_fields(table)
    if isinstance(ident, dict):
        if set(ident) != set(fields):
            return None
        values = tuple(ident[f] for f in fields)
    elif len(fields) == 1:
        values = (ident,)
    else:
        return None
    return values if all(is_key_value(v) for v in values) else None


def id_of_key(table, key):
    """The `id` a change names a row by, from its key: as key_of_id reads it."""
    fields = key_fields(table)
    return key[0] if len(fields) == 1 else dict(zip(fields, key))


def key_of_row(table, row):
    if not isinstance(row, dict):
        return None
    values = tuple(row.get(f) for f in key_fields(table))
    return values if all(is_key_value(v) for v in values) else None


def sort_key(key):
    """Rows in the order the phone writes them (Repository.document()): by their key, numbers as
    numbers."""
    return tuple((0, v, "") if isinstance(v, int) else (1, 0, v) for v in key)


def same(a, b):
    """Whether two JSON values are the same: true isn't 1, and 1.0 is 1."""
    if isinstance(a, bool) or isinstance(b, bool) or a is None or b is None:
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, (dict, list)) or isinstance(b, (dict, list)):
        return type(a) is type(b) and json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)
    return type(a) is type(b) and a == b


def rows_by_key(table, rows):
    """{key: row} for a list of rows, or None when one has no key or two share one."""
    if not isinstance(rows, list):
        return None
    found = {}
    for row in rows:
        key = key_of_row(table, row)
        if key is None or key in found:
            return None
        found[key] = row
    return found


def read_settings(value):
    """A copy's settings, a JSON object written as a string, or None when it isn't one."""
    if value is MISSING or value is None:
        return {}
    try:
        found = json.loads(value) if isinstance(value, str) else None
    except (ValueError, RecursionError):
        return None
    return found if isinstance(found, dict) else None


def write_settings(settings):
    return json.dumps(settings, ensure_ascii=False, separators=(",", ":"))


def base_currency(data):
    """The wallet's base currency, as its settings name it; the phone's own default without one."""
    settings = read_settings(data.get("settings", MISSING)) if isinstance(data, dict) else None
    code = (settings or {}).get("baseCurrency")
    return code.upper() if isinstance(code, str) and RATE_CODE.fullmatch(code) else "AUD"


def checked_changes(changes, at_now):
    """A POST's changes, checked, as tuples merge() takes; Refused(400) for the first that isn't
    one, so nothing of a request is applied unless all of it can be. A change's `at` (when it was
    made, in ms since 1970) can't be later than now; without one it is now."""
    if not isinstance(changes, list):
        raise Refused(400, "changes must be a list")
    out = []
    for n, change in enumerate(changes):
        def bad(why):
            return Refused(400, f"change {n}: {why}")

        if not isinstance(change, dict):
            raise bad("not an object")
        at = change.get("at", at_now)
        if isinstance(at, bool) or not isinstance(at, (int, float)) or at != at:
            raise bad("at must be a number of milliseconds")
        at = int(min(max(at, 0), at_now))
        if "settings" in change:
            if not isinstance(change["settings"], dict) or "table" in change:
                raise bad("settings must be an object of keys and values")
            out.append(("settings", change["settings"], at))
            continue
        table = change.get("table")
        if not isinstance(table, str) or not TABLE_NAME.fullmatch(table) or table in NOT_TABLES:
            raise bad("no such table")
        key = key_of_id(table, change.get("id"))
        if key is None:
            fields = key_fields(table)
            raise bad(f"id must be {'an object of ' + ' and '.join(fields) if len(fields) > 1 else 'its ' + fields[0]}")
        if change.get("delete") is True:
            if "set" in change:
                raise bad("a delete sets nothing")
            out.append(("delete", table, key, at))
            continue
        values = change.get("set")
        if not isinstance(values, dict):
            raise bad("set must be an object of fields, or delete true")
        for field, value in zip(key_fields(table), key):
            if field in values and not same(values[field], value):
                raise bad(f"{field} names the row, so it can't change")
        new = change.get("new", False)
        if not isinstance(new, bool):
            raise bad("new must be true or false")
        out.append(("set", table, key, values, new, at))
    return out


class Since:
    """What the log's entries after a device's version changed, for merge() to hold its changes
    against: when each field and setting was last set, the rows deleted, the tables replaced whole."""

    def __init__(self, entries):
        self.fields = {}  # (table, key) -> {field: at}
        self.deleted = {}  # (table, key) -> at
        self.tables = {}  # table -> at
        self.settings = {}  # key -> at; "" for the settings replaced whole

        def later(found, name, at):
            found[name] = max(found.get(name, at), at)

        for entry in entries:
            for change in entry.get("changes", ()):
                at = change.get("at", entry.get("at", 0))
                if "settings" in change:
                    for name in change["settings"]:
                        later(self.settings, name, at)
                elif "top" in change:
                    for name in change["top"]:
                        later(self.settings if name == "settings" else self.tables, "" if name == "settings" else name, at)
                elif "table" in change:
                    key = key_of_id(change["table"], change.get("id"))
                    if key is None:
                        continue
                    if change.get("delete"):
                        later(self.deleted, (change["table"], key), at)
                    else:
                        fields = self.fields.setdefault((change["table"], key), {})
                        for name in change.get("set", ()):
                            later(fields, name, at)

    def field_later(self, table, key, name, at):
        return self.fields.get((table, key), {}).get(name, -1) > at

    def deleted_since(self, table, key, at=-1):
        """Whether the row was deleted (or its table replaced whole) after [at]."""
        return self.deleted.get((table, key), -1) > at or self.tables.get(table, -1) > at

    def setting_later(self, name, at):
        return max(self.settings.get(name, -1), self.settings.get("", -1)) > at


class Table:
    """One table of a copy, its rows found by key. Rows are copied before they change, so the copy
    read stays as it was (it is filed as an earlier copy once the new one is written)."""

    def __init__(self, name, rows):
        found = rows_by_key(name, rows)
        if found is None:
            raise Refused(409, f"{name} can't be changed row by row here; send a whole copy")
        self.name, self.rows, self.changed = name, found, False

    def get(self, key):
        return self.rows.get(key)

    def put(self, key, row):
        self.rows[key] = row
        self.changed = True

    def remove(self, key):
        self.changed = True
        return self.rows.pop(key, None) is not None

    def written(self):
        return [self.rows[k] for k in sorted(self.rows, key=sort_key)]


def merge(data, checked, since, at_now, copy_version=None):
    """[checked] applied in order to [data], a copy's data, against [since]. Returns the new data
    (data itself is left as it was), what the device is told of each change as it now stands
    (applied), the rows it edited that were deleted meanwhile (gone), and the changes as made, for
    the log (logged).

    A field (or setting) another change set after this one was made keeps that change's value. An
    edit of a row that isn't here (deleted meanwhile) is dropped and named in gone; a row sent as
    new is too when it was deleted after it was made, but not when deleted before (a tag put back
    on a bill). So is a row made for a parent that isn't here (CASCADES). A delete always stands,
    and takes the rows that belong to the row deleted."""
    tables = {}
    applied, gone, logged = [], [], []
    touched = []  # (table, key, id, at, the fields sent) of each row made or edited
    settings, settings_changed = None, False

    def table(name):
        if name not in tables:
            rows = data.get(name, MISSING)
            if rows is not MISSING and not isinstance(rows, list):
                raise Refused(409, f"{name} isn't a table here")
            tables[name] = Table(name, [] if rows is MISSING else rows)
        return tables[name]

    for change in checked:
        kind = change[0]
        if kind == "settings":
            _, values, at = change
            if settings is None:
                settings = read_settings(data.get("settings", MISSING))
                if settings is None:
                    raise Refused(409, "the settings here can't be read; send a whole copy")
                settings = dict(settings)
            kept = {}
            for name, value in values.items():
                if since.setting_later(name, at):
                    continue
                if value is None:
                    if name in settings:
                        del settings[name]
                        kept[name] = None
                elif not same(settings.get(name, MISSING), value):
                    settings[name] = value
                    kept[name] = value
            applied.append({"settings": {name: settings.get(name) for name in values}})
            if kept:
                settings_changed = True
                logged.append({"settings": kept, "at": at})
            continue
        name, key = change[1], change[2]
        rows = table(name)
        ident = id_of_key(name, key)
        if kind == "delete":
            # Logged even for a row already gone: a row made before it, sent after it, stays gone.
            rows.remove(key)
            logged.append({"table": name, "id": ident, "delete": True, "at": change[3]})
            applied.append({"table": name, "id": ident, "delete": True})
            continue
        _, _, _, values, new, at = change
        row = rows.get(key)
        if row is None:
            # Only a row sent as new is made: an edit of one that isn't here would make a row of
            # a few fields, which the phone can't read.
            if not new or since.deleted_since(name, key, at):
                gone.append({"table": name, "id": ident})
                continue
            row = dict(zip(key_fields(name), key))
            row.update(values)
            row.update(zip(key_fields(name), key))
            rows.put(key, row)
            entry = {"table": name, "id": ident, "set": dict(row), "new": True, "at": at}
            told = {"table": name, "id": ident, "set": dict(row), "new": True}
            logged.append(entry)
            applied.append(told)
            touched.append((name, key, ident, at, row.keys(), True))
            continue
        kept = {}
        for field, value in values.items():
            if field in key_fields(name) or since.field_later(name, key, field, at):
                continue
            if not same(row.get(field, MISSING), value):
                kept[field] = value
        if kept:
            row = {**row, **kept}
            rows.put(key, row)
            logged.append({"table": name, "id": ident, "set": kept, "at": at})
            touched.append((name, key, ident, at, kept.keys(), False))
        applied.append({"table": name, "id": ident, "set": {f: row.get(f) for f in values}})

    def missing(parent, ident):
        try:
            return table(parent).get((ident,)) is None
        except Refused:
            return False  # not a table here: nothing to hold the row to

    # A row made for a parent that isn't here (deleted meanwhile) goes, a tag for a bill say, and
    # the rows made for it in turn; a field naming an account that isn't here is cleared.
    dropped = True
    while dropped:
        dropped = False
        for name, key, ident, at, fields, new in touched:
            row = tables[name].get(key)
            for field, parent, action in PARENTS.get(name, ()):
                if row is None or field not in fields or not is_key_value(row.get(field)) or not missing(parent, row[field]):
                    continue
                if action == DETACH:
                    row = {**row, field: None}
                    tables[name].put(key, row)
                    logged.append({"table": name, "id": ident, "set": {field: None}, "at": at})
                    applied.append({"table": name, "id": ident, "set": {field: None}})
                elif new:
                    tables[name].remove(key)
                    same_row = lambda c: c.get("table") == name and c.get("id") == ident  # noqa: E731
                    logged[:] = [c for c in logged if not same_row(c)]
                    applied[:] = [c for c in applied if not same_row(c)]
                    gone.append({"table": name, "id": ident})
                    row, dropped = None, True

    # What the deletes here do to the rows naming them, those the device didn't know of.
    deleted = {}  # parent table -> {id: at}
    for c in logged:
        if c.get("delete") and c["table"] in CASCADES:
            deleted.setdefault(c["table"], {})[c["id"]] = c["at"]
    while deleted:
        then = {}
        for parent, ids in deleted.items():
            for child, field, action in CASCADES.get(parent, ()):
                if child not in data and child not in tables:
                    continue
                try:
                    rows = table(child)
                except Refused:
                    continue
                for key, row in list(rows.rows.items()):
                    if not is_key_value(row.get(field)) or row[field] not in ids or rows.get(key) is None:
                        continue
                    ident, at = id_of_key(child, key), ids[row[field]]
                    if action == DETACH:
                        rows.put(key, {**row, field: None})
                        logged.append({"table": child, "id": ident, "set": {field: None}, "at": at})
                        applied.append({"table": child, "id": ident, "set": {field: None}})
                    else:
                        rows.remove(key)
                        logged.append({"table": child, "id": ident, "delete": True, "at": at})
                        applied.append({"table": child, "id": ident, "delete": True})
                        if child in CASCADES:
                            then.setdefault(child, {})[ident] = at
        deleted = then

    out = dict(data)
    for name, rows in tables.items():
        if rows.changed and (rows.rows or name in data):  # a table only to drop a row from isn't made
            out[name] = rows.written()
    if settings_changed:
        out["settings"] = write_settings(settings)
    held = data.get("version")
    if copy_version is not None and copy_version > (held if type(held) is int else 0):
        out["version"] = copy_version
        logged.append({"top": {"version": copy_version}, "at": at_now})
        applied.append({"top": {"version": copy_version}})
    return out, applied, gone, logged


def diff(old, new, at):
    """The changes that make copy [old] into [new], for a whole copy put over another (an older
    app, a restore): rows by key, settings key by key. What can't be compared row by row (a list
    whose rows have no key, the copy's version) is a `top` change that replaces that key whole."""
    out = []
    for name in [*new, *(k for k in old if k not in new)]:
        a, b = old.get(name, MISSING), new.get(name, MISSING)
        if name == "settings" and isinstance(a, str) and isinstance(b, str):
            if a == b:
                continue
            was, now = read_settings(a), read_settings(b)
            if was is not None and now is not None:
                changed = {k: v for k, v in now.items() if not same(was.get(k, MISSING), v)}
                changed.update({k: None for k in was if k not in now})
                if changed:
                    out.append({"settings": changed, "at": at})
                continue
        elif name not in NOT_TABLES and (a is MISSING or isinstance(a, list)) and (b is MISSING or isinstance(b, list)):
            was = rows_by_key(name, [] if a is MISSING else a)
            now = rows_by_key(name, [] if b is MISSING else b)
            if was is not None and now is not None:
                if b is MISSING:
                    out.append({"top": {name: None}, "at": at})
                    continue
                if a is MISSING and not b:
                    out.append({"top": {name: []}, "at": at})
                    continue
                for key, row in now.items():
                    before = was.get(key)
                    ident = id_of_key(name, key)
                    if before is None:
                        out.append({"table": name, "id": ident, "set": row, "new": True, "at": at})
                        continue
                    changed = {f: v for f, v in row.items() if not same(before.get(f, MISSING), v)}
                    changed.update({f: None for f in before if f not in row})
                    if changed:
                        out.append({"table": name, "id": ident, "set": changed, "at": at})
                out.extend({"table": name, "id": id_of_key(name, key), "delete": True, "at": at}
                           for key in was if key not in now)
                continue
        if not same(a, b):
            out.append({"top": {name: None if b is MISSING else b}, "at": at})
    return out


def older_app(held, sent):
    """Whether [sent], a whole copy or the copyVersion of a device's changes, comes from an app older
    than the copy [held], once that is version 4 or later. Such an app drops what it doesn't know as
    it writes (version 4's tables, version 5's archived ledgers) and misreads the copy meanwhile."""
    def version(doc):
        v = doc.get("version") if isinstance(doc, dict) else doc
        return v if type(v) is int else 0
    return version(held) >= 4 and version(sent) < version(held)


def touches_holdings(changes):
    """Whether changes name holdings or their lots, so the daily job looks for new symbols."""
    return any(c.get("table") in ("holdings", "lots") or set(c.get("top", ())) & {"holdings", "lots"}
               for c in changes)


class ChangeLog:
    """What each version of one user's copy changed: changes/<day>.jsonl beside history/, a JSON line
    a version, {"v", "tag", "prev", "at", "by", "changes"}, prev being the tag of the copy it was
    made on. Versions run on without a gap from the oldest kept to the copy's own, so a device that
    has a version between the two can be told what came after it. The last LOG_KEEP_DAYS days are
    kept, and no more than the newest LOG_KEEP_VERSIONS. Under `lock`."""

    def __init__(self, folder):
        self.folder = folder
        self.index = []  # [v, tag, prev, at, file name, offset, length] for each kept entry, oldest first
        self.cache = {}  # v -> entry, for the newest LOG_CACHE
        self.load()

    def load(self):
        names = sorted(n for n in os.listdir(self.folder) if LOG_FILE.fullmatch(n)) if os.path.isdir(self.folder) else []
        index, broken = [], False
        for name in names:
            offset = 0
            with open(os.path.join(self.folder, name), "rb") as f:
                for line in f:
                    try:
                        e = json.loads(line)
                        meta = [e["v"], e["tag"], e["prev"], e["at"], name, offset, len(line)]
                        ok = line.endswith(b"\n") and type(meta[0]) is int and isinstance(meta[1], str) \
                            and isinstance(meta[2], str) and isinstance(meta[3], int)
                    except (ValueError, KeyError, TypeError, RecursionError):
                        ok = False
                    if not ok or (index and (meta[0] != index[-1][0] + 1 or meta[2] != index[-1][1])):
                        broken = True
                        break
                    index.append(meta)
                    offset += len(line)
            if broken:
                break
        self.index = index
        if broken:
            # A line cut short by a power cut, or files put back by hand: what came after can't be
            # told apart from what didn't, so the log starts again and devices read /state once.
            sys.stderr.write(f"{self.folder}: the change log can't be read through, so it starts again\n")
            self.cut()

    def cut(self):
        """Forgets every entry: the log starts again at the copy as it is now."""
        for name in {m[4] for m in self.index} | ({n for n in os.listdir(self.folder) if LOG_FILE.fullmatch(n)}
                                                 if os.path.isdir(self.folder) else set()):
            try:
                os.remove(os.path.join(self.folder, name))
            except FileNotFoundError:
                pass
        self.index, self.cache = [], {}

    def align(self, cur):
        """Cuts the log when it doesn't lead to [cur], the copy here: state.json put back from an
        older copy, or a write whose entry never made it to the log."""
        if self.index and (self.index[-1][0], self.index[-1][1]) != (cur["version"], cur.get("tag", "")):
            self.cut()

    def floor(self, cur):
        """The oldest version the log can say what came after: (version, tag)."""
        if self.index:
            return self.index[0][0] - 1, self.index[0][2]
        return cur["version"], cur.get("tag", "")

    def reaches(self, version, tag, cur):
        """Whether the log can say what came after a device's [version], of tag [tag] (when it sends
        one): it is between the oldest kept and [cur], and on the same line as [cur]."""
        oldest, oldest_tag = self.floor(cur)
        if type(version) is not int or not oldest <= version <= cur["version"]:
            return False
        if version == cur["version"]:
            here = cur.get("tag", "")
        elif version == oldest:
            here = oldest_tag
        else:
            here = self.index[version - self.index[0][0]][1]
        return not tag or not here or tag == here

    def made_after(self, at):
        """The version before the oldest kept entry written after [at] (ms): the entries from there on
        hold every change made after it. The newest version when none is."""
        found = len(self.index)
        while found and self.index[found - 1][3] > at:
            found -= 1
        if found == len(self.index):
            return self.index[-1][0] if self.index else 0
        return self.index[found][0] - 1

    def bytes_after(self, version):
        if not self.index or version >= self.index[-1][0]:
            return 0
        return sum(m[6] for m in self.index[max(version + 1 - self.index[0][0], 0):])

    def after(self, version):
        """The entries after [version], oldest first. Only for a version reaches() takes."""
        if not self.index or version >= self.index[-1][0]:
            return []
        out, files = [], {}
        try:
            for m in self.index[max(version + 1 - self.index[0][0], 0):]:
                entry = self.cache.get(m[0])
                if entry is None:
                    f = files.get(m[4])
                    if f is None:
                        f = files[m[4]] = open(os.path.join(self.folder, m[4]), "rb")
                    f.seek(m[5])
                    entry = json.loads(f.read(m[6]))
                out.append(entry)
        finally:
            for f in files.values():
                f.close()
        return out

    def append(self, entry):
        """Adds the entry for the version just written, and drops what is past keeping."""
        os.makedirs(self.folder, mode=0o700, exist_ok=True)
        # Never into a day before the newest file's, so the files' order stays the versions'.
        day = max(utc_day(entry["at"] / 1000), self.index[-1][4][:10] if self.index else "")
        name = f"{day}.jsonl"
        line = (json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
        with open(os.path.join(self.folder, name), "ab") as f:
            offset = os.fstat(f.fileno()).st_size
            f.write(line)
            f.flush()
            os.fsync(f.fileno())
        self.index.append([entry["v"], entry["tag"], entry["prev"], entry["at"], name, offset, len(line)])
        self.cache[entry["v"]] = entry
        for v in [v for v in self.cache if v <= entry["v"] - LOG_CACHE]:
            del self.cache[v]
        self.prune(entry["at"] / 1000)

    def prune(self, now):
        oldest_day = utc_day(now - LOG_KEEP_DAYS * 86400)
        drop = 0
        while drop < len(self.index) and self.index[drop][4][:10] < oldest_day:
            drop += 1
        if len(self.index) - drop > LOG_KEEP_VERSIONS + LOG_TRIM_STEP:
            drop = len(self.index) - LOG_KEEP_VERSIONS
        if not drop:
            return
        gone, self.index = self.index[:drop], self.index[drop:]
        for v in [v for v in self.cache if v <= gone[-1][0]]:
            del self.cache[v]
        kept_files = {m[4] for m in self.index}
        for name in {m[4] for m in gone} - kept_files:
            os.remove(os.path.join(self.folder, name))
        split = gone[-1][4]
        if split in kept_files:
            # The oldest file kept is written again without the lines that went.
            path = os.path.join(self.folder, split)
            cut_at = gone[-1][5] + gone[-1][6]
            with open(path, "rb") as f:
                f.seek(cut_at)
                rest = f.read()
            tmp = f"{path}.tmp"
            with open(tmp, "wb") as f:
                f.write(rest)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, path)
            for m in self.index:
                if m[4] == split:
                    m[5] -= cut_at


def change_log(user):
    """The user's change log. Under `lock`."""
    found = logs.get(user)
    folder = user_dir(user, "changes")
    if found is None or found.folder != folder:
        found = logs[user] = ChangeLog(folder)
    return found


def flat(entries):
    """The log's entries as the list of changes a device applies, each with its version and device."""
    return [{"version": e["v"], "by": e.get("by", ""), **c} for e in entries for c in e.get("changes", ())]


def state_stamp(user):
    try:
        st = os.stat(user_dir(user, "state.json"))
        return st.st_ino, st.st_mtime_ns, st.st_size
    except OSError:
        return None


def head_of(doc):
    return {"version": doc["version"], "tag": doc.get("tag", ""), "base": base_currency(doc.get("data"))}


def head(user):
    """The copy's version, tag and base currency, read again only once state.json has been changed
    by something other than write_state. Under `lock`."""
    stamp = state_stamp(user)
    hit = heads.get(user)
    if hit and stamp is not None and hit[0] == stamp:
        return hit[1]
    found = head_of(read_state(user))
    heads[user] = (state_stamp(user), found)
    return found


def changes_since(user, version, tag):
    """For GET /changes: ("gone", head) when the log can't say what came after [version], ("none",
    head) when nothing has, else ("some", head, the changes). Under `lock`."""
    cur = head(user)
    log = change_log(user)
    log.align(cur)
    if not log.reaches(version, tag, cur) or log.bytes_after(version) > ANSWER_MAX_BYTES:
        return "gone", cur, None
    if version == cur["version"]:
        return "none", cur, None
    return "some", cur, flat(log.after(version))


def apply_changes(user, base, tag, checked, device, copy_version=None):
    """POST /changes, and the daily job's prices: [checked] merged into the newest copy against what
    changed since [base] (None: the copy as it is), and written as one new version when anything
    changed. Returns the answer, {version, tag, applied, gone, others}, or raises Refused."""
    at = now_ms()
    with lock:
        cur = read_state(user)
        if not cur["version"]:
            raise Refused(409, "there is no copy here yet: put a whole one first")
        data = cur.get("data")
        if not isinstance(data, dict):
            raise Refused(409, "the copy here can't be changed row by row; send a whole copy")
        if copy_version is not None and older_app(data, copy_version):
            # As for a whole copy: a 2.0 phone (copy version 4) reads a version 5 copy's ledgers
            # without `archived`, so it would record bills for an archived ledger's rules and move
            # bills into one. Nothing of it is kept; its changes wait on it until it is updated.
            raise Refused(409, "the copy here was made by a newer version of the app: update this one")
        log = change_log(user)
        log.align(cur)
        if base is None:
            base, tag = cur["version"], cur.get("tag", "")
        if not log.reaches(base, tag, cur) or log.bytes_after(base) > ANSWER_MAX_BYTES:
            raise Refused(410, "the changes since that version aren't kept here; read /state")
        since = log.after(base)
        # Held against every change made after the earliest of these, also one the device has had
        # since, as an edit waiting on it while it heard of a later one is still the older edit.
        start = min(base, log.made_after(min((c[-1] for c in checked), default=at)))
        window = since if start >= base else log.after(start)
        data, applied, gone, logged = merge(data, checked, Since(window), at, copy_version)
        doc = cur
        if logged:
            body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
            keep_old(user, cur)
            doc = {
                "version": cur["version"] + 1,
                "tag": secrets.token_hex(8),
                "trail": [t for t in cur.get("trail", []) + [cur.get("tag", "")] if t][-KEEP_TAGS:],
                "updated": datetime.now(timezone.utc).isoformat(),
                "by": device,
                "sha256": hashlib.sha256(body).hexdigest(),
                "data": data,
            }
            write_state(user, doc, body)
            log.append({"v": doc["version"], "tag": doc["tag"], "prev": cur.get("tag", ""), "at": at,
                        "by": device, "changes": logged})
    if logged:
        wake(user)
        if touches_holdings(logged):
            want_prices(user)
    return {"version": doc["version"], "tag": doc.get("tag", ""), "applied": applied, "gone": gone,
            "others": flat(since)}


def log_whole_copy(user, cur, doc, device):
    """A whole copy [doc] written over [cur], logged as the changes between them. Under `lock`,
    after state.json is written. The first copy over none isn't: a device with nothing reads it."""
    log = change_log(user)
    log.align(cur)
    if not cur["version"]:
        log.cut()
        return []
    old = cur.get("data") if isinstance(cur.get("data"), dict) else {}
    at = now_ms()
    changes = diff(old, doc["data"], at)
    log.append({"v": doc["version"], "tag": doc["tag"], "prev": cur.get("tag", ""), "at": at, "by": device,
                "changes": changes})
    return changes


class Listeners:
    """The devices waiting on GET /changes for one user: woken by each write."""

    def __init__(self):
        self.ready = threading.Condition()
        self.writes = 0


def listeners_of(user):
    with listen_lock:
        return listeners.setdefault(user, Listeners())


def wake(user):
    found = listeners_of(user)
    with found.ready:
        found.writes += 1
        found.ready.notify_all()


def want_prices(user):
    with prices_due_lock:
        prices_due.add(user)


# ---- each day's exchange rates and prices -----------------------------------------------------
# One thread, once a day: the day's exchange rates against the US dollar, kept a small file a day
# in <data>/rates/ for every user (rates aren't personal), with past days filled from RATES_FROM
# a few at a time; and the closing prices of the symbols each wallet holds, written into that
# wallet's copy as changes made by "server". No outside source is asked more than once a second,
# and a symbol none of them knows is tried again the next day.

DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
# A symbol as Yahoo Finance writes it: VAS.AX, AAPL, BTC-AUD, ^GSPC, AUDUSD=X.
SYMBOL = re.compile(r"[A-Za-z0-9.\-^=]{1,20}")
RATES_FROM = "2024-03-02"  # the first day the daily currency files were published
USER_AGENT = "xrnwal"  # all an outside source is told about who asks
FETCH_GAP_S = 1.0  # between two requests to one source
FETCH_TIMEOUT_S = 20
FETCH_MAX = 4 * 1024 * 1024
DAILY_IDLE_S = 60  # how often the job looks at the clock
BACKFILL_EVERY_S = 5  # a past day's rates at most this often
RATES_RETRY_S = 3600  # after every source failed for the day's rates
SERIES_MAX_DAYS = 3700
PRICE_DAYS_NEW = 30  # prices a holding with no lots starts with
PRICE_FILL_SLACK = 7  # days without a price at the start of a holding's history that are fine (no trading)
PRICE_REFETCH = 5  # each day the last few days are fetched again, as a close can still move
PRICED_KINDS = (0, 1)  # holdings kinds the server prices: shares and funds, crypto
CRYPTO = 1
# Currencies a source quotes in hundredths: the price is kept in the currency itself.
MINOR_UNITS = {"GBp": "GBP", "GBX": "GBP", "ZAc": "ZAR", "ILA": "ILS"}
# Stooq's names for markets Yahoo writes with a suffix; a symbol without one is American.
STOOQ_MARKETS = {"": ("us", "USD"), "DE": ("de", "EUR"), "T": ("jp", "JPY"), "HK": ("hk", "HKD")}

rates_lock = threading.Lock()
rate_files = {}  # day -> (stamp, {code: units per US dollar}), the newest read
rate_list = (None, [])  # (the folder's stamp, the days kept, sorted)
rate_columns = {}  # code -> (the folder's stamp, {day: units per US dollar}), for /rates/series
RATE_COLUMNS = 64


def cdn_url(day):
    return f"https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@{day}/v1/currencies/usd.json"


def pages_url(day):
    return f"https://{day}.currency-api.pages.dev/v1/currencies/usd.json"


ER_URL = "https://open.er-api.com/v6/latest/USD"


def yahoo_url(symbol, start, end):
    return (f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol, safe='')}"
            f"?interval=1d&period1={start}&period2={end}")


def stooq_url(symbol, start, end):
    return f"https://stooq.com/q/d/l/?s={urllib.parse.quote(symbol, safe='.')}&i=d&d1={start}&d2={end}"


def http_fetch(url):
    """An outside source's answer, or an exception. Only the User-Agent says who asks."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json, text/csv"})
    with urllib.request.urlopen(req, timeout=FETCH_TIMEOUT_S) as r:
        body = r.read(FETCH_MAX + 1)
    if len(body) > FETCH_MAX:
        raise ValueError("answer too large")
    return body


def positive(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 < value < float("inf")


def usd_rates(found):
    """{CODE: units per US dollar}, three-letter codes with a usable number only."""
    if not isinstance(found, dict):
        raise ValueError("no rates")
    rates = {k.upper(): float(v) for k, v in found.items()
             if isinstance(k, str) and RATE_CODE.fullmatch(k) and positive(v)}
    if len(rates) < 10 or rates.get("USD") != 1.0:
        raise ValueError("too few rates")
    return dict(sorted(rates.items()))


def parse_currency_api(body):
    """(day, rates) from a daily file of the currency-api package: {"date", "usd": {"aud": 1.53, ...}}."""
    found = json.loads(body)
    day = found.get("date") if isinstance(found, dict) else None
    if not valid_day(day):
        raise ValueError("no date")
    return day, usd_rates(found.get("usd"))


def parse_er_api(body):
    """(day, rates) from open.er-api.com's latest rates against the dollar, the phone's old source."""
    found = json.loads(body)
    if not isinstance(found, dict) or found.get("result") != "success" or found.get("base_code") != "USD" \
            or not positive(found.get("time_last_update_unix")):
        raise ValueError("not an answer")
    return utc_day(found["time_last_update_unix"]), usd_rates(found.get("rates"))


def rates_folder(data=None):
    return os.path.join(data or args.data, "rates")


def rate_days(data=None):
    """The days with rates kept, oldest first."""
    global rate_list
    folder = rates_folder(data)
    try:
        st = os.stat(folder)
        stamp = (folder, st.st_ino, st.st_mtime_ns)
    except OSError:
        return []
    with rates_lock:
        if rate_list[0] == stamp:
            return rate_list[1]
    days = sorted(n[:-5] for n in os.listdir(folder) if n.endswith(".json") and DAY.fullmatch(n[:-5]))
    with rates_lock:
        rate_list = (stamp, days)
    return days


def read_rates(day, data=None, keep=True):
    """{CODE: units per US dollar} on [day], as its file has them, or None."""
    path = os.path.join(rates_folder(data), f"{day}.json")
    try:
        st = os.stat(path)
    except OSError:
        return None
    stamp = (path, st.st_ino, st.st_mtime_ns, st.st_size)
    with rates_lock:
        hit = rate_files.get(day)
        if hit and hit[0] == stamp:
            return hit[1]
    found = read_doc(path)
    usd = found.get("usd") if isinstance(found, dict) else None
    if not isinstance(usd, dict):
        return None
    usd = {k: v for k, v in usd.items() if positive(v)}
    if keep:
        with rates_lock:
            rate_files[day] = (stamp, usd)
            while len(rate_files) > 64:
                del rate_files[next(iter(rate_files))]
    return usd


def rate_column(code, data=None):
    """{day: units of [code] per US dollar} on every day kept. Read from the files once and kept
    until a day's file is written, so a year's series reads two columns, not 365 files each time."""
    days = rate_days(data)
    with rates_lock:
        stamp = rate_list[0]
        hit = rate_columns.get(code)
        if hit and hit[0] == stamp:
            return hit[1]
    column = {}
    for day in days:
        usd = read_rates(day, data, keep=False) or {}
        if code in usd:
            column[day] = usd[code]
    with rates_lock:
        rate_columns.pop(code, None)
        rate_columns[code] = (stamp, column)
        while len(rate_columns) > RATE_COLUMNS:
            del rate_columns[next(iter(rate_columns))]
    return column


def rates_on(day, data=None):
    """(the day the rates are of, its rates): [day]'s, or the nearest earlier day's. None before the first."""
    days = rate_days(data)
    at = bisect_right(days, day)
    while at > 0:
        found = read_rates(days[at - 1], data)
        if found:
            return days[at - 1], found
        at -= 1
    return None


def rate_in(usd, code, base):
    """One unit of [code] in [base], as the phone's CurrencyRate has it, or None."""
    if code not in usd or base not in usd:
        return None
    return 1.0 if code == base else float(f"{usd[base] / usd[code]:.10g}")


def keep_rates(data, day, source, rates):
    """Writes a day's file. A day the phone's old source filled is taken over by the daily files,
    never the other way."""
    path = os.path.join(rates_folder(data), f"{day}.json")
    held = read_doc(path)
    if source == "er-api" and isinstance(held, dict) and held.get("source", "er-api") != "er-api":
        return
    write_json(path, {"date": day, "source": source, "usd": rates})


def price_symbol(holding):
    """(the symbol Yahoo Finance knows it by, whether it is a share), or None for a holding the
    server doesn't price. A coin alone (BTC) is priced in the holding's currency (BTC-AUD)."""
    if not isinstance(holding, dict) or holding.get("kind") not in PRICED_KINDS or isinstance(holding.get("kind"), bool):
        return None
    symbol = holding.get("symbol")
    if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol):
        return None
    asked = symbol.upper()
    if holding["kind"] == CRYPTO and "-" not in asked:
        currency = holding.get("currency")
        asked += "-" + (currency.upper() if isinstance(currency, str) and RATE_CODE.fullmatch(currency) else "USD")
    return asked, holding["kind"] != CRYPTO


def priced_holdings(data, today):
    """{symbol as the holding has it: [asked symbol, share, first day wanted, archived only]} for one copy."""
    lots = data.get("lots") if isinstance(data.get("lots"), list) else []
    first = {}
    for lot in lots:
        if isinstance(lot, dict) and is_key_value(lot.get("holdingId")) and type(lot.get("epochDay")) is int:
            first[lot["holdingId"]] = min(first.get(lot["holdingId"], lot["epochDay"]), lot["epochDay"])
    wants = {}
    holdings = data.get("holdings") if isinstance(data.get("holdings"), list) else []
    for holding in holdings:
        found = price_symbol(holding)
        if not found:
            continue
        start = min(first.get(holding.get("id"), today - PRICE_DAYS_NEW), today)
        archived = holding.get("archived") is True
        held = wants.get(holding["symbol"])
        if held:
            held[2] = min(held[2], start)
            held[3] = held[3] and archived
        else:
            wants[holding["symbol"]] = [found[0], found[1], start, archived]
    return wants


def parse_yahoo(body):
    """{"currency", "days": {epoch day: close}} from Yahoo Finance's chart data, each day as the
    exchange's own clock has it."""
    found = json.loads(body)
    result = ((found.get("chart") or {}).get("result") or [None])[0] if isinstance(found, dict) else None
    if not isinstance(result, dict):
        raise ValueError("no chart")
    meta = result.get("meta") or {}
    currency, offset = meta.get("currency"), meta.get("gmtoffset", 0)
    divide = 1
    if currency in MINOR_UNITS:
        currency, divide = MINOR_UNITS[currency], 100
    if not isinstance(currency, str) or not RATE_CODE.fullmatch(currency) or type(offset) is not int:
        raise ValueError("no currency")
    quote = (((result.get("indicators") or {}).get("quote") or [{}])[0] or {}).get("close") or []
    days = {}
    for t, close in zip(result.get("timestamp") or [], quote):
        if positive(t) and positive(close):
            days[(int(t) + offset) // 86400] = float(f"{close / divide:.8g}")
    if not days:
        raise ValueError("no prices")
    return {"currency": currency.upper(), "days": days}


def stooq_symbol(asked):
    """(Stooq's name for a share, its currency), or None for a market Stooq isn't asked for."""
    if any(c in asked for c in "^=-"):
        return None
    name, _, market = asked.rpartition(".") if "." in asked else (asked, "", "")
    found = STOOQ_MARKETS.get(market)
    return (f"{name.lower()}.{found[0]}", found[1]) if found and name else None


def parse_stooq(body, currency):
    """{"currency", "days"} from Stooq's daily CSV: Date,Open,High,Low,Close,Volume."""
    lines = body.decode("utf-8", "replace").strip().splitlines()
    head = [c.strip().lower() for c in lines[0].split(",")] if lines else []
    if "date" not in head or "close" not in head:
        raise ValueError("not a price list")
    at, close = head.index("date"), head.index("close")
    days = {}
    for line in lines[1:]:
        cells = line.split(",")
        try:
            day = date.fromisoformat(cells[at].strip()).toordinal() - EPOCH_ORDINAL
            price = float(cells[close])
        except (ValueError, IndexError):
            continue
        if positive(price):
            days[day] = float(f"{price:.8g}")
    if not days:
        raise ValueError("no prices")
    return {"currency": currency, "days": days}


EPOCH_ORDINAL = date(1970, 1, 1).toordinal()


def valid_day(text):
    """A YYYY-MM-DD day as a date, or None."""
    if not isinstance(text, str) or not DAY.fullmatch(text):
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def epoch_day(day):
    return date.fromisoformat(day).toordinal() - EPOCH_ORDINAL


def day_of(epoch):
    return date.fromordinal(epoch + EPOCH_ORDINAL).isoformat()


def user_names(data):
    folder = os.path.join(data, "users")
    names = sorted(os.listdir(folder)) if os.path.isdir(folder) else []
    return [n for n in names if USER_NAME.fullmatch(n) and os.path.isfile(os.path.join(folder, n, "state.json"))]


class Daily:
    """The daily job. step() is one look at the clock, run every DAILY_IDLE_S (BACKFILL_EVERY_S
    while past days are left to fill) by start(); stop() ends it. [fetch] (url -> bytes, or an
    exception), [clock] (unix seconds) and [sleep] are the outside world, for tests to stand in for."""

    def __init__(self, data, fetch=http_fetch, clock=time.time, sleep=None):
        self.data, self.fetch, self.clock = data, fetch, clock
        self.stopping = threading.Event()
        self.sleep = sleep or self.stopping.wait
        self.last = {}  # source -> clock() of its last request
        self.tried = set()  # past days asked for since start, found or not
        self.rates_retry = 0
        self.thread = None
        self.state_path = os.path.join(data, "daily.json")
        found = read_doc(self.state_path)
        self.state = found if isinstance(found, dict) else {}
        if not isinstance(self.state.get("failed"), dict):
            self.state["failed"] = {}

    def start(self):
        self.thread = threading.Thread(target=self.run, name="xrnwal-daily", daemon=True)
        self.thread.start()
        return self

    def stop(self):
        self.stopping.set()
        if self.thread:
            self.thread.join(FETCH_TIMEOUT_S + 5)

    def run(self):
        while not self.stopping.is_set():
            try:
                busy = self.step()
            except Exception as e:  # noqa: BLE001: the job carries on tomorrow, whatever went wrong
                sys.stderr.write(f"daily job: {e!r}\n")
                busy = False
            self.stopping.wait(BACKFILL_EVERY_S if busy else DAILY_IDLE_S)

    def save(self):
        write_json(self.state_path, self.state)

    def get(self, source, url):
        """[url]'s answer, no sooner than FETCH_GAP_S after the last request to [source]."""
        last = self.last.get(source)
        if last is not None:
            gap = FETCH_GAP_S - (self.clock() - last)
            if 0 < gap <= FETCH_GAP_S:
                self.sleep(gap)
        if self.stopping.is_set():
            raise OSError("stopping")
        self.last[source] = self.clock()
        return self.fetch(url)

    def step(self):
        """Today's rates and prices once each, and one past day's rates. True while past days are left."""
        now = self.clock()
        today = utc_day(now)
        # Each marked done before it runs: one that fails part way waits for its next turn, rather
        # than asking the sources again at every look.
        if self.state.get("ratesDay") != today and now >= self.rates_retry:
            self.rates_retry = now + RATES_RETRY_S
            if self.latest_rates():
                self.state["ratesDay"] = today
                self.save()
        with prices_due_lock:
            due = set(prices_due)
            prices_due.clear()
        if self.state.get("pricesDay") != today:
            self.state["pricesDay"] = today
            self.save()
            self.prices(today)
        elif due:
            self.prices(today, users=sorted(due), fill_only=True)
        return self.past_rates(today)

    def latest_rates(self):
        for source, url, parse in (("cdn", cdn_url("latest"), parse_currency_api),
                                   ("pages", pages_url("latest"), parse_currency_api),
                                   ("er-api", ER_URL, parse_er_api)):
            try:
                day, rates = parse(self.get(source, url))
            except Exception as e:  # noqa: BLE001: any failure tries the next source
                sys.stderr.write(f"today's rates from {source}: {type(e).__name__}\n")
                continue
            keep_rates(self.data, day, source, rates)
            return True
        return False

    def past_rates(self, today):
        """Fills one past day without rates, the newest first; one no source has stays a gap."""
        have = set(rate_days(self.data))
        day = date.fromisoformat(today) - timedelta(days=1)
        first = date.fromisoformat(RATES_FROM)
        while day >= first and (day.isoformat() in have or day.isoformat() in self.tried):
            day -= timedelta(days=1)
        if day < first:
            return False
        wanted = day.isoformat()
        self.tried.add(wanted)
        for source, url in (("cdn", cdn_url(wanted)), ("pages", pages_url(wanted))):
            try:
                found, rates = parse_currency_api(self.get(source, url))
            except Exception:  # noqa: BLE001: the other source, then a gap
                continue
            keep_rates(self.data, found if found <= wanted else wanted, source, rates)
            break
        return True

    def prices(self, today, users=None, fill_only=False):
        """Each wallet's priced holdings' closing prices, from the first lot's day (or the last few
        days, once that is filled) to today, written into its copy. With [fill_only], only symbols
        whose history isn't filled yet: for holdings added today."""
        today_epoch = epoch_day(today)
        plans = {}  # asked symbol -> {"share", "from", "wants": [(user, symbol, from)]}
        known = {}  # user -> {symbol: {epoch day: (price, currency)}}
        for user in users if users is not None else user_names(self.data):
            with lock:
                data = read_state(user).get("data")
            if not isinstance(data, dict):
                continue
            held = {}
            for row in data.get("prices") if isinstance(data.get("prices"), list) else []:
                if isinstance(row, dict) and isinstance(row.get("symbol"), str) and type(row.get("epochDay")) is int:
                    held.setdefault(row["symbol"], {})[row["epochDay"]] = (row.get("price"), row.get("currency"))
            known[user] = held
            for symbol, (asked, share, start, archived) in priced_holdings(data, today_epoch).items():
                have = held.get(symbol)
                filled = bool(have) and min(have) <= start + PRICE_FILL_SLACK
                if filled and (archived or fill_only):
                    continue
                begin = max(start, max(have) - PRICE_REFETCH) if filled else start
                plan = plans.setdefault(asked, {"share": share, "from": begin, "wants": []})
                plan["from"] = min(plan["from"], begin)
                plan["wants"].append((user, symbol, begin))
        failed = self.state["failed"]
        for asked in [a for a, d in failed.items() if d != today]:
            del failed[asked]
        writes = {}  # user -> [checked changes]
        for asked, plan in sorted(plans.items()):
            if self.stopping.is_set():
                return
            if failed.get(asked) == today:
                continue
            found = self.price_history(asked, plan["share"], plan["from"], today_epoch)
            if found is None:
                failed[asked] = today
                self.save()
                continue
            at = now_ms()
            for user, symbol, begin in plan["wants"]:
                held = known[user].get(symbol, {})
                for day, price in sorted(found["days"].items()):
                    if begin <= day <= today_epoch and held.get(day) != (price, found["currency"]):
                        row = {"symbol": symbol, "epochDay": day, "price": price, "currency": found["currency"]}
                        writes.setdefault(user, []).append(("set", "prices", (symbol, day), row, True, at))
        for user, changes in writes.items():
            try:
                apply_changes(user, None, None, changes, "server")
            except Refused as e:
                sys.stderr.write(f"{user}: prices not written: {e.reason}\n")

    def price_history(self, asked, share, start, today):
        """{"currency", "days"} for [asked] from [start] to [today], from Yahoo Finance, or Stooq for a
        share Yahoo didn't answer for; None when neither did."""
        try:
            return parse_yahoo(self.get("yahoo", yahoo_url(asked, (start - 1) * 86400, (today + 1) * 86400)))
        except Exception as e:  # noqa: BLE001: the next source, or tomorrow
            sys.stderr.write(f"prices of {asked} from yahoo: {type(e).__name__}\n")
        stooq = stooq_symbol(asked) if share else None
        if stooq:
            try:
                return parse_stooq(self.get("stooq", stooq_url(stooq[0], day_of(start).replace("-", ""),
                                                               day_of(today).replace("-", ""))), stooq[1])
            except Exception as e:  # noqa: BLE001: tomorrow, then
                sys.stderr.write(f"prices of {asked} from stooq: {type(e).__name__}\n")
        return None


# The request line and X-Forwarded-For come from the caller. Written to the log as they are, a
# control character in them could rewrite the terminal the log is read in, or (a \r) start a line
# of its own for xrnhub's log reader. Escaped as http.server's own log_message, replaced here, does.
LOG_ESCAPES = str.maketrans({**{c: f"\\x{c:02x}" for c in (*range(0x20), *range(0x7F, 0xA0))}, "\\": "\\\\"})


class Handler(BaseHTTPRequestHandler):
    server_version = "xrnwal-sync/1"
    sys_version = ""  # the Server header named the Python version too
    timeout = 120  # seconds of silence before a connection is dropped, so a stalled client can't hold a thread

    def log_message(self, fmt, *a):
        headers = getattr(self, "headers", None)  # none yet on a request line that didn't parse
        who = headers.get("X-Forwarded-For", self.client_address[0]) if headers else "-"
        sys.stderr.write(f"{who} {fmt % a}".translate(LOG_ESCAPES) + "\n")

    def handle(self):
        # A caller hanging up, mid-upload or before the answer is out, is the network, not a fault
        # here: a phone loses its signal or its VPN reconnects. One line says so. socketserver
        # printed some 30 lines of traceback for each, which xrnhub's log page shows as an error.
        try:
            super().handle()
        except ConnectionError as e:
            self.close_connection = True
            self.log_message("connection dropped: %s", type(e).__name__)

    def parse_request(self):
        if not super().parse_request():
            return False
        # Before the login, which a page elsewhere can have the browser pass for it.
        if self.command not in ("GET", "HEAD", "OPTIONS") and from_another_site(self.headers):
            self.send(403, "refused: sent from another site's page")
            return False
        return True

    def route(self):
        path = self.path.partition("?")[0]
        for prefix in PREFIXES:
            if path == prefix or path.startswith(prefix + "/"):
                return path[len(prefix):] or "/"
        return path

    def send(self, code, body=b"", ctype="text/plain; charset=utf-8", headers=None, policy=DATA_POLICY):
        if isinstance(body, str):
            body = body.encode()
        headers = {"Cache-Control": "no-store", **(headers or {})}
        # Gzipped for the page only (its files, and what it asks with X-Xrn-Client): the phone's
        # answers stay byte for byte as they were.
        if (policy == PAGE_POLICY or self.headers.get("X-Xrn-Client")) and len(body) > 1024 \
                and ctype.startswith(("text/", "application/json", "image/svg")) \
                and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            body = gzip.compress(body, 6)
            headers["Content-Encoding"] = "gzip"
            headers["Vary"] = "Accept-Encoding"
        self.send_response(code)
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        self.send_header("Content-Security-Policy", policy)
        if code not in (204, 304):
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
        if self.route() in ("/state", "/changes"):
            # What this takes in a request body (RFC 7694): a phone sends its copy gzipped only
            # to a server that says so, as one from before would refuse it.
            self.send_header("Accept-Encoding", "gzip")
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD" and code not in (204, 304):
            self.wfile.write(body)

    def send_json(self, code, value, headers=None):
        self.send(code, json.dumps(value, ensure_ascii=False, separators=(",", ":")),
                  "application/json; charset=utf-8", headers)

    def query(self):
        """The query string's parameters, the first of each name."""
        found = {}
        for k, v in urllib.parse.parse_qsl(self.path.partition("?")[2], keep_blank_values=True):
            found.setdefault(k, v)
        return found

    def send_file(self, path, ctype):
        """A file streamed as is; photos are compressed already and run to megabytes."""
        try:
            f = open(path, "rb")
        except OSError:
            return self.send(404, "not found")
        with f:
            # Files are swapped in by rename, so the open file is one whole version.
            size = os.fstat(f.fileno()).st_size
            self.send_response(200)
            self.send_header("Cache-Control", "no-store")
            for k, v in SECURITY_HEADERS.items():
                self.send_header(k, v)
            self.send_header("Content-Security-Policy", DATA_POLICY)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(size))
            self.end_headers()
            if self.command != "HEAD":
                shutil.copyfileobj(f, self.wfile)

    def length(self, limit):
        """The request body's length, or None once an error has been answered."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            self.send(400, "bad Content-Length")
            return None
        if length <= 0 or length > limit:
            self.send(413, "body missing or too large")
            return None
        return length

    def unpacked(self, raw):
        """[raw] as the phone wrote it, gunzipped if it came so; None once an error has been answered."""
        coding = (self.headers.get("Content-Encoding") or "identity").strip().lower()
        if coding == "identity":
            return raw
        if coding != "gzip":
            self.send(415, "Content-Encoding must be gzip or none")
            return None
        # Unpacked only up to MAX_BODY: a few kilobytes of gzip can unpack to gigabytes.
        unpack = zlib.decompressobj(wbits=16 + zlib.MAX_WBITS)
        try:
            out = unpack.decompress(raw, MAX_BODY + 1)
        except zlib.error:
            out = None
        if out is None or (not unpack.eof and len(out) <= MAX_BODY):
            self.send(400, "bad gzip")
            return None
        if len(out) > MAX_BODY:
            self.send(413, "body missing or too large")
            return None
        return out

    def login(self):
        """The user signed in, or None once a refusal has been answered."""
        found = logins.check(self)
        if not found.user:
            self.send(found.code, found.text, headers=found.headers)
        return found.user

    def do_GET(self):
        path = self.route()
        if path == "/health":
            return self.send(200, "ok")
        known = path in ("/state", "/photos", "/versions", "/changes", "/rates", "/rates/series", "/prices")
        if not known and not path.startswith(("/photos/", "/versions/", "/api/")):
            return self.static(path)
        if path.startswith("/api/"):
            return self.send(404, "not found")
        user = self.login()
        if not user:
            return
        if path == "/changes":
            return self.get_changes(user)
        if path in ("/rates", "/rates/series"):
            return self.get_rates(user, path)
        if path == "/prices":
            return self.get_prices(user)
        if path == "/photos":
            folder = user_dir(user, "photos")
            names = sorted(n for n in os.listdir(folder) if PHOTO_NAME.fullmatch(n)) if os.path.isdir(folder) else []
            return self.send(200, json.dumps(names), "application/json; charset=utf-8")
        if path.startswith("/photos/"):
            name = path[len("/photos/"):]
            if not PHOTO_NAME.fullmatch(name) or ".." in name:
                return self.send(404, "not found")
            ctype = PHOTO_TYPES.get(os.path.splitext(name)[1].lower(), "application/octet-stream")
            return self.send_file(user_dir(user, "photos", name), ctype)
        if path == "/versions":
            return self.send(200, json.dumps(earlier_copies(user)), "application/json; charset=utf-8")
        if path.startswith("/versions/"):
            where = earlier_path(user, path[len("/versions/"):])
            doc = read_doc(where) if where else None
            if not doc:
                return self.send(404, "not found")
            body = json.dumps(doc.get("data") or {}, ensure_ascii=False, separators=(",", ":"))
            return self.send(200, body, "application/json; charset=utf-8", doc_headers(doc))
        with lock:
            doc = read_state(user)
        headers = doc_headers(doc)
        tag = base_tag(self)
        if etag_version(self.headers.get("If-None-Match")) == str(doc["version"]) and same_copy(doc, tag):
            return self.send(304, headers=headers)
        if tag and doc.get("tag"):
            # Whether the phone can take this as newer than its own, or must ask first.
            headers["X-Follows"] = "1" if tag == doc["tag"] or tag in doc.get("trail", ()) else "0"
        body = json.dumps(doc.get("data") or {}, ensure_ascii=False, separators=(",", ":"))
        self.send(200, body, "application/json; charset=utf-8", headers)

    # A GET's answer without its body, as curl -I and monitors ask: http.server answered 501
    # "Unsupported method", which xrnhub's log page shows as an error.
    do_HEAD = do_GET

    def do_PUT(self):
        path = self.route()
        if path != "/state" and not path.startswith("/photos/"):
            return self.send(404, "not found")
        user = self.login()
        if not user:
            return
        if path.startswith("/photos/"):
            return self.put_photo(user, path[len("/photos/"):])
        length = self.length(MAX_BODY)
        if length is None:
            return
        raw = self.rfile.read(length)
        if len(raw) < length:
            # The connection closed part way: Funnel cuts this side off when the phone's side
            # drops. What came is no document, so it isn't read as one.
            self.close_connection = True
            return self.send(400, "the upload stopped short")
        raw = self.unpacked(raw)
        if raw is None:
            return
        try:
            data = json.loads(raw)
            if not isinstance(data, dict) or not isinstance(data.get("bills"), list):
                raise ValueError
        except (ValueError, RecursionError):  # nested past the parser's depth: no traceback, a 400
            return self.send(400, 'body must be {"bills": [...]}')
        if not nested_within(data, MAX_DEPTH):
            # Parsed, but past what json.dump can write back: it raised RecursionError after the
            # copy before was filed, and the phone got no answer. Refused before anything is written.
            return self.send(400, f"body nested deeper than {MAX_DEPTH} levels")
        try:
            body = as_kept(data)
        except ValueError:
            return self.send(400, "body holds half a character or a number JSON doesn't have")
        want = (self.headers.get("If-Match") or "").strip()
        if not want:
            return self.send(428, "If-Match required")
        with lock:
            cur = read_state(user)
            stale = etag_version(want) != str(cur["version"]) or not same_copy(cur, base_tag(self))
            if want != "*" and stale:
                return self.send(412, "changed since you read it", headers=doc_headers(cur))
            if older_app(cur.get("data"), data):
                # An app older than the copy drops the tables and fields it doesn't know as it
                # writes, so its copy would take the holdings, shares, archived ledgers and the rest
                # away: refused, even with If-Match: *. It says so, and the phone keeps its own copy.
                return self.send(409, "the copy here was made by a newer version of the app: update this one",
                                 headers=doc_headers(cur))
            keep_old(user, cur)
            doc = {
                "version": cur["version"] + 1,
                "tag": secrets.token_hex(8),
                "trail": [t for t in cur.get("trail", []) + [cur.get("tag", "")] if t][-KEEP_TAGS:],
                "updated": datetime.now(timezone.utc).isoformat(),
                "by": (self.headers.get("X-Device") or "")[:64],
                "sha256": hashlib.sha256(raw).hexdigest(),
                "data": data,
            }
            write_state(user, doc, body)
            # Turned into changes, so the devices listening hear of it too.
            logged = log_whole_copy(user, cur, doc, doc["by"])
        self.send(200, '{"ok":true}', "application/json", doc_headers(doc))
        wake(user)
        if touches_holdings(logged):
            want_prices(user)
        prune_photos(user)

    def get_changes(self, user):
        """The changes after the version a device has, as soon as there are any, for up to `wait`
        seconds. Waiting holds no lock: as many devices as come can wait at once."""
        q = self.query()
        try:
            after = int(q.get("after", ""))
            wait = float(q.get("wait") or 0)
        except ValueError:
            return self.send(400, "after must be a version and wait a number of seconds")
        if after < 0 or wait != wait:
            return self.send(400, "after must be a version and wait a number of seconds")
        wait = min(max(wait, 0), WAIT_MAX_S)
        tag = q.get("tag", "")
        waiting = listeners_of(user)
        until = time.monotonic() + wait
        while True:
            with waiting.ready:
                seen = waiting.writes
            with lock:
                kind, cur, changes = changes_since(user, after, tag)
            left = until - time.monotonic()
            if kind != "none" or left <= 0 or self.server.closing:
                break
            with waiting.ready:
                if waiting.writes == seen and not self.server.closing:
                    waiting.ready.wait(left)
        headers = {"ETag": f'"{cur["version"]}"', "X-Tag": cur["tag"]}
        if kind == "gone":
            return self.send_json(410, {"error": "the changes since that version aren't kept here; read /state",
                                        "version": cur["version"], "tag": cur["tag"]}, headers)
        if kind == "none":
            return self.send(204, headers=headers)
        self.send_json(200, {"version": cur["version"], "tag": cur["tag"], "changes": changes}, headers)

    def span(self, q, default_days):
        """The [from, to] days a request asks for, as dates (to: today, from: default_days before
        it), or None once a 400 has been answered."""
        to = valid_day(q.get("to") or utc_day(clock()))
        start = valid_day(q.get("from")) if q.get("from") else to and to - timedelta(days=default_days)
        if not to or not start or start > to or (to - start).days > SERIES_MAX_DAYS:
            self.send(400, f"from and to must be days (YYYY-MM-DD), in order, at most {SERIES_MAX_DAYS} apart")
            return None
        return start, to

    def get_rates(self, user, path):
        """A day's exchange rates, or one currency's over a span of days, as one unit of each in the
        base currency (the wallet's own unless base says another)."""
        q = self.query()
        base = q.get("base")
        if base and not RATE_CODE.fullmatch(base):
            return self.send(400, "base must be a currency code")
        if not base:
            with lock:
                base = head(user)["base"]
        base = base.upper()
        if path == "/rates/series":
            code = q.get("code", "")
            if not RATE_CODE.fullmatch(code):
                return self.send(400, "code must be a currency code")
            span = self.span(q, 365)
            if not span:
                return
            start, to = (d.isoformat() for d in span)
            code = code.upper()
            ones, bases = rate_column(code), rate_column(base)
            points = []
            for day in rate_days():
                if start <= day <= to and day in ones and day in bases:
                    rate = rate_in({code: ones[day], base: bases[day]}, code, base)
                    points.append({"day": day, "rate": rate})
            return self.send_json(200, {"code": code, "base": base, "from": start, "to": to, "rates": points})
        day = valid_day(q.get("day") or utc_day(clock()))
        codes = [c.strip().upper() for c in q.get("codes", "").split(",") if c.strip()]
        if not day or len(codes) > 500 or not all(RATE_CODE.fullmatch(c) for c in codes):
            return self.send(400, "day must be YYYY-MM-DD and codes currency codes, comma separated")
        found = rates_on(day.isoformat())
        if not found or base not in found[1]:
            return self.send_json(404, {"error": f"no rates for {base} kept on or before that day"})
        rates = {}
        for code in codes or found[1]:
            rate = rate_in(found[1], code, base)
            if rate is not None:
                rates[code] = rate
        self.send_json(200, {"day": day.isoformat(), "from": found[0], "base": base, "rates": rates})

    def get_prices(self, user):
        """The closing prices this wallet's copy holds for one symbol, over a span of days."""
        q = self.query()
        symbol = q.get("symbol", "")
        if not SYMBOL.fullmatch(symbol):
            return self.send(400, "symbol must be a symbol such as VAS.AX or BTC-AUD")
        span = self.span(q, 365)
        if not span:
            return
        start, to = (d.toordinal() - EPOCH_ORDINAL for d in span)
        with lock:
            data = read_state(user).get("data")
        rows = (data or {}).get("prices") if isinstance(data, dict) else None
        found = sorted((r for r in rows if isinstance(r, dict) and r.get("symbol") == symbol
                        and type(r.get("epochDay")) is int and start <= r["epochDay"] <= to)
                       if isinstance(rows, list) else (), key=lambda r: r["epochDay"])
        self.send_json(200, {"symbol": symbol, "prices": [
            {"day": day_of(r["epochDay"]), "epochDay": r["epochDay"], "price": r.get("price"),
             "currency": r.get("currency")} for r in found]})

    def post_changes(self, user):
        length = self.length(MAX_BODY)
        if length is None:
            return
        raw = self.rfile.read(length)
        if len(raw) < length:
            self.close_connection = True
            return self.send(400, "the upload stopped short")
        raw = self.unpacked(raw)
        if raw is None:
            return
        try:
            body = json.loads(raw, parse_constant=not_json_number)
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, RecursionError):
            return self.send(400, 'body must be {"base": <version>, "changes": [...]}')
        if not nested_within(body, MAX_DEPTH):
            return self.send(400, f"body nested deeper than {MAX_DEPTH} levels")
        try:
            as_kept(body)
        except ValueError:
            return self.send(400, "body holds half a character or a number JSON doesn't have")
        base, tag, copy_version = body.get("base"), body.get("tag", ""), body.get("copyVersion")
        if type(base) is not int or base < 0:
            return self.send(400, "base must be the version the device last had")
        if not isinstance(tag, str):
            return self.send(400, "tag must be the tag of that version")
        if copy_version is not None and (type(copy_version) is not int or copy_version < 0):
            return self.send(400, "copyVersion must be a whole number")
        try:
            checked = checked_changes(body.get("changes"), now_ms())
            answer = apply_changes(user, base, tag, checked, (self.headers.get("X-Device") or "")[:64], copy_version)
        except Refused as e:
            with lock:
                cur = head(user)
            return self.send_json(e.status, {"error": e.reason, "version": cur["version"], "tag": cur["tag"]})
        self.send_json(200, answer, {"ETag": f'"{answer["version"]}"', "X-Tag": answer["tag"]})
        prune_photos(user)  # after the answer, as for a whole copy: the device needn't wait for it

    def do_POST(self):
        if self.route() == "/changes":
            user = self.login()
            if user:
                self.post_changes(user)
            return
        if self.route() != "/api/session":
            return self.send(404, "not found")
        # Only a password signs in: a cookie can't be stretched into a new one, and a device token
        # can't become a cookie, which every page here would take for 30 days.
        if not (self.headers.get("Authorization") or "").startswith("Basic "):
            return self.send(401, "login required")
        user = self.login()
        if user:
            self.send(200, '{"ok":true}', "application/json",
                      {"Set-Cookie": logins.session_cookie(logins.make_session(user), SESSION_S)})

    def do_DELETE(self):
        if self.route() != "/api/session":
            return self.send(404, "not found")
        logins.end_session(self.headers.get("Cookie"))
        self.send(200, '{"ok":true}', "application/json", {"Set-Cookie": logins.session_cookie("", 0)})

    def static(self, path):
        """The laptop page's files: no login (the wallet itself needs one), revalidated each time
        but for the fonts, which never change under one name."""
        if path in ("", "/"):
            path = "/index.html"
        name = os.path.normpath(path.lstrip("/"))
        web = getattr(args, "web", None) or ""
        file = os.path.join(web, name)
        ctype = WEB_TYPES.get(os.path.splitext(name)[1].lower())
        if not web or not ctype or name.startswith((".", "/")) or "/." in name or not os.path.isfile(file):
            return self.send(404, "not found")
        st = os.stat(file)
        key = (st.st_ino, st.st_mtime_ns, st.st_size)
        hit = static_files.get(file)
        if not hit or hit[0] != key:
            with open(file, "rb") as f:
                data = f.read()
            hit = (key, data, '"' + hashlib.sha256(data).hexdigest()[:32] + '"')
            if time.time_ns() - st.st_mtime_ns >= STATIC_SETTLE_NS:
                static_files[file] = hit
        _, data, tag = hit
        cache = "public, max-age=2592000" if name.startswith("fonts/") else "no-cache"
        headers = {"ETag": tag, "Cache-Control": cache, "Vary": "Accept-Encoding"}
        if tag in (self.headers.get("If-None-Match") or ""):
            return self.send(304, headers=headers, policy=PAGE_POLICY)
        self.send(200, data, ctype, headers, policy=PAGE_POLICY)

    def put_photo(self, user, name):
        if not PHOTO_NAME.fullmatch(name) or ".." in name:
            return self.send(400, "bad photo name")
        length = self.length(MAX_PHOTO)
        if length is None:
            return
        folder = user_dir(user, "photos")
        os.makedirs(folder, exist_ok=True)
        tmp = os.path.join(folder, f".{name}.{threading.get_ident()}.part")
        left = length
        try:
            with open(tmp, "wb") as f:
                while left > 0:
                    chunk = self.rfile.read(min(left, 65536))
                    if not chunk:
                        raise OSError("the upload stopped short")
                    f.write(chunk)
                    left -= len(chunk)
                f.flush()
                os.fsync(f.fileno())
            with photo_lock:
                os.replace(tmp, os.path.join(folder, name))
        except OSError:
            try:
                os.remove(tmp)
            except OSError:
                pass
            return self.send(400, "the upload stopped short")
        self.send(201, '{"ok":true}', "application/json")


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # Five, the default, is fewer than can come together: the sixth waited a second for its next try,
    # or was cut off.
    request_queue_size = 128
    closing = False

    def shutdown(self):
        # Devices waiting on GET /changes are answered now rather than when their wait runs out.
        self.closing = True
        with listen_lock:
            waiting = list(listeners.values())
        for found in waiting:
            with found.ready:
                found.ready.notify_all()
        super().shutdown()


def main(argv=None):
    global args, logins
    # Photos, copies and the session key are the owner's alone, whatever umask runit started with.
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=5237)
    p.add_argument("--data", required=True, help="where the documents and photos live")
    p.add_argument("--users", required=True, help="htpasswd file with bcrypt hashes")
    p.add_argument("--web", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "web"),
                   help="the laptop page's folder")
    p.add_argument("--no-fetch", action="store_true",
                   help="fetch no exchange rates or prices from outside sources")
    args = p.parse_args(argv)
    args.data = os.path.expanduser(args.data)
    args.users = os.path.expanduser(args.users)
    args.web = os.path.abspath(os.path.expanduser(args.web))
    logins = SharedLogin(args.users, "xrnwal")
    srv = Server((args.host, args.port), Handler)
    if not args.no_fetch:
        Daily(args.data).start()
    sys.stderr.write(f"xrnwal-sync on http://{args.host}:{args.port}, data in {args.data}\n")
    srv.serve_forever()


if __name__ == "__main__":
    main()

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
                              412 if the copy here isn't the one the phone last saw. The body
                              may come gzipped (Content-Encoding: gzip), and /state answers
                              say so (Accept-Encoding: gzip) for a phone to know it can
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

    python3 xrnwal-sync.py --data ~/xrnwal-sync/data --users ~/.config/xrn-sync/users
"""
import argparse
import base64
import fcntl
import gzip
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import shutil
import sys
import threading
import time
import zlib
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY = 8 * 1024 * 1024
MAX_PHOTO = 15 * 1024 * 1024
# How many lists and objects deep a document may go. The app's own nest a handful; json.dump gives
# up near a thousand (the recursion limit), while json.loads takes thousands, more on Python 3.14.
MAX_DEPTH = 64
FAIL_DELAY_S = 2  # after a wrong password, as Radicale does
AUTH_CACHE_S = 600  # a bcrypt check costs ~0.3s on a phone; don't pay it per request
FAIL_LIMIT = 10  # wrong logins from one address within FAIL_WINDOW_S, then 429 until they age out
FAIL_WINDOW_S = 15 * 60
KEEP_VERSIONS = 20
KEEP_DAYS = 60
KEEP_TAGS = 1000  # a phone this many writes behind is asked, as it can't be told it's on the same line
PRUNE_EVERY_S = 600  # photos are swept at most this often per user
PHOTO_GRACE_S = 86400  # a photo this new stays even if nothing names it yet
# The path a proxy may pass on.
PREFIXES = ("/xrnwal",)
USER_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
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
SESSION_COOKIE = "xrn_session"
SESSION_S = 30 * 86400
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
lock = threading.Lock()  # state.json, history/ and daily/
photo_lock = threading.Lock()
auth_cache = {}  # sha256(user:password) -> (user, expires, users-file mtime)
fail_lock = threading.Lock()
fail_settled = threading.Condition(fail_lock)  # a login being checked has been settled
failures = {}  # client address -> (monotonic time, user name tried) of its recent wrong logins
checking = {}  # client address -> how many of its logins are being checked right now
pruned = {}  # user -> time.monotonic() of the last photo sweep
devices = None  # DeviceTokens, made on first use: see device_tokens()
session_key = b""  # signs the page's login cookies; see load_session_key()
signed_out_lock = threading.Lock()
signed_out_seen = None  # the signed-out.json (path, inode, mtime, size) signed_out_list was read from
signed_out_list = {}  # sha256 of a signed-out cookie -> when it would have run out
static_files = {}  # path -> ((inode, mtime_ns, size), bytes, etag)


def users_mtime():
    try:
        return os.stat(args.users).st_mtime
    except OSError:
        return 0


def basic_login(header):
    """(user, password) from `Authorization: Basic ...`, or None."""
    if not header or not header.startswith("Basic "):
        return None
    try:
        user, _, password = base64.b64decode(header[6:]).decode("utf-8").partition(":")
    except Exception:
        return None
    return user, password


def cached_login(header):
    """The user name for a password already found right (the auth cache), else None: no check."""
    login = basic_login(header)
    if not login:
        return None
    hit = auth_cache.get(hashlib.sha256(f"{login[0]}:{login[1]}".encode()).hexdigest())
    return hit[0] if hit and hit[1] > time.time() and hit[2] == users_mtime() else None


def check_login(header):
    """The user name for a valid `Authorization: Basic ...`, else None."""
    login = basic_login(header)
    if not login:
        return None
    user, password = login
    if not USER_NAME.fullmatch(user):  # it names a folder here
        return None
    key = hashlib.sha256(f"{user}:{password}".encode()).hexdigest()
    mtime = users_mtime()
    hit = auth_cache.get(key)
    if hit and hit[1] > time.time() and hit[2] == mtime:
        return hit[0]
    import bcrypt  # only needed once someone logs in

    try:
        checked, spare = False, None
        with open(args.users, encoding="utf-8") as f:
            for line in f:
                name, _, hashed = line.strip().partition(":")
                spare = hashed or spare
                if name == user and hashed:
                    checked = True
                    if bcrypt.checkpw(password.encode(), hashed.encode()):
                        auth_cache[key] = (user, time.time() + AUTH_CACHE_S, mtime)
                        return user
        if not checked and spare:
            # A name that isn't there takes as long as a wrong password for one that is, or
            # the time an answer takes says which names exist. The result is never used.
            bcrypt.checkpw(password.encode(), spare.encode())
    except (OSError, ValueError):
        pass
    return None


# ---- page logins ------------------------------------------------------------------------------
# The same block is in every xrn sync server whose page signs in with the shared cookie.

def load_session_key():
    """The key that signs login cookies: random, made on first start next to the users file, so
    every server reading that file takes the others' cookies."""
    path = os.path.join(os.path.dirname(args.users), "session.key")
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


def password_tag(user):
    """A fingerprint of [user]'s password hash, so a new password ends the old sessions."""
    try:
        with open(args.users, encoding="utf-8") as f:
            for line in f:
                name, _, hashed = line.strip().partition(":")
                if name == user and hashed:
                    return hashlib.sha256(hashed.encode()).hexdigest()
    except OSError:
        pass
    return None


def session_mac(body, tag):
    return hmac.new(session_key, f"{body}|{tag}".encode(), hashlib.sha256).hexdigest()


def signed_out_path():
    """The cookies signed out on any server sharing the users file and session.key:
    {sha256 of the cookie: when it would have run out}, beside them."""
    return os.path.join(os.path.dirname(args.users), "signed-out.json")


def read_signed_out(path):
    """signed-out.json's list: {} with no file, None (and a line in the log) for one that can't be read."""
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        if not isinstance(doc, dict):
            raise ValueError("not a JSON object")
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, RecursionError) as e:  # ValueError: also bad UTF-8
        sys.stderr.write(f"{path} can't be read, so the sign-outs read before it hold: {e}\n")
        return None
    return {k: v for k, v in doc.items() if isinstance(k, str) and isinstance(v, (int, float))}


def signed_out():
    """The list as the file has it now, read again only when it has changed; a file that can't be
    read keeps the last list."""
    global signed_out_seen, signed_out_list
    path = signed_out_path()
    try:
        st = os.stat(path)
        now = (path, st.st_ino, st.st_mtime_ns, st.st_size)
    except FileNotFoundError:
        now = (path, None)
    except OSError as e:
        now = (path, "unreadable", e.errno)
    with signed_out_lock:
        if now != signed_out_seen:
            signed_out_seen = now
            listed = {} if now[1] is None else read_signed_out(path)
            if listed is not None:
                signed_out_list = listed
        return signed_out_list


def sign_out(token):
    """Puts a cookie on the list, dropping what has run out, under an flock on signed-out.json.lock
    with the file read again inside it, written whole to a new file that takes the old one's place."""
    global signed_out_seen, signed_out_list
    path = signed_out_path()
    lock = os.open(f"{path}.lock", os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        listed = read_signed_out(path)
        if listed is None:
            listed = dict(signed_out_list)
        listed[hashlib.sha256(token.encode()).hexdigest()] = int(token.split(".")[1])
        now = time.time()
        kept = {k: v for k, v in listed.items() if v >= now}  # run out: refused anyway
        tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(kept, f, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        st = os.stat(path)
        with signed_out_lock:
            signed_out_seen, signed_out_list = (path, st.st_ino, st.st_mtime_ns, st.st_size), kept
    finally:
        os.close(lock)  # and with it the flock


def make_session(user):
    """A login cookie's value for [user]: who, until when, and a signature over both. One made in
    the second the same one was signed out would be that cookie, so it runs out a second later."""
    who = base64.urlsafe_b64encode(user.encode()).decode().rstrip("=")
    tag = password_tag(user)
    expires = int(time.time()) + SESSION_S
    listed = signed_out()
    while True:
        body = f"{who}.{expires}"
        token = f"{body}.{session_mac(body, tag)}"
        if hashlib.sha256(token.encode()).hexdigest() not in listed:
            return token
        expires += 1


def session_token(cookie_header):
    token = ""
    for part in (cookie_header or "").split(";"):
        name, _, value = part.strip().partition("=")
        if name == SESSION_COOKIE:
            token = value
    return token


def check_session(cookie_header):
    """The user a request's login cookie names, if it's ours, unexpired, not signed out and the
    password unchanged."""
    token = session_token(cookie_header)
    try:
        who, expires, mac = token.split(".")
        user = base64.urlsafe_b64decode(who + "=" * (-len(who) % 4)).decode("utf-8")
        if int(expires) < time.time():
            return None
    except ValueError:  # also a bad base64 or UTF-8
        return None
    if not USER_NAME.fullmatch(user):
        return None
    if hashlib.sha256(token.encode()).hexdigest() in signed_out():
        return None
    tag = password_tag(user)
    if tag is None:
        return None
    try:
        return user if hmac.compare_digest(session_mac(f"{who}.{expires}", tag), mac) else None
    except TypeError:  # a mac that isn't ASCII
        return None


def end_session(cookie_header):
    user = check_session(cookie_header)
    if not user:
        return None
    try:
        sign_out(session_token(cookie_header))
    except OSError as e:
        sys.stderr.write(f"sign-out not kept: {e!r}\n")
    return user


def session_cookie(value, max_age):
    # Path=/: the other home-server pages share this sign-in.
    return f"{SESSION_COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Strict"


# ---- device logins ----------------------------------------------------------------------------
# The same block is in every xrn sync server that reads the shared users file.

DEVICE_TOKEN = re.compile(r"xrndev_([0-9a-f]{8})_([A-Za-z0-9_-]{43})")
DEVICE_USER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
DEVICE_HASH = re.compile(r"[0-9a-f]{64}")
DEVICE_SEEN_S = 600  # when a device was last here is written down at most this often
DEVICE_SPARE = "0" * 64  # what a token whose id isn't listed is held against, so it takes as long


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

    def __init__(self, users_path, service):
        folder = os.path.dirname(os.path.abspath(users_path))
        self.path = os.path.join(folder, "device-tokens.json")
        self.seen_path = os.path.join(folder, "device-seen", f"{service}.json")
        self.users_path = users_path
        self.service = service
        self.lock = threading.Lock()
        self.stamps = None  # the two files' (inode, mtime, size) [tokens] was read from
        self.tokens = {}  # id -> entry, of users the users file lists
        self.seen = None  # id -> unix seconds, as device-seen/<service>.json has them

    @staticmethod
    def stamp(path):
        try:
            st = os.stat(path)
            return st.st_ino, st.st_mtime_ns, st.st_size
        except FileNotFoundError:
            return None
        except OSError as e:
            return "unreadable", e.errno

    def current(self):
        """The tokens as the files say now, read again only when one of them has changed."""
        stamps = (self.stamp(self.path), self.stamp(self.users_path))
        with self.lock:
            if stamps == self.stamps:
                return self.tokens
        tokens = {}
        if stamps[0] is not None:
            try:
                with open(self.path, encoding="utf-8") as f:
                    doc = json.load(f)
                listed = doc.get("tokens") if isinstance(doc, dict) else None
                if not isinstance(listed, list):
                    raise ValueError("not a list of tokens")
                users = set()
                with open(self.users_path, encoding="utf-8") as f:
                    for line in f:
                        name, _, hashed = line.strip().partition(":")
                        if hashed:
                            users.add(name)
                for t in listed:
                    if not isinstance(t, dict):
                        continue
                    token_id, user, services, digest = t.get("id"), t.get("user"), t.get("services"), t.get("sha256")
                    if (isinstance(token_id, str) and isinstance(digest, str) and DEVICE_HASH.fullmatch(digest)
                            and isinstance(user, str) and DEVICE_USER.fullmatch(user) and user in users
                            and isinstance(services, list)):
                        tokens[token_id] = {"user": user, "sha256": digest,
                                            "services": {s for s in services if isinstance(s, str)}}
            except (OSError, ValueError, RecursionError) as e:  # ValueError: also bad UTF-8
                sys.stderr.write(f"{self.path} can't be read, so no device token signs in: {e}\n")
                tokens = {}
        with self.lock:
            self.stamps, self.tokens = stamps, tokens
        return tokens

    def check(self, header):
        """(user, False) for a device token that signs in here; (None, True) for a right one that
        is for other services only; (None, False) for anything else: no device token, or a wrong
        or revoked one."""
        if not header or not header.startswith("Bearer "):
            return None, False
        m = DEVICE_TOKEN.fullmatch(header[7:].strip())
        if not m:
            return None, False
        token_id, secret = m.groups()
        entry = self.current().get(token_id)
        right = hmac.compare_digest(hashlib.sha256(secret.encode()).hexdigest(),
                                    entry["sha256"] if entry else DEVICE_SPARE)
        if not (entry and right):
            return None, False
        if self.service not in entry["services"]:
            return None, True
        self.note(token_id)
        return entry["user"], False

    def note(self, token_id):
        """Writes down that [token_id] was here now, if it last was DEVICE_SEEN_S ago or more."""
        now = int(time.time())
        with self.lock:
            if self.seen is None:
                try:
                    with open(self.seen_path, encoding="utf-8") as f:
                        doc = json.load(f)
                    self.seen = {k: v for k, v in doc.items() if isinstance(v, int)} if isinstance(doc, dict) else {}
                except (OSError, ValueError, RecursionError):
                    self.seen = {}
            if now - self.seen.get(token_id, 0) < DEVICE_SEEN_S:
                return
            # Revoked ones go; the file holds no more than the tokens there are.
            self.seen = {k: v for k, v in self.seen.items() if k in self.tokens}
            self.seen[token_id] = now
            try:
                os.makedirs(os.path.dirname(self.seen_path), mode=0o700, exist_ok=True)
                tmp = f"{self.seen_path}.{os.getpid()}.tmp"
                fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(self.seen, f, separators=(",", ":"))
                    f.flush()
                    os.fsync(f.fileno())
                os.replace(tmp, self.seen_path)
            except OSError as e:  # the login counts all the same
                sys.stderr.write(f"{self.seen_path} not written: {e}\n")


def device_tokens():
    """The device logins beside the users file in use."""
    global devices
    if devices is None or devices.users_path != args.users:
        devices = DeviceTokens(args.users, "xrnwal")
    return devices


def client_address(handler):
    """Who a wrong login is counted for. Behind the local proxy (Funnel) that's the last
    X-Forwarded-For hop, the one the proxy added: anything before it came from the caller, who
    could make up a new address for every guess. The header is only trusted from a loopback peer,
    for the same reason. An IPv6 address counts as its /64: a line comes with at least that many,
    so counted one by one its owner had a new address for every guess and never reached the limit."""
    peer = handler.client_address[0]
    forwarded = handler.headers.get("X-Forwarded-For")
    addr = forwarded.split(",")[-1].strip() if forwarded and peer in ("127.0.0.1", "::1") else peer
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return addr
    if ip.version == 4:
        return addr
    if ip.ipv4_mapped:
        return str(ip.ipv4_mapped)
    return f"{ipaddress.IPv6Address(int(ip) >> 64 << 64)}/64"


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


def recent_failures(addr, now):
    """This address's wrong logins within FAIL_WINDOW_S; older ones are forgotten. Under fail_lock."""
    recent = [f for f in failures.get(addr, ()) if now - f[0] < FAIL_WINDOW_S]
    if recent:
        failures[addr] = recent
    else:
        failures.pop(addr, None)
    return recent


def locked_out(addr):
    """Whether this address has used up its wrong logins for now."""
    with fail_lock:
        return len(recent_failures(addr, time.monotonic())) >= FAIL_LIMIT


def reserve_guess(addr):
    """Waits for a place to check a password from this address in; False once the address has
    used up its wrong logins. A login being checked holds a place until settle_guess: counted only
    afterwards, guesses sent side by side all passed the check while the first were still in
    bcrypt. It isn't a wrong login, though: one that finds no place waits for it to be settled
    rather than being turned away, so two phones signing in at once never lock each other out."""
    with fail_settled:
        now = time.monotonic()
        if len(failures) > 10000:  # a flood from many addresses: forget the stale ones
            for a in [a for a, fs in failures.items() if now - fs[-1][0] >= FAIL_WINDOW_S]:
                del failures[a]
        while True:
            wrong = len(recent_failures(addr, time.monotonic()))
            if wrong >= FAIL_LIMIT:
                return False
            if wrong + checking.get(addr, 0) < FAIL_LIMIT:
                checking[addr] = checking.get(addr, 0) + 1
                return True
            fail_settled.wait(1)


def settle_guess(addr, name, right):
    """A login reserve_guess let through has been checked. A wrong one counts against the address,
    under the name it tried. A right one clears that name's mistakes from this address, and no one
    else's: a phone logging in mustn't give a guesser behind the same address its guesses back.
    None, a password already found right (cached_login) or a check that broke, settles nothing."""
    with fail_settled:
        left = checking.get(addr, 1) - 1
        if left > 0:
            checking[addr] = left
        else:
            checking.pop(addr, None)
        if right is False:
            failures.setdefault(addr, []).append((time.monotonic(), name[:64]))
        elif right:
            kept = [f for f in failures.get(addr, ()) if f[1] != name[:64]]
            if kept:
                failures[addr] = kept
            else:
                failures.pop(addr, None)
        fail_settled.notify_all()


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
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    # json.dumps, not json.dump: dump writes through the encoder written in Python, several times
    # slower than dumps' for a big copy.
    text = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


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
    write_json(history_path(history, cur), cur)
    # The oldest filed go, not the lowest numbers: once state.json is put back from an older copy
    # the numbers go backwards, and the copy just filed was the lowest, so it went at once.
    names = [n for n in os.listdir(history) if n.endswith(".json") and HISTORY_ID.fullmatch(n[:-5])]
    names.sort(key=lambda n: (os.stat(os.path.join(history, n)).st_mtime_ns, filed_number(n)))
    for n in names[:-KEEP_VERSIONS]:
        os.remove(os.path.join(history, n))

    daily = user_dir(user, "daily")
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if not os.path.exists(os.path.join(daily, f"{day}.json")):
        write_json(os.path.join(daily, f"{day}.json"), cur)
    days = sorted(n for n in os.listdir(daily) if re.fullmatch(r"\d{4}-\d{2}-\d{2}\.json", n))
    for n in days[:-KEEP_DAYS]:
        os.remove(os.path.join(daily, n))


def bills_of(doc):
    data = (doc or {}).get("data")
    bills = data.get("bills") if isinstance(data, dict) else None
    return bills if isinstance(bills, list) else []


def earlier_copies(user):
    """What's kept, newest written first. A copy in both folders is listed once, by its history
    name, since that's the one that goes first and its daily twin is still there when it does. Told
    apart by more than their number (copy_key): after a rollback a copy with the number of another
    was left out of the list."""
    found = {}
    for sub, pattern in (("daily", DAILY_ID), ("history", HISTORY_ID)):
        folder = user_dir(user, sub)
        if not os.path.isdir(folder):
            continue
        for n in os.listdir(folder):
            if not n.endswith(".json") or not pattern.fullmatch(n[:-5]):
                continue
            doc = read_doc(os.path.join(folder, n))
            if doc and isinstance(doc.get("version"), int):
                found[copy_key(doc)] = {
                    "id": n[:-5],
                    "version": doc["version"],
                    "updated": doc.get("updated", ""),
                    "by": doc.get("by", ""),
                    "bills": len(bills_of(doc)),
                }
    return sorted(found.values(), key=lambda e: (str(e["updated"]), e["version"]), reverse=True)


def earlier_path(user, name):
    if HISTORY_ID.fullmatch(name):
        return user_dir(user, "history", f"{name}.json")
    if DAILY_ID.fullmatch(name):
        return user_dir(user, "daily", f"{name}.json")
    return None


def photos_named(doc):
    return {b["photo"] for b in bills_of(doc) if isinstance(b, dict) and isinstance(b.get("photo"), str)}


def prune_photos(user, force=False):
    """Deletes the photos that no kept copy names (and that aren't brand new)."""
    if not force and time.monotonic() - pruned.get(user, -PRUNE_EVERY_S) < PRUNE_EVERY_S:
        return
    pruned[user] = time.monotonic()
    folder = user_dir(user, "photos")
    if not os.path.isdir(folder):
        return
    with lock:
        named = photos_named(read_state(user))
        for sub in ("history", "daily"):
            d = user_dir(user, sub)
            if os.path.isdir(d):
                for n in os.listdir(d):
                    if n.endswith(".json"):
                        named |= photos_named(read_doc(os.path.join(d, n)))
    now = time.time()
    with photo_lock:
        for n in os.listdir(folder):
            path = os.path.join(folder, n)
            try:
                if n not in named and now - os.stat(path).st_mtime > PHOTO_GRACE_S:
                    os.remove(path)
            except OSError:
                pass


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
        if code != 304:
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
        if self.route() == "/state":
            # What this takes in a request body (RFC 7694): a phone sends its copy gzipped only
            # to a server that says so, as one from before would refuse it.
            self.send_header("Accept-Encoding", "gzip")
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD" and code != 304:
            self.wfile.write(body)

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
        # The page: its login cookie, with the header another site's page couldn't add.
        if not self.headers.get("Authorization") and self.headers.get("X-Xrn-Client"):
            user = check_session(self.headers.get("Cookie"))
            if not user:
                self.send(401, "login required")
            return user
        addr = client_address(self)
        header = self.headers.get("Authorization")
        if not (reserve_guess(addr) if header else not locked_out(addr)):
            if header:
                time.sleep(FAIL_DELAY_S)
            self.send(429, "too many wrong passwords; try again later",
                      headers={"Retry-After": str(FAIL_WINDOW_S)})
            return None
        right, elsewhere = None, False
        try:
            # A password already found right is a session, not a login, and settles nothing: the
            # phone sending it with every sync cleared the count for its whole address, so a
            # guesser behind the same one never ran out of guesses. Nor does a device token, which
            # is never a password; a wrong one counts as a wrong password does.
            user = cached_login(header)
            if not user:
                user = check_login(header)
                right = user is not None
            if not user:
                user, elsewhere = device_tokens().check(header)
                right = None if user or elsewhere else False
        finally:
            if header:
                settle_guess(addr, (basic_login(header) or ("",))[0], right)
        if elsewhere:
            # Its secret was right, so it guessed nothing; a 401 would say the token is wrong.
            self.send(403, "this device's login doesn't reach xrnwal")
            return None
        if not user:
            if header:  # a request with none guessed nothing, and needn't hold a thread for it
                time.sleep(FAIL_DELAY_S)
            # The page asks for the password itself: the browser's own box would come up over it.
            challenge = {} if self.headers.get("X-Xrn-Client") else {"WWW-Authenticate": 'Basic realm="xrnwal"'}
            self.send(401, "login required", headers=challenge)
            return None
        return user

    def do_GET(self):
        path = self.route()
        if path == "/health":
            return self.send(200, "ok")
        known = path in ("/state", "/photos", "/versions")
        if not known and not path.startswith(("/photos/", "/versions/", "/api/")):
            return self.static(path)
        if path.startswith("/api/"):
            return self.send(404, "not found")
        user = self.login()
        if not user:
            return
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
        want = (self.headers.get("If-Match") or "").strip()
        if not want:
            return self.send(428, "If-Match required")
        with lock:
            cur = read_state(user)
            stale = etag_version(want) != str(cur["version"]) or not same_copy(cur, base_tag(self))
            if want != "*" and stale:
                return self.send(412, "changed since you read it", headers=doc_headers(cur))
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
            write_json(user_dir(user, "state.json"), doc)
        self.send(200, '{"ok":true}', "application/json", doc_headers(doc))
        prune_photos(user)

    def do_POST(self):
        if self.route() != "/api/session":
            return self.send(404, "not found")
        # Only a password signs in: a cookie can't be stretched into a new one, and a device token
        # can't become a cookie, which every page here would take for 30 days.
        if not (self.headers.get("Authorization") or "").startswith("Basic "):
            return self.send(401, "login required")
        user = self.login()
        if user:
            self.send(200, '{"ok":true}', "application/json",
                      {"Set-Cookie": session_cookie(make_session(user), SESSION_S)})

    def do_DELETE(self):
        if self.route() != "/api/session":
            return self.send(404, "not found")
        end_session(self.headers.get("Cookie"))
        self.send(200, '{"ok":true}', "application/json", {"Set-Cookie": session_cookie("", 0)})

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


def main(argv=None):
    global args, session_key
    # Photos, copies and the session key are the owner's alone, whatever umask runit started with.
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=5237)
    p.add_argument("--data", required=True, help="where the documents and photos live")
    p.add_argument("--users", required=True, help="htpasswd file with bcrypt hashes")
    p.add_argument("--web", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "web"),
                   help="the laptop page's folder")
    args = p.parse_args(argv)
    args.data = os.path.expanduser(args.data)
    args.users = os.path.expanduser(args.users)
    args.web = os.path.abspath(os.path.expanduser(args.web))
    session_key = load_session_key()
    srv = Server((args.host, args.port), Handler)
    sys.stderr.write(f"xrnwal-sync on http://{args.host}:{args.port}, data in {args.data}\n")
    srv.serve_forever()


if __name__ == "__main__":
    main()

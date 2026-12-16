"""Tests for xrnwal-sync.py: the If-Match rule, the upload hash, earlier copies, photos, logins.

    python3 -m unittest server/test_xrnwal_sync.py     (from the repo root; needs bcrypt)
"""
import base64
import gzip
import hashlib
import http.client
import importlib.util
import io
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("xrnwal_sync", os.path.join(HERE, "xrnwal-sync.py"))
srv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srv)

RIGHT = "secret"


def document(*notes, photo=None):
    return {"version": 1, "settings": "{}",
            "bills": [{"id": i, "note": n, "photo": photo} for i, n in enumerate(notes)]}


class ServerTest(unittest.TestCase):
    def test_requests_that_come_together_all_wait_their_turn(self):
        """As many as come at once are let in, also while the server is busy with another."""
        httpd = srv.Server(("127.0.0.1", 0), srv.Handler)  # listening, and not answering yet
        callers = []
        try:
            for _ in range(60):
                callers.append(socket.create_connection(httpd.server_address, timeout=0.5))
        finally:
            for c in callers:
                c.close()
            httpd.server_close()
        self.assertEqual(60, len(callers))


class SyncServerTest(unittest.TestCase):
    def setUp(self):
        import bcrypt

        self.tmp = tempfile.TemporaryDirectory()
        users = os.path.join(self.tmp.name, "users")
        with open(users, "w") as f:
            for name in ("owner", "other"):
                f.write(f"{name}:" + bcrypt.hashpw(RIGHT.encode(), bcrypt.gensalt(4)).decode() + "\n")
        self.data = os.path.join(self.tmp.name, "data")
        self.web = os.path.join(self.tmp.name, "web")
        os.makedirs(os.path.join(self.web, "fonts"))
        for name, body in (("index.html", "<!DOCTYPE html><title>wallet page</title>"), ("app.js", "export {}\n"),
                           ("fonts/Sans.woff2", "wOF2"), (".hidden", "no"), ("notes.py", "no")):
            with open(os.path.join(self.web, name), "w") as f:
                f.write(body)
        srv.args = type("Args", (), {"data": self.data, "users": users, "web": self.web})()
        srv.session_key = srv.load_session_key()
        srv.static_files.clear()
        srv.FAIL_DELAY_S = 0
        srv.failures.clear()
        srv.checking.clear()
        srv.pruned.clear()
        srv.auth_cache.clear()
        self.httpd = srv.Server(("127.0.0.1", 0), srv.Handler)
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def call(self, method, path, body=None, headers=None, password=RIGHT, raw=False, user="owner"):
        data = body if raw else (json.dumps(body).encode() if body is not None else None)
        req = urllib.request.Request(self.base + path, method=method, data=data)
        if password is not None:
            req.add_header("Authorization", "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode())
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read(), e.headers

    def put(self, doc, base):
        return self.call("PUT", "/state", doc, {"If-Match": base})

    def test_an_empty_server_takes_a_first_sync(self):
        status, body, headers = self.call("GET", "/state")
        self.assertEqual((status, json.loads(body), headers["ETag"]), (200, {}, '"0"'))
        status, _, headers = self.put(document("Lunch"), '"0"')
        self.assertEqual((status, headers["ETag"]), (200, '"1"'))
        status, body, _ = self.call("GET", "/state")
        self.assertEqual(json.loads(body)["bills"][0]["note"], "Lunch")

    def test_the_path_works_with_and_without_the_prefix(self):
        self.assertEqual(self.call("GET", "/xrnwal/health", password=None)[1], b"ok")
        self.assertEqual(self.call("GET", "/health", password=None)[1], b"ok")
        self.assertEqual(self.call("PUT", "/xrnwal/state", document("a"), {"If-Match": '"0"'})[0], 200)
        self.assertEqual(self.call("GET", "/xrnwalx/health", password=None)[0], 404)

    def test_a_stale_write_is_refused_and_changes_nothing(self):
        self.put(document("first"), '"0"')
        self.put(document("second"), '"1"')
        status, _, headers = self.put(document("from a phone a version behind"), '"1"')
        self.assertEqual((status, headers["ETag"]), (412, '"2"'))
        self.assertEqual(json.loads(self.call("GET", "/state")[1])["bills"][0]["note"], "second")

    def test_a_write_without_if_match_is_refused(self):
        self.assertEqual(self.call("PUT", "/state", document("a"))[0], 428)

    def test_a_phone_that_never_synced_cannot_replace_a_copy_by_accident(self):
        self.put(document("kept"), '"0"')
        self.assertEqual(self.put(document("fresh install"), '"0"')[0], 412)

    def test_saying_so_on_purpose_replaces_it_and_keeps_the_old_one(self):
        self.put(document("old"), '"0"')
        status, _, headers = self.put(document("new"), "*")
        self.assertEqual((status, headers["ETag"]), (200, '"2"'))
        earlier = json.loads(self.call("GET", "/versions")[1])
        self.assertEqual([e["version"] for e in earlier], [1])

    def test_a_page_on_another_site_cant_write_with_the_browsers_password(self):
        # A browser once given the password in its own box sends it with whatever another
        # site's page sends here.
        for elsewhere in ({"Sec-Fetch-Site": "cross-site", "Origin": "https://evil.example"},
                          {"Sec-Fetch-Site": "same-site", "Origin": "https://other.homeserver.example"},
                          {"Origin": "https://evil.example"}):  # a browser from before Sec-Fetch-Site
            self.assertEqual(self.call("PUT", "/state", document("Junk"), {"If-Match": "*", **elsewhere})[0], 403)
            self.assertEqual(self.call("PUT", "/photos/junk.jpg", b"x", elsewhere, raw=True)[0], 403)
        self.assertEqual(json.loads(self.call("GET", "/state")[1]), {})
        self.assertEqual(json.loads(self.call("GET", "/photos")[1]), [])
        # Reads and the phone (it sends neither header) still do.
        self.assertEqual(self.call("GET", "/state", headers={"Sec-Fetch-Site": "cross-site"})[0], 200)
        port = self.httpd.server_address[1]
        for ours in ({"Sec-Fetch-Site": "same-origin", "Origin": "https://homeserver.example"},
                     {"Origin": f"http://127.0.0.1:{port}"},
                     {"Origin": "https://HomeServer.example", "X-Forwarded-Host": "homeserver.example:443"},
                     {}):
            self.assertEqual(self.call("PUT", "/state", document("Lunch"), {"If-Match": "*", **ours})[0], 200, ours)

    def test_unchanged_answers_304(self):
        self.put(document("a"), '"0"')
        self.assertEqual(self.call("GET", "/state", headers={"If-None-Match": '"1"'})[0], 304)
        self.assertEqual(self.call("GET", "/state", headers={"If-None-Match": '"0"'})[0], 200)

    def state_file(self):
        return os.path.join(self.data, "users", "owner", "state.json")

    def test_every_write_gets_a_tag_of_its_own(self):
        _, _, first = self.put(document("a"), '"0"')
        _, _, second = self.put(document("b"), '"1"')
        self.assertTrue(first["X-Tag"])
        self.assertNotEqual(first["X-Tag"], second["X-Tag"])
        self.assertEqual(self.call("GET", "/state")[2]["X-Tag"], second["X-Tag"])

    def test_a_copy_written_on_top_of_the_phones_follows_it(self):
        _, _, first = self.put(document("one"), '"0"')
        seen = {"If-None-Match": '"1"', "X-Base-Tag": first["X-Tag"]}
        self.assertEqual(self.call("GET", "/state", headers=seen)[0], 304)
        self.put(document("two"), '"1"')
        status, _, headers = self.call("GET", "/state", headers=seen)
        self.assertEqual((status, headers["X-Follows"]), (200, "1"))

    def test_after_a_restore_here_the_same_version_is_not_taken_for_the_phones_copy(self):
        self.put(document("one"), '"0"')
        with open(self.state_file()) as f:
            backup = f.read()
        _, _, mine = self.put(document("two, from this phone"), '"1"')
        with open(self.state_file(), "w") as f:
            f.write(backup)  # the data here restored from a backup
        self.put(document("two, from the other phone"), '"1"')
        status, _, headers = self.call("GET", "/state", headers={"If-None-Match": '"2"', "X-Base-Tag": mine["X-Tag"]})
        self.assertEqual((status, headers["X-Follows"]), (200, "0"))
        status = self.call("PUT", "/state", document("three"), {"If-Match": '"2"', "X-Base-Tag": mine["X-Tag"]})[0]
        self.assertEqual(status, 412)
        self.assertEqual(json.loads(self.call("GET", "/state")[1])["bills"][0]["note"], "two, from the other phone")

    def test_a_copy_that_cant_be_read_is_kept_and_the_newest_kept_copy_stands_in(self):
        # It read as "version 0, empty": a phone saying If-Match: * went over it with nothing filed,
        # and the count started again, taking the numbers of the copies kept in history/.
        tags = []
        for n in range(4):
            tags.append(self.put(document(f"bill {n}"), f'"{n}"')[2]["X-Tag"])
        with open(self.state_file(), "w") as f:
            f.write('{"version": 4, "data": {"bills": [{"no')  # a power cut part way through
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            status, body, headers = self.call("GET", "/state", headers={"If-None-Match": '"4"', "X-Base-Tag": tags[3]})
        # Older than what the phone saw, so it asks before it follows.
        self.assertEqual((200, '"3"', "bill 2", "0"),
                         (status, headers["ETag"], json.loads(body)["bills"][0]["note"], headers["X-Follows"]))
        folder = os.path.dirname(self.state_file())
        aside = [n for n in os.listdir(folder) if n.startswith("state.json.damaged-")]
        self.assertEqual(1, len(aside))
        with open(os.path.join(folder, aside[0])) as f:
            self.assertIn('"version": 4', f.read())
        self.assertIn("can't be read", log.getvalue())
        # The count carries on from the copy that stood in, and nothing kept is written over.
        status, _, headers = self.put(document("again"), "*")
        self.assertEqual((200, '"4"'), (status, headers["ETag"]))
        self.assertEqual([3, 2, 1], [e["version"] for e in json.loads(self.call("GET", "/versions")[1])])
        status, body, _ = self.call("GET", "/versions/1")
        self.assertEqual((200, "bill 0"), (status, json.loads(body)["bills"][0]["note"]))

    def test_a_copy_that_cant_be_read_with_nothing_kept_is_still_kept_aside(self):
        os.makedirs(os.path.dirname(self.state_file()))
        with open(self.state_file(), "w") as f:
            f.write("")
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            status, body, headers = self.call("GET", "/state")
        self.assertEqual((200, {}, '"0"'), (status, json.loads(body), headers["ETag"]))
        folder = os.path.dirname(self.state_file())
        self.assertEqual(1, len([n for n in os.listdir(folder) if n.startswith("state.json.damaged-")]))

    def test_a_phone_that_sends_no_tag_is_answered_by_version_as_before(self):
        self.put(document("one"), '"0"')
        self.assertEqual(self.call("GET", "/state", headers={"If-None-Match": '"1"'})[0], 304)
        self.put(document("two"), '"1"')
        _, _, headers = self.call("GET", "/state", headers={"If-None-Match": '"1"'})
        self.assertIsNone(headers["X-Follows"])
        self.assertEqual(self.put(document("three"), '"2"')[0], 200)

    def test_a_copy_from_before_tags_is_matched_by_version_alone(self):
        os.makedirs(os.path.dirname(self.state_file()))
        with open(self.state_file(), "w") as f:
            json.dump({"version": 3, "updated": "", "sha256": "", "data": document("from the old server")}, f)
        tagged = {"If-None-Match": '"3"', "X-Base-Tag": "from-a-later-copy"}
        self.assertEqual(self.call("GET", "/state", headers=tagged)[0], 304)
        status, _, headers = self.call("PUT", "/state", document("next"), {"If-Match": '"3"', "X-Base-Tag": "from-a-later-copy"})
        self.assertEqual(status, 200)
        self.assertTrue(headers["X-Tag"])

    def test_only_a_document_with_bills_is_taken(self):
        self.assertEqual(self.put({"items": []}, '"0"')[0], 400)
        self.assertEqual(self.put([], '"0"')[0], 400)
        self.assertEqual(self.call("PUT", "/state", b"not json", {"If-Match": '"0"'}, raw=True)[0], 400)

    def test_a_write_reports_the_hash_of_what_it_was_sent(self):
        raw = json.dumps(document("a"), separators=(",", ":")).encode()
        want = hashlib.sha256(raw).hexdigest()
        _, _, put = self.call("PUT", "/state", raw, {"If-Match": '"0"'}, raw=True)
        self.assertEqual(put["X-Content-SHA256"], want)
        self.assertEqual(self.call("GET", "/state")[2]["X-Content-SHA256"], want)

    def test_a_refused_write_says_what_is_here_so_a_lost_answer_can_be_spotted(self):
        raw = json.dumps(document("landed, answer lost"), separators=(",", ":")).encode()
        self.call("PUT", "/state", raw, {"If-Match": '"0"'}, raw=True)
        status, _, headers = self.put(document("next change"), '"0"')
        self.assertEqual((status, headers["X-Content-SHA256"], headers["ETag"]),
                         (412, hashlib.sha256(raw).hexdigest(), '"1"'))

    def test_the_hash_is_of_the_bytes_sent_whatever_they_look_like_read_back(self):
        # Python and Kotlin write floats differently, so the hash can't come from a re-encoding.
        raw = b'{"bills":[{"rate":1.0E-5}]}'
        self.call("PUT", "/state", raw, {"If-Match": '"0"'}, raw=True)
        _, body, headers = self.call("GET", "/state")
        self.assertEqual(headers["X-Content-SHA256"], hashlib.sha256(raw).hexdigest())
        self.assertAlmostEqual(json.loads(body)["bills"][0]["rate"], 1e-5)

    def test_a_gzipped_upload_is_taken_and_hashed_as_the_document_it_holds(self):
        # A 160 KB copy goes up as 16 KB, so much less of it is in flight when a phone's connection
        # drops. The hash stays the document's: it's what the phone compares with its own.
        raw = json.dumps(document("packed", "x" * 5000), separators=(",", ":")).encode()
        status, _, put = self.call("PUT", "/state", gzip.compress(raw), {"If-Match": '"0"', "Content-Encoding": "gzip"},
                                   raw=True)
        self.assertEqual((status, put["X-Content-SHA256"]), (200, hashlib.sha256(raw).hexdigest()))
        _, body, got = self.call("GET", "/state")
        self.assertEqual((json.loads(body)["bills"][0]["note"], got["X-Content-SHA256"]),
                         ("packed", hashlib.sha256(raw).hexdigest()))

    def test_state_answers_say_a_gzipped_body_is_taken(self):
        # How a phone tells this server from one that would read gzip as a broken document.
        self.assertEqual(self.call("GET", "/state")[2]["Accept-Encoding"], "gzip")
        self.assertEqual(self.put(document("a"), '"0"')[2]["Accept-Encoding"], "gzip")
        self.assertEqual(self.call("PUT", "/state", b"[", {"If-Match": '"1"'}, raw=True)[2]["Accept-Encoding"], "gzip")

    def test_gzip_that_unpacks_past_the_limit_or_wont_unpack_is_refused(self):
        packed = gzip.compress(b'{"bills":["' + b"a" * 5000 + b'"]}')
        with unittest.mock.patch.object(srv, "MAX_BODY", 1000):
            self.assertEqual(self.call("PUT", "/state", packed, {"If-Match": '"0"', "Content-Encoding": "gzip"},
                                       raw=True)[0], 413)
        for bad in (b"not gzip", packed[: len(packed) // 2]):
            self.assertEqual(self.call("PUT", "/state", bad, {"If-Match": '"0"', "Content-Encoding": "gzip"},
                                       raw=True)[0], 400)
        self.assertEqual(self.call("PUT", "/state", packed, {"If-Match": '"0"', "Content-Encoding": "br"},
                                   raw=True)[0], 415)
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"0"')

    def test_earlier_copies_can_be_listed_and_fetched(self):
        self.put(document("one"), '"0"')
        self.put(document("two", "bills"), '"1"')
        self.put(document("three"), '"2"')
        earlier = json.loads(self.call("GET", "/versions")[1])
        self.assertEqual([(e["version"], e["bills"]) for e in earlier], [(2, 2), (1, 1)])
        self.assertTrue(earlier[0]["updated"])
        status, body, headers = self.call("GET", f"/versions/{earlier[1]['id']}")
        self.assertEqual((status, json.loads(body)["bills"][0]["note"]), (200, "one"))
        self.assertTrue(headers["X-Content-SHA256"])

    def test_a_copy_past_the_history_is_still_there_in_the_daily_folder(self):
        self.put(document("first of the day"), '"0"')
        for i in range(1, srv.KEEP_VERSIONS + 3):
            self.put(document(f"change {i}"), f'"{i}"')
        earlier = json.loads(self.call("GET", "/versions")[1])
        oldest = earlier[-1]
        self.assertEqual(oldest["version"], 1)
        self.assertRegex(oldest["id"], r"\d{4}-\d{2}-\d{2}")
        self.assertEqual(len(earlier), srv.KEEP_VERSIONS + 1)
        body = json.loads(self.call("GET", f"/versions/{oldest['id']}")[1])
        self.assertEqual(body["bills"][0]["note"], "first of the day")

    def test_a_copy_replaced_after_a_rollback_stays_in_the_history(self):
        # state.json put back by hand from the day's first copy, version 1, while the history held
        # 5 to 24. The copy the next write replaced was filed as 1.json and, the lowest number,
        # deleted at once; until the version passed 24, every replaced copy went the same way.
        self.put(document("first of the day"), '"0"')
        for i in range(1, srv.KEEP_VERSIONS + 5):
            self.put(document(f"change {i}"), f'"{i}"')
        history = os.path.join(self.data, "users", "owner", "history")
        self.assertEqual(sorted(int(n[:-5]) for n in os.listdir(history)), list(range(5, 25)))
        daily = os.path.join(self.data, "users", "owner", "daily")
        day = os.listdir(daily)[0]
        with open(os.path.join(daily, day), encoding="utf-8") as f:
            first = f.read()
        with open(os.path.join(self.data, "users", "owner", "state.json"), "w", encoding="utf-8") as f:
            f.write(first)
        self.assertEqual(self.put(document("after the rollback"), '"1"')[0], 200)
        # The oldest filed goes instead: 5.json.
        self.assertEqual(sorted(int(n[:-5]) for n in os.listdir(history)), [1] + list(range(6, 25)))
        self.assertEqual(self.put(document("and again"), '"2"')[0], 200)
        self.assertEqual(sorted(int(n[:-5]) for n in os.listdir(history)), [1, 2] + list(range(7, 25)))
        body = json.loads(self.call("GET", "/versions/1")[1])
        self.assertEqual(body["bills"][0]["note"], "first of the day")

    def test_every_kept_copy_is_listed_though_their_numbers_repeat(self):
        # After the copy here is put back from an older one the numbers come round again, and a
        # copy with the same number as another was left out of the list, though still on disk.
        self.put(document("one"), '"0"')
        self.put(document("two", "bills"), '"1"')
        self.put(document("three"), '"2"')
        older = {"version": 2, "tag": "0123456789abcdef", "trail": [], "updated": "2026-11-20T08:00:00+00:00",
                 "by": "", "sha256": "", "data": document("from", "an earlier", "day")}
        srv.write_json(os.path.join(self.data, "users", "owner", "daily", "2026-11-20.json"), older)
        earlier = json.loads(self.call("GET", "/versions")[1])
        # Newest first, by when each was written. Today's first copy is in both folders: listed once.
        self.assertEqual([(e["version"], e["bills"]) for e in earlier], [(2, 2), (1, 1), (2, 3)])
        self.assertEqual([e["id"] for e in earlier], ["2", "1", "2026-11-20"])

    def test_a_number_that_comes_round_again_is_filed_beside_the_first(self):
        # Put back from the day's first copy while history/ still held 1 to 3, the next copies
        # filed took those numbers again, and 2.json was written over with another copy.
        self.put(document("first of the day"), '"0"')
        for i in range(1, 4):
            self.put(document(f"change {i}"), f'"{i}"')
        owner = os.path.join(self.data, "users", "owner")
        history = os.path.join(owner, "history")
        day = os.listdir(os.path.join(owner, "daily"))[0]
        shutil.copyfile(os.path.join(owner, "daily", day), os.path.join(owner, "state.json"))
        self.assertEqual(self.put(document("after the rollback"), '"1"')[0], 200)
        self.assertEqual(self.put(document("and again"), '"2"')[0], 200)
        # 1.json is the same copy as the one put back, so it is written over; 2 is another.
        self.assertEqual(sorted(os.listdir(history)), ["1.json", "2-2.json", "2.json", "3.json"])
        earlier = json.loads(self.call("GET", "/versions")[1])
        notes = [json.loads(self.call("GET", f"/versions/{e['id']}")[1])["bills"][0]["note"] for e in earlier]
        self.assertEqual(notes, ["after the rollback", "change 2", "change 1", "first of the day"])
        self.assertEqual([e["version"] for e in earlier], [2, 3, 2, 1])

    def test_no_earlier_copies_is_an_empty_list(self):
        status, body, _ = self.call("GET", "/versions")
        self.assertEqual((status, json.loads(body)), (200, []))

    def test_an_unknown_or_unsafe_version_is_not_found(self):
        self.put(document("a"), '"0"')
        for name in ("99", "2020-01-01", "..", "../state", "%2e%2e%2fstate", "state"):
            self.assertEqual(self.call("GET", f"/versions/{name}")[0], 404, name)

    def test_a_photo_goes_up_and_comes_back(self):
        self.assertEqual(self.call("PUT", "/photos/a.jpg", b"\xff\xd8bytes", raw=True)[0], 201)
        self.assertEqual(json.loads(self.call("GET", "/photos")[1]), ["a.jpg"])
        status, body, headers = self.call("GET", "/photos/a.jpg")
        self.assertEqual((status, body, headers["Content-Type"]), (200, b"\xff\xd8bytes", "image/jpeg"))

    def head(self, path, login=True):
        """The whole answer to a HEAD request, read to the end: a body sent anyway shows up in it."""
        auth = b"Authorization: Basic " + base64.b64encode(f"owner:{RIGHT}".encode()) + b"\r\n" if login else b""
        with socket.create_connection(("127.0.0.1", self.httpd.server_address[1]), timeout=10) as s:
            s.sendall(b"HEAD " + path.encode() + b" HTTP/1.1\r\nHost: x\r\nConnection: close\r\n" + auth + b"\r\n")
            return b"".join(iter(lambda: s.recv(4096), b""))

    def test_head_is_a_get_without_the_body(self):
        # curl -I got 501 "Unsupported method", which xrnhub's log page shows as an error.
        self.put(document("a"), '"0"')
        self.call("PUT", "/photos/a.jpg", b"\xff\xd8bytes", raw=True)
        for path, login, status, header in (("/health", False, b"200", b"Content-Length: 2"),
                                            ("/state", True, b"200", b'ETag: "1"'),
                                            ("/photos/a.jpg", True, b"200", b"Content-Length: 7"),
                                            ("/state", False, b"401", b"WWW-Authenticate")):
            answer = self.head(path, login)
            self.assertRegex(answer, rb"^HTTP/1\.[01] " + status + rb" ", path)
            self.assertIn(header, answer, path)
            self.assertTrue(answer.endswith(b"\r\n\r\n"), (path, answer[-40:]))

    def test_a_bad_photo_name_is_refused(self):
        for name in (".hidden", "a..jpg", "..%2f..%2fetc"):
            self.assertIn(self.call("PUT", f"/photos/{name}", b"x", raw=True)[0], (400, 404), name)
        self.assertEqual(self.call("GET", "/photos/.hidden")[0], 404)

    def age(self, name):
        path = os.path.join(self.data, "users", "owner", "photos", name)
        then = time.time() - srv.PHOTO_GRACE_S - 60
        os.utime(path, (then, then))

    def test_a_photo_goes_once_nothing_kept_names_it(self):
        self.call("PUT", "/photos/old.jpg", b"x", raw=True)
        self.put(document("with photo", photo="old.jpg"), '"0"')
        self.age("old.jpg")
        for i in range(1, srv.KEEP_VERSIONS + 2):
            self.put(document("no photo"), f'"{i}"')
        srv.prune_photos("owner", force=True)
        self.assertIn(b"old.jpg", self.call("GET", "/photos")[1], "the daily copy still names it")
        user = os.path.join(self.data, "users", "owner")
        for name in os.listdir(os.path.join(user, "daily")):
            os.remove(os.path.join(user, "daily", name))
        srv.prune_photos("owner", force=True)
        self.assertEqual(json.loads(self.call("GET", "/photos")[1]), [])

    def test_a_new_photo_nothing_names_yet_stays(self):
        self.call("PUT", "/photos/new.jpg", b"x", raw=True)
        self.put(document("a"), '"0"')
        srv.prune_photos("owner", force=True)
        self.assertEqual(json.loads(self.call("GET", "/photos")[1]), ["new.jpg"])

    def test_an_unparseable_request_gets_an_answer(self):
        with socket.create_connection(("127.0.0.1", self.httpd.server_address[1]), timeout=10) as s:
            s.sendall(b"GARBAGE\r\n\r\n")
            self.assertIn(b"400", s.recv(200))

    def test_a_document_nested_too_deep_is_refused_with_an_answer(self):
        # json.loads raises RecursionError, not ValueError: the handler thread died with a traceback
        # in the log and the connection closed with no answer.
        deep = b'{"bills":' + b"[" * 100_000 + b"]" * 100_000 + b"}"
        status, body, _ = self.call("PUT", "/state", deep, {"If-Match": '"0"'}, raw=True)
        self.assertEqual(status, 400)
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"0"')

    def test_a_document_too_deep_to_write_back_is_refused_before_anything_is_written(self):
        # json.loads takes a few thousand levels (tens of thousands on Python 3.14), json.dump only
        # about a thousand. A document in between was taken, the copy it replaced was filed as an
        # earlier one, and then writing it raised RecursionError: the connection closed with no
        # answer, after a write that never happened.
        self.put(document("kept"), '"0"')
        deep = b'{"bills":[{"id":0,"tags":' + b"[" * 2000 + b"]" * 2000 + b"}]}"
        status, body, _ = self.call("PUT", "/state", deep, {"If-Match": '"1"'}, raw=True)
        self.assertEqual(status, 400)
        self.assertIn(b"nested", body)
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"1"')
        self.assertEqual(json.loads(self.call("GET", "/versions")[1]), [])

    def test_a_document_nested_up_to_the_limit_is_taken(self):
        def nested(depth):  # {"bills": [{"tags": [[...]]}]}: the object holding bills is level 1
            return b'{"bills":[{"id":0,"tags":' + b"[" * (depth - 3) + b"]" * (depth - 3) + b"}]}"
        status, _, headers = self.call("PUT", "/state", nested(srv.MAX_DEPTH), {"If-Match": '"0"'}, raw=True)
        self.assertEqual((status, headers["ETag"]), (200, '"1"'))
        status, _, _ = self.call("PUT", "/state", nested(srv.MAX_DEPTH + 1), {"If-Match": '"1"'}, raw=True)
        self.assertEqual(status, 400)

    def cut_upload(self, reset):
        """A PUT /state whose body stops half way, then the connection closes, as Funnel closes
        it when the phone's side drops: with [reset], hard, before any answer can come back."""
        body = json.dumps(document("a" * 4000)).encode()
        login = base64.b64encode(f"owner:{RIGHT}".encode())
        head = (b"PUT /state HTTP/1.1\r\nHost: x\r\nAuthorization: Basic " + login +
                b'\r\nIf-Match: "0"\r\nContent-Length: ' + str(len(body)).encode() + b"\r\n\r\n")
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            with socket.create_connection(("127.0.0.1", self.httpd.server_address[1]), timeout=10) as s:
                s.sendall(head + body[:len(body) // 2])
                if reset:
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                    answer = b""
                else:
                    s.shutdown(socket.SHUT_WR)
                    answer = b"".join(iter(lambda: s.recv(4096), b""))
            for _ in range(300):  # the handler finishes on its own thread
                if any(word in log.getvalue() for word in ("dropped", "Traceback", '" 400 ')):
                    break
                time.sleep(0.01)
            time.sleep(0.1)
        return answer, log.getvalue()

    def test_an_upload_cut_short_is_answered_as_such_and_writes_nothing(self):
        # The phone's connection dropped part way through an upload (six times in two days). The
        # half that came was parsed as a document, and the 400 said the body must be {"bills": ...}.
        answer, log = self.cut_upload(reset=False)
        self.assertRegex(answer, rb"^HTTP/1\.[01] 400 ")
        self.assertIn(b"the upload stopped short", answer)
        self.assertNotIn("Traceback", log)
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"0"')

    def test_a_caller_that_hangs_up_is_one_line_in_the_log_not_a_traceback(self):
        # socketserver printed a traceback for each, which xrnhub's log page counts as an error.
        _, log = self.cut_upload(reset=True)
        self.assertNotIn("Traceback", log)
        self.assertIn("connection dropped: ConnectionResetError", log)
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"0"')

    def test_the_log_shows_a_callers_control_characters_escaped(self):
        # The request line and X-Forwarded-For are the caller's. Written raw, an escape sequence
        # rewrote the terminal, and a \r started a line of its own where xrnhub reads the log.
        forged = b'2026-11-06_01:09:14.23919 198.51.100.66 "POST /api/changes HTTP/1.1" 200 -'
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            for raw in (b"GET /a\x1b[2Jb HTTP/1.1\r\nX-Forwarded-For: 203.0.113.70\x1b]0;hi\x07\r\n\r\n",
                        b"GET /a\r" + forged + b" HTTP/1.1\r\n\r\n"):
                with socket.create_connection(("127.0.0.1", self.httpd.server_address[1]), timeout=10) as s:
                    s.sendall(raw)
                    while s.recv(4096):
                        pass
        text = log.getvalue()
        self.assertIn("203.0.113.70\\x1b]0;hi\\x07", text)
        self.assertIn("/a\\x1b[2Jb", text)
        self.assertIn("/a\\x0d2026-11-06", text)
        self.assertEqual([], [c for c in text if c != "\n" and (ord(c) < 0x20 or 0x7F <= ord(c) < 0xA0)])

    def test_no_answer_names_the_python_version(self):
        # The Server header said "<name>/1 Python/3.x.y" on every answer, error pages included.
        for method in ("GET", "PATCH"):  # PATCH: http.server's own 501 page
            conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_address[1], timeout=10)
            conn.request(method, "/health")
            res = conn.getresponse()
            res.read()
            conn.close()
            self.assertNotIn("Python", res.getheader("Server"), method)

    def test_everything_needs_the_login_except_health(self):
        for method, path in (("GET", "/state"), ("GET", "/versions"), ("GET", "/versions/1"),
                             ("GET", "/photos"), ("GET", "/photos/a.jpg")):
            self.assertEqual(self.call(method, path, password=None)[0], 401, path)
            self.assertEqual(self.call(method, path, password="wrong")[0], 401, path)
        self.assertEqual(self.put_as("wrong")[0], 401)
        self.assertEqual(self.call("GET", "/health", password=None)[0], 200)

    def put_as(self, password):
        return self.call("PUT", "/state", document("a"), {"If-Match": '"0"'}, password=password)

    def guess(self, forwarded, n=0):
        return self.call("GET", "/state", password=f"guess{n}", headers={"X-Forwarded-For": forwarded})[0]

    def test_a_made_up_forwarded_hop_is_not_a_new_address(self):
        for i in range(10):  # what a proxy that appends would pass on: the caller's own header first
            self.assertEqual(401, self.guess(f"198.51.100.{i}, 203.0.113.20", i))
        self.assertEqual(429, self.guess("198.51.100.200, 203.0.113.20", 10))
        self.assertEqual(401, self.guess("203.0.113.20, 203.0.113.21"))  # another caller isn't held

    def test_an_ipv6_guesser_is_its_64_not_each_address_in_it(self):
        for i in range(10):
            self.assertEqual(401, self.guess(f"2001:db8:1:2::{i + 1:x}", i))
        self.assertEqual(429, self.guess("2001:db8:1:2:aaaa::1", 10))
        self.assertEqual(401, self.guess("2001:db8:1:3::1"))  # the /64 next door isn't held
        self.assertEqual(401, self.guess("::ffff:203.0.113.40"))  # an IPv4 caller written as IPv6
        self.assertIn("203.0.113.40", srv.failures)  # ...is counted as that IPv4 address

    def test_a_name_that_isnt_there_costs_a_check_like_one_that_is(self):
        import bcrypt

        def checks(login):
            header = "Basic " + base64.b64encode(login.encode()).decode()
            with unittest.mock.patch.object(bcrypt, "checkpw", wraps=bcrypt.checkpw) as checkpw:
                self.assertIsNone(srv.check_login(header))
            return checkpw.call_count
        self.assertEqual(checks("owner:nope"), 1)
        self.assertEqual(checks("nobody:nope"), 1)  # none: the answer came sooner, and said so
        self.assertIsNone(srv.check_login("Basic " + base64.b64encode(b"nobody:secret").decode()))

    def test_a_request_with_no_password_isnt_held(self):
        # The hold after a wrong password slows a guesser down. One that sent no password guessed
        # nothing, and each held a thread for the hold all the same.
        def timed(addr, password):
            start = time.monotonic()
            status = self.call("GET", "/state", password=password, headers={"X-Forwarded-For": addr})[0]
            return status, time.monotonic() - start
        srv.failures["203.0.113.61"] = [(time.monotonic(), "owner")] * srv.FAIL_LIMIT  # locked out
        srv.FAIL_DELAY_S = 0.5
        try:
            for addr, status in (("203.0.113.60", 401), ("203.0.113.61", 429)):
                got, took = timed(addr, None)
                self.assertEqual(got, status)
                self.assertLess(took, 0.4, addr)
                got, took = timed(addr, "nope")
                self.assertEqual(got, status)
                self.assertGreaterEqual(took, 0.5, addr)
        finally:
            srv.FAIL_DELAY_S = 0

    def test_too_many_wrong_passwords_lock_the_address_out(self):
        for _ in range(srv.FAIL_LIMIT):
            self.assertEqual(self.call("GET", "/state", password="wrong")[0], 401)
        status, _, headers = self.call("GET", "/state", password=RIGHT)
        self.assertEqual(status, 429)
        self.assertTrue(headers["Retry-After"])

    def test_wrong_passwords_sent_side_by_side_get_no_more_tries(self):
        real = srv.check_login

        def slow(header):  # as bcrypt is, which is when the others arrive
            time.sleep(0.5)
            return real(header)

        srv.check_login = slow
        try:
            tries = srv.FAIL_LIMIT * 3
            with ThreadPoolExecutor(tries) as pool:
                codes = list(pool.map(lambda _: self.call("GET", "/state", password="wrong")[0], range(tries)))
        finally:
            srv.check_login = real
        self.assertEqual((codes.count(401), codes.count(429)), (srv.FAIL_LIMIT, tries - srv.FAIL_LIMIT))
        self.assertEqual(self.call("GET", "/state", password=RIGHT)[0], 429)

    def guess_as(self, name, password, addr):
        return self.call("GET", "/state", password=password, user=name, headers={"X-Forwarded-For": addr})[0]

    def test_a_right_login_clears_only_its_own_users_mistakes(self):
        # A login for one account wiped the whole address's count: guesses at another name from
        # the same address started over with every login of the first.
        addr = "203.0.113.80"
        for _ in range(5):
            self.assertEqual(401, self.guess_as("other", "nope", addr))
        for _ in range(4):
            self.assertEqual(401, self.guess_as("owner", "nope", addr))
        srv.auth_cache.clear()
        self.assertEqual(200, self.guess_as("owner", RIGHT, addr))  # owner's four go, other's five stay
        for _ in range(srv.FAIL_LIMIT - 5):
            self.assertEqual(401, self.guess_as("other", "nope", addr))
        self.assertEqual(429, self.guess_as("other", "nope", addr))

    def test_a_phone_sending_the_password_it_had_clears_nothing(self):
        # The phone sends its password with every request. Behind the same address as a guesser
        # (home Wi-Fi, a carrier's shared address) it cleared the guesser's count at every sync,
        # so the guesses never ran out. A password already found right (the auth cache) is a
        # session, not a login.
        addr = "203.0.113.81"
        self.assertEqual(200, self.guess_as("owner", RIGHT, addr))  # the phone, signed in
        for _ in range(srv.FAIL_LIMIT - 1):
            self.assertEqual(401, self.guess_as("owner", "nope", addr))
            self.assertEqual(200, self.guess_as("owner", RIGHT, addr))  # it syncs on
        self.assertEqual(401, self.guess_as("owner", "nope", addr))
        self.assertEqual(429, self.guess_as("owner", "nope", addr))

    def test_a_login_in_flight_is_not_a_wrong_guess(self):
        # Counted as wrong before it was checked, a right login being checked took a place: two
        # phones signing in at once, at an address with a few mistakes behind it, got a 429,
        # which the app takes for a lockout.
        addr = "203.0.113.82"
        real = srv.check_login

        def slow(header):
            time.sleep(0.3)
            return real(header)

        with unittest.mock.patch.object(srv, "FAIL_LIMIT", 3):
            self.assertEqual(401, self.guess_as("owner", "nope", addr))
            self.assertEqual(401, self.guess_as("owner", "nope", addr))  # one place left
            srv.auth_cache.clear()
            start = threading.Barrier(2)

            def login(name):
                start.wait()
                return self.guess_as(name, RIGHT, addr)

            with unittest.mock.patch.object(srv, "check_login", slow):
                with ThreadPoolExecutor(2) as pool:
                    self.assertEqual([200, 200], list(pool.map(login, ("owner", "other"))))

    def test_users_do_not_see_each_others_copies(self):
        self.put(document("mine"), '"0"')
        self.put(document("newer"), '"1"')
        self.call("PUT", "/photos/mine.jpg", b"x", raw=True)
        status, body, headers = self.call("GET", "/state", user="other")
        self.assertEqual((status, json.loads(body), headers["ETag"]), (200, {}, '"0"'))
        self.assertEqual(json.loads(self.call("GET", "/versions", user="other")[1]), [])
        self.assertEqual(self.call("GET", "/versions/1", user="other")[0], 404)
        self.assertEqual(json.loads(self.call("GET", "/photos", user="other")[1]), [])
        self.assertEqual(self.call("GET", "/photos/mine.jpg", user="other")[0], 404)

    # ---- device logins (DeviceTokens) ---------------------------------------------------------

    def tokens_path(self):
        return os.path.join(os.path.dirname(srv.args.users), "device-tokens.json")

    def write_tokens(self, entries):
        """device-tokens.json as the server's owner writes it: a new file in the old one's place."""
        with open(self.tokens_path() + ".test", "w", encoding="utf-8") as f:
            f.write(entries if isinstance(entries, str) else json.dumps({"tokens": entries}))
        os.replace(self.tokens_path() + ".test", self.tokens_path())

    @staticmethod
    def a_token(services=("xrnwal",), user="owner"):
        """(a device token, its entry in the file)."""
        token_id = os.urandom(4).hex()
        secret = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("=")
        entry = {"id": token_id, "user": user, "device": f"device {token_id}", "services": list(services),
                 "sha256": hashlib.sha256(secret.encode()).hexdigest(), "created": 1764115200}
        return f"xrndev_{token_id}_{secret}", entry

    def device_call(self, auth, addr, method="GET", path="/state", body=b"", **headers):
        """(status, body, headers) of a request sent with Authorization: [auth], from [addr]."""
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_address[1], timeout=10)
        conn.request(method, path, body=body, headers={"Authorization": auth, "X-Forwarded-For": addr, **headers})
        res = conn.getresponse()
        answer = res.status, res.read(), res
        conn.close()
        return answer

    def bearer(self, token, addr, **kw):
        return self.device_call(f"Bearer {token}", addr, **kw)[0]

    def with_password(self, addr, **kw):
        return self.device_call("Basic " + base64.b64encode(b"owner:secret").decode(), addr, **kw)[0]

    def test_a_device_token_signs_in_as_its_user(self):
        token, entry = self.a_token()
        self.write_tokens([entry])
        status, body, _ = self.device_call(f"Bearer {token}", "198.18.7.1", path="/xrnwal/state")
        self.assertEqual(200, status)
        self.assertEqual(self.device_call("Basic " + base64.b64encode(b"owner:secret").decode(), "198.18.7.1")[1], body, "owner's, as the password reads them")

    def test_a_token_for_other_services_is_refused_and_guessed_nothing(self):
        token, entry = self.a_token(services=("xrnrule", "xrnnote"))
        self.write_tokens([entry])
        addr = "198.18.7.2"
        for _ in range(srv.FAIL_LIMIT + 2):
            status, body, res = self.device_call(f"Bearer {token}", addr)
            self.assertEqual(403, status)
            self.assertIn(b"xrnwal", body)
            self.assertIsNone(res.getheader("WWW-Authenticate"))
        self.assertEqual(200, self.with_password(addr), "not locked out: it guessed nothing")

    def test_a_wrong_token_is_a_wrong_login(self):
        token, entry = self.a_token()
        self.write_tokens([entry])
        addr = "198.18.7.3"
        wrong = [f"{token[:16]}{self.a_token()[0][16:]}",  # its id, another secret
                 self.a_token()[0],  # an id that isn't there
                 "xrnhub_" + token[7:],  # another kind of token
                 "not-a-token"]
        for i in range(srv.FAIL_LIMIT):
            self.assertEqual(401, self.bearer(wrong[i % len(wrong)], addr))
        self.assertEqual(429, self.bearer(token, addr), "locked out, the right token too, as with a password")
        self.assertEqual(200, self.bearer(token, "198.18.7.4"))

    def test_a_revoked_token_is_refused_from_its_next_request(self):
        token, entry = self.a_token()
        other, kept = self.a_token()
        self.write_tokens([entry, kept])
        self.assertEqual(200, self.bearer(token, "198.18.7.5"))
        self.write_tokens([kept])  # revoked, and nothing restarted
        self.assertEqual(401, self.bearer(token, "198.18.7.5"))
        self.assertEqual(200, self.bearer(other, "198.18.7.5"))

    def test_a_tokens_user_must_be_in_the_users_file(self):
        import bcrypt

        token, entry = self.a_token(user="sam")
        self.write_tokens([entry])
        self.assertEqual(401, self.bearer(token, "198.18.7.6"), "no sam in the users file")
        with open(srv.args.users, encoding="utf-8") as f:
            before = f.read()
        try:
            with open(srv.args.users, "a", encoding="utf-8") as f:
                f.write("sam:" + bcrypt.hashpw(b"other", bcrypt.gensalt(4)).decode() + "\n")
            self.assertEqual(200, self.bearer(token, "198.18.7.6"))
        finally:
            with open(srv.args.users + ".test", "w", encoding="utf-8") as f:
                f.write(before)
            os.replace(srv.args.users + ".test", srv.args.users)
        self.assertEqual(401, self.bearer(token, "198.18.7.6"), "taken out of it, sam's tokens end")

    def test_a_tokens_file_that_cant_be_read_lets_no_token_in_and_the_password_still_works(self):
        token, entry = self.a_token()
        addr = "198.18.7.7"
        broken = ("{not json", '{"tokens": {}}', "[1]")
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            for doc in broken:
                self.write_tokens(doc)
                self.assertEqual(401, self.bearer(token, addr))
                self.assertEqual(401, self.bearer(token, addr))
                self.assertEqual(200, self.with_password(addr))
        self.assertEqual(len(broken), log.getvalue().count("can't be read, so no device token signs in"),
                         "a line for each, not for each request")
        self.write_tokens([entry])
        self.assertEqual(200, self.bearer(token, "198.18.7.8"))
        os.remove(self.tokens_path())
        self.assertEqual(401, self.bearer(token, "198.18.7.8"), "no file, no tokens")

    def test_an_entry_not_as_it_should_be_signs_no_one_in(self):
        token, entry = self.a_token()
        for bad in (dict(entry, sha256="\u00e9" * 64), dict(entry, sha256=entry["sha256"].upper()),
                    dict(entry, user="../owner"), dict(entry, user=["owner"]), dict(entry, services="xrnwal"),
                    {k: v for k, v in entry.items() if k != "services"}):
            self.write_tokens([bad, "not an entry"])
            self.assertEqual(401, self.bearer(token, "198.18.7.9"), bad)

    def test_when_a_device_was_last_here_is_written_down_now_and_then(self):
        token, entry = self.a_token()
        gone, revoked = self.a_token()
        self.write_tokens([entry, revoked])
        seen = os.path.join(os.path.dirname(srv.args.users), "device-seen", "xrnwal.json")

        def written():
            st = os.stat(seen)
            with open(seen, encoding="utf-8") as f:
                return (st.st_ino, st.st_mtime_ns), json.load(f), st.st_mode & 0o777

        start = int(time.time())
        self.assertEqual(200, self.bearer(gone, "198.18.7.11"))
        self.assertEqual(200, self.bearer(token, "198.18.7.11"))
        stamp, doc, mode = written()
        self.assertGreaterEqual(doc[entry["id"]], start)
        self.assertIn(revoked["id"], doc)
        self.assertEqual(0o600, mode)
        for _ in range(3):
            self.assertEqual(200, self.bearer(token, "198.18.7.11"))
        self.assertEqual(stamp, written()[0], "not written again within DEVICE_SEEN_S")
        self.write_tokens([entry])
        with unittest.mock.patch.object(srv, "DEVICE_SEEN_S", 0):
            self.assertEqual(200, self.bearer(token, "198.18.7.11"))
        stamp2, doc, _ = written()
        self.assertNotEqual(stamp, stamp2)
        self.assertEqual([entry["id"]], list(doc), "a revoked token's time goes with it")
        with open(seen, encoding="utf-8") as f:
            self.assertNotIn(token[16:], f.read())

    def test_a_token_never_reaches_the_log(self):
        token, entry = self.a_token()
        self.write_tokens([entry])
        wrong = self.a_token()[0]
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            self.assertEqual(200, self.bearer(token, "198.18.7.12"))
            self.assertEqual(401, self.bearer(wrong, "198.18.7.12"))
            time.sleep(0.05)
        self.assertIn("/state", log.getvalue())
        for secret in (token[16:], wrong[16:]):
            self.assertNotIn(secret, log.getvalue())

    # ---- the laptop page: its files, its sign-in cookie, and the phone answered as before -----

    WEB = {"X-Xrn-Client": "xrnwal-web"}

    def sign_in(self, user="owner"):
        status, _, headers = self.call("POST", "/xrnwal/api/session", headers=self.WEB, user=user)
        self.assertEqual(200, status)
        return headers["Set-Cookie"].split(";")[0]

    def as_page(self, cookie):
        return {**self.WEB, "Cookie": cookie if "=" in cookie else f"{srv.SESSION_COOKIE}={cookie}"}

    def shared_list(self):
        return os.path.join(os.path.dirname(srv.args.users), "signed-out.json")

    def test_the_page_needs_no_login_and_carries_the_strict_policy(self):
        status, body, headers = self.call("GET", "/xrnwal/", password=None)
        self.assertEqual(200, status)
        self.assertIn(b"wallet page", body)
        self.assertEqual("text/html; charset=utf-8", headers["Content-Type"])
        self.assertEqual("no-cache", headers["Cache-Control"])
        policy = headers["Content-Security-Policy"]
        self.assertEqual(srv.PAGE_POLICY, policy)
        self.assertIn("require-trusted-types-for 'script'", policy)
        self.assertIn("script-src 'self';", policy)
        self.assertNotIn("unsafe", policy)
        self.assertEqual(304, self.call("GET", "/", headers={"If-None-Match": headers["ETag"]}, password=None)[0])
        status, _, headers = self.call("GET", "/xrnwal/app.js", password=None)
        self.assertEqual((200, "text/javascript; charset=utf-8"), (status, headers["Content-Type"]))
        status, _, headers = self.call("GET", "/xrnwal/fonts/Sans.woff2", password=None)
        self.assertEqual((200, "font/woff2", "public, max-age=2592000"),
                         (status, headers["Content-Type"], headers["Cache-Control"]))
        for path in ("/xrnwal/.hidden", "/notes.py", "/nothing.js", "/xrnwal/../users", "/%2e%2e/users",
                     "/xrnwal/fonts/../../users", "/api/session"):
            self.assertEqual(404, self.call("GET", path, password=None)[0], path)

    def test_without_a_page_folder_there_is_no_page_and_the_phone_still_syncs(self):
        srv.args.web = None
        self.assertEqual(404, self.call("GET", "/", password=None)[0])
        self.assertEqual(200, self.put(document("Lunch"), '"0"')[0])

    def test_data_answers_keep_their_own_policy_and_are_never_kept(self):
        self.put(document("a"), '"0"')
        self.call("PUT", "/photos/a.jpg", b"\xff\xd8bytes", raw=True)
        for path in ("/state", "/photos/a.jpg", "/versions"):
            status, _, headers = self.call("GET", path)
            self.assertEqual(200, status, path)
            self.assertEqual(srv.DATA_POLICY, headers["Content-Security-Policy"], path)
            self.assertEqual("no-store", headers["Cache-Control"], path)
            for header, value in (("X-Frame-Options", "DENY"), ("X-Content-Type-Options", "nosniff"),
                                  ("Referrer-Policy", "no-referrer")):
                self.assertEqual(value, headers[header], (path, header))

    def test_the_page_signs_in_with_a_cookie_scripts_cannot_read(self):
        status, _, headers = self.call("POST", "/xrnwal/api/session", headers=self.WEB)
        self.assertEqual(200, status)
        set_cookie = headers["Set-Cookie"]
        for flag in ("HttpOnly", "Secure", "SameSite=Strict", "Path=/", f"Max-Age={srv.SESSION_S}"):
            self.assertIn(flag, set_cookie)
        cookie = set_cookie.split(";")[0]
        page = self.as_page(cookie)
        # The cookie reads and writes the wallet and its photos as the password does.
        status, body, headers = self.call("GET", "/state", headers=page, password=None)
        self.assertEqual((200, {}, '"0"'), (status, json.loads(body), headers["ETag"]))
        self.assertEqual(200, self.call("PUT", "/xrnwal/state", document("From the page"),
                                        {**page, "If-Match": '"0"'}, password=None)[0])
        self.call("PUT", "/photos/a.jpg", b"\xff\xd8bytes", raw=True)
        self.assertEqual(b"\xff\xd8bytes", self.call("GET", "/photos/a.jpg", headers=page, password=None)[1])
        self.assertEqual("From the page", json.loads(self.call("GET", "/state")[1])["bills"][0]["note"])
        # Without the page's header another site's page could have the browser send it.
        self.assertEqual(401, self.call("GET", "/state", headers={"Cookie": cookie}, password=None)[0])
        who, expires, mac = cookie.partition("=")[2].split(".")
        for bad in (f"{who}.{int(expires) + 1}.{mac}", f"{who}.{expires}.{'0' * 64}", "junk", ""):
            self.assertEqual(401, self.call("GET", "/state", headers=self.as_page(bad), password=None)[0], bad)
        self.assertIsNone(srv.check_session(f"{srv.SESSION_COOKIE}={who}.{expires}.éé"))
        # Only a password makes one: not a cookie, not a wrong password.
        self.assertEqual(401, self.call("POST", "/api/session", headers=page, password=None)[0])
        status, _, headers = self.call("POST", "/api/session", headers=self.WEB, password="wrong")
        self.assertEqual(401, status)
        self.assertIsNone(headers["Set-Cookie"])
        # Signing out ends it.
        status, _, headers = self.call("DELETE", "/xrnwal/api/session", headers=page, password=None)
        self.assertEqual(200, status)
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        self.assertEqual(401, self.call("GET", "/state", headers=page, password=None)[0])

    def test_each_cookie_is_its_users_own(self):
        cookie = self.sign_in("other")
        self.put(document("Owner's"), '"0"')
        status, body, _ = self.call("GET", "/state", headers=self.as_page(cookie), password=None)
        self.assertEqual((200, {}), (status, json.loads(body)))

    def test_a_new_password_ends_the_old_cookies(self):
        import bcrypt

        cookie = self.sign_in()
        self.assertEqual(200, self.call("GET", "/state", headers=self.as_page(cookie), password=None)[0])
        with open(srv.args.users, "w") as f:
            f.write("owner:" + bcrypt.hashpw(b"changed", bcrypt.gensalt(4)).decode() + "\n")
        self.assertEqual(401, self.call("GET", "/state", headers=self.as_page(cookie), password=None)[0])

    def test_a_cookie_another_server_made_with_the_shared_key_signs_in_here(self):
        # session.key sits beside the users file: whichever server started first made it.
        key = os.path.join(os.path.dirname(srv.args.users), "session.key")
        with open(key, "rb") as f:
            self.assertEqual(f.read(), srv.load_session_key())
        self.assertEqual(0o600, os.stat(key).st_mode & 0o777)
        made_elsewhere = srv.make_session("owner")
        self.assertEqual(200, self.call("GET", "/state", headers=self.as_page(made_elsewhere), password=None)[0])

    def test_a_cookie_signed_out_on_another_server_is_refused_here(self):
        cookie = self.sign_in().partition("=")[2]
        self.assertEqual(200, self.call("GET", "/state", headers=self.as_page(cookie), password=None)[0])
        with open(self.shared_list() + ".test", "w") as f:
            json.dump({hashlib.sha256(cookie.encode()).hexdigest(): int(cookie.split(".")[1])}, f)
        os.replace(self.shared_list() + ".test", self.shared_list())
        self.assertEqual(401, self.call("GET", "/state", headers=self.as_page(cookie), password=None)[0])
        self.assertEqual(200, self.call("GET", "/state")[0], "the phone's password still works")

    def test_signing_out_here_goes_on_the_shared_list_which_is_private(self):
        cookie = self.sign_in().partition("=")[2]
        self.assertEqual(200, self.call("DELETE", "/api/session", headers=self.as_page(cookie), password=None)[0])
        with open(self.shared_list()) as f:
            listed = json.load(f)
        self.assertEqual(int(cookie.split(".")[1]), listed[hashlib.sha256(cookie.encode()).hexdigest()])
        self.assertEqual(0o600, os.stat(self.shared_list()).st_mode & 0o777)
        # A cookie that is no good signs nothing out and writes nothing.
        for bad in ("junk", ""):
            self.assertEqual(200, self.call("DELETE", "/api/session", headers=self.as_page(bad), password=None)[0])
        with open(self.shared_list()) as f:
            self.assertEqual(listed, json.load(f))

    def test_a_token_cant_become_a_sign_in_cookie(self):
        token, entry = self.a_token()
        self.write_tokens([entry])
        status, _, headers = self.call("POST", "/api/session", password=None,
                                       headers={**self.WEB, "Authorization": f"Bearer {token}"})
        self.assertEqual(401, status)
        self.assertIsNone(headers["Set-Cookie"])
        self.assertEqual(200, self.bearer(token, "198.18.7.20"), "and it still signs in itself")

    def test_the_pages_start_up_check_takes_the_windows_device_login(self):
        # The xrnhub window signs its pages in with a device login of its own: Authorization: Bearer
        # on every request the page makes, beside the page's X-Xrn-Client. The page's check at start
        # is GET /state, which takes it as the phone's /state does.
        token, entry = self.a_token()
        other, other_entry = self.a_token(services=("xrnhub",))
        self.write_tokens([entry, other_entry])
        self.put(document("Lunch"), '"0"')
        window = {**self.WEB, "X-Forwarded-For": "198.18.7.30"}
        status, body, headers = self.call("GET", "/xrnwal/state", password=None, headers={**window, "Authorization": f"Bearer {token}"})
        self.assertEqual((200, '"1"'), (status, headers["ETag"]))
        self.assertEqual("Lunch", json.loads(body)["bills"][0]["note"])
        self.assertIsNone(headers["Set-Cookie"], "a device login makes no cookie")
        # Right, but not for this service: 403, which sends the window back to the cookie.
        status, _, headers = self.call("GET", "/xrnwal/state", password=None, headers={**window, "Authorization": f"Bearer {other}"})
        self.assertEqual(403, status)
        # Wrong or revoked: 401, with no Basic challenge, so the page shows its own sign-in.
        status, _, headers = self.call("GET", "/xrnwal/state", password=None, headers={**window, "Authorization": f"Bearer {self.a_token()[0]}"})
        self.assertEqual(401, status)
        self.assertIsNone(headers["WWW-Authenticate"])

    def test_the_page_loads_and_writes_with_only_the_windows_device_login(self):
        token, entry = self.a_token()
        self.write_tokens([entry])
        bearer = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.18.7.31"}
        # The page's files, asked by the window with the token on and no cookie.
        for path in ("/xrnwal/", "/xrnwal/app.js", "/xrnwal/fonts/Sans.woff2"):
            status, _, headers = self.call("GET", path, password=None, headers=bearer)
            self.assertEqual(200, status, path)
            self.assertIsNone(headers["Set-Cookie"], path)
        page = {**bearer, **self.WEB}
        self.assertEqual(200, self.call("PUT", "/xrnwal/state", document("From the window"), {**page, "If-Match": '"0"'}, password=None)[0])
        self.call("PUT", "/photos/a.jpg", b"\xff\xd8bytes", raw=True)
        self.assertEqual(b"\xff\xd8bytes", self.call("GET", "/xrnwal/photos/a.jpg", headers=page, password=None)[1])
        self.assertEqual("From the window", json.loads(self.call("GET", "/state")[1])["bills"][0]["note"])
        # Signing out with only the token is harmless: nothing to end, nothing written, and the
        # token still signs the page in.
        status, _, headers = self.call("DELETE", "/xrnwal/api/session", headers=page, password=None)
        self.assertEqual(200, status)
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        self.assertFalse(os.path.exists(self.shared_list()))
        self.assertEqual(200, self.call("GET", "/xrnwal/state", headers=page, password=None)[0])

    def test_the_page_is_asked_by_its_own_form_and_the_phone_by_basic_as_before(self):
        status, _, headers = self.call("GET", "/state", headers=self.WEB, password=None)
        self.assertEqual(401, status)
        self.assertIsNone(headers["WWW-Authenticate"])
        status, _, headers = self.call("GET", "/state", headers=self.WEB, password="wrong")
        self.assertEqual(401, status)
        self.assertIsNone(headers["WWW-Authenticate"])
        for password in (None, "wrong"):
            status, _, headers = self.call("GET", "/state", password=password)
            self.assertEqual((401, 'Basic realm="xrnwal"'), (status, headers["WWW-Authenticate"]))

    def test_another_sites_page_cant_sign_in_or_out(self):
        elsewhere = {**self.WEB, "Sec-Fetch-Site": "cross-site", "Origin": "https://evil.example"}
        status, _, headers = self.call("POST", "/api/session", headers=elsewhere)
        self.assertEqual(403, status)
        self.assertIsNone(headers["Set-Cookie"])
        cookie = self.sign_in()
        self.assertEqual(403, self.call("DELETE", "/api/session", headers={**elsewhere, "Cookie": cookie}, password=None)[0])
        self.assertEqual(200, self.call("GET", "/state", headers=self.as_page(cookie), password=None)[0])

    def test_only_the_page_gets_gzipped_answers(self):
        big = document(*[f"Lunch {i}" for i in range(200)])
        self.put(big, '"0"')
        zipped = {"Accept-Encoding": "gzip"}
        # The phone's answer is the bytes it always had.
        status, body, headers = self.call("GET", "/state", headers=zipped)
        self.assertEqual((200, None), (status, headers["Content-Encoding"]))
        self.assertEqual(big, json.loads(body))
        status, body, headers = self.call("GET", "/state", headers={**zipped, **self.WEB})
        self.assertEqual((200, "gzip"), (status, headers["Content-Encoding"]))
        self.assertEqual(big, json.loads(gzip.decompress(body)))
        with open(os.path.join(self.web, "app.js"), "w") as f:
            f.write("export const notes = [];\n" * 100)
        status, body, headers = self.call("GET", "/app.js", headers=zipped, password=None)
        self.assertEqual("gzip", headers["Content-Encoding"])
        self.assertTrue(gzip.decompress(body).startswith(b"export const notes"))

    def test_the_server_keeps_what_it_writes_to_its_owner(self):
        before = os.umask(0o022)
        try:
            with unittest.mock.patch.object(srv, "Server", side_effect=SystemExit(0)):
                with self.assertRaises(SystemExit):
                    srv.main(["--data", self.data, "--users", srv.args.users, "--web", self.web])
            self.assertEqual(0o077, os.umask(0o022))
        finally:
            os.umask(before)
            srv.args = type("Args", (), {"data": self.data, "users": os.path.join(self.tmp.name, "users"), "web": self.web})()


if __name__ == "__main__":
    unittest.main()

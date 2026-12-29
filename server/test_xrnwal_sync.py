"""Tests for xrnwal-sync.py: the If-Match rule, the upload hash, earlier copies, photos, logins.

    python3 -m unittest server/test_xrnwal_sync.py     (from the repo root; needs bcrypt)
"""
import base64
import calendar
import gzip
import hashlib
import http.client
import importlib.util
import io
import json
import os
import random
import re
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
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("xrnwal_sync", os.path.join(HERE, "xrnwal-sync.py"))
srv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srv)

RIGHT = "secret"


def bill(bill_id, note, cents, ledger=1, account=1, category=1, at=1797000000000):
    """A made-up expense, every field the phone writes."""
    return {"id": bill_id, "ledgerId": ledger, "type": 0, "categoryId": category, "accountId": account,
            "toAccountId": None, "amountCents": cents, "currency": "AUD", "rate": 1.0, "feeCents": 0,
            "toAmountCents": None, "note": note, "photo": None, "atMillis": at, "inBudget": True,
            "recurringId": None, "offsetSeconds": 36000}


def wallet():
    """A made-up wallet in the phone's copy format (version 3)."""
    return {
        "version": 3,
        "settings": json.dumps({"baseCurrency": "AUD", "weekStart": 1, "accent": 4280391411}, separators=(",", ":")),
        "ledgers": [{"id": 1, "name": "Daily", "cover": 0, "currency": "AUD", "sort": 0},
                    {"id": 2, "name": "Trip", "cover": 1, "currency": "AUD", "sort": 1}],
        "accounts": [{"id": 1, "name": "Cash", "kind": 0, "currency": "AUD", "openingCents": 5000, "sort": 0},
                     {"id": 2, "name": "Card", "kind": 1, "currency": "AUD", "openingCents": 0, "sort": 1}],
        "categories": [{"id": 1, "type": 0, "name": "Food", "icon": "f", "parentId": None, "active": True, "sort": 0},
                       {"id": 2, "type": 0, "name": "Transport", "icon": "t", "parentId": None, "active": True, "sort": 1}],
        "tags": [{"id": 1, "name": "Weekend", "color": 4294947584, "sort": 0},
                 {"id": 2, "name": "Work", "color": 4280391411, "sort": 1}],
        "bills": [bill(1, "Lunch", 1250), bill(2, "Bus", 420, category=2), bill(4, "Coffee", 550),
                  bill(6, "Museum", 2000, ledger=2)],
        "billTags": [{"billId": 1, "tagId": 1}, {"billId": 2, "tagId": 2}, {"billId": 6, "tagId": 1}],
        "budgets": [], "recurring": [], "plans": [], "deposits": [], "checklists": [], "checklistItems": [],
        "reminders": [],
        "rates": [{"code": "EUR", "rate": 1.65, "sort": 0}, {"code": "USD", "rate": 1.52, "sort": 1}],
        "adjustments": [],
    }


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


class ServerCase(unittest.TestCase):
    """A server on a throwaway folder, with two users, "owner" and "other"."""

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
        srv.logins = srv.SharedLogin(srv.args.users, "xrnwal")
        srv.static_files.clear()
        srv.FAIL_DELAY_S = 0
        srv.logins.failures.clear()
        srv.logins.checking.clear()
        srv.pruned.clear()
        srv.logins.cache.clear()
        srv.logs.clear()
        srv.heads.clear()
        srv.kept_facts.clear()
        srv.prices_due.clear()
        srv.rate_files.clear()
        srv.rate_list = (None, [])
        srv.rate_columns.clear()
        srv.clock = time.time
        self.addCleanup(setattr, srv, "clock", time.time)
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


class SyncServerTest(ServerCase):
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

    def test_each_earlier_copy_is_listed_with_its_tag(self):
        # A phone updating from 1.7.2 finds the copy it last had by its version and tag.
        tags = [self.put(document(n), f'"{i}"')[2]["X-Tag"] for i, n in enumerate(("one", "two", "three"))]
        earlier = json.loads(self.call("GET", "/versions")[1])
        self.assertEqual([(e["version"], e["tag"]) for e in earlier], [(2, tags[1]), (1, tags[0])])
        self.assertTrue(all(tags))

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

    def reads(self):
        """Every kept copy read from now on, as [(its name, whether `lock` was held)]."""
        seen, read_doc = [], srv.read_doc

        def read(path):
            seen.append((os.path.basename(path), srv.lock.locked()))
            return read_doc(path)

        patch = unittest.mock.patch.object(srv, "read_doc", read)
        patch.start()
        self.addCleanup(patch.stop)
        return seen

    def test_an_earlier_copy_is_read_once_and_no_one_waits_for_it(self):
        # Every sweep read all of them again, with `lock` held: 11 s for 80 copies of 10,000 bills.
        self.call("PUT", "/photos/a.jpg", b"x", raw=True)
        for i in range(6):
            self.put(document(f"n{i}", photo="a.jpg"), f'"{i}"')
        srv.kept_facts.clear()  # as after a restart
        seen = self.reads()
        srv.prune_photos("owner", force=True)
        self.assertEqual([("1.json", False), ("2.json", False), ("3.json", False), ("4.json", False), ("5.json", False)],
                         sorted(s for s in seen if s[0][0] in "12345" and len(s[0]) == 6))
        self.assertEqual([], [name for name, locked in seen if locked])
        listed = json.loads(self.call("GET", "/versions")[1])
        self.assertEqual([5, 4, 3, 2, 1], [c["version"] for c in listed])
        del seen[:]
        srv.prune_photos("owner", force=True)
        self.assertEqual(listed, json.loads(self.call("GET", "/versions")[1]))
        self.assertEqual([], seen)
        self.put(document("n6"), '"6"')
        self.assertEqual([6, 5, 4, 3, 2, 1], [c["version"] for c in json.loads(self.call("GET", "/versions")[1])])
        self.assertEqual(["6.json"], [name for name, _ in seen])

    def test_an_earlier_copy_put_back_by_hand_is_read_again(self):
        for i in range(3):
            self.put(document(f"n{i}"), f'"{i}"')
        self.assertEqual([1, 1], [c["bills"] for c in json.loads(self.call("GET", "/versions")[1])])
        path = os.path.join(self.data, "users", "owner", "history", "1.json")
        with open(path) as f:
            doc = json.load(f)
        doc["data"]["bills"] = []
        with open(path, "w") as f:
            json.dump(doc, f)
        self.assertEqual([1, 0], [c["bills"] for c in json.loads(self.call("GET", "/versions")[1])])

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

    def test_what_cannot_be_written_or_read_back_is_refused_before_anything_is_written(self):
        # Half an emoji raised as it was written, after the copy it replaced was filed: no answer.
        # A number past the largest was written as Infinity, which no device reads as JSON.
        self.put(document("kept"), '"0"')
        for value in (rb'"\ud83d"', b"1e999", b"NaN", b"-Infinity"):
            with self.subTest(value=value):
                status, _, _ = self.call("PUT", "/state", b'{"bills":[{"id":0,"note":' + value + b"}]}",
                                         {"If-Match": '"1"'}, raw=True)
                self.assertEqual(400, status)
                status, _, _ = self.call("POST", "/changes", b'{"base":1,"changes":[{"table":"bills","id":0,"set":{"note":'
                                         + value + b"}}]}", raw=True)
                self.assertEqual(400, status)
        self.assertEqual(document("kept"), json.loads(self.call("GET", "/state")[1]))
        self.assertEqual([], json.loads(self.call("GET", "/versions")[1]))
        whole = rb'{"bills":[{"id":0,"note":"\ud83d\ude00"}]}'
        self.assertEqual(200, self.call("PUT", "/state", whole, {"If-Match": '"1"'}, raw=True)[0])
        self.assertEqual("\U0001f600", json.loads(self.call("GET", "/state")[1])["bills"][0]["note"])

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
        self.assertIn("203.0.113.40", srv.logins.failures)  # ...is counted as that IPv4 address

    def test_a_name_that_isnt_there_costs_a_check_like_one_that_is(self):
        import bcrypt

        def checks(name, password):
            with unittest.mock.patch.object(bcrypt, "checkpw", wraps=bcrypt.checkpw) as checkpw:
                self.assertEqual(401, self.guess_as(name, password, "203.0.113.62"))
            return checkpw.call_count
        self.assertEqual(checks("owner", "nope"), 1)
        self.assertEqual(checks("nobody", "nope"), 1)  # none: the answer came sooner, and said so
        self.assertEqual(1, checks("nobody", "secret"))

    def test_a_request_with_no_password_isnt_held(self):
        # The hold after a wrong password slows a guesser down. One that sent no password guessed
        # nothing, and each held a thread for the hold all the same.
        def timed(addr, password):
            start = time.monotonic()
            status = self.call("GET", "/state", password=password, headers={"X-Forwarded-For": addr})[0]
            return status, time.monotonic() - start
        srv.logins.failures["203.0.113.61"] = {i: (time.monotonic(), "owner", ()) for i in range(srv.FAIL_LIMIT)}  # locked out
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
        for i in range(srv.FAIL_LIMIT):
            self.assertEqual(self.call("GET", "/state", password=f"wrong {i}")[0], 401)
        status, _, headers = self.call("GET", "/state", password=RIGHT)
        self.assertEqual(status, 429)
        self.assertTrue(headers["Retry-After"])

    def test_wrong_passwords_sent_side_by_side_get_no_more_tries(self):
        real = srv.logins.check_password

        def slow(*login):  # as bcrypt is, which is when the others arrive
            time.sleep(0.5)
            return real(*login)

        srv.logins.check_password = slow
        try:
            tries = srv.FAIL_LIMIT * 3
            with ThreadPoolExecutor(tries) as pool:
                codes = list(pool.map(lambda i: self.call("GET", "/state", password=f"wrong {i}")[0], range(tries)))
        finally:
            srv.logins.check_password = real
        self.assertEqual((codes.count(401), codes.count(429)), (srv.FAIL_LIMIT, tries - srv.FAIL_LIMIT))
        self.assertEqual(self.call("GET", "/state", password=RIGHT)[0], 429)

    def guess_as(self, name, password, addr):
        return self.call("GET", "/state", password=password, user=name, headers={"X-Forwarded-For": addr})[0]

    def test_a_right_login_clears_only_its_own_users_mistakes(self):
        # A login for one account wiped the whole address's count: guesses at another name from
        # the same address started over with every login of the first.
        addr = "203.0.113.80"
        for i in range(5):
            self.assertEqual(401, self.guess_as("other", f"nope {i}", addr))
        for i in range(4):
            self.assertEqual(401, self.guess_as("owner", f"more {i}", addr))
        srv.logins.cache.clear()
        self.assertEqual(200, self.guess_as("owner", RIGHT, addr))  # owner's four go, other's five stay
        for i in range(srv.FAIL_LIMIT - 5):
            self.assertEqual(401, self.guess_as("other", f"again {i}", addr))
        self.assertEqual(429, self.guess_as("other", "nope", addr))

    def test_a_phone_sending_the_password_it_had_clears_nothing(self):
        # The phone sends its password with every request. Behind the same address as a guesser
        # (home Wi-Fi, a carrier's shared address) it cleared the guesser's count at every sync,
        # so the guesses never ran out. A password already found right (the auth cache) is a
        # session, not a login.
        addr = "203.0.113.81"
        self.assertEqual(200, self.guess_as("owner", RIGHT, addr))  # the phone, signed in
        for i in range(srv.FAIL_LIMIT - 1):
            self.assertEqual(401, self.guess_as("owner", f"nope {i}", addr))
            self.assertEqual(200, self.guess_as("owner", RIGHT, addr))  # it syncs on
        self.assertEqual(401, self.guess_as("owner", "nope", addr))
        self.assertEqual(429, self.guess_as("owner", "nope", addr))

    def test_a_login_in_flight_is_not_a_wrong_guess(self):
        # Counted as wrong before it was checked, a right login being checked took a place: two
        # phones signing in at once, at an address with a few mistakes behind it, got a 429,
        # which the app takes for a lockout.
        addr = "203.0.113.82"
        real = srv.logins.check_password

        def slow(*login):
            time.sleep(0.3)
            return real(*login)

        with unittest.mock.patch.object(srv, "FAIL_LIMIT", 3):
            self.assertEqual(401, self.guess_as("owner", "nope", addr))
            self.assertEqual(401, self.guess_as("owner", "nope", addr))  # one place left
            srv.logins.cache.clear()
            start = threading.Barrier(2)

            def login(name):
                start.wait()
                return self.guess_as(name, RIGHT, addr)

            with unittest.mock.patch.object(srv.logins, "check_password", slow):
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
        for bad in wrong + [self.a_token()[0] for _ in range(srv.FAIL_LIMIT - len(wrong))]:
            self.assertEqual(401, self.bearer(bad, addr))
        self.assertEqual(429, self.bearer(wrong[0], addr), "locked out")
        self.assertEqual(200, self.bearer(token, addr), "but the right token is no guess")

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
                # 503, not 401: it may be right, and a 401 has the device take it for a wrong one.
                self.assertEqual(503, self.bearer(token, addr))
                self.assertEqual(503, self.bearer(token, addr))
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
        return {**self.WEB, "Cookie": cookie if "=" in cookie else f"{srv.logins.cookie}={cookie}"}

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
        self.assertIsNone(srv.logins.check_session(f"{srv.logins.cookie}={who}.{expires}.éé"))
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
            self.assertEqual(f.read(), srv.logins.session_key)
        self.assertEqual(0o600, os.stat(key).st_mode & 0o777)
        made_elsewhere = srv.logins.make_session("owner")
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


class OlderAppTest(ServerCase):
    def test_an_older_app_can_not_put_its_copy_over_a_newer_one(self):
        """An app from before copy version 4 drops the tables it doesn't know when it writes. Its
        whole copy over a version 4 copy would take holdings, people's shares and the rest away, so
        it is refused, even when the app says its copy replaces this one."""
        newer = {**document("Lunch"), "version": 4, "holdings": [{"id": 1, "name": "Index fund", "kind": 0}]}
        status, _, headers = self.put(newer, "*")
        self.assertEqual(status, 200)
        older = {**document("Lunch", "Coffee"), "version": 3}
        for base in (headers["ETag"], "*"):
            status, body, _ = self.put(older, base)
            self.assertEqual(status, 409, base)
            self.assertIn(b"newer version of the app", body)
        status, body, _ = self.call("GET", "/state")
        self.assertEqual(json.loads(body)["holdings"], newer["holdings"])
        # Copies before version 4 replace each other as they always did, and a version 4 app writes.
        self.assertEqual(self.put({**newer, "bills": []}, headers["ETag"])[0], 200)

    def test_copies_before_version_4_still_replace_each_other(self):
        status, _, headers = self.put({**document("Lunch"), "version": 3}, "*")
        self.assertEqual(status, 200)
        self.assertEqual(self.put({**document("Tea"), "version": 2}, headers["ETag"])[0], 200)

    def test_a_version_4_app_can_not_put_its_copy_over_a_version_5_one(self):
        """A 2.0 phone writes ledgers without `archived` (docs/archived.md), so once a ledger is
        archived its whole copy would bring the ledger back into every figure: refused, as an app
        from before version 4 is over a version 4 copy."""
        newer = {**wallet(), "version": 5}
        newer["ledgers"] = [{**newer["ledgers"][0], "archived": False}, {**newer["ledgers"][1], "archived": True}]
        status, _, headers = self.put(newer, "*")
        self.assertEqual(status, 200)
        older = {**wallet(), "version": 4}
        older["bills"] = older["bills"] + [bill(9, "Recorded by a rule", 1500, ledger=2)]
        for base in (headers["ETag"], "*"):
            status, body, _ = self.put(older, base)
            self.assertEqual(status, 409, base)
            self.assertIn(b"newer version of the app", body)
        status, body, got = self.call("GET", "/state")
        self.assertEqual(json.loads(body), newer)
        self.assertEqual(got["ETag"], headers["ETag"])
        # A version 5 app writes over it, archived or not.
        self.assertEqual(self.put({**newer, "bills": []}, headers["ETag"])[0], 200)


class ChangesTest(ServerCase):
    """Sync by changes: POST /changes, GET /changes, and whole copies turned into changes."""

    def start(self, doc=None):
        """A wallet on the server, version 1; its tag."""
        status, _, headers = self.put(doc or wallet(), '"0"')
        self.assertEqual(200, status)
        return headers["X-Tag"]

    def post(self, changes, base, tag=None, device="Phone", user="owner", headers=None, **body):
        payload = {"base": base, "changes": changes, **body}
        if tag is not None:
            payload["tag"] = tag
        status, raw, got = self.call("POST", "/changes", payload, {"X-Device": device, **(headers or {})}, user=user)
        try:
            answer = json.loads(raw) if raw else None
        except ValueError:
            answer = raw
        return status, answer, got

    def listen(self, after, wait=0, tag=None, user="owner"):
        query = f"/changes?after={after}&wait={wait}" + (f"&tag={tag}" if tag else "")
        status, raw, headers = self.call("GET", query, user=user)
        return status, (json.loads(raw) if raw else None), headers

    def copy(self, user="owner"):
        return json.loads(self.call("GET", "/state", user=user)[1])

    @staticmethod
    def rows(doc, table):
        keys = {"rates": ("code",), "billTags": ("billId", "tagId"), "prices": ("symbol", "epochDay")}.get(table, ("id",))
        return {tuple(r[k] for k in keys): r for r in doc.get(table, [])}

    def test_a_change_goes_into_the_copy_and_the_answer_says_how_it_stands(self):
        tag = self.start()
        made = bill(5, "Dinner", 3200)
        status, answer, headers = self.post([
            {"table": "bills", "id": 5, "set": made, "new": True},
            {"table": "bills", "id": 1, "set": {"note": "Lunch with Sam"}},
            {"table": "bills", "id": 2, "delete": True},
            {"table": "billTags", "id": {"billId": 2, "tagId": 2}, "delete": True},
        ], 1, tag)
        self.assertEqual(200, status)
        self.assertEqual((2, [], []), (answer["version"], answer["gone"], answer["others"]))
        self.assertEqual([{"table": "bills", "id": 5, "set": made, "new": True},
                          {"table": "bills", "id": 1, "set": {"note": "Lunch with Sam"}},
                          {"table": "bills", "id": 2, "delete": True},
                          {"table": "billTags", "id": {"billId": 2, "tagId": 2}, "delete": True}], answer["applied"])
        self.assertEqual(('"2"', answer["tag"]), (headers["ETag"], headers["X-Tag"]))
        doc = self.copy()
        # In the order the phone writes them: by id, the new one between the others.
        self.assertEqual([1, 4, 5, 6], [b["id"] for b in doc["bills"]])
        self.assertEqual("Lunch with Sam", doc["bills"][0]["note"])
        self.assertEqual(made, doc["bills"][2])
        self.assertEqual([{"billId": 1, "tagId": 1}, {"billId": 6, "tagId": 1}], doc["billTags"])
        # The rest of the copy is as it was.
        self.assertEqual({k: v for k, v in wallet().items() if k not in ("bills", "billTags")},
                         {k: v for k, v in doc.items() if k not in ("bills", "billTags")})

    def test_a_change_reads_the_copy_once_and_the_devices_listening_read_none(self):
        # The copy was read twice and written as text three times for a change of one word.
        tag = self.start()
        with open(os.path.join(self.data, "users", "owner", "state.json"), "rb") as f:
            before = f.read()
        with unittest.mock.patch.object(srv, "read_state", wraps=srv.read_state) as reads:
            _, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "Changed"}}], 1, tag)
            self.assertEqual("Changed", self.listen(1, tag=tag)[1]["changes"][0]["set"]["note"])
            self.assertEqual(204, self.listen(2, tag=answer["tag"])[0])
        self.assertEqual(1, reads.call_count)
        # What is filed away is the copy as it was, to the byte, and the new one reads as JSON.
        for kept in ("history/1.json", f"daily/{srv.utc_day(time.time())}.json"):
            with open(os.path.join(self.data, "users", "owner", kept), "rb") as f:
                self.assertEqual(before, f.read())
        with open(os.path.join(self.data, "users", "owner", "state.json"), "rb") as f:
            raw = f.read()
        doc = json.loads(raw)
        self.assertEqual(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode(), raw)
        self.assertEqual((2, answer["tag"], "Changed"), (doc["version"], doc["tag"], doc["data"]["bills"][0]["note"]))

    def test_a_copy_put_back_by_hand_is_filed_away_and_heard_of(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "Changed"}}], 1, tag)
        path = os.path.join(self.data, "users", "owner", "state.json")
        with open(path) as f:
            doc = json.load(f)
        doc.update(version=9, tag="byhand")
        with open(path, "w") as f:
            json.dump(doc, f, indent=1)
        self.assertEqual('"9"', self.call("GET", "/changes?after=1")[2]["ETag"])
        self.assertEqual(200, self.post([{"table": "bills", "id": 1, "set": {"note": "Again"}}], 9, "byhand")[0])
        with open(os.path.join(self.data, "users", "owner", "history", "9.json")) as f:
            self.assertEqual(doc, json.load(f))

    def test_the_copy_written_keeps_the_envelope_old_apps_read(self):
        # ETag, X-Tag, X-Follows and the hash work as for a whole copy, so an older phone follows it.
        tag = self.start()
        _, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "Changed"}}], 1, tag, device="Laptop")
        status, body, headers = self.call("GET", "/state", headers={"If-None-Match": '"1"', "X-Base-Tag": tag})
        self.assertEqual((200, '"2"', answer["tag"], "1"),
                         (status, headers["ETag"], headers["X-Tag"], headers["X-Follows"]))
        self.assertEqual(hashlib.sha256(body).hexdigest(), headers["X-Content-SHA256"])
        self.assertEqual(304, self.call("GET", "/state", headers={"If-None-Match": '"2"', "X-Base-Tag": answer["tag"]})[0])
        with open(self.state_file()) as f:
            envelope = json.load(f)
        self.assertEqual((2, "Laptop", [tag]), (envelope["version"], envelope["by"], envelope["trail"]))
        # The copy it replaced is an earlier copy, as with a whole copy.
        self.assertEqual([1], [e["version"] for e in json.loads(self.call("GET", "/versions")[1])])
        # And an older app writes on top of it as before.
        self.assertEqual(200, self.call("PUT", "/state", self.copy(), {"If-Match": '"2"', "X-Base-Tag": answer["tag"]})[0])

    def state_file(self):
        return os.path.join(self.data, "users", "owner", "state.json")

    def test_changes_to_other_fields_of_one_row_both_stay(self):
        tag = self.start()
        _, first, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "From the laptop"}}], 1, tag, device="Laptop")
        status, second, _ = self.post([{"table": "bills", "id": 1, "set": {"amountCents": 1399}}], 1, tag)
        self.assertEqual(200, status)
        row = self.rows(self.copy(), "bills")[(1,)]
        self.assertEqual(("From the laptop", 1399), (row["note"], row["amountCents"]))
        # The phone is told what the laptop did, to do it too.
        self.assertEqual(1, len(second["others"]))
        other = second["others"][0]
        self.assertEqual({"version": 2, "by": "Laptop", "table": "bills", "id": 1, "set": {"note": "From the laptop"}},
                         {k: v for k, v in other.items() if k != "at"})
        self.assertEqual(3, second["version"])

    def test_one_field_changed_on_two_devices_keeps_the_later_change(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "laptop, 12:05"}, "at": 1_797_000_005_000}],
                  1, tag, device="Laptop")
        # The phone's edit was made at 12:00, offline, and arrives after.
        status, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "phone, 12:00", "amountCents": 999},
                                        "at": 1_797_000_000_000}], 1, tag)
        self.assertEqual(200, status)
        row = self.rows(self.copy(), "bills")[(1,)]
        self.assertEqual(("laptop, 12:05", 999), (row["note"], row["amountCents"]))
        # Told how the fields it sent stand now, so its copy ends as the server's.
        self.assertEqual([{"table": "bills", "id": 1, "set": {"note": "laptop, 12:05", "amountCents": 999}}],
                         answer["applied"])
        # A later one wins; one with no time is made as it arrives, so it is the latest.
        self.post([{"table": "bills", "id": 1, "set": {"note": "phone, 12:10"}, "at": 1_797_000_010_000}], 3)
        self.assertEqual("phone, 12:10", self.rows(self.copy(), "bills")[(1,)]["note"])
        self.post([{"table": "bills", "id": 1, "set": {"note": "no time"}}], 1, device="Laptop")
        self.assertEqual("no time", self.rows(self.copy(), "bills")[(1,)]["note"])

    def test_an_older_edit_still_waiting_loses_to_a_later_one_the_device_has_heard_of(self):
        # The phone edited at 12:00 offline, then heard of the laptop's 12:05 edit (its base moved
        # past it) before its own went up. The laptop's is still the later one.
        tag = self.start()
        _, first, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "laptop, 12:05"}, "at": 1_797_000_005_000}],
                                1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "phone, 12:00"}, "at": 1_797_000_000_000}],
                                 2, first["tag"])
        self.assertEqual("laptop, 12:05", self.rows(self.copy(), "bills")[(1,)]["note"])
        self.assertEqual([{"table": "bills", "id": 1, "set": {"note": "laptop, 12:05"}}], answer["applied"])
        self.assertEqual(2, answer["version"])  # nothing changed, so no new version

    def test_a_time_from_the_future_counts_as_now(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "fast clock"}, "at": int(time.time() * 1000) + 10**9}],
                  1, tag, device="Laptop")
        self.post([{"table": "bills", "id": 1, "set": {"note": "right clock"}}], 2)
        self.assertEqual("right clock", self.rows(self.copy(), "bills")[(1,)]["note"])

    def test_an_edit_of_a_row_deleted_meanwhile_is_gone_and_not_made_again(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "delete": True},
                   {"table": "billTags", "id": {"billId": 1, "tagId": 1}, "delete": True}], 1, tag, device="Laptop")
        status, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "edited offline"}},
                                       {"table": "bills", "id": 4, "set": {"note": "this one stays"}}], 1, tag)
        self.assertEqual(200, status)
        self.assertEqual([{"table": "bills", "id": 1}], answer["gone"])
        self.assertEqual([{"table": "bills", "id": 4, "set": {"note": "this one stays"}}], answer["applied"])
        doc = self.copy()
        self.assertNotIn((1,), self.rows(doc, "bills"))
        self.assertEqual("this one stays", self.rows(doc, "bills")[(4,)]["note"])
        # Gone also when the device had heard of the delete before its edit went up.
        _, again, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "again"}, "at": 1_797_000_000_000}], 3)
        self.assertEqual([{"table": "bills", "id": 1}], again["gone"])
        self.assertNotIn((1,), self.rows(self.copy(), "bills"))

    def test_a_row_made_new_after_its_delete_stays_and_one_made_before_it_doesnt(self):
        tag = self.start()
        now = int(time.time() * 1000)
        self.post([{"table": "billTags", "id": {"billId": 1, "tagId": 1}, "delete": True, "at": now - 5000}],
                  1, tag, device="Laptop")
        # The tag put back on the bill after it was taken off: back.
        _, answer, _ = self.post([{"table": "billTags", "id": {"billId": 1, "tagId": 1}, "set": {"billId": 1, "tagId": 1},
                                   "new": True, "at": now - 1000}], 1, tag)
        self.assertEqual([], answer["gone"])
        self.assertIn((1, 1), self.rows(self.copy(), "billTags"))
        # Taken off again later, then an add made before that arrives: it stays off.
        self.post([{"table": "billTags", "id": {"billId": 1, "tagId": 1}, "delete": True, "at": now}], 3, device="Laptop")
        _, answer, _ = self.post([{"table": "billTags", "id": {"billId": 1, "tagId": 1}, "set": {}, "new": True,
                                   "at": now - 500}], 3)
        self.assertEqual([{"table": "billTags", "id": {"billId": 1, "tagId": 1}}], answer["gone"])
        self.assertNotIn((1, 1), self.rows(self.copy(), "billTags"))

    def test_a_row_made_for_a_parent_deleted_meanwhile_goes_too(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "delete": True},
                   {"table": "billTags", "id": {"billId": 1, "tagId": 1}, "delete": True}], 1, tag, device="Laptop")
        _, answer, _ = self.post([
            {"table": "billTags", "id": {"billId": 1, "tagId": 2}, "set": {}, "new": True},
            {"table": "billParts", "id": {"billId": 1, "categoryId": 2}, "set": {"amountCents": 500, "note": ""}, "new": True},
            {"table": "billTags", "id": {"billId": 4, "tagId": 2}, "set": {}, "new": True},
        ], 1, tag)
        self.assertEqual([{"table": "billTags", "id": {"billId": 1, "tagId": 2}},
                          {"table": "billParts", "id": {"billId": 1, "categoryId": 2}}], answer["gone"])
        self.assertEqual([{"table": "billTags", "id": {"billId": 4, "tagId": 2}, "set": {"billId": 4, "tagId": 2}, "new": True}],
                         answer["applied"])
        doc = self.copy()
        self.assertEqual([(2, 2), (4, 2), (6, 1)], sorted(self.rows(doc, "billTags")))
        self.assertNotIn("billParts", doc)  # nothing was put in it
        # Nor is any of it in the log.
        _, heard, _ = self.listen(2)
        self.assertEqual([("billTags", {"billId": 4, "tagId": 2})], [(c["table"], c["id"]) for c in heard["changes"]])

    def test_an_edit_of_a_row_not_here_never_makes_one(self):
        # The phone edited a bill after the laptop's delete reached the server, and heard of the
        # delete before its edit went up. Made from the edit, the bill would be a row of one field,
        # which the phone can't read.
        tag = self.start()
        _, first, _ = self.post([{"table": "bills", "id": 4, "delete": True}], 1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "bills", "id": 4, "set": {"note": "edited"}}], 2, first["tag"])
        self.assertEqual(([{"table": "bills", "id": 4}], [], 2), (answer["gone"], answer["applied"], answer["version"]))
        _, answer, _ = self.post([{"table": "bills", "id": 77, "set": {"note": "never was"}}], 2)
        self.assertEqual([{"table": "bills", "id": 77}], answer["gone"])
        self.assertEqual([1, 2, 6], [b["id"] for b in self.copy()["bills"]])

    def test_a_row_another_device_put_on_a_bill_goes_when_the_bill_is_deleted(self):
        # The laptop tagged the bill and split it; the phone, not knowing, deleted the bill with
        # the tags it knew of. The phone deletes a bill's tags with it, so the server does too.
        tag = self.start()
        self.post([{"table": "billTags", "id": {"billId": 1, "tagId": 2}, "set": {}, "new": True},
                   {"table": "billParts", "id": {"billId": 1, "categoryId": 2}, "set": {"amountCents": 250}, "new": True}],
                  1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "billTags", "id": {"billId": 1, "tagId": 1}, "delete": True},
                                  {"table": "bills", "id": 1, "delete": True}], 1, tag)
        self.assertEqual([{"table": "billTags", "id": {"billId": 1, "tagId": 1}, "delete": True},
                          {"table": "bills", "id": 1, "delete": True},
                          {"table": "billTags", "id": {"billId": 1, "tagId": 2}, "delete": True},
                          {"table": "billParts", "id": {"billId": 1, "categoryId": 2}, "delete": True}], answer["applied"])
        doc = self.copy()
        self.assertEqual(([(2, 2), (6, 1)], []), (sorted(self.rows(doc, "billTags")), doc["billParts"]))
        # And a tag deleted takes its links to bills.
        _, answer, _ = self.post([{"table": "tags", "id": 1, "delete": True}], 3)
        self.assertIn({"table": "billTags", "id": {"billId": 6, "tagId": 1}, "delete": True}, answer["applied"])
        self.assertEqual([(2, 2)], sorted(self.rows(self.copy(), "billTags")))
        _, heard, _ = self.listen(3)
        self.assertEqual([("tags", 1), ("billTags", {"billId": 6, "tagId": 1})], [(c["table"], c["id"]) for c in heard["changes"]])

    def test_a_delete_with_everything_it_takes_lands_whole(self):
        tag = self.start()
        status, answer, _ = self.post([
            {"table": "billTags", "id": {"billId": 6, "tagId": 1}, "delete": True},
            {"table": "bills", "id": 6, "delete": True},
            {"table": "ledgers", "id": 2, "delete": True},
        ], 1, tag)
        self.assertEqual((200, 2), (status, answer["version"]))
        doc = self.copy()
        self.assertEqual(([1], [1, 2, 4], [(1, 1), (2, 2)]),
                         ([r["id"] for r in doc["ledgers"]], [b["id"] for b in doc["bills"]], sorted(self.rows(doc, "billTags"))))

    def test_a_ledger_deleted_takes_the_bills_made_in_it_meanwhile(self):
        # The laptop added a bill to the trip ledger and tagged it; the phone, not knowing, deleted
        # the ledger with the bills it knew of, as the phone deletes a ledger's bills with it.
        tag = self.start()
        _, first, _ = self.post([{"table": "bills", "id": 8, "set": bill(8, "Ferry", 900, ledger=2), "new": True},
                                 {"table": "billTags", "id": {"billId": 8, "tagId": 2}, "set": {}, "new": True},
                                 {"table": "recurring", "id": 3, "set": {"ledgerId": 2, "note": "Pass"}, "new": True}],
                                1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "billTags", "id": {"billId": 6, "tagId": 1}, "delete": True},
                                  {"table": "bills", "id": 6, "delete": True},
                                  {"table": "ledgers", "id": 2, "delete": True}], 1, tag)
        self.assertEqual([{"table": "bills", "id": 8, "delete": True}, {"table": "recurring", "id": 3, "delete": True},
                          {"table": "billTags", "id": {"billId": 8, "tagId": 2}, "delete": True}], answer["applied"][3:])
        doc = self.copy()
        self.assertEqual(([1, 2, 4], [(1, 1), (2, 2)], []),
                         ([b["id"] for b in doc["bills"]], sorted(self.rows(doc, "billTags")), doc["recurring"]))
        # A bill the laptop makes there afterwards, from before it heard, goes with its tag.
        _, answer, _ = self.post([{"table": "bills", "id": 9, "set": bill(9, "Taxi", 1500, ledger=2), "new": True},
                                  {"table": "billTags", "id": {"billId": 9, "tagId": 1}, "set": {}, "new": True}],
                                 first["version"], first["tag"], device="Laptop")
        self.assertEqual(([{"table": "bills", "id": 9}, {"table": "billTags", "id": {"billId": 9, "tagId": 1}}], []),
                         (sorted(answer["gone"], key=lambda g: g["table"], reverse=True), answer["applied"]))
        self.assertEqual([1, 2, 4], [b["id"] for b in self.copy()["bills"]])

    def test_an_account_deleted_leaves_the_bills_on_it_unlinked(self):
        # As the phone keeps an account's bills, without the account, and drops its corrections.
        doc = wallet()
        doc["adjustments"] = [{"id": 1, "accountId": 2, "cents": 500, "atMillis": 1797000000000}]
        tag = self.start(doc)
        transfer = dict(bill(7, "Top up", 3000), type=2, toAccountId=2)
        self.post([{"table": "bills", "id": 7, "set": transfer, "new": True},
                   {"table": "bills", "id": 1, "set": {"accountId": 2}}], 1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "adjustments", "id": 1, "delete": True},
                                  {"table": "accounts", "id": 2, "delete": True}], 1, tag)
        self.assertEqual([{"table": "bills", "id": 1, "set": {"accountId": None}},
                          {"table": "bills", "id": 7, "set": {"toAccountId": None}}], answer["applied"][2:])
        bills = {b["id"]: b for b in self.copy()["bills"]}
        self.assertEqual(((None, None), (1, None), "Top up"), ((bills[1]["accountId"], bills[1]["toAccountId"]),
                                                              (bills[7]["accountId"], bills[7]["toAccountId"]), bills[7]["note"]))
        # A bill made or moved onto it afterwards, by a device that hadn't heard, is unlinked too.
        _, answer, _ = self.post([{"table": "bills", "id": 10, "set": bill(10, "Snack", 300, account=2), "new": True},
                                  {"table": "bills", "id": 4, "set": {"accountId": 2, "note": "Flat white"}}], 2, device="Laptop")
        self.assertEqual([], answer["gone"])
        bills = {b["id"]: b for b in self.copy()["bills"]}
        self.assertEqual((None, None, "Flat white"), (bills[10]["accountId"], bills[4]["accountId"], bills[4]["note"]))
        self.assertIn({"table": "bills", "id": 10, "set": {"accountId": None}}, answer["applied"])

    def test_a_person_deleted_takes_their_shares(self):
        # A share another device gave the person, before it heard of the delete, goes with them.
        doc = wallet()
        doc["version"] = 4
        doc["accounts"].append({"id": 9, "name": "Sam", "kind": 2, "currency": "AUD", "archived": False, "sort": 9})
        doc["billShares"] = [{"billId": 1, "accountId": 9, "amountCents": 300}]
        tag = self.start(doc)
        self.post([{"table": "billShares", "id": {"billId": 4, "accountId": 9}, "set": {"amountCents": 200}, "new": True}],
                  1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "billShares", "id": {"billId": 1, "accountId": 9}, "delete": True},
                                  {"table": "accounts", "id": 9, "delete": True}], 1, tag)
        self.assertIn({"table": "billShares", "id": {"billId": 4, "accountId": 9}, "delete": True}, answer["applied"])
        self.assertEqual([], self.copy()["billShares"])
        # One given afterwards by a device that hadn't heard is dropped too.
        _, answer, _ = self.post([{"table": "billShares", "id": {"billId": 2, "accountId": 9}, "set": {"amountCents": 100}, "new": True}],
                                 2, device="Laptop")
        self.assertEqual([], self.copy()["billShares"])

    def test_a_category_deleted_takes_its_subcategories_and_budgets(self):
        tag = self.start()
        self.post([{"table": "categories", "id": 5, "set": {"type": 0, "name": "Snacks", "parentId": 1}, "new": True},
                   {"table": "budgets", "id": 4, "set": {"categoryId": 5, "cents": 5000}, "new": True},
                   {"table": "budgets", "id": 3, "set": {"categoryId": None, "cents": 90000}, "new": True}],
                  1, tag, device="Laptop")
        _, answer, _ = self.post([{"table": "categories", "id": 1, "delete": True}], 1, tag)
        self.assertEqual([{"table": "categories", "id": 1, "delete": True}, {"table": "categories", "id": 5, "delete": True},
                          {"table": "budgets", "id": 4, "delete": True}], answer["applied"])
        doc = self.copy()
        # The bills keep the category's id, as on the phone; the overall budget stays.
        self.assertEqual(([2], [3], 1), ([c["id"] for c in doc["categories"]], [b["id"] for b in doc["budgets"]],
                                         doc["bills"][0]["categoryId"]))

    def test_settings_change_key_by_key(self):
        tag = self.start()
        self.post([{"settings": {"accent": 4283215696}}], 1, tag, device="Laptop")
        _, answer, _ = self.post([{"settings": {"weekStart": 7, "rolloverFrom": "2026-10"}}], 1, tag)
        self.assertEqual([{"settings": {"weekStart": 7, "rolloverFrom": "2026-10"}}], answer["applied"])
        settings = self.copy()["settings"]
        # A string still, its keys in their order, the new one last.
        self.assertEqual('{"baseCurrency":"AUD","weekStart":7,"accent":4283215696,"rolloverFrom":"2026-10"}', settings)
        # null takes a key out, as the phone leaves rollover out while it is off.
        self.post([{"settings": {"rolloverFrom": None}}], 3)
        self.assertEqual({"baseCurrency": "AUD", "weekStart": 7, "accent": 4283215696}, json.loads(self.copy()["settings"]))
        # One set later elsewhere stays.
        _, answer, _ = self.post([{"settings": {"accent": 1}, "at": 1_797_000_000_000}], 1, tag)
        self.assertEqual([{"settings": {"accent": 4283215696}}], answer["applied"])

    def test_settings_that_cant_be_read_can_only_be_replaced_whole(self):
        doc = wallet()
        doc["settings"] = "{not json"
        tag = self.start(doc)
        status, answer, _ = self.post([{"settings": {"weekStart": 7}}], 1, tag)
        self.assertEqual((409, 1), (status, answer["version"]))
        self.assertEqual("{not json", self.copy()["settings"])

    def test_rows_are_named_by_their_own_key_in_each_table(self):
        tag = self.start()
        status, answer, _ = self.post([
            {"table": "rates", "id": "USD", "set": {"rate": 1.48}},
            {"table": "rates", "id": "JPY", "set": {"rate": 0.0101, "sort": 2}, "new": True},
            {"table": "prices", "id": {"symbol": "VAS.AX", "epochDay": 20439}, "set": {"price": 108.4, "currency": "AUD"}, "new": True},
            {"table": "prices", "id": {"symbol": "VAS.AX", "epochDay": 20438}, "set": {"price": 108.25, "currency": "AUD"}, "new": True},
            {"table": "prices", "id": {"symbol": "BTC", "epochDay": 20439}, "set": {"price": 70024.42, "currency": "AUD"}, "new": True},
            {"table": "gadgets", "id": 9, "set": {"name": "nine"}, "new": True},
            {"table": "gadgets", "id": 3, "set": {"name": "three"}, "new": True},
        ], 1, tag)
        self.assertEqual(200, status, answer)
        doc = self.copy()
        self.assertEqual([{"code": "EUR", "rate": 1.65, "sort": 0}, {"code": "JPY", "rate": 0.0101, "sort": 2},
                          {"code": "USD", "rate": 1.48, "sort": 1}], doc["rates"])
        self.assertEqual([("BTC", 20439), ("VAS.AX", 20438), ("VAS.AX", 20439)],
                         [(r["symbol"], r["epochDay"]) for r in doc["prices"]])
        self.assertEqual({"symbol": "VAS.AX", "epochDay": 20438, "price": 108.25, "currency": "AUD"}, doc["prices"][1])
        # A table this server knows nothing of is kept, by id.
        self.assertEqual([{"id": 3, "name": "three"}, {"id": 9, "name": "nine"}], doc["gadgets"])

    def test_a_change_that_isnt_one_is_refused_and_nothing_of_its_request_is_kept(self):
        tag = self.start()
        good = {"table": "bills", "id": 1, "set": {"note": "never kept"}}
        for bad in ({"table": "bills", "set": {"note": "x"}},
                    {"table": "bills", "id": 1},
                    {"table": "bills", "id": 1, "set": {"id": 2}},
                    {"table": "bills", "id": 1, "set": {"note": "x"}, "new": "yes"},
                    {"table": "bills", "id": 1, "delete": True, "set": {}},
                    {"table": "billTags", "id": 1, "delete": True},
                    {"table": "billTags", "id": {"billId": 1}, "delete": True},
                    {"table": "bills", "id": True, "delete": True},
                    {"table": "bills", "id": 1.5, "delete": True},
                    {"table": "settings", "id": 1, "set": {}},
                    {"table": "../x", "id": 1, "set": {}},
                    {"table": "bills", "id": 1, "set": {"note": "x"}, "at": "noon"},
                    {"settings": "weekStart=7"},
                    "a string"):
            status, answer, _ = self.post([good, bad], 1, tag)
            self.assertEqual(400, status, bad)
            self.assertIn("change 1", answer["error"] if isinstance(answer, dict) else answer.decode())
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"1"')
        self.assertEqual("Lunch", self.rows(self.copy(), "bills")[(1,)]["note"])

    def test_a_body_that_isnt_one_is_refused(self):
        self.start()
        for body in (b"not json", b"[]", b'{"changes": []}', b'{"base": -1, "changes": []}', b'{"base": "1", "changes": []}',
                     b'{"base": true, "changes": []}', b'{"base": 1, "changes": {}}', b'{"base": 1, "tag": 5, "changes": []}',
                     b'{"base": 1, "changes": [], "copyVersion": "4"}',
                     b'{"base": 1, "changes": [{"table": "bills", "id": 1, "set": {"amountCents": NaN}}]}'):
            self.assertEqual(400, self.call("POST", "/changes", body, raw=True)[0], body)
        self.assertEqual(self.call("GET", "/state")[2]["ETag"], '"1"')

    def test_a_table_that_cant_be_changed_row_by_row_is_refused(self):
        doc = wallet()
        doc["bills"].append(bill(1, "the same id twice", 100))
        doc["oddities"] = "not rows"
        tag = self.start(doc)
        for change in ({"table": "bills", "id": 4, "set": {"note": "x"}}, {"table": "oddities", "id": 1, "delete": True}):
            status, answer, _ = self.post([change], 1, tag)
            self.assertEqual((409, 1), (status, answer["version"]), change)

    def test_changes_need_a_copy_there_first(self):
        status, answer, _ = self.post([{"table": "bills", "id": 1, "set": bill(1, "x", 1), "new": True}], 0)
        self.assertEqual((409, 0), (status, answer["version"]))
        self.assertEqual({}, self.copy())

    def test_a_request_that_changes_nothing_makes_no_new_version(self):
        tag = self.start()
        status, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "Lunch"}}, {"settings": {"weekStart": 1}}],
                                      1, tag)
        self.assertEqual((200, 1, tag), (status, answer["version"], answer["tag"]))
        self.assertEqual([{"table": "bills", "id": 1, "set": {"note": "Lunch"}}, {"settings": {"weekStart": 1}}],
                         answer["applied"])
        self.assertEqual(204, self.listen(1)[0])
        self.assertEqual([], json.loads(self.call("GET", "/versions")[1]))
        # Nor does asking for others' changes with none to send.
        status, answer, _ = self.post([], 1, tag)
        self.assertEqual((200, 1, [], []), (status, answer["version"], answer["applied"], answer["others"]))

    def test_a_device_whose_version_isnt_in_the_log_reads_the_whole_copy(self):
        tag = self.start()
        _, two, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "two"}}], 1, tag)
        # The first copy put over none isn't logged: a device with nothing reads it.
        for base, sent in ((0, None), (3, None), (1, "a-tag-from-another-line"), (2, tag)):
            status, answer, _ = self.post([{"table": "bills", "id": 4, "set": {"note": "x"}}], base, sent)
            self.assertEqual((410, 2, two["tag"]), (status, answer["version"], answer["tag"]), (base, sent))
            status, answer, headers = self.listen(base, tag=sent)
            self.assertEqual((410, 2, '"2"'), (status, answer["version"], headers["ETag"]), (base, sent))
        self.assertEqual("Coffee", self.rows(self.copy(), "bills")[(4,)]["note"])
        # Its own versions, with or without their tags, are fine.
        self.assertEqual(200, self.post([], 1, tag)[0])
        self.assertEqual(200, self.listen(1)[0])
        self.assertEqual(204, self.listen(2, tag=two["tag"])[0])

    def test_the_log_starts_again_when_the_copy_here_is_put_back_by_hand(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "two"}}], 1, tag)
        self.post([{"table": "bills", "id": 1, "set": {"note": "three"}}], 2)
        # state.json put back from the copy filed as version 2.
        shutil.copyfile(os.path.join(self.data, "users", "owner", "history", "2.json"), self.state_file())
        with open(self.state_file()) as f:
            restored = json.load(f)
        # A device that had version 3 was on the line given up.
        self.assertEqual(410, self.listen(3)[0])
        self.assertEqual(410, self.post([{"table": "bills", "id": 4, "set": {"note": "x"}}], 3)[0])
        self.assertEqual(204, self.listen(2, tag=restored["tag"])[0])
        status, answer, _ = self.post([{"table": "bills", "id": 4, "set": {"note": "after"}}], 2, restored["tag"])
        self.assertEqual((200, 3), (status, answer["version"]))
        self.assertEqual("two", self.rows(self.copy(), "bills")[(1,)]["note"])
        _, heard, _ = self.listen(2, tag=restored["tag"])
        self.assertEqual([{"note": "after"}], [c["set"] for c in heard["changes"]])
        # Its number came round again, but not its tag.
        self.assertEqual(410, self.listen(3, tag=answer["tag"][::-1])[0])

    def test_a_device_far_behind_reads_the_whole_copy_rather_than_every_change(self):
        tag = self.start()
        for n in range(3):
            self.post([{"table": "bills", "id": 1, "set": {"note": "x" * 2000 + str(n)}}], 1 + n)
        with unittest.mock.patch.object(srv, "ANSWER_MAX_BYTES", 5000):
            self.assertEqual(410, self.listen(1)[0])
            self.assertEqual(410, self.post([], 1, tag)[0])
            self.assertEqual(200, self.listen(2)[0])

    def test_the_copys_version_is_raised_with_the_device_and_never_lowered(self):
        tag = self.start()
        status, answer, _ = self.post([{"table": "holdings", "id": 1, "set": {"name": "Shares"}, "new": True}], 1, tag,
                                      copyVersion=4)
        self.assertEqual(200, status)
        self.assertIn({"top": {"version": 4}}, answer["applied"])
        self.assertEqual(4, self.copy()["version"])
        # The page names no copyVersion for an edit that raises nothing, nor the server's own job.
        self.assertEqual(200, self.post([{"table": "bills", "id": 1, "set": {"note": "from the page"}}], 2)[0])
        self.assertEqual(4, self.copy()["version"])
        _, heard, _ = self.listen(1)
        self.assertIn({"top": {"version": 4}}, [{k: c[k] for k in ("top",)} for c in heard["changes"] if "top" in c])

    def test_an_older_app_can_not_send_changes_to_a_newer_copy(self):
        """A copyVersion below the copy's, once that is version 4 or later, is an app older than the
        copy: a 2.0 phone (copy version 4) over a version 5 copy, which reads every ledger as in use.
        Its changes are refused whole, as its whole copy is (PUT /state), and wait on it."""
        doc = {**wallet(), "version": 5}
        doc["ledgers"] = [{**doc["ledgers"][0], "archived": False}, {**doc["ledgers"][1], "archived": True}]
        tag = self.start(doc)
        recorded = {"table": "bills", "id": 9, "set": bill(9, "Recorded by a rule", 1500, ledger=2), "new": True}
        moved = {"table": "bills", "id": 1, "set": {"ledgerId": 2}}
        for older in (4, 3, 0):
            status, answer, _ = self.post([recorded, moved], 1, tag, copyVersion=older)
            self.assertEqual((409, 1, tag), (status, answer["version"], answer["tag"]), older)
            self.assertIn("newer version of the app", answer["error"])
        self.assertEqual(doc, self.copy())
        self.assertEqual(204, self.listen(1)[0], "nothing was logged")
        # The copy's own version and the page's changes (no copyVersion) go in.
        self.assertEqual(200, self.post([moved], 1, tag, copyVersion=5)[0])
        self.assertEqual(200, self.post([{"table": "bills", "id": 4, "set": {"note": "from the page"}}], 2)[0])
        self.assertEqual((2, "from the page", 5), (self.rows(self.copy(), "bills")[(1,)]["ledgerId"],
                                                   self.rows(self.copy(), "bills")[(4,)]["note"], self.copy()["version"]))

    def test_a_2_0_phone_still_sends_changes_to_a_version_4_copy(self):
        tag = self.start({**wallet(), "version": 4})
        status, answer, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "from the phone"}}], 1, tag, copyVersion=4)
        self.assertEqual(200, status, answer)
        self.assertEqual(("from the phone", 4), (self.rows(self.copy(), "bills")[(1,)]["note"], self.copy()["version"]))

    def test_a_ledgers_archived_field_survives_whole_copies_and_changes(self):
        """`archived` on a ledger (copy version 5) is a field like any other here: kept by a whole
        copy, set by a change and heard by the others, and kept by a change to the ledger's other
        fields, which is all a device that doesn't touch it sends."""
        doc = {**wallet(), "version": 5}
        doc["ledgers"] = [{**doc["ledgers"][0], "archived": False}, {**doc["ledgers"][1], "archived": False}]
        tag = self.start(doc)
        self.assertEqual(doc["ledgers"], self.copy()["ledgers"])
        status, answer, _ = self.post([{"table": "ledgers", "id": 2, "set": {"archived": True}}], 1, tag, copyVersion=5)
        self.assertEqual(200, status, answer)
        self.assertEqual([{"table": "ledgers", "id": 2, "set": {"archived": True}}], answer["applied"])
        _, heard, _ = self.listen(1)
        self.assertEqual([("ledgers", 2, {"archived": True})], [(c["table"], c["id"], c["set"]) for c in heard["changes"]])
        self.post([{"table": "ledgers", "id": 2, "set": {"name": "Old trip", "cover": 3}}], 2)
        self.assertEqual({"id": 2, "name": "Old trip", "cover": 3, "currency": "AUD", "sort": 1, "archived": True},
                         self.rows(self.copy(), "ledgers")[(2,)])
        # A whole copy keeps it, and one that unarchives the ledger is heard as that change.
        whole = self.copy()
        self.assertEqual(200, self.put(whole, '"3"')[0])
        self.assertEqual(whole, self.copy())
        whole["ledgers"][1]["archived"] = False
        self.assertEqual(200, self.put(whole, '"4"')[0])
        _, heard, _ = self.listen(4)
        self.assertEqual([("ledgers", 2, {"archived": False})], [(c["table"], c["id"], c["set"]) for c in heard["changes"]])
        self.assertEqual(whole, self.copy())

    def test_a_whole_copy_put_is_logged_as_the_changes_it_makes(self):
        self.start()
        doc = wallet()
        doc["version"] = 4
        doc["settings"] = json.dumps({"baseCurrency": "AUD", "weekStart": 7}, separators=(",", ":"))
        doc["bills"][0]["note"] = "Lunch, put whole"
        del doc["bills"][0]["photo"]
        doc["bills"] = [b for b in doc["bills"] if b["id"] != 2] + [bill(9, "New", 100)]
        doc["billTags"] = [t for t in doc["billTags"] if t["billId"] != 2]
        doc["shops"] = [{"id": 1, "name": "Corner shop"}]
        doc["oddities"] = [1, 2]
        del doc["adjustments"]
        status, _, headers = self.call("PUT", "/state", doc, {"If-Match": '"1"', "X-Device": "Old phone"})
        self.assertEqual(200, status)
        status, heard, _ = self.listen(1)
        self.assertEqual((200, 2, headers["X-Tag"]), (status, heard["version"], heard["tag"]))
        got = [{k: v for k, v in c.items() if k not in ("at", "version")} for c in heard["changes"]]
        self.assertEqual([
            {"by": "Old phone", "top": {"version": 4}},
            {"by": "Old phone", "settings": {"weekStart": 7, "accent": None}},
            {"by": "Old phone", "table": "bills", "id": 1, "set": {"note": "Lunch, put whole", "photo": None}},
            {"by": "Old phone", "table": "bills", "id": 9, "set": bill(9, "New", 100), "new": True},
            {"by": "Old phone", "table": "bills", "id": 2, "delete": True},
            {"by": "Old phone", "table": "billTags", "id": {"billId": 2, "tagId": 2}, "delete": True},
            {"by": "Old phone", "table": "shops", "id": 1, "set": {"id": 1, "name": "Corner shop"}, "new": True},
            {"by": "Old phone", "top": {"oddities": [1, 2]}},
            {"by": "Old phone", "top": {"adjustments": None}},
        ], got)
        # Applied to the copy before, they give the copy after, a field left out being null.
        mine = wallet()
        for change in heard["changes"]:
            apply_change(mine, change)
        self.assertIsNone(mine["bills"][0].pop("photo"))
        self.assertEqual(normal(self.copy()), normal(mine))

    def test_a_whole_copy_put_with_nothing_changed_is_still_a_version_of_its_own(self):
        self.start()
        self.put(wallet(), '"1"')
        status, heard, _ = self.listen(1)
        self.assertEqual((200, 2, []), (status, heard["version"], heard["changes"]))

    def test_listening_answers_as_soon_as_a_change_comes(self):
        tag = self.start()
        with ThreadPoolExecutor(2) as pool:
            began = time.monotonic()
            heard = pool.submit(self.listen, 1, 10)
            time.sleep(0.3)
            self.post([{"table": "bills", "id": 1, "set": {"note": "heard"}}], 1, tag, device="Laptop")
            status, answer, headers = heard.result()
            took = time.monotonic() - began
        self.assertEqual((200, 2), (status, answer["version"]))
        self.assertEqual([("Laptop", {"note": "heard"})], [(c["by"], c["set"]) for c in answer["changes"]])
        self.assertLess(took, 3)
        # A whole copy put wakes it too.
        with ThreadPoolExecutor(1) as pool:
            heard = pool.submit(self.listen, 2, 10)
            time.sleep(0.3)
            self.put(wallet(), '"2"')
            status, answer, _ = heard.result()
        self.assertEqual((200, 3), (status, answer["version"]))
        self.assertIn({"note": "Lunch"}, [c.get("set") for c in answer["changes"]])

    def test_listening_with_nothing_new_ends_with_204_when_the_wait_runs_out(self):
        self.start()
        began = time.monotonic()
        status, answer, headers = self.listen(1, 0.6)
        took = time.monotonic() - began
        self.assertEqual((204, None, '"1"'), (status, answer, headers["ETag"]))
        self.assertGreaterEqual(took, 0.55)
        self.assertLess(took, 3)
        # Without a wait it answers at once.
        began = time.monotonic()
        self.assertEqual(204, self.listen(1)[0])
        self.assertLess(time.monotonic() - began, 1)

    def test_no_wait_is_longer_than_the_most(self):
        self.start()
        with unittest.mock.patch.object(srv, "WAIT_MAX_S", 0.4):
            began = time.monotonic()
            self.assertEqual(204, self.listen(1, 600)[0])
            self.assertLess(time.monotonic() - began, 3)
        for query in ("", "?after=x", "?after=-1", "?after=1&wait=nan", "?after=1&wait=soon"):
            self.assertEqual(400, self.call("GET", "/changes" + query)[0], query)

    def test_many_devices_listening_hold_up_nothing_else(self):
        tag = self.start()
        with ThreadPoolExecutor(41) as pool:
            waiting = [pool.submit(self.listen, 1, 15) for _ in range(40)]
            time.sleep(0.5)
            began = time.monotonic()
            self.assertEqual(200, self.call("GET", "/state")[0])
            status, _, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "for all"}}], 1, tag)
            self.assertEqual(200, status)
            self.assertLess(time.monotonic() - began, 2)
            heard = [w.result() for w in waiting]
            self.assertLess(time.monotonic() - began, 5)
        self.assertEqual({(200, 2)}, {(status, answer["version"]) for status, answer, _ in heard})

    def test_each_user_hears_only_their_own_changes(self):
        tag = self.start()
        self.call("PUT", "/state", wallet(), {"If-Match": '"0"'}, user="other")
        with ThreadPoolExecutor(1) as pool:
            heard = pool.submit(self.listen, 1, 1, None, "other")
            self.post([{"table": "bills", "id": 1, "set": {"note": "owner's"}}], 1, tag)
            self.assertEqual(204, heard.result()[0])
        self.assertEqual("Lunch", self.rows(self.copy("other"), "bills")[(1,)]["note"])

    def test_stopping_the_server_answers_the_devices_listening(self):
        self.start()
        with ThreadPoolExecutor(1) as pool:
            heard = pool.submit(self.listen, 1, 20)
            time.sleep(0.3)
            began = time.monotonic()
            self.httpd.shutdown()
            self.assertEqual(204, heard.result()[0])
            self.assertLess(time.monotonic() - began, 3)
        self.httpd.server_close()
        self.httpd = srv.Server(("127.0.0.1", 0), srv.Handler)  # one for tearDown to stop
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def test_the_log_is_a_file_a_day_naming_the_device(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "two"}}], 1, tag, device="Laptop")
        folder = os.path.join(self.data, "users", "owner", "changes")
        names = os.listdir(folder)
        self.assertEqual([time.strftime("%Y-%m-%d.jsonl", time.gmtime())], names)
        with open(os.path.join(folder, names[0])) as f:
            lines = [json.loads(line) for line in f]
        self.assertEqual([(2, tag, "Laptop")], [(e["v"], e["prev"], e["by"]) for e in lines])

    def at_day(self, day):
        when = datetime_of(day)
        srv.clock = lambda: when

    def test_the_log_keeps_thirty_days(self):
        self.at_day("2026-11-01")
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "on the 1st"}}], 1, tag)
        self.at_day("2026-11-20")
        self.post([{"table": "bills", "id": 1, "set": {"note": "on the 20th"}}], 2)
        self.at_day("2026-12-02")
        self.post([{"table": "bills", "id": 1, "set": {"note": "on the 2nd"}}], 3)
        folder = os.path.join(self.data, "users", "owner", "changes")
        self.assertEqual(["2026-11-20.jsonl", "2026-12-02.jsonl"], sorted(os.listdir(folder)))
        self.assertEqual(410, self.listen(1)[0])
        status, heard, _ = self.listen(2)
        self.assertEqual(["on the 20th", "on the 2nd"], [c["set"]["note"] for c in heard["changes"]])
        # Read again from the files, as after a restart.
        srv.logs.clear()
        self.assertEqual(["on the 20th", "on the 2nd"], [c["set"]["note"] for c in self.listen(2)[1]["changes"]])

    def test_the_log_keeps_no_more_than_the_newest_versions(self):
        tag = self.start()
        with unittest.mock.patch.multiple(srv, LOG_KEEP_VERSIONS=5, LOG_TRIM_STEP=2, LOG_CACHE=2):
            for n in range(2, 10):
                self.post([{"table": "bills", "id": 1, "set": {"note": f"version {n}"}}], n - 1, tag if n == 2 else None)
            # Up to 5 + 2 kept, then back to 5: versions 5 to 9.
            self.assertEqual(410, self.listen(3)[0])
            self.assertEqual([f"version {n}" for n in range(5, 10)],
                             [c["set"]["note"] for c in self.listen(4)[1]["changes"]])
            srv.logs.clear()
            self.assertEqual([f"version {n}" for n in range(6, 10)],
                             [c["set"]["note"] for c in self.listen(5)[1]["changes"]])
            self.post([{"table": "bills", "id": 1, "set": {"note": "version 10"}}], 9)
            self.assertEqual([f"version {n}" for n in range(5, 11)],
                             [c["set"]["note"] for c in self.listen(4)[1]["changes"]])

    def test_a_log_cut_short_starts_again_and_the_devices_read_the_copy(self):
        tag = self.start()
        self.post([{"table": "bills", "id": 1, "set": {"note": "two"}}], 1, tag)
        self.post([{"table": "bills", "id": 1, "set": {"note": "three"}}], 2)
        folder = os.path.join(self.data, "users", "owner", "changes")
        name = os.path.join(folder, os.listdir(folder)[0])
        with open(name, "rb+") as f:
            f.truncate(os.path.getsize(name) - 10)  # a power cut part way through the last line
        srv.logs.clear()
        with unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            self.assertEqual(410, self.listen(1)[0])
        self.assertIn("starts again", log.getvalue())
        self.assertEqual(204, self.listen(3)[0])
        self.assertEqual(200, self.post([{"table": "bills", "id": 1, "set": {"note": "four"}}], 3)[0])
        self.assertEqual([{"note": "four"}], [c["set"] for c in self.listen(3)[1]["changes"]])

    def test_earlier_copies_and_photos_go_on_as_before(self):
        self.call("PUT", "/photos/receipt.jpg", b"\xff\xd8", raw=True)
        doc = wallet()
        doc["bills"][0]["photo"] = "receipt.jpg"
        tag = self.start(doc)
        os.utime(os.path.join(self.data, "users", "owner", "photos", "receipt.jpg"),
                 (time.time() - srv.PHOTO_GRACE_S - 60,) * 2)
        self.post([{"table": "bills", "id": 1, "set": {"photo": None}}], 1, tag)
        for n in range(2, srv.KEEP_VERSIONS + 3):
            self.post([{"table": "bills", "id": 4, "set": {"note": f"n{n}"}}], n)
        self.assertEqual(srv.KEEP_VERSIONS + 1, len(json.loads(self.call("GET", "/versions")[1])))
        user = os.path.join(self.data, "users", "owner")
        for name in os.listdir(os.path.join(user, "daily")):
            os.remove(os.path.join(user, "daily", name))
        srv.prune_photos("owner", force=True)
        self.assertEqual([], json.loads(self.call("GET", "/photos")[1]))

    def test_changes_are_answered_before_the_photos_are_swept(self):
        # The first save in ten minutes waited for the sweep of every earlier copy.
        tag = self.start()
        swept = threading.Event()

        def sweep(user, force=False):
            time.sleep(1)
            swept.set()

        with unittest.mock.patch.object(srv, "prune_photos", sweep):
            self.assertEqual(200, self.post([{"table": "bills", "id": 1, "set": {"note": "two"}}], 1, tag)[0])
            self.assertFalse(swept.is_set())
            self.assertTrue(swept.wait(10))

    def test_changes_need_the_login_and_a_page_of_this_site(self):
        tag = self.start()
        for password in (None, "wrong"):
            self.assertEqual(401, self.call("GET", "/changes?after=1", password=password)[0])
            self.assertEqual(401, self.call("POST", "/changes", {"base": 1, "changes": []}, password=password)[0])
        elsewhere = {"Sec-Fetch-Site": "cross-site", "Origin": "https://evil.example"}
        status, _, _ = self.post([{"table": "bills", "id": 1, "set": {"note": "junk"}}], 1, tag, headers=elsewhere)
        self.assertEqual(403, status)
        self.assertEqual("Lunch", self.rows(self.copy(), "bills")[(1,)]["note"])

    def test_the_page_sends_changes_with_its_cookie_gzipped(self):
        tag = self.start()
        cookie = self.call("POST", "/api/session", headers={"X-Xrn-Client": "wallet"})[2]["Set-Cookie"].split(";")[0]
        body = gzip.compress(json.dumps({"base": 1, "tag": tag, "changes": [
            {"table": "bills", "id": 1, "set": {"note": "from the page " + "x" * 2000}}]}).encode())
        status, raw, headers = self.call("POST", "/changes", body, {"X-Xrn-Client": "wallet", "Cookie": cookie,
                                                                     "Content-Encoding": "gzip", "Accept-Encoding": "gzip"},
                                         password=None, raw=True)
        self.assertEqual((200, "gzip"), (status, headers["Content-Encoding"]))
        self.assertEqual(2, json.loads(gzip.decompress(raw))["version"])
        self.assertEqual("gzip", headers["Accept-Encoding"])

    def test_two_devices_editing_at_random_end_with_the_servers_copy(self):
        for seed in range(6):
            with self.subTest(seed=seed):
                self.random_run(seed, steps=70)

    def random_run(self, seed, steps):
        """Two devices edit one wallet at random, offline for a while, then sync: the phone always by
        changes, the laptop by changes or by whole copies (as an older app does). Each ends with the
        server's copy, and every field ends as the latest edit made of it said; rows either deleted
        are gone."""
        rng = random.Random(seed)
        clock_ms = [1_800_000_000_000 + seed * 10**9]
        srv.clock = lambda: clock_ms[0] / 1000
        srv.logs.clear()
        srv.heads.clear()
        shutil.rmtree(os.path.join(self.data, "users", "owner"), ignore_errors=True)
        start = wallet()
        status, _, headers = self.put(start, '"0"')
        devices = [SimDevice("Phone", 100, start, headers["X-Tag"]), SimDevice("Laptop", 200, start, headers["X-Tag"])]
        events = {}  # (table, key, field) -> (at, value)
        deleted = set()

        def record(at, table, key, values):
            for field, value in values.items():
                held = events.get((table, key, field))
                if held is None or held[0] < at:
                    events[(table, key, field)] = (at, value)

        for _ in range(steps):
            clock_ms[0] += rng.randint(1, 4000)
            device = rng.choice(devices)
            action = rng.random()
            if action < 0.55:
                change = device.edit(rng, clock_ms[0])
                if change is None:
                    continue
            elif action < 0.75 or device.name == "Phone":
                if action < 0.85:
                    for change in device.pending:
                        if change.get("delete"):
                            deleted.add((change["table"], tuple_key(change)))
                        elif "settings" in change:
                            record(change["at"], "settings", (), change["settings"])
                        else:
                            record(change["at"], change["table"], tuple_key(change), change["set"])
                    device.post(self)
                else:
                    device.listen(self)
            else:
                device.put_whole(self, record, deleted, clock_ms[0])
        for _ in range(2):
            for device in devices:
                for change in device.pending:
                    if change.get("delete"):
                        deleted.add((change["table"], tuple_key(change)))
                    elif "settings" in change:
                        record(change["at"], "settings", (), change["settings"])
                    else:
                        record(change["at"], change["table"], tuple_key(change), change["set"])
                device.post(self)
        server = normal(self.copy())
        for device in devices:
            self.assertEqual(server, normal(device.data), device.name)
        # Nothing lost: each field as the latest edit of it, unless its row was deleted.
        for (table, key, field), (at, value) in events.items():
            if table == "settings":
                self.assertEqual(value, server["settings"].get(field), (field, at))
                continue
            gone = (table, key) in deleted or (table == "billTags" and ("bills", (key[0],)) in deleted)
            if gone:
                self.assertNotIn(key, server[table], (table, key))
            else:
                self.assertEqual(value, server[table][key][field], (table, key, field))
        for table, key in deleted:
            self.assertNotIn(key, server.get(table, {}), (table, key))


KEYS = {"rates": ("code",), "billTags": ("billId", "tagId"), "billParts": ("billId", "categoryId"),
        "billShares": ("billId", "accountId"), "valuations": ("holdingId", "epochDay"), "prices": ("symbol", "epochDay")}


def tuple_key(change):
    keys = KEYS.get(change["table"], ("id",))
    ident = change["id"]
    return tuple(ident[k] for k in keys) if isinstance(ident, dict) else (ident,)


def normal(doc):
    """A copy as tables of rows by key and settings as an object, to compare without the order."""
    out = {}
    for name, value in doc.items():
        if name == "settings":
            out[name] = json.loads(value)
        elif isinstance(value, list) and all(isinstance(r, dict) for r in value):
            keys = KEYS.get(name, ("id",))
            out[name] = {tuple(r.get(k) for k in keys): r for r in value}
        else:
            out[name] = value
    return out


def apply_change(data, change):
    """A change a device is told of, applied to its copy as docs/feature-spec.md's Sync says."""
    if "settings" in change:
        settings = json.loads(data.get("settings") or "{}")
        for name, value in change["settings"].items():
            if value is None:
                settings.pop(name, None)
            else:
                settings[name] = value
        data["settings"] = json.dumps(settings, separators=(",", ":"))
    elif "top" in change:
        for name, value in change["top"].items():
            if value is None:
                data.pop(name, None)
            else:
                data[name] = value
    else:
        keys = KEYS.get(change["table"], ("id",))
        key = tuple_key(change)
        rows = data.setdefault(change["table"], [])
        found = next((r for r in rows if tuple(r.get(k) for k in keys) == key), None)
        if change.get("delete"):
            if found is not None:
                rows.remove(found)
        elif found is not None:
            found.update(change["set"])
        elif change.get("new"):
            rows.append({**dict(zip(keys, key)), **change["set"]})


def datetime_of(day):
    """Noon UTC on [day], in unix seconds."""
    return calendar.timegm(time.strptime(day + " 12", "%Y-%m-%d %H"))


class SimDevice:
    """A device in the random run: its own copy, the version it is at, and the changes waiting."""

    def __init__(self, name, ids, start, tag):
        self.name, self.next_id = name, ids * 1000
        self.data, self.version, self.tag, self.pending = json.loads(json.dumps(start)), 1, tag, []

    def bills(self):
        return [b["id"] for b in self.data["bills"]]

    def edit(self, rng, at):
        """One edit made here, kept to send; None when there was nothing to edit."""
        kind = rng.random()
        ids = self.bills()
        if kind < 0.4 and ids:
            # Every value new: one set to the value it already has changes nothing, so isn't logged.
            field = rng.choice(["note", "amountCents", "categoryId"])
            value = {"note": f"{self.name} {at}", "amountCents": at % 10**9, "categoryId": at % 10**9 + 3}[field]
            change = {"table": "bills", "id": rng.choice(ids), "set": {field: value}, "at": at}
        elif kind < 0.55:
            self.next_id += 1
            change = {"table": "bills", "id": self.next_id, "set": bill(self.next_id, f"made {at}", at % 5000), "new": True,
                      "at": at}
        elif kind < 0.65 and ids:
            target = rng.choice(ids)
            tags = [{"table": "billTags", "id": {"billId": t["billId"], "tagId": t["tagId"]}, "delete": True, "at": at}
                    for t in self.data["billTags"] if t["billId"] == target]
            for change in tags + [{"table": "bills", "id": target, "delete": True, "at": at}]:
                self.keep(change)
            return change
        elif kind < 0.75 and ids:
            target, tag = rng.choice(ids), rng.choice([1, 2])
            if any(t["billId"] == target and t["tagId"] == tag for t in self.data["billTags"]):
                return None
            change = {"table": "billTags", "id": {"billId": target, "tagId": tag}, "set": {"billId": target, "tagId": tag},
                      "new": True, "at": at}
        elif kind < 0.88:
            change = {"settings": {rng.choice(["weekStart", "accent", "cardStyle"]): f"{self.name} {at}"}, "at": at}
        else:
            change = {"table": "rates", "id": rng.choice(["EUR", "USD"]), "set": {"rate": at / 10**12}, "at": at}
        self.keep(change)
        return change

    def keep(self, change):
        apply_change(self.data, change)
        self.pending.append(change)

    def post(self, test):
        while True:
            status, answer, _ = test.post(self.pending, self.version, self.tag, device=self.name)
            if status == 410:  # read the whole copy, put what is waiting on top, and send again
                _, body, headers = test.call("GET", "/state")
                self.data, self.version, self.tag = json.loads(body), int(headers["ETag"].strip('"')), headers["X-Tag"]
                for change in self.pending:
                    apply_change(self.data, change)
                continue
            test.assertEqual(200, status, answer)
            break
        for change in answer["others"] + answer["applied"]:
            apply_change(self.data, change)
        for row in answer["gone"]:
            apply_change(self.data, {**row, "delete": True})
        self.version, self.tag, self.pending = answer["version"], answer["tag"], []

    def listen(self, test):
        status, answer, _ = test.listen(self.version, tag=self.tag)
        if status != 200:
            return
        for change in answer["changes"]:
            apply_change(self.data, change)
        for change in self.pending:  # what waits here stays on top
            apply_change(self.data, change)
        self.version, self.tag = answer["version"], answer["tag"]

    def put_whole(self, test, record, deleted, now):
        """As an older app: the whole copy, If-Match; when another wrote first, its edits again on
        the newer copy. What the copy changes counts as edited now."""
        while True:
            before = json.loads(test.call("GET", "/state")[1])
            status, _, headers = test.call("PUT", "/state", self.data,
                                           {"If-Match": f'"{self.version}"', "X-Base-Tag": self.tag, "X-Device": self.name})
            if status == 412:
                # Each edit done again on the newer copy, as the page does: one of a row gone there
                # is skipped, a tag for a bill gone too, and a bill deleted takes the tags it has there.
                _, body, headers = test.call("GET", "/state")
                self.data, self.version, self.tag = json.loads(body), int(headers["ETag"].strip('"')), headers["X-Tag"]
                for change in self.pending:
                    there = normal(self.data)
                    if change.get("table") == "billTags" and change.get("new") and (change["id"]["billId"],) not in there["bills"]:
                        continue
                    if change.get("table") == "bills" and change.get("delete"):
                        self.data["billTags"] = [t for t in self.data["billTags"] if t["billId"] != change["id"]]
                    if change.get("delete") or change.get("new") or "settings" in change or \
                            tuple_key(change) in there.get(change["table"], {}):
                        apply_change(self.data, change)
                continue
            test.assertEqual(200, status)
            break
        for change in srv.diff(before, self.data, now):
            if change.get("delete"):
                deleted.add((change["table"], tuple_key(change)))
            elif "settings" in change:
                record(now, "settings", (), {k: v for k, v in change["settings"].items() if v is not None})
            elif "table" in change:
                record(now, change["table"], tuple_key(change), change["set"])
        self.version, self.tag, self.pending = int(headers["ETag"].strip('"')), headers["X-Tag"], []

# Made-up rates against the dollar, in the currency files' shape: lower-case codes, a few that aren't
# currencies, and one with no usable number.
USD_FILE = {"$myro": 7.1, "1inch": 1.8, "aud": 1.5, "btc": 0.0000125, "eur": 0.9, "jpy": 150.0, "usd": 1, "vnd": 25000.0,
            "gbp": 0.8, "nzd": 1.6, "cad": 1.35, "chf": 0.88, "sgd": 1.3, "hkd": 7.8, "zero": 0, "thb": -1}


def currency_file(day, scale=1.0):
    return json.dumps({"date": day, "usd": {k: (v * scale if k not in ("usd", "$myro") else v) for k, v in USD_FILE.items()}}).encode()


def er_file(when, scale=1.0):
    return json.dumps({"result": "success", "base_code": "USD", "time_last_update_unix": when,
                       "rates": {k.upper(): v * scale for k, v in USD_FILE.items() if len(k) == 3 and k != "usd"} | {"USD": 1}}).encode()


def chart(currency, closes, offset=36000):
    """Yahoo Finance's chart data for {epoch day: close}, each at 10:00 on the exchange's clock, with a
    row of no close as it sends for a day still trading."""
    days = sorted(closes)
    stamps = [d * 86400 - offset + 36000 for d in days] + [days[-1] * 86400 - offset + 40000]
    values = [closes[d] for d in days] + [None]
    return json.dumps({"chart": {"result": [{"meta": {"currency": currency, "symbol": "X", "gmtoffset": offset},
                                             "timestamp": stamps, "indicators": {"quote": [{"close": values}]}}],
                                 "error": None}}).encode()


class World:
    """The outside world the daily job sees: a clock, a sleep that moves it, and the sources' answers."""

    def __init__(self, day, hour=6):
        self.now = datetime_of(day) - 12 * 3600 + hour * 3600
        self.pages = {}  # url -> answer
        self.markets = {}  # Yahoo symbol -> (currency, {epoch day: close})
        self.stooq = {}  # Stooq symbol -> CSV
        self.asked = []  # (when, url)

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds

    def fetch(self, url):
        self.asked.append((self.now, url))
        if url.startswith("https://query1.finance.yahoo.com/v8/finance/chart/"):
            path, _, query = url.partition("?")
            symbol = urllib.parse.unquote(path.rsplit("/", 1)[1])
            q = dict(urllib.parse.parse_qsl(query))
            if symbol not in self.markets:
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
            currency, closes = self.markets[symbol]
            first, last = int(q["period1"]) // 86400, int(q["period2"]) // 86400
            return chart(currency, {d: p for d, p in closes.items() if first <= d <= last})
        if url.startswith("https://stooq.com/"):
            q = dict(urllib.parse.parse_qsl(url.partition("?")[2]))
            if q.get("s") in self.stooq:
                return self.stooq[q["s"]]
            return b"<!DOCTYPE html><html><body>This site requires JavaScript</body></html>"
        found = self.pages.get(url)
        if found is None:
            raise OSError("no answer")
        return found

    def urls(self, start=""):
        return [u for _, u in self.asked if u.startswith(start)]


def epoch(day):
    return srv.epoch_day(day)


class DailyTest(ServerCase):
    """The daily job: each day's exchange rates and the holdings' prices, and what serves them."""

    def setUp(self):
        super().setUp()
        self.world = World("2026-12-17")
        srv.clock = self.world.clock

    def job(self):
        return srv.Daily(self.data, fetch=self.world.fetch, clock=self.world.clock, sleep=self.world.sleep)

    def rates_file(self, day):
        with open(os.path.join(self.data, "rates", f"{day}.json")) as f:
            return json.load(f)

    def test_the_days_rates_come_from_the_daily_currency_files(self):
        self.world.pages[srv.cdn_url("latest")] = currency_file("2026-12-16")
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-16"):
            job.step()
            kept = self.rates_file("2026-12-16")
            self.assertEqual(("2026-12-16", "cdn"), (kept["date"], kept["source"]))
            # Three-letter codes with a usable number, as currency codes.
            self.assertEqual({"AUD": 1.5, "BTC": 0.0000125, "CAD": 1.35, "CHF": 0.88, "EUR": 0.9, "GBP": 0.8, "HKD": 7.8,
                              "JPY": 150.0, "NZD": 1.6, "SGD": 1.3, "USD": 1.0, "VND": 25000.0}, kept["usd"])
            # Once a day: the next looks ask nothing more.
            self.world.now += 3600
            job.step()
            self.assertEqual([srv.cdn_url("latest")], self.world.urls())
            self.world.now += 86400
            job.step()
            self.assertEqual(2, self.world.urls().count(srv.cdn_url("latest")))

    def test_the_other_host_then_the_phones_old_source_stand_in(self):
        job = self.job()
        self.world.pages[srv.pages_url("latest")] = currency_file("2026-12-16")
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.step()
            self.assertEqual("pages", self.rates_file("2026-12-16")["source"])
            del self.world.pages[srv.pages_url("latest")]
            self.world.pages[srv.ER_URL] = er_file(datetime_of("2026-12-18") - 3600 * 11, scale=2)
            self.world.now += 86400
            job.step()
            self.assertEqual(("er-api", 3.0), (self.rates_file("2026-12-18")["source"], self.rates_file("2026-12-18")["usd"]["AUD"]))
            # A day the old source filled is taken over by the daily files, never the other way.
            self.world.pages[srv.cdn_url("latest")] = currency_file("2026-12-18")
            self.world.now += 86400
            job.step()
            self.assertEqual(("cdn", 1.5), (self.rates_file("2026-12-18")["source"], self.rates_file("2026-12-18")["usd"]["AUD"]))
            srv.keep_rates(self.data, "2026-12-18", "er-api", {"USD": 1.0, "AUD": 9.0})
            self.assertEqual("cdn", self.rates_file("2026-12-18")["source"])

    def test_with_every_source_down_the_rates_are_asked_again_an_hour_later(self):
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.step()
            self.assertEqual([srv.cdn_url("latest"), srv.pages_url("latest"), srv.ER_URL], self.world.urls())
            self.world.now += 1800
            job.step()
            self.assertEqual(3, len(self.world.urls()))
            self.world.now += 1900
            self.world.pages[srv.cdn_url("latest")] = currency_file("2026-12-16")
            job.step()
            self.assertEqual(4, len(self.world.urls()))
            self.assertTrue(os.path.exists(os.path.join(self.data, "rates", "2026-12-16.json")))

    def test_past_days_are_filled_a_day_at_a_time_newest_first_and_a_gap_stays_a_gap(self):
        for day in ("2026-12-16", "2026-12-14", "2026-12-12"):
            self.world.pages[srv.cdn_url(day)] = currency_file(day)
        self.world.pages[srv.pages_url("2026-12-15")] = currency_file("2026-12-15")
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-12"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            more = [job.step() for _ in range(6)]
        self.assertEqual([True] * 5 + [False], more)
        past = [u for u in self.world.urls() if "latest" not in u and u != srv.ER_URL]
        self.assertEqual([srv.cdn_url("2026-12-16"), srv.cdn_url("2026-12-15"), srv.pages_url("2026-12-15"),
                          srv.cdn_url("2026-12-14"), srv.cdn_url("2026-12-13"), srv.pages_url("2026-12-13"),
                          srv.cdn_url("2026-12-12")], past)
        self.assertEqual(["2026-12-12", "2026-12-14", "2026-12-15", "2026-12-16"], srv.rate_days(self.data))

    def test_no_source_is_asked_more_than_once_a_second(self):
        for n in range(1, 9):
            day = (date(2026, 12, 17) - timedelta(days=n)).isoformat()
            self.world.pages[srv.cdn_url(day)] = currency_file(day)
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-01"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            for _ in range(20):
                job.step()
        by_host = {}
        for when, url in self.world.asked:
            by_host.setdefault(urllib.parse.urlsplit(url).hostname.split(".", 1)[-1], []).append(when)
        for host, times in by_host.items():
            self.assertTrue(all(b - a >= srv.FETCH_GAP_S for a, b in zip(times, times[1:])), host)
        self.assertGreater(len(by_host["jsdelivr.net"]), 10)

    def test_the_job_runs_on_its_own_and_stops(self):
        job = srv.Daily(self.data, fetch=self.world.fetch, clock=self.world.clock)
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.start()
            for _ in range(200):
                if self.world.asked:
                    break
                time.sleep(0.01)
            began = time.monotonic()
            job.stop()
        self.assertFalse(job.thread.is_alive())
        self.assertLess(time.monotonic() - began, 2)
        self.assertIn(srv.cdn_url("latest"), self.world.urls())

    def test_a_fault_in_one_look_doesnt_end_the_job(self):
        job = srv.Daily(self.data, fetch=self.world.fetch, clock=self.world.clock)
        looks = []

        def step():
            looks.append(1)
            raise RuntimeError("made up")

        job.step = step
        with unittest.mock.patch.multiple(srv, DAILY_IDLE_S=0.01, BACKFILL_EVERY_S=0.01), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            job.start()
            for _ in range(200):
                if len(looks) >= 3:
                    break
                time.sleep(0.01)
            job.stop()
        self.assertGreaterEqual(len(looks), 3)
        self.assertIn("RuntimeError", log.getvalue())

    def test_the_server_starts_the_job_unless_told_not_to(self):
        started = []

        class Fake:
            def __init__(self, *a, **kw):
                pass

            def serve_forever(self):
                pass

        def job(data):
            return type("Job", (), {"start": lambda _: started.append(data)})()

        before = os.umask(0o022)
        try:
            with unittest.mock.patch.object(srv, "Server", Fake), unittest.mock.patch.object(srv, "Daily", job), \
                    unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
                srv.main(["--data", self.data, "--users", srv.args.users, "--web", self.web, "--no-fetch"])
                self.assertEqual([], started)
                srv.main(["--data", self.data, "--users", srv.args.users, "--web", self.web])
                self.assertEqual([self.data], started)
        finally:
            os.umask(before)
            srv.args = type("Args", (), {"data": self.data, "users": os.path.join(self.tmp.name, "users"), "web": self.web})()

    def keep(self, day, scale=1.0):
        srv.keep_rates(self.data, day, "cdn", srv.parse_currency_api(currency_file(day, scale))[1])

    def test_a_days_rates_are_one_unit_of_each_in_the_wallets_base_currency(self):
        self.put(wallet(), '"0"')
        self.keep("2026-12-10")
        self.keep("2026-12-12", scale=1.1)
        status, body, _ = self.call("GET", "/rates?day=2026-12-11&codes=USD,EUR,AUD,XYZ")
        self.assertEqual(200, status)
        self.assertEqual({"day": "2026-12-11", "from": "2026-12-10", "base": "AUD",
                          "rates": {"USD": 1.5, "EUR": 1.666666667, "AUD": 1.0}}, json.loads(body))
        status, body, _ = self.call("GET", "/rates?day=2026-12-12&base=usd&codes=vnd,AUD")
        self.assertEqual({"day": "2026-12-12", "from": "2026-12-12", "base": "USD",
                          "rates": {"VND": 3.636363636e-05, "AUD": 0.6060606061}}, json.loads(body))
        # Every code without codes, today's (the nearest earlier) without a day.
        status, body, _ = self.call("GET", "/rates")
        found = json.loads(body)
        self.assertEqual(("2026-12-17", "2026-12-12", 12), (found["day"], found["from"], len(found["rates"])))
        # A wallet in another base gets its own.
        doc = wallet()
        doc["settings"] = json.dumps({"baseCurrency": "VND"})
        self.put(doc, '"1"')
        self.assertEqual({"USD": 25000.0}, json.loads(self.call("GET", "/rates?day=2026-12-10&codes=USD")[1])["rates"])

    def test_rates_before_the_first_day_or_asked_wrong_are_refused(self):
        self.keep("2026-12-10")
        self.assertEqual(404, self.call("GET", "/rates?day=2026-12-09")[0])  # no copy: the phone's default, AUD
        self.assertEqual(404, self.call("GET", "/rates?day=2026-12-10&base=XYZ")[0])
        for query in ("day=2026-13-01", "day=yesterday", "codes=US", "codes=USD,../x", "base=dollars",
                      "day=2026-12-10&codes=" + ",".join(["USD"] * 501)):
            self.assertEqual(400, self.call("GET", f"/rates?{query}")[0], query)
        for path in ("/rates", "/rates/series?code=USD", "/prices?symbol=VAS.AX"):
            self.assertEqual(401, self.call("GET", path, password=None)[0], path)

    def test_a_currency_over_a_span_of_days(self):
        self.put(wallet(), '"0"')
        for n, day in enumerate(("2026-01-10", "2026-06-01", "2026-12-01", "2026-12-15")):
            self.keep(day, scale=1 + n / 10)
        status, body, _ = self.call("GET", "/rates/series?code=EUR&from=2026-06-01&to=2026-12-14")
        self.assertEqual({"code": "EUR", "base": "AUD", "from": "2026-06-01", "to": "2026-12-14",
                          "rates": [{"day": "2026-06-01", "rate": 1.666666667}, {"day": "2026-12-01", "rate": 1.666666667}]},
                         json.loads(body))
        # The last year by default; in another base.
        found = json.loads(self.call("GET", "/rates/series?code=aud&base=USD")[1])
        self.assertEqual(("2025-12-17", "2026-12-17"), (found["from"], found["to"]))
        self.assertEqual([("2026-01-10", 0.6666666667), ("2026-06-01", 0.6060606061), ("2026-12-01", 0.5555555556),
                          ("2026-12-15", 0.5128205128)], [(p["day"], p["rate"]) for p in found["rates"]])
        for query in ("", "?code=EU", "?code=EUR&from=2026-12-02&to=2026-12-01", "?code=EUR&from=2000-01-01&to=2026-12-01"):
            self.assertEqual(400, self.call("GET", "/rates/series" + query)[0], query)

    def test_a_series_reads_the_days_files_once_until_another_day_is_kept(self):
        # Read file by file, a year's series of each currency on the Currencies page read 365
        # files a currency, each time it was asked.
        self.put(wallet(), '"0"')
        for n in range(30):
            self.keep((date(2026, 11, 1) + timedelta(days=n)).isoformat())
        reads = []
        real = srv.read_doc

        def counted(path):
            reads.append(path)
            return real(path)

        with unittest.mock.patch.object(srv, "read_doc", counted):
            first = json.loads(self.call("GET", "/rates/series?code=EUR")[1])
            self.assertEqual(60, len(reads))  # the EUR column and the AUD one
            for code in ("EUR", "USD"):
                self.call("GET", f"/rates/series?code={code}")
            self.assertEqual(90, len(reads))
            self.keep("2026-12-01", scale=2)
            again = json.loads(self.call("GET", "/rates/series?code=EUR")[1])
        self.assertEqual((30, 31, 1.666666667), (len(first["rates"]), len(again["rates"]), again["rates"][-1]["rate"]))

    def holdings_wallet(self):
        doc = wallet()
        doc["version"] = 4
        doc["holdings"] = [
            {"id": 1, "name": "Index fund", "kind": 0, "symbol": "VAS.AX", "currency": "AUD", "includeInTotal": True,
             "archived": False, "sort": 0, "note": ""},
            {"id": 2, "name": "Coins", "kind": 1, "symbol": "BTC", "currency": "AUD", "includeInTotal": True,
             "archived": False, "sort": 1, "note": ""},
            {"id": 3, "name": "Flat", "kind": 3, "symbol": "", "currency": "AUD", "includeInTotal": True,
             "archived": False, "sort": 2, "note": ""},
            {"id": 4, "name": "Typo", "kind": 0, "symbol": "VAS AX; rm", "currency": "AUD", "includeInTotal": True,
             "archived": False, "sort": 3, "note": ""},
        ]
        doc["lots"] = [{"id": 1, "holdingId": 1, "epochDay": epoch("2026-12-07"), "units": 10.0, "cents": 100000, "billId": None},
                       {"id": 2, "holdingId": 1, "epochDay": epoch("2026-12-10"), "units": 5.0, "cents": 51000, "billId": None}]
        doc["prices"] = []
        return doc

    def market(self):
        today = epoch("2026-12-17")
        self.world.markets["VAS.AX"] = ("AUD", {d: 100 + (d - today) / 10 for d in range(today - 400, today + 1)
                                                if (d + 4) % 7 not in (6, 0)})  # no Saturdays or Sundays
        self.world.markets["BTC-AUD"] = ("AUD", {d: 70000.0 + d - today for d in range(today - 400, today + 1)})

    def prices_in(self, user="owner"):
        doc = json.loads(self.call("GET", "/state", user=user)[1])
        return {(r["symbol"], srv.day_of(r["epochDay"])): (r["price"], r["currency"]) for r in doc.get("prices", [])}

    def test_each_wallets_holdings_get_their_closing_prices_in_its_copy(self):
        self.put(self.holdings_wallet(), '"0"')
        self.market()
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            with ThreadPoolExecutor(1) as pool:
                heard = pool.submit(self.call, "GET", "/changes?after=1&wait=10")
                time.sleep(0.2)
                job.step()
                status, body, _ = heard.result()
        prices = self.prices_in()
        # The fund from its first lot's day, the trading days only; the coin, every day of the last 30.
        self.assertEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14",
                          "2026-12-15", "2026-12-16", "2026-12-17"], sorted(d for s, d in prices if s == "VAS.AX"))
        self.assertEqual((99.0, "AUD"), prices[("VAS.AX", "2026-12-07")])
        self.assertEqual(31, len([d for s, d in prices if s == "BTC"]))
        self.assertEqual((70000.0, "AUD"), prices[("BTC", "2026-12-17")])
        # Rows in the phone's order, a change the devices listening hear of, made by "server".
        doc = self.copy_doc()
        self.assertEqual(sorted((r["symbol"], r["epochDay"]) for r in doc["prices"]),
                         [(r["symbol"], r["epochDay"]) for r in doc["prices"]])
        self.assertEqual({"symbol": "VAS.AX", "epochDay": epoch("2026-12-07"), "price": 99.0, "currency": "AUD"},
                         next(r for r in doc["prices"] if r["symbol"] == "VAS.AX"))
        self.assertEqual(200, status)
        self.assertEqual({"server"}, {c["by"] for c in json.loads(body)["changes"]})
        # Asked of Yahoo Finance only, once a symbol, and nothing for the flat or the typo.
        yahoo = self.world.urls("https://query1.finance.yahoo.com/")
        self.assertEqual(["BTC-AUD", "VAS.AX"], [urllib.parse.unquote(u.split("/chart/")[1].split("?")[0]) for u in yahoo])
        self.assertIn(f"period1={(epoch('2026-12-07') - 1) * 86400}", yahoo[1])
        self.assertEqual([], self.world.urls("https://stooq.com/"))

    def copy_doc(self, user="owner"):
        return json.loads(self.call("GET", "/state", user=user)[1])

    def test_the_next_day_only_the_last_few_days_are_asked_again(self):
        self.put(self.holdings_wallet(), '"0"')
        self.market()
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.step()
            version = int(self.call("GET", "/state")[2]["ETag"].strip('"'))
            self.world.asked.clear()
            self.world.now += 86400
            today = epoch("2026-12-18")
            self.world.markets["VAS.AX"][1][today] = 101.5
            self.world.markets["VAS.AX"][1][today - 1] = 100.25  # yesterday's close, settled after the look
            self.world.markets["BTC-AUD"][1][today] = 70500.0
            job.step()
        yahoo = self.world.urls("https://query1.finance.yahoo.com/v8/finance/chart/VAS.AX")
        self.assertEqual(1, len(yahoo))
        self.assertIn(f"period1={(epoch('2026-12-17') - srv.PRICE_REFETCH - 1) * 86400}", yahoo[0])
        prices = self.prices_in()
        self.assertEqual(((101.5, "AUD"), (100.25, "AUD")), (prices[("VAS.AX", "2026-12-18")], prices[("VAS.AX", "2026-12-17")]))
        _, heard, _ = self.call("GET", f"/changes?after={version}")
        changed = [(c["id"]["symbol"], srv.day_of(c["id"]["epochDay"])) for c in json.loads(heard)["changes"]]
        self.assertEqual({("VAS.AX", "2026-12-17"), ("VAS.AX", "2026-12-18"), ("BTC", "2026-12-18")}, set(changed))

    def test_a_symbol_no_source_knows_is_asked_again_the_next_day_not_before(self):
        doc = self.holdings_wallet()
        doc["holdings"][0]["symbol"] = "NOPE.AX"
        doc["holdings"][1]["symbol"] = "AAPL"
        doc["holdings"][1]["kind"] = 0
        self.put(doc, '"0"')
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.step()
            # A share Yahoo didn't answer for is asked of Stooq, which today answers scripts with a page.
            self.assertEqual(["https://stooq.com/q/d/l/?s=aapl.us&i=d&d1=20261117&d2=20261217"], self.world.urls("https://stooq.com/"))
            prices = ("https://query1.finance.yahoo.com/", "https://stooq.com/")
            asked = len([u for u in self.world.urls() if u.startswith(prices)])
            # Holdings changed the same day: still not asked again, also after a restart.
            srv.want_prices("owner")
            job.step()
            self.job().step()
            self.assertEqual(asked, len([u for u in self.world.urls() if u.startswith(prices)]))
            self.world.now += 86400
            job.step()
        self.assertEqual(2, len(self.world.urls("https://query1.finance.yahoo.com/v8/finance/chart/NOPE.AX")))
        self.assertEqual({}, self.prices_in())

    def test_a_run_that_fails_part_way_waits_for_the_next_day(self):
        # Marked done only after it ran, a run that broke was run again at every look, a minute
        # apart, asking Yahoo for every symbol each time.
        self.put(self.holdings_wallet(), '"0"')
        self.market()
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch.object(srv, "apply_changes", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                job.step()
            asked = len(self.world.urls("https://query1.finance.yahoo.com/"))
            self.world.now += 60
            job.step()
        self.assertEqual(asked, len(self.world.urls("https://query1.finance.yahoo.com/")))

    def test_stooq_stands_in_for_a_share_yahoo_doesnt_answer_for(self):
        doc = self.holdings_wallet()
        doc["holdings"] = [dict(doc["holdings"][0], symbol="AAPL", currency="USD")]
        self.put(doc, '"0"')
        self.world.stooq["aapl.us"] = (b"Date,Open,High,Low,Close,Volume\n2026-12-15,1,1,1,190.5,10\n"
                                       b"2026-12-16,1,1,1,191.25,10\nnot,a,row\n2026-12-17,1,1,1,,10\n")
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            self.job().step()
        self.assertEqual({("AAPL", "2026-12-15"): (190.5, "USD"), ("AAPL", "2026-12-16"): (191.25, "USD")}, self.prices_in())

    def test_a_holding_added_today_gets_its_prices_today_without_asking_for_the_rest_again(self):
        self.put(self.holdings_wallet(), '"0"')
        self.market()
        self.world.markets["ETH-AUD"] = ("AUD", {epoch("2026-12-17"): 4000.0})
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.step()
            self.world.asked.clear()
            version = int(self.call("GET", "/state")[2]["ETag"].strip('"'))
            status, _, _ = self.call("POST", "/changes", {"base": version, "changes": [
                {"table": "holdings", "id": 9, "new": True, "set": {"name": "Ether", "kind": 1, "symbol": "ETH",
                                                                     "currency": "AUD", "archived": False}}]})
            self.assertEqual(200, status)
            self.world.now += 60
            job.step()
        self.assertEqual(["ETH-AUD"], [urllib.parse.unquote(u.split("/chart/")[1].split("?")[0])
                                       for u in self.world.urls("https://query1.finance.yahoo.com/")])
        self.assertEqual((4000.0, "AUD"), self.prices_in()[("ETH", "2026-12-17")])

    def test_an_archived_holding_is_filled_once_and_then_left(self):
        doc = self.holdings_wallet()
        doc["holdings"] = [dict(doc["holdings"][0], archived=True)]
        self.put(doc, '"0"')
        self.market()
        job = self.job()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            job.step()
            self.world.now += 86400
            job.step()
        self.assertEqual(1, len(self.world.urls("https://query1.finance.yahoo.com/")))
        self.assertIn(("VAS.AX", "2026-12-07"), self.prices_in())

    def test_prices_in_hundredths_are_kept_in_the_currency_itself(self):
        found = srv.parse_yahoo(chart("GBp", {20000: 1234.5}, offset=0))
        self.assertEqual({"currency": "GBP", "days": {20000: 12.345}}, found)
        found = srv.parse_yahoo(chart("AUD", {20000: 109.95999908447266}))
        self.assertEqual({20000: 109.96}, found["days"])
        for bad in (b'{"chart":{"result":null,"error":{"code":"Not Found"}}}', b"[]", b"<html>",
                    chart("A$", {20000: 1.0}), json.dumps({"chart": {"result": [{"meta": {"currency": "AUD"},
                                                                                "timestamp": [1], "indicators": {"quote": [{"close": [None]}]}}]}}).encode()):
            with self.assertRaises((ValueError, KeyError, TypeError, AttributeError, IndexError)):
                srv.parse_yahoo(bad)

    def test_the_rate_answers_are_read_as_their_sources_write_them(self):
        self.assertEqual("2024-03-02", srv.parse_currency_api(currency_file("2024-03-02"))[0])
        day, rates = srv.parse_er_api(er_file(datetime_of("2026-12-17") - 3600 * 11))
        self.assertEqual(("2026-12-17", 1.5, 1.0), (day, rates["AUD"], rates["USD"]))
        for bad in (b"{}", b'{"date": "2024-03-02", "usd": {"aud": 1.5}}', b'{"date": "soon", "usd": {}}',
                    currency_file("2024-13-45"),
                    json.dumps({"date": "2024-03-02", "usd": {k: 2 for k in USD_FILE}}).encode()):
            with self.assertRaises(ValueError):
                srv.parse_currency_api(bad)
        with self.assertRaises(ValueError):
            srv.parse_er_api(b'{"result": "error", "error-type": "quota-reached"}')

    def test_only_symbols_written_as_symbols_are_asked_for(self):
        for symbol, kind, currency, asked in (("VAS.AX", 0, "AUD", ("VAS.AX", True)), ("btc", 1, "aud", ("BTC-AUD", False)),
                                              ("BTC-USD", 1, "AUD", ("BTC-USD", False)), ("ETH", 1, None, ("ETH-USD", False)),
                                              ("^GSPC", 0, "USD", ("^GSPC", True)), ("AUDUSD=X", 0, "USD", ("AUDUSD=X", True)),
                                              ("VAS AX", 0, "AUD", None), ("../../x", 0, "AUD", None), ("A" * 21, 0, "AUD", None),
                                              ("VAS.AX", 3, "AUD", None), ("VAS.AX", True, "AUD", None), ("", 0, "AUD", None),
                                              (None, 0, "AUD", None)):
            self.assertEqual(asked, srv.price_symbol({"kind": kind, "symbol": symbol, "currency": currency}), symbol)
        self.assertIsNone(srv.stooq_symbol("VAS.AX"))  # a market Stooq isn't asked for
        self.assertIsNone(srv.stooq_symbol("BRK-B"))
        self.assertEqual(("sap.de", "EUR"), srv.stooq_symbol("SAP.DE"))
        self.assertEqual(("aapl.us", "USD"), srv.stooq_symbol("AAPL"))

    def test_a_quick_look_at_the_prices_the_copy_holds(self):
        self.put(self.holdings_wallet(), '"0"')
        self.market()
        with unittest.mock.patch.object(srv, "RATES_FROM", "2026-12-17"), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO):
            self.job().step()
        status, body, _ = self.call("GET", "/prices?symbol=VAS.AX&from=2026-12-14&to=2026-12-15")
        self.assertEqual({"symbol": "VAS.AX", "prices": [
            {"day": "2026-12-14", "epochDay": epoch("2026-12-14"), "price": 99.7, "currency": "AUD"},
            {"day": "2026-12-15", "epochDay": epoch("2026-12-15"), "price": 99.8, "currency": "AUD"}]}, json.loads(body))
        self.assertEqual(9, len(json.loads(self.call("GET", "/prices?symbol=VAS.AX")[1])["prices"]))
        self.assertEqual([], json.loads(self.call("GET", "/prices?symbol=VAS.AX", user="other")[1])["prices"])
        for query in ("", "?symbol=VAS%20AX", "?symbol=VAS.AX&from=2026-12-15&to=2026-12-14"):
            self.assertEqual(400, self.call("GET", "/prices" + query)[0], query)

if __name__ == "__main__":
    unittest.main()


class SharedLoginTest(unittest.TestCase):
    """The login every xrn server shares, in this program run as it is on the server: a process of
    its own, over a users folder that other servers read too. What the block does in full is tested
    beside its master (shared/test_xrn_login.py in the home-server repo)."""

    BEFORE = "090e4b5"  # this server with a login of its own, as others beside it still have
    HERE = os.path.dirname(os.path.abspath(__file__))
    DATA, SESSION = "/xrnwal/state", "/xrnwal/api/session"  # what needs a login, and where the page signs in
    # The program as it is, but for the 2 s a wrong login waits for its answer.
    RUN = ("import importlib.util, sys\n"
           "sys.argv = sys.argv[1:]\n"
           "spec = importlib.util.spec_from_file_location('a_server', sys.argv[0])\n"
           "m = importlib.util.module_from_spec(spec)\n"
           "spec.loader.exec_module(m)\n"
           "m.FAIL_DELAY_S = 0\n"
           "m.main()\n")

    def setUp(self):
        import bcrypt

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.running = {}  # port -> its process
        self.write("users", "alex:" + bcrypt.hashpw(b"secret", bcrypt.gensalt(4)).decode() + "\n")
        self.token, entry = self.a_token()
        self.write("device-tokens.json", json.dumps({"tokens": [entry]}))

    def write(self, name, text):
        with open(os.path.join(self.dir, name), "w") as f:
            f.write(text)

    @staticmethod
    def a_token():
        """(the headers a device sends with its token, the token's entry in device-tokens.json)."""
        token_id, secret = os.urandom(4).hex(), base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("=")
        return {"Authorization": f"Bearer xrndev_{token_id}_{secret}"}, {
            "id": token_id, "user": "alex", "device": "phone", "services": ["xrnwal"],
            "sha256": hashlib.sha256(secret.encode()).hexdigest()}

    @staticmethod
    def password(password="secret"):
        return {"Authorization": "Basic " + base64.b64encode(f"alex:{password}".encode()).decode()}

    def before(self):
        """The program of BEFORE, or the test is skipped where that commit isn't at hand."""
        got = subprocess.run(["git", "-C", os.path.dirname(self.HERE), "archive", self.BEFORE, "server"], capture_output=True)
        if got.returncode:
            self.skipTest(f"needs commit {self.BEFORE}, which a shallow clone leaves out")
        subprocess.run(["tar", "-x", "-C", self.dir], input=got.stdout, check=True)
        return os.path.join(self.dir, "server", "xrnwal-sync.py")

    def start(self, program=os.path.join(HERE, "xrnwal-sync.py")):
        with socket.create_server(("127.0.0.1", 0)) as s:
            port = s.getsockname()[1]
        log = os.path.join(self.dir, f"log.{port}")
        with open(log, "w") as f:
            p = subprocess.Popen([sys.executable, "-B", "-c", self.RUN, program, "--port", str(port),
                                  "--data", os.path.join(self.dir, f"data.{port}"),
                                  "--users", os.path.join(self.dir, "users"), "--no-fetch"], stdout=f, stderr=f)
        self.running[port] = p
        self.addCleanup(self.stop, port)
        for _ in range(600):
            try:
                socket.create_connection(("127.0.0.1", port), 1).close()
                return port
            except OSError:
                if p.poll() is not None:
                    break
                time.sleep(0.05)
        with open(log) as f:
            self.fail(f"the server didn't start: {f.read()}")

    def stop(self, port):
        self.running[port].terminate()
        self.running[port].wait(10)

    def ask(self, port, way, addr="203.0.113.1", method="GET", path=DATA):
        """(status, headers, body) for a request from [addr] with the headers of [way]."""
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        conn.request(method, path, headers={"X-Forwarded-For": addr, **way})
        res = conn.getresponse()
        body = res.read()
        conn.close()
        return res.status, {k: v for k, v in res.getheaders() if k not in ("Date", "Retry-After")}, body

    def status(self, port, way, addr="203.0.113.1"):
        return self.ask(port, way, addr)[0]

    def sign_in(self, port):
        """What a browser sends once its page has signed in there."""
        status, headers, _ = self.ask(port, {**self.password(), "X-Xrn-Client": "web"}, method="POST", path=self.SESSION)
        self.assertEqual(200, status)
        return {"Cookie": headers["Set-Cookie"].split(";")[0], "X-Xrn-Client": "web"}

    def lock_out(self, port, addr, tries=10):
        for i in range(tries):
            self.assertEqual(401, self.status(port, self.password(f"wrong {i}"), addr))
        self.assertEqual(429, self.status(port, self.password("wrong again"), addr))

    def test_the_block_is_the_masters_unedited(self):
        with open(os.path.join(self.HERE, "xrnwal-sync.py"), encoding="utf-8") as f:
            blocks = re.findall(r"^# >>> xrn shared login, sha256 (\w+) >>>\n(.*?)^# <<< xrn shared login <<<$", f.read(), re.M | re.S)
        self.assertEqual(1, len(blocks))
        self.assertEqual(blocks[0][0], hashlib.sha256(blocks[0][1].encode()).hexdigest(),
                         "The login block of xrnwal-sync.py was edited here. Every xrn server carries it: change "
                         "shared/xrn_login.py in the home-server repo instead, and run its shared/login-sync.")

    def test_a_login_counts_on_a_server_from_before_the_block_and_the_other_way_round(self):
        # The servers share a host and its logins, and get the block one after another.
        old, new = self.start(self.before()), self.start()
        for made, other in ((old, new), (new, old)):
            cookie = self.sign_in(made)
            for way in (cookie, self.token, self.password()):
                self.assertEqual([200, 200], [self.status(made, way), self.status(other, way)])
            self.assertEqual(200, self.ask(other, cookie, method="DELETE", path=self.SESSION)[0])
            self.assertEqual([401, 401], [self.status(made, cookie), self.status(other, cookie)])

    def test_a_lockout_refuses_no_one_who_is_signed_in_already(self):
        # One app with an old password had everything behind its address refused for 15 minutes.
        port, home, away = self.start(), "203.0.113.1", "198.51.100.1"
        self.assertEqual(200, self.status(port, self.password(), home))
        cookie = self.sign_in(port)
        for addr in (home, away):
            self.lock_out(port, addr)
            self.assertEqual([200, 200], [self.status(port, way, addr) for way in (self.token, cookie)])
        self.assertEqual(200, self.status(port, self.password(), home), "known there")
        right, wrong = self.ask(port, self.password(), away), self.ask(port, self.password("nope"), away)
        self.assertEqual(429, right[0], "never sent from there, it is a guess like any other")
        self.assertEqual(wrong, right)
        self.assertEqual(429, self.status(port, self.a_token()[0], home), "and so is a wrong token")
        self.assertEqual(200, self.status(port, self.password(), "198.51.100.2"))

    def test_an_app_that_goes_on_sending_an_old_login_counts_once(self):
        port, revoked = self.start(), self.a_token()[0]
        for _ in range(20):
            self.assertEqual([401, 401], [self.status(port, way) for way in (self.password("last year's"), revoked)])
        self.lock_out(port, "203.0.113.1", 8)  # ten different ones are still ten

    def test_a_restart_and_a_damaged_sign_out_list_sign_no_one_out(self):
        port = self.start()
        gone = self.sign_in(port)
        self.ask(port, gone, method="DELETE", path=self.SESSION)
        cookie = self.sign_in(port)
        self.lock_out(port, "203.0.113.1")
        self.stop(port)
        port = self.start()
        ways = (cookie, self.token, gone, self.password())
        self.assertEqual([200, 200, 401, 200], [self.status(port, way) for way in ways])
        self.write("signed-out.json", '{"half')
        self.assertEqual([200, 200, 401, 200], [self.status(port, way) for way in ways])

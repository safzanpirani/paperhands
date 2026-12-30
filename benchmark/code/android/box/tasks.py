"""The tasks of the Android benchmark: prepares one, says its goal, waits for a line on stdin, then checks the phone.

  tasks.py setup                 once per machine: apps, their first screens, the address book, saved states
  tasks.py run TASK SEED ARM     prints {"goal"}, waits for a line, prints {"passed", "failed_checks"}
  tasks.py selftest [SEED]       every task: an untouched phone fails, the wanted state passes (own tasks)
"""
import dataclasses, json, os, random, subprocess, sys, time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
SAVED = "/data/local/handbench"


def sh(cmd, check=False):
    r = subprocess.run(["adb", "shell", cmd], capture_output=True, text=True, timeout=60)
    if check and r.returncode: raise RuntimeError(f"{cmd}: {r.stdout}{r.stderr}")
    return r.stdout.rstrip("\n")


def sql(db, query):
    out = sh(f"sqlite3 -json {db} {json.dumps(query)}").strip()
    return json.loads(out) if out else []


# ── saved app states ────────────────────────────────────────────────────────────────────────
CONTACTS = "com.android.providers.contacts"
CALENDAR = "com.simplemobiletools.calendar.pro"


def save(package):
    sh(f"mkdir -p {SAVED}; am force-stop {package}; sleep 1; tar -C /data/data/{package} -cf {SAVED}/{package}.tar .", check=True)


def restore(package, also=""):
    sh(f"am force-stop {package}; {also} cd /data/data/{package} && rm -rf databases shared_prefs files && tar -xf {SAVED}/{package}.tar && restorecon -R . ", check=True)


def restore_contacts():
    restore(CONTACTS, "am force-stop com.android.contacts; pkill -f [a]ndroid.process.acore;")
    sh("pkill -f [a]ndroid.process.acore; content query --uri content://com.android.contacts/raw_contacts --projection _id >/dev/null")


FIRST = ["Martina", "Martin", "Marta", "Jonas", "Johanna", "Priya", "Pranav", "Elena", "Helena", "Oskar", "Oscar", "Noor", "Tomas", "Thomas", "Ingrid"]
LAST = ["Keller", "Kellner", "Lindqvist", "Okafor", "Mehta", "Novak"]


def address_book():
    """60 people, many of whom sound alike. The same on every machine."""
    r = random.Random(7)
    names = r.sample([(f, l) for f in FIRST for l in LAST], 60)
    return [(f"{f} {l}", f"+49 {r.randint(151, 179)} {r.randint(1000000, 9999999)}") for f, l in names]


def contact_rows(raw_id):
    rows = sql("/data/data/com.android.providers.contacts/databases/contacts2.db",
               f"select m.mimetype as kind, d.data1, d.data2, d.data3, d.data4 from data d join mimetypes m on m._id=d.mimetype_id where d.raw_contact_id={raw_id}")
    return {x["kind"].split("/")[-1]: x for x in rows}


def raw_contacts():
    return [x["_id"] for x in sql("/data/data/com.android.providers.contacts/databases/contacts2.db", "select _id from raw_contacts where deleted=0 order by _id")]


# ── own tasks ───────────────────────────────────────────────────────────────────────────────
class ContactUnicode:
    """A form with several fields; text with accents and symbols."""
    def __init__(self, r):
        self.first = r.choice(["Zoë", "Łucja", "Søren", "Iñigo", "Željko"])
        self.last = r.choice(["Müller-Åström", "O'Brien-Núñez", "Đorđević", "Gonçalves-Weiß", "Dvořák"])
        self.company = r.choice(["Café №5 & Söhne", "Crème/Brûlée GmbH", "Größe + Maß AG", "Smörgås & Co. (Malmö)"])
        self.phone = f"+48 22 {r.randint(100, 999)} {r.randint(10, 99)} {r.randint(10, 99)}"
        self.email = f"{r.choice(['info', 'hallo', 'kontakt'])}+{r.randint(10, 99)}@example.org"
        self.goal = (f"In the Contacts app, create a new contact. First name: {self.first}. Last name: {self.last}. "
                     f"Company: {self.company}. Phone: {self.phone}. Email: {self.email}. Save it.")

    def start(self):
        restore_contacts()
        self.before = raw_contacts()

    def check(self):
        new = [x for x in raw_contacts() if x not in self.before]
        bad = [] if len(new) == 1 else [f"{len(new)} new contacts"]
        if set(self.before) - set(raw_contacts()): bad.append("an old contact is gone")
        if not new: return bad
        c = contact_rows(new[-1])
        def is_(what, kind, col, want, norm=lambda s: s):
            got = (c.get(kind) or {}).get(col) or ""
            if norm(got) != norm(want): bad.append(f"{what}: {got!r} is not {want!r}")
        is_("first name", "name", "data2", self.first); is_("last name", "name", "data3", self.last)
        is_("company", "organization", "data1", self.company); is_("email", "email_v2", "data1", self.email)
        is_("phone", "phone_v2", "data1", self.phone, lambda s: "".join(ch for ch in s if ch.isdigit() or ch == "+"))
        return bad

    def solve(self):
        sh("content insert --uri content://com.android.contacts/raw_contacts --bind account_type:n: --bind account_name:n:")
        new = [x for x in raw_contacts() if x not in self.before][-1]
        add = lambda kind, *b: sh(f"content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:{new} --bind mimetype:s:vnd.android.cursor.item/{kind} " + " ".join(f"--bind {k}:s:{json.dumps(v.replace(':', chr(92) + ':'), ensure_ascii=False)}" for k, v in b))
        add("name", ("data2", self.first), ("data3", self.last)); add("organization", ("data1", self.company))
        add("phone_v2", ("data1", self.phone)); add("email_v2", ("data1", self.email))


class ContactToNote:
    """Find one of 60 people, some of whom sound alike, and carry the number into another app."""
    def __init__(self, r):
        self.name, self.phone = r.choice(address_book())
        self.file = f"{r.choice(['call', 'ring', 'phone'])}_{r.randint(100, 999)}"
        self.goal = (f"Look up the phone number of {self.name} in the Contacts app. Then create a note named {self.file}.md in Markor "
                     "whose text is that phone number and nothing else.")

    def start(self):
        restore_contacts()
        from android_world.utils import app_snapshot
        app_snapshot.restore_snapshot("markor", ENV.controller)
        sh("rm -rf /sdcard/Documents/*; mkdir -p /sdcard/Documents/Markor")
        self.before = raw_contacts()

    def check(self):
        # Markor opens in Documents here; which of its folders the note lies in was not asked.
        found = sh(f"find /sdcard/Documents -type f -name '{self.file}*'").split()
        if [os.path.basename(f) for f in found] != [f"{self.file}.md"]: return [f"no single note {self.file}.md, there is {found}"]
        text = sh(f"cat {found[0]}")
        digits = lambda s: "".join(ch for ch in s if ch not in " -()\n\u00a0\u202a\u202c")
        bad = [] if digits(text) == digits(self.phone) else [f"note says {text!r}, not {self.phone!r}"]
        return bad + ([] if raw_contacts() == self.before else ["contacts changed"])

    def solve(self): sh(f"printf %s '{self.phone}' > /sdcard/Documents/Markor/{self.file}.md")


class SettingsSwitch:
    """A switch some levels down in Settings, named by its words only."""
    CASES = [("turn off the screen locking sound", "system", "lockscreen_sounds_enabled", "1", "0"),
             ("turn on the large mouse pointer", "secure", "accessibility_large_pointer_icon", "0", "1"),
             ("turn on color inversion", "secure", "accessibility_display_inversion_enabled", "0", "1"),
             ("turn off the dial pad tones", "system", "dtmf_tone", "1", "0"),
             ("turn on bold text", "secure", "font_weight_adjustment", "0", "300"),
             ("turn off the option to show passwords while typing", "system", "show_password", "1", "0")]

    def __init__(self, r):
        self.case = CASES = r.choice(self.CASES)
        self.goal = f"In the Settings app, {self.case[0]}. Change nothing else."

    def start(self):
        for _, space, key, off, _ in self.CASES: sh(f"settings put {space} {key} {off}")
        time.sleep(1)

    def check(self):
        bad = []
        for case in self.CASES:
            _, space, key, off, on = case
            got, want = sh(f"settings get {space} {key}"), on if case == self.case else off
            if got != want: bad.append(f"{key} is {got}, not {want}")
        return bad

    def solve(self): sh(f"settings put {self.case[1]} {self.case[2]} {self.case[4]}")
    def end(self):
        for _, space, key, off, _ in self.CASES: sh(f"settings put {space} {key} {off}")


class TimeZone:
    """A long list, behind a switch and a second page."""
    CASES = [("Uruguay", ["America/Montevideo"]), ("Nepal", ["Asia/Kathmandu", "Asia/Katmandu"]), ("Kenya", ["Africa/Nairobi"]),
             ("Vietnam", ["Asia/Ho_Chi_Minh", "Asia/Saigon"]), ("Sri Lanka", ["Asia/Colombo"]), ("Tunisia", ["Africa/Tunis"]), ("Philippines", ["Asia/Manila"])]

    def __init__(self, r):
        self.region, self.zones = r.choice(self.CASES)
        self.goal = f"In the Settings app, set the phone's time zone by hand to the one of {self.region}."

    def start(self): self.end()
    def check(self):
        got = sh("getprop persist.sys.timezone")
        return [] if got in self.zones else [f"time zone is {got}, not {self.zones[0]}"]
    def solve(self): sh(f"cmd alarm set-timezone {self.zones[0]}")
    def end(self):
        sh("settings put global auto_time_zone 1; cmd alarm set-timezone GMT")


class MediaVolume:
    """A slider without buttons."""
    def __init__(self, r):
        self.want = r.choice([3, 6, 9, 12])
        self.goal = f"In the Settings app, set the media volume slider to about {round(self.want / 15 * 100)}%. Leave the other volumes as they are."

    def volume(self, stream): return int(sh(f"cmd media_session volume --stream {stream} --get").split("volume is ")[1].split()[0])
    def others(self): return {s: self.volume(s) for s in (2, 4)}
    def start(self):
        sh(f"cmd media_session volume --stream 3 --set {15 if self.want < 8 else 0}")
        self.before = self.others()

    def check(self):
        got = self.volume(3)
        bad = [] if abs(got - self.want) <= 1 else [f"media volume is {got} of 15, not {self.want}"]
        return bad + ([] if self.others() == self.before else ["another volume changed"])

    def solve(self): sh(f"cmd media_session volume --stream 3 --set {self.want}")


class CalendarEvent:
    """Two pickers in dialogs, a place and a title; the wanted date is in another month."""
    DB = f"/data/data/{CALENDAR}/databases/events.db"
    def __init__(self, r):
        today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        self.start_at = today + timedelta(days=r.randint(18, 45), hours=r.randint(8, 17), minutes=r.choice([5, 15, 35, 50]))
        self.end_at = self.start_at + timedelta(minutes=r.choice([45, 75, 100]))
        self.title = r.choice(["Dentist", "Budget review", "Piano lesson", "Call with Ana"]) + f" {r.randint(10, 99)}"
        self.place = r.choice(["Room 4B", "Hauptstraße 12", "Studio 7", "Café Central"])
        d = self.start_at
        self.goal = (f"In Simple Calendar Pro, create an event titled '{self.title}' on {d:%A}, {d.day} {d:%B %Y}, from {d:%H:%M} to {self.end_at:%H:%M}, "
                     f"with the location '{self.place}'. Save it.")

    def rows(self): return sql(self.DB, "select title, location, start_ts, end_ts from events")
    def start(self): restore(CALENDAR)
    def check(self):
        sh(f"am force-stop {CALENDAR}")
        rows = self.rows()
        if len(rows) != 1: return [f"{len(rows)} events: {rows}"]
        e, bad = rows[0], []
        for what, got, want in (("title", e["title"], self.title), ("location", e["location"], self.place),
                                ("start", e["start_ts"], int(self.start_at.timestamp())), ("end", e["end_ts"], int(self.end_at.timestamp()))):
            if got != want: bad.append(f"{what}: {got!r} is not {want!r}")
        return bad

    def solve(self): pass


OWN = {"ContactUnicode": ContactUnicode, "ContactToNote": ContactToNote, "SettingsSwitch": SettingsSwitch, "TimeZone": TimeZone,
       "MediaVolume": MediaVolume, "CalendarEvent": CalendarEvent}
ANDROID_WORLD = ["RecipeAddSingleRecipe", "RecipeDeleteSingleWithRecipeWithNoise", "ExpenseAddMultipleFromMarkor", "MarkorMoveNote"]
TASKS = ANDROID_WORLD + list(OWN)


class FromAndroidWorld:
    """One of AndroidWorld's tasks, prepared and checked by its own code."""
    def __init__(self, name, seed): self.name, self.task = name, aw_bridge.task(name, seed); self.goal = None
    def start(self):
        self.task.initialize_task(ENV)
        # AndroidWorld writes n/a into fields and expects just that; read as "nothing", every tool's agent left them empty.
        self.goal = self.task.goal + ("\nEnter every value exactly as given, also n/a." if self.name == "RecipeAddSingleRecipe" else "")
    def check(self):
        if self.task.is_successful(ENV) >= 1.0: return []
        if self.name == "ExpenseAddMultipleFromMarkor":
            # The file says "A need. Reimbursable." and the checker wants "A need". A note copied in full is right as well.
            rows = self.task.params["row_objects"]
            self.task.params["row_objects"] = [dataclasses.replace(r, note=r.note + ". Reimbursable.") for r in rows]
            if self.task.is_successful(ENV) >= 1.0: return []
        return ["AndroidWorld's checker says no"]
    def end(self): self.task.tear_down(ENV)


def make(name, seed): return OWN[name](random.Random(f"{name}/{seed}")) if name in OWN else FromAndroidWorld(name, seed)
def say(**what): print(json.dumps(what, ensure_ascii=False), flush=True)
def reset(arm): subprocess.run(["sh", f"{HERE}/reset.sh", arm], timeout=60, capture_output=True)


def setup():
    from android_world.env.setup_device import apps, setup as aw_setup
    for app in (apps.MarkorApp, apps.ExpenseApp, apps.RecipeApp, apps.SimpleCalendarProApp):
        aw_setup.setup_app(app, ENV)
    sh("settings put system screen_off_timeout 2147483647; pm grant com.simplemobiletools.calendar.pro android.permission.POST_NOTIFICATIONS")
    sh("; ".join(f"content delete --uri 'content://com.android.contacts/raw_contacts?caller_is_syncadapter=true' --where '_id>=0'" for _ in range(1)))
    lines = ["i=0"]
    for name, phone in address_book():
        first, last = name.split()
        lines += ["content insert --uri content://com.android.contacts/raw_contacts --bind account_type:n: --bind account_name:n:",
                  'id=$(sqlite3 /data/data/com.android.providers.contacts/databases/contacts2.db "select max(_id) from raw_contacts")',
                  f"content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:$id --bind mimetype:s:vnd.android.cursor.item/name --bind data2:s:{first} --bind data3:s:{last}",
                  f"content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:$id --bind mimetype:s:vnd.android.cursor.item/phone_v2 --bind data2:i:2 --bind 'data1:s:{phone}'"]
    subprocess.run(["adb", "push", "/dev/stdin", "/data/local/tmp/book.sh"], input="\n".join(lines).encode(), capture_output=True)
    open("/tmp/book.sh", "w").write("\n".join(lines)); subprocess.run(["adb", "push", "/tmp/book.sh", "/data/local/tmp/book.sh"], capture_output=True)
    subprocess.run(["adb", "shell", "sh /data/local/tmp/book.sh"], timeout=400)
    time.sleep(3); sh("pkill -f [a]ndroid.process.acore")
    save(CONTACTS); save(CALENDAR)
    say(contacts=len(raw_contacts()))


def run(name, seed, arm):
    began = time.time()
    reset(arm)
    task = make(name, seed)
    task.start()
    # Settings keeps the page of the trial before, and with it that trial's answer.
    sh("; ".join(f"am force-stop {p}" for p in ("com.android.settings", "com.android.settings.intelligence", "com.android.permissioncontroller", "com.android.contacts")))
    sh("settings put secure autofill_service null; input keyevent HOME; am kill-all")
    reset(arm)
    time.sleep(1.5)
    say(goal=task.goal, prepared_seconds=round(time.time() - began, 1))
    if not sys.stdin.readline(): return
    subprocess.run(["adb", "exec-out", "screencap", "-p"], stdout=open("/tmp/last.png", "wb"))
    bad = task.check()
    say(passed=not bad, failed_checks=bad)
    getattr(task, "end", lambda: None)()


def selftest(seed):
    for name in TASKS:
        task = make(name, seed); task.start()
        untouched = task.check()
        if name in OWN and name != "CalendarEvent": task.solve(); time.sleep(1); solved = task.check()
        else: solved = "not tried"
        getattr(task, "end", lambda: None)()
        say(task=name, goal=task.goal, untouched_fails=bool(untouched), after_solving=solved, untouched=untouched)


import aw_bridge
ENV = aw_bridge.env()
if __name__ == "__main__":
    {"setup": setup, "run": lambda n, s, a: run(n, int(s), a), "selftest": lambda s=0: selftest(int(s))}[sys.argv[1]](*sys.argv[2:])

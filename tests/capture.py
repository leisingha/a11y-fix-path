# Records the captioned capture video of the whole path.
#
#   python3 tests/capture.py
#
# Output: 04_Capture/LeiSingha_A11yFixPath_prototype.mp4 (1920x1080, 30 fps, burned-in captions)
#         04_Capture/LeiSingha_A11yFixPath_prototype.srt (the same captions as a separate file)
#
# Needs Playwright's Chromium and ffmpeg built with libass (for the captions).
#
# How it works: the pages animate with requestAnimationFrame and performance.now. This
# script swaps both for a clock it controls, then plays the path one video frame at a
# time: move the clock on by 1/30 of a second, let the page draw, take a screenshot,
# send it to ffmpeg. So the video is smooth at 30 fps even on a slow machine, and every
# animation runs at its real speed. The script waits on the pages' data-* states (see
# STATE_MACHINES.md), so it plays the same path every time. Only which card parts are
# broken changes between runs.
#
# To change what the video says, edit CAPTIONS and the two cards below, run this again,
# then run tests/voiceover.py to add the spoken track. The video this writes has no sound.

import os, sys, time, shutil, subprocess, tempfile
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = "file://" + HERE + "/"
OUT_DIR = os.path.join(HERE, "04_Capture")
NAME = "LeiSingha_A11yFixPath_prototype"

# ---------------------------------------------------------------------------
# Words. Each caption is shown from its beat until the next caption starts.
# ---------------------------------------------------------------------------
#
# These are also the voiceover script: tests/voiceover.py reads the .srt this writes and
# speaks each caption in its slot, so the captions always match what is said.
# "title" plays over the title card and "end" over the end card.
CAPTIONS = {
    "title":     "A11y Fix Path, a prototype by Lei Singha.",
    "problem":   "This button looks fine. But a screen reader user hears just one word: “button”.",
    "fixer":     "Step one. A checker scans React code for five common WCAG failures, and suggests a fix for each.",
    "tiers":     "Tier 1 is safe to apply. Tier 2 needs a human to check.",
    "accept":    "Accept the fix for the icon button. The checker runs again, and the warning is gone.",
    "explainer": "Step two shows why. We follow the button from the code to what a screen reader hears.",
    "empty":     "Before the fix, the button has no name: a hollow red node in the tree. So the screen reader says only “button”.",
    "apply":     "The fix is one attribute: aria-label=\"Subscribe\". Now the button goes back through each stop, and this time every layer carries the name.",
    "after":     "After the fix, the screen reader says “Subscribe, button”. Same pixels, different experience.",
    "game":      "Step three is a game called “Sounds Wrong”. Three parts are broken.",
    "listen":    "You can’t see which ones, so you pick a part and listen.",
    "wrong":     "A wrong fix tells you why it fails. There’s no timer and no score.",
    "flip":      "Press F and the card turns over to show its accessibility tree, where broken parts are hollow red rings. Turn it back and fix the other two.",
    "win":       "Every word here is also real HTML, so it works with a keyboard and a screen reader.",
    "levels":    "Three cards in all: a newsletter, a sign-in form and a nav bar.",
    "end":       "Try it yourself at the link on screen. Thanks for watching.",
}

TITLE_CARD = {
    "title": "A11y Fix Path",
    "line": "Find, explain and practise one screen reader bug",
    "who": "Lei Singha · Accessibility tool prototype",
    "small": "DG8117 Introduction to Game Design · TMU Master of Digital Media · Fall 2026",
}
END_CARD = {
    "title": "A11y Fix Path",
    "rows": [
        ["Try it", "leisingha.github.io/a11y-fix-path"],
        ["Code", "github.com/leisingha/a11y-fix-path"],
        ["Lei Singha", "leisingha.dev"],
    ],
}
TITLE_SECONDS = 3.5
END_SECONDS = 5.0

FPS = 30
W, H = 1920, 1080   # video size
VW, VH = 1280, 720  # the pages lay out at this size, like a laptop, drawn at 1.5x

# A clock the script controls. Loaded into every page before the page's own scripts.
CLOCK_JS = r"""
(function () {
  var realNow = performance.now.bind(performance);
  var base = realNow();
  var t = 0;
  var queue = [];
  var nextId = 1;
  performance.now = function () { return base + t; };
  window.requestAnimationFrame = function (cb) {
    var id = nextId++;
    queue.push({ id: id, cb: cb });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    for (var i = 0; i < queue.length; i++) {
      if (queue[i].id === id) { queue.splice(i, 1); return; }
    }
  };
  // Move the clock on by ms and run the callbacks that were waiting for this frame.
  window.__captureStep = function (ms) {
    t += ms;
    var run = queue;
    queue = [];
    for (var i = 0; i < run.length; i++) run[i].cb(base + t);
  };
})();
"""

# A drawn pointer, so viewers can follow the clicks. Only added during recording.
CURSOR_JS = r"""
(function () {
  function make() {
    if (!document.body || document.getElementById('cap-cursor')) return;
    var c = document.createElement('div');
    c.id = 'cap-cursor';
    c.setAttribute('aria-hidden', 'true');
    c.innerHTML = '<svg width="24" height="32" viewBox="0 0 24 32"><path d="M3 2 L3 25 L9 19.5 L13 29 L17 27.4 L13 18 L21 18 Z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    c.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px)';
    document.body.appendChild(c);
    try {
      var p = JSON.parse(sessionStorage.getItem('cap-cursor') || 'null');
      if (p) c.style.transform = 'translate(' + (p[0] - 3) + 'px,' + (p[1] - 2) + 'px)';
    } catch (e) {}
  }
  document.addEventListener('mousemove', function (e) {
    make();
    var c = document.getElementById('cap-cursor');
    if (c) c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)';
    try { sessionStorage.setItem('cap-cursor', JSON.stringify([e.clientX, e.clientY])); } catch (err) {}
  }, true);
  // A blue ring that grows and fades where you click, timed on the capture clock.
  document.addEventListener('mousedown', function (e) {
    var r = document.createElement('div');
    r.setAttribute('aria-hidden', 'true');
    r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;width:34px;height:34px;border-radius:50%;' +
      'border:3px solid #1d4ed8;left:' + (e.clientX - 17) + 'px;top:' + (e.clientY - 17) + 'px';
    document.body.appendChild(r);
    var start = performance.now();
    function grow() {
      var k = (performance.now() - start) / 450;
      if (k >= 1) { r.remove(); return; }
      r.style.transform = 'scale(' + (1 + 0.8 * k) + ')';
      r.style.opacity = String(1 - k);
      requestAnimationFrame(grow);
    }
    requestAnimationFrame(grow);
  }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', make); else make();
})();
"""


def card_html(inner):
    return """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
body { margin:0; height:100vh; display:flex; align-items:center; justify-content:center; background:#fafafa; color:#09090b;
       font-family: "Inter", sans-serif; -webkit-font-smoothing: antialiased; }
.box { width: 880px; }
.brand { display:flex; align-items:center; gap:16px; font-size:56px; font-weight:700; letter-spacing:-.02em; margin:0 0 18px; }
.sq { width:40px; height:40px; border-radius:9px; background:#1d4ed8; }
.line { font-size:28px; margin:0 0 40px; }
.who { font-size:22px; font-weight:600; margin:0 0 8px; }
.small { font-size:16px; color:#5c5c66; margin:0; }
table { border-collapse:collapse; font-size:26px; }
td { padding:10px 0; }
td.k { color:#5c5c66; width:200px; }
td.v { font-weight:600; }
</style></head><body><div class="box">""" + inner + "</div></body></html>"


def title_html():
    t = TITLE_CARD
    return card_html('<p class="brand"><span class="sq"></span>' + t["title"] + '</p>'
                     '<p class="line">' + t["line"] + '</p>'
                     '<p class="who">' + t["who"] + '</p><p class="small">' + t["small"] + '</p>')


def end_html():
    rows = ""
    for k, v in END_CARD["rows"]:
        rows += '<tr><td class="k">' + k + '</td><td class="v">' + v + '</td></tr>'
    return card_html('<p class="brand"><span class="sq"></span>' + END_CARD["title"] + '</p><table>' + rows + '</table>')


def ass_stamp(seconds):
    cs = int(round(seconds * 100))
    return "%d:%02d:%02d.%02d" % (cs // 360000, (cs // 6000) % 60, (cs // 100) % 60, cs % 100)


def srt_stamp(seconds):
    ms = int(round(seconds * 1000))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, (ms // 60000) % 60, (ms // 1000) % 60, ms % 1000)


def write_captions(marks, shift, last_end, total, ass_path, srt_path):
    # marks: list of [seconds into the recording, caption key]. Each caption runs until the next one.
    # The title caption sits on the title card, and the end caption on the end card.
    events = [[0.3, shift - 0.15, CAPTIONS["title"]]]
    for i in range(len(marks)):
        start = marks[i][0] + shift
        if i + 1 < len(marks):
            end = marks[i + 1][0] + shift - 0.1
        else:
            end = last_end - 0.1
        events.append([start, end, CAPTIONS[marks[i][1]]])
    events.append([last_end + 0.3, total - 0.3, CAPTIONS["end"]])

    ass = [
        "[Script Info]", "ScriptType: v4.00+", "PlayResX: %d" % W, "PlayResY: %d" % H, "WrapStyle: 0", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        # White text on a dark box (BorderStyle 3), bottom centre.
        "Style: Cap,Inter,44,&H00FFFFFF,&H00FFFFFF,&H28101014,&H28101014,0,0,0,0,100,100,0,0,3,14,0,2,220,220,46,1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    srt = []
    for n in range(len(events)):
        start, end, text = events[n]
        ass.append("Dialogue: 0,%s,%s,Cap,,0,0,0,,%s" % (ass_stamp(start), ass_stamp(end), text))
        srt += [str(n + 1), srt_stamp(start) + " --> " + srt_stamp(end), text, ""]
    with open(ass_path, "w", encoding="utf-8") as f:
        f.write("\n".join(ass) + "\n")
    with open(srt_path, "w", encoding="utf-8") as f:
        f.write("\n".join(srt))


def main():
    if shutil.which("ffmpeg") is None:
        sys.exit("Needs ffmpeg on the PATH.")

    work = tempfile.mkdtemp(prefix="capture-")
    raw = os.path.join(work, "raw.mp4")
    marks = []   # [seconds into the recording, caption key]

    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        context = browser.new_context(viewport={"width": VW, "height": VH}, device_scale_factor=W / VW)
        page = context.new_page()

        # The two cards are screenshots of small pages, at the same size as the video.
        for name, html in [["title", title_html()], ["end", end_html()]]:
            path = os.path.join(work, name + ".html")
            with open(path, "w", encoding="utf-8") as f:
                f.write(html)
            page.goto("file://" + path)
            page.screenshot(path=os.path.join(work, name + ".png"))

        context.add_init_script(CLOCK_JS)
        context.add_init_script(CURSOR_JS)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        cdp = context.new_cdp_session(page)
        cdp.send("Animation.enable")

        ffmpeg = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-y", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-",
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", raw],
            stdin=subprocess.PIPE)

        count = [0]          # frames written so far
        recent = []          # real seconds per frame, to slow CSS transitions to match

        # ---- helpers ------------------------------------------------------
        def frame():
            started = time.time()
            page.evaluate("window.__captureStep(%f)" % (1000.0 / FPS))
            ffmpeg.stdin.write(page.screenshot(type="jpeg", quality=94))
            count[0] += 1
            # CSS transitions (like the level map tile) run on the real clock. Slow them
            # down by the same amount the capture is slower than real time.
            recent.append(time.time() - started)
            if len(recent) > 10:
                recent.pop(0)
            if count[0] % 10 == 0:
                rate = (1.0 / FPS) / (sum(recent) / len(recent))
                cdp.send("Animation.setPlaybackRate", {"playbackRate": max(0.01, min(1.0, rate))})

        def now():
            return count[0] / float(FPS)

        def caption(key):
            marks.append([now(), key])

        def hold(seconds):
            for i in range(int(round(seconds * FPS))):
                frame()

        def until(js, limit=30):
            # Keep recording frames until the condition in the page is true.
            n = 0
            while not page.evaluate(js):
                frame()
                n += 1
                if n > limit * FPS:
                    raise RuntimeError("Timed out waiting for: " + js)

        pos = [VW / 2.0, VH * 0.8]

        def glide(x, y, seconds):
            steps = max(1, int(round(seconds * FPS)))
            sx, sy = pos[0], pos[1]
            for i in range(1, steps + 1):
                k = i / float(steps)
                k = k * k * (3 - 2 * k)  # ease in and out
                page.mouse.move(sx + (x - sx) * k, sy + (y - sy) * k)
                frame()
            pos[0], pos[1] = x, y

        def scroll_by_frames(target, seconds=0.8):
            start = page.evaluate("window.scrollY")
            target = page.evaluate("Math.max(0, Math.min(%f, document.documentElement.scrollHeight - innerHeight))" % target)
            steps = max(1, int(round(seconds * FPS)))
            for i in range(1, steps + 1):
                k = i / float(steps)
                k = k * k * (3 - 2 * k)
                page.evaluate("window.scrollTo({top: %f, behavior: 'instant'})" % (start + (target - start) * k))
                frame()

        def scroll_to(locator, block="center", seconds=0.8):
            # block: "start", "center", or a number = how far from the top of the screen the element should sit
            loc = page.locator(locator).first if isinstance(locator, str) else locator
            target = loc.evaluate(
                "(el, b) => { var r = el.getBoundingClientRect();"
                " if (typeof b === 'number') return r.top + scrollY - b;"
                " var bar = document.querySelector('.topbar');"  # the sticky top bar would cover it
                " var top = (bar ? bar.getBoundingClientRect().height : 0) + 14;"
                " return b === 'start' ? r.top + scrollY - top : r.top + scrollY - (innerHeight - r.height) / 2; }", block)
            scroll_by_frames(target, seconds)

        def click(locator, seconds=0.6, before=0.2, after_frame=True):
            loc = page.locator(locator).first if isinstance(locator, str) else locator
            box = loc.bounding_box()
            if box is None or box["y"] < 0 or box["y"] + box["height"] > VH - 70:
                scroll_to(loc, "center")
                box = loc.bounding_box()
            x = box["x"] + box["width"] / 2
            y = box["y"] + box["height"] / 2
            glide(x, y, seconds)
            hold(before)
            page.mouse.click(x, y)
            if after_frame:
                frame()

        def follow_link(locator, ready_js):
            # Click a link, then cut straight to the next page once it is ready.
            click(locator, after_frame=False)
            page.wait_for_load_state("load")
            page.wait_for_function(ready_js, polling=100)  # not "raf": the capture clock owns animation frames
            page.mouse.move(pos[0], pos[1])
            frame()

        def state(name):
            return page.get_attribute("body", "data-" + name)

        # ---- 0 · the problem ----------------------------------------------
        page.goto(ROOT + "START_HERE.html")
        page.mouse.move(pos[0], pos[1])
        frame()
        caption("problem")
        hold(4.6)
        follow_link("text=Start the two-minute path", "document.getElementById('run') !== null")

        # ---- 1 · Find it ----------------------------------------------------
        caption("fixer")
        hold(2.9)
        click("#run")
        until("document.body.dataset.checker === 'open'")
        hold(3.3)
        caption("tiers")
        scroll_to("p:has-text('mechanical fix, safe to apply')", 470, 1.1)  # the tier key, above the caption box
        hold(4.0)
        caption("accept")
        click("button[aria-label='Accept fix: Button has no name']")
        until("document.getElementById('summary').textContent.indexOf('re-checked') !== -1")
        hold(0.6)
        scroll_by_frames(0, 0.9)
        hold(3.2)
        follow_link("text=Next: see why the button fix matters", "document.body.dataset.view === 'ready'")

        # ---- 2 · See why ----------------------------------------------------
        scroll_to(".layout", "start", 0.8)
        caption("explainer")
        hold(2.4)

        def step_forward(pause):
            target = int(state("step")) + 1
            click("#next", 0.35, 0.1)
            until("Number(document.body.dataset.step) === %d && document.body.dataset.travel === 'resting'" % target)
            hold(pause)

        step_forward(0.9)    # stop 1, the JSX
        step_forward(0.9)    # stop 2, the DOM
        caption("empty")
        step_forward(3.6)    # stop 3, the accessibility tree: empty name
        step_forward(1.4)    # stop 4, the screen reader says "button"
        caption("apply")
        step_forward(2.6)    # apply the fix
        step_forward(0.4)    # the JSX, fixed
        step_forward(0.4)    # the DOM, fixed
        step_forward(0.4)    # the tree, fixed
        caption("after")
        step_forward(4.0)    # the screen reader says "Subscribe, button"
        follow_link("text=Now practise it yourself", "document.body.dataset.game === 'intro'")

        # ---- 3 · Practice ---------------------------------------------------
        hold(0.3)
        scroll_to(".mapwrap", "start", 0.9)  # the level map, the card and the panels all on screen
        caption("game")
        hold(5.0)

        card = int(state("card")) - 1
        parts = page.evaluate(
            "(function (c) { var r = window.A11yFixPath.round; return window.A11yFixPath.levels[c].parts.map(function (p) {"
            " var ok = 0; for (var i = 0; i < p.options.length; i++) { if (p.options[i].ok) ok = i; }"
            " return {id: p.id, broken: !!r.broken[p.id], ok: ok}; }); })(%d)" % card)
        fine = [q for q in parts if not q["broken"]]
        broken = [q for q in parts if q["broken"]]

        def pick_part(pid):
            click("#parts button[data-part=%s]" % pid, 0.45, 0.15)

        def pick_option(index):
            click(page.locator("#inspect .opts button").nth(index), 0.5, 0.2)

        caption("listen")
        pick_part(fine[0]["id"])
        hold(2.4)
        first = broken[0]
        pick_part(first["id"])
        hold(2.6)

        caption("wrong")
        wrong = 1 if first["ok"] == 0 else 0
        pick_option(wrong)
        hold(3.6)
        pick_option(first["ok"])
        hold(1.4)

        caption("flip")
        page.keyboard.press("f")
        until("document.body.dataset.side === 'back'")
        hold(3.4)
        page.keyboard.press("f")
        until("document.body.dataset.side === 'front'")
        hold(0.4)

        for q in broken[1:]:
            pick_part(q["id"])
            hold(1.1)
            pick_option(q["ok"])
            hold(0.9)
        until("document.body.dataset.game === 'won' && document.body.dataset.side === 'back'")
        caption("win")
        hold(6.4)

        caption("levels")
        scroll_to(".mapwrap", "start", 0.6)  # keep the level map in view for the tile's glide
        click("#inspect #next")
        until("document.body.dataset.card === '2' && document.body.dataset.travel === 'resting'")
        hold(3.4)

        ffmpeg.stdin.close()
        ffmpeg.wait()
        recorded = now()
        browser.close()

    if errors:
        print("Page errors during the run:", errors)

    # ---- put it together: title card, recording, end card, captions -------
    ass = os.path.join(work, "captions.ass")
    srt = os.path.join(OUT_DIR, NAME + ".srt")
    write_captions(marks, TITLE_SECONDS, TITLE_SECONDS + recorded, TITLE_SECONDS + recorded + END_SECONDS, ass, srt)
    out = os.path.join(OUT_DIR, NAME + ".mp4")
    fade = 0.4
    graph = (
        "[0:v]scale=%d:%d,fps=%d,format=yuv420p,fade=t=in:st=0:d=%s,fade=t=out:st=%s:d=%s,setsar=1[a];"
        "[1:v]fps=%d,format=yuv420p,setsar=1[b];"
        "[2:v]scale=%d:%d,fps=%d,format=yuv420p,fade=t=in:st=0:d=%s,setsar=1[c];"
        "[a][b][c]concat=n=3:v=1:a=0,subtitles=filename=%s[v]"
    ) % (W, H, FPS, fade, TITLE_SECONDS - fade, fade, FPS, W, H, FPS, fade, ass.replace(":", "\\:"))
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y",
         "-loop", "1", "-framerate", str(FPS), "-t", str(TITLE_SECONDS), "-i", os.path.join(work, "title.png"),
         "-i", raw,
         "-loop", "1", "-framerate", str(FPS), "-t", str(END_SECONDS), "-i", os.path.join(work, "end.png"),
         "-filter_complex", graph, "-map", "[v]",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
         out], check=True)
    shutil.rmtree(work)
    print("Wrote %s (%.1f s) and %s" % (out, TITLE_SECONDS + recorded + END_SECONDS, srt))


if __name__ == "__main__":
    main()

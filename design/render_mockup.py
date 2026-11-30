"""Render the agy runtime dashboard mockup to PNG with Pillow.

A design mockup, not a screenshot. What it may show is bounded by the plugin's
current telemetry, so the two kinds of number are kept apart:

  * Sourced today: `recordSpend` keeps a per-task-root aggregate
    (calls / input / output / cached / thinking) and `costLine` prints it as the
    `agy so far:` line. The stat tiles and the input-composition bar use only
    those fields, and their figures are made to add up.
  * Not sourced yet: per-call latency, the recent-calls list, the per-call token
    series, and the live running state. These exist nowhere in `index.js`, so the
    footer names them as collection this feature would have to add.

`agy_models` never appears as a timed call: it runs `agy models` through
`runCommand`, has no tier, and records no spend, so drawing it in the call table
would have been an invention.
"""

from PIL import Image, ImageDraw, ImageFont

W, H = 1240, 1320

# Two palettes, mirroring what the client already does: every colour there is a
# `--dsw-alias-*` token with a `light-dark(light, dark)` fallback, so the card
# follows the system scheme. The mockup is rendered twice for the same reason —
# a light-mode panel that has never been looked at is how unreadable text ships.
DARK = dict(
    BG=(17, 19, 22), CARD=(24, 27, 31), CARD2=(29, 33, 38), BORDER=(45, 51, 58),
    TEXT=(231, 235, 240), MUTED=(138, 148, 160), FAINT=(110, 120, 132),
    DIM=(170, 180, 192), PILL_BG=(28, 44, 36), PILL_BORDER=(46, 78, 60),
    PILL_TEXT=(150, 210, 170), SUFFIX=(28, 42, 40),
)
LIGHT = dict(
    BG=(246, 247, 249), CARD=(255, 255, 255), CARD2=(247, 249, 251), BORDER=(224, 227, 232),
    TEXT=(23, 26, 31), MUTED=(92, 98, 112), FAINT=(123, 130, 145),
    DIM=(70, 78, 92), PILL_BG=(232, 246, 238), PILL_BORDER=(176, 220, 194),
    PILL_TEXT=(32, 112, 68), SUFFIX=(232, 246, 238),
)
TEAL = (63, 182, 168)
AMBER = (217, 164, 65)
VIOLET = (138, 123, 216)
BLUE = (88, 148, 214)
GREY = (128, 138, 150)
GREEN = (86, 196, 130)

FONT_CANDIDATES = [
    '/System/Library/Fonts/PingFang.ttc',
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
    '/System/Library/Fonts/Helvetica.ttc',
]
MONO_CANDIDATES = [
    '/System/Library/Fonts/SFNSMono.ttf',
    '/System/Library/Fonts/Menlo.ttc',
    '/System/Library/Fonts/Supplemental/Courier New.ttf',
]


def font(size, mono=False):
    import os
    for path in (MONO_CANDIDATES if mono else FONT_CANDIDATES):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def render(P, out):
    """Draw the panel once with palette `P` and write it to `out`."""
    BG, CARD, CARD2, BORDER = P['BG'], P['CARD'], P['CARD2'], P['BORDER']
    TEXT, MUTED, FAINT, DIM = P['TEXT'], P['MUTED'], P['FAINT'], P['DIM']
    PILL_BG, PILL_BORDER, PILL_TEXT = P['PILL_BG'], P['PILL_BORDER'], P['PILL_TEXT']
    f_title = font(25)
    f_sub = font(13)
    f_label = font(12)
    f_big = font(30)
    f_small = font(11)
    f_body = font(13)
    f_mono = font(13, mono=True)
    f_mono_s = font(11, mono=True)

    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)


    def text(xy, s, f=f_body, fill=TEXT):
        d.text(xy, s, font=f, fill=fill)


    def card(box, radius=12, fill=CARD, outline=BORDER):
        d.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=1)


    # ---- the numbers that must agree everywhere --------------------------------
    # One source of truth, so the tiles, the bar and the captions cannot drift.
    TOTAL_INPUT = 117_300
    CACHED = 116_900
    CALLS = 7
    # Per-call input tokens. These drive the sparkline AND the table rows, and they
    # must add up to the 117.3k input tile: a sparkline whose bars sum to something
    # other than the headline figure is the kind of mismatch a reader checks first.
    SERIES = [2_100, 4_100, 8_800, 12_400, 19_500, 20_200, 50_200]
    assert sum(SERIES) == 117_300, sum(SERIES)
    TOTAL_OUTPUT = 20_200
    THINKING = 15_100
    NEW_INPUT = TOTAL_INPUT - CACHED
    PEAK = max(SERIES)
    PEAK_AT = SERIES.index(PEAK)

    # The last three calls, so the table and the sparkline's tail describe the same
    # three points rather than mixing arbitrary indices.
    LAST = SERIES[-3:]
    CALLS_ROWS = [
        # tier, tool, model, seconds, input, output, warn
        ('plan', 'agy_consult', 'gemini-4-hydrogen · high', 18, LAST[0], 3_100, False),
        ('consult', 'agy_consult', 'gemini-3.8-flash · low', 4, LAST[1], 400, False),
        ('review', 'agy_review', 'gemini-4-hydrogen · high', 41, LAST[2], 12_400, True),
    ]
    # The table shows the last three calls; the series covers all seven. Captions
    # name which panel they describe so they cannot be read as the same scope.

    # ---- header ---------------------------------------------------------------
    text((36, 30), 'agy 运行看板', f_title)
    text((36, 62), 'agy Runtime', f_sub, MUTED)

    pill_w = 190
    d.rounded_rectangle((W - 36 - pill_w, 34, W - 36, 62), radius=14, fill=PILL_BG, outline=PILL_BORDER)
    d.ellipse((W - 36 - pill_w + 14, 44, W - 36 - pill_w + 22, 52), fill=GREEN)
    text((W - 36 - pill_w + 30, 41), '运行中 · 本次任务', f_small, PILL_TEXT)

    # ---- stat tiles -----------------------------------------------------------
    cached_pct = round(CACHED / TOTAL_INPUT * 100, 1)
    tiles = [
        ('调用次数', 'calls', str(CALLS), '本次任务'),
        ('输入', 'input', f'{TOTAL_INPUT/1000:.1f}k', f'{cached_pct:.1f}% 缓存命中'),
        ('输出', 'output', f'{TOTAL_OUTPUT/1000:.1f}k', f'含 {THINKING/1000:.1f}k thinking'),
        ('耗时', 'latency', '1m 12s', '最长 2m 04s'),
    ]
    tx, ty, tw, th, gap = 36, 92, 283, 104, 14
    for i, (zh, en, value, sub) in enumerate(tiles):
        x = tx + i * (tw + gap)
        card((x, ty, x + tw, ty + th))
        text((x + 18, ty + 14), zh, f_label, MUTED)
        text((x + 18 + d.textlength(zh, font=f_label) + 8, ty + 15), en, f_small, FAINT)
        text((x + 18, ty + 38), value, f_big)
        text((x + 18, ty + 78), sub, f_small, MUTED)

    # ---- input composition (cached + new only; widths are true proportions) ----
    # ---- quota: real values, from `agy -p '/usage'` ------------------------
    # Verified on this machine: `agy -p '/usage' --output-format json` returns
    # `.command.data.groups[].buckets[]`, each bucket carrying `remaining_fraction`
    # (a float) and `reset_time`, plus a per-group `description` naming its models.
    # The text form is tab-separated and agrees. So this panel needs no invented
    # figure — the numbers below are the ones that command reported. That is also
    # why it replaces the previous "unavailable" placeholder instead of keeping it.
    qy = 216
    ROW_H = 24
    ROWS = 4
    # card height derived: title + rows + two caption lines + padding
    QH = 40 + ROWS * ROW_H + 46
    card((36, qy, W - 36, qy + QH))
    text((54, qy + 16), '用量额度', f_body)
    text((54 + d.textlength('用量额度', font=f_body) + 8, qy + 17), 'quota', f_small, MUTED)
    text((W - 36 - 54 - 260, qy + 17), "agy -p '/usage'", f_mono_s, FAINT)

    # Two groups, two windows each. Bars are the remaining fraction, so a fuller
    # bar means more headroom — the opposite of a usage chart, and labelled so.
    BUCKETS = [
        ('Gemini Models', '周 weekly', 0.875, '2026-12-03T07:17:15Z', 0),
        ('', '5 小时 5h', 0.829, '2026-11-27T10:42:24Z', 1),
        ('Claude and GPT', '周 weekly', 0.546, '2026-12-03T01:00:54Z', 2),
        ('', '5 小时 5h', 1.000, '—', 3),
    ]
    gx, gy, gw, gh = 260, qy + 40, 210, 10
    for label, window, frac, reset, row in BUCKETS:
        y = gy + row * ROW_H
        if label:
            text((54, y - 2), label, f_small, TEXT)
        text((150, y - 2), window, f_small, MUTED)
        # track
        d.rounded_rectangle((gx, y, gx + gw, y + gh), radius=3, fill=CARD2, outline=BORDER)
        fill_w = max(2, int(gw * frac))
        # Low remaining is the thing worth noticing, so colour follows the value.
        colour = TEAL if frac >= 0.5 else (AMBER if frac >= 0.2 else (217, 116, 92))
        d.rounded_rectangle((gx, y, gx + fill_w, y + gh), radius=3, fill=colour)
        text((gx + gw + 14, y - 3), f'{frac * 100:.0f}%', f_mono_s, DIM)
        text((gx + gw + 74, y - 3), f'重置 {reset[:16].replace("T", " ")} UTC' if reset != '—' else '重置 —', f_small, FAINT)

    text((54, gy + ROWS * ROW_H + 8), '每组的周限额与 5 小时限额共用；消耗与 token 成本成正比，短任务或更省的模型能撑更久。',
         f_small, FAINT)
    text((54, gy + ROWS * ROW_H + 26), '条形表示「剩余」，越满越充裕，与用量图的直觉相反。',
         f_small, FAINT)

    cy = qy + QH + 20
    card((36, cy, W - 36, cy + 148))
    text((54, cy + 16), '输入构成', f_body)
    text((54 + d.textlength('输入构成', font=f_body) + 8, cy + 17), 'input composition', f_small, MUTED)

    bar_x, bar_y, bar_w, bar_h = 54, cy + 48, W - 36 - 54 - 54, 30
    segs = [
        (f'缓存读 cache read {CACHED/1000:.1f}k', CACHED / TOTAL_INPUT, TEAL),
        (f'新增输入 new {NEW_INPUT/1000:.1f}k', NEW_INPUT / TOTAL_INPUT, AMBER),
    ]
    cx = bar_x
    for label, frac, colour in segs:
        seg_w = bar_w * frac
        d.rounded_rectangle((cx, bar_y, cx + seg_w, bar_y + bar_h), radius=5, fill=colour)
        cx += seg_w + 3

    lx = bar_x
    for label, _frac, colour in segs:
        d.rounded_rectangle((lx, cy + 98, lx + 10, cy + 108), radius=2, fill=colour)
        text((lx + 16, cy + 95), label, f_small, MUTED)
        lx += 16 + d.textlength(label, font=f_small) + 30

    text((W - 36 - 54 - 210, cy + 95), f'合计 {TOTAL_INPUT/1000:.1f}k · 命中 {cached_pct:.1f}%', f_small, DIM)

    # ---- call timeline (LLM calls only; agy_models is not one) -----------------
    ty2 = cy + 148 + 20
    CALLS_H = 50 + len(CALLS_ROWS) * 60 + 12
    card((36, ty2, W - 36, ty2 + CALLS_H))
    text((54, ty2 + 16), '最近调用', f_body)
    text((54 + d.textlength('最近调用', font=f_body) + 8, ty2 + 17), 'recent calls', f_small, MUTED)
    text((W - 36 - 54 - 300, ty2 + 17), '最近 3 次 LLM 调用 / last 3 LLM calls', f_small, MUTED)

    tier_colour = {'plan': BLUE, 'consult': GREY, 'review': VIOLET}


    def k(value):
        return f'{value/1000:.1f}k' if value >= 1000 else str(value)


    ry = ty2 + 50
    for tier, name, model, secs, tin, tout, warn in CALLS_ROWS:
        d.rounded_rectangle((54, ry, W - 90, ry + 52), radius=8, fill=CARD2)
        d.rounded_rectangle((54, ry, 60, ry + 52), radius=3, fill=tier_colour[tier])
        text((76, ry + 9), name, f_mono)
        text((76, ry + 29), model, f_mono_s, MUTED)
        text((430, ry + 18), tier, f_small, tier_colour[tier])
        text((W - 90 - 400, ry + 18), f'{secs}s', f_mono_s, MUTED)
        text((W - 90 - 300, ry + 18), f'{k(tin)} in / {k(tout)} out', f_mono_s, DIM)
        text((W - 90 - 60, ry + 16), '!' if warn else '✓', f_body, AMBER if warn else GREEN)
        ry += 60

    # ---- console: the agy command window's own output -------------------------
    # Three things must change before this panel can be real, and the mockup is drawn
    # to show the shape rather than to imply the data exists:
    #
    #   1. `readFrom(fromByte)` is an incremental read, so partial bytes are
    #      obtainable — but only by polling; there is no event or callback surface.
    #   2. `runAgy` passes `--output-format json` (index.js) and parses `stdout` as
    #      ONE object, so mid-run bytes are a half-written JSON document. Progress
    #      lines need `--output-format stream-json` (NDJSON events) or the
    #      `--log-file` the plugin already writes, not the current format.
    #   3. The console shows the CLI's own output only. `agy so far:` is formatted by
    #      the plugin after a call returns, so it belongs to the summary panel, never
    #      inside a still-running call's console.
    console_lines = [
        (MUTED, '$ agy --print … --mode plan --model gemini-4-hydrogen'),
        (FAINT, '[agy] exploring repository…'),
        (FAINT, '[agy] read 14 files (index.js, config.js, client.js, …)'),
        (FAINT, '[agy] plan mode: read-only inspection'),
        (TEAL, '[agy] reviewing the change under scope: diff…'),
    ]
    ky = ty2 + CALLS_H + 20
    KB_H_CALC = 50 + len(console_lines) * 20 + 52
    card((36, ky, W - 36, ky + KB_H_CALC))
    text((54, ky + 16), 'agy 输出', f_body)
    text((54 + d.textlength('agy 输出', font=f_body) + 8, ky + 17), 'console', f_small, MUTED)

    # the selected call + follow toggle
    text((W - 36 - 54 - 300, ky + 16), 'agy_review · 进行中 / running', f_small, DIM)

    ly = ky + 46
    for colour, line in console_lines:
        text((54, ly), line, f_mono_s, colour)
        ly += 20

    # caret suggesting live output
    text((54, ly), '▌', f_mono_s, TEAL)
    text((70, ly), '等待更多输出 / awaiting more output', f_small, FAINT)
    text((54, ly + 24), '此面板需改为 stream-json 或读取 --log-file；当前 --output-format json 中途是半截 JSON。',
         f_small, AMBER)

    # ---- sparkline (all seven calls, so its caption says so) -------------------
    sy = ky + KB_H_CALC + 20
    card((36, sy, W - 36, sy + 164))
    text((54, sy + 16), '每次调用的输入 token', f_body)
    text((54 + d.textlength('每次调用的输入 token', font=f_body) + 8, sy + 17),
         'input tokens per call — 全部 7 次 / all 7 calls', f_small, MUTED)

    px, py, pw, ph = 54, sy + 52, W - 36 - 54 - 54, 74
    n = len(SERIES)
    pts = []
    for i, v in enumerate(SERIES):
        x = px + pw * (i / (n - 1))
        y = py + ph - ph * (v / PEAK)
        pts.append((x, y))

    poly = pts + [(px + pw, py + ph), (px, py + ph)]
    overlay = Image.new('RGBA', img.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.polygon(poly, fill=(63, 182, 168, 38))
    img = Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB')
    d = ImageDraw.Draw(img)
    d.line(pts, fill=TEAL, width=2)
    for (x, y) in pts:
        d.ellipse((x - 3, y - 3, x + 3, y + 3), fill=TEAL)

    text((54, sy + 134),
         f'峰值 {k(PEAK)}（第 {PEAK_AT + 1} 次）· 最小 {k(min(SERIES))}（第 {SERIES.index(min(SERIES)) + 1} 次）',
         f_small, MUTED)

    # ---- footer ---------------------------------------------------------------
    text((36, sy + 180),
         '已有采集：调用次数、输入/缓存/输出/thinking 累计（即插件现有的 agy so far 统计）。',
         f_small, FAINT)
    text((36, sy + 198),
         '待新增采集：逐次耗时、调用历史、逐次 token、实时运行状态、agy 输出流（需改 stream-json 或读 --log-file）。',
         f_small, FAINT)

    # Crop to the content: the footer must always be inside the image, and with
    # several hand-placed blocks above, a hardcoded height is a bug waiting to
    # happen — it already clipped the provenance footer once.
    bottom = sy + 214
    assert bottom <= H, f'content needs {bottom}px but the canvas is {H}px'
    img.crop((0, 0, W, int(bottom))).save(out)
    print('written', out, (W, int(bottom)))


BASE = '/Users/fuyu/CodeProjects/dsh-agy-mode/design'
render(DARK, f'{BASE}/dashboard-mockup.png')
render(LIGHT, f'{BASE}/dashboard-mockup-light.png')

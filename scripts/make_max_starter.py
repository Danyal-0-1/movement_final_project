"""Writes max/Mesquite/patchers/bridge_starter.maxpat, the Max 9 starter patch of the step 2 smoke check (docs/MAX.md).

    python scripts/make_max_starter.py max/Mesquite/patchers/bridge_starter.maxpat

The patch uses only objects that ship with Max 9. Their inlet and outlet counts are the ones Max 9 itself writes in its
help patchers; the subpatcher format is that of jit.charmap.maxhelp; the jit.anim.node -> ob3d wiring follows
jit.anim.node.maxhelp. Edit this script, not the .maxpat, so the two stay in step. Pure Python 3, no packages.
"""
import json
import sys

POD = 'LeftHand'
PODS = ['Head', 'Spine', 'HipsAlt', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
        'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftShoulder', 'RightShoulder']
CTX = 'mesquite'
CHANNELS = ['full', 'half', 'abs']

SIG = {
    'udpreceive': (1, 1, ['']), 'udpsend': (1, 0, []), 'prepend': (1, 1, ['']),
    'jit.anim.node': (1, 2, ['', '']), 'jit.gl.gridshape': (1, 2, ['jit_matrix', '']),
    'jit.world': (1, 3, ['jit_matrix', 'bang', '']), 'jit.gl.camera': (1, 2, ['jit_gl_texture', '']),
    'jit.gl.light': (1, 1, ['']), 'jit.gl.sketch': (1, 2, ['', '']), 'loadbang': (1, 1, ['bang']),
    'delay': (2, 1, ['bang']), 'print': (1, 0, []), 'sprintf': (1, 1, ['']),
}

HEADER = {
    'fileversion': 1,
    'appversion': {'major': 9, 'minor': 0, 'revision': 0, 'architecture': 'x64', 'modernui': 1},
    'classnamespace': 'box',
    'bglocked': 0,
    'openinpresentation': 0,
    'default_fontsize': 12.0,
    'default_fontface': 0,
    'default_fontname': 'Arial',
    'gridonopen': 1,
    'gridsize': [15.0, 15.0],
    'gridsnaponopen': 1,
    'objectsnaponopen': 1,
    'statusbarvisible': 2,
    'toolbarvisible': 1,
    'lefttoolbarpinned': 0,
    'toptoolbarpinned': 0,
    'righttoolbarpinned': 0,
    'bottomtoolbarpinned': 0,
    'toolbars_unpinned_last_save': 0,
    'tallnewobj': 0,
    'boxanimatetime': 200,
    'enablehscroll': 1,
    'enablevscroll': 1,
    'devicewidth': 0.0,
    'digest': '',
    'tags': '',
    'style': '',
    'subpatcher_template': '',
    'assistshowspatchername': 0,
}


class Patcher:
    def __init__(self):
        self.boxes, self.lines, self.ids = [], [], set()

    def add(self, box):
        assert box['id'] not in self.ids, box['id']
        self.ids.add(box['id'])
        self.boxes.append({'box': box})
        return box['id']

    def obj(self, i, text, x, y, w=None, h=22.0, **extra):
        words = text.split(' ')
        name = words[0]
        if name == 'route':
            n = len(words) - 1
            sig = (2, n + 1, [''] * (n + 1))
        elif name == 't':
            n = len(words) - 1
            sig = (1, n, [''] * n)
        elif name == 'p':
            sig = (extra.pop('inlets', 1), 0, [])
        else:
            sig = SIG[name]
        w = w or max(60.0, 7.0 * len(text) + 14.0)
        return self.add({'id': i, 'maxclass': 'newobj', 'text': text, 'numinlets': sig[0], 'numoutlets': sig[1],
                         'outlettype': sig[2], 'patching_rect': [x, y, w, h], **extra})

    def msg(self, i, text, x, y, w=None, h=22.0, **extra):
        w = w or max(40.0, 6.7 * len(text) + 18.0)
        return self.add({'id': i, 'maxclass': 'message', 'text': text, 'numinlets': 2, 'numoutlets': 1, 'outlettype': [''],
                         'patching_rect': [x, y, w, h], **extra})

    def comment(self, i, text, x, y, w, nlines=1, size=12.0, **extra):
        return self.add({'id': i, 'maxclass': 'comment', 'text': text, 'numinlets': 1, 'numoutlets': 0, 'linecount': nlines,
                         'fontsize': size, 'patching_rect': [x, y, w, 6.0 + 15.0 * nlines * size / 12.0], **extra})

    def panel(self, i, x, y, w, h, rgba):
        return self.add({'id': i, 'maxclass': 'panel', 'numinlets': 1, 'numoutlets': 0, 'bgcolor': rgba, 'rounded': 8,
                         'border': 0, 'background': 1, 'patching_rect': [x, y, w, h]})

    def ui(self, i, maxclass, x, y, w, h, ni, no, ot, **extra):
        return self.add({'id': i, 'maxclass': maxclass, 'numinlets': ni, 'numoutlets': no, 'outlettype': ot,
                         'patching_rect': [x, y, w, h], 'parameter_enable': 0, **extra})

    def umenu(self, i, items, x, y, w):
        flat = []
        for k, it in enumerate(items):
            if k:
                flat.append(',')
            flat.append(it)
        return self.ui(i, 'umenu', x, y, w, 22.0, 1, 3, ['int', '', ''], items=flat)

    def cord(self, src, so, dst, di):
        self.lines.append({'patchline': {'source': [src, so], 'destination': [dst, di]}})

    def patcher(self, rect, description=''):
        return {**HEADER, 'rect': rect, 'description': description, 'boxes': self.boxes, 'lines': self.lines}


def marker(name, x, body_rgb):
    """A subpatcher with two inlets.

    Left (quat x y z w): a jit.anim.node at (x, 0, 0) that turns, with a flat body and three axis cones attached.
    Right (scale s s s): the marker's size, sent to that node and to a second, fixed node at the same place that
    carries the faint rest axes, so both grow and shrink together. A node's children inherit its scale
    (jit.anim.node inherit_scale, default 1).
    """
    s = Patcher()
    s.add({'id': 'in', 'comment': 'quat x y z w', 'index': 1, 'maxclass': 'inlet', 'numinlets': 0, 'numoutlets': 1,
           'outlettype': [''], 'patching_rect': [20.0, 20.0, 30.0, 30.0]})
    s.add({'id': 'in_size', 'comment': 'scale s s s (the marker size)', 'index': 2, 'maxclass': 'inlet', 'numinlets': 0,
           'numoutlets': 1, 'outlettype': [''], 'patching_rect': [360.0, 20.0, 30.0, 30.0]})
    s.comment('c', f'{name}: turns with the channel', 60.0, 24.0, 280.0)
    s.comment('c_size', 'the size of this marker', 400.0, 24.0, 200.0)
    node = s.obj('node', f'jit.anim.node @position {x:g} 0. 0.', 20.0, 70.0, 220.0)
    rest = s.obj('node_rest', f'jit.anim.node @position {x:g} 0. 0.', 360.0, 70.0, 220.0)
    s.cord('in', 0, node, 0)
    s.cord('in_size', 0, node, 0)
    s.cord('in_size', 0, rest, 0)
    s.comment('c_parts', 'a flat body; red +X, green +Y, blue +Z', 20.0, 102.0, 320.0)
    parts = [
        ('body', f'@shape cube @scale 0.45 0.07 0.25 @color {body_rgb} 1.'),
        ('x', '@shape cone @scale 0.07 0.07 0.16 @position 0.6 0. 0. @rotatexyz 0. 90. 0. @color 1. 0.25 0.25 1.'),
        ('y', '@shape cone @scale 0.07 0.07 0.16 @position 0. 0.3 0. @rotatexyz -90. 0. 0. @color 0.3 1. 0.35 1.'),
        ('z', '@shape cone @scale 0.07 0.07 0.16 @position 0. 0. 0.42 @color 0.35 0.55 1. 1.'),
    ]
    y = 126.0
    for pn, attrs in parts:
        g = s.obj(f'g_{pn}', f'jit.gl.gridshape {CTX} @lighting_enable 1 @smooth_shading 1 {attrs}', 20.0, y, 320.0,
                  h=64.0, linecount=4)
        s.cord(node, 0, g, 0)
        y += 74.0
    s.comment('c_rest', 'faint fixed axes: where the cones point at rest', 360.0, 102.0, 300.0)
    s.obj('lb', 'loadbang', 360.0, 126.0)
    axes = ['reset']
    for rgb, d in [('0.55 0.2 0.2 1.', '0.75 0 0'), ('0.2 0.55 0.2 1.', '0 0.75 0'), ('0.2 0.3 0.6 1.', '0 0 0.75')]:
        axes += [f'glcolor {rgb}', f'linesegment 0 0 0 {d}']
    s.msg('m_axes', ', '.join(axes), 360.0, 156.0, 300.0, h=64.0, linecount=4)
    sk = s.obj('sketch', f'jit.gl.sketch {CTX} @lighting_enable 0', 360.0, 234.0, 220.0)
    s.cord('lb', 0, 'm_axes', 0)
    s.cord('m_axes', 0, sk, 0)
    s.cord(rest, 0, sk, 0)
    return s.patcher([80.0, 120.0, 700.0, 450.0], f'orientation marker for channel {name}')


p = Patcher()
A, B, C = 20.0, 450.0, 880.0      # three columns
BG = [0.17, 0.18, 0.2, 1.0]
MONO = {'fontname': 'Consolas'}

# ---------------------------------------------------------------- header
p.comment('title', 'Mesquite Bridge: starter patch', A, 12.0, 600.0, size=20.0)
p.comment('subtitle',
          'One pod drives three channels: full (the rotation since the zero), half (the same at gain 0.5) and abs '
          '(the pod as it is). The bridge computes everything; this patch only routes numbers.', A, 46.0, 1270.0)

# ---------------------------------------------------------------- column A: start and control
p.panel('p_run', A - 8, 72.0, 420.0, 150.0, BG)
p.comment('h_run', '1  Start the bridge: a terminal in the movement_final_project folder', A, 78.0, 400.0)
p.comment('run1', 'node dist/src/cli.js serve --source simulate --config config/scenarios/max_demo.yaml', A, 100.0,
          400.0, nlines=2, **MONO)
p.comment('run2', 'with the suit:  node dist/src/cli.js serve', A, 138.0, 400.0, **MONO)
p.comment('run3', 'Only one program can listen on UDP 9000: close "check" and other patches that use it. '
                  'Replies arrive here too.', A, 160.0, 400.0, nlines=3)

p.panel('p_ctl', A - 8, 230.0, 420.0, 760.0, BG)
p.comment('h_ctl', '2  Control: messages to the bridge on UDP 9001', A, 236.0, 400.0)
p.obj('lb', 'loadbang', A, 262.0)
p.obj('dl', 'delay 800', A + 70, 262.0)
p.comment('c_lb', 'sends SET UP 0.8 s after the patch opens', A + 150, 262.0, 250.0)
p.msg('m_setup',
      f'/mesquite/channel/create full {POD}, /mesquite/channel/create half {POD}, '
      f'/mesquite/channel/create abs {POD} absolute, /mesquite/channel/half/gain 0.5',
      A, 290.0, 400.0, h=50.0, linecount=3)
p.comment('c_setup', 'SET UP (safe to click again: an existing channel answers "exists, unchanged")', A, 344.0, 400.0)

p.comment('h_zero', 'ZERO: click while the pod is at rest (abs sits on its faint axes). '
                    'Until then full and half stay still.', A, 372.0, 400.0, nlines=2)
p.msg('m_zero_pod', f'/mesquite/pod/{POD}/zero', A, 408.0, 220.0)
p.comment('c_zero_pod', 'zero the pod', A + 230, 408.0, 170.0)
p.msg('m_zero_full', '/mesquite/channel/full/zero', A, 436.0, 220.0)
p.comment('c_zero_full', 're-zero only full', A + 230, 436.0, 170.0)
p.msg('m_full_podzero', '/mesquite/channel/full/zero-source pod', A, 464.0, 260.0)
p.comment('c_full_podzero', 'full: pod zero again', A + 270, 464.0, 130.0)

p.comment('h_gain', 'half gain', A, 500.0, 70.0)
p.msg('m_g05', '0.5', A + 75, 500.0, 34.0)
p.msg('m_g1', '1.', A + 113, 500.0, 30.0)
p.msg('m_g2', '2.', A + 147, 500.0, 30.0)
p.ui('f_gain', 'flonum', A + 185, 500.0, 60.0, 22.0, 1, 2, ['', 'bang'], format=6)
p.obj('pp_gain', 'prepend /mesquite/channel/half/gain', A + 150, 528.0, 250.0)

p.msg('m_lock', '/mesquite/channel/half/axis-lock 0 1 0', A, 560.0, 250.0)
p.comment('c_lock', 'half: only the turn about up', A + 258, 560.0, 145.0)
p.msg('m_unlock', '/mesquite/channel/half/axis-lock off', A, 588.0, 250.0)

p.comment('h_filter', 'half filter (slerp, oneeuro and kalman arrive with M4)', A, 622.0, 400.0)
p.msg('m_f_none', '/mesquite/channel/half/filter none', A, 646.0, 250.0)
p.msg('m_f_slerp', '/mesquite/channel/half/filter slerp 0.5', A, 674.0, 250.0)
p.comment('c_f_slerp', 'tau 0.5 s: easy to see', A + 258, 674.0, 145.0)
p.msg('m_f_euro', '/mesquite/channel/half/filter oneeuro', A, 702.0, 250.0)
p.msg('m_f_kalman', '/mesquite/channel/half/filter kalman', A, 730.0, 250.0)

p.comment('h_value', 'half value: twist about up, -90..90 degrees to 0..127', A, 764.0, 400.0)
p.msg('m_value', '/mesquite/channel/half/value twist 0 1 0 -90 90 127', A, 788.0, 320.0)
p.msg('m_value_off', '/mesquite/channel/half/value off', A, 816.0, 220.0)

p.comment('h_pod', 'pod of all three channels', A, 850.0, 170.0)
p.umenu('u_pod', PODS, A + 175, 850.0, 110.0)
p.msg('m_podset', f'set {PODS.index(POD)}', A + 340, 818.0, 50.0)
p.obj('t_pod', 't a a a a', A + 295, 850.0, 90.0)
p.obj('pp_pod_full', 'prepend /mesquite/channel/full/pod', A, 880.0, 250.0)
p.obj('pp_pod_half', 'prepend /mesquite/channel/half/pod', A, 906.0, 250.0)
p.obj('pp_pod_abs', 'prepend /mesquite/channel/abs/pod', A, 932.0, 250.0)
p.obj('spf_zero', 'sprintf /mesquite/pod/%s/zero', A + 258, 880.0, 150.0)

p.msg('m_list', '/mesquite/channel/list', A, 962.0, 150.0)
p.msg('m_info', '/mesquite/channel/half/info', A + 158, 962.0, 180.0)
p.obj('send', 'udpsend 127.0.0.1 9001', A + 258, 932.0, 150.0)

for m in ['m_setup', 'm_zero_pod', 'm_zero_full', 'm_full_podzero', 'pp_gain', 'm_lock', 'm_unlock', 'm_f_none',
          'm_f_slerp', 'm_f_euro', 'm_f_kalman', 'm_value', 'm_value_off', 'pp_pod_full', 'pp_pod_half', 'pp_pod_abs',
          'm_list', 'm_info']:
    p.cord(m, 0, 'send', 0)
p.cord('lb', 0, 'dl', 0)
p.cord('lb', 0, 'm_podset', 0)
p.cord('m_podset', 0, 'u_pod', 0)
p.cord('dl', 0, 'm_setup', 0)
for m in ['m_g05', 'm_g1', 'm_g2']:
    p.cord(m, 0, 'f_gain', 0)
p.cord('f_gain', 0, 'pp_gain', 0)
p.cord('u_pod', 1, 't_pod', 0)
p.cord('t_pod', 0, 'spf_zero', 0)       # right to left: the zero button is retargeted last
p.cord('t_pod', 1, 'pp_pod_abs', 0)
p.cord('t_pod', 2, 'pp_pod_half', 0)
p.cord('t_pod', 3, 'pp_pod_full', 0)
p.cord('spf_zero', 0, 'm_zero_pod', 1)  # the right inlet of a message box replaces its text without sending it

# ---------------------------------------------------------------- column B: receive
p.panel('p_rx', B - 8, 72.0, 420.0, 918.0, BG)
p.comment('h_rx', '3  Receive: from the bridge on UDP 9000', B, 78.0, 400.0)
p.obj('recv', 'udpreceive 9000', B, 104.0, 110.0)
ROUTES = ['/mesquite/channel/full/quat', '/mesquite/channel/half/quat', '/mesquite/channel/abs/quat',
          '/mesquite/channel/full/state', '/mesquite/channel/half/state', '/mesquite/channel/abs/state',
          '/mesquite/channel/half/value', '/mesquite/control/reply']
p.obj('route', 'route ' + ' '.join(ROUTES), B, 136.0, 405.0, h=64.0, linecount=4)
p.cord('recv', 0, 'route', 0)

y = 216.0
for k, name in enumerate(CHANNELS):
    p.comment(f'h_q_{name}', f'{name}: x y z w', B, y, 200.0)
    p.obj(f'ps_{name}', 'prepend set', B + 320, y, 85.0)
    p.msg(f'show_{name}', '-', B, y + 26, 405.0)
    p.cord('route', k, f'ps_{name}', 0)
    p.cord(f'ps_{name}', 0, f'show_{name}', 0)
    y += 60.0

p.comment('h_state', 'channel state: pod status, zero, registration, filter, age (s)', B, y, 405.0)
y += 24.0
for k, name in enumerate(CHANNELS):
    p.obj(f'pst_{name}', f'prepend set {name}:', B, y, 120.0)
    p.msg(f'st_{name}', f'{name}: -', B + 130, y, 275.0)
    p.cord('route', 3 + k, f'pst_{name}', 0)
    p.cord(f'pst_{name}', 0, f'st_{name}', 0)
    y += 30.0

y += 14.0
p.comment('h_value_rx', 'half value (0..127)', B, y, 200.0)
p.ui('f_value', 'flonum', B + 200, y, 70.0, 22.0, 1, 2, ['', 'bang'], format=6)
p.ui('s_value', 'slider', B, y + 28, 405.0, 22.0, 1, 1, [''], size=128.0, floatoutput=1)
p.cord('route', 6, 'f_value', 0)
p.cord('route', 6, 's_value', 0)
y += 66.0

p.comment('h_reply', 'last reply: command, ok or error, message', B, y, 300.0)
p.obj('preply', 'prepend set', B + 320, y, 85.0)
p.msg('reply', '-', B, y + 26, 405.0, h=52.0, linecount=3)
p.obj('print', 'print mesquite', B + 300, y + 86, 105.0)
p.cord('route', 7, 'preply', 0)
p.cord('route', 7, 'print', 0)
p.cord('preply', 0, 'reply', 0)

# ---------------------------------------------------------------- column C: the 3D view
p.panel('p_view', C - 8, 72.0, 420.0, 918.0, BG)
p.comment('h_view', '4  View: a jit.world window opens by itself', C, 78.0, 400.0)
p.obj('world', f'jit.world {CTX} @enable 1 @size 960 400 @fsaa 1 @erase_color 0.07 0.07 0.09 1.', C, 104.0, 405.0)
p.obj('cam', f'jit.gl.camera {CTX} @position 0. 1.1 4. @lookat 0. -0.1 0.', C, 134.0, 405.0)
p.obj('light', f'jit.gl.light {CTX} @position 2. 4. 5. @lookat 0. 0. 0.', C, 164.0, 405.0)
p.obj('floor', f'jit.gl.gridshape {CTX} @shape plane @dim 31 11 @poly_mode 1 1 @lighting_enable 0 '
               f'@color 0.32 0.34 0.4 1. @scale 3.6 1. 1. @rotatexyz -90. 0. 0. @position 0. -0.7 0.', C, 194.0, 405.0,
      h=36.0, linecount=2)

# The markers sit 2.4 apart: at size 1 a marker reaches about 0.8 from its centre, so they touch above size 1.5.
XS = {'full': -2.4, 'half': 0.0, 'abs': 2.4}
BODY = {'full': '0.45 0.75 1.', 'half': '1. 0.62 0.25', 'abs': '0.7 0.7 0.72'}

# Marker size: one number for all three markers, sent as "scale s s s" to each marker's right inlet.
p.comment('h_size', 'marker size, all three (0.1 to 3; above 1.5 they touch)', C, 244.0, 405.0)
p.msg('m_s07', '0.7', C, 270.0, 34.0)
p.msg('m_s1', '1.', C + 38, 270.0, 30.0)
p.msg('m_s13', '1.3', C + 72, 270.0, 34.0)
p.msg('m_s15', '1.5', C + 110, 270.0, 34.0)
p.ui('f_size', 'flonum', C + 160, 270.0, 60.0, 22.0, 1, 2, ['', 'bang'], format=6, minimum=0.1, maximum=3.0)
p.msg('m_scale', 'scale $1 $1 $1', C + 160, 300.0, 110.0)
p.obj('lb2', 'loadbang', C + 290, 270.0)
p.msg('m_size_init', '1.', C + 360, 270.0, 30.0)
p.comment('c_size', 'the size at opening', C + 290, 300.0, 115.0)
for m in ['m_s07', 'm_s1', 'm_s13', 'm_s15', 'm_size_init']:
    p.cord(m, 0, 'f_size', 0)
p.cord('lb2', 0, 'm_size_init', 0)
p.cord('f_size', 0, 'm_scale', 0)

y = 392.0
p.comment('h_markers', 'left: full   middle: half   right: abs (lock the patch, then double-click a marker box to see '
                       'inside)', C, y, 405.0, nlines=2)
y += 40.0
for k, name in enumerate(CHANNELS):
    p.obj(f'pq_{name}', 'prepend quat', C, y, 95.0)
    box_id = p.obj(f'mk_{name}', f'p marker-{name}', C + 110, y, 120.0, inlets=2)
    p.boxes[-1]['box']['patcher'] = marker(name, XS[name], BODY[name])
    p.boxes[-1]['box']['saved_object_attributes'] = {'description': '', 'digest': '', 'globalpatchername': '', 'tags': ''}
    p.cord('route', k, f'pq_{name}', 0)
    p.cord(f'pq_{name}', 0, box_id, 0)
    p.cord('m_scale', 0, box_id, 1)
    y += 34.0

y += 16.0
p.comment('exp_h', 'What you should see', C, y, 400.0, size=14.0)
p.comment('exp',
          'At rest each marker points red right (+X), green up (+Y), blue toward you (+Z), on its faint axes. The demo '
          'pod turns +90 degrees about X, then Y (up), then Z, with rest in between, 3 s each. After ZERO, full turns '
          '90 degrees and half 45. With axis-lock 0 1 0 half only follows the turn about up. Click "re-zero only full" '
          'while turned: full snaps to rest, half keeps its pose. abs always shows the pod as it is. With "filter slerp '
          '0.5" half eases into each turn. The half value slider follows the twist about up. The marker size box '
          'makes all three markers bigger or smaller.',
          C, y + 26, 405.0, nlines=12)
p.comment('trouble',
          'Nothing moves? Is the bridge running, is UDP 9000 free, and did you click ZERO? Red boxes mean an object is '
          'missing: this patch uses only objects that come with Max 9.', C, y + 226, 405.0, nlines=4)

patch = {'patcher': p.patcher([40.0, 60.0, 1320.0, 1010.0], 'Mesquite Bridge starter: three channels from one pod, '
                                                          'on orientation markers')}
out = sys.argv[1]
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(patch, f, indent=4)
    f.write('\n')
print(f'wrote {out}: {len(p.boxes)} boxes, {len(p.lines)} cords')

{
    "patcher": {
        "fileversion": 1,
        "appversion": {
            "major": 9,
            "minor": 0,
            "revision": 0,
            "architecture": "x64",
            "modernui": 1
        },
        "classnamespace": "box",
        "bglocked": 0,
        "openinpresentation": 0,
        "default_fontsize": 12.0,
        "default_fontface": 0,
        "default_fontname": "Arial",
        "gridonopen": 1,
        "gridsize": [
            15.0,
            15.0
        ],
        "gridsnaponopen": 1,
        "objectsnaponopen": 1,
        "statusbarvisible": 2,
        "toolbarvisible": 1,
        "lefttoolbarpinned": 0,
        "toptoolbarpinned": 0,
        "righttoolbarpinned": 0,
        "bottomtoolbarpinned": 0,
        "toolbars_unpinned_last_save": 0,
        "tallnewobj": 0,
        "boxanimatetime": 200,
        "enablehscroll": 1,
        "enablevscroll": 1,
        "devicewidth": 0.0,
        "digest": "",
        "tags": "",
        "style": "",
        "subpatcher_template": "",
        "assistshowspatchername": 0,
        "rect": [
            40.0,
            60.0,
            1320.0,
            1010.0
        ],
        "description": "Mesquite Bridge starter: three channels from one pod, on orientation markers",
        "boxes": [
            {
                "box": {
                    "id": "title",
                    "maxclass": "comment",
                    "text": "Mesquite Bridge: starter patch",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 20.0,
                    "patching_rect": [
                        20.0,
                        12.0,
                        600.0,
                        31.0
                    ]
                }
            },
            {
                "box": {
                    "id": "subtitle",
                    "maxclass": "comment",
                    "text": "One pod drives three channels: full (the rotation since the zero), half (the same at gain 0.5) and abs (the pod as it is). The bridge computes everything; this patch only routes numbers.",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        46.0,
                        1270.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "p_run",
                    "maxclass": "panel",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "bgcolor": [
                        0.17,
                        0.18,
                        0.2,
                        1.0
                    ],
                    "rounded": 8,
                    "border": 0,
                    "background": 1,
                    "patching_rect": [
                        12.0,
                        72.0,
                        420.0,
                        150.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_run",
                    "maxclass": "comment",
                    "text": "1  Start the bridge: a terminal in the movement_final_project folder",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        78.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "run1",
                    "maxclass": "comment",
                    "text": "node dist/src/cli.js serve --source simulate --config config/scenarios/max_demo.yaml",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 2,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        100.0,
                        400.0,
                        36.0
                    ],
                    "fontname": "Consolas"
                }
            },
            {
                "box": {
                    "id": "run2",
                    "maxclass": "comment",
                    "text": "with the suit:  node dist/src/cli.js serve",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        138.0,
                        400.0,
                        21.0
                    ],
                    "fontname": "Consolas"
                }
            },
            {
                "box": {
                    "id": "run3",
                    "maxclass": "comment",
                    "text": "Only one program can listen on UDP 9000: close \"check\" and other patches that use it. Replies arrive here too.",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 3,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        160.0,
                        400.0,
                        51.0
                    ]
                }
            },
            {
                "box": {
                    "id": "p_ctl",
                    "maxclass": "panel",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "bgcolor": [
                        0.17,
                        0.18,
                        0.2,
                        1.0
                    ],
                    "rounded": 8,
                    "border": 0,
                    "background": 1,
                    "patching_rect": [
                        12.0,
                        230.0,
                        420.0,
                        760.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_ctl",
                    "maxclass": "comment",
                    "text": "2  Control: messages to the bridge on UDP 9001",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        236.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "lb",
                    "maxclass": "newobj",
                    "text": "loadbang",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        "bang"
                    ],
                    "patching_rect": [
                        20.0,
                        262.0,
                        70.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "dl",
                    "maxclass": "newobj",
                    "text": "delay 800",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        "bang"
                    ],
                    "patching_rect": [
                        90.0,
                        262.0,
                        77.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_lb",
                    "maxclass": "comment",
                    "text": "sends SET UP 0.8 s after the patch opens",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        170.0,
                        262.0,
                        250.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_setup",
                    "maxclass": "message",
                    "text": "/mesquite/channel/create full LeftHand, /mesquite/channel/create half LeftHand, /mesquite/channel/create abs LeftHand absolute, /mesquite/channel/half/gain 0.5",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        290.0,
                        400.0,
                        50.0
                    ],
                    "linecount": 3
                }
            },
            {
                "box": {
                    "id": "c_setup",
                    "maxclass": "comment",
                    "text": "SET UP (safe to click again: an existing channel answers \"exists, unchanged\")",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        344.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_zero",
                    "maxclass": "comment",
                    "text": "ZERO: click while the pod is at rest (abs sits on its faint axes). Until then full and half stay still.",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 2,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        372.0,
                        400.0,
                        36.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_zero_pod",
                    "maxclass": "message",
                    "text": "/mesquite/pod/LeftHand/zero",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        408.0,
                        220.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_zero_pod",
                    "maxclass": "comment",
                    "text": "zero the pod",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        250.0,
                        408.0,
                        170.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_zero_full",
                    "maxclass": "message",
                    "text": "/mesquite/channel/full/zero",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        436.0,
                        220.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_zero_full",
                    "maxclass": "comment",
                    "text": "re-zero only full",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        250.0,
                        436.0,
                        170.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_full_podzero",
                    "maxclass": "message",
                    "text": "/mesquite/channel/full/zero-source pod",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        464.0,
                        260.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_full_podzero",
                    "maxclass": "comment",
                    "text": "full: pod zero again",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        290.0,
                        464.0,
                        130.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_gain",
                    "maxclass": "comment",
                    "text": "half gain",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        500.0,
                        70.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_g05",
                    "maxclass": "message",
                    "text": "0.5",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        95.0,
                        500.0,
                        34.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_g1",
                    "maxclass": "message",
                    "text": "1.",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        133.0,
                        500.0,
                        30.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_g2",
                    "maxclass": "message",
                    "text": "2.",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        167.0,
                        500.0,
                        30.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "f_gain",
                    "maxclass": "flonum",
                    "numinlets": 1,
                    "numoutlets": 2,
                    "outlettype": [
                        "",
                        "bang"
                    ],
                    "patching_rect": [
                        205.0,
                        500.0,
                        60.0,
                        22.0
                    ],
                    "parameter_enable": 0,
                    "format": 6
                }
            },
            {
                "box": {
                    "id": "pp_gain",
                    "maxclass": "newobj",
                    "text": "prepend /mesquite/channel/half/gain",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        170.0,
                        528.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_lock",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/axis-lock 0 1 0",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        560.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_lock",
                    "maxclass": "comment",
                    "text": "half: only the turn about up",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        278.0,
                        560.0,
                        145.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_unlock",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/axis-lock off",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        588.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_filter",
                    "maxclass": "comment",
                    "text": "half filter (slerp, oneeuro and kalman arrive with M4)",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        622.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_f_none",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/filter none",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        646.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_f_slerp",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/filter slerp 0.5",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        674.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_f_slerp",
                    "maxclass": "comment",
                    "text": "tau 0.5 s: easy to see",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        278.0,
                        674.0,
                        145.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_f_euro",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/filter oneeuro",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        702.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_f_kalman",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/filter kalman",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        730.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_value",
                    "maxclass": "comment",
                    "text": "half value: twist about up, -90..90 degrees to 0..127",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        764.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_value",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/value twist 0 1 0 -90 90 127",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        788.0,
                        320.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_value_off",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/value off",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        816.0,
                        220.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_pod",
                    "maxclass": "comment",
                    "text": "pod of all three channels",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        20.0,
                        850.0,
                        170.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "u_pod",
                    "maxclass": "umenu",
                    "numinlets": 1,
                    "numoutlets": 3,
                    "outlettype": [
                        "int",
                        "",
                        ""
                    ],
                    "patching_rect": [
                        195.0,
                        850.0,
                        110.0,
                        22.0
                    ],
                    "parameter_enable": 0,
                    "items": [
                        "Head",
                        ",",
                        "Spine",
                        ",",
                        "HipsAlt",
                        ",",
                        "LeftArm",
                        ",",
                        "LeftForeArm",
                        ",",
                        "LeftHand",
                        ",",
                        "RightArm",
                        ",",
                        "RightForeArm",
                        ",",
                        "RightHand",
                        ",",
                        "LeftUpLeg",
                        ",",
                        "LeftLeg",
                        ",",
                        "LeftFoot",
                        ",",
                        "RightUpLeg",
                        ",",
                        "RightLeg",
                        ",",
                        "RightFoot",
                        ",",
                        "LeftShoulder",
                        ",",
                        "RightShoulder"
                    ]
                }
            },
            {
                "box": {
                    "id": "m_podset",
                    "maxclass": "message",
                    "text": "set 5",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        360.0,
                        818.0,
                        50.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "t_pod",
                    "maxclass": "newobj",
                    "text": "t a a a a",
                    "numinlets": 1,
                    "numoutlets": 4,
                    "outlettype": [
                        "",
                        "",
                        "",
                        ""
                    ],
                    "patching_rect": [
                        315.0,
                        850.0,
                        90.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pp_pod_full",
                    "maxclass": "newobj",
                    "text": "prepend /mesquite/channel/full/pod",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        880.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pp_pod_half",
                    "maxclass": "newobj",
                    "text": "prepend /mesquite/channel/half/pod",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        906.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pp_pod_abs",
                    "maxclass": "newobj",
                    "text": "prepend /mesquite/channel/abs/pod",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        932.0,
                        250.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "spf_zero",
                    "maxclass": "newobj",
                    "text": "sprintf /mesquite/pod/%s/zero",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        278.0,
                        880.0,
                        150.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_list",
                    "maxclass": "message",
                    "text": "/mesquite/channel/list",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        20.0,
                        962.0,
                        150.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_info",
                    "maxclass": "message",
                    "text": "/mesquite/channel/half/info",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        178.0,
                        962.0,
                        180.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "send",
                    "maxclass": "newobj",
                    "text": "udpsend 127.0.0.1 9001",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "outlettype": [],
                    "patching_rect": [
                        278.0,
                        932.0,
                        150.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "p_rx",
                    "maxclass": "panel",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "bgcolor": [
                        0.17,
                        0.18,
                        0.2,
                        1.0
                    ],
                    "rounded": 8,
                    "border": 0,
                    "background": 1,
                    "patching_rect": [
                        442.0,
                        72.0,
                        420.0,
                        918.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_rx",
                    "maxclass": "comment",
                    "text": "3  Receive: from the bridge on UDP 9000",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        78.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "recv",
                    "maxclass": "newobj",
                    "text": "udpreceive 9000",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        104.0,
                        110.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "route",
                    "maxclass": "newobj",
                    "text": "route /mesquite/channel/full/quat /mesquite/channel/half/quat /mesquite/channel/abs/quat /mesquite/channel/full/state /mesquite/channel/half/state /mesquite/channel/abs/state /mesquite/channel/half/value /mesquite/control/reply",
                    "numinlets": 2,
                    "numoutlets": 9,
                    "outlettype": [
                        "",
                        "",
                        "",
                        "",
                        "",
                        "",
                        "",
                        "",
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        136.0,
                        405.0,
                        64.0
                    ],
                    "linecount": 4
                }
            },
            {
                "box": {
                    "id": "h_q_full",
                    "maxclass": "comment",
                    "text": "full: x y z w",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        216.0,
                        200.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "ps_full",
                    "maxclass": "newobj",
                    "text": "prepend set",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        770.0,
                        216.0,
                        85.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "show_full",
                    "maxclass": "message",
                    "text": "-",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        242.0,
                        405.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_q_half",
                    "maxclass": "comment",
                    "text": "half: x y z w",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        276.0,
                        200.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "ps_half",
                    "maxclass": "newobj",
                    "text": "prepend set",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        770.0,
                        276.0,
                        85.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "show_half",
                    "maxclass": "message",
                    "text": "-",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        302.0,
                        405.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_q_abs",
                    "maxclass": "comment",
                    "text": "abs: x y z w",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        336.0,
                        200.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "ps_abs",
                    "maxclass": "newobj",
                    "text": "prepend set",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        770.0,
                        336.0,
                        85.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "show_abs",
                    "maxclass": "message",
                    "text": "-",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        362.0,
                        405.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_state",
                    "maxclass": "comment",
                    "text": "channel state: pod status, zero, registration, filter, age (s)",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        396.0,
                        405.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pst_full",
                    "maxclass": "newobj",
                    "text": "prepend set full:",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        420.0,
                        120.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "st_full",
                    "maxclass": "message",
                    "text": "full: -",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        580.0,
                        420.0,
                        275.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pst_half",
                    "maxclass": "newobj",
                    "text": "prepend set half:",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        450.0,
                        120.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "st_half",
                    "maxclass": "message",
                    "text": "half: -",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        580.0,
                        450.0,
                        275.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pst_abs",
                    "maxclass": "newobj",
                    "text": "prepend set abs:",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        480.0,
                        120.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "st_abs",
                    "maxclass": "message",
                    "text": "abs: -",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        580.0,
                        480.0,
                        275.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_value_rx",
                    "maxclass": "comment",
                    "text": "half value (0..127)",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        524.0,
                        200.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "f_value",
                    "maxclass": "flonum",
                    "numinlets": 1,
                    "numoutlets": 2,
                    "outlettype": [
                        "",
                        "bang"
                    ],
                    "patching_rect": [
                        650.0,
                        524.0,
                        70.0,
                        22.0
                    ],
                    "parameter_enable": 0,
                    "format": 6
                }
            },
            {
                "box": {
                    "id": "s_value",
                    "maxclass": "slider",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        552.0,
                        405.0,
                        22.0
                    ],
                    "parameter_enable": 0,
                    "size": 128.0,
                    "floatoutput": 1
                }
            },
            {
                "box": {
                    "id": "h_reply",
                    "maxclass": "comment",
                    "text": "last reply: command, ok or error, message",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        450.0,
                        590.0,
                        300.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "preply",
                    "maxclass": "newobj",
                    "text": "prepend set",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        770.0,
                        590.0,
                        85.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "reply",
                    "maxclass": "message",
                    "text": "-",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        450.0,
                        616.0,
                        405.0,
                        52.0
                    ],
                    "linecount": 3
                }
            },
            {
                "box": {
                    "id": "print",
                    "maxclass": "newobj",
                    "text": "print mesquite",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "outlettype": [],
                    "patching_rect": [
                        750.0,
                        676.0,
                        105.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "p_view",
                    "maxclass": "panel",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "bgcolor": [
                        0.17,
                        0.18,
                        0.2,
                        1.0
                    ],
                    "rounded": 8,
                    "border": 0,
                    "background": 1,
                    "patching_rect": [
                        872.0,
                        72.0,
                        420.0,
                        918.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_view",
                    "maxclass": "comment",
                    "text": "4  View: a jit.world window opens by itself",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        880.0,
                        78.0,
                        400.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "world",
                    "maxclass": "newobj",
                    "text": "jit.world mesquite @enable 1 @size 960 400 @fsaa 1 @erase_color 0.07 0.07 0.09 1.",
                    "numinlets": 1,
                    "numoutlets": 3,
                    "outlettype": [
                        "jit_matrix",
                        "bang",
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        104.0,
                        405.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "cam",
                    "maxclass": "newobj",
                    "text": "jit.gl.camera mesquite @position 0. 1.1 4. @lookat 0. -0.1 0.",
                    "numinlets": 1,
                    "numoutlets": 2,
                    "outlettype": [
                        "jit_gl_texture",
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        134.0,
                        405.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "light",
                    "maxclass": "newobj",
                    "text": "jit.gl.light mesquite @position 2. 4. 5. @lookat 0. 0. 0.",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        164.0,
                        405.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "floor",
                    "maxclass": "newobj",
                    "text": "jit.gl.gridshape mesquite @shape plane @dim 31 11 @poly_mode 1 1 @lighting_enable 0 @color 0.32 0.34 0.4 1. @scale 3.6 1. 1. @rotatexyz -90. 0. 0. @position 0. -0.7 0.",
                    "numinlets": 1,
                    "numoutlets": 2,
                    "outlettype": [
                        "jit_matrix",
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        194.0,
                        405.0,
                        36.0
                    ],
                    "linecount": 2
                }
            },
            {
                "box": {
                    "id": "h_size",
                    "maxclass": "comment",
                    "text": "marker size, all three (0.1 to 3; above 1.5 they touch)",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        880.0,
                        244.0,
                        405.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_s07",
                    "maxclass": "message",
                    "text": "0.7",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        270.0,
                        34.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_s1",
                    "maxclass": "message",
                    "text": "1.",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        918.0,
                        270.0,
                        30.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_s13",
                    "maxclass": "message",
                    "text": "1.3",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        952.0,
                        270.0,
                        34.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_s15",
                    "maxclass": "message",
                    "text": "1.5",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        990.0,
                        270.0,
                        34.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "f_size",
                    "maxclass": "flonum",
                    "numinlets": 1,
                    "numoutlets": 2,
                    "outlettype": [
                        "",
                        "bang"
                    ],
                    "patching_rect": [
                        1040.0,
                        270.0,
                        60.0,
                        22.0
                    ],
                    "parameter_enable": 0,
                    "format": 6,
                    "minimum": 0.1,
                    "maximum": 3.0
                }
            },
            {
                "box": {
                    "id": "m_scale",
                    "maxclass": "message",
                    "text": "scale $1 $1 $1",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        1040.0,
                        300.0,
                        110.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "lb2",
                    "maxclass": "newobj",
                    "text": "loadbang",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        "bang"
                    ],
                    "patching_rect": [
                        1170.0,
                        270.0,
                        70.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "m_size_init",
                    "maxclass": "message",
                    "text": "1.",
                    "numinlets": 2,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        1240.0,
                        270.0,
                        30.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "c_size",
                    "maxclass": "comment",
                    "text": "the size at opening",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 12.0,
                    "patching_rect": [
                        1170.0,
                        300.0,
                        115.0,
                        21.0
                    ]
                }
            },
            {
                "box": {
                    "id": "h_markers",
                    "maxclass": "comment",
                    "text": "left: full   middle: half   right: abs (lock the patch, then double-click a marker box to see inside)",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 2,
                    "fontsize": 12.0,
                    "patching_rect": [
                        880.0,
                        392.0,
                        405.0,
                        36.0
                    ]
                }
            },
            {
                "box": {
                    "id": "pq_full",
                    "maxclass": "newobj",
                    "text": "prepend quat",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        432.0,
                        95.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "mk_full",
                    "maxclass": "newobj",
                    "text": "p marker-full",
                    "numinlets": 2,
                    "numoutlets": 0,
                    "outlettype": [],
                    "patching_rect": [
                        990.0,
                        432.0,
                        120.0,
                        22.0
                    ],
                    "patcher": {
                        "fileversion": 1,
                        "appversion": {
                            "major": 9,
                            "minor": 0,
                            "revision": 0,
                            "architecture": "x64",
                            "modernui": 1
                        },
                        "classnamespace": "box",
                        "bglocked": 0,
                        "openinpresentation": 0,
                        "default_fontsize": 12.0,
                        "default_fontface": 0,
                        "default_fontname": "Arial",
                        "gridonopen": 1,
                        "gridsize": [
                            15.0,
                            15.0
                        ],
                        "gridsnaponopen": 1,
                        "objectsnaponopen": 1,
                        "statusbarvisible": 2,
                        "toolbarvisible": 1,
                        "lefttoolbarpinned": 0,
                        "toptoolbarpinned": 0,
                        "righttoolbarpinned": 0,
                        "bottomtoolbarpinned": 0,
                        "toolbars_unpinned_last_save": 0,
                        "tallnewobj": 0,
                        "boxanimatetime": 200,
                        "enablehscroll": 1,
                        "enablevscroll": 1,
                        "devicewidth": 0.0,
                        "digest": "",
                        "tags": "",
                        "style": "",
                        "subpatcher_template": "",
                        "assistshowspatchername": 0,
                        "rect": [
                            80.0,
                            120.0,
                            700.0,
                            450.0
                        ],
                        "description": "orientation marker for channel full",
                        "boxes": [
                            {
                                "box": {
                                    "id": "in",
                                    "comment": "quat x y z w",
                                    "index": 1,
                                    "maxclass": "inlet",
                                    "numinlets": 0,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        20.0,
                                        30.0,
                                        30.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "in_size",
                                    "comment": "scale s s s (the marker size)",
                                    "index": 2,
                                    "maxclass": "inlet",
                                    "numinlets": 0,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        20.0,
                                        30.0,
                                        30.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c",
                                    "maxclass": "comment",
                                    "text": "full: turns with the channel",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        60.0,
                                        24.0,
                                        280.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c_size",
                                    "maxclass": "comment",
                                    "text": "the size of this marker",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        400.0,
                                        24.0,
                                        200.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "node",
                                    "maxclass": "newobj",
                                    "text": "jit.anim.node @position -2.4 0. 0.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        70.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "node_rest",
                                    "maxclass": "newobj",
                                    "text": "jit.anim.node @position -2.4 0. 0.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        70.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c_parts",
                                    "maxclass": "comment",
                                    "text": "a flat body; red +X, green +Y, blue +Z",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        20.0,
                                        102.0,
                                        320.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "g_body",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cube @scale 0.45 0.07 0.25 @color 0.45 0.75 1. 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        126.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_x",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0.6 0. 0. @rotatexyz 0. 90. 0. @color 1. 0.25 0.25 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        200.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_y",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0. 0.3 0. @rotatexyz -90. 0. 0. @color 0.3 1. 0.35 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        274.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_z",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0. 0. 0.42 @color 0.35 0.55 1. 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        348.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "c_rest",
                                    "maxclass": "comment",
                                    "text": "faint fixed axes: where the cones point at rest",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        360.0,
                                        102.0,
                                        300.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "lb",
                                    "maxclass": "newobj",
                                    "text": "loadbang",
                                    "numinlets": 1,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        "bang"
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        126.0,
                                        70.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "m_axes",
                                    "maxclass": "message",
                                    "text": "reset, glcolor 0.55 0.2 0.2 1., linesegment 0 0 0 0.75 0 0, glcolor 0.2 0.55 0.2 1., linesegment 0 0 0 0 0.75 0, glcolor 0.2 0.3 0.6 1., linesegment 0 0 0 0 0 0.75",
                                    "numinlets": 2,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        156.0,
                                        300.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "sketch",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.sketch mesquite @lighting_enable 0",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        234.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            }
                        ],
                        "lines": [
                            {
                                "patchline": {
                                    "source": [
                                        "in",
                                        0
                                    ],
                                    "destination": [
                                        "node",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "in_size",
                                        0
                                    ],
                                    "destination": [
                                        "node",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "in_size",
                                        0
                                    ],
                                    "destination": [
                                        "node_rest",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_body",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_x",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_y",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_z",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "lb",
                                        0
                                    ],
                                    "destination": [
                                        "m_axes",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "m_axes",
                                        0
                                    ],
                                    "destination": [
                                        "sketch",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node_rest",
                                        0
                                    ],
                                    "destination": [
                                        "sketch",
                                        0
                                    ]
                                }
                            }
                        ]
                    },
                    "saved_object_attributes": {
                        "description": "",
                        "digest": "",
                        "globalpatchername": "",
                        "tags": ""
                    }
                }
            },
            {
                "box": {
                    "id": "pq_half",
                    "maxclass": "newobj",
                    "text": "prepend quat",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        466.0,
                        95.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "mk_half",
                    "maxclass": "newobj",
                    "text": "p marker-half",
                    "numinlets": 2,
                    "numoutlets": 0,
                    "outlettype": [],
                    "patching_rect": [
                        990.0,
                        466.0,
                        120.0,
                        22.0
                    ],
                    "patcher": {
                        "fileversion": 1,
                        "appversion": {
                            "major": 9,
                            "minor": 0,
                            "revision": 0,
                            "architecture": "x64",
                            "modernui": 1
                        },
                        "classnamespace": "box",
                        "bglocked": 0,
                        "openinpresentation": 0,
                        "default_fontsize": 12.0,
                        "default_fontface": 0,
                        "default_fontname": "Arial",
                        "gridonopen": 1,
                        "gridsize": [
                            15.0,
                            15.0
                        ],
                        "gridsnaponopen": 1,
                        "objectsnaponopen": 1,
                        "statusbarvisible": 2,
                        "toolbarvisible": 1,
                        "lefttoolbarpinned": 0,
                        "toptoolbarpinned": 0,
                        "righttoolbarpinned": 0,
                        "bottomtoolbarpinned": 0,
                        "toolbars_unpinned_last_save": 0,
                        "tallnewobj": 0,
                        "boxanimatetime": 200,
                        "enablehscroll": 1,
                        "enablevscroll": 1,
                        "devicewidth": 0.0,
                        "digest": "",
                        "tags": "",
                        "style": "",
                        "subpatcher_template": "",
                        "assistshowspatchername": 0,
                        "rect": [
                            80.0,
                            120.0,
                            700.0,
                            450.0
                        ],
                        "description": "orientation marker for channel half",
                        "boxes": [
                            {
                                "box": {
                                    "id": "in",
                                    "comment": "quat x y z w",
                                    "index": 1,
                                    "maxclass": "inlet",
                                    "numinlets": 0,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        20.0,
                                        30.0,
                                        30.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "in_size",
                                    "comment": "scale s s s (the marker size)",
                                    "index": 2,
                                    "maxclass": "inlet",
                                    "numinlets": 0,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        20.0,
                                        30.0,
                                        30.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c",
                                    "maxclass": "comment",
                                    "text": "half: turns with the channel",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        60.0,
                                        24.0,
                                        280.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c_size",
                                    "maxclass": "comment",
                                    "text": "the size of this marker",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        400.0,
                                        24.0,
                                        200.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "node",
                                    "maxclass": "newobj",
                                    "text": "jit.anim.node @position 0 0. 0.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        70.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "node_rest",
                                    "maxclass": "newobj",
                                    "text": "jit.anim.node @position 0 0. 0.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        70.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c_parts",
                                    "maxclass": "comment",
                                    "text": "a flat body; red +X, green +Y, blue +Z",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        20.0,
                                        102.0,
                                        320.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "g_body",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cube @scale 0.45 0.07 0.25 @color 1. 0.62 0.25 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        126.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_x",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0.6 0. 0. @rotatexyz 0. 90. 0. @color 1. 0.25 0.25 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        200.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_y",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0. 0.3 0. @rotatexyz -90. 0. 0. @color 0.3 1. 0.35 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        274.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_z",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0. 0. 0.42 @color 0.35 0.55 1. 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        348.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "c_rest",
                                    "maxclass": "comment",
                                    "text": "faint fixed axes: where the cones point at rest",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        360.0,
                                        102.0,
                                        300.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "lb",
                                    "maxclass": "newobj",
                                    "text": "loadbang",
                                    "numinlets": 1,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        "bang"
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        126.0,
                                        70.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "m_axes",
                                    "maxclass": "message",
                                    "text": "reset, glcolor 0.55 0.2 0.2 1., linesegment 0 0 0 0.75 0 0, glcolor 0.2 0.55 0.2 1., linesegment 0 0 0 0 0.75 0, glcolor 0.2 0.3 0.6 1., linesegment 0 0 0 0 0 0.75",
                                    "numinlets": 2,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        156.0,
                                        300.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "sketch",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.sketch mesquite @lighting_enable 0",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        234.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            }
                        ],
                        "lines": [
                            {
                                "patchline": {
                                    "source": [
                                        "in",
                                        0
                                    ],
                                    "destination": [
                                        "node",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "in_size",
                                        0
                                    ],
                                    "destination": [
                                        "node",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "in_size",
                                        0
                                    ],
                                    "destination": [
                                        "node_rest",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_body",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_x",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_y",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_z",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "lb",
                                        0
                                    ],
                                    "destination": [
                                        "m_axes",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "m_axes",
                                        0
                                    ],
                                    "destination": [
                                        "sketch",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node_rest",
                                        0
                                    ],
                                    "destination": [
                                        "sketch",
                                        0
                                    ]
                                }
                            }
                        ]
                    },
                    "saved_object_attributes": {
                        "description": "",
                        "digest": "",
                        "globalpatchername": "",
                        "tags": ""
                    }
                }
            },
            {
                "box": {
                    "id": "pq_abs",
                    "maxclass": "newobj",
                    "text": "prepend quat",
                    "numinlets": 1,
                    "numoutlets": 1,
                    "outlettype": [
                        ""
                    ],
                    "patching_rect": [
                        880.0,
                        500.0,
                        95.0,
                        22.0
                    ]
                }
            },
            {
                "box": {
                    "id": "mk_abs",
                    "maxclass": "newobj",
                    "text": "p marker-abs",
                    "numinlets": 2,
                    "numoutlets": 0,
                    "outlettype": [],
                    "patching_rect": [
                        990.0,
                        500.0,
                        120.0,
                        22.0
                    ],
                    "patcher": {
                        "fileversion": 1,
                        "appversion": {
                            "major": 9,
                            "minor": 0,
                            "revision": 0,
                            "architecture": "x64",
                            "modernui": 1
                        },
                        "classnamespace": "box",
                        "bglocked": 0,
                        "openinpresentation": 0,
                        "default_fontsize": 12.0,
                        "default_fontface": 0,
                        "default_fontname": "Arial",
                        "gridonopen": 1,
                        "gridsize": [
                            15.0,
                            15.0
                        ],
                        "gridsnaponopen": 1,
                        "objectsnaponopen": 1,
                        "statusbarvisible": 2,
                        "toolbarvisible": 1,
                        "lefttoolbarpinned": 0,
                        "toptoolbarpinned": 0,
                        "righttoolbarpinned": 0,
                        "bottomtoolbarpinned": 0,
                        "toolbars_unpinned_last_save": 0,
                        "tallnewobj": 0,
                        "boxanimatetime": 200,
                        "enablehscroll": 1,
                        "enablevscroll": 1,
                        "devicewidth": 0.0,
                        "digest": "",
                        "tags": "",
                        "style": "",
                        "subpatcher_template": "",
                        "assistshowspatchername": 0,
                        "rect": [
                            80.0,
                            120.0,
                            700.0,
                            450.0
                        ],
                        "description": "orientation marker for channel abs",
                        "boxes": [
                            {
                                "box": {
                                    "id": "in",
                                    "comment": "quat x y z w",
                                    "index": 1,
                                    "maxclass": "inlet",
                                    "numinlets": 0,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        20.0,
                                        30.0,
                                        30.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "in_size",
                                    "comment": "scale s s s (the marker size)",
                                    "index": 2,
                                    "maxclass": "inlet",
                                    "numinlets": 0,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        20.0,
                                        30.0,
                                        30.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c",
                                    "maxclass": "comment",
                                    "text": "abs: turns with the channel",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        60.0,
                                        24.0,
                                        280.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c_size",
                                    "maxclass": "comment",
                                    "text": "the size of this marker",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        400.0,
                                        24.0,
                                        200.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "node",
                                    "maxclass": "newobj",
                                    "text": "jit.anim.node @position 2.4 0. 0.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        70.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "node_rest",
                                    "maxclass": "newobj",
                                    "text": "jit.anim.node @position 2.4 0. 0.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        70.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "c_parts",
                                    "maxclass": "comment",
                                    "text": "a flat body; red +X, green +Y, blue +Z",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        20.0,
                                        102.0,
                                        320.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "g_body",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cube @scale 0.45 0.07 0.25 @color 0.7 0.7 0.72 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        126.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_x",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0.6 0. 0. @rotatexyz 0. 90. 0. @color 1. 0.25 0.25 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        200.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_y",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0. 0.3 0. @rotatexyz -90. 0. 0. @color 0.3 1. 0.35 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        274.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "g_z",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.gridshape mesquite @lighting_enable 1 @smooth_shading 1 @shape cone @scale 0.07 0.07 0.16 @position 0. 0. 0.42 @color 0.35 0.55 1. 1.",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "jit_matrix",
                                        ""
                                    ],
                                    "patching_rect": [
                                        20.0,
                                        348.0,
                                        320.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "c_rest",
                                    "maxclass": "comment",
                                    "text": "faint fixed axes: where the cones point at rest",
                                    "numinlets": 1,
                                    "numoutlets": 0,
                                    "linecount": 1,
                                    "fontsize": 12.0,
                                    "patching_rect": [
                                        360.0,
                                        102.0,
                                        300.0,
                                        21.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "lb",
                                    "maxclass": "newobj",
                                    "text": "loadbang",
                                    "numinlets": 1,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        "bang"
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        126.0,
                                        70.0,
                                        22.0
                                    ]
                                }
                            },
                            {
                                "box": {
                                    "id": "m_axes",
                                    "maxclass": "message",
                                    "text": "reset, glcolor 0.55 0.2 0.2 1., linesegment 0 0 0 0.75 0 0, glcolor 0.2 0.55 0.2 1., linesegment 0 0 0 0 0.75 0, glcolor 0.2 0.3 0.6 1., linesegment 0 0 0 0 0 0.75",
                                    "numinlets": 2,
                                    "numoutlets": 1,
                                    "outlettype": [
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        156.0,
                                        300.0,
                                        64.0
                                    ],
                                    "linecount": 4
                                }
                            },
                            {
                                "box": {
                                    "id": "sketch",
                                    "maxclass": "newobj",
                                    "text": "jit.gl.sketch mesquite @lighting_enable 0",
                                    "numinlets": 1,
                                    "numoutlets": 2,
                                    "outlettype": [
                                        "",
                                        ""
                                    ],
                                    "patching_rect": [
                                        360.0,
                                        234.0,
                                        220.0,
                                        22.0
                                    ]
                                }
                            }
                        ],
                        "lines": [
                            {
                                "patchline": {
                                    "source": [
                                        "in",
                                        0
                                    ],
                                    "destination": [
                                        "node",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "in_size",
                                        0
                                    ],
                                    "destination": [
                                        "node",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "in_size",
                                        0
                                    ],
                                    "destination": [
                                        "node_rest",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_body",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_x",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_y",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node",
                                        0
                                    ],
                                    "destination": [
                                        "g_z",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "lb",
                                        0
                                    ],
                                    "destination": [
                                        "m_axes",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "m_axes",
                                        0
                                    ],
                                    "destination": [
                                        "sketch",
                                        0
                                    ]
                                }
                            },
                            {
                                "patchline": {
                                    "source": [
                                        "node_rest",
                                        0
                                    ],
                                    "destination": [
                                        "sketch",
                                        0
                                    ]
                                }
                            }
                        ]
                    },
                    "saved_object_attributes": {
                        "description": "",
                        "digest": "",
                        "globalpatchername": "",
                        "tags": ""
                    }
                }
            },
            {
                "box": {
                    "id": "exp_h",
                    "maxclass": "comment",
                    "text": "What you should see",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 1,
                    "fontsize": 14.0,
                    "patching_rect": [
                        880.0,
                        550.0,
                        400.0,
                        23.5
                    ]
                }
            },
            {
                "box": {
                    "id": "exp",
                    "maxclass": "comment",
                    "text": "At rest each marker points red right (+X), green up (+Y), blue toward you (+Z), on its faint axes. The demo pod turns +90 degrees about X, then Y (up), then Z, with rest in between, 3 s each. After ZERO, full turns 90 degrees and half 45. With axis-lock 0 1 0 half only follows the turn about up. Click \"re-zero only full\" while turned: full snaps to rest, half keeps its pose. abs always shows the pod as it is. With \"filter slerp 0.5\" half eases into each turn. The half value slider follows the twist about up. The marker size box makes all three markers bigger or smaller.",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 12,
                    "fontsize": 12.0,
                    "patching_rect": [
                        880.0,
                        576.0,
                        405.0,
                        186.0
                    ]
                }
            },
            {
                "box": {
                    "id": "trouble",
                    "maxclass": "comment",
                    "text": "Nothing moves? Is the bridge running, is UDP 9000 free, and did you click ZERO? Red boxes mean an object is missing: this patch uses only objects that come with Max 9.",
                    "numinlets": 1,
                    "numoutlets": 0,
                    "linecount": 4,
                    "fontsize": 12.0,
                    "patching_rect": [
                        880.0,
                        776.0,
                        405.0,
                        66.0
                    ]
                }
            }
        ],
        "lines": [
            {
                "patchline": {
                    "source": [
                        "m_setup",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_zero_pod",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_zero_full",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_full_podzero",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pp_gain",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_lock",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_unlock",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_f_none",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_f_slerp",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_f_euro",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_f_kalman",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_value",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_value_off",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pp_pod_full",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pp_pod_half",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pp_pod_abs",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_list",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_info",
                        0
                    ],
                    "destination": [
                        "send",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "lb",
                        0
                    ],
                    "destination": [
                        "dl",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "lb",
                        0
                    ],
                    "destination": [
                        "m_podset",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_podset",
                        0
                    ],
                    "destination": [
                        "u_pod",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "dl",
                        0
                    ],
                    "destination": [
                        "m_setup",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_g05",
                        0
                    ],
                    "destination": [
                        "f_gain",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_g1",
                        0
                    ],
                    "destination": [
                        "f_gain",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_g2",
                        0
                    ],
                    "destination": [
                        "f_gain",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "f_gain",
                        0
                    ],
                    "destination": [
                        "pp_gain",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "u_pod",
                        1
                    ],
                    "destination": [
                        "t_pod",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "t_pod",
                        0
                    ],
                    "destination": [
                        "spf_zero",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "t_pod",
                        1
                    ],
                    "destination": [
                        "pp_pod_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "t_pod",
                        2
                    ],
                    "destination": [
                        "pp_pod_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "t_pod",
                        3
                    ],
                    "destination": [
                        "pp_pod_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "spf_zero",
                        0
                    ],
                    "destination": [
                        "m_zero_pod",
                        1
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "recv",
                        0
                    ],
                    "destination": [
                        "route",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        0
                    ],
                    "destination": [
                        "ps_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "ps_full",
                        0
                    ],
                    "destination": [
                        "show_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        1
                    ],
                    "destination": [
                        "ps_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "ps_half",
                        0
                    ],
                    "destination": [
                        "show_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        2
                    ],
                    "destination": [
                        "ps_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "ps_abs",
                        0
                    ],
                    "destination": [
                        "show_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        3
                    ],
                    "destination": [
                        "pst_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pst_full",
                        0
                    ],
                    "destination": [
                        "st_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        4
                    ],
                    "destination": [
                        "pst_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pst_half",
                        0
                    ],
                    "destination": [
                        "st_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        5
                    ],
                    "destination": [
                        "pst_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pst_abs",
                        0
                    ],
                    "destination": [
                        "st_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        6
                    ],
                    "destination": [
                        "f_value",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        6
                    ],
                    "destination": [
                        "s_value",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        7
                    ],
                    "destination": [
                        "preply",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        7
                    ],
                    "destination": [
                        "print",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "preply",
                        0
                    ],
                    "destination": [
                        "reply",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_s07",
                        0
                    ],
                    "destination": [
                        "f_size",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_s1",
                        0
                    ],
                    "destination": [
                        "f_size",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_s13",
                        0
                    ],
                    "destination": [
                        "f_size",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_s15",
                        0
                    ],
                    "destination": [
                        "f_size",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_size_init",
                        0
                    ],
                    "destination": [
                        "f_size",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "lb2",
                        0
                    ],
                    "destination": [
                        "m_size_init",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "f_size",
                        0
                    ],
                    "destination": [
                        "m_scale",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        0
                    ],
                    "destination": [
                        "pq_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pq_full",
                        0
                    ],
                    "destination": [
                        "mk_full",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_scale",
                        0
                    ],
                    "destination": [
                        "mk_full",
                        1
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        1
                    ],
                    "destination": [
                        "pq_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pq_half",
                        0
                    ],
                    "destination": [
                        "mk_half",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_scale",
                        0
                    ],
                    "destination": [
                        "mk_half",
                        1
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "route",
                        2
                    ],
                    "destination": [
                        "pq_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "pq_abs",
                        0
                    ],
                    "destination": [
                        "mk_abs",
                        0
                    ]
                }
            },
            {
                "patchline": {
                    "source": [
                        "m_scale",
                        0
                    ],
                    "destination": [
                        "mk_abs",
                        1
                    ]
                }
            }
        ]
    }
}

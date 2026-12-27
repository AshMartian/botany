"""Bake the settlement wardrobe. Offline after the two CC0 sources are installed."""

import hashlib, io, json, os, struct, zipfile
from collections import defaultdict
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation as R

ROOT = Path(os.environ.get("CREW_SOURCES", Path.home() / "Humanoit/Sources"))
DATA = ROOT / "mpfb2/src/mpfb/data"
OUTPUT = (
    Path(__file__).resolve().parents[2]
    / "public/resources/graphics/characters/settlers"
)
OUTPUT.mkdir(exist_ok=True)
with (ROOT / "system.zip").open("rb") as f:
    if (
        hashlib.file_digest(f, "sha256").hexdigest()
        != "b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107"
    ):
        raise ValueError(
            "Unexpected MakeHuman archive. Check source and license before updating the pin."
        )
PACK = zipfile.ZipFile(ROOT / "system.zip")


def obj(text):
    vertices = []
    uv = []
    faces = defaultdict(list)
    groups = defaultdict(set)
    group = "mesh"
    for line in text.splitlines():
        a = line.split()
        if not a:
            continue
        if a[0] == "v":
            vertices.append(list(map(float, a[1:4])))
        if a[0] == "vt":
            uv.append([float(a[1]), 1 - float(a[2])])
        if a[0] == "g":
            group = a[1]
        if a[0] == "f":
            face = [tuple(int(n) - 1 for n in t.split("/")[:2]) for t in a[1:]]
            faces[group].append(face)
            groups[group].update(pair[0] for pair in face)
    return np.array(vertices), np.array(uv), faces, groups


BASE, UV, FACES, GROUPS = obj((DATA / "3dobjs/base.obj").read_text())
rig = DATA / "rigs/standard"
bones = json.loads((rig / "rig.mixamo.json").read_text())["bones"]
names = [name.split(":")[1] for name in bones]
parents = [
    names.index(b["parent"].split(":")[1]) if b["parent"] else -1
    for b in bones.values()
]
weights = np.zeros((len(BASE), len(bones)))
for bone, rows in json.loads((rig / "weights.mixamo.json").read_text())[
    "weights"
].items():
    for index, w in rows:
        weights[index, names.index(bone.split(":")[1])] = w
joints = np.argsort(-weights, axis=1)[:, :4]
weights = np.take_along_axis(weights, joints, axis=1)
weights /= np.maximum(weights.sum(1, keepdims=True), 1e-6)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-10)


def vec(x, y, z):
    return np.array([x, y, z], float)


# Blend adult macro targets, then give each face its own authored proportions.
profiles = [
    (
        "iman",
        "female",
        [0.75, 0.18, 0.07],
        1.72,
        "green",
        [-0.32, 0.28, 0.1, 0.19, 0.22, -0.22],
    ),
    (
        "teo",
        "male",
        [0.06, 0.14, 0.8],
        1.84,
        "brownlight",
        [0.32, -0.24, 0.46, -0.2, -0.25, 0.25],
    ),
    (
        "mei",
        "female",
        [0.08, 0.84, 0.08],
        1.64,
        "brown",
        [0.2, 0.16, -0.5, 0.05, 0.3, 0.17],
    ),
    (
        "elias",
        "male",
        [0.84, 0.04, 0.12],
        1.79,
        "brown",
        [-0.06, 0.43, 0.22, 0.29, -0.3, 0.0],
    ),
    (
        "juno",
        "female",
        [0.08, 0.09, 0.83],
        1.77,
        "grey",
        [-0.17, -0.32, -0.1, -0.2, 0.2, -0.18],
    ),
    (
        "ari",
        "male",
        [0.14, 0.74, 0.12],
        1.7,
        "deepblue",
        [0.38, 0.22, 0.55, 0.01, 0.18, 0.3],
    ),
]


def anatomy(sex, blend, height, shape):
    v = BASE.copy()

    def add(path, factor):
        a = np.loadtxt(DATA / ("targets/" + path + ".target.gz"))
        v[a[:, 0].astype(int)] += a[:, 1:] * factor

    for group, ratio in zip(["african", "asian", "caucasian"], blend):
        add(f"macrodetails/{group}-{sex}-young", ratio)
    for path, x in zip(
        [
            "head/head-scale-horiz",
            "nose/nose-width2",
            "chin/chin-width",
            "mouth/mouth-scale-horiz",
            "l-eye-scale",
            "chin/chin-height",
        ],
        shape,
    ):
        k = path + ("-incr" if x > 0 else "-decr")
        if path == "l-eye-scale":
            for side in "lr":
                add("eyes/" + side + k[1:], abs(x))
        else:
            add(k, abs(x))
    v[:, 1] -= v[list(GROUPS["body"]), 1].min()
    scale = height / v[list(GROUPS["body"]), 1].max()
    v *= scale

    def mean(h):
        indices = (
            list(GROUPS[h["cube_name"]]) if "cube_name" in h else h["vertex_indices"]
        )
        return v[indices].mean(0)

    return v, np.array([mean(b["head"]) for b in bones.values()]), scale


def fit(v, kind, key):
    path = f"{kind}/{key}/"
    lines = PACK.read(path + key + ".mhclo").decode().splitlines()
    sizing = np.ones(3)
    rows = []
    started = False
    for line in lines:
        t = line.split()
        if not t:
            continue
        if t[0] in ["x_scale", "y_scale", "z_scale"]:
            k = "xyz".index(t[0][0])
            sizing[k] = abs(v[int(t[1]), k] - v[int(t[2]), k]) / float(t[3])
        if t[0] == "obj_file":
            source = t[1]
        if t[0] == "verts":
            started = True
            continue
        if started and t[0].isdigit():
            if len(t) == 1:
                rows.append([int(t[0]), 0, 0, 1, 0, 0, 0, 0, 0])
            elif len(t) >= 9:
                rows.append(list(map(float, t[:9])))
    _, uv, faces, _ = obj(PACK.read(path + source).decode())
    a = np.array(rows)
    coords = (v[a[:, :3].astype(int)] * a[:, 3:6, None]).sum(1) + a[:, 6:] * sizing
    return coords, uv, sum(faces.values(), [])


class GLB:
    def __init__(self, centers):
        self.data = bytearray()
        self.parts = defaultdict(list)
        self.mats = {}
        self.doc = {
            "asset": {
                "version": "2.0",
                "generator": "Terraform Together • Aster work suits",
                "copyright": "Original equipment and motion. MakeHuman community CC0 anatomy and grooming assets.",
            },
            "scene": 0,
            "scenes": [{"nodes": [names.index("Hips"), len(names)]}],
            "nodes": [],
            "meshes": [{"name": "Settler", "primitives": []}],
            "materials": [],
            "images": [],
            "textures": [],
            "accessors": [],
            "bufferViews": [],
            "animations": [],
        }
        self.centers = centers
        for j, p in enumerate(parents):
            node = {
                "name": names[j],
                "translation": (centers[j] - (centers[p] if p >= 0 else 0)).tolist(),
            }
            children = [i for i, a in enumerate(parents) if a == j]
            if children:
                node["children"] = children
            self.doc["nodes"].append(node)
        self.doc["nodes"].append({"name": "Field suit", "skin": 0, "mesh": 0})
        inverse = np.tile(np.eye(4), (len(names), 1, 1))
        inverse[:, 3, :3] = -centers
        self.doc["skins"] = [
            {
                "joints": list(range(len(names))),
                "inverseBindMatrices": self.acc(inverse, "MAT4"),
            }
        ]

    def append(self, key, item):
        self.doc[key].append(item)
        return len(self.doc[key]) - 1

    def blob(self, data):
        n = self.append(
            "bufferViews",
            {"buffer": 0, "byteOffset": len(self.data), "byteLength": len(data)},
        )
        self.data += data + b"\0" * (-len(data) % 4)
        return n

    def acc(self, array, kind, ctype=5126, bounds=False):
        values = np.asarray(array, dtype={5126: "<f4", 5123: "<u2", 5121: "u1"}[ctype])
        acc = {
            "bufferView": self.blob(values.tobytes()),
            "componentType": ctype,
            "type": kind,
            "count": len(values),
        }
        if bounds:
            acc.update(
                min=values.reshape(len(values), -1).min(0).tolist(),
                max=values.reshape(len(values), -1).max(0).tolist(),
            )
        return self.append("accessors", acc)

    def texture(self, name, img, alpha=False):
        stream = io.BytesIO()
        if alpha:
            img.save(stream, format="PNG", optimize=True, icc_profile=None)
        else:
            img.convert("RGB").save(stream, format="JPEG", quality=92)
        i = self.append(
            "images",
            {
                "name": name,
                "mimeType": "image/png" if alpha else "image/jpeg",
                "bufferView": self.blob(stream.getvalue()),
            },
        )
        return self.append("textures", {"name": name, "source": i})

    def material(self, name, color="#ffffff", texture=None, mask=False, metal=0.06):
        rgb = [(int(color[i : i + 2], 16) / 255) ** 2.2 for i in (1, 3, 5)]
        pbr = {
            "baseColorFactor": rgb + [1],
            "roughnessFactor": 0.73 - metal * 0.55,
            "metallicFactor": metal,
        }
        if texture is not None:
            pbr["baseColorTexture"] = {"index": texture}
        mat = {"name": name, "pbrMetallicRoughness": pbr, "doubleSided": True}
        if mask:
            mat.update(alphaMode="MASK", alphaCutoff=0.32)
        if name == "signal":
            mat["emissiveFactor"] = rgb
        self.mats[name] = self.append("materials", mat)

    def add(self, material, pos, tri, uv, binding, part="", normals=None):
        if isinstance(binding, str):
            ji = np.zeros((len(pos), 4), int)
            ji[:, 0] = names.index(binding)
            w = np.zeros_like(ji, float)
            w[:, 0] = 1
        else:
            ji, w = binding
            ji = np.where(w == 0, 0, ji)
        if normals is None:
            normals = smooth(pos, tri)
        self.parts[material, part].append((pos, normals, uv, ji, w, tri))

    def surface(self, material, coords, uv, faces, bone=None, part=""):
        # Average the surface normal across the two sides of every UV seam.
        pairs = []
        index = {}
        tri = []
        for face in faces:
            ids = []
            for pair in face:
                if pair not in index:
                    index[pair] = len(pairs)
                    pairs.append(pair)
                ids.append(index[pair])
            for j in range(2, len(ids)):
                tri.append([ids[0], ids[j - 1], ids[j]])
        vi, ti = np.array(pairs).T
        tri = np.array(tri)
        normals = smooth(coords, vi[tri])[vi]
        self.add(
            material,
            coords[vi],
            tri,
            uv[ti],
            bone or (joints[vi], weights[vi]),
            part,
            normals,
        )

    def save(self, path):
        for (material, part), rows in self.parts.items():
            groups = list(zip(*rows))
            offsets = np.cumsum([0] + [len(a) for a in groups[0]])
            indices = np.concatenate(
                [t + off for t, off in zip(groups[-1], offsets)]
            ).flatten()
            assert indices.max() < 65536
            attributes = {
                key: self.acc(np.concatenate(cols), kind, ctype, key == "POSITION")
                for cols, (key, kind, ctype) in zip(
                    groups,
                    [
                        ("POSITION", "VEC3", 5126),
                        ("NORMAL", "VEC3", 5126),
                        ("TEXCOORD_0", "VEC2", 5126),
                        ("JOINTS_0", "VEC4", 5121),
                        ("WEIGHTS_0", "VEC4", 5126),
                    ],
                )
            }
            self.doc["meshes"][0]["primitives"].append(
                {
                    "material": self.mats[material],
                    "attributes": attributes,
                    "indices": self.acc(indices, "SCALAR", 5123),
                    "extras": {"part": part},
                }
            )
        self.doc["buffers"] = [{"byteLength": len(self.data)}]
        raw = json.dumps(self.doc, separators=(",", ":"), allow_nan=False).encode()
        raw += b" " * (-len(raw) % 4)
        path.write_bytes(
            struct.pack(
                "<4sIII4s",
                b"glTF",
                2,
                len(raw) + len(self.data) + 28,
                len(raw),
                b"JSON",
            )
            + raw
            + struct.pack("<I4s", len(self.data), b"BIN\0")
            + self.data
        )


def smooth(pos, tri):
    a, b, c = pos[tri].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    result = np.zeros_like(pos, dtype=float)
    for j in range(3):
        np.add.at(result, tri[:, j], n)
    return unit(result)


def arc(source, target):
    source = unit(source)
    target = unit(target)
    return R.from_quat(unit(np.r_[np.cross(source, target), 1 + source @ target]))


def motion(model, clip, speed, duration):
    c = dict(zip(names, model.centers))
    times = np.linspace(0, duration, 25)
    tracks = defaultdict(list)
    for t in times:
        a = t / duration * 2 * np.pi
        swing = np.cos(a)
        lift = np.sin(a)
        bounce = abs(lift)
        world = {
            "Hips": R.from_euler("y", 0.075 * speed * swing),
            "Spine2": R.from_euler(
                "yx", [-0.11 * speed * swing, 0.08 * speed + 0.014 * lift]
            ),
            "Head": R.from_euler("yx", [0.042 * swing, -0.024 * lift]),
        }
        for side, sign in [("Left", 1), ("Right", -1)]:

            def limb(j, k, aim):
                return arc(c[side + k] - c[side + j], np.array(aim, float))

            stride = sign * swing * speed
            bend = max(0, -sign * lift) * speed
            world[side + "UpLeg"] = R.from_euler(
                "x", -0.49 * stride - 0.24 * bend - 0.045
            ) * limb("UpLeg", "Leg", [0.035 * sign, -1, 0.04])
            world[side + "Leg"] = R.from_euler(
                "x", -0.42 * stride + 0.65 * bend + 0.045
            ) * limb("Leg", "Foot", [0.035 * sign, -1, -0.04])
            world[side + "Foot"] = R.from_euler(
                "yx", [sign * 0.08, bend * 0.45 - stride * 0.16]
            )
            world[side + "Arm"] = R.from_euler("x", stride * 0.45 + 0.05) * limb(
                "Arm", "ForeArm", [0.19 * sign, -1, -0.13]
            )
            lower = R.from_euler("x", stride * 0.48 - 0.29 * speed) * limb(
                "ForeArm", "Hand", [0.07 * sign, -1, 0.32]
            )
            world[side + "ForeArm"] = lower
            world[side + "Hand"] = lower
        for j, name in enumerate(names):
            if name not in world and name not in ("Spine", "Spine1", "Neck"):
                continue
            parent = (
                world.get(names[parents[j]], R.identity())
                if parents[j] >= 0
                else R.identity()
            )
            q = (parent.inv() * world.get(name, R.identity())).as_quat()
            track = tracks[j, "rotation"]
            if track and q @ track[-1] < 0:
                q = -q
            track.append(q)
        tracks[names.index("Hips"), "translation"].append(
            c["Hips"]
            + vec(
                0.032 * speed * lift,
                -0.004 + 0.004 * lift + (0.064 * bounce - 0.08) * speed,
                0,
            )
        )
    anim = {"name": clip, "channels": [], "samplers": []}
    inp = model.acc(times, "SCALAR", bounds=True)
    for (j, kind), values in tracks.items():
        if clip == "Idle":
            model.doc["nodes"][j][kind] = values[0].tolist()
        anim["channels"].append(
            {"sampler": len(anim["samplers"]), "target": {"node": j, "path": kind}}
        )
        anim["samplers"].append(
            {
                "input": inp,
                "output": model.acc(values, "VEC4" if kind == "rotation" else "VEC3"),
            }
        )
    model.append("animations", anim)


def bitmap(path, size, mask=False):
    im = Image.open(io.BytesIO(PACK.read(path))).convert("RGBA")
    im.thumbnail((size, size), Image.Resampling.LANCZOS)
    if mask:
        channel = im.convert("L")
        white = max(
            20,
            np.percentile(np.asarray(channel)[np.asarray(im.getchannel(3)) > 90], 94),
        )
        light = channel.point(lambda x: x * (175 / white) + 44)
        return Image.merge(
            "RGBA", (light, light, light, im.getchannel(3).point(lambda x: x * 1.45))
        )
    return im.convert("RGB")


def suit(m):
    # Independent rings in the local transverse plane give the plates a rolled edge.
    pos = dict(zip(names, m.centers))

    def loft(bone, mat, center, rows, part="", axis=(0, 1, 0), power=0.68, steps=16):
        direction = unit(np.array(axis, float))
        right = unit(np.cross(direction, vec(0, 0, 1)))
        front = np.cross(right, direction)
        verts = []
        faces = []
        uv = []
        for j, (y, w, d) in enumerate(rows):
            for i in range(steps):
                a = i * 2 * np.pi / steps
                x, z = [np.sign(s) * abs(s) ** power for s in (np.cos(a), np.sin(a))]
                verts.append(center + direction * y + right * w * x + front * d * z)
                uv.append((x * w * 4, y * 4))
                if j:
                    k = (j - 1) * steps + i
                    l = (j - 1) * steps + (i + 1) % steps
                    faces.extend([[k, k + steps, l + steps], [k, l + steps, l]])
        for i in range(1, steps - 1):
            k = (len(rows) - 1) * steps
            faces.extend([[0, i, i + 1], [k, k + i + 1, k + i]])
        m.add(mat, np.array(verts), np.array(faces), np.array(uv), bone, part)

    def plate(bone, mat, center, w, height, d, part="", axis=(0, 1, 0), power=0.34):
        y = height / 2
        w /= 2
        d /= 2
        e = min(y * 0.45, 0.012)
        loft(
            bone,
            mat,
            center,
            [
                (-y, w * 0.87, d * 0.87),
                (e - y, w, d),
                (y - e, w, d),
                (y, w * 0.87, d * 0.87),
            ],
            part,
            axis,
            power,
        )

    def band(bone, mat, center, radius, height, axis=(0, 1, 0), part=""):
        plate(bone, mat, center, radius * 2, height, radius * 2, part, axis, 1)

    neck = pos["Neck"]
    chest = pos["Spine2"]
    y = chest[1]
    w = max(0.174, abs(pos["LeftArm"][0]))
    # The rigid yoke floats over the stretch layer. Its lower edge sweeps up at the ribs.
    for style, depth, width, sweep in [
        ("liner", 0.142, 0.94, 0.055),
        ("shell", 0.154, 0.99, 0.115),
        ("heavy", 0.16, 1.035, 0.075),
    ]:
        part = "torso:" + style
        rows = [
            (-0.151, 0.66, 0.79),
            (-0.136, 0.74, 0.84),
            (-0.065, 0.91, 0.98),
            (0.014, 1, 1),
            (0.074, 1, 0.88),
            (0.111, 0.91, 0.68),
            (0.145, 0.46, 0.54),
        ]

        def mantle(i, j, lift=0):
            dy, wide, deep = rows[j]
            a = i * np.pi / 24
            x = np.sin(a)
            z = np.cos(a)
            return vec(
                w * width * wide * np.sign(x) * abs(x) ** 0.84,
                y + dy + sweep * abs(x) ** 1.4 * max(0, 1 - j / 3),
                0.015
                + deep * (depth if z > 0 else 0.115) * np.sign(z) * abs(z) ** 0.78
                + lift,
            )

        def strip(mat, vertices):
            verts = np.array(vertices).reshape(-1, 3)
            faces = [
                [i, i + 1, i + 2] if i % 2 == 0 else [i + 1, i, i + 2]
                for i in range(len(verts) - 2)
            ]
            m.add(mat, verts, np.array(faces), verts[:, :2] * 4, "Spine2", part)

        for j, mat in enumerate(
            [
                "joint",
                "panel" if style != "heavy" else "joint",
                "cloth" if style == "liner" else "shell",
                "shell",
                "panel" if style == "heavy" else "shell",
                "panel",
            ]
        ):
            strip(mat, [(mantle(i, j + 1), mantle(i, j)) for i in range(49)])
        for sign in [-1, 1]:
            # Inlaid luminous clavicle traces and a recessed split down the sternum.
            for mat, offset, size in [("panel", 0, 0.022), ("signal", 0.004, 0.004)]:
                edge = []
                for i in np.linspace(0.26, 7 if style == "liner" else 9, 26):
                    t = (i / 9) ** 0.74
                    base = mantle(i * sign, 3, 0.003) + t * (
                        mantle(i * sign, 4) - mantle(i * sign, 3)
                    )
                    edge.append(
                        [
                            base + vec(0, d, -d * 0.27 + offset * 0.4)
                            for d in (offset, offset + size)
                        ]
                    )
                strip(mat, edge if sign > 0 else edge[::-1])
            strip(
                "trim",
                [
                    (mantle(sign * 0.15, j, 0.002), mantle(sign * 0.22, j, 0.002))
                    for j in range(1, 6)
                ],
            )
    # Compound curves over a continuous pressure liner. The two ceramic wings
    # share a spline with the gasket, light channel and recessed side vents.
    part = "torso:eclipse"

    def contour(angle, t, relief):
        lateral = np.sin(angle)
        front = np.cos(angle)
        radius = 0.125 + 0.031 * np.sin(np.pi * t) - 0.042 * t**6
        flare = 1 - 0.27 * (1 - t) ** 4 - 0.49 * t**7
        ridge = (
            0.009 * np.exp(-(((abs(lateral) - 0.43) / 0.24) ** 2)) * np.sin(t * np.pi)
        )
        return vec(
            (w * flare + relief) * lateral,
            y
            - 0.155
            + 0.298 * t
            + abs(lateral) ** 1.55 * (0.067 * (1 - t) - 0.021 * t),
            0.014 + ((radius + ridge if front > 0 else 0.108 * flare) + relief) * front,
        )

    def patch(mat, u0, u1, lower, upper, relief, n=24, steps=6):
        verts = []
        faces = []
        coords = []
        for j in range(steps + 1):
            for i in range(n + 1):
                u = u0 + (u1 - u0) * i / n
                t = lower(u) + (upper(u) - lower(u)) * j / steps
                verts.append(contour(u, t, relief))
                coords.append((u * 0.48, t))
                if i and j:
                    k = len(verts) - 1
                    faces.extend([(k - n - 2, k - n - 1, k), (k - n - 2, k, k - 1)])
        m.add(mat, np.array(verts), np.array(faces), np.array(coords), "Spine2", part)

    patch("panel", -np.pi, np.pi, lambda a: 0, lambda a: 1, 0, 64, 24)

    def arc(a):
        return 0.56 + 0.20 * np.sin(abs(a) * 1.55) ** 2

    def base(a):
        return 0.11 + 0.29 * np.sin(abs(a) * 1.7) ** 2

    for side in (-1, 1):

        def wing(mat, x1, x2, bottom, top, depth, steps=5):
            a, b = sorted((side * x1, side * x2))
            patch(mat, a, b, bottom, top, depth, 24, steps)

        wing("satin", 0.024, 1.25, base, lambda a: arc(a) - 0.025, 0.008, 14)
        wing("accent", 0.035, 1.22, base, lambda a: base(a) + 0.014, 0.009, 1)
        wing("signal", 0.057, 1.33, arc, lambda a: arc(a) + 0.013, 0.005, 1)
        wing(
            "satin",
            0.025,
            1.44,
            lambda a: arc(a) + 0.038,
            lambda a: 0.935 - 0.057 * np.cos(2 * a),
            0.006,
            9,
        )
        for i in range(5):
            start = 0.27 + i * 0.056
            wing(
                "joint",
                0.65,
                1.14,
                lambda a: base(a) + start - 0.24,
                lambda a: base(a) + start - 0.212,
                0.0095,
                2,
            )
        wing(
            "trim",
            0.16,
            0.49,
            lambda a: 0.81 + 0.16 * a * side,
            lambda a: 0.823 + 0.16 * a * side,
            0.007,
            1,
        )
    band("Neck", "joint", neck + vec(0, 0.012, 0.012), 0.067, 0.083)
    for dy, r, mat in [
        (-0.02, 0.086, "panel"),
        (-0.011, 0.086, "signal"),
        (-0.006, 0.084, "trim"),
    ]:
        band(
            "Neck",
            mat,
            neck + vec(0, dy, 0.012),
            r,
            0.005 if mat == "signal" else 0.009,
        )
    back = vec(0, y, -0.102)
    for pack, width, depth in [
        ("tanks", 0.105, 0.055),
        ("relay", 0.065, 0.034),
        ("cargo", 0.122, 0.067),
    ]:
        part = "pack:" + pack
        for mat, x, z in [("panel", width + 0.009, 0), ("shell", width, -0.013)]:
            loft(
                "Spine2",
                mat,
                back + vec(0, 0, z),
                [
                    (-0.19, x * 0.36, 0.018),
                    (-0.12, x * 0.86, depth * 0.8),
                    (0.058, x, depth),
                    (0.106, x * 0.8, depth * 0.71),
                    (0.135, x * 0.46, 0.015),
                ],
                part,
            )
        for sign in [-1, 1]:
            axis = vec(sign * 0.12, 1, -0.05)
            plate(
                "Spine2",
                "joint",
                back + vec(sign * width * 0.43, -0.012, -depth * 0.9 - 0.011),
                0.026,
                0.181,
                0.016,
                part,
                axis,
            )
            plate(
                "Spine2",
                "signal",
                back + vec(sign * width * 0.43, 0.015, -depth * 0.9 - 0.020),
                0.005,
                0.105,
                0.006,
                part,
                axis,
            )
            if pack == "tanks":
                loft(
                    "Spine2",
                    "trim",
                    back + vec(sign * 0.087, 0, -0.019),
                    [
                        (-0.149, 0.008, 0.008),
                        (-0.085, 0.024, 0.024),
                        (0.062, 0.026, 0.026),
                        (0.092, 0.011, 0.011),
                    ],
                    part,
                    axis,
                )
            if pack == "cargo":
                for j in range(4):
                    plate(
                        "Spine2",
                        "accent",
                        back + vec(sign * 0.073, 0.047 - j * 0.022, -0.061),
                        0.032,
                        0.006,
                        0.025,
                        part,
                    )
    for sign, side in [(-1, "Right"), (1, "Left")]:
        arm = side + "Arm"
        lower = side + "ForeArm"
        leg = side + "Leg"
        boot = side + "Foot"
        a = pos[arm]
        e = pos[lower]
        hand = pos[side + "Hand"]
        k = pos[leg]
        f = pos[boot]
        upper = unit(a - e)
        down = unit(e - hand)
        shin = unit(k - f)
        for part, size, mat in [
            ("shoulder:guard", 0.078, "shell"),
            ("shoulder:rescue", 0.087, "panel"),
        ]:
            loft(
                arm,
                mat,
                a,
                [
                    (-0.109, size * 0.7, size * 0.73),
                    (-0.069, size * 0.94, size * 0.94),
                    (-0.012, size, size),
                    (0.036, size * 0.88, size * 0.83),
                    (0.062, 0.031, 0.031),
                ],
                part,
                upper,
                0.97,
            )
            band(arm, "accent", a - upper * 0.061, size * 0.965, 0.009, upper, part)
            if part == "shoulder:rescue":
                band(arm, "signal", a - upper * 0.047, size, 0.004, upper, part)
        loft(
            lower,
            "panel",
            hand,
            [
                (-0.026, 0.038, 0.035),
                (0.018, 0.045, 0.044),
                (0.124, 0.058, 0.054),
                (0.157, 0.045, 0.041),
            ],
            axis=down,
            power=0.92,
        )
        band(lower, "trim", hand + down * 0.016, 0.046, 0.011, down)
        band(lower, "signal", hand + down * 0.027, 0.047, 0.005, down)
        loft(
            leg,
            "shell",
            k + vec(0, -0.014, 0.053),
            [
                (-0.116, 0.021, 0.012),
                (-0.036, 0.052, 0.026),
                (0.026, 0.055, 0.026),
                (0.049, 0.037, 0.018),
            ],
            axis=shin,
            power=0.8,
        )
        loft(
            leg,
            "panel",
            f,
            [
                (0, 0.056, 0.065),
                (0.059, 0.057, 0.064),
                (0.173, 0.064, 0.067),
                (0.22, 0.048, 0.054),
            ],
            axis=shin,
        )
        band(leg, "accent", f + shin * 0.157, 0.067, 0.01, shin)
        for mat, dy, width, depth, l in [
            ("joint", 0.015, 0.117, 0.268, 0.03),
            ("panel", 0.05, 0.114, 0.262, 0.061),
            ("trim", 0.03, 0.116, 0.264, 0.005),
        ]:
            plate(boot, mat, vec(f[0], dy, f[2] + 0.07), width, l, depth, power=0.72)


def make(profile):
    label, sex, blend, height, iris, shape = profile
    v, b, scale = anatomy(sex, blend, height, shape)
    model = GLB(b)
    y, x = np.indices((128, 128))
    weave = np.where((x + y) % 4 == 0, 218, 245)
    for name, mask in [
        ("plain", 0),
        ("slope", ((x + y) % 64 < 18) * 80),
        ("tile", ((x % 32 < 3) | (y % 32 < 3)) * 95),
        (
            "dune",
            (
                (
                    np.sin(x * np.pi / 16)
                    + np.cos(y * np.pi / 32)
                    + np.sin((x + y) * np.pi / 32)
                )
                > 0
            )
            * 88,
        ),
    ]:
        model.texture(name, Image.fromarray((weave - mask).astype("uint8")))
    for key, col, metal in [
        ("shell", "#ce6634", 0.32),
        ("cloth", "#9d623d", 0.04),
        ("accent", "#f7ba45", 0.26),
        ("trim", "#ccd2ce", 0.29),
        ("panel", "#354350", 0.25),
        ("joint", "#1f2731", 0.08),
        ("signal", "#78edf4", 0.02),
    ]:
        model.material(key, col, 0 if key == "cloth" else None, metal=metal)
    # Satin ceramic with a fine directional grain and micro-perforations.
    yy, xx = np.indices((256, 256))
    pores = ((xx + (yy // 8 % 2) * 4) % 8 - 4) ** 2 + (yy % 8 - 4) ** 2 < 3
    grain = np.random.default_rng(17).normal(0, 6, (256, 1))
    satin = np.clip(244 + grain - pores * 38, 0, 255).astype("uint8")
    model.material(
        "satin", "#7b809e", model.texture("satin", Image.fromarray(satin)), metal=0.34
    )
    pbr = model.doc["materials"][-1]["pbrMetallicRoughness"]
    pbr["roughnessFactor"] = 0.62
    finish = np.stack(
        [
            np.full_like(xx, 255),
            np.clip(149 + grain * 2 + pores * 88, 0, 255),
            np.full_like(xx, 240),
        ],
        axis=2,
    )
    pbr["metallicRoughnessTexture"] = {
        "index": model.texture("grain", Image.fromarray(finish.astype("uint8")))
    }
    # Only the visible head is baked into the game. The flight suit uses the
    # separate fitting cage, with glove fingers carried by the hand bones.
    group = ["african", "asian", "caucasian"][int(np.argmax(blend))]
    skin = next(
        k
        for k in PACK.namelist()
        if k.startswith(f"skins/young_{group}_{sex}/") and k.endswith("png")
    )
    neck = b[names.index("Neck")][1]
    head = [
        face for face in FACES["body"] if min(v[i, 1] for i, _ in face) > neck - 0.021
    ]
    # Crop the face atlas to its UV bounds before embedding it.
    ids = [i for face in head for _, i in face]
    lo = np.maximum(UV[ids].min(0) - 0.002, 0)
    hi = np.minimum(UV[ids].max(0) + 0.002, 1)
    img = bitmap(skin, 2048)
    img = img.crop(tuple(np.r_[lo, hi] * img.width))
    img.thumbnail((768, 768))
    model.material("face", texture=model.texture("face", img), metal=0)
    model.surface("face", v, (UV - lo) / (hi - lo), head)
    gloves = [
        face
        for face in FACES["body"]
        if min(abs(v[i, 0]) for i, _ in face)
        > abs(b[names.index("LeftHand")][0]) - 0.055
    ]
    model.surface("joint", v, UV, gloves)
    fabric = FACES["helper-tights"]

    # Outward displacement leaves a little insulation at the elbows and knees.
    tri = np.array(
        [[f[0][0], f[i - 1][0], f[i][0]] for f in fabric for i in range(2, len(f))]
    )
    padded = v + smooth(v, tri) * 0.009
    # Cut fabric along continuous tailoring lines. Keep skin weights and UVs
    # continuous at the cut so contrasting panels stay joined during motion.
    normals = smooth(padded, tri)
    hip = b[names.index("Hips")][1]
    knee = b[names.index("LeftLeg")][1]
    chest = b[names.index("Spine2")][1]
    x, y, z = padded.T
    x = abs(x)
    # Shape the lining under the floating yoke, away from its luminous inlay.
    pressure = np.clip((0.18 - x) / 0.065, 0, 1) * np.clip(
        (0.17 - abs(y - chest)) / 0.09, 0, 1
    )
    padded[:, 2] -= pressure * np.maximum(z - 0.073, 0)
    seam = np.where(
        y > hip,
        0.114 - x - 0.038 * np.cos((y - hip) * 13),
        0.15 - x + 0.035 * np.cos((y - hip) * 10),
    )
    seam = np.where((x > 0.21) & (y > hip), y - chest + 0.108, seam)
    seam = np.minimum(seam, abs(y - hip - 0.25 * x) - 0.034)
    seam = np.minimum(seam, abs(y - knee) - 0.049)
    seam = np.minimum(seam, y - 0.195)
    # A linear combination of the endpoint weights preserves the original rig.
    layers = defaultdict(list)
    for face in fabric:
        if any(
            v[i, 1] < 0.042
            or v[i, 1] > neck + 0.033
            or abs(v[i, 0]) > abs(b[names.index("LeftHand")][0]) + 0.024
            for i, _ in face
        ):
            continue
        for mat, lo, hi in [
            ("panel", -10, 0),
            ("accent", 0, 0.005),
            ("cloth", 0.005, 10),
        ]:
            points = [(i, i, uv, uv, 0.0) for i, uv in face if lo <= seam[i] < hi]
            if len(points) != len(face):
                points = []
                for j, (i, uv) in enumerate(face):
                    k, kv = face[(j + 1) % len(face)]
                    if lo <= seam[i] < hi:
                        points.append((i, i, uv, uv, 0.0))
                    for edge in (lo, hi) if seam[i] < seam[k] else (hi, lo):
                        if min(seam[i], seam[k]) < edge <= max(seam[i], seam[k]):
                            points.append(
                                (i, k, uv, kv, (edge - seam[i]) / (seam[k] - seam[i]))
                            )
            for j in range(2, len(points)):
                layers[mat].extend([points[0], points[j - 1], points[j]])
    for mat, points in layers.items():
        unique, indices = np.unique(np.asarray(points), axis=0, return_inverse=True)
        i, k, u, q, t = unique.T
        i, k, u, q = [a.astype(int) for a in (i, k, u, q)]
        t = t[:, None]

        def mix(a, b):
            return a * (1 - t) + b * t

        w = np.concatenate([weights[i] * (1 - t), weights[k] * t], axis=1)
        ids = np.concatenate([joints[i], joints[k]], axis=1)
        for j in range(1, 8):
            same = ids[:, :j] == ids[:, j, None]
            w[:, :j] += same * w[:, j, None] * (same.cumsum(1) == 1)
            w[same.any(1), j] = 0
        top = w.argsort()[:, -4:]
        w = np.take_along_axis(w, top, axis=1)
        binding = (np.take_along_axis(ids, top, axis=1), w / w.sum(1, keepdims=True))
        model.add(
            mat,
            mix(padded[i], padded[k]),
            indices.reshape(-1, 3),
            mix(UV[u], UV[q]) * 12,
            binding,
            normals=unit(mix(normals[i], normals[k])),
        )
    for kind, key, mat, size in [
        ("eyes", "high-poly", "iris", 256),
        ("eyebrows", "eyebrow005", "brow", 256),
        ("hair", "short01", "crop", 384),
        ("hair", "afro01", "coil", 384),
        ("hair", "bob02", "bob", 384),
        ("hair", "short03", "sweep", 384),
    ]:
        verts, uv, faces = fit(v, kind, key)
        if mat == "sweep":
            # Lift the fringe away from the eyes while keeping the crown fitted.
            dx, dy, dz = (verts - b[names.index("Head")]).T
            verts[:, 1] += (
                0.036
                * np.clip((dz - 0.032) / 0.05, 0, 1)
                * np.clip((0.183 - dy) / 0.085, 0, 1)
            )
        image = (
            f"eyes/materials/{iris}_eye.png"
            if kind == "eyes"
            else next(
                n
                for n in PACK.namelist()
                if n.startswith(kind + "/" + key + "/")
                and n.endswith(".png")
                and "normal" not in n
            )
        )
        masked = kind != "eyes"
        tex = model.texture(mat, bitmap(image, size, masked), masked)
        model.material(mat, "#503428" if masked else "#ffffff", tex, masked, 0)
        model.surface(
            mat, verts, uv, faces, "Head", "hair:" + mat if kind == "hair" else ""
        )
    suit(model)
    for params in [("Idle", 0, 4), ("Walk", 1, 1.04), ("Run", 1.32, 0.69)]:
        motion(model, *params)
    model.save(OUTPUT / (label + ".glb"))
    print(label, len(model.data), flush=True)


if __name__ == "__main__":
    for profile in profiles:
        make(profile)

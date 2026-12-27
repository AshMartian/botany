// Offline MapSynth bake. One linear RGBA detail tile for all the player's metals.
// Run from the project root with cargo run --release --locked --manifest-path scripts/terr-a-material/Cargo.toml
use image::{Rgba, RgbaImage};
use mapsynth::{
    earth::{self, Earth, Here},
    noise::{fbm, fbm_aniso, smooth},
    solid::{self, At, Matter},
};

const N: u32 = 512;
const SEED: u32 = 4059;
fn byte(x: f32) -> u8 {
    (x.clamp(0., 1.) * 255.).round() as u8
}

// Overlap shifted pieces near the two seams. Keep the central 75% unblended
// so fine tooling marks and individual grains are still legible.
fn sample(u: f32, v: f32) -> [f32; 4] {
    let (a, b) = (smooth(0.75, 1., u), smooth(0.75, 1., v));
    let mut layer = [0.; 4];
    for (x, wx) in [(u, 1. - a), (u - 1., a)] {
        for (y, wy) in [(v, 1. - b), (v - 1., b)] {
            let weight = wx * wy;
            if weight == 0. {
                continue;
            }
            let steel = solid::look(
                Matter::BrushedSteel,
                &At {
                    p: [x * 0.18, y * 0.084, 0.01],
                    seed: SEED,
                    px: 0.084 / N as f32,
                    ..At::default()
                },
            );
            let earth = earth::look(
                Earth::Clay,
                &Here {
                    p: [x * 0.42, 0., y * 0.42],
                    loose: 0.95,
                    px: 0.42 / N as f32,
                    ..Here::default()
                },
            );
            layer[0] += weight * (earth.albedo[0] - 0.115);
            layer[1] += weight * (steel.albedo[0] / 0.555 - 1.);
            layer[2] += weight * (steel.normal[0] * 2. + earth.normal[0] * 0.22);
            layer[3] += weight * (steel.normal[1] * 2. + earth.normal[2] * 0.22);
        }
    }
    layer
}

fn main() {
    let mut tile = RgbaImage::new(N, N);
    for (i, j, pixel) in tile.enumerate_pixels_mut() {
        let u = i as f32 / N as f32;
        let v = j as f32 / N as f32;
        let [earth, brush, dx, dy] = sample(u, v);
        let veil = fbm(u, v, 5, 6, 0.55, SEED);
        let grit = fbm(u, v, 79, 3, 0.32, SEED + 7);
        let cut = fbm_aniso(u, v, 8, 158, 2, 0.33, SEED + 9);
        let scuff = smooth(0.28, 0.45, cut) * smooth(-0.1, 0.35, veil);
        let pigment = 0.5 + 0.68 * veil + 0.52 * grit + 1.4 * earth;
        let rough = 0.5 + 3.4 * brush + 0.29 * cut + 0.21 * grit - 0.48 * scuff;
        // Babylon detailMap reads the tangent normal in A,G. Keep mips linear.
        *pixel = Rgba([
            byte(pigment),
            byte(0.5 + dy + cut * 0.11),
            byte(rough),
            byte(0.5 + dx + grit * 0.08),
        ]);
    }
    tile.save("src/assets/terr-a/BrushedClay.png")
        .expect("write Terr-A detail map");
}

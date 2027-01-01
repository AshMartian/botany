import { sample, until } from './pioneer-flight-orbit.mjs';
let contact;
export default {
  mode: 'fixture',
  hypothesis:
    'The retained empty-tank descent should settle the ship and restore the player within walking distance of the new anchor on immediate cockpit reload.',
  async run(qa) {
    const start = await sample(qa, 'retained-tilt');
    qa.check(
      'retained',
      qa.resumed && start.piloting && !start.landed && start.fuel < 1e-8 && start.radial < 0,
      start
    );
    contact = await until(qa, 'arrival', (p) => p.landed && !p.busy && !p.airborne, 45000, 70);
    await sample(qa, 'resting');
    qa.check(
      'new-anchor',
      Math.hypot(contact.anchor.x - start.anchor.x, contact.anchor.z - start.anchor.z) > 100,
      contact
    );
  },
  async afterReload(qa) {
    const p = await sample(qa, 'restored');
    const { geographicPlayer: robot } = await qa.state();
    const distance = Math.hypot(robot.x - p.anchor.x, robot.z - p.anchor.z);
    qa.check(
      'stairs-accessible',
      p.landed &&
        !p.piloting &&
        p.fuel < 1e-8 &&
        distance < 12 &&
        Math.hypot(p.anchor.x - contact.anchor.x, p.anchor.z - contact.anchor.z) < 0.01,
      { robot, p, contact, distance }
    );
  },
};

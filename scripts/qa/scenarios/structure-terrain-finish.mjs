import { verifyGrade, inspectFloorViewports } from './structure-terrain-buffer.mjs';

export default {
  mode: 'fixture',
  timeout: 180000,
  hypothesis: 'Continue the paid expanded and moved factory save without grants; inspect constrained views and retain both graded structures on reload.',
  async run(qa) {
    const state = await qa.state();
    qa.check('resumed-existing-paid-structures', qa.resumed && qa.aliases.factory && qa.aliases.processor && state.production.units[qa.aliases.factory]?.expanded === 2 && state.production.units[qa.aliases.factory]?.bays?.[8]?.kind === 'press', { aliases: qa.aliases, unit: state.production.units[qa.aliases.factory] });
    await verifyGrade(qa, 'factory', 'continued-moved-factory');
    await verifyGrade(qa, 'processor', 'continued-processor');
    await inspectFloorViewports(qa);
  },
  async afterReload(qa, before, after) {
    await verifyGrade(qa, 'factory', 'reloaded-moved-factory');
    await verifyGrade(qa, 'processor', 'reloaded-processor');
    for (const name of ['factory', 'processor']) {
      const id = qa.aliases[name];
      qa.check(name + '-pose-retained-on-reload', JSON.stringify(before.sites.find((s) => s.id === id)) === JSON.stringify(after.sites.find((s) => s.id === id)), { before: before.sites.find((s) => s.id === id), after: after.sites.find((s) => s.id === id) });
    }
    qa.check('expanded-floor-and-installed-press-retained', after.production.units[qa.aliases.factory]?.expanded === 2 && after.production.units[qa.aliases.factory]?.bays?.[8]?.kind === 'press', after.production.units[qa.aliases.factory]);
  },
};

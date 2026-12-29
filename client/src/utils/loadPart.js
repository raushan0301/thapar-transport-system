// Parts of the app that are downloaded when they are needed.
//
// Right after an update a file can answer "not found" for a moment, and the browser may keep
// that answer, so that asking again in the normal way fails for as long as it is kept.

const WAITS = [0, 1500]; // before each new try, in ms

/** Runs `() => import('…')`. If the file is missing, asks for it afresh and tries again. */
const loadPart = async (importPart) => {
  for (let i = 0; ; i += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await importPart();
    } catch (err) {
      // `request` is the address of the file; without it the file came but has an error in it
      if (!err.request || i === WAITS.length) throw err;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((done) => { setTimeout(done, WAITS[i]); });
      // Read to the end, so that the browser keeps this answer instead of the old one
      // eslint-disable-next-line no-await-in-loop
      await fetch(err.request, { cache: 'reload' }).then((r) => r.text()).catch(() => {});
    }
  }
};

export default loadPart;

// Crate: the export and import controls in Connections.
import { KEYS } from './store.js';
import { stateFromBlobs, readImport, remapIds, mergeBlobs, describeCounts } from './state-io.js';
import { validate, describe } from './validate.js';

const $ = (id) => document.getElementById(id);

export function setupStateIo({ store, tracks }) {
  const note = (text) => {
    $('stateNote').textContent = text || '';
    $('stateNote').hidden = !text;
  };

  $('stateExport').onclick = () => {
    const state = stateFromBlobs(store.snapshot());
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'crate-state-' + state.generated_at.slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    note('Exported ' + describeCounts({
      evaluation: state.evaluation.length, cues: state.cues.length,
      signals: state.signals.length, sets: state.sets.length,
    }) + '.');
  };

  $('stateImport').onclick = () => $('stateFile').click();

  $('stateFile').onchange = async () => {
    const file = $('stateFile').files[0];
    $('stateFile').value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const read = readImport(text);
      if (read.kind === 'crates-state/v1') {
        const schema = await (await fetch('schema/state-v1.json')).json();
        const errors = validate(JSON.parse(text), schema);
        if (errors.length) throw new Error('Not a valid crates-state/v1: ' + describe(errors) + '.');
      }
      const { blobs, unmatched } = remapIds(read.blobs, tracks);
      const { blobs: merged, counts } = mergeBlobs(store.snapshot(), blobs);
      Object.values(KEYS).forEach((k) => store.setItem(k, JSON.stringify(merged[k])));
      note('Importing ' + describeCounts(counts) + '…');
      await store.flush();
      if (store.pendingCount()) {
        note('Imported on this device, not yet saved. It will be sent when the connection returns.');
        return;
      }
      note('Imported ' + describeCounts(counts) +
        (unmatched.length ? '. ' + unmatched.length + ' are for tracks not in the feed; they are kept.' : '.') +
        ' Reloading…');
      setTimeout(() => location.reload(), 1200);
    } catch (e) {
      note(e.message);
    }
  };
}
